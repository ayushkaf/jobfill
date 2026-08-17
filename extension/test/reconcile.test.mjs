import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const lib = await import(pathToFileURL(join(here, '..', 'dist', 'engine.esm.js')).href);

const P = (h) => `https://${h}/*`;
const ID = (h) => `jf:site:${h}`;

/**
 * The reconciler decides what runs where. Every row here is an attack or a
 * regression that would put the extension somewhere the user did not put it.
 */
describe('reconcile never widens what the extension can reach', () => {
  const cases = [
    {
      name: 'granted + not registered + enabled -> register',
      input: { granted: [P('a.example')], registered: [], server: [{ host: 'a.example', status: 'enabled' }] },
      expect: { toRegister: ['a.example'], toUnregister: [] },
    },
    {
      name: 'granted + registered + server says disabled -> unregister',
      input: { granted: [P('a.example')], registered: [ID('a.example')], server: [{ host: 'a.example', status: 'disabled' }] },
      expect: { toRegister: [], toUnregister: [ID('a.example')] },
    },
    {
      name: 'registered for a host the server does not know -> unregister',
      input: { granted: [P('a.example')], registered: [ID('ghost.example')], server: [] },
      expect: { toRegister: [], toUnregister: [ID('ghost.example')] },
    },
    {
      name: 'THE CROSS-DEVICE TEST: server enabled but permission NOT granted here -> register nothing',
      input: { granted: [], registered: [], server: [{ host: 'a.example', status: 'enabled' }] },
      expect: { toRegister: [], toUnregister: [] },
    },
    {
      name: 'permission revoked but script still registered -> unregister',
      input: { granted: [], registered: [ID('a.example')], server: [{ host: 'a.example', status: 'enabled' }] },
      expect: { toRegister: [], toUnregister: [ID('a.example')] },
    },
    {
      name: 'BUILTIN: SEEK is never dynamically registered (static script already runs)',
      input: { granted: [P('www.seek.com.au')], registered: [], server: [{ host: 'www.seek.com.au', status: 'enabled' }] },
      expect: { toRegister: [], toUnregister: [] },
    },
    {
      name: 'ALL-SITES grant does NOT imply consent for a particular host',
      input: { granted: ['https://*/*'], registered: [], server: [{ host: 'a.example', status: 'enabled' }] },
      expect: { toRegister: [], toUnregister: [] },
    },
    {
      name: 'wildcard scheme grant likewise implies nothing',
      input: { granted: ['*://*/*'], registered: [], server: [{ host: 'a.example', status: 'enabled' }] },
      expect: { toRegister: [], toUnregister: [] },
    },
    {
      name: 'server unreachable -> change nothing at all',
      input: { granted: [P('a.example')], registered: [ID('b.example')], server: null },
      expect: { toRegister: [], toUnregister: [] },
    },
    {
      name: 'a subdomain grant does not cover its parent',
      input: { granted: [P('jobs.a.example')], registered: [], server: [{ host: 'a.example', status: 'enabled' }] },
      expect: { toRegister: [], toUnregister: [] },
    },
    {
      name: 'a parent grant does not cover a subdomain',
      input: { granted: [P('a.example')], registered: [], server: [{ host: 'jobs.a.example', status: 'enabled' }] },
      expect: { toRegister: [], toUnregister: [] },
    },
    {
      name: 'foreign registrations are left alone',
      input: { granted: [], registered: ['someone-elses-script'], server: [] },
      expect: { toRegister: [], toUnregister: [] },
    },
  ];

  for (const c of cases) {
    test(c.name, () => {
      assert.deepEqual(lib.planReconcile(c.input), c.expect);
    });
  }
});

describe('script ids round-trip', () => {
  test('id encodes the host and nothing else', () => {
    assert.equal(lib.scriptIdFor('a.example'), 'jf:site:a.example');
    assert.equal(lib.hostFromScriptId('jf:site:a.example'), 'a.example');
    assert.equal(lib.hostFromScriptId('unrelated'), null);
  });
});
