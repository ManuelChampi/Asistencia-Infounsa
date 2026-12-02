const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const root = __dirname;
const api = path.join(root, 'api');
const desktop = path.join(root, 'desktop');
const tools = path.join(root, '.local', 'qa-tools');
const jmeterRelease = 'apache-jmeter-5.6.3';
const jmeterUrl = `https://archive.apache.org/dist/jmeter/binaries/${jmeterRelease}.zip`;
const jmeterSha512 = '387fadca903ee0aa30e3f2115fdfedb3898b102e6b9fe7cc3942703094bd2e65b235df2b0c6d0d3248e74c9a7950a36e42625fd74425368342c12e40b0163076';

function execute(label, command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error || result.status !== 0) {
    throw new Error(`${label}: ${result.error?.message || `salida ${result.status ?? result.signal}`}`);
  }
}

function npmCi(directory, env = process.env) {
  const label = path.relative(root, directory);
  console.log(`Instalando ${label}…`);
  execute(`npm ci en ${label}`, process.env.ComSpec || 'cmd.exe', [
    '/d', '/c', 'npm.cmd ci --include=dev --ignore-scripts=false --no-audit --no-fund',
  ], { cwd: directory, env });
}

function installApp() {
  npmCi(api, { ...process.env, DATABASE_URL: 'mysql://local:local@127.0.0.1:3306/asistencia_local' });
  if (!fs.existsSync(path.join(api, 'src', 'generated', 'prisma', 'client.ts'))) {
    throw new Error('npm ci no generó el cliente Prisma. Revisa la salida de la instalación de api.');
  }

  const electronEnv = { ...process.env };
  delete electronEnv.ELECTRON_SKIP_BINARY_DOWNLOAD;
  npmCi(desktop, electronEnv);
  const electron = path.join(desktop, 'node_modules', 'electron');
  const executable = path.join(electron, 'dist', 'electron.exe');
  if (!fs.existsSync(executable)) {
    execute('Descarga del ejecutable Electron', process.execPath, [path.join(electron, 'install.js')], {
      cwd: desktop, env: electronEnv,
    });
  }
  if (!fs.existsSync(executable)) throw new Error('La instalación de Electron no dejó electron.exe.');
}

function installPythonTools() {
  const environment = path.join(tools, 'python');
  const python = path.join(environment, 'Scripts', 'python.exe');
  if (!fs.existsSync(python)) {
    execute('Creación del entorno Python de G08', 'python', ['-m', 'venv', environment]);
  }
  execute('Instalación de psutil', python, ['-m', 'pip', 'install', '--disable-pip-version-check', 'psutil==6.1.1']);
}

async function installJmeter() {
  const configured = [
    process.env.JMETER_JAR,
    process.env.JMETER_HOME && path.join(process.env.JMETER_HOME, 'bin', 'ApacheJMeter.jar'),
  ];
  if (configured.some(candidate => candidate && fs.statSync(path.resolve(root, candidate), { throwIfNoEntry: false })?.isFile())) {
    console.log('Se usará la instalación de JMeter indicada en el entorno.');
    return;
  }
  const target = path.join(tools, jmeterRelease);
  if (fs.existsSync(path.join(target, 'bin', 'ApacheJMeter.jar'))) return;
  const staging = fs.mkdtempSync(path.join(tools, 'jmeter-'));
  const zip = path.join(staging, `${jmeterRelease}.zip`);
  try {
    console.log(`Descargando ${jmeterRelease} desde Apache…`);
    const response = await fetch(jmeterUrl, { signal: AbortSignal.timeout(180000) });
    if (!response.ok || !response.body) throw new Error(`Descarga de JMeter: HTTP ${response.status}.`);
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(zip, { flags: 'wx' }));

    const hash = createHash('sha512');
    for await (const chunk of fs.createReadStream(zip)) hash.update(chunk);
    if (hash.digest('hex') !== jmeterSha512) throw new Error('El ZIP de JMeter no coincide con el SHA-512 de Apache.');

    execute('Extracción de JMeter', 'powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Expand-Archive -LiteralPath $env:ASISTENCIA_JMETER_ZIP -DestinationPath $env:ASISTENCIA_JMETER_DEST -ErrorAction Stop',
    ], {
      env: { ...process.env, ASISTENCIA_JMETER_ZIP: zip, ASISTENCIA_JMETER_DEST: staging },
    });
    const extracted = path.join(staging, jmeterRelease);
    if (!fs.existsSync(path.join(extracted, 'bin', 'ApacheJMeter.jar'))) {
      throw new Error('El ZIP de JMeter no contiene bin\\ApacheJMeter.jar.');
    }
    fs.renameSync(extracted, target);
    console.log('JMeter 5.6.3 instalado con SHA-512 verificado.');
  } finally {
    if (fs.existsSync(zip)) fs.unlinkSync(zip);
    if (fs.readdirSync(staging).length === 0) fs.rmdirSync(staging);
  }
}

async function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log('node instalar.cjs [--pruebas]');
    return;
  }
  if (args.length > 1 || (args.length === 1 && args[0] !== '--pruebas')) {
    throw new Error('Uso: node instalar.cjs [--pruebas]');
  }
  if (process.platform !== 'win32') throw new Error('La instalación de Asistencia está preparada para Windows.');

  const withTests = args[0] === '--pruebas';
  if (withTests) {
    execute('Java para JMeter. Instala Java 17 y agrégalo a PATH', 'java', ['-version']);
    execute('Python para G08. Instala Python y agrégalo a PATH', 'python', ['--version']);
  }
  installApp();
  if (withTests) {
    fs.mkdirSync(tools, { recursive: true });
    npmCi(path.join(root, 'qa', 'g09'));
    installPythonTools();
    await installJmeter();
  }
  console.log('Instalación completada. Arranca con node .\\iniciar.cjs');
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
