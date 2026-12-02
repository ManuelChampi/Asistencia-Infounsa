const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { run } = require('../../iniciar.cjs');
const { buildCases, seed } = require('./cases.cjs');

const browserAutomation = process.env.ASISTENCIA_PLAYWRIGHT_MODULE || 'playwright';
const { _electron: electron } = require(browserAutomation);
const version = require(path.join(path.dirname(require.resolve(browserAutomation)), 'package.json')).version;
const [argument, ...selected] = process.argv.slice(2);
if (!argument) throw new Error('Uso: node qa/g09/run.cjs CARPETA_NUEVA [PW-01 ...]');
const output = path.resolve(argument);
const root = path.resolve(__dirname, '..', '..');
const local = path.join(root, '.local', 'qa');

async function openApp(environment, dataDirectory, id) {
  const profile = path.join(dataDirectory, id);
  await fs.mkdir(profile);
  const env = { ...process.env, ASISTENCIA_PERFIL_LOCAL: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: environment.electron,
    args: ['.'],
    cwd: environment.desktop,
    env,
    timeout: 35000,
  });
  return app;
}

async function waitForWindow(app, route) {
  const deadline = Date.now() + 25000;
  do {
    const window = app.windows().find(page => !page.isClosed() && page.url().endsWith('#' + route));
    if (window) return window;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(`Electron no abrió la ventana #${route}.`);
}

async function launch() {
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.mkdir(output, { recursive: false });
  await fs.mkdir(local, { recursive: true });
  const dataDirectory = await fs.mkdtemp(path.join(local, 'g09-'));
  await run({ dataDirectory, onReady: async environment => {
    const index = await fs.readFile(path.join(__dirname, '..', 'g08', 'indice-reporte.sql'), 'utf8');
    environment.sql(index);
    const fixture = {
      operator: { username: 'operador_qa', password: 'Qa-' + randomBytes(10).toString('hex') },
      inactive: { username: 'inactivo_qa', password: 'Qa-' + randomBytes(10).toString('hex') },
    };
    seed(environment.sql, fixture);
    const cases = buildCases(environment, fixture);
    if (selected.some(id => !Object.hasOwn(cases, id))) throw new Error('Identificador Playwright desconocido.');
    const results = [];
    for (const [id, [name, action]] of Object.entries(cases)) {
      if (selected.length && !selected.includes(id)) continue;
      const started = performance.now();
      let app;
      let kiosk;
      let admin;
      const result = { id, nombre: name, resultado: 'Fallido' };
      try {
        app = await openApp(environment, dataDirectory, id);
        kiosk = await waitForWindow(app, 'kiosk');
        kiosk.setDefaultTimeout(10000);
        await kiosk.getByRole('button', { name: 'Panel Administrador', exact: true }).click();
        admin = await waitForWindow(app, 'admin');
        admin.setDefaultTimeout(15000);
        result.observacion = await action({ app, kiosk, admin, output });
        result.resultado = 'Aprobado';
      } catch (error) {
        result.observacion = String(error.message).slice(0, 2200);
        result.capturas = [];
        for (const [window, label] of [[kiosk, 'kiosco'], [admin, 'panel']]) {
          if (!window || window.isClosed()) continue;
          const capture = `${id}-fallo-${label}.png`;
          try {
            await window.screenshot({ path: path.join(output, capture), timeout: 3000 });
            result.capturas.push(capture);
          } catch { /* El informe todavía conserva la aserción de fallo. */ }
        }
      } finally {
        if (app) await app.close();
        result.duracion_ms = Math.round(performance.now() - started);
        results.push(result);
        console.log(`${id} ${result.resultado}: ${result.observacion}`);
      }
    }
    await fs.writeFile(path.join(output, 'resultados.json'), JSON.stringify({
      fechaUtc: new Date().toISOString(), herramienta: 'Playwright ' + version,
      cliente: 'Electron ' + require('../../desktop/node_modules/electron/package.json').version,
      base: 'MySQL aislada con datos sintéticos', resultados: results,
    }, null, 2));
    if (results.some(result => result.resultado !== 'Aprobado')) process.exitCode = 1;
  } });
}

launch().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
