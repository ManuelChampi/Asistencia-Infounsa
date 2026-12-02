const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const api = path.resolve(__dirname, '..');
const output = path.resolve(api, process.argv[2] || 'coverage/g07-defecto');
const folder = path.join(api, 'src', 'modules', 'attendance');
const source = path.join(folder, 'attendance.service.ts');
const mutant = path.join(folder, 'attendance.service.g07-mutant.ts');
const original = fs.readFileSync(source);
const rule = 'if (diffDays > 90) {';
const weakenedRule = 'if (diffDays > 900) {';
const testId = 'UT-14';

function run(name, expected, moduleMapper) {
  const report = path.join(output, name + '.json');
  const args = [
    require.resolve('jest/bin/jest'),
    '--config', 'jest.config.js',
    '--runInBand',
    '--runTestsByPath', path.join(folder, 'attendance-reports.spec.ts'),
    '--testNamePattern', '^Reportes de asistencia ' + testId,
    '--json', '--outputFile', report,
  ];
  if (moduleMapper) args.push('--moduleNameMapper', JSON.stringify(moduleMapper));

  const child = spawnSync(process.execPath, args, { cwd: api, encoding: 'utf8' });
  fs.writeFileSync(path.join(output, name + '.log'), (child.stdout || '') + (child.stderr || ''));
  if (child.error) throw child.error;
  const data = JSON.parse(fs.readFileSync(report, 'utf8'));
  const executed = data.testResults.flatMap((suite) => suite.assertionResults)
    .filter((test) => test.status === 'passed' || test.status === 'failed');
  const expectedExit = expected === 'passed' ? 0 : 1;
  if (child.status !== expectedExit || executed.length !== 1 ||
      !executed[0].title.startsWith(testId) || executed[0].status !== expected) {
    throw new Error(`${name}: se esperaba ${testId} con estado ${expected}. Revisa el registro.`);
  }
  if (expected === 'failed' &&
      !executed[0].failureMessages.some((message) => message.includes('Received promise resolved instead of rejected'))) {
    throw new Error(`${name}: la aserción falló por un motivo distinto al límite de fechas.`);
  }
  return { fase: name, prueba: testId, estado: expected, codigoSalida: child.status };
}

const text = original.toString('utf8');
if (text.split(rule).length !== 2) {
  throw new Error('La regla de 90 días cambió. Revisa el caso antes de repetir el experimento.');
}
fs.mkdirSync(output, { recursive: true });

const before = run('01-antes', 'passed');
fs.writeFileSync(mutant, text.replace(rule, weakenedRule), { flag: 'wx' });
let experiment;
try {
  experiment = run('02-defecto-activado', 'failed', {
    '^\\./attendance\\.service$': '<rootDir>/modules/attendance/attendance.service.g07-mutant.ts',
  });
} finally {
  fs.unlinkSync(mutant);
}
const after = run('03-regresion', 'passed');

if (!fs.readFileSync(source).equals(original)) {
  throw new Error('La fuente original cambió durante el experimento.');
}
const result = {
  defecto: 'DEF-G07-01',
  requisito: 'RF-09',
  riesgo: 'RS-07',
  cambioTemporal: 'Límite del reporte de 90 a 900 días en la copia de prueba',
  fuenteSha256: createHash('sha256').update(original).digest('hex'),
  fases: [before, experiment, after],
};
fs.writeFileSync(path.join(output, 'resumen.json'), JSON.stringify(result, null, 2) + '\n');
console.log('UT-14 pasó, falló con el defecto y pasó otra vez. Evidencia en ' + output);
