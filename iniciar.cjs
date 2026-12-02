const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomBytes } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');

const root = __dirname;
const api = path.join(root, 'api');
const desktop = path.join(root, 'desktop');
const dbName = 'asistencia_local';
const verify = process.argv.includes('--verificar');
const sqlFolder = path.join(root, 'database', 'init');
const demoSede = '84c8a8ca-8ea4-41e9-add6-2b077bcd701a';

function mysqlBin() {
  const parent = path.join(process.env.ProgramFiles || 'C:/Program Files', 'MySQL');
  const installed = fs.existsSync(parent)
    ? fs.readdirSync(parent).filter(name => /^MySQL Server /.test(name)).sort().reverse()
    : [];
  const candidates = [process.env.MYSQL_HOME, ...installed.map(name => path.join(parent, name))];
  const base = candidates.find(dir => dir && fs.existsSync(path.join(dir, 'bin', 'mysqld.exe')));
  if (!base) throw new Error('Se requiere MySQL Server. Si está en otra ruta, define MYSQL_HOME con su carpeta.');
  return path.join(base, 'bin');
}

function resolveLocalPort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const selected = server.address().port;
      server.close(() => resolve(selected));
    });
  });
}

function build(cwd, script, args = []) {
  const result = spawnSync(process.execPath, [path.join(cwd, script), ...args], {
    cwd, stdio: 'inherit', windowsHide: true,
  });
  if (result.status !== 0) throw new Error(`Falló la compilación en ${path.basename(cwd)}.`);
}

function background(local, file, args, label, options) {
  const log = fs.openSync(path.join(local, label + '.log'), 'a');
  const child = spawn(file, args, { ...options, stdio: ['ignore', log, log], windowsHide: true });
  fs.closeSync(log);
  child.on('error', error => console.error(error.message));
  return child;
}

async function until(probe, child, label) {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    if (await probe()) return;
    await wait(500);
  }
  throw new Error(`${label} no respondió. Revisa los registros de la carpeta .local.`);
}

async function run({ dataDirectory = path.join(root, '.local'), apiPort: requestedPort = 43000, onReady } = {}) {
  const local = path.resolve(dataDirectory);
  const dbData = path.join(local, 'mysql');
  const localConfig = path.join(local, 'credenciales.json');
  const mysql = mysqlBin();
  const electron = path.join(desktop, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (!fs.existsSync(electron) || !fs.existsSync(path.join(api, 'src', 'generated', 'prisma', 'client.ts'))) {
    throw new Error('Faltan dependencias o el cliente Prisma. Sigue el paso de instalación del README.');
  }
  const apiPort = await resolveLocalPort(requestedPort).catch(error => {
    if (error.code !== 'EADDRINUSE') throw error;
    throw new Error(`El puerto ${requestedPort} está ocupado. Cierra el servicio que lo usa antes de iniciar esta copia.`);
  });
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  console.log('Compilando Asistencia…');
  build(api, 'node_modules/typescript/bin/tsc', ['--incremental', 'false']);
  build(desktop, 'node_modules/typescript/bin/tsc');
  build(desktop, 'node_modules/vite/bin/vite.js', ['build']);

  fs.mkdirSync(local, { recursive: true });
  if (!fs.existsSync(localConfig)) {
    const random = () => randomBytes(18).toString('hex');
    fs.writeFileSync(localConfig, JSON.stringify({
      root: random(), database: random(), jwt: random(), admin: 'Ast-' + randomBytes(6).toString('hex'),
    }, null, 2));
  }
  const config = JSON.parse(fs.readFileSync(localConfig, 'utf8'));
  const dbPort = await resolveLocalPort(0);
  const mysqlArgs = ['--no-defaults', `--basedir=${path.dirname(mysql)}`, `--datadir=${dbData}`];
  const clientArgs = ['--no-defaults', '--protocol=TCP', '--host=127.0.0.1',
    `--port=${dbPort}`, '--user=root', '--connect-timeout=2', '--default-character-set=utf8mb4'];
  const withPassword = { ...process.env, MYSQL_PWD: config.root };
  const emptyPassword = { ...process.env, MYSQL_PWD: '' };
  const query = (sql, database, env = withPassword) => spawnSync(path.join(mysql, 'mysql.exe'),
    [...clientArgs, '--batch', '--skip-column-names', ...(database ? [database] : [])],
    { input: sql, encoding: 'utf8', env, windowsHide: true, timeout: 15000 });
  const apply = (sql, label, database, env) => {
    const result = query(sql, database, env);
    if (result.status !== 0) {
      const firstError = result.stderr?.split(/\r?\n/).find(line => line.startsWith('ERROR'));
      throw new Error(`${label}: ${firstError || 'el cliente MySQL no pudo terminar'}`);
    }
  };

  if (!fs.existsSync(path.join(dbData, 'mysql'))) {
    const log = fs.openSync(path.join(local, 'mysql.log'), 'a');
    const init = spawnSync(path.join(mysql, 'mysqld.exe'), [...mysqlArgs, '--initialize-insecure', '--console'],
      { stdio: ['ignore', log, log], windowsHide: true, timeout: 60000 });
    fs.closeSync(log);
    if (init.status !== 0) throw new Error('No se pudo inicializar la base local. Revisa .local/mysql.log.');
  }
  const db = background(local, path.join(mysql, 'mysqld.exe'),
    [...mysqlArgs, '--bind-address=127.0.0.1', `--port=${dbPort}`, '--mysqlx=OFF', '--console'], 'mysql', { cwd: local });
  let apiProcess;
  let clientProcess;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    for (const processToStop of [clientProcess, apiProcess]) {
      if (processToStop?.exitCode === null) processToStop.kill();
    }
    if (db.exitCode !== null) return;
    for (const env of [withPassword, emptyPassword]) {
      const result = spawnSync(path.join(mysql, 'mysqladmin.exe'), [...clientArgs, 'shutdown'],
        { env, windowsHide: true, stdio: 'ignore', timeout: 6000 });
      if (result.status === 0) return;
    }
    db.kill();
  }
  function interrupt() {
    close();
    process.exit(0);
  }
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);

  try {
    await until(() => query('SELECT 1;').status === 0 ||
      query('SELECT 1;', null, emptyPassword).status === 0, db, 'MySQL local');
    if (query('SELECT 1;').status !== 0) {
      apply(`ALTER USER 'root'@'localhost' IDENTIFIED BY '${config.root}';`, 'Configuración de MySQL', null, emptyPassword);
    }

    const initialized = path.join(local, 'asistencia-inicializada');
    if (!fs.existsSync(initialized)) {
      apply(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4;
        CREATE USER IF NOT EXISTS 'asistencia_app'@'localhost' IDENTIFIED BY '${config.database}';
        GRANT SELECT, INSERT, UPDATE, DELETE ON \`${dbName}\`.* TO 'asistencia_app'@'localhost';`, 'Preparación de la base');
      const original = fs.readFileSync(path.join(sqlFolder, '001_create_attendance_schema.sql'), 'utf8');
      const ddl = original.split(/^INSERT IGNORE INTO roles/m)[0];
      const index = /^CREATE INDEX (\w+) ON (\w+) \(.+\);\r?$/gm;
      apply(ddl.replace(index, ''), 'Esquema inicial', dbName);
      for (const [statement, name, table] of ddl.matchAll(index)) {
        const found = query(`SELECT COUNT(*) FROM information_schema.statistics
          WHERE table_schema = DATABASE() AND table_name = '${table}' AND index_name = '${name}';`, dbName);
        if (found.status !== 0) throw new Error('No se pudo verificar el esquema de Asistencia.');
        if (found.stdout.trim() === '0') apply(statement, 'Índice de Asistencia', dbName);
      }
      apply(fs.readFileSync(path.join(sqlFolder, '002_align_prisma_mysql_schema.sql'), 'utf8'), 'Migración de Asistencia', dbName);
      const bcrypt = require(path.join(api, 'node_modules', 'bcrypt'));
      const hash = bcrypt.hashSync(config.admin, 10);
      apply(`INSERT IGNORE INTO roles (id, name) VALUES (1, 'administrador'), (2, 'operador'), (3, 'usuario');
        INSERT IGNORE INTO sedes (id, name, code) VALUES (1, 'Sede QA', 'SEDE_QA');
        INSERT IGNORE INTO users (username, email, password, full_name, nombres, apellido_paterno, apellido_materno, role_id, sede_id)
            VALUES ('admin_local', 'admin@asistencia.invalid', '${hash}', 'Administrador local', 'Administrador', 'Local', '', 1, 1);
        INSERT IGNORE INTO sync_sedes (id, nombre, estado) VALUES ('${demoSede}', 'Sede QA', TRUE);
        INSERT IGNORE INTO sync_terminales (id, sede_id, estado) VALUES ('TERM-001', '${demoSede}', TRUE);
        INSERT IGNORE INTO sync_usuarios (id, dni, nombre_completo, nombres, apellido_paterno, apellido_materno, estado)
            VALUES ('70000001', '70000001', 'Persona Demo', 'Persona', 'Demo', '', TRUE);`, 'Datos ficticios', dbName);
      fs.writeFileSync(initialized, 'Base preparada.\n');
    }

    async function startApi() {
      if (apiProcess?.exitCode === null && apiProcess.signalCode === null) return;
      apiProcess = background(local, process.execPath, [path.join(api, 'dist', 'main.js')], 'api', {
        cwd: onReady ? local : api,
        env: {
          ...process.env, NODE_ENV: 'development', PORT: String(apiPort), MYSQL_SSL: 'false', JWT_SECRET: config.jwt,
          MYSQL_CACHING_RSA_PUBLIC_KEY_FILE: path.join(dbData, 'public_key.pem'),
          DATABASE_URL: `mysql://asistencia_app:${config.database}@127.0.0.1:${dbPort}/${dbName}`,
        },
      });
      await until(async () => {
        try {
          const response = await fetch(apiUrl + '/health', { signal: AbortSignal.timeout(1400) });
          return response.ok && (await response.json()).database === 'connected';
        } catch { return false; }
      }, apiProcess, 'API de Asistencia');
    }
    await startApi();
    console.log(`API conectada a MySQL. ${apiUrl}/health`);

    if (onReady) {
      await onReady({
        url: apiUrl,
        electron,
        desktop,
        login: { username: 'admin_local', password: config.admin },
        pids: () => ({ api: apiProcess.pid, mysql: db.pid }),
        sql: statement => {
          const result = query(statement, dbName);
          if (result.status !== 0) throw new Error(result.stderr || 'No se pudo ejecutar SQL de prueba.');
          return result.stdout.trim();
        },
        stopApi: async () => {
          if (apiProcess.exitCode !== null || apiProcess.signalCode !== null) return;
          const stopped = once(apiProcess, 'exit');
          apiProcess.kill();
          await stopped;
        },
        startApi,
      });
      return;
    }

    if (verify) {
      const response = await fetch(apiUrl + '/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin_local', password: config.admin }),
      });
      if (!response.ok || !(await response.json()).access_token) throw new Error('La cuenta local no pudo autenticarse.');
      const probe = spawnSync(electron, ['-e', `
        const db = new (require('@journeyapps/sqlcipher').Database)(':memory:');
        db.get('PRAGMA cipher_version', (error, row) => {
          if (error || !row?.cipher_version) process.exitCode = 1;
          else console.log('SQLCipher ' + row.cipher_version + ' disponible en Electron.');
          db.close();
        });
      `], { cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        windowsHide: true, stdio: 'inherit', timeout: 12000 });
      if (probe.status !== 0) throw new Error('Electron no pudo cargar SQLCipher.');
      console.log('Cuenta local autenticada. Cliente de escritorio compilado.');
      return;
    }
    fs.mkdirSync(path.join(local, 'escritorio'), { recursive: true });
    const clientEnv = { ...process.env, ASISTENCIA_PERFIL_LOCAL: path.join(local, 'escritorio') };
    delete clientEnv.ELECTRON_RUN_AS_NODE;
    console.log('Kiosco: DNI 70000001. Panel: Ctrl+Alt+A.');
    console.log(`Usuario: admin_local  Contraseña local: ${config.admin}`);
    await new Promise((resolve, reject) => {
      clientProcess = spawn(electron, ['.'], { cwd: desktop, env: clientEnv, stdio: 'inherit' });
      clientProcess.once('error', reject);
      clientProcess.once('exit', code => code === 0 ? resolve() : reject(new Error(`Electron terminó con código ${code}.`)));
    });
  } finally {
    close();
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

module.exports = { run };

if (require.main === module) {
  run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
