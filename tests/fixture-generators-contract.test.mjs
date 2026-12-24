/**
 * Every script that writes a committed file has one entry in `scripts/fixture-generators.mjs`, saying what keeps that
 * file equal to what the script writes now: the build remakes it, a check compares it, or it is recorded from writers
 * no build here has, with the test that reads it. A script with no entry is a file that can drift from its script
 * unseen, as the served stores' keys and the Cellucid-ready files' field names did.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { FIXTURE_GENERATORS } from '../scripts/fixture-generators.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPTS = path.join(ROOT, 'scripts');

/** The scripts that write committed files: `generate-*` and `build-*` here, and each corpus folder's generator. */
function writingScripts(folder = SCRIPTS) {
  const top = readdirSync(folder).filter(name => /^(?:generate|build)-[\w-]+\.(?:py|mjs|R)$/.test(name));
  const corpora = readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.endsWith('-corpus'))
    .flatMap(entry => readdirSync(path.join(folder, entry.name)).filter(name => /^generate\.(?:py|R)$/.test(name)).map(name => `${entry.name}/${name}`));
  return [...top, ...corpora].sort();
}

test('every script that writes a committed file says what keeps the file equal to what it writes', () => {
  const listed = FIXTURE_GENERATORS.map(entry => entry.script);
  assert.deepEqual(listed.filter((script, at) => listed.indexOf(script) !== at), [], 'a script has one entry');
  assert.deepEqual([...listed].sort(), writingScripts(), 'the entries are exactly the scripts that write committed files');
  for (const entry of FIXTURE_GENERATORS) {
    assert.ok(['build', 'references', 'shared', 'built', 'contract', 'recorded'].includes(entry.how), `${entry.script}: a known way (${entry.how})`);
    if (entry.how === 'build') assert.ok(entry.script.endsWith('.py'), `${entry.script}: the build runs Python scripts`);
    if (entry.how === 'contract' || entry.how === 'recorded') {
      assert.ok(entry.by && existsSync(path.join(ROOT, entry.by)), `${entry.script}: the test that holds it (${entry.by}) exists`);
    }
    if (entry.how === 'recorded') assert.ok(entry.why, `${entry.script}: says why the build does not make it`);
  }
});
