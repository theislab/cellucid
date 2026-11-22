// It runs the validator as a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { runChild } from './helpers/sync-child.mjs';

const VALIDATOR_PATH = fileURLToPath(
  new URL('../scripts/validate-tokens.js', import.meta.url),
);
const REPOSITORY_ROOT = fileURLToPath(new URL('..', import.meta.url));

test('the complete CSS token inventory accepts every declared runtime custom property', () => {
  const result = runChild(process.execPath, [VALIDATOR_PATH], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
  });

  assert.ifError(result.error);
  assert.equal(
    result.status,
    0,
    `design-token validation failed:\n${result.stderr}${result.stdout}`,
  );
  assert.match(
    result.stdout,
    /^\[validate-tokens\] OK \(\d+ tokens, \d+ files scanned\)\n$/,
  );
  assert.equal(result.stderr, '');
});
