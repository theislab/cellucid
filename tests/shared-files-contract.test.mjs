/**
 * Every copy of a shared file is its home, byte for byte
 * (`scripts/shared-files.mjs`).
 *
 * What the web app, the Python package and the R package must agree on is
 * one file with its home in one repository and a copy in each other one that
 * reads it. No test pins a digest of such a file: this one compares the
 * bytes, in both directions (the copies the packages hold of this
 * repository's files, and the copies held here of another repository's),
 * and each home a module writes (`generate-protocol-documents.mjs`) is that
 * module's text now. The copies of the files only the two packages share
 * (`PACKAGE_SHARED_FILES`) are compared by the packages; here, the sync
 * script is shown to compare and write them with the rest.
 * A sibling repository that is not beside this checkout is named and
 * skipped, unless `CELLUCID_REQUIRE_SIBLINGS=1` (CI) makes that a failure.
 */

// A case sets CELLUCID_REQUIRE_SIBLINGS, which the module reads from the environment.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  HELD_COPIES, PACKAGE_SHARED_FILES, ROOT, SHARED_FILES, SIBLING_REPOSITORIES, absentSibling, copyPaths, homePath, pythonDocsRoot,
  siblingRoot, siblingsRequired,
} from '../scripts/shared-files.mjs';
import { PROTOCOL_DOCUMENTS } from '../scripts/generate-protocol-documents.mjs';
import { syncCopies } from '../scripts/sync-shared-files.mjs';

const MAKE_AGREE = 'Run node scripts/sync-shared-files.mjs (it makes the homes and writes every copy), '
  + 'then the packages\' own generators (see that script\'s header).';

/** Skip, or fail where siblings are required, for a repository that is not there. */
function absent(t, repository) {
  const missing = `${repository} is not beside this checkout (set ${SIBLING_REPOSITORIES[repository]})`;
  if (!absentSibling(siblingRoot(repository) !== null, missing)) return false;
  t.diagnostic(`${missing}; its copies are compared there`);
  return true;
}

test('every shared file is listed once, has its home here and names each copy once', () => {
  const homes = SHARED_FILES.map(entry => entry.home);
  assert.equal(new Set(homes).size, homes.length, 'a home listed twice');
  for (const home of homes) assert.ok(existsSync(path.join(ROOT, home)), `${home} is not in this repository`);
  const copies = SHARED_FILES.flatMap(entry => entry.copies.map(copy => `${copy.repository}/${copy.file}`));
  assert.equal(new Set(copies).size, copies.length, 'one place is the copy of two files');
  for (const entry of SHARED_FILES) {
    assert.ok(entry.copies.length > 0, `${entry.home} has no copy`);
    assert.ok(entry.generator === null || existsSync(path.join(ROOT, entry.generator)), `${entry.home}: ${entry.generator} is not a script here`);
  }
});

test('every file only the two packages share is listed once, its home in cellucid-python and its copy in cellucid-r', () => {
  const homes = PACKAGE_SHARED_FILES.map(entry => entry.home);
  assert.equal(new Set(homes).size, homes.length, 'a home listed twice');
  const places = [...SHARED_FILES, ...PACKAGE_SHARED_FILES].flatMap(entry => entry.copies.map(copy => `${copy.repository}/${copy.file}`));
  assert.equal(new Set(places).size, places.length, 'one place is the copy of two files');
  for (const entry of PACKAGE_SHARED_FILES) {
    assert.equal(entry.repository, 'cellucid-python', entry.home);
    assert.deepEqual(entry.copies.map(copy => copy.repository), ['cellucid-r'], entry.home);
  }
});

test('the sync script compares cellucid-r\'s copy of each file only the two packages share with its home in cellucid-python', () => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'cellucid-shared-files-'));
  try {
    const python = path.join(scratch, 'cellucid-python');
    const r = path.join(scratch, 'cellucid-r');
    // Every home is there; the first copy is its home, the second an older text, the third missing.
    const [same, changed, missing] = PACKAGE_SHARED_FILES;
    for (const entry of PACKAGE_SHARED_FILES) {
      const home = path.join(python, entry.home);
      mkdirSync(path.dirname(home), { recursive: true });
      writeFileSync(home, `${entry.home}\n`);
      if (entry === missing) continue;
      const place = path.join(r, entry.copies[0].file);
      mkdirSync(path.dirname(place), { recursive: true });
      writeFileSync(place, entry === changed ? 'an older text\n' : `${entry.home}\n`);
    }
    const env = { CELLUCID_PYTHON_ROOT: python, CELLUCID_R_ROOT: r };
    const states = Object.fromEntries(syncCopies({ check: true, env })
      .filter(result => PACKAGE_SHARED_FILES.some(entry => entry.home === result.home && result.repository === 'cellucid-r'))
      .map(result => [result.home, result.state]));
    assert.equal(states[same.home], 'current');
    assert.equal(states[changed.home], 'stale');
    assert.equal(states[missing.home], 'stale');
    assert.equal(readFileSync(path.join(r, changed.copies[0].file), 'utf8'), 'an older text\n', '--check writes nothing');
    // Without cellucid-python, its homes are named absent, never read.
    const absentHomes = syncCopies({ check: true, env: { CELLUCID_PYTHON_ROOT: path.join(scratch, 'nowhere'), CELLUCID_R_ROOT: r } })
      .filter(result => PACKAGE_SHARED_FILES.some(entry => entry.home === result.home));
    assert.deepEqual(absentHomes.map(result => [result.file, result.state]), PACKAGE_SHARED_FILES.map(entry => [entry.home, 'absent']));
    assert.equal(homePath(same, { CELLUCID_PYTHON_ROOT: python }), path.join(python, same.home));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('every home a module writes is that module\'s text, byte for byte, and a shared file made by that script', () => {
  for (const document of PROTOCOL_DOCUMENTS) {
    assert.equal(readFileSync(path.join(ROOT, document.file), 'utf8'), document.render(), `${document.file} is not its module's text. ${MAKE_AGREE}`);
    assert.equal(SHARED_FILES.find(entry => entry.home === document.file)?.generator, 'scripts/generate-protocol-documents.mjs', document.file);
  }
});

for (const repository of new Set(SHARED_FILES.flatMap(entry => entry.copies.map(copy => copy.repository)))) {
  test(`${repository} holds every shared file byte for byte`, t => {
    if (absent(t, repository)) return;
    const stale = [];
    for (const entry of SHARED_FILES) {
      const home = readFileSync(path.join(ROOT, entry.home));
      for (const copy of copyPaths(entry).filter(candidate => candidate.repository === repository)) {
        if (!existsSync(copy.path) || !readFileSync(copy.path).equals(home)) stale.push(`${repository}/${copy.file} is not ${entry.home}`);
      }
    }
    assert.deepEqual(stale, [], `${stale.join('\n')}\n${MAKE_AGREE}`);
  });
}

for (const held of HELD_COPIES) {
  test(`${held.file} is ${held.repository}'s ${held.home}, byte for byte`, t => {
    assert.ok(existsSync(path.join(ROOT, held.file)), `${held.file} is not in this repository`);
    if (absent(t, held.repository)) return;
    const home = path.join(siblingRoot(held.repository), held.home);
    assert.ok(existsSync(home) && readFileSync(home).equals(readFileSync(path.join(ROOT, held.file))),
      `${held.file} differs from ${held.repository}/${held.home}. In ${held.repository}, run: ${held.make}`);
  });
}

test('a sibling that is not there is allowed to be absent, and fails where siblings are required', () => {
  const before = process.env.CELLUCID_REQUIRE_SIBLINGS;
  try {
    delete process.env.CELLUCID_REQUIRE_SIBLINGS;
    assert.equal(siblingsRequired(), false);
    assert.equal(absentSibling(true, 'there'), false);
    assert.equal(absentSibling(false, 'not there'), true);
    process.env.CELLUCID_REQUIRE_SIBLINGS = '1';
    assert.equal(siblingsRequired(), true);
    assert.equal(absentSibling(true, 'there'), false);
    assert.throws(() => absentSibling(false, 'the docs are not there'), error => error.code === 'ERR_ASSERTION' && error.message.includes('the docs are not there'));
  } finally {
    if (before === undefined) delete process.env.CELLUCID_REQUIRE_SIBLINGS;
    else process.env.CELLUCID_REQUIRE_SIBLINGS = before;
  }
});

test('the documentation site is where its variable says, else in the cellucid-python checkout', () => {
  assert.equal(pythonDocsRoot({ CELLUCID_PYTHON_DOCS: '/docs', CELLUCID_PYTHON_ROOT: '/python' }), '/docs');
  assert.equal(pythonDocsRoot({ CELLUCID_PYTHON_ROOT: '/python' }), path.join('/python', 'docs'));
  assert.equal(pythonDocsRoot({}), path.join(ROOT, '..', 'cellucid-python', 'docs'));
});
