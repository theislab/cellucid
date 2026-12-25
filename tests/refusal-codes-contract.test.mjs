/**
 * A test tells a refusal apart by its code, never by the words of its message.
 *
 * A check that matches a refusal's message (`assert.throws(run, /words/)`, a
 * `message` to equal, a function that reads `error.message`) breaks whenever
 * the wording improves, and passes when another refusal happens to share the
 * phrase: the check cannot say which rule refused. A refusal of the code's
 * own contracts is a `ContractError` (`assets/js/utils/errors.js`) whose
 * `code` names the rule broken, and its test asserts `{ code }`. The words a
 * person reads are checked once, where they are written: against the constant
 * or the function that makes them, or beside the code (`{ code, message }`).
 *
 * `findRefusalPhraseChecks` (`tests/helpers/refusal-phrase-checks.mjs`)
 * finds every such check under `tests/` (contract tests, browser specs and
 * their helpers), except one that meets an error the test raises itself: no
 * file holds one, and there is no list of exceptions. `CONTRIBUTING.md`
 * ("Comments say what the code does", with the other test rules) states it.
 *
 * A code names one rule, so a rule has one code: two refusals that say the
 * same sentence (`tests/helpers/refusal-sentences.mjs`) carry the same one,
 * and every code an action may be refused with is one the app refuses by.
 *
 * A refusal that wraps another (`tests/helpers/refusal-causes.mjs`) says by
 * its code where it was refused, not why, so a check of that code alone
 * passes whatever went wrong inside: it asserts the `cause` too.
 */

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { ACTION_REFUSAL_CODES } from '../assets/js/app/actions/refusal-codes.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { countRaised, findCodeOnlyChecks, findWrappingRefusals } from './helpers/refusal-causes.mjs';
import { findRefusalPhraseChecks, phraseChecksOfFile } from './helpers/refusal-phrase-checks.mjs';
import { findRefusalSentences } from './helpers/refusal-sentences.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const TESTS = path.join(REPOSITORY_ROOT, 'tests');
// Data, not tests; and this file, whose cases quote the forms the scan finds.
const NOT_SCANNED = new Set([path.join(TESTS, 'fixtures'), path.join(TESTS, 'browser', 'fixtures'), fileURLToPath(import.meta.url)]);

/** The JavaScript files under `directory`, sorted. */
async function scriptFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const location = path.join(directory, entry.name);
    if (NOT_SCANNED.has(location) || entry.name === 'node_modules') continue;
    if (entry.isDirectory()) files.push(...await scriptFiles(location));
    else if (entry.isFile() && /\.m?js$/.test(entry.name)) files.push(location);
  }
  return files.sort();
}

const texts = new Map();
/** A file's text, read once for every test here. */
function textOf(file) {
  if (!texts.has(file)) texts.set(file, readFile(file, 'utf8'));
  return texts.get(file);
}

/** The modules that refuse: the app's, the scripts' and the two Cloudflare Workers'. */
async function refusingModules() {
  const folders = await Promise.all(['assets/js', 'scripts', 'relay', 'annotation-worker'].map(folder => scriptFiles(path.join(REPOSITORY_ROOT, folder))));
  return folders.flat();
}

test('no test tells a refusal apart by the words of its message', async () => {
  const found = [];
  for (const file of await scriptFiles(TESTS)) {
    for (const { line, phrase } of await phraseChecksOfFile(file, TESTS)) {
      found.push(`${relativePath(REPOSITORY_ROOT, file)}:${line} /${phrase.slice(0, 60)}/`);
    }
  }
  assert.deepEqual(
    found,
    [],
    'Give the refusal a code (a `ContractError`, `assets/js/utils/errors.js`) and assert `{ code }`; the words a person reads are checked once, where they are written.',
  );
});

test('every code an action may be refused with is one the app refuses by, listed by its kind', async () => {
  const registry = path.join(REPOSITORY_ROOT, 'assets/js/app/actions/refusal-codes.js');
  const raised = new Set();
  for (const file of await scriptFiles(path.join(REPOSITORY_ROOT, 'assets/js'))) {
    if (file === registry) continue;
    for (const [, code] of (await textOf(file)).matchAll(/'([a-z0-9]+(?:-[a-z0-9]+)*)'/g)) raised.add(code);
  }
  const codes = Object.entries(ACTION_REFUSAL_CODES);
  assert.deepEqual(codes.map(([code]) => code).filter(code => !raised.has(code)), [], 'Remove the code: nothing refuses by it.');
  const kinds = [...new Set(codes.map(([, kind]) => kind))];
  const listed = kinds.flatMap(kind => codes.filter(entry => entry[1] === kind).map(([code]) => code).sort());
  assert.deepEqual(codes.map(([code]) => code), listed, 'The codes of a kind stand together, in alphabetical order.');
});

test('a rule has one code wherever it is checked', async () => {
  const codes = new Map();
  for (const file of await refusingModules()) {
    for (const { line, code, sentence } of findRefusalSentences(await textOf(file))) {
      if (!codes.has(sentence)) codes.set(sentence, new Map());
      const at = codes.get(sentence);
      at.set(code, [...(at.get(code) ?? []), `${relativePath(REPOSITORY_ROOT, file)}:${line}`]);
    }
  }
  assert.ok(codes.size > 0, 'The scan reads the refusals.');
  const twice = [...codes].filter(([, at]) => at.size > 1)
    .map(([sentence, at]) => `${sentence.replaceAll('\u0000', '…')}: ${[...at].map(([code, places]) => `${code} (${places.join(', ')})`).join(' and ')}`);
  assert.deepEqual(twice, [], 'One sentence refuses by one rule: give its refusals one code, or say what tells them apart.');
});

test('a check of a refusal that wraps another asserts what it wraps', async () => {
  const modules = await refusingModules();
  const wrapping = new Map();
  for (const file of modules) {
    for (const { line, code } of findWrappingRefusals(await textOf(file))) {
      wrapping.set(code, [...(wrapping.get(code) ?? []), `${relativePath(REPOSITORY_ROOT, file)}:${line}`]);
    }
  }
  assert.ok(wrapping.size > 0, 'The scan reads the refusals that wrap another.');
  const raised = new Map([...wrapping.keys()].map(code => [code, 0]));
  for (const file of modules) {
    const text = await textOf(file);
    for (const code of raised.keys()) if (text.includes(code)) raised.set(code, raised.get(code) + countRaised(text, code));
  }
  const bare = [];
  for (const file of await scriptFiles(TESTS)) {
    // A page hands a browser spec a refusal's code and words, never its cause.
    if (file.startsWith(path.join(TESTS, 'browser') + path.sep)) continue;
    for (const { line, code } of findCodeOnlyChecks(await textOf(file))) {
      // A code also raised where nothing is wrapped names a rule there, which the check may mean.
      if (wrapping.has(code) && raised.get(code) === wrapping.get(code).length) {
        bare.push(`${relativePath(REPOSITORY_ROOT, file)}:${line} ${code} (${wrapping.get(code).join(', ')})`);
      }
    }
  }
  assert.deepEqual(bare, [], 'The code says where it was refused, not why: assert its `cause` beside it (the code of the refusal wrapped, or the error the test threw).');
});

test('the scan of wrapped refusals reads each form that wraps one, and a check that reads its code alone', () => {
  const wraps = source => findWrappingRefusals(source).map(({ line, code }) => [line, code]);
  assert.deepEqual(wraps("try { run(); } catch (error) {\n  throw new ContractError('file-refused', `The file was refused: ${error.message}`, { cause: error });\n}"), [[1, 'file-refused']]);
  assert.deepEqual(wraps("try { run(); } catch (cause) { throw Object.assign(new Error(`Refused: ${cause?.message || cause}`, { cause }), { code: 'file-refused' }); }"), [[1, 'file-refused']]);
  assert.deepEqual(wraps("try { run(); } catch (cause) {\n  const error = new Error(`Refused: ${cause.message}`);\n  error.code = 'file-refused';\n  error.cause = cause;\n  throw error;\n}"), [[1, 'file-refused']]);
  assert.deepEqual(wraps("try { run(); } catch (error) { throw refuse(joinFailure('Refused', sayFailure(error)), 'file-refused', null, error); }"), [[1, 'file-refused']]);
  // A sentence of its own, no cause kept, or the caught error itself: the code names the rule, or there is none to assert.
  assert.deepEqual(wraps("try { run(); } catch (error) { throw new ContractError('file-refused', 'The file is not one.', { cause: error }); }"), []);
  assert.deepEqual(wraps("try { run(); } catch (error) { throw new ContractError('file-refused', `Refused: ${error.message}`); }"), []);
  assert.deepEqual(wraps('try { run(); } catch (error) { throw error; }'), []);

  assert.equal(countRaised("if (error.code === 'file-refused' || other !== 'file-refused') refuse('file-refused');\nconst TABLE = { 'file-refused': 1 };", 'file-refused'), 1);

  const bare = source => findCodeOnlyChecks(source).map(({ line, code }) => [line, code]);
  assert.deepEqual(bare("assert.throws(() => run(), { code: 'file-refused' });"), [[1, 'file-refused']]);
  assert.deepEqual(bare("await assert.rejects(\n  run(),\n  error => error.name === 'Error' && error.code === 'file-refused',\n);"), [[1, 'file-refused']]);
  assert.deepEqual(bare("assert.throws(run, error => error.code === 'file-refused' && error.cause?.code === 'file-key-unknown');"), []);
  assert.deepEqual(bare("assert.throws(run, { code: 'file-refused', message: 'Refused: the disk is full' });"), []);
  assert.deepEqual(bare('assert.throws(run, RangeError);'), []);
});

test('the scan of refusals reads each form that gives a code, and leaves a sentence that begins with a value', () => {
  const found = source => findRefusalSentences(source).map(({ code, sentence }) => [code, sentence]);
  assert.deepEqual(found("throw new ContractError('view-twice', 'The view is shown twice.');"), [['view-twice', 'The view is shown twice.']]);
  assert.deepEqual(found("throw Object.assign(new RangeError('The view is shown twice.', { cause }), { code: 'view-twice' });"), [['view-twice', 'The view is shown twice.']]);
  assert.deepEqual(found("throw new ActionRefused('The view is shown twice.', { code: 'view-twice', type });"), [['view-twice', 'The view is shown twice.']]);
  assert.deepEqual(found("throw new ContractError('view-twice', `View ${name(id, { full })} is ` + 'shown twice.');"), [['view-twice', 'View \u0000 is shown twice.']]);
  assert.deepEqual(found("throw new ContractError('view-twice', '[Viewer] The view is shown twice.');"), [['view-twice', 'The view is shown twice.']]);
  assert.deepEqual(found("throw new ContractError('finite-number', `${label} must be one finite number.`);"), []);
  assert.deepEqual(found("throw new Error('The view is shown twice.');\n// new ContractError('view-twice', 'The view is shown twice.')"), []);
});

test('the scan finds every form of a check by a phrase and passes a check by code or class', () => {
  const found = source => findRefusalPhraseChecks(source).map(check => check.line);
  assert.deepEqual(found('assert.throws(() => run(), /must be a boolean/);'), [1]);
  assert.deepEqual(found('await assert.rejects(\n  load(),\n  /could not be read/,\n);'), [1]);
  assert.deepEqual(found("assert.throws(() => run(), { name: 'TypeError', message: /exact text/ });"), [1]);
  assert.deepEqual(found("assert.throws(() => run(), { message: 'Option \"k\" needs a default' });"), [1]);
  assert.deepEqual(found("assert.throws(() => run(), error => error instanceof RangeError && /no option/.test(error.message));"), [1]);
  assert.deepEqual(found("await assert.rejects(work, error => error.message === 'The file is damaged.');"), [1]);
  assert.deepEqual(found("await expect(page.evaluate(run)).rejects.toThrow(/is not open/);"), [1]);
  assert.deepEqual(found('assert.match(error.message, /no dataset is open/);'), [1]);
  assert.deepEqual(found("assert.equal(caught.message, 'The link is not one Cellucid reads.');"), [1]);
  // A parenthesis or a comma inside a string or a pattern does not split the call.
  assert.deepEqual(found("assert.throws(() => run('a, (b'), /words (here), too/);"), [1]);
  // The words in a constant, a function or a call of the same file, in a pattern built from text, compared with a name.
  assert.deepEqual(found("const LOST = /is gone/;\nassert.throws(run, LOST);"), [2]);
  assert.deepEqual(found("const said = pattern => error => pattern.test(error.message);\nassert.throws(run, said(/is gone/));"), [2]);
  assert.deepEqual(found("function isGone(error) {\n  return /is gone/.test(error.message);\n}\nassert.throws(run, isGone);"), [4]);
  assert.deepEqual(found("const said = (code, pattern) => error => error.code === code && pattern.test(error.message);\nassert.throws(run, said('gone', /is gone/));"), []);
  assert.deepEqual(found("assert.throws(run, new RegExp(`${name} is gone`));"), [1]);
  assert.deepEqual(found('for (const [value, words] of CASES) assert.throws(() => run(value), error => error.message.includes(words));'), [1]);
  assert.deepEqual(found("assert.ok(error.message.includes('is gone'));"), [1]);
  // What a page hands back of a refusal, in a browser spec.
  assert.deepEqual(found("expect(answer.refused).toMatch(/is not open/);"), [1]);
  assert.deepEqual(found("expect(answer.error, 'refused').toBe('No dataset is open.');"), [1]);
  assert.deepEqual(found("expect((await act(page, 'color.by', {})).error)\n  .toContain('is not open');"), [1]);
  assert.deepEqual(found("expect(answer).toEqual({ ok: false, error: 'No dataset is open.' });"), [1]);
  assert.deepEqual(found("expect(await page.evaluate(() => run().catch(error => error.message))).toMatch(/is not open/);"), [1]);
  assert.deepEqual(found("expect(answer.refused).toBe('no-dataset-open');"), []);
  assert.deepEqual(found("expect(answer.code).toBe('no-dataset-open');\nexpect(answer.error).toMatch(/is open/);"), []);
  assert.deepEqual(found("expect(answer).toEqual({ code: 'no-dataset-open', error: 'No dataset is open.' });"), []);
  assert.deepEqual(found("expect(answer).toEqual({ status: 404, error: 'Route not found' });"), []);
  assert.deepEqual(found("expect(card.message).toContain('is still open');"), []);
  // By code, by class, and in a comment: none.
  assert.deepEqual(found("assert.throws(() => run(), { code: 'option-required' });"), []);
  assert.deepEqual(found("assert.throws(() => run(), { name: 'ContractError', code: 'action-twice' });"), []);
  assert.deepEqual(found('assert.throws(() => run(), TypeError);'), []);
  assert.deepEqual(found('assert.throws(() => run(), /TOO_LARGE/);'), [1]);
  assert.deepEqual(found('assert.throws(() => run(), /read-only/);'), [1]);
  assert.deepEqual(found("await assert.rejects(work, error => error.code === 'declined');"), []);
  assert.deepEqual(found('// assert.throws(() => run(), /must be a boolean/);\n/* assert.rejects(work, /words/) */'), []);
  assert.deepEqual(found('assert.match(summary.message, /three cells/);'), []);
  // The rule named, and the words a person reads beside it.
  assert.deepEqual(found("assert.throws(() => run(), { code: 'host-refused', message: 'files.example refused a.h5ad.' });"), []);
  assert.deepEqual(found("assert.throws(() => run(), error => error.code === 'host-refused' && /refused a/.test(error.message));"), []);
  assert.deepEqual(found("assert.equal(error.code, 'host-refused');\nassert.match(error.message, /refused a\\.h5ad/);"), []);
  assert.deepEqual(found("assert.equal(other.code, 'host-refused');\nassert.match(error.message, /refused a\\.h5ad/);"), [2]);
  assert.deepEqual(found("await assert.rejects(work, error => {\n  assert.equal(error.details.fault.kind, 'limiting');\n  assert.match(error.message, /is limiting requests/);\n  return true;\n});"), []);
  assert.deepEqual(found("assert.equal(reply.error.code, 'other-browser');\nassert.match(reply.error.message, /in another browser/);"), []);
  assert.deepEqual(found("assert.equal((await first()).error.code, 7);\nassert.match((await second()).error.message, /not supported/);"), [2]);
  // An error the test raises itself, here or in a helper it imports: its words are the test's own.
  assert.deepEqual(found("const run = () => { throw new Error('the disk is full'); };\nassert.throws(run, /disk is full/);"), []);
  assert.deepEqual(found("const lost = new DOMException('gone', 'AbortError');\nassert.rejects(work, error => error.message === 'gone');"), []);
  assert.deepEqual(found("assert.throws(run, /disk is full/);\nconst other = new Error('no room');"), [1]);
  assert.deepEqual(findRefusalPhraseChecks('assert.throws(run, /GPU refused/);', ["throw new TypeError('the GPU refused it');"]), []);
  assert.deepEqual(found("const fail = id => { throw new Error(`moving ${id} failed`); };\nassert.throws(run, /moving kept-1 failed/);"), []);
  assert.deepEqual(found("const fail = id => { throw new Error(`${id} failed`); };\nassert.throws(run, /the program failed/);"), [2]);
  // The words a person reads, compared with what the module that writes them exports.
  assert.deepEqual(found('assert.throws(() => run(), { message: VIEWER_BACKGROUND_ERROR_MESSAGE });'), []);
});
