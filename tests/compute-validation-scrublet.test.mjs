/**
 * `scrublet` ("Doublets") is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/scrublet.js`: the totals, each sample's
 * median, its gene selection, its components, its simulated doublets, its
 * scores and its threshold, every sample in the same passes), run whole
 * through its chain:
 *
 * - **Its rules, on planted cells.** A sample left out for each reason
 *   (fewer than two cells scored, too few cells for the doublets asked,
 *   fewer than two genes selected) has no score and no record, and the
 *   others are scored; "one sample" scores every cell as a sample field of
 *   one category does, in the same bytes, under scanpy's record of one
 *   sample; a sample's scores do not move when another sample is left out
 *   (its draws are keyed by its own code, its components are its own); the
 *   refusals, in the method's words.
 * - **Against scanpy's `pp.scrublet`**, run whole (seeds 0 to 9, exact
 *   neighbours) on the synthetic Cell Ranger file of the fixtures as one
 *   sample, as three samples and with doublets planted
 *   (`fixtures/compute/scrublet-method-reference.json`,
 *   `scripts/generate-scrublet-reference.py`): the run's scores and calls
 *   against scanpy's seed 0 within scanpy's own spread across seeds (each of
 *   its seeds 1 to 9 against its seed 0: the Spearman correlation of the
 *   scores, the share of the calls that agree and the Jaccard index of the
 *   cells called), each sample's threshold within its seeds' thresholds, and
 *   the planted doublets recovered at least as well as scanpy recovers them.
 *   The draws of the pairs are Cellucid's, not numpy's, so the bar is
 *   scanpy's spread, not its numbers. The PBMC 10k file's runs, too large
 *   for a contract test, are the decision record's (developer doc 40, doublets).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { LEFT_OUT, MIN_GENES, SCRUBLET_KERNEL, samplesScored } from '../assets/js/app/compute/kernels/scrublet.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { openReader } from './helpers/compute-reads.mjs';
import { readPass } from './helpers/dataset-folder.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { passMatrixOf } from './helpers/matrix-pass.mjs';

const SCRUBLET = methodOf('scrublet');
const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/scrublet-method-reference.json', import.meta.url), 'utf8'));
const SYNTHETIC = new URL('./fixtures/compute/synthetic-counts.h5', import.meta.url);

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
 * The method run whole on `matrix` (`computeInline`, the chain the page
 * runs): its cells in the samples `codes` names (null: one sample), at the
 * options `params` gives beside the defaults. Answers its elements by key,
 * its summary and what it read of its first part.
 *
 * @param {import('../assets/js/numerics/pass/blocks.js').InMemoryMatrix} matrix
 * @param {{codes?: Int32Array|null, categories?: string[], params?: Object}} [of]
 */
function runOn(matrix, { codes = null, categories = [], params = {} } = {}) {
  const run = () => {
    const shape = {
      cells: matrix.rows, labelings: { samples: codes === null ? null : { key: 'sample', categories: categories.length } },
      expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    };
    return {
      shape: { ...shape, sized: finished(SCRUBLET_KERNEL.sizedBy.sizes(shape, { samples: codes })) },
      inputs: {
        matrix: { key: null, slot: 'X', parts: { matrix } },
        samples: codes === null ? { key: null, parts: {} } : { key: 'sample', parts: { codes }, answers: { codes: { categories } } },
      },
    };
  };
  const asked = { batch_key: codes === null ? false : 'sample', ...params };
  const [made] = computeInline([exampleEntry(SCRUBLET, { name: 'validation', params: asked, run })]);
  assert.equal(made.ended, null, 'it read counts');
  const byKey = Object.fromEntries(made.elements.map(element => [element.key, element]));
  return { elements: byKey, summary: made.summary, read: made.read };
}

/** A run's scores, and its calls: 1, 0, or −1 where a cell has none. */
function callsOf({ elements }) {
  const { column } = elements.predicted_doublet;
  return {
    scores: elements.doublet_score.column.values,
    calls: Int8Array.from(column.values, (value, cell) => (column.mask?.[cell] === 1 ? -1 : value)),
  };
}

/** A matrix of `rows` counts on `genes` genes, each row from `rowOf(row, rng)`: its entries `[gene, count]`. */
function countsOf(rows, genes, rowOf, seed = 11) {
  const rng = makeStream(seed);
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    for (const [gene, count] of rowOf(row, rng)) {
      indices.push(gene);
      data.push(count);
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data });
}

/** A cell of two kinds of counts: a few genes high by its kind, every gene sometimes. */
const kindRow = kind => (row, rng) => {
  const entries = [];
  for (let gene = 0; gene < 60; gene++) {
    const high = gene % 4 === kind % 4 && gene < 24;
    if (high || rng.unit() < 0.4) entries.push([gene, 1 + rng.below(high ? 30 : 4)]);
  }
  return entries;
};

// ---------------------------------------------------------------------------
// Its rules, on planted cells
// ---------------------------------------------------------------------------

test('a sample of one cell, one of too few cells for the doublets asked and one that selects no gene are left out unscored; the sample scored is written as scanpy writes it', () => {
  // Cells 0–79 sample a; 80 sample b, alone; 81–82 sample c, two cells (6 doublets of 4 pairs at a ratio of 3); 83–94
  // sample d, twelve copies of one cell (no gene varies); 95 no sample.
  const twin = kindRow(1)(0, makeStream(3));
  const matrix = countsOf(96, 60, (row, rng) => (row >= 83 && row < 95 ? twin : kindRow(row % 3)(row, rng)));
  const codes = Int32Array.from({ length: 96 }, (_, cell) => (cell < 80 ? 0 : cell === 80 ? 1 : cell < 83 ? 2 : cell < 95 ? 3 : -1));
  const made = runOn(matrix, { codes, categories: ['a', 'b', 'c', 'd'], params: { sim_doublet_ratio: 3, n_prin_comps: 8 } });
  const { scored, leftOut } = samplesScored(made.read.cells, made.read.selected, 3);
  assert.deepEqual(scored, [0]);
  assert.deepEqual(leftOut, [{ sample: 1, why: LEFT_OUT.cells }, { sample: 2, why: LEFT_OUT.pairs }, { sample: 3, why: LEFT_OUT.genes }]);
  assert.equal(made.summary.samples, 1);
  assert.equal(made.summary.samples_left_out, 3);
  assert.equal(made.summary.renamed_samples, 0);
  assert.equal(made.summary.scored, 80);
  assert.equal(made.summary.unscored, 16);
  assert.equal(made.summary.simulated, 240);
  const { scores, calls } = callsOf(made);
  for (let cell = 0; cell < 96; cell++) {
    assert.equal(Number.isFinite(scores[cell]), cell < 80, `cell ${cell}'s score`);
    if (cell >= 80) assert.equal(calls[cell], -1, `cell ${cell} has no call`);
  }
  const record = made.elements.scrublet.value;
  assert.deepEqual(Object.keys(record), ['batches', 'batched_by']);
  assert.equal(record.batched_by, 'sample');
  assert.deepEqual(Object.keys(record.batches), ['a']);
  const a = record.batches.a;
  assert.equal(a.doublet_scores_sim.length, 240);
  assert.deepEqual(a.parameters, { expected_doublet_rate: 0.05, sim_doublet_ratio: 3, n_neighbors: 4, random_state: 0 });
  assert.equal(a.doublet_parents, undefined, 'no doublet_parents');
  if (a.threshold !== undefined) {
    let called = 0;
    for (let cell = 0; cell < 80; cell++) {
      assert.equal(calls[cell], scores[cell] > a.threshold ? 1 : 0, `cell ${cell}'s call`);
      called += calls[cell];
    }
    assert.equal(made.summary.predicted, called);
  }
});

test('one sample scores every cell as a sample field of one category does, in the same bytes, under scanpy\'s record of one sample', () => {
  const matrix = countsOf(150, 60, (row, rng) => kindRow(row % 3)(row, rng), 17);
  const alone = runOn(matrix, { params: { n_prin_comps: 10 } });
  const field = runOn(matrix, { codes: new Int32Array(150), categories: ['all'], params: { n_prin_comps: 10 } });
  // A category no store has a key for is under the name one can hold, and the summary's note says so, once.
  const slashed = runOn(matrix, { codes: new Int32Array(150), categories: ['NK/T'], params: { n_prin_comps: 10 } });
  assert.deepEqual(slashed.elements.scrublet.value.batches, { NK_T: alone.elements.scrublet.value });
  assert.deepEqual([slashed.summary.renamed_samples, field.summary.renamed_samples, alone.summary.renamed_samples], [1, 0, 0]);
  const notes = summary => SCRUBLET.notes(summary).filter(note => note.includes('NK_T'));
  assert.deepEqual([notes(slashed.summary).length, notes(field.summary).length], [1, 0]);
  assert.deepEqual(callsOf(alone), callsOf(field));
  assert.deepEqual(alone.summary, field.summary);
  assert.deepEqual(alone.elements.scrublet.value, field.elements.scrublet.value.batches.all);
  assert.equal(alone.elements.scrublet.value.batches, undefined, 'one sample\'s record is scanpy\'s unbatched one');
});

test('a sample\'s scores do not move when another sample is left out: its pairs are drawn by its own code, its components are its own', () => {
  const matrix = countsOf(240, 60, (row, rng) => kindRow(row % 4)(row, rng), 23);
  const both = Int32Array.from({ length: 240 }, (_, cell) => cell % 2);
  // Sample a cut to one cell, left out; the rest of its cells in no sample.
  const one = Int32Array.from(both, (code, cell) => (code === 0 && cell > 0 ? -1 : code));
  const scoredBoth = runOn(matrix, { codes: both, categories: ['a', 'b'], params: { n_prin_comps: 8 } });
  const scoredOne = runOn(matrix, { codes: one, categories: ['a', 'b'], params: { n_prin_comps: 8 } });
  assert.equal(scoredBoth.summary.samples, 2);
  assert.equal(scoredOne.summary.samples, 1);
  assert.equal(scoredOne.summary.samples_left_out, 1);
  const [x, y] = [callsOf(scoredBoth), callsOf(scoredOne)];
  for (let cell = 1; cell < 240; cell += 2) {
    assert.ok(Object.is(x.scores[cell], y.scores[cell]), `cell ${cell} of b: ${x.scores[cell]} and ${y.scores[cell]}`);
    assert.equal(x.calls[cell], y.calls[cell]);
  }
  assert.deepEqual(scoredBoth.elements.scrublet.value.batches.b, scoredOne.elements.scrublet.value.batches.b);
});

test('refused in its method\'s words: no sample field named, a matrix of no counts, an expected rate of 1, and no sample it can score', () => {
  const shape = { cells: 100, labelings: { samples: { key: 'sample', categories: 2 } }, expression: { genes: 60, holdsCounts: true } };
  const asked = { ...SCRUBLET.options.defaults(), batch_key: 'sample' };
  const refusedWith = (run, code) => {
    let refusal = null;
    try {
      run();
    } catch (error) {
      refusal = error;
    }
    assert.ok(refusal instanceof KernelRefusal, `refused, not ${String(refusal)}`);
    assert.equal(refusal.code, code);
    return refusalSentence(SCRUBLET, refusal);
  };
  assert.match(refusedWith(() => SCRUBLET_KERNEL.resolve({ ...asked, batch_key: null }, shape), 'needs-samples'), /choose the sample field, or One sample/);
  assert.match(refusedWith(() => SCRUBLET_KERNEL.resolve(asked, { ...shape, expression: { ...shape.expression, holdsCounts: false } }), 'needs-counts'), /not counts/);
  assert.match(refusedWith(() => SCRUBLET_KERNEL.resolve({ ...asked, expected_doublet_rate: 1 }, shape), 'rate'), /below 1, not 1\./);
  // Every sample of one cell: no sample can be scored, known when the run is planned.
  const resolved = SCRUBLET_KERNEL.resolve(asked, shape);
  const single = { ...shape, sized: { cells: [1, 1] } };
  assert.match(refusedWith(() => SCRUBLET_KERNEL.chain(resolved, single), 'no-samples'), /No sample can be scored: of the 2 samples, 2 samples are left out/);
  // Every cell one copy: no gene varies, which only the run finds.
  const twin = kindRow(0)(0, makeStream(5));
  assert.throws(() => runOn(countsOf(40, 60, () => twin)), error => error instanceof KernelRefusal && error.code === 'no-samples');
});

// ---------------------------------------------------------------------------
// Against scanpy's pp.scrublet
// ---------------------------------------------------------------------------

/** The synthetic file's counts as the app's reader reads them, by cells. */
let synthetic = null;
async function syntheticCounts() {
  synthetic ??= (async () => {
    const reader = await openReader({ file: new File([readFileSync(SYNTHETIC)], 'synthetic-counts.h5') });
    try {
      const pass = await readPass(reader, null);
      const { rows, genes, orientation } = pass.cut.integers;
      assert.equal(pass.scopeRow.length, 0, 'its pass rows are its cells in order');
      const csr = passMatrixOf(pass.blocks, { orientation, rows, genes });
      return { rows, genes, ...csr };
    } finally {
      reader.close();
    }
  })();
  return synthetic;
}

/** The counts with a row appended for each planted pair, the sum of its two cells' counts. */
function plantedOf({ rows, genes, indptr, indices, data }, pairs) {
  const ptr = [...indptr];
  const at = [...indices];
  const values = [...data];
  for (const [a, b] of pairs) {
    const sum = new Map();
    for (const cell of [a, b]) for (let e = indptr[cell]; e < indptr[cell + 1]; e++) sum.set(indices[e], (sum.get(indices[e]) ?? 0) + data[e]);
    for (const gene of [...sum.keys()].sort((x, y) => x - y)) {
      at.push(gene);
      values.push(sum.get(gene));
    }
    ptr.push(at.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows + pairs.length, genes], indptr: ptr, indices: at, data: values });
}

const decoded = (text, Type) => {
  const bytes = Buffer.from(text, 'base64');
  return new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT);
};

/** Each value's rank among `values`, ties by their mean rank: Spearman's ranks. */
function ranksOf(values) {
  const order = Array.from(values.keys()).sort((a, b) => values[a] - values[b]);
  const ranks = new Float64Array(values.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) j++;
    for (let t = i; t <= j; t++) ranks[order[t]] = (i + j) / 2;
    i = j + 1;
  }
  return ranks;
}

function pearson(x, y) {
  let mx = 0;
  let my = 0;
  for (let i = 0; i < x.length; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= x.length;
  my /= y.length;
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

/** A run against scanpy's seed 0, as the generator measures scanpy's seeds against it. */
function against({ scores, calls }, reference) {
  const base = decoded(reference.scores, Float32Array);
  const called = decoded(reference.called, Uint8Array);
  let agree = 0;
  let both = 0;
  let either = 0;
  for (let cell = 0; cell < base.length; cell++) {
    const call = calls[cell] === 1 ? 1 : 0;
    agree += call === called[cell] ? 1 : 0;
    both += call & called[cell];
    either += call | called[cell];
  }
  return { spearman: pearson(ranksOf(Float64Array.from(scores)), ranksOf(Float64Array.from(base))), agree: agree / base.length, jaccard: either === 0 ? 1 : both / either };
}

/**
 * The bar of a statistic of scanpy's spread (its seeds 1 to 9 against seed
 * 0): its least, less the spread's width, so a run of other draws is held
 * where a tenth seed of scanpy's could fall.
 */
const barOf = (spread, key) => {
  const values = spread.map(each => each[key]);
  return Math.min(...values) - (Math.max(...values) - Math.min(...values));
};

/** The seeds the planted doublets are recovered over: a median of a few draws of the run's own spread. */
const PLANTED_SEEDS = 5;

/** The median of numbers. */
function medianOf(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Each sample's thresholds across scanpy's seeds, by its name. */
const thresholdsOf = reference => Object.fromEntries(Object.keys(reference.seeds[0].thresholds).map(name => [name, reference.seeds.map(seed => seed.thresholds[name])]));

for (const [name, codesOf] of [['one', () => null], ['three', rows => Int32Array.from({ length: rows }, (_, cell) => cell % 3)], ['planted', () => null]]) {
  test(`on the synthetic file, ${name === 'one' ? 'one sample' : name === 'three' ? 'three samples' : 'doublets planted'}: the scores and calls within scanpy's spread across seeds`, async () => {
    const reference = REFERENCE[name];
    const counts = await syntheticCounts();
    const matrix = name === 'planted' ? plantedOf(counts, reference.pairs) : inMemoryMatrix({ format: 'csr', shape: [counts.rows, counts.genes], ...counts });
    assert.equal(matrix.rows, reference.cells);
    const codes = codesOf(matrix.rows);
    const made = runOn(matrix, { codes, categories: ['0', '1', '2'] });
    const run = callsOf(made);
    const said = against(run, reference);
    for (const key of ['spearman', 'agree', 'jaccard']) {
      assert.ok(said[key] >= barOf(reference.spread, key), `${key} ${said[key]} against scanpy's seed 0, below scanpy's spread: ${JSON.stringify(reference.spread.map(each => each[key]))}`);
    }
    // Each sample's threshold where scanpy's seeds put theirs, give or take their spread.
    const record = made.elements.scrublet.value;
    for (const [sample, values] of Object.entries(thresholdsOf(reference))) {
      const own = (codes === null ? record : record.batches[sample]).threshold;
      const low = Math.min(...values);
      const high = Math.max(...values);
      assert.ok(own >= low - (high - low) && own <= high + (high - low), `sample ${sample || '(one)'}'s threshold ${own}, scanpy's ${JSON.stringify(values)}`);
    }
    assert.equal(made.summary.scored, matrix.rows, `every cell holds values in ${MIN_GENES} genes or more`);
    if (name === 'planted') {
      // At least as well as scanpy recovers them: over seeds of its own, the run's median share called and median
      // percentile of their scores no lower than scanpy's least seed's (one seed of either is a draw of its spread).
      const cells = reference.cells - reference.pairs.length;
      const recoveredBy = made => {
        const { scores, calls } = callsOf(made);
        const ranks = ranksOf(Float64Array.from(scores));
        let called = 0;
        let percentile = 0;
        for (let cell = cells; cell < reference.cells; cell++) {
          called += calls[cell] === 1 ? 1 : 0;
          percentile += (ranks[cell] + 1) / reference.cells;
        }
        return { called: called / reference.pairs.length, percentile: percentile / reference.pairs.length };
      };
      const seeds = [made, ...Array.from({ length: PLANTED_SEEDS - 1 }, (_, at) => runOn(matrix, { params: { random_state: at + 1 } }))].map(recoveredBy);
      for (const key of ['called', 'percentile']) {
        const median = medianOf(seeds.map(each => each[key]));
        const least = Math.min(...reference.recovery.map(each => each[key]));
        assert.ok(median >= least, `the planted doublets' ${key}: the median ${median} of ${JSON.stringify(seeds.map(each => each[key]))}, scanpy's least ${least}`);
      }
    }
  });
}
