const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');

const repo = __dirname;
const api = path.join(repo, 'api');

function execute(command, args, cwd = repo) {
  const child = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (child.error) throw child.error;
  return child.status ?? 1;
}

function outputDirectory(guide) {
  const stamp = new Date().toISOString().replace(/[-:.]/g, '');
  const directory = path.join(api, 'coverage', `${guide}-${stamp}`);
  console.log(`Resultados en ${path.relative(repo, directory)}`);
  return directory;
}

function jmeterJar() {
  const jar = 'ApacheJMeter.jar';
  const candidates = [
    process.env.JMETER_JAR,
    process.env.JMETER_HOME && path.join(process.env.JMETER_HOME, 'bin', jar),
    path.join(repo, '.local', 'qa-tools', 'apache-jmeter-5.6.3', 'bin', jar),
    path.join(repo, '..', 'tmp', 'infounsa-qa', 'jmeter', 'apache-jmeter-5.6.3', 'bin', jar),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const absolute = path.resolve(repo, candidate);
    if (existsSync(absolute)) return absolute;
  }
  throw new Error('No encontré JMeter. Ejecuta node .\\instalar.cjs --pruebas o configura JMETER_HOME.');
}

function run(guide, args) {
  switch (guide) {
    case 'g07': {
      if (args.length) throw new Error('G07 se ejecuta sin argumentos.');
      const directory = outputDirectory('g07');
      const jestConfig = require(path.join(api, 'jest.g07.config.js'));
      const coverage = path.relative(path.resolve(api, jestConfig.rootDir), path.join(directory, 'cobertura'));
      const unit = execute(process.env.ComSpec || 'cmd.exe', [
        '/d', '/c', 'npm.cmd run test:g07 -- --coverageDirectory ' + coverage,
      ], api);
      if (unit !== 0) return unit;
      return execute(process.execPath, [
        path.join(api, 'scripts', 'demostrar-defecto-g07.cjs'),
        path.join(directory, 'defecto'),
      ], api);
    }
    case 'g08': {
      const jar = jmeterJar();
      return execute(process.execPath, ['qa/g08/run.cjs', outputDirectory('g08'), jar, ...args]);
    }
    case 'g09':
      return execute(process.execPath, ['qa/g09/run.cjs', outputDirectory('g09'), ...args]);
    case undefined:
    case '--help':
    case '-h':
      console.log([
        'node pruebas.cjs g07',
        'node pruebas.cjs g08 [--smoke]',
        'node pruebas.cjs g09 [PW-01 ... PW-10]',
      ].join('\n'));
      return 0;
    default:
      throw new Error('Guía desconocida. Usa g07, g08 o g09.');
  }
}

try {
  const [guide, ...args] = process.argv.slice(2);
  process.exitCode = run(guide?.toLowerCase(), args);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
