/**
 * A file URL is turned into a path of this system with `fileURLToPath()`,
 * never by its `pathname`: on Windows that is `/D:/a/...`, which
 * `path.join()` and `path.resolve()` make `D:\D:\a\...`, so contracts would
 * read no file there and others would compare `\`-separated names with
 * `'app/...'`. The contracts that read every module of a
 * folder do it through `tests/helpers/source-files.mjs`.
 *
 * And a script asks whether it was started through
 * `scripts/lib/started.mjs`, never by the path that was typed: started
 * through a link it would do nothing and exit 0.
 */
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { FIXTURE_GENERATORS } from '../scripts/fixture-generators.mjs';
import { repositoryPath, sourceFiles } from './helpers/source-files.mjs';
import { runChild } from './helpers/sync-child.mjs';

/** A file URL's pathname taken for a path: of `import.meta.url`, or inside path.join()/path.resolve(). */
const PATHNAME_AS_PATH = /import\.meta\.url\)+\.pathname|path\.(?:join|resolve)\(\s*new URL\([^)]*\)\.pathname/;

/** The path typed for the script, or Node's own answer beside the one helper; `node -e` code parses its argument there. */
const ASKS_BY_ITSELF = /(?<!JSON\.parse\()\bprocess\.argv\[1\]|\bimport\.meta\.main\b/;

/** `<file>:<line>: <text>` of each line of the scripts of `folders` that `pattern` finds. */
function linesWith(pattern, folders) {
  const keep = name => name.endsWith('.mjs') || name.endsWith('.js');
  return folders.flatMap(folder => sourceFiles(folder, { keep, enter: name => name !== 'node_modules' }).flatMap(file => (
    readFileSync(file.path, 'utf8').split('\n')
      .flatMap((line, index) => (pattern.test(line) ? [`${folder}/${file.relative}:${index + 1}: ${line.trim()}`] : []))
  )));
}

test('no test or script takes a file URL\'s pathname for a path', () => {
  assert.deepEqual(linesWith(PATHNAME_AS_PATH, ['tests', 'scripts']), [], 'use fileURLToPath() (or tests/helpers/source-files.mjs)');
});

test('a script started through a link does its work, and none asks by itself whether it was started', () => {
  const asking = linesWith(ASKS_BY_ITSELF, ['scripts', 'relay']).filter(line => !line.startsWith('scripts/lib/started.mjs:'));
  assert.deepEqual(asking, [], 'use wasStarted(import.meta) of scripts/lib/started.mjs');
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-started-'));
  try {
    // A junction needs no right of its own on Windows; elsewhere the type is not read.
    symlinkSync(repositoryPath('scripts'), path.join(folder, 'linked'), 'junction');
    const run = runChild(process.execPath, [path.join(folder, 'linked', 'fixture-generators.mjs'), '--list'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trimEnd().split('\n').length, FIXTURE_GENERATORS.length, 'it listed every entry');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the source files are named with \'/\' from their folder, sorted', () => {
  const files = sourceFiles('assets/js/utils');
  assert.ok(files.some(file => file.relative === 'hex-color.js'));
  assert.ok(files.every(file => !file.relative.includes('\\')));
  assert.deepEqual(files.map(file => file.relative), files.map(file => file.relative).sort());
});
