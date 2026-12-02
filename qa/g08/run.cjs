const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../../iniciar.cjs');

const project = path.resolve(__dirname, '..', '..');
const localPython = path.join(project, '.local', 'qa-tools', 'python', 'Scripts', 'python.exe');
const [outputPath, jmeterPath, mode, ...extra] = process.argv.slice(2);
if (!outputPath || !jmeterPath || (mode !== undefined && mode !== '--smoke') || extra.length) {
  throw new Error('Uso: node qa/g08/run.cjs CARPETA_NUEVA RUTA_ApacheJMeter.jar [--smoke]');
}
const smokeOnly = mode === '--smoke';
const output = path.resolve(outputPath);
const jmeter = path.resolve(jmeterPath);
if (!fs.statSync(jmeter).isFile()) throw new Error('Se requiere ApacheJMeter.jar.');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.mkdirSync(output);

const local = path.join(project, '.local', 'qa');
fs.mkdirSync(local, { recursive: true });
const dataDirectory = fs.mkdtempSync(path.join(local, 'g08-'));
const compare = `
SELECT id, tipo, fecha_hora_marca, usuario_id FROM sync_asistencias
WHERE fecha_hora_marca BETWEEN '2026-06-10 00:00:00' AND '2026-06-11 23:59:59'
  AND estado_auditoria <> 'borrado';`;

function seed(sql) {
  const people = Array.from({ length: 500 }, (_, index) => (
    `('g08-u-${index}', '${81000000 + index}', 'Persona QA ${index}', 'Persona', 'QA', '${index}', TRUE)`
  ));
  sql(`INSERT INTO sync_usuarios (id,dni,nombre_completo,nombres,apellido_paterno,apellido_materno,estado)
    VALUES ${people.join(',')};`);
  const digit = Array.from({ length: 10 }, (_, n) => `${n === 0 ? 'SELECT 0 AS n' : 'UNION ALL SELECT ' + n}`).join(' ');
  sql(`INSERT INTO sync_asistencias (id,id_operacion_local,usuario_id,terminal_id,sede_id,tipo,fecha_hora_marca)
    SELECT UUID(), CONCAT('semilla-', u.id, '-', days.n), u.id, 'TERM-001',
      '84c8a8ca-8ea4-41e9-add6-2b077bcd701a', IF(MOD(days.n, 2)=0, 'entrada', 'salida'),
      DATE_ADD('2026-04-01 14:00:00', INTERVAL days.n DAY)
    FROM sync_usuarios u CROSS JOIN (SELECT a.n + 10*b.n AS n FROM (${digit}) a CROSS JOIN (${digit}) b) days
    WHERE u.id LIKE 'g08-u-%';`);
  if (sql('SELECT COUNT(*) FROM sync_asistencias;') !== '50000') throw new Error('La cantidad inicial de marcaciones es inesperada.');
}

async function token(environment) {
  const response = await fetch(environment.url + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(environment.login),
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) throw new Error('No se pudo autenticar la cuenta sintética.');
  return body.access_token;
}

async function profile(environment, name, folder) {
  console.log(`${new Date().toISOString()} Inicia ${folder}`);
  const accessToken = await token(environment);
  const { api, mysql } = environment.pids();
  const apiPort = new URL(environment.url).port;
  await new Promise((resolve, reject) => {
    const child = spawn(fs.existsSync(localPython) ? localPython : 'python', [
      path.join(__dirname, 'jmeter.py'), name, path.join(output, folder), jmeter, String(apiPort), String(api), String(mysql),
    ], { windowsHide: true, stdio: 'inherit', env: { ...process.env, ASISTENCIA_QA_TOKEN: accessToken } });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${folder} finalizó con código ${code}.`)));
  });
}

run({ apiPort: 0, dataDirectory, onReady: async environment => {
  const { sql, stopApi, startApi } = environment;
  seed(sql);
  fs.writeFileSync(path.join(output, 'entorno.json'), JSON.stringify({
    fechaUtc: new Date().toISOString(), modo: smokeOnly ? 'validación corta' : 'perfiles completos',
    os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0].model,
    nucleosLogicos: os.availableParallelism(), memoriaMiB: Math.round(os.totalmem() / 1048576), node: process.version,
    mysql: sql('SELECT VERSION();'), jmeter: '5.6.3', java: '17', red: 'loopback ' + new URL(environment.url).host,
    volumen: { personasSinteticas: 500, marcasSinteticas: 50000 }, pausa_ms: [4500, 5500],
    mezcla: { marcacion: 70, reporte: 30 }, timeoutConexion_ms: 5000, timeoutRespuesta_ms: 10000,
    cuotaPredeterminada: '100 solicitudes por minuto por IP y ruta', zonaServidor: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }, null, 2));

  await profile(environment, 'smoke', 'smoke');
  const smoke = JSON.parse(fs.readFileSync(path.join(output, 'smoke', 'resumen.json'), 'utf8'));
  if (smoke.some(row => row.errores)) throw new Error('La prueba de humo detectó errores de contrato HTTP o de datos.');
  if (smokeOnly) {
    console.log('Validación corta de G08 completa. Las dos transacciones respondieron como se esperaba.');
    return;
  }
  sql("DELETE FROM sync_asistencias WHERE id_operacion_local LIKE 'g08-%';");
  await stopApi();
  await startApi();
  fs.writeFileSync(path.join(output, 'EXPLAIN-antes.txt'), sql('EXPLAIN ' + compare) + '\n');
  await profile(environment, 'JM-01', 'JM-01-antes');

  sql("DELETE FROM sync_asistencias WHERE id_operacion_local LIKE 'g08-%';");
  const indexSql = fs.readFileSync(path.join(__dirname, 'indice-reporte.sql'), 'utf8');
  sql(indexSql);
  fs.copyFileSync(path.join(__dirname, 'indice-reporte.sql'), path.join(output, 'indice-reporte.sql'));
  fs.writeFileSync(path.join(output, 'EXPLAIN-despues.txt'), sql('EXPLAIN ' + compare) + '\n');

  for (const [name, folder] of [['JM-01', 'JM-01-despues'], ['JM-02', 'JM-02'], ['JM-03', 'JM-03'], ['JM-04', 'JM-04']]) {
    sql("DELETE FROM sync_asistencias WHERE id_operacion_local LIKE 'g08-%';");
    await stopApi();
    await startApi();
    await profile(environment, name, folder);
  }
  console.log('Perfiles G08 completos.');
} }).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
