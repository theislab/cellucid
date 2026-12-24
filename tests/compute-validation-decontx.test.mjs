/**
 * `decontx` ("Ambient RNA") is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/decontx.js`: each pair of a sample and a
 * cluster counted, then each sample's mixture of its clusters' own profiles
 * and its ambient one), run whole through its chain:
 *
 * - **Its rules, on planted cells.** Soup planted in the cells of three
 *   types is recovered cell by cell (of its genes, the other types': the
 *   clusters say nothing of a type's own), and the soup's genes are the ones
 *   planted; a sample is judged as if it were alone; one of a single cluster
 *   is left out and named, and a run of no other is refused in the method's
 *   words; a cell of no count, of no sample or of no cluster has no
 *   estimate; a gene nobody has a count of has no ratio.
 * - **Raw droplets.** With the droplets of its capture, a cell's whole soup
 *   is told, of its own type's genes too, and a sample of one cluster is
 *   judged. Each sample finds its capture by its cells' barcodes; one that
 *   finds none is told from its clusters, and droplets of no sample are refused.
 * - **Against decontX 1.8.0** (`fixtures/compute/decontx-reference/`,
 *   `scripts/generate-decontx-reference.R`) on every 4th kept cell of the
 *   PBMC 10k in its Louvain clusters: each cell's contamination, their
 *   median, and 50 genes' counts without ambient RNA, told from the clusters
 *   and from the raw file's droplets of 1 to 100 molecules. decontX draws where a
 *   cell starts by its seed and stops before the draw is forgotten, so it is
 *   held to the mean of ten seeds, and to lie as near it as a seed's own.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { DECONTX_KERNEL } from '../assets/js/app/compute/kernels/decontx.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { NO_BARCODE } from '../assets/js/data/barcodes.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { medianInPlace } from '../assets/js/numerics/order-stats.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { ambientOdds, correctedCount } from '../assets/js/numerics/corrected-counts.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { datasetReader, readPass } from './helpers/dataset-folder.mjs';
import { matrixRows } from './helpers/matrix-rows.mjs';

const METHOD = methodOf('decontx');
const FOLDER = new URL('./fixtures/compute/decontx-reference/', import.meta.url);

// ---------------------------------------------------------------------------
// A run of the method, through its chain
// ---------------------------------------------------------------------------

/** A generator's value once every step of it ran. */
function finished(steps) {
  let step;
  do step = steps.next(); while (step.done !== true);
  return step.value;
}

/**
 * The method run whole on `cells` × `genes` counts (`arrays`: those of the
 * matrix role, `computeInline`), each cell in the sample and the cluster its
 * codes name (`samples` null: one sample), its soup read from `droplets`
 * where given (a file's, as its parser reads it, beside each cell's barcode
 * and the matrix's gene names). Answers what each output holds by
 * its role, its summary and its notes.
 */
function runOn({ cells, genes, entries, arrays }, { samples = null, groups, droplets = null, params = {} }) {
  const codes = { samples: samples?.codes ?? null, groups: groups.codes };
  const names = { samples: samples?.names, groups: groups.names };
  const shape = {
    cells, labelings: { samples: samples === null ? null : { key: 'sample', categories: samples.names.length }, groups: { key: 'leiden', categories: groups.names.length } },
    expression: { genes, selected: genes, entries, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  };
  let read = null;
  if (droplets !== null) {
    const found = new Set(DECONTX_KERNEL.libraries.droplets.genes(droplets.data, { names: droplets.genes }));
    const { sizes, sizing } = DECONTX_KERNEL.libraries.droplets.place({ data: droplets.data, positionOf: new Map(droplets.genes.map((gene, at) => [gene, at]).filter(([gene]) => found.has(gene))), genes, names: droplets.genes }, {});
    shape.libraries = { droplets: sizes };
    read = { ...sizing, barcodes: droplets.barcodes };
  }
  const sized = { ...shape, sized: finished(DECONTX_KERNEL.sizedBy.sizes(shape, { ...codes, droplets: read }, names)) };
  const asked = { ...METHOD.options.defaults(), batch_key: samples === null ? false : 'sample', groupby: 'leiden', ...params };
  const resolved = DECONTX_KERNEL.resolve(asked, sized);
  const { written } = keysAt(METHOD, { params: { ...asked, ...resolved.params } });
  const labeling = (key, role) => (codes[role] === null ? { key: null, columns: null } : { key, columns: null });
  const [made] = computeInline([{
    method: METHOD, resolved, shape: sized, keys: written,
    inputs: { matrix: { key: null, slot: 'X', columns: null }, samples: labeling('sample', 'samples'), groups: labeling('leiden', 'groups') },
    arrays: { matrix: arrays, samples: samples === null ? {} : { codes: samples.codes }, groups: { codes: groups.codes } },
    answers: { ...(samples === null ? {} : { samples: { codes: { categories: samples.names } } }), groups: { codes: { categories: groups.names } } },
  }]);
  assert.equal(made.ended, null, 'it read counts');
  const of = Object.fromEntries(Object.entries(written).map(([role, key]) => [role, made.elements.find(element => element.key === key)]));
  return { ...of, contamination: of.contamination.column.values, summary: made.summary, notes: METHOD.notes(made.summary, asked) };
}

/** Counts held here, `rowOf(cell)` a cell's count of each gene, as a run reads them. */
function planted(cells, genes, rowOf) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < cells; cell++) {
    rowOf(cell).forEach((count, gene) => {
      if (count === 0) return;
      indices.push(gene);
      data.push(count);
    });
    indptr.push(indices.length);
  }
  return { cells, genes, entries: indices.length, arrays: { matrix: inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr, indices, data }) } };
}

function medianOf(values) {
  const finite = Float64Array.from(values).filter(Number.isFinite);
  return medianInPlace(finite, finite.length);
}
const share = (part, whole) => part / whole;

/** The Pearson correlation of two lists. */
function pearson(x, y) {
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const [mx, my] = [mean(x), mean(y)];
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < x.length; i++) {
    xy += (x[i] - mx) * (y[i] - my);
    xx += (x[i] - mx) ** 2;
    yy += (y[i] - my) ** 2;
  }
  return xy / Math.sqrt(xx * yy);
}

// ---------------------------------------------------------------------------
// Its rules, on planted cells
// ---------------------------------------------------------------------------

const TYPES = 3;
const GENES = 90;

/**
 * Cells of three types, each of 30 genes of its own and none of the others',
 * with `soupOf(cell)` of a cell's molecules drawn from the mean of the types'
 * profiles: what a droplet of the lysed cells holds.
 */
function soupedCells(cells, soupOf, { seed = 5, molecules = 2000 } = {}) {
  const rng = makeStream(seed);
  // A gene's weight in its type's profile, from one to twelve.
  const weight = gene => 1 + ((gene * 7) % 12);
  const own = (GENES / TYPES);
  const profile = type => Array.from({ length: own }, (_, at) => weight(type * own + at));
  const drawOf = weights => {
    const total = weights.reduce((sum, value) => sum + value, 0);
    let left = rng.unit() * total;
    let at = 0;
    while (left >= weights[at] && at < weights.length - 1) left -= weights[at++];
    return at;
  };
  const truth = new Float64Array(cells);
  const counts = Array.from({ length: cells }, (_, cell) => {
    const row = new Array(GENES).fill(0);
    let soup = 0;
    for (let molecule = 0; molecule < molecules; molecule++) {
      const ambient = rng.unit() < soupOf(cell);
      const type = ambient ? rng.below(TYPES) : cell % TYPES;
      row[type * own + drawOf(profile(type))]++;
      soup += ambient ? 1 : 0;
    }
    truth[cell] = share(soup, molecules);
    return row;
  });
  return { counts, truth };
}

const typesOf = cells => ({ codes: Int32Array.from({ length: cells }, (_, cell) => cell % TYPES), names: ['T', 'B', 'NK'] });

test('soup planted in cells of three types is told cell by cell, its genes those planted, and the corrected counts are the types\' own', () => {
  const cells = 240;
  const molecules = 2000;
  // From none to a fifth of a cell's molecules, a tenth in the median.
  const { counts, truth } = soupedCells(cells, cell => 0.2 * share(cell % 11, 10), { molecules });
  const made = runOn(planted(cells, GENES, cell => counts[cell]), { groups: typesOf(cells) });
  assert.equal(made.summary.judged, cells);
  // The soup's molecules of a cell's own type's genes are told from the cell's own by nothing the clusters say: what is
  // told is those of the other types' genes, two thirds of what was planted.
  const told = Float64Array.from(counts, (row, cell) => share(row.reduce((sum, count, gene) => (Math.floor(gene / 30) === cell % TYPES ? sum : sum + count), 0), molecules));
  assert.ok(Math.abs(medianOf(told) - (2 / 3) * medianOf(truth)) < 0.005);
  assert.ok(Math.abs(medianOf(made.contamination) - medianOf(told)) < 0.02, `median ${medianOf(made.contamination)} of ${medianOf(told)} to be told`);
  assert.ok(pearson(Array.from(made.contamination), Array.from(told)) > 0.99);
  const [ambient] = [made.ambient.frame];
  assert.deepEqual(ambient.shape, [GENES, 1]);
  assert.ok(Math.abs(ambient.values.reduce((sum, value) => sum + value, 0) - 1) < 1e-5, 'the shares of the soup are of the whole');
  const { values: ratio, columns } = made.ratio.frame;
  assert.deepEqual(columns, ['T', 'B', 'NK']);
  let left = 0;
  let foreign = 0;
  counts.forEach((row, cell) => row.forEach((count, gene) => {
    if (count === 0 || Math.floor(gene / 30) === cell % TYPES) return;
    foreign += count;
    left += correctedCount(count, ratio[gene * TYPES + (cell % TYPES)], ambientOdds(made.contamination[cell]));
  }));
  assert.ok(share(left, foreign) < 0.05, `${left} of ${foreign} molecules of other types' genes are left`);
});

test('a sample is judged as if it were alone; one of a single cluster is left out and named; a cell of no count, no sample or no cluster has no estimate and keeps its counts', () => {
  const cells = 180;
  const { counts } = soupedCells(cells, () => 0.1, { molecules: 400 });
  // Samples a and b of three types, c of one; cell 7 holds nothing, cell 11 no sample, cell 13 no cluster; no cell holds gene 4.
  const codes = Int32Array.from({ length: cells }, (_, cell) => (cell === 11 ? -1 : cell < 80 ? 0 : cell < 150 ? 1 : 2));
  const groups = { codes: typesOf(cells).codes.map((code, cell) => (cell === 13 ? -1 : cell >= 150 ? 0 : code)), names: typesOf(1).names };
  const rowOf = cell => counts[cell].map((count, gene) => (cell === 7 || gene === 4 ? 0 : count));
  const data = planted(cells, GENES, rowOf);
  const made = runOn(data, { samples: { codes, names: ['a', 'b', 'c'] }, groups });
  const estimated = cell => cell < 150 && cell !== 7 && cell !== 11 && cell !== 13;
  made.contamination.forEach((value, cell) => assert.equal(Number.isFinite(value), estimated(cell), `cell ${cell}`));
  assert.deepEqual([made.summary.cells, made.summary.judged, made.summary.unjudged, made.summary.samples, made.summary.samples_left_out], [cells, 147, 33, 2, 1]);
  assert.ok(made.notes.some(note => note.includes('of one cluster and left out')) && made.notes.some(note => note.startsWith('33 cells have no estimate')), made.notes.join('\n'));
  assert.deepEqual(made.ratio.frame.columns, ['a-T', 'a-B', 'a-NK', 'b-T', 'b-B', 'b-NK', 'c-T']);
  const pairs = 7;
  for (let pair = 0; pair < pairs; pair++) assert.ok(Number.isNaN(made.ratio.frame.values[4 * pairs + pair]), 'a gene of no count has no ratio');
  for (let gene = 0; gene < GENES; gene++) assert.ok(Number.isNaN(made.ratio.frame.values[gene * pairs + 6]), 'a sample left out has no ratio');
  // Each cell's total is of its counts as the corrected layer holds them; of a cell with no estimate, its molecules.
  const codeOf = made.clusters.column.codes;
  const correctedTotal = cell => rowOf(cell).reduce((sum, count, gene) => sum + (count === 0 ? 0
    : correctedCount(count, estimated(cell) ? made.ratio.frame.values[gene * pairs + codeOf[cell]] : NaN, ambientOdds(made.contamination[cell]))), 0);
  assert.deepEqual(made.corrected_total.column.values, Float32Array.from({ length: cells }, (_, cell) => correctedTotal(cell)));
  assert.equal(made.corrected_total.key, 'decontXcounts_total');
  const { value: record } = made.record;
  assert.deepEqual([record.samples, Array.from(record.cells), record.told_from], [['a', 'b', 'c'], [77, 70, 30], ['clusters', 'clusters', 'clusters']]);
  assert.deepEqual(['ambient_molecules', 'median_contamination', 'delta_native', 'delta_ambient'].map(key => Array.from(record[key], Number.isFinite)), Array.from({ length: 4 }, () => [true, true, false]));

  const alone = runOn(data, { samples: { codes: codes.map(code => (code === 1 ? 1 : -1)), names: ['a', 'b', 'c'] }, groups });
  assert.deepEqual(alone.contamination.slice(80, 150), made.contamination.slice(80, 150));
  assert.equal(alone.record.value.iterations[0], record.iterations[1]);
  // As its own dataset, one sample.
  const own = runOn(planted(70, GENES, cell => rowOf(cell + 80)), { groups: { codes: groups.codes.slice(80, 150), names: groups.names } });
  assert.deepEqual(own.contamination, made.contamination.slice(80, 150));

  const refused = (error, sentence) => error instanceof KernelRefusal && error.code === 'one-cluster' && plainSentence(refusalSentence(METHOD, error)) === sentence;
  const one = { codes: new Int32Array(cells), names: ['T'] };
  assert.throws(() => runOn(data, { groups: one }), error => refused(error, 'One cluster of "leiden": nothing to tell soup from cells by. Choose a field with two clusters or more, or run Leiden first.'));
  assert.throws(() => runOn(data, { samples: { codes, names: ['a', 'b', 'c'] }, groups: one }),
    error => refused(error, 'Each sample is of one cluster of "leiden": nothing to tell soup from cells by. Choose a field with two clusters or more in a sample, or run Leiden first.'));
});

const NAMES = Array.from({ length: GENES }, (_, gene) => `GENE${gene}`);

/** The captures of a file of droplets, each of the soup planted (`soupedCells`) with the barcodes of the cells `of` names, a cell's its place. */
function soupedDroplets(captures) {
  const weight = gene => 1 + ((gene * 7) % 12);
  const whole = Array.from({ length: TYPES }, (_, type) => Array.from({ length: GENES / TYPES }, (__, at) => weight(type * (GENES / TYPES) + at)).reduce((sum, value) => sum + value, 0));
  const sums = Float64Array.from({ length: GENES }, (_, gene) => Math.round((30_000 * weight(gene)) / whole[Math.floor(gene / (GENES / TYPES))]));
  return {
    ids: NAMES.map((_, gene) => `ENSG${String(gene).padStart(11, '0')}`), names: NAMES,
    captures: captures.map(({ name, of }) => ({ name, droplets: 1500, molecules: sums.reduce((sum, value) => sum + value, 0), sums, barcodes: Uint32Array.from(of) })),
  };
}

test('with the raw droplets a cell\'s whole soup is told, a sample of one cluster is judged, and each sample finds its capture by its barcodes', () => {
  const cells = 240;
  // Sample a of three types, b of one, c of three with no droplets of its own.
  const { counts, truth } = soupedCells(cells, cell => 0.2 * share(cell % 11, 10));
  const sampleOf = cell => Math.floor(cell / 80);
  const of = sample => Array.from({ length: cells }, (_, cell) => cell).filter(cell => sampleOf(cell) === sample);
  const samples = { codes: Int32Array.from({ length: cells }, (_, cell) => sampleOf(cell)), names: ['a', 'b', 'c'] };
  const typeOf = cell => (sampleOf(cell) === 1 ? 0 : cell % TYPES);
  const own = soupedCells(cells, cell => 0.2 * share(cell % 11, 10), { seed: 9 });
  // Sample b holds cells of the first type alone.
  const ofFirst = Array.from({ length: cells }, (_, cell) => cell).filter(cell => cell % TYPES === 0);
  const rowOf = cell => (sampleOf(cell) === 1 ? own.counts[ofFirst[cell - 80]] : counts[cell]);
  const truthOf = cell => (sampleOf(cell) === 1 ? own.truth[ofFirst[cell - 80]] : truth[cell]);
  const groups = { codes: Int32Array.from({ length: cells }, (_, cell) => typeOf(cell)), names: ['T', 'B', 'NK'] };
  const data = planted(cells, GENES, rowOf);
  const barcodes = Uint32Array.from({ length: cells }, (_, cell) => cell);
  // A tenth of a's cells have barcodes b's capture has too, and one of b's cells none.
  barcodes[90] = NO_BARCODE;
  const captures = [{ name: 'b_raw.h5', of: [...of(1), ...of(0).slice(0, 8)].sort((x, y) => x - y) }, { name: 'a_raw.h5', of: of(0) }];
  const droplets = { data: soupedDroplets(captures), barcodes, genes: NAMES };
  const made = runOn(data, { samples, groups, droplets });
  for (const sample of [0, 1]) {
    const told = of(sample).map(cell => made.contamination[cell]);
    const planting = of(sample).map(truthOf);
    assert.ok(Math.abs(medianOf(told) - medianOf(planting)) < 0.02 && pearson(told, planting) > 0.98, `sample ${sample}: median ${medianOf(told)} of ${medianOf(planting)} planted, r ${pearson(told, planting)}`);
  }
  const { value: record } = made.record;
  assert.deepEqual([record.told_from, record.captures, Array.from(record.empty_droplets)], [['droplets', 'droplets', 'clusters'], ['a_raw.h5', 'b_raw.h5', ''], [1500, 1500, 0]]);
  assert.deepEqual([made.summary.samples, made.summary.samples_from_droplets, made.summary.empty_droplets, made.summary.samples_unchecked], [3, 2, 3000, 0]);
  assert.ok(made.notes.some(note => note.startsWith('1 sample judged from the clusters alone')), made.notes.join('\n'));
  // The sample with none is told as it is with no droplets read.
  assert.deepEqual(made.contamination.slice(160), runOn(data, { samples, groups }).contamination.slice(160));

  const refused = (asked, code) => assert.throws(() => runOn(data, { samples, groups, ...asked }), error => error instanceof KernelRefusal && error.code === code && refusalSentence(METHOD, error) !== '');
  const unnamed = new Uint32Array(cells).fill(NO_BARCODE);
  refused({ droplets: { ...droplets, barcodes: barcodes.map(code => code + 1000) } }, 'droplets-other');
  refused({ droplets: { ...droplets, barcodes: unnamed } }, 'droplets-unnamed');
  refused({ droplets: { ...droplets, data: soupedDroplets([{ name: 'a_raw.h5', of: of(0) }, { name: 'b_raw.h5', of: of(1) }, { name: 'c_raw.h5', of: of(2) }]) }, samples: null }, 'droplets-several');
  // One sample and one capture whose names say nothing are taken to be of each other, and it is said.
  const taken = runOn(data, { groups, droplets: { ...droplets, data: soupedDroplets(captures.slice(0, 1)), barcodes: unnamed } });
  assert.deepEqual([taken.summary.samples_from_droplets, taken.summary.samples_unchecked, taken.notes.some(note => note.startsWith('The names hold no barcodes'))], [1, 1, true]);
});

// ---------------------------------------------------------------------------
// Against decontX
// ---------------------------------------------------------------------------

/** How near decontX's estimate each is: the farthest cell, the medians, and the correlation of a gene's corrected counts. */
const NEAR = Object.freeze({ farthest: 0.05, median: 0.002, corrected: 0.999 });

test('on 10k PBMCs each cell\'s contamination and 50 genes\' counts without ambient RNA are decontX\'s', async t => {
  const reader = await datasetReader(t, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
  if (reader === null) return;
  const reference = JSON.parse(readFileSync(new URL('reference.json', FOLDER), 'utf8'));
  const { flags, clusters } = JSON.parse(readFileSync(new URL('../pbmc10k-reference.json', FOLDER), 'utf8'));
  const flagged = new Set([...flags.outlier, ...flags.mtOutlier]);
  const { source: X, scopeRow, majors } = await readPass(reader, null);
  const cells = majors.rows;
  const taken = Array.from({ length: cells }, (_, cell) => cell).filter(cell => !flagged.has(cell)).map((cell, at) => [cell, at]).filter(([, at]) => at % reference.stride === 0);
  assert.equal(taken.length, reference.cells);
  // Every other cell of the file is of no cluster, and so of no pair.
  const codes = new Int32Array(cells).fill(-1);
  for (const [cell, at] of taken) codes[cell] = clusters.labels[at];
  const groups = { codes, names: Array.from({ length: 1 + Math.max(...clusters.labels) }, (_, cluster) => String(cluster)) };
  const data = { cells, genes: majors.genes, entries: X.integers.entries, arrays: { streams: { matrix: X }, order: scopeRow } };
  const kept = name => {
    const bytes = readFileSync(new URL(name, FOLDER));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  };
  const rows = await matrixRows(reader, 'X', taken.map(([cell]) => cell));
  const sums = Float64Array.from(new Int32Array(kept('droplets.i32')));
  const names = Array.from(sums, (_, gene) => `gene ${gene}`);
  const raw = { ids: names, names, captures: [{ name: 'raw.h5', droplets: 1, molecules: 1, sums, barcodes: Uint32Array.of(1) }] };
  for (const [told, droplets] of /** @type {const} */ ([['clusters', null], ['droplets', { data: raw, barcodes: new Uint32Array(cells).fill(1), genes: names }]])) {
    nearTheirs(told, runOn(data, { groups, droplets }), reference, { taken, codes, rows, corrected: new Float32Array(kept(`corrected-${told}.f32`)) });
  }
});

/** Hold a run to decontX's runs told from the same (`told`). */
function nearTheirs(told, made, reference, { taken, codes, rows, corrected }) {
  const theirs = reference.runs[told];
  const ours = taken.map(([cell]) => made.contamination[cell]);
  const farthest = Math.max(...ours.map((value, at) => Math.abs(value - theirs.contamination[at])));
  const said = { correlation: pearson(ours, theirs.contamination), farthest, medians: [medianOf(ours), medianOf(theirs.contamination)] };
  assert.ok(farthest <= NEAR.farthest && Math.abs(said.medians[0] - said.medians[1]) <= NEAR.median, `${told}: ${JSON.stringify(said)}`);
  // decontX's own answers, a seed each, lie about their mean: this one, which draws nothing, lies among them.
  assert.ok(said.correlation >= Math.min(...theirs.seeds.map(seed => seed.correlation)), JSON.stringify({ ...said, seeds: theirs.seeds }));

  // The kept genes' counts without ambient RNA, gene after gene, of the cells with a count of it.
  const { values: ratio, shape: [, pairs] } = made.ratio.frame;
  let read = 0;
  reference.genes.forEach((gene, place) => {
    const without = rows.flatMap(({ genes, values }, at) => {
      const entry = genes.indexOf(gene);
      if (entry === -1) return [];
      const [cell] = taken[at];
      return [correctedCount(values[entry], ratio[gene * pairs + codes[cell]], ambientOdds(made.contamination[cell]))];
    });
    const near = pearson(without, corrected.subarray(read, read + without.length));
    assert.ok(near >= NEAR.corrected, `${told}, ${reference.symbols[place]}: ${near}`);
    read += without.length;
  });
  assert.equal(read, corrected.length, 'a value each count of the kept genes');
}
