// What the community-annotation Worker and the Cellucid page must agree on has
// one home each: `worker-contract.js` (the Worker's version, route inventory,
// headers and callback fragment) and `utils/origin-allowlist.js` (the
// ALLOWED_ORIGINS rule, its loopback hosts `utils/loopback.js`
// `isSecureContextLoopbackHost`). The Worker bundles them, and every page
// module imports them: no module declares one again (a rule over the whole
// tree). The one copy that cannot import is held to the shared answers here:
// the agent relay (`relay/http.js`, its own Worker). The classic head script
// that takes the callback fragment out of the address before any module loads
// is run against the contract's fields in `auth-fragment-init-contract`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import worker from '../annotation-worker/worker.js';
import * as contract from '../assets/js/app/community-annotations/worker-contract.js';
import * as originAllowlist from '../assets/js/utils/origin-allowlist.js';
import * as loopback from '../assets/js/utils/loopback.js';
import * as relayHttp from '../relay/http.js';
import { sourceFiles } from './helpers/source-files.mjs';
import { withMockedFetch } from './helpers/worker-fetch.mjs';

const { parseOriginAllowlist } = originAllowlist;
const { isSecureContextLoopbackHost } = loopback;
const ENV = Object.freeze({
  ALLOWED_ORIGINS: 'https://app.example',
  GITHUB_CLIENT_ID: 'client-id',
  GITHUB_CLIENT_SECRET: 'client-secret',
});

/**
 * The shared modules, by their path from the repository's root, and the copies
 * each may have: the relay is a Worker of its own that bundles nothing of the
 * page's, so it keeps the loopback rule, held to the shared answers below.
 */
const HOMES = Object.freeze([
  ['assets/js/app/community-annotations/worker-contract.js', contract, {}],
  ['assets/js/utils/origin-allowlist.js', originAllowlist, {}],
  ['assets/js/utils/loopback.js', loopback, { 'relay/http.js': ['isSecureContextLoopbackHost'] }],
]);

/** For each of `names`, the source files that declare it themselves, at any depth (one pass over each file). */
function declaring(sources, names) {
  const alternatives = names.join('|');
  const declaration = new RegExp(`\\b(?:(?:const|let|var)\\s+(${alternatives})\\s*=|function\\s*\\*?\\s*(${alternatives})\\s*\\()`, 'g');
  const found = new Map(names.map(name => [name, new Set()]));
  for (const source of sources) {
    for (const match of source.text.matchAll(declaration)) found.get(match[1] ?? match[2]).add(source.file);
  }
  return found;
}

test('the Worker answers with the shared version, identity and route inventory', async () => {
  const root = await worker.fetch(new Request('https://worker.example/'), ENV);
  assert.deepEqual(await root.json(), {
    status: 'ok',
    service: contract.WORKER_SERVICE,
    contractVersion: contract.WORKER_CONTRACT_VERSION,
    endpoints: [...contract.WORKER_ENDPOINTS],
  });
  await withMockedFetch(async () => new Response('{"data":{"lookupCells":[]}}', { status: 200 }), async () => {
    const lookup = await worker.fetch(new Request('https://worker.example/cap/lookup-cells', {
      method: 'POST',
      headers: { Origin: 'https://app.example', 'Content-Type': 'application/json' },
      body: '{"kind":"name","term":"T cell","limit":1}',
    }), ENV);
    assert.equal((await lookup.json()).contractVersion, contract.WORKER_CONTRACT_VERSION);
  });
});

test('what the Worker and the page share is declared only in its home, anywhere in the app or the two Workers', () => {
  const sources = ['assets/js', 'annotation-worker', 'relay'].flatMap(folder => sourceFiles(folder, { enter: name => name !== 'vendor' })
    .map(({ path, relative }) => ({ file: `${folder}/${relative}`, text: readFileSync(path, 'utf8') })));
  const copies = [];
  for (const [home, module, allowed] of HOMES) {
    const names = Object.keys(module);
    assert.ok(names.length > 0, `${home} exports what it shares`);
    for (const [name, files] of declaring(sources, names)) {
      assert.ok(files.has(home), `${home} declares ${name}`);
      for (const file of files) {
        if (file !== home && !allowed[file]?.includes(name)) copies.push(`${file} declares ${name} (import it from ${home})`);
      }
    }
  }
  assert.deepEqual(copies, []);
});

test('the agent relay\'s loopback hosts and ALLOWED_ORIGINS rule answer as the shared ones', () => {
  for (const hostname of [
    'localhost', 'LOCALHOST', 'a.localhost', 'a.b.localhost', '127.0.0.1', '127.0.0.2', '127.1.2.3', '127.255.255.255',
    '[::1]', '::1', '0.0.0.0', '128.0.0.1', '[::2]', '[::ffff:7f00:1]', 'localhost.example', 'localhost.evil.com',
    'example.com', '127.0.0.1.example', '127.0.0.1.nip.io', 'xlocalhost', 'localhost.', '',
  ]) {
    assert.equal(relayHttp.isSecureContextLoopbackHost(hostname), isSecureContextLoopbackHost(hostname), hostname);
  }
  const bindings = { idFromName() {} };
  const relayAnswer = raw => {
    try {
      return [...relayHttp.relayEnvironment({
        RELAY_SIGNING_KEY: 'k'.repeat(43),
        ALLOWED_ORIGINS: raw,
        PAIRING: bindings,
        APPROVAL: bindings,
      }).allowedOrigins];
    } catch (error) {
      assert.equal(error.status, 500);
      return 'refused';
    }
  };
  const sharedAnswer = raw => {
    try {
      return [...parseOriginAllowlist(raw, message => Object.assign(new Error(message), { status: 500 }))];
    } catch (error) {
      assert.equal(error.status, 500);
      return 'refused';
    }
  };
  const corpus = [
    'https://app.example',
    'https://app.example,http://localhost:8000',
    'https://app.example, http://localhost:8000',
    'https://app.example/',
    'http://app.example',
    'http://127.0.0.1:8000',
    'http://127.255.0.1',
    'http://[::1]:3000',
    'http://a.localhost',
    'http://0.0.0.0:8000',
    'http://192.168.1.5',
    '*',
    '',
    ',',
    'https://a.example,',
    'https://a.example,https://a.example',
    'https://user:pw@a.example',
    'HTTPS://A.EXAMPLE',
    'https://a.example:443',
    'https://a.example:8443',
    'https://xn--bcher-kva.example',
    'https://bücher.example',
    'https://a.example?x',
    'https://a.example#x',
    'file:///x',
    'ftp://a.example',
  ];
  let accepted = 0;
  for (const raw of corpus) {
    const shared = sharedAnswer(raw);
    assert.deepEqual(relayAnswer(raw), shared, JSON.stringify(raw));
    if (shared !== 'refused') accepted += 1;
  }
  assert.ok(accepted >= 5 && accepted < corpus.length);
});
