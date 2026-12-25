/**
 * The Cite dialog says what every other surface says.
 *
 * `CITATION.cff` is the one place the citation is written. The README
 * sections, the documentation's "Citing Cellucid" page and the R package are
 * generated from it by the citation sync script; the Cite
 * dialog reads it at runtime through `assets/js/app/citation.js`. This file
 * holds the JavaScript reader to the generated documentation (when the
 * cellucid-python checkout is beside this one) and to the two things that can
 * be cited, the software by its version and the article by its DOI, and holds
 * the dialog's openers to the documentation link they fall back to without
 * JavaScript.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { parsePage } from './helpers/parsed-page.mjs';
import { pageVersion } from '../assets/js/app/utils/page-version.js';
import {
  CITING_PAGE_URL,
  apa,
  apaParts,
  bibtex,
  cellucidCitationReader,
  parsePreferredCitation,
} from '../assets/js/app/citation.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFF = await readFile(path.join(ROOT, 'CITATION.cff'), 'utf8');
const INDEX = await readFile(path.join(ROOT, 'index.html'), 'utf8');
const DOCS_ROOT = pythonDocsRoot();
const CITING_PAGE = path.join(DOCS_ROOT, 'citing.md');

/** `CITATION.cff` with this preferred citation in place of its own. */
const citing = lines => CFF.replace(/preferred-citation:[\s\S]*?(?=# END cellucid preferred-citation)/, `preferred-citation:\n${lines.join('\n')}\n`);
const AUTHOR = ['  authors:', '    - family-names: "Inecik"', '      given-names: "Kemal"'];

test('the software is cited by its version, and without one where none is known', async () => {
  const software = parsePreferredCitation(citing(['  type: software', '  title: "Cellucid"', ...AUTHOR, '  url: "https://app.cellucid.com"']));
  assert.equal(apa(software, { version: '1.2.3' }), 'Inecik, K. Cellucid, version 1.2.3. https://app.cellucid.com');
  assert.equal(apa(software), 'Inecik, K. Cellucid. https://app.cellucid.com');
  assert.equal(bibtex(software, { version: '1.2.3' }), [
    '@misc{cellucid,',
    '  author = {Inecik, Kemal},',
    '  title  = {{Cellucid}},',
    '  note   = {Version 1.2.3},',
    '  url    = {https://app.cellucid.com},',
    '}',
    '',
  ].join('\n'));
  assert.doesNotMatch(bibtex(software), /note/);
});

test('the methods text names the version of the page it is written on', async t => {
  const page = parsePage(INDEX);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
  t.after(() => (before === undefined ? delete globalThis.document : Object.defineProperty(globalThis, 'document', before)));
  const version = pageVersion(page);
  assert.notEqual(version, null);
  assert.equal(await cellucidCitationReader(async () => CFF)(), apa(parsePreferredCitation(CFF), { version }));
});

test('the dialog renders exactly the reference and BibTeX the documentation shows', async t => {
  if (skipAbsentSibling(t, existsSync(CITING_PAGE), `documentation not present at ${CITING_PAGE}`)) return;
  const page = await readFile(CITING_PAGE, 'utf8');
  const citation = parsePreferredCitation(CFF);
  const bib = /```bibtex\n([\s\S]*?)```/.exec(page);
  assert.ok(bib, 'the citing page carries a BibTeX block');
  // A page of the documentation is read with any version: the reader puts in the one they used.
  const used = { version: 'x.y.z' };
  assert.equal(bibtex(citation, used), bib[1]);
  const { before, emphasis, after } = apaParts(citation, used);
  assert.ok(
    page.includes(`${before}*${emphasis}*${after}`),
    'the citing page carries the same reference, in italics what the dialog has in italics',
  );
});

test('an article is cited by its DOI, and by no version', () => {
  const citation = parsePreferredCitation(citing([
    '  type: article',
    '  status: preprint',
    '  title: "Cellucid: interactive single-cell atlases in the browser"',
    ...AUTHOR,
    '    - family-names: "Doe"',
    '      given-names: "Jane Ann"',
    '  journal: "bioRxiv"',
    '  doi: "10.1101/2026.01.01.123456"',
    '  year: 2026',
  ]));
  assert.equal(
    apa(citation, { version: '1.2.3' }),
    'Inecik, K., & Doe, J. A. (2026). Cellucid: interactive single-cell atlases in the browser. '
      + 'bioRxiv. https://doi.org/10.1101/2026.01.01.123456',
  );
  assert.equal(bibtex(citation, { version: '1.2.3' }), [
    '@article{cellucid,',
    '  author  = {Inecik, Kemal and Doe, Jane Ann},',
    '  title   = {{Cellucid: interactive single-cell atlases in the browser}},',
    '  journal = {bioRxiv},',
    '  year    = {2026},',
    '  doi     = {10.1101/2026.01.01.123456},',
    '  url     = {https://doi.org/10.1101/2026.01.01.123456},',
    '}',
    '',
  ].join('\n'));
});

test('the reader refuses a citation it cannot represent exactly', () => {
  const wrap = body => `# BEGIN cellucid preferred-citation\n${body}\n# END cellucid preferred-citation\n`;
  assert.throws(() => parsePreferredCitation('cff-version: 1.2.0\n'), { code: 'citation-no-preferred' });
  assert.throws(() => parsePreferredCitation(wrap('preferred-citation:\n  type: article\n  publisher: "x"')), { code: 'citation-line' });
  const refused = lines => assert.throws.bind(assert, () => parsePreferredCitation(citing([...lines, ...AUTHOR])));
  refused(['  type: book', '  title: "T"'])({ code: 'citation-type' });
  refused(['  type: article', '  title: "T"', '  journal: "J"', '  doi: "10.1101/1"'])({ code: 'citation-field-missing' });
  refused(['  type: software', '  title: "T"', '  url: "https://t.org"', '  doi: "10.1101/1"'])({ code: 'citation-field-not-its' });
});

test('every Cite opener is a real link to the citing page, and the dialog is complete', () => {
  const page = parsePage(INDEX);
  const openers = page.querySelectorAll('[data-cite-open]');
  assert.deepEqual(openers.map(opener => [opener.tagName, opener.getAttribute('href')]), [['a', CITING_PAGE_URL]], 'the sidebar footer');
  for (const id of ['cite-dialog', 'cite-reference', 'cite-bibtex', 'cite-copy-reference', 'cite-copy-bibtex']) {
    assert.notEqual(page.getElementById(id), null, `index.html has #${id}`);
  }
});

test('CITATION.cff ships with every copy of the app', async () => {
  const inventory = JSON.parse(await readFile(path.join(ROOT, 'cellucid-web-assets.json'), 'utf8'));
  const entry = inventory.assets.find(asset => asset.path === 'CITATION.cff');
  assert.ok(entry, 'the runtime inventory lists CITATION.cff');
  assert.equal(entry.content_type, 'application/octet-stream');
});
