/**
 * The maps name what is there (`scripts/check-map-names.mjs`):
 * `ARCHITECTURE.md`, the READMEs under `assets/js`, `tests/README.md`,
 * `scripts/README.md` and `CONTRIBUTING.md`. Every file, folder and symbol
 * they give in backticks exists where they say, every folder of `assets/js`
 * has its line, and every module of a folder with a README is named in it.
 * A map that goes wrong fails here, not when a reader follows it.
 *
 * The check is shown first on this tree with one thing taken away: a module
 * deleted, a function renamed, a folder added with no line.
 */
// It lists the repository's files with git, a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ROOT } from '../scripts/shared-files.mjs';
import {
  NO_FILES, Repository, checkMaps, described, missingNames, repositoriesBeside, unlisted,
} from '../scripts/check-map-names.mjs';

const FILES = Repository.filesOf(ROOT);
const MODULES = 'assets/js/formats/io/README.md';

function namesOf(findings) {
  return findings.map(finding => finding.name);
}

test('a module deleted is a name its README gives of nothing, and no longer a module it lists', () => {
  const gone = 'assets/js/formats/io/sync-access.js';
  const tree = new Repository('cellucid', ROOT, FILES.filter(file => file !== gone));
  // Asked of this repository alone: a name that may be of a repository not checked out here is no finding.
  const { findings } = missingNames(tree, [MODULES], { others: new Map(), noFiles: NO_FILES });
  assert.deepEqual(findings.filter(finding => finding.name === 'sync-access.js').map(finding => finding.what), ['is no file or folder']);
});

test('a function renamed is a symbol no longer in the file its map names beside it', () => {
  const tree = new Repository('cellucid', ROOT, FILES);
  const file = 'assets/js/formats/io/sync-access.js';
  tree.texts.set(file, tree.text(file).replaceAll('readWhole', 'readAll'));
  const { findings } = missingNames(tree, [MODULES], { others: repositoriesBeside('cellucid'), noFiles: NO_FILES });
  assert.deepEqual(findings.map(({ name, what }) => `${name} ${what}`), ['readWhole is not in sync-access.js']);
  assert.match(described(findings), /^assets\/js\/formats\/io\/README\.md:\d+: `readWhole` is not in sync-access\.js$/);
});

test('a folder added with no line, and a module added to a folder whose README lists them, fail', () => {
  const added = [
    'assets/js/app/planted-folder/README.md',
    'assets/js/app/planted-folder/planted.js',
    'assets/js/data/planted-unnamed/planted.js',
    'assets/js/formats/io/planted-module.js',
  ];
  const tree = new Repository('cellucid', ROOT, [...FILES, ...added]);
  for (const file of added) tree.texts.set(file, '');
  const before = new Set(namesOf(unlisted(new Repository('cellucid', ROOT, FILES))));
  const found = namesOf(unlisted(tree)).filter(name => !before.has(name)).sort();
  assert.deepEqual(found, ['app/planted-folder/README.md', 'data/planted-unnamed/', 'planted-module.js', 'planted.js']);
});

test('a name no repository here holds is no finding while one is not checked out, and a listed name counts as on a page either way', () => {
  const page = 'planted-map.md';
  const tree = new Repository('cellucid', ROOT, [...FILES, page]);
  tree.texts.set(page, 'Listed: `planted-listed.json`. Of another repository: `scripts/planted_elsewhere.py`, `planted_bare.py`.\n');
  const noFiles = { 'planted-listed.json': 'a name of this test' };
  const without = missingNames(tree, [page], { others: new Map([['cellucid-annotation', () => null]]), noFiles });
  assert.deepEqual(described(without.findings), '');
  assert.deepEqual([...without.used], ['planted-listed.json']);
  const whole = missingNames(tree, [page], { others: new Map(), noFiles });
  assert.deepEqual(namesOf(whole.findings).sort(), ['planted_bare.py', 'scripts/planted_elsewhere.py']);
  assert.deepEqual([...whole.used], ['planted-listed.json']);
});

test('a path git ignores is made by a run in a sparse checkout that leaves its .gitignore out, as in a whole one', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'map-names-sparse-'));
  try {
    const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
    git('init', '-q');
    writeFileSync(path.join(root, '.gitignore'), '/made-by-runs/\n');
    writeFileSync(path.join(root, 'README.md'), '');
    git('add', '.gitignore', 'README.md');
    git('commit', '-q', '-m', 'planted');
    git('sparse-checkout', 'set', '--no-cone', '/README.md');
    assert.equal(existsSync(path.join(root, '.gitignore')), false);
    const sparse = new Repository('planted', root);
    assert.equal(sparse.ignores('made-by-runs/<run>/'), true);
    assert.equal(sparse.ignores('kept/planted.json'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('every name the maps give is there, and every folder and module has its line', () => {
  const findings = checkMaps(new Repository('cellucid', ROOT, FILES));
  assert.ok(findings.length === 0, `Correct each name, or list it in NO_FILES of scripts/check-map-names.mjs with the reason it is no file:\n${described(findings)}`);
});
