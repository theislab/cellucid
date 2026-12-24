/**
 * Why data did not open, in the few words of its card's line
 * (`data/refusals-in-brief.js`): every refusal has some, and they fit.
 */

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import { DATA_SOURCE_ERROR_CODES, DataSourceError } from '../assets/js/data/data-source.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { LocalUserDirDataSource } from '../assets/js/data/local-user-source.js';
import { refusalInBrief } from '../assets/js/data/refusals-in-brief.js';
import { describeRemoteFile } from '../assets/js/data/sources/remote-file.js';
import { BYTE_SOURCE_FAILURES, ByteSourceError, HOST_FAULTS } from '../assets/js/formats/io/byte-source.js';
import { fromWire, toWire } from '../assets/js/utils/error-wire.js';

/** Most characters a card's line has room for after "Failed: " (244 px of its font; `job-card-contract` holds the order). */
const ROOM = 32;

const DATA = new URL('../assets/js/data/', import.meta.url);

/** Every reason a layout refusal of the sources names. */
async function layoutReasons() {
  const reasons = new Set();
  for (const name of await readdir(DATA, { recursive: true })) {
    if (!name.endsWith('.js')) continue;
    const source = await readFile(new URL(name, DATA), 'utf8');
    if (!/LayoutRefusal\(|RObjectRefusal\(/.test(source)) continue;
    for (const [, reason] of source.matchAll(/\breason(?::| =) (?:[\w.]+ \? )?'([a-z0-9-]+)'/g)) reasons.add(reason);
  }
  return reasons;
}

test('every code of a data failure, every reason of a layout and every answer of a host has a few words, and they fit', async () => {
  const reasons = await layoutReasons();
  assert.ok(reasons.size > 15, [...reasons].join(', '));
  const said = [
    // A code without a kind of its own stands for what caused it.
    ...Object.keys(DATA_SOURCE_ERROR_CODES).filter(code => DATA_SOURCE_ERROR_CODES[code] !== null).map(code => [code, new DataSourceError('A failure.', code, 'link')]),
    ...[...reasons].map(reason => [reason, { code: 'file-layout-refused', details: { reason } }]),
    ...HOST_FAULTS.map(kind => [kind, { details: { hostFault: { kind, host: 'example.org', what: 'a.h5ad' } } }]),
    ...Object.values(BYTE_SOURCE_FAILURES).map(code => [code, new ByteSourceError(code, 'A read failed.')]),
  ];
  const generic = refusalInBrief({ code: 'file-layout-refused' });
  for (const [what, error] of said) {
    const words = refusalInBrief(error);
    assert.equal(typeof words, 'string', `${what} has no words`);
    assert.ok(words.length <= ROOM, `${what}: "${words}" has ${words.length} characters`);
    assert.doesNotMatch(words, /[.!?]$/, `${what}: a line, not a sentence`);
    if (reasons.has(what)) assert.notEqual(words, generic, `the reason ${what} has no words of its own`);
  }
});

test('a failure is said by its own words, else by what caused it, across a worker too', () => {
  const cause = new DataSourceError('GEO GSE1 has a.mtx, but no list for it.', 'geo-files-incomplete', 'link', { reason: 'no-cell-list' });
  const outer = new Error('The linked data could not be opened: GEO GSE1 has a.mtx, but no list for it.', { cause });
  assert.equal(refusalInBrief(outer), 'No cell list beside the matrix');
  assert.equal(refusalInBrief(fromWire(structuredClone(toWire(outer)))), refusalInBrief(outer));
  assert.equal(refusalInBrief(new AggregateError([cause], 'Two failures.')), refusalInBrief(outer));
  for (const unknown of [new TypeError('x is undefined'), 'a sentence', null, undefined]) assert.equal(refusalInBrief(unknown), null);
});

/** A picked folder's files. */
const folderOf = names => names.map(name => Object.defineProperty(new File(['x'], name), 'webkitRelativePath', { value: `picked/${name}` }));

test('what a Cellucid server refuses by a rule of its own is said by that rule', () => {
  const refusedBy = code => refusalInBrief({ details: { hostFault: { kind: 'own', host: '127.0.0.1:8765', status: 409, what: 'a.h5ad', code, words: 'A sentence.' } } });
  assert.equal(refusedBy('viewer-file-changed'), 'The file changed');
  assert.equal(refusedBy('viewer-stopped'), 'The viewer was stopped');
  assert.equal(refusedBy('viewer-layout-failed'), refusedBy('a-rule-of-later'), 'a rule without words of its own is said as the server\'s');
});

test('a folder that is no dataset says what to do with what it holds', async () => {
  const cases = [
    [['counts.tsv.gz', 'cells.tsv.gz'], 'No dataset in the folder', /holds cells\.tsv\.gz, counts\.tsv\.gz\. They are tables\. If one holds counts, sc\.read_text/],
    [['counts.csv'], 'No dataset in the folder', /holds counts\.csv\. It is a table\. .* If it holds counts, sc\.read_csv/],
    [['notes.docx'], 'No dataset in the folder', /Open… › File…: an \.h5ad file/],
    [['s10.h5ad', 'S2.loom', 'a.h5ad'], 'Open its files one by one', /3 files Cellucid opens one by one \(a\.h5ad, S2\.loom, s10\.h5ad\)/],
    [['a.h5ad'], 'Open its file, not the folder', /one file Cellucid opens on its own \(a\.h5ad\)/],
  ];
  const refusalOf = names => new LocalUserDirDataSource().loadFromFolder(folderOf(names)).then(() => null, error => error);
  for (const [names, brief, next] of cases) {
    const failure = await refusalOf(names);
    assert.equal(failure.code, 'local-folder-not-openable');
    assert.equal(refusalInBrief(failure), brief, names.join());
    assert.match(failure.message, next);
    assert.equal((await refusalOf(names.toReversed())).message, failure.message, 'whatever order the disk lists them in');
  }
});

test('a MatrixMarket folder without its lists says which one it lacks', async () => {
  const open = names => openDatasetStore({ source: { files: new Map(names.map(name => [name, new File(['x'], name)])), rootName: 'picked' } }, { decodedChunkCacheBytes: 2 ** 20 })
    .then(() => null, error => error);
  for (const [names, brief] of [
    [['matrix.mtx', 'genes.tsv'], 'No cell list beside the matrix'],
    [['matrix.mtx', 'barcodes.tsv'], 'No gene list beside the matrix'],
    [['matrix.mtx'], 'No gene list and no cell list'],
    [['counts_cells_x_genes.mtx'], 'No gene list and no cell list'],
  ]) {
    const failure = await open(names);
    assert.equal(failure.code, 'file-layout-refused');
    assert.equal(refusalInBrief(failure), brief, names.join());
    assert.match(failure.message, /Open… › Folder…/, 'and what to do');
  }
});

test('a linked file no format names says what it is, where its name does', async () => {
  for (const [name, brief, next] of [
    ['counts.tar.gz', 'An archive: unpack it first', /unpack it/],
    ['counts.csv.gz', 'A table, not a dataset', /sc\.read_csv/],
    ['counts.mtx.gz', 'A matrix without its lists', /three files in one folder/],
    ['78825bac-5a3d-4e79', 'Not a file Cellucid opens', /gives the file no name .+ download it/],
    ['photo.jpg', 'Not a file Cellucid opens', /Links open an \.h5ad file/],
  ]) {
    const failure = await describeRemoteFile({ url: `https://example.org/${name}`, id: 'url:a', name }).then(() => null, error => error);
    assert.equal(failure.code, 'link-file-not-openable');
    assert.equal(refusalInBrief(failure), brief, name);
    assert.match(failure.message, next);
  }
});
