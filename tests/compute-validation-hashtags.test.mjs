/**
 * The method `hashtags` (`assets/js/app/compute/methods/hashtags.js`,
 * `kernels/hashtags.js`): which sample each cell is of, by the hashtag it was
 * stained with.
 *
 * - **Against Seurat's HTODemux** (`fixtures/compute/hashtags-reference/`,
 *   `scripts/generate-hashtags-reference.R`), on every 5th cell of the eight
 *   samples of GSE108313: each hashtag's cutoff, each cell's call and how far
 *   its highest hashtag is above its second. The groups of the two k-means,
 *   which Seurat starts a hundred times at random, settle on the same cells
 *   here, so every cutoff and every call is the same.
 * - **The negative binomial** (`assets/js/numerics/negative-binomial.js`)
 *   against R 4.4.3's own (`digamma` and `uniroot` for the size of the best
 *   fit, `qnbinom` and `qpois`).
 * - **On a page**: the hashtags of a table of their own, a counting tool's
 *   tallies left out, and those of a panel among other antibodies; one that
 *   was not used, said; and what cannot be told apart, refused with what to
 *   do.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { negativeBinomialQuantile, negativeBinomialSize } from '../assets/js/numerics/negative-binomial.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { array, stringFrame } from './helpers/anndata-store.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { openFieldsPage } from './helpers/compute-page.mjs';

const METHOD = methodOf('hashtags');
const REFERENCE = new URL('./fixtures/compute/hashtags-reference/', import.meta.url);
const GIVEN = JSON.parse(readFileSync(new URL('hashtags.json', REFERENCE), 'utf8'));

const valuesOf = (name, Type) => {
  const bytes = readFileSync(new URL(name, REFERENCE));
  return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

/** The method run on `counts`, a row a cell and a column a hashtag of `names`. */
function runOn(counts, names) {
  const genes = names.length;
  const cells = counts.length / genes;
  const [indices, data, indptr] = [[], [], new Int32Array(cells + 1)];
  counts.forEach((count, at) => {
    if (count > 0) {
      indices.push(at % genes);
      data.push(count);
    }
    if (at % genes === genes - 1) indptr[(at + 1) / genes] = indices.length;
  });
  const shape = { cells, genes: { ids: names, names: null, role: 'hashtags' }, expression: { genes, selected: genes, entries: indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' } };
  const params = METHOD.options.defaults();
  const resolved = METHOD.kernel.resolve(params, shape);
  const matrix = inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr, indices: Int32Array.from(indices), data: Float32Array.from(data) });
  const [{ elements, summary }] = computeInline([{
    method: METHOD, resolved, shape, keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written, inputs: { matrix: { key: null, columns: null } }, arrays: { matrix: { matrix } },
  }]);
  const columnOf = key => elements.find(element => element.key === key).column;
  const called = ({ codes, categories }) => Array.from(codes, code => categories[code]);
  return { labels: called(columnOf('hash.ID')), pairs: called(columnOf('HTO_classification')), margin: columnOf('HTO_margin').values, summary };
}

test('on real cells the samples are those Seurat\'s HTODemux tells: the cutoffs, the calls and the margins', () => {
  const { hashtags, cells, cutoffs } = GIVEN;
  const made = runOn(valuesOf('counts.u16', Uint16Array), hashtags);
  const calls = valuesOf('calls.u8', Uint8Array);
  const margin = valuesOf('margin.f32', Float32Array);
  assert.equal(made.summary.cells, cells);
  const expected = Array.from({ length: cells }, (_, cell) => {
    const [first, second] = calls.subarray(2 * cell, 2 * cell + 2);
    return first === 255 ? 'Negative' : first === second ? hashtags[first] : `${hashtags[first]}_${hashtags[second]}`;
  });
  assert.deepEqual(made.summary.cutoffs, cutoffs);
  assert.equal(expected.filter((call, cell) => call !== made.pairs[cell]).length, 0, 'the cells called otherwise');
  const farthest = margin.reduce((most, value, cell) => Math.max(most, Math.abs(value - made.margin[cell])), 0);
  assert.ok(farthest < 2e-6, `the margins are ${farthest} apart at most`);
  made.pairs.forEach((call, cell) => assert.equal(made.labels[cell], hashtags.includes(call) || call === 'Negative' ? call : 'Doublet'));
});

test('a negative binomial is fitted to counts and read at a share as R does, down to the Poisson of counts that vary no more', () => {
  const SHARES = [0.5, 0.9, 0.99, 0.999];
  for (const [counts, size, quantiles] of [
    [[0, 0, 0, 1, 1, 2, 2, 2, 3, 5, 7, 8, 14], 0.925527328745325, [2, 9, 18, 28]],
    [[12, 15, 15, 19, 22, 24, 30, 31, 35, 41, 58, 77], 3.84598928538965, [29, 54, 83, 109]],
    [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 9], 0.0720506684516153, [0, 2, 16, 37]],
    [[3, 4, 4, 5, 5, 5, 6, 6, 7], null, [5, 8, 11, 13]],
    [[610, 702, 733, 850, 921, 1003, 1408, 2210], 5.9776432056664, [996, 1633, 2310, 2902]],
  ]) {
    const mean = counts.reduce((sum, count) => sum + count, 0) / counts.length;
    const fitted = negativeBinomialSize(Float32Array.from(counts), counts.length, mean);
    if (size === null) assert.ok(fitted > 1e9 * mean, `a Poisson: ${fitted}`);
    else assert.ok(Math.abs(fitted - size) < 1e-6 * size, `${fitted} against ${size}`);
    assert.deepEqual(SHARES.map(share => negativeBinomialQuantile(share, mean, fitted)), quantiles);
  }
  for (const [mean, size, quantiles] of [
    [0.02, 0.1, [0, 0, 0, 0, 1, 3]], [3, 0.05, [0, 0, 0, 5, 66, 280]], [40, 2, [0, 2, 33, 79, 135, 240]], [40, 1e7, [14, 26, 40, 48, 55, 66]],
    [2500, 3.5, [26, 441, 2266, 4293, 6601, 10_676]], [1e5, 20, [26_813, 55_406, 98_338, 129_516, 159_233, 205_166]],
  ]) assert.deepEqual([1e-6, 0.01, 0.5, 0.9, 0.99, 0.9999].map(share => negativeBinomialQuantile(share, mean, size)), quantiles, `mean ${mean}, size ${size}`);
});

const CELLS = 480;

/**
 * What cell `cell` of the planted dataset carries, by the hashtags' places:
 * one of four, but every 23rd cell two, every 29th none, and the last no
 * count at all.
 */
const carried = cell => (cell === CELLS - 1 || cell % 29 === 4 ? [] : cell % 23 === 3 ? [cell % 4, (cell + 1) % 4].sort((a, b) => a - b) : [cell % 4]);

/** A cell's count of the hashtag at `tag`: hundreds of one it carries, a few of any other. */
const hashtagCount = (cell, tag) => (cell === CELLS - 1 ? 0 : carried(cell).includes(tag) ? 300 + ((cell * 37 + tag * 11) % 200) : (cell * (tag + 3) + tag) % 9);

/** A page of the planted cells with the table `key` in `obsm`: a column a feature of `columns`, its count in a cell. */
const pageWith = (t, key, columns) => openFieldsPage(t, {
  dataset: { n: CELLS, obsm: { [key]: stringFrame(Array.from({ length: CELLS }, (_, cell) => `cell-${cell}`), Object.fromEntries(Object.entries(columns).map(([name, count]) => [name, array(Float32Array.from({ length: CELLS }, (_, cell) => count(cell)))]))) } },
});

/** The hashtags `names` as such columns. */
const hashtagColumns = names => Object.fromEntries(names.map((name, tag) => [name, cell => hashtagCount(cell, tag)]));

/** The refusal of the run `params` on `page`: its code, and words that say what to do. */
const refused = (page, params, code, words) => assert.rejects(page.act('compute.hashtags', params), error => {
  assert.deepEqual([error.cause?.code, words.test(error.message)], [code, true], error.message);
  return true;
});

test('the hashtags of a table of their own tell the samples of the cells, whatever they are called and without a counting tool\'s tallies', async t => {
  const names = ['donor 1', 'donor 2', 'donor 3', 'donor 4'];
  const page = await pageWith(t, 'hto', { ...hashtagColumns(names), unmapped: cell => 900 + (cell % 50) });
  const ran = await page.act('compute.hashtags', {});
  const truth = Array.from({ length: CELLS }, (_, cell) => carried(cell).map(tag => names[tag]));
  const many = count => truth.filter(({ length }) => length === count).length;
  assert.deepEqual([ran.cells, ran.hashtags, ran.singlets, ran.doublets, ran.negatives, ran.no_counts, ran.hardly_used, ran.converged], [CELLS, 4, many(1), many(2), many(0), 1, 0, true]);
  assert.deepEqual(ran.hashtag_cells, names.map(name => truth.filter(each => each.length === 1 && each[0] === name).length));
  assert.deepEqual(ran.notes, ['1 cell has no hashtag count and is negative.']);
  assert.deepEqual(ran.arrays.map(({ key, modality }) => [key, modality]), ['hash.ID', 'HTO_classification', 'HTO_classification.global', 'HTO_margin', 'hashtags'].map(key => [key, 'hto']));
  const column = async key => {
    const { data, categories } = await page.adapter.getObsFieldData(`hto:${key}`);
    return Array.from(new Uint8Array(data), code => categories[code]);
  };
  assert.deepEqual(await column('HTO_classification'), truth.map(each => each.join('_') || 'Negative'));
  assert.deepEqual(await column('hash.ID'), truth.map(each => (each.length === 2 ? 'Doublet' : each[0] ?? 'Negative')));
  assert.deepEqual(await column('HTO_classification.global'), truth.map(each => ['Negative', 'Singlet', 'Doublet'][each.length]));
  // The tallies are read where they are named; a hashtag's own name alone cannot tell samples.
  assert.equal((await page.act('compute.hashtags', { tags: 'donor 1, DONOR 2, unmapped' })).hashtags, 3);
  await refused(page, { tags: 'donor 1' }, 'one-hashtag', /"donor 1" alone.*name every hashtag used/);
  await refused(page, { tags: 'donor 1, donor 9' }, 'hashtags-unknown', /"donor 9" is no feature.*as the file names them/);
  await refused(page, { positive_quantile: 1 }, 'quantile', /below 1/);
});

test('among other antibodies the hashtags are found by name, one that was not used is said, and a panel of none is refused', async t => {
  const names = ['Hashtag_1', 'Hashtag_2', 'Hashtag_3', 'Hashtag_4'];
  const markers = { CD3: cell => (cell % 3) * 50, IgG1_control: cell => cell % 4 };
  const page = await pageWith(t, 'protein_expression', { ...markers, ...hashtagColumns(names), Hashtag_9: cell => (cell === CELLS - 1 ? 0 : (cell * 5) % 3) });
  const every = await page.act('compute.hashtags', {});
  assert.deepEqual([every.hashtags, every.hardly_used], [5, 1]);
  assert.match(every.notes[0], /^1 hashtag marks hardly any cell: where it was not used, name the others in Hashtags/);
  const used = await page.act('compute.hashtags', { tags: names.join(', ') });
  assert.deepEqual([used.hashtags, used.hardly_used, used.singlets + used.doublets + used.negatives], [4, 0, CELLS]);
  assert.deepEqual(used.arrays.map(({ modality }) => modality), Array(5).fill('prot'));

  const none = await pageWith(t, 'protein_expression', markers);
  await refused(none, {}, 'no-hashtags', /None of the 2 features read is named as a hashtag \("CD3", "IgG1_control"\): name the hashtags in Hashtags/);
  await assert.rejects(none.compute.priceRun('compute.hashtags', {}), error => error.cause?.code === 'no-hashtags', 'and so its form says');
});
