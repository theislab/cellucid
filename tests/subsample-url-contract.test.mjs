/**
 * A subsample in a link (`assets/js/app/subsample-url.js`): parsed strictly,
 * written so it reproduces the exact cells (count, method, seed, the
 * method's settings, never the cells), and carried by a shared link.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { linkedSubsampleSpec, parseSubsampleUrlParameters, subsampleLink, subsampleUrlEntries } from '../assets/js/app/subsample-url.js';
import { readDataSourceUrlParameters } from '../assets/js/app/url-state.js';
import { keptChunkShare } from '../assets/js/data/anndata/views/cell-subset.js';

const parse = query => parseSubsampleUrlParameters(new URLSearchParams(query));

test('no subsample parameter is no request', () => {
  assert.equal(parse('data=gh:a/b&dataset=x'), null);
});

test('shares, counts and every method parse to the exact request', () => {
  // No method or seed named: left unset, for the file's default.
  assert.deepEqual({ ...parse('cells=10%') }, { mode: 'subsample', percent: '10', strict: true });
  assert.deepEqual({ ...parse('cells=250000&sample=uniform&seed=7') }, { mode: 'subsample', method: 'uniform', k: 250000, seed: 7, strict: true });
  assert.deepEqual({ ...parse('cells=0.5%&sample=blocks&block=64') }, { mode: 'subsample', method: 'blocks', percent: '0.5', blockSize: 64, strict: true });
  assert.throws(() => parse('cells=10%&block=64'), { code: 'subsample-link-needs-method' });
  assert.deepEqual({ ...parse('cells=1000&sample=stratified&by=cell_type&alloc=balanced&min=3&seed=4294967295') },
    { mode: 'subsample', method: 'stratified', k: 1000, seed: 4294967295, field: 'cell_type', allocation: 'balanced', minPerCategory: 3, strict: true });
  assert.deepEqual({ ...parse('cells=5%&sample=spatial&embedding=X_umap&grid=16') },
    { mode: 'subsample', method: 'spatial', percent: '5', embedding: 'X_umap', gridSize: 16, strict: true });
  assert.deepEqual({ ...parse('cells=100%') }, { mode: 'all' });
  assert.deepEqual({ ...parse('cells=2') }, { mode: 'subsample', k: 2, strict: true });
});

test('malformed values and misplaced parameters are refused by name', () => {
  for (const [query, code] of [
    ['sample=uniform', 'subsample-link-needs-cells'],
    ['cells=0%', 'subsample-link-share-range'],
    ['cells=120%', 'subsample-link-share-range'],
    ['cells=ten', 'subsample-link-cells-value'],
    // One cell has no coordinate variation to draw (`FEWEST_OPEN_CELLS`):
    // the fewest a link opens is 2, refused with that reason.
    ['cells=0', 'subsample-link-too-few-cells'],
    ['cells=1', 'subsample-link-too-few-cells'],
    ['cells=4294967296', 'subsample-link-whole-number-range'],
    ['cells=10%&sample=random', 'subsample-link-method'],
    ['cells=10%&seed=-1', 'subsample-link-whole-number'],
    ['cells=10%&seed=4294967296', 'subsample-link-whole-number-range'],
    ['cells=10%&sample=uniform&by=x', 'subsample-link-parameter-of-another-method'],
    ['cells=10%&sample=stratified', 'subsample-link-needs-field'],
    ['cells=10%&sample=stratified&by=x&alloc=even', 'subsample-link-allocation'],
    ['cells=10%&cells=20%', 'subsample-link-parameter-twice'],
    ['cells=100%&sample=uniform', 'subsample-link-all-cells-parameters'],
    ['cells=', 'subsample-link-parameter-empty'],
  ]) {
    // The reason alone: main.js says it after "The link's cell subsample was
    // left out:", so it never repeats that prefix.
    assert.throws(() => parse(query), error => error.code === code && !/^The link/.test(error.message), query);
  }
});

test('a subsample is written as the parameters that reproduce it, and a link carries them', () => {
  const spec = { method: 'stratified', nObs: 5000, k: 500, seed: 3, field: 'sample', allocation: 'balanced', minPerCategory: 0 };
  const entries = subsampleUrlEntries(spec);
  assert.deepEqual(entries, [['cells', '500'], ['sample', 'stratified'], ['seed', '3'], ['by', 'sample'], ['alloc', 'balanced']]);
  const request = parseSubsampleUrlParameters(new URLSearchParams(entries));
  assert.deepEqual({ ...request }, { mode: 'subsample', method: 'stratified', k: 500, seed: 3, field: 'sample', allocation: 'balanced', strict: true });
  const link = subsampleLink('https://app.cellucid.com/?data=gh%3Aa%2Fb&theme=dark', new URLSearchParams('data=gh:a/b'), spec);
  assert.equal(link, 'https://app.cellucid.com/?data=gh%3Aa%2Fb&cells=500&sample=stratified&seed=3&by=sample&alloc=balanced');
  const shared = readDataSourceUrlParameters(`${link}&theme=dark`);
  assert.equal(shared.get('cells'), '500');
  assert.equal(shared.get('by'), 'sample');
  assert.equal(shared.get('theme'), null);
  const blocks = subsampleUrlEntries({ method: 'blocks', nObs: 10, k: 4, seed: 0, blockSize: 2 });
  assert.deepEqual(blocks, [['cells', '4'], ['sample', 'blocks'], ['seed', '0'], ['block', '2']]);
});

test('the share of a cell-major matrix a subsample reads is the share of its chunks its rows lie in', () => {
  // 10 rows of 3 entries, chunks of 6 entries (2 rows each).
  const pointers = Float64Array.from({ length: 11 }, (_, i) => 3 * i);
  assert.equal(keptChunkShare(pointers, Uint32Array.from([0, 1]), 6), 1 / 5);
  assert.equal(keptChunkShare(pointers, Uint32Array.from([0, 2, 4, 6, 8]), 6), 1);
  assert.equal(keptChunkShare(pointers, Uint32Array.from([1, 2]), 6), 2 / 5);
});

test('a link names the cells asked for, never a growing opening\'s step', () => {
  const uniform = { method: 'uniform', k: 131072, seed: 0 };
  const share = { method: 'uniform', k: 300000, seed: 7 };
  // A dataset opened whole, growing from its first 131,072 cells: every cell.
  const growingToAll = { nObs: 561947, kept: new Uint32Array(3), spec: uniform, autoFit: null, reproduced: null,
    growth: { target: 561947, final: { mode: 'all', genes: null } } };
  assert.equal(linkedSubsampleSpec(growingToAll), null);
  // A share growing to itself: the share.
  const growingToShare = { ...growingToAll, growth: { target: 300000, final: { mode: 'kept', spec: share, kept: new Uint32Array(3), autoFit: null, reproduced: null } } };
  assert.deepEqual(linkedSubsampleSpec(growingToShare), share);
  // Settled cells: the spec, unless fitted to the device or no longer reproduced.
  assert.deepEqual(linkedSubsampleSpec({ kept: new Uint32Array(3), spec: share, autoFit: null, reproduced: null }), share);
  assert.equal(linkedSubsampleSpec({ kept: new Uint32Array(3), spec: share, autoFit: { cells: 3 }, reproduced: null }), null);
  assert.equal(linkedSubsampleSpec({ kept: new Uint32Array(3), spec: share, autoFit: null, reproduced: false }), null);
  assert.equal(linkedSubsampleSpec({ kept: null, spec: null }), null);
  assert.equal(linkedSubsampleSpec(null), null);
});

test('a chunked growth step is named by its share\'s size, the same for a link and the session', async () => {
  const { openCellsValueOf } = await import('../assets/js/app/state/domains/cells.js');
  const spec = { method: 'uniform', k: 4096, seed: 3 };
  const chunkedStep = { nObs: 100000, kept: new Uint32Array(3), spec, autoFit: null, reproduced: null, chunks: { target: 30000 } };
  assert.deepEqual(linkedSubsampleSpec(chunkedStep), { ...spec, k: 30000 });
  assert.deepEqual(openCellsValueOf(chunkedStep), { method: 'uniform', k: 30000, seed: 3 });
  // Growing to every cell (Suo opened whole): every cell, for both.
  const growingToAll = { nObs: 561947, kept: new Uint32Array(3), spec: { method: 'uniform', k: 131072, seed: 0 }, autoFit: null, reproduced: null,
    growth: { target: 561947, final: { mode: 'all', genes: null } } };
  assert.equal(openCellsValueOf(growingToAll), null, 'an autosave of Suo while it grew reopened its first 131,072 cells');
  assert.equal(linkedSubsampleSpec(growingToAll), null);
});
