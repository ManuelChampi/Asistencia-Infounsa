/**
 * Contrato de regresión del cliente HTTP/HTTPS aislado del runtime Electron.
 *
 * @see ./remote-client.js
 * @see ../../../../api/src/modules/attendance/attendance.controller.ts
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRemoteClient } = require('./remote-client');

test('recognizes transient network failures', () => {
  const client = createRemoteClient({
    http: {},
    https: {},
    getAuthState: () => ({ accessToken: null, refreshToken: null }),
    saveAuthState: () => {},
  });

  assert.equal(client.isTransientNetworkError(new Error('ECONNRESET')), true);
  assert.equal(client.isTransientNetworkError(new Error('validation failed')), false);
});

test('sends authenticated JSON payload and parses response', async () => {
  let requestOptions;
  let writtenBody = '';
  const fakeHttp = {
    request(options, callback) {
      requestOptions = options;
      const response = {
        statusCode: 200,
        on(event, handler) {
          if (event === 'data') handler('{"processed_local_ids":["local-1"]}');
          if (event === 'end') handler();
        },
      };
      callback(response);
      return {
        on() {},
        write(body) { writtenBody = body; },
        end() {},
        destroy() {},
      };
    },
  };
  const client = createRemoteClient({
    http: fakeHttp,
    https: fakeHttp,
    getAuthState: () => ({ accessToken: 'jwt', refreshToken: null }),
    saveAuthState: () => {},
  });

  const response = await client.sendSyncRequest('http://localhost:43000', { registros: [] });

  assert.deepEqual(response, { processed_local_ids: ['local-1'] });
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.path, '/attendance/sync');
  assert.equal(requestOptions.headers.Authorization, 'Bearer jwt');
  assert.deepEqual(JSON.parse(writtenBody), { registros: [] });
});
