const base = require('./jest.config');

module.exports = {
  ...base,
  collectCoverageFrom: [
    'common/auth/roles.guard.ts',
    'modules/auth/auth.service.ts',
    'modules/users/users.service.ts',
    'modules/users/users-import.controller.ts',
    'modules/attendance/attendance.service.ts',
    'modules/attendance/attendance-report-excel.helper.ts',
  ],
  coverageDirectory: '<rootDir>/../coverage/g07',
  coverageReporters: ['text', 'json-summary', 'html'],
  coverageThreshold: { global: { lines: 80 } },
};
