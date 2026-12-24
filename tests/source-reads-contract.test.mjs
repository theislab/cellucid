/**
 * No test reads a product file's text to stand in for what it does
 * (`CONTRIBUTING.md`, the test rules): a regular expression or a substring
 * over how a named file under `assets/` (or a page) is written passes while
 * the behaviour breaks, and fails when the code is only reworded. A test
 * asserts the behaviour (what a call returns, what a page draws or records);
 * a rule over the whole tree (every file of a folder) is a contract of its
 * own, and a page is asked through its parsed tree (`helpers/parsed-page.mjs`).
 *
 * `findSourceReads` (`tests/helpers/source-reads.mjs`) follows each test
 * file's reads with TypeScript's parser; every test under `tests/` (contract
 * tests, browser specs and their helpers) must have none. There is no list
 * of exceptions: a test that needs one is a test to rewrite.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { findSourceReads, sourceReadsUnder } from './helpers/source-reads.mjs';

const TESTS = fileURLToPath(new URL('.', import.meta.url));

test('no test asserts on how a named product file is written', () => {
  assert.deepEqual(sourceReadsUnder(TESTS), [],
    'each of these reads a product file and asserts on its text: assert what the code does instead');
});

/** The lines `findSourceReads` reports in a test written as `lines` (one string a line). */
const reported = lines => findSourceReads('example.test.mjs', lines.join('\n'));

test('a read of a named product file asserted on is found however the path, the read and the search are written', () => {
  const cases = {
    'a literal path, matched': [
      "const source = readFileSync('../assets/js/app/x.js', 'utf8');",
      'assert.match(source, /export function x/);',
    ],
    'a URL, searched by includes': [
      "const URL_OF = new URL('../assets/js/app/x.js', import.meta.url);",
      "const text = await readFile(URL_OF, 'utf8');",
      "assert.ok(text.includes('cancel()'));",
    ],
    'joined parts through a helper reader': [
      "const read = relative => readFileSync(path.join(ROOT, relative), 'utf8');",
      "const css = read(path.join('assets', 'css', 'x.css'));",
      "assert.notEqual(css.indexOf(':root {'), -1);",
    ],
    'a page, by a regular expression\'s exec': [
      "const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');",
      'const match = /data-x="([^"]+)"/.exec(html);',
      'assert.ok(match);',
    ],
    'a slice of the text, a count of its matches': [
      "const source = readFileSync('../assets/js/app/x.js', 'utf8');",
      "const body = source.slice(source.indexOf('function a'));",
      'const calls = [...body.matchAll(/b\\(/g)];',
      'assert.equal(calls.length, 2);',
    ],
    'each file of a written list': [
      "for (const file of ['app/x.js', 'app/y.js']) {",
      "  const text = readFileSync(`../assets/js/${file}`, 'utf8');",
      '  assert.doesNotMatch(text, /console\\.log/);',
      '}',
    ],
  };
  for (const [name, lines] of Object.entries(cases)) {
    assert.deepEqual(reported(lines), [lines.findIndex(line => line.trimStart().startsWith('assert')) + 1], name);
  }
});

test('an import, a parsed page and a rule over every file of a folder are no read of a named file', () => {
  const cases = {
    'a module imported and run': [
      "import { x } from '../assets/js/app/x.js';",
      'assert.equal(x(1), 2);',
    ],
    'a page asked through its parsed tree': [
      "const page = parsePage(readFileSync(path.join(ROOT, 'index.html'), 'utf8'));",
      "assert.equal(page.querySelectorAll('button.info-btn').length, 3);",
    ],
    'every stylesheet of a folder': [
      "for (const file of readdirSync(path.join(ROOT, 'assets/css/components'))) {",
      "  const css = readFileSync(path.join(ROOT, 'assets/css/components', file), 'utf8');",
      '  assert.doesNotMatch(css, /font-size:\\s*16px/);',
      '}',
    ],
    'a file the test wrote itself': [
      "writeFileSync(path.join(dir, 'out.js'), 'x');",
      "assert.match(readFileSync(path.join(dir, 'out.js'), 'utf8'), /x/);",
    ],
  };
  for (const [name, lines] of Object.entries(cases)) assert.deepEqual(reported(lines), [], name);
});
