/**
 * The two design-token validators `assets/css/README.md` names run with the
 * contract suite: `validate-tokens.js` in design-token-validator-contract,
 * `validate-token-types.js` here, so `types/design-tokens.d.ts` cannot drift
 * from the token files (a missing token, a name that no longer exists, a
 * sidebar bound that disagrees with the bounds the sidebar is clamped to).
 */
// It runs a validator as a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runChild } from './helpers/sync-child.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('scripts/validate-token-types.js passes', () => {
  const script = 'scripts/validate-token-types.js';
  const run = runChild(process.execPath, [script], { cwd: ROOT, encoding: 'utf8' });
  assert.ifError(run.error);
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('opacities come from the opacity scale', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const offenders = [];
  for (const folder of ['components', 'layouts', 'base', 'utilities']) {
    const directory = path.join(ROOT, 'assets', 'css', folder);
    for (const name of readdirSync(directory).filter(file => file.endsWith('.css'))) {
      readFileSync(path.join(directory, name), 'utf8').split('\n').forEach((line, index) => {
        if (/(^|[\s;{])opacity:\s*0?\.\d+\s*;/.test(line)) offenders.push(`${folder}/${name}:${index + 1}: ${line.trim()}`);
      });
    }
  }
  assert.deepEqual(offenders, []);
});
