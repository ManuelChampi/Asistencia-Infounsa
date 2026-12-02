const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const ExcelJS = require('../../api/node_modules/exceljs');
const bcrypt = require('../../api/node_modules/bcrypt');

const sede = '84c8a8ca-8ea4-41e9-add6-2b077bcd701a';
const mimeXlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const reportRoute = (start, end) => '/attendance/report?' + new URLSearchParams({
  startDate: start + 'T00:00:00', endDate: end + 'T23:59:59',
});

function seed(sql, fixture) {
  const account = (item, status) => `('${item.username}', '${item.username}@asistencia.invalid',
    '${bcrypt.hashSync(item.password, 10)}', 'Operador QA', 2, 1, '${status}')`;
  sql(`INSERT INTO users (username,email,password,full_name,role_id,sede_id,status)
    VALUES ${account(fixture.operator, 'activo')}, ${account(fixture.inactive, 'inactivo')};`);

  const people = [
    ['82000010', 'Local Uno, Ana'], ['82000011', 'Secuencia QA, Luis'], ['82000012', 'Dia Anterior, Julia'],
    ['82000013', 'Sincronizacion QA, Maria'], ['82000021', 'Filtro QA, Teresa'], ['82000022', 'Filtro Otro, Eva'],
    ['82000036', 'Perez QA, Elena'], ['82000037', 'Fuera Rango, Isabel'],
  ];
  const personValues = people.map(([dni, name]) => `('${dni}','${dni}','${name}',TRUE)`);
  sql('INSERT INTO sync_usuarios (id,dni,nombre_completo,estado) VALUES ' + personValues.join(',') + ';');
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const fixtures = [
    ['pw06-anterior', '82000012', 'entrada', yesterday + ' 14:00:00'],
    ['pw08-entrada', '82000021', 'entrada', '2026-07-07 14:00:00'],
    ['pw08-salida', '82000021', 'salida', '2026-07-07 20:00:00'],
    ['pw08-otra-fecha', '82000021', 'entrada', '2026-07-06 14:00:00'],
    ['pw08-otra-persona', '82000022', 'entrada', '2026-07-07 14:00:00'],
    ['pw09-entrada', '82000036', 'entrada', '2026-07-08 14:00:00'],
    ['pw09-salida', '82000036', 'salida', '2026-07-09 20:00:00'],
    ['pw09-fuera', '82000037', 'entrada', '2026-07-11 14:00:00'],
  ];
  const marks = fixtures.map(([id, user, type, time]) => (
    `(UUID(),'${id}','${user}','TERM-001','${sede}','${type}','${time}')`
  ));
  sql('INSERT INTO sync_asistencias (id,id_operacion_local,usuario_id,terminal_id,sede_id,tipo,fecha_hora_marca) VALUES ' + marks.join(',') + ';');
}

async function eventually(read, condition, message, timeout = 10000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (condition(value)) return value;
    await wait(150);
  } while (Date.now() < deadline);
  throw new Error(message);
}

function endpoint(page, pathname, method) {
  return page.waitForResponse(response => new URL(response.url()).pathname === pathname &&
    response.request().method() === method, { timeout: 15000 });
}

async function login(page, credentials, expected = 200) {
  await page.getByPlaceholder('Usuario', { exact: true }).fill(credentials.username);
  await page.getByPlaceholder('Contrasena').fill(credentials.password);
  const [response] = await Promise.all([
    endpoint(page, '/auth/login', 'POST'),
    page.getByRole('button', { name: 'Entrar', exact: true }).click(),
  ]);
  assert.equal(response.status(), expected, 'Estado HTTP de inicio de sesión');
  const body = await response.json();
  if (expected === 200) {
    await page.getByRole('navigation', { name: 'Navegacion del panel' }).waitFor();
    assert.ok(body.access_token);
  } else {
    await page.getByPlaceholder('Usuario', { exact: true }).waitFor();
    assert.ok(!body.access_token);
  }
  return body;
}

async function logout(page) {
  await page.getByRole('button', { name: 'Cerrar Sesión', exact: true }).click();
  await page.getByPlaceholder('Usuario', { exact: true }).waitFor();
}

async function fileBatch(rows) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Personal QA');
  sheet.addRow(['DNI', 'Nombres', 'Apellido Paterno', 'Apellido Materno', 'Estado', 'Condición Laboral', 'Cargo']);
  sheet.addRows(rows);
  return { name: 'personal-qa.xlsx', mimeType: mimeXlsx, buffer: Buffer.from(await book.xlsx.writeBuffer()) };
}

async function preview(page, data) {
  const file = await fileBatch(data);
  const [received] = await Promise.all([
    endpoint(page, '/users/preview-lote', 'POST'),
    page.locator('input[type="file"]').setInputFiles(file),
  ]);
  assert.ok(received.ok(), 'La API debe devolver la vista previa del XLSX');
  return received.json();
}

async function sendMark(kiosk, dni) {
  await kiosk.getByPlaceholder('DNI / Código...').fill(dni);
  await kiosk.getByRole('button', { name: 'Marcar Asistencia', exact: true }).click();
}

function readState(window) {
  return window.evaluate(() => window.electronAPI.getState());
}

async function localMarks(window, dni, count) {
  const data = await eventually(() => readState(window), state => state.records.filter(row => row.dni === dni).length === count,
    `SQLite no mostró ${count} marcas para el DNI de prueba ${dni}.`);
  return data.records.filter(row => row.dni === dni);
}

function buildCases(environment, fixture) {
  const { url, sql, stopApi, startApi } = environment;
  const http = (route, { token, method = 'GET', data } = {}) => fetch(url + route, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(10000),
  });

  return {
    'PW-01': ['Acceso válido por rol', async ({ admin }) => {
      const administrator = await login(admin, environment.login);
      assert.equal(administrator.user.role, 'administrador');
      await admin.getByText(/\(Administrador\)/).first().waitFor();
      await logout(admin);
      const operator = await login(admin, fixture.operator);
      assert.equal(operator.user.role, 'operador');
      await admin.getByText(/\(Operador\)/).first().waitFor();
      return 'HTTP 200 y panel con rol correcto para las dos cuentas.';
    }],
    'PW-02': ['Contraseña incorrecta y cuenta inactiva', async ({ admin }) => {
      await login(admin, { username: environment.login.username, password: 'incorrecta-de-prueba' }, 401);
      await admin.getByText(/Credenciales invalidas/i).first().waitFor();
      await login(admin, fixture.inactive, 401);
      await admin.getByText(/El usuario esta inactivo o eliminado/i).first().waitFor();
      assert.equal(await admin.getByRole('navigation', { name: 'Navegacion del panel' }).count(), 0);
      return 'Ambas variantes dieron 401 y conservaron el formulario de acceso.';
    }],
    'PW-03': ['Restricción del reporte por rol', async ({ admin }) => {
      const operator = await login(admin, fixture.operator);
      const nav = admin.getByRole('navigation', { name: 'Navegacion del panel' });
      assert.equal(await nav.getByRole('button', { name: 'Reportes PDF' }).count(), 0);
      const account = await http('/auth/login', { method: 'POST', data: environment.login });
      assert.equal(account.status, 200);
      const administrator = await account.json();
      const route = reportRoute('2026-07-08', '2026-07-09');
      assert.equal((await http(route, { token: operator.access_token })).status, 403);
      assert.equal((await http(route, { token: administrator.access_token })).status, 200);
      assert.equal((await http(route)).status, 401);
      const saved = await http('/attendance/register', {
        method: 'POST', token: operator.access_token,
        data: { usuario_id: '82000010', terminal_id: 'TERM-001', sede_id: sede, fecha_hora_marca: '2026-07-10T15:00:00Z',
          id_operacion_local: 'pw03-operador', tipo: 'entrada' },
      });
      assert.equal(saved.status, 201);
      assert.equal((await saved.json()).id_operacion_local, 'pw03-operador');
      return 'El reporte dio 403, 200 y 401 según la identidad. La marcación del operador dio 201.';
    }],
    'PW-04': ['Alta y actualización del padrón XLSX', async ({ admin, output }) => {
      await login(admin, environment.login);
      await admin.getByRole('button', { name: 'Carga Masiva (Lotes)' }).click();
      const result = await preview(admin, [
        ['82000040', 'Elena', 'Nuevo', 'QA', 'ACTIVO', 'CONTRATADO', 'DOCENTE'],
        ['82000010', 'Ana', 'Actualizada', 'QA', 'ACTIVO', 'CONTRATADO', 'DOCENTE'],
      ]);
      assert.equal(result.isValid, true);
      const [response] = await Promise.all([
        endpoint(admin, '/users/import-lote', 'POST'),
        admin.getByRole('button', { name: 'Confirmar e Importar Personal' }).click(),
      ]);
      assert.ok(response.ok());
      assert.deepEqual((await response.json()).stats, { total: 2, insertados: 1, actualizados: 1 });
      assert.equal(sql("SELECT COUNT(*) FROM sync_usuarios WHERE dni IN ('82000040','82000010');"), '2');
      assert.equal(sql("SELECT apellido_paterno FROM sync_usuarios WHERE dni='82000010';"), 'Actualizada');
      await admin.screenshot({ path: path.join(output, 'PW-04-importacion.png') });
      return 'Se insertó una persona y se actualizó otra. MySQL conserva un registro por DNI.';
    }],
    'PW-05': ['Bloqueo de datos inválidos en el padrón', async ({ admin }) => {
      await login(admin, environment.login);
      await admin.getByRole('button', { name: 'Carga Masiva (Lotes)' }).click();
      const before = sql('SELECT COUNT(*) FROM sync_usuarios;');
      const person = ['82000041', 'Eva', 'Datos', 'QA', 'ACTIVO', 'CONTRATADO', 'DOCENTE'];
      for (const [rows, expected] of [[ [['8200041', ...person.slice(1)]], /8 o 9 dígitos/ ],
        [ [person, person], /duplicado/ ]]) {
        const result = await preview(admin, rows);
        assert.equal(result.isValid, false);
        assert.ok(result.errors.some(err => err.severity === 'CRITICAL' && expected.test(err.message)));
        const button = admin.getByRole('button', { name: 'Confirmar e Importar Personal' });
        await button.waitFor();
        assert.equal(await button.isDisabled(), true);
        await admin.getByRole('button', { name: 'Cancelar', exact: true }).click();
      }
      assert.equal(sql('SELECT COUNT(*) FROM sync_usuarios;'), before);
      return 'Los dos archivos quedaron bloqueados y el padrón conservó la cantidad inicial.';
    }],
    'PW-06': ['Entradas, salidas y documento inválido', async ({ admin, kiosk }) => {
      await login(admin, environment.login);
      await localMarks(admin, '82000012', 1);
      assert.deepEqual(await localMarks(admin, '82000011', 0), []);
      await sendMark(kiosk, '82000011');
      assert.equal((await localMarks(admin, '82000011', 1))[0].type, 'entrada');
      await kiosk.locator('.scanned-user-info-card').getByText(/ENTRADA/i, { exact: true }).waitFor();
      await sendMark(kiosk, '82000011');
      assert.deepEqual((await localMarks(admin, '82000011', 2)).map(record => record.type), ['salida', 'entrada']);
      await sendMark(kiosk, '82000012');
      assert.equal((await localMarks(admin, '82000012', 2))[0].type, 'entrada');
      const before = (await readState(admin)).records.length;
      await sendMark(kiosk, '8200012');
      await kiosk.getByText(/entre 8 y 12 caracteres alfanumericos/i).first().waitFor();
      assert.equal((await readState(admin)).records.length, before);
      return 'SQLite confirmó entrada, salida, entrada de día nuevo y cero filas para el documento inválido.';
    }],
    'PW-07': ['Sincronización tras corte real de API', async ({ admin, kiosk, output }) => {
      const user = await login(admin, environment.login);
      await stopApi();
      let mark;
      try {
        await assert.rejects(() => http('/health'));
        await sendMark(kiosk, '82000013');
        [mark] = await localMarks(admin, '82000013', 1);
        assert.equal(mark.sync_status, 'pendiente');
        assert.match(mark.id_local, /^[0-9a-f-]{36}$/);
        assert.equal(sql(`SELECT COUNT(*) FROM sync_asistencias WHERE id_operacion_local='${mark.id_local}';`), '0');
        const before = await readState(admin);
        assert.ok(before.syncQueue.some(item => item.id_local === mark.id_local && item.sync_status === 'pendiente'));
        await admin.getByRole('button', { name: /Cola de Sync/ }).click();
        await admin.getByText('82000013', { exact: true }).first().waitFor();
        await admin.screenshot({ path: path.join(output, 'PW-07-pendiente.png') });
      } finally {
        await startApi();
      }
      await admin.evaluate(() => window.electronAPI.forceSync());
      await eventually(() => readState(admin), state => state.records.some(
        item => item.id_local === mark.id_local && item.sync_status === 'sincronizado',
      ) && !state.syncQueue.some(item => item.id_local === mark.id_local), 'La marca sigue en la cola tras reconectar.', 15000);
      const reply = await http('/attendance/synced-marks', { token: user.access_token });
      assert.equal(reply.status, 200);
      assert.ok((await reply.json()).some(item => item.local_id === mark.id_local && item.tipo_marca === mark.type));
      return 'Durante el corte la marcación quedó Pendiente en SQLite. Al recuperar la API cambió a Sincronizado y conservó el ID central.';
    }],
    'PW-08': ['Filtros combinados y orden del historial', async ({ admin }) => {
      await login(admin, environment.login);
      await localMarks(admin, '82000021', 3);
      await admin.getByRole('button', { name: /Registro del Dia/ }).click();
      const filter = admin.getByRole('textbox', { name: 'Filtrar por DNI o nombre' });
      await admin.getByLabel('Filtrar por fecha').fill('2026-07-07');
      for (const value of ['82000021', 'Teresa']) {
        await filter.fill(value);
        const rows = admin.locator('tbody tr');
        await eventually(() => rows.count(), count => count === 2, 'La combinación de filtros no devolvió las dos filas esperadas.');
        const texts = await rows.allTextContents();
        assert.ok(texts.every(text => text.includes('82000021')));
        assert.match(texts[0], /SALIDA/);
        assert.match(texts[1], /ENTRADA/);
      }
      return 'DNI y nombre devolvieron las dos marcas del día, con Salida antes de Entrada.';
    }],
    'PW-09': ['Consulta y exportación agrupada de reportes', async ({ app, admin, output }) => {
      const user = await login(admin, environment.login);
      await localMarks(admin, '82000036', 2);
      const options = { token: user.access_token };
      const result = await http(reportRoute('2026-07-08', '2026-07-09'), options);
      assert.equal(result.status, 200);
      assert.deepEqual((await result.json()).map(row => [row.user_id, row.total_entradas, row.total_salidas]), [['82000036', 1, 1]]);
      assert.equal((await http(reportRoute('2026-07-10', '2026-07-08'), options)).status, 400);
      assert.equal((await http(reportRoute('2026-01-01', '2026-05-01'), options)).status, 400);
      await admin.getByRole('button', { name: 'Reportes PDF' }).click();
      await admin.getByLabel('Fecha inicio').fill('2026-07-08');
      await admin.getByLabel('Fecha fin').fill('2026-07-09');
      const filename = path.join(output, 'PW-09-reporte.xlsx');
      await app.evaluate(({ session }, destination) => {
        const downloadSession = session.defaultSession;
        globalThis.qaXlsxDownload = new Promise(resolve => {
          const listener = (_event, item) => {
            item.setSavePath(destination);
            item.once('done', (_completed, state) => {
              clearTimeout(deadline);
              resolve(state);
            });
          };
          const deadline = setTimeout(() => {
            downloadSession.removeListener('will-download', listener);
            resolve('sin descarga terminada');
          }, 15000);
          downloadSession.once('will-download', listener);
        });
      }, filename);
      const [excel] = await Promise.all([
        endpoint(admin, '/attendance/report/excel', 'POST'),
        admin.getByRole('button', { name: 'Descargar Excel', exact: true }).click(),
      ]);
      assert.ok(excel.ok(), 'La API debe entregar el XLSX para descarga');
      const downloadState = await app.evaluate(() => globalThis.qaXlsxDownload);
      assert.equal(downloadState, 'completed', 'Electron debe guardar la descarga');
      const book = new ExcelJS.Workbook();
      await book.xlsx.readFile(filename);
      const sheet = book.getWorksheet('Control de Personal');
      assert.equal(sheet.rowCount, 6);
      assert.equal(sheet.getCell('C6').value, 'Elena');
      assert.equal(typeof sheet.getCell('G6').value, 'string');
      assert.equal(sheet.getCell('H6').value, null);
      return 'La API devolvió una entrada y una salida. El XLSX contiene una fila y la hora de entrada. Los rangos inválidos devolvieron 400.';
    }],
    'PW-10': ['Cierre de sesión y recarga', async ({ admin }) => {
      await login(admin, environment.login);
      const keys = ['ast_access_token', 'ast_refresh_token', 'ast_user'];
      const session = () => admin.evaluate(items => {
        const tokens = window.electronAPI.getAuthStateSync();
        return {
          tokens: [Boolean(tokens?.accessToken), Boolean(tokens?.refreshToken)],
          local: items.map(key => Boolean(localStorage.getItem(key))),
        };
      }, keys);
      assert.deepEqual(await session(), { tokens: [true, true], local: [false, false, true] });
      await logout(admin);
      await admin.reload();
      await admin.getByPlaceholder('Usuario', { exact: true }).waitFor();
      assert.deepEqual(await session(), { tokens: [false, false], local: [false, false, false] });
      return 'Tras recargar se mantuvo el formulario. Electron eliminó ambos tokens y localStorage quedó sin usuario ni tokens.';
    }],
  };
}

module.exports = { buildCases, seed };
