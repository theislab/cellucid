/**
 * Whether a host is this machine, in its two senses (`utils/loopback.js`):
 * a loopback host a browser trusts over plain HTTP (where a secret may go:
 * `ALLOWED_ORIGINS`, a local relay) and this machine (served stores, the
 * address box, kept parts), which adds `0.0.0.0`. Exact tables per host
 * form; the origin allowlist answers by the first (one table, not a second
 * copy that lacks lower-casing or a bare `::1`). And whether it is this
 * machine or one on its own network, which a page does not read because a
 * file from elsewhere names it.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { isLocalNetworkHost, isLoopbackHostname, isSecureContextLoopbackHost } from '../assets/js/utils/loopback.js';
import { parseOriginAllowlist } from '../assets/js/utils/origin-allowlist.js';

// host -> [trusted over plain HTTP, this machine]
const HOSTS = [
  ['localhost', true, true],
  ['LOCALHOST', true, true],
  ['LocalHost', true, true],
  ['foo.localhost', true, true],
  ['a.b.localhost', true, true],
  ['127.0.0.1', true, true],
  ['127.0.0.2', true, true],
  ['127.255.255.255', true, true],
  ['[::1]', true, true],
  ['::1', true, true],
  ['0.0.0.0', false, true],
  ['localhost.evil.com', false, false],
  ['localhost.example', false, false],
  ['127.0.0.1.nip.io', false, false],
  ['127.0.0.1.example', false, false],
  ['xlocalhost', false, false],
  ['localhost.', false, false],
  ['128.0.0.1', false, false],
  ['10.0.0.1', false, false],
  ['192.168.1.5', false, false],
  ['[::2]', false, false],
  ['[::]', false, false],
  ['[::ffff:7f00:1]', false, false],
  ['example.com', false, false],
  ['', false, false],
];

test('each host form: trusted over plain HTTP, and this machine', () => {
  for (const [host, trusted, here] of HOSTS) {
    assert.equal(isSecureContextLoopbackHost(host), trusted, `trusted: ${JSON.stringify(host)}`);
    assert.equal(isLoopbackHostname(host), here, `this machine: ${JSON.stringify(host)}`);
  }
});

test('this machine or one on its network, however its address is written', () => {
  const at = address => isLocalNetworkHost(new URL(address).hostname);
  for (const address of [
    'http://localhost:8765/', 'http://LOCALHOST./', 'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0.0.0.0/',
    'http://[::1]/', 'http://[::]/', 'http://[::ffff:192.168.0.1]/', 'http://[fd00::12]/', 'http://[fe80::1]/',
    'http://10.0.0.1/', 'http://172.16.0.1/', 'http://172.31.255.1/', 'http://192.168.1.5/', 'http://169.254.169.254/', 'http://printer/', 'http://nas.local/',
  ]) assert.equal(at(address), true, address);
  for (const address of [
    'https://example.org/', 'https://zenodo.org/', 'http://172.15.0.1/', 'http://172.32.0.1/', 'http://11.0.0.1/', 'http://192.169.0.1/', 'http://[2001:db8::1]/',
    'https://localhost.example.org/', 'https://127.0.0.1.nip.io/',
  ]) assert.equal(at(address), false, address);
});

test('an origin allowlist takes plain HTTP only on a trusted loopback host, never 0.0.0.0', () => {
  const fail = message => Object.assign(new Error(message), { refused: true });
  const answer = raw => {
    try {
      return [...parseOriginAllowlist(raw, fail)];
    } catch (error) {
      assert.equal(error.refused, true, raw);
      return 'refused';
    }
  };
  const allowed = [
    'http://localhost:8000',
    'http://foo.localhost:8000',
    'http://127.0.0.1:8000',
    'http://127.0.0.2',
    'http://[::1]:3000',
    'https://app.example',
    'https://0.0.0.0',
  ];
  for (const origin of allowed) assert.deepEqual(answer(origin), [origin], origin);
  for (const origin of [
    'http://0.0.0.0:8000',
    'http://localhost.evil.com',
    'http://127.0.0.1.nip.io',
    'http://192.168.1.5',
    'http://app.example',
    // The URL parser writes a host in lower case: the entry is not its own origin, so not exact.
    'http://LOCALHOST:8000',
  ]) {
    assert.equal(answer(origin), 'refused', origin);
  }
});
