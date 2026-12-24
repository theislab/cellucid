/**
 * PCA's program (`assets/js/numerics/programs/pca-krylov.js`) over groups of
 * cells, each a problem of its own over its own genes (a sample's
 * selection, for doublets), held to what it must be:
 *
 * - **One group is the run without groups**, byte for byte: every cell in
 *   group 0 and each gene its own place give the bytes of the run that names
 *   no group, under every cut of every example, both ways of reading.
 * - **G groups are G runs**: each group's scores, loadings and variances are
 *   those of a run over its own cells and genes alone, to 1e-10 (the sums
 *   over cells fold the same cells in other grains, so the last bits move);
 *   its genes' means and divisors bit for bit (each one sum over its cells
 *   in pass order); its signs, ranks and cells left out are the same.
 * - **What a group does not hold** is no number: a cell of no group, a
 *   component past a group's own; and a run whose groups do not fit the
 *   stream is refused by name.
 * - **Values `norm`**, each cell's counts scaled to the target without the
 *   logarithm (`expression-values.js` `transformValue`, no log), are the
 *   same run as those values given as stored.
 * - **What is kept of a matrix stored by cells** gives the bytes of the run
 *   that keeps nothing, also of rows of one row unit that several blocks hold
 *   and of more row units than a turn has, whoever runs them (the examples are
 *   too small for a unit of more than one grain, and for a second turn).
 *
 * Bytes across gangs and transports are the determinism comparison's
 * (`numerics-programs.test.mjs`, the program's examples of groups).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { cellFactor, transformValue } from '../assets/js/numerics/expression-values.js';
import { exampleCounts, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS } from '../assets/js/numerics/pass/cuts.js';
import { CELL_GRAIN, rowUnitOf } from '../assets/js/numerics/pass/grain.js';
import { PCA_KRYLOV, groupedKrylovSizes, krylovSizes } from '../assets/js/numerics/programs/pca-krylov.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { assertSameRun, cutsOf } from './helpers/compare-program.mjs';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { twin } from './helpers/numerics-twin.mjs';
import { shuffled } from './helpers/properties.mjs';

/** The example of `pca-krylov` named so. */
const exampleNamed = start => {
  const example = PCA_KRYLOV.examples.find(candidate => candidate.name.startsWith(start));
  assert.ok(example, `no example of pca-krylov starts '${start}'`);
  return example;
};

test('pca-krylov: one group of every cell, each gene its own place, is the run without groups, byte for byte, under every cut both ways', () => {
  for (const start of ['log1p of counts, a shuffled scope', 'stored values not centred', 'fewer cells than the basis']) {
    const example = exampleNamed(start);
    const given = example.inputs(makeStream(1));
    const { n, G } = { n: given.X.integers.rows, G: given.genes.length };
    const { k, l } = example.params;
    const one = {
      params: { ...example.params, groups: [{ cells: n, genes: G, k, l }] },
      extra: { groupOf: new Int32Array(n), member: Int32Array.from({ length: G }, (_, gene) => gene) },
    };
    for (const { what, inputs, slots } of cutsOf(PCA_KRYLOV, example.params, given)) {
      const plain = runInline(PCA_KRYLOV, { kernels: twin, params: example.params, inputs, slots });
      const grouped = runInline(PCA_KRYLOV, { kernels: twin, params: one.params, inputs: { ...inputs, ...one.extra }, slots, guard: true });
      assert.deepEqual([...grouped.outputs.ranks], [plain.summary.rank], `${start}${what}: the group's rank`);
      const { ranks, ...outputs } = grouped.outputs;
      assertSameRun(plain, { outputs, summary: grouped.summary }, `${start}${what}, as one group`);
    }
  }
});

/**
 * Group `g` of a run of groups as a run of its own: the pass's rows of the group's cells, in pass order, on its own
 * genes (renumbered in its order, `member`), with their totals. Answers the run's inputs, its params and the scope row
 * of each of its rows.
 */
function groupAlone(example, given, g) {
  const { genes, member, groupOf, totals, scopeRow } = given;
  const P = example.params.groups.length;
  const { k, l, genes: count } = example.params.groups[g];
  // Every pass row in one block, by cells: its entries on the stream's genes.
  const whole = given.X.cut({ orientation: BY_CELLS, slotEntries: given.X.integers.entries + 1 });
  const { head, ptr, minor, val } = whole.block(0);
  const indptr = [0];
  const indices = [];
  const data = [];
  const at = [];
  for (let row = head[0]; row < head[1]; row++) {
    const scoped = scopeRow.length === 0 ? row : scopeRow[row];
    if (groupOf[scoped] !== g) continue;
    at.push(scoped);
    for (let e = ptr[row - head[0]]; e < ptr[row - head[0] + 1]; e++) {
      const local = member[minor[e] * P + g];
      if (local < 0) continue;
      indices.push(local);
      data.push(val[e]);
    }
    indptr.push(indices.length);
  }
  const matrix = inMemoryMatrix({ format: 'csr', shape: [at.length, count], indptr, indices, data });
  const own = Int32Array.from([...genes].filter((_, position) => member[position * P + g] >= 0));
  const { groups, ...params } = example.params;
  return {
    at,
    params: { ...params, k, l },
    inputs: {
      X: streamOfMatrix(matrix, { slotEntries: 90, unitEntries: 16 }),
      totals: totals.length === 0 ? totals : Float64Array.from(at, scoped => totals[scoped]),
      geneTotal: new Float64Array(0),
      genes: own,
      scopeRow: new Uint32Array(0),
    },
  };
}

test('pca-krylov: G groups are G runs, each over its own cells and genes alone, to 1e-10, its means and divisors bit for bit; signs, ranks and the cells left out the same', () => {
  for (const start of ['norm values in three groups', 'stored values in two groups']) {
    const example = exampleNamed(start);
    const given = example.inputs(makeStream(1));
    const { k } = example.params;
    const P = example.params.groups.length;
    const Gp = Math.max(...example.params.groups.map(group => group.genes));
    for (const { what, inputs, slots } of cutsOf(PCA_KRYLOV, example.params, given)) {
      const run = runInline(PCA_KRYLOV, { kernels: twin, params: example.params, inputs, slots, guard: true });
      for (let g = 0; g < P; g++) {
        const alone = groupAlone(example, given, g);
        const own = runInline(PCA_KRYLOV, { kernels: twin, params: alone.params, inputs: alone.inputs });
        const label = `${start}${what}, group ${g}`;
        const { k: kg, genes } = example.params.groups[g];
        assert.equal(run.outputs.ranks[g], own.summary.rank, `${label}: its rank`);
        let largest = 0;
        let differs = 0;
        const near = (a, b, where) => {
          if (Number.isNaN(b)) {
            assert.ok(Number.isNaN(a), `${label}: ${where} is ${a}, alone no number`);
            return;
          }
          largest = Math.max(largest, Math.abs(b));
          differs = Math.max(differs, Math.abs(a - b));
        };
        alone.at.forEach((at, row) => {
          for (let j = 0; j < k; j++) {
            const value = run.outputs.scores[at * k + j];
            if (j >= kg) assert.ok(Number.isNaN(value), `${label}: cell ${at}'s component ${j + 1}, past the group's, is ${value}`);
            else near(value, own.outputs.scores[row * kg + j], `cell ${at}'s score ${j + 1}`);
          }
        });
        for (let i = 0; i < genes; i++) for (let j = 0; j < kg; j++) near(run.outputs.loadings[(g * Gp + i) * k + j], own.outputs.loadings[i * kg + j], `gene ${i}'s loading ${j + 1}`);
        // Each gene's moments are summed over the group's cells alone, in pass order: its mean and divisor are the run
        // alone's bits, laid as its loadings' rows, and none past its genes.
        const scaled = example.params.scale === true;
        for (let i = 0; i < Gp; i++) {
          const expected = i < genes ? [own.outputs.means[i], scaled ? own.outputs.stds[i] : undefined] : [NaN, scaled ? NaN : undefined];
          assert.ok(Object.is(run.outputs.means[g * Gp + i], expected[0]), `${label}: gene ${i}'s mean is ${run.outputs.means[g * Gp + i]}, alone ${expected[0]}`);
          if (scaled) assert.ok(Object.is(run.outputs.stds[g * Gp + i], expected[1]), `${label}: gene ${i}'s divisor is ${run.outputs.stds[g * Gp + i]}, alone ${expected[1]}`);
        }
        if (!scaled) assert.equal(run.outputs.stds.length, 0, `${label}: no divisor unless scaled`);
        for (let j = 0; j < k; j++) {
          if (j >= kg) {
            assert.ok(Number.isNaN(run.outputs.variance[g * k + j]) && Number.isNaN(run.outputs.ratio[g * k + j]), `${label}: component ${j + 1}, past the group's`);
            continue;
          }
          near(run.outputs.variance[g * k + j], own.outputs.variance[j], `variance ${j + 1}`);
          near(run.outputs.ratio[g * k + j], own.outputs.ratio[j], `ratio ${j + 1}`);
        }
        assert.ok(differs <= 1e-10 * Math.max(1, largest), `${label}: the largest difference ${differs} of values up to ${largest}`);
      }
    }
  }
});

test('pca-krylov: a cell of no group, or whose total is none, has no score; the summary counts them', () => {
  const example = exampleNamed('norm values in three groups');
  const given = example.inputs(makeStream(1));
  const { outputs, summary } = runInline(PCA_KRYLOV, { kernels: twin, params: example.params, inputs: given });
  const { k } = example.params;
  let none = 0;
  for (let at = 0; at < given.groupOf.length; at++) {
    const left = given.groupOf[at] < 0 || Number.isNaN(given.totals[at]);
    if (left) none++;
    const row = Array.from(outputs.scores.subarray(at * k, (at + 1) * k));
    if (left) assert.ok(row.every(Number.isNaN), `cell ${at}: ${row}`);
    else assert.ok(Number.isFinite(row[0]), `cell ${at}: ${row}`);
  }
  assert.equal(summary.noTotal, none);
});

test('pca-krylov: groups that do not fit the stream, or Pearson residuals in groups, are refused by the rule broken', () => {
  const example = exampleNamed('norm values in three groups');
  const given = example.inputs(makeStream(1));
  const refused = (params, inputs, code) => assert.throws(() => runInline(PCA_KRYLOV, { kernels: twin, params: { ...example.params, ...params }, inputs: { ...given, ...inputs } }), { code });
  const [first, ...rest] = example.params.groups;
  refused({ k: example.params.k + 1 }, {}, 'pca-krylov-groups-k-l');
  refused({ groups: [{ ...first, k: first.genes }, ...rest] }, {}, 'pca-krylov-group-shape');
  refused({ groups: [{ ...first, l: first.k - 1 }, ...rest] }, {}, 'pca-krylov-group-shape');
  refused({}, { member: given.member.subarray(1) }, 'pca-krylov-member-length');
  refused({}, { groupOf: given.groupOf.subarray(1) }, 'pca-krylov-group-of-length');
  refused({ values: 'pearson_residuals', theta: 100, clip: 2 }, { geneTotal: new Float64Array(given.genes.length) }, 'pca-krylov-groups-pearson');
  // A group whose member column selects other than its sizes say is a broken invariant, named by the group.
  refused({ groups: [first, { ...rest[0], genes: rest[0].genes - 1, l: Math.min(rest[0].l, rest[0].genes - 1) }, rest[1]], l: Math.max(first.l, Math.min(rest[0].l, rest[0].genes - 1), rest[1].l) }, {}, 'pca-krylov-group-genes');
});

test('groupedKrylovSizes: each group\'s own sizes, the largest k and l the run is laid at', () => {
  const sizes = groupedKrylovSizes({ components: 30, cellsOf: [321, 12, 62569], genesOf: [190, 473, 25] });
  assert.deepEqual(sizes.groups, [
    { cells: 321, genes: 190, ...pick(krylovSizes({ components: 30, cells: 321, genes: 190 })) },
    { cells: 12, genes: 473, ...pick(krylovSizes({ components: 30, cells: 12, genes: 473 })) },
    { cells: 62569, genes: 25, ...pick(krylovSizes({ components: 30, cells: 62569, genes: 25 })) },
  ]);
  assert.deepEqual([sizes.k, sizes.l], [30, 40]);
  assert.throws(() => groupedKrylovSizes({ components: 30, cellsOf: [1], genesOf: [10] }), TypeError);
});

/** `k` and `l` of a run's sizes. */
const pick = ({ k, l }) => ({ k, l });

test('pca-krylov: values norm made from counts and totals are those values given as stored, byte for byte, each cell scaled by cellFactor', () => {
  const rng = makeStream(7);
  const matrix = exampleCounts(rng, { rows: 60, genes: 11, density: 0.4, dropRows: [13] });
  const target = 1e6;
  const { indptr, indices, values } = matrix.byRows;
  const totals = Float64Array.from({ length: 60 }, (_, row) => {
    let total = 0;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) total += values[e];
    return total;
  });
  const made = Float32Array.from(values, (y, e) => {
    let row = 0;
    while (indptr[row + 1] <= e) row++;
    return transformValue(y, cellFactor(totals[row], target), false);
  });
  const stored = inMemoryMatrix({ format: 'csr', shape: [60, 11], indptr, indices, data: made });
  const genes = Int32Array.from({ length: 11 }, (_, gene) => gene);
  const params = { ...krylovSizes({ components: 4, cells: 60, genes: 11 }), q: 3, seed: 4, zeroCenter: true, scale: true };
  const fromCounts = runInline(PCA_KRYLOV, {
    kernels: twin,
    params: { ...params, values: 'norm', targetSum: target },
    inputs: { X: streamOfMatrix(matrix), totals, geneTotal: new Float64Array(0), genes, scopeRow: new Uint32Array(0) },
  });
  const asStored = runInline(PCA_KRYLOV, {
    kernels: twin,
    params: { ...params, values: 'stored' },
    inputs: { X: streamOfMatrix(stored), totals: new Float64Array(0), geneTotal: new Float64Array(0), genes, scopeRow: new Uint32Array(0) },
  });
  // The entries' kinds are of what was read (counts, against values that are no counts); every other number is the same.
  const { nonInteger, ...readAsStored } = asStored.summary;
  assert.equal(nonInteger, values.length - [...made].filter(Number.isInteger).length);
  assertSameRun({ outputs: asStored.outputs, summary: { ...readAsStored, nonInteger: 0 } }, fromCounts, 'PCA of norm values made from the counts, against the same values stored');
  // A cell whose total is none has no factor, and is left out.
  const without = Float64Array.from(totals, (total, row) => (row === 31 ? NaN : total));
  const { outputs, summary } = runInline(PCA_KRYLOV, {
    kernels: twin,
    params: { ...params, values: 'norm', targetSum: target },
    inputs: { X: streamOfMatrix(matrix), totals: without, geneTotal: new Float64Array(0), genes, scopeRow: new Uint32Array(0) },
  });
  assert.equal(summary.noTotal, 1);
  assert.ok(Array.from(outputs.scores.subarray(31 * params.k, 32 * params.k)).every(Number.isNaN));
});

/** `pca-krylov`, telling `seen` each step its plan takes. */
const watchedBy = seen => Object.freeze({
  ...PCA_KRYLOV,
  *plan(S, params, P) {
    const steps = PCA_KRYLOV.plan(S, params, P);
    let step = steps.next();
    while (!step.done) {
      seen(step.value);
      step = steps.next(yield step.value);
    }
    return step.value;
  },
});

test('pca-krylov: rows of one row unit that several blocks hold are kept by cells to the bytes of a run that keeps nothing, whatever room it has', () => {
  const rng = makeStream(5);
  const rows = 128 * CELL_GRAIN + 70;
  const matrix = exampleCounts(rng, { rows, genes: 9, density: 0.25, dropRows: [3, 500] });
  const scope = shuffled(rng, rows);
  const { scopeRow } = passOrderOf(scope);
  const totals = Float64Array.from(scope, row => {
    const { indptr, values } = matrix.byRows;
    return values.subarray(indptr[row], indptr[row + 1]).reduce((sum, value) => sum + value, 0);
  });
  totals[7] = NaN;
  const X = streamOfMatrix(matrix, { scope, slotEntries: 800 }).cut({ orientation: BY_CELLS });
  const unit = rowUnitOf(X.integers.entriesMost, rows);
  assert.ok(unit > CELL_GRAIN && X.plan.cuts.some(cut => (cut * CELL_GRAIN) % unit !== 0), `a unit of ${unit} rows lies in one block each: ${X.plan.cuts.join(', ')}`);
  let kept = null;
  const watched = watchedBy(([phase, , blocks]) => {
    if (phase === 'kept') kept = blocks;
  });
  const genes = Int32Array.from({ length: 9 }, (_, gene) => gene);
  const run = (params, inputs, keep) => {
    kept = null;
    return runInline(watched, { kernels: twin, params: { k: 2, l: 5, q: 1, seed: 0, zeroCenter: true, scale: false, ...params }, inputs: { X: { ...X, keep }, genes, scopeRow, ...inputs }, slots: 2 });
  };
  for (const [params, inputs] of [
    [{ values: 'log1p', targetSum: 1e4, scale: true }, { totals, geneTotal: new Float64Array(0) }],
    [{ values: 'pearson_residuals', theta: 100, clip: 9 }, { totals: totals.map(total => Math.ceil((total || 0) / 9)), geneTotal: Float64Array.from(genes, gene => 100 + gene) }],
  ]) {
    const nothing = run(params, inputs, 0);
    assert.equal(kept, null);
    for (const [keep, share] of [[2 ** 24, 'all'], [2e4, 'a part']]) {
      assertSameRun(nothing, run(params, inputs, keep), `${params.values}, room for ${share}`);
      assert.ok(share === 'all' ? kept === X.integers.blocks : kept > 0 && kept < X.integers.blocks, `room for ${share} keeps ${kept} blocks of ${X.integers.blocks}`);
    }
  }
});

test('pca-krylov: what is kept by cells of more row units than a turn has gives the bytes of a run that keeps nothing, in one thread and on gangs over both transports', async () => {
  const rng = makeStream(11);
  // Row units are at most 512 rows, and more of them than a turn has.
  const rows = 140_000;
  const matrix = exampleCounts(rng, { rows, genes: 4, density: 0.3 });
  const { indptr, values } = matrix.byRows;
  const totals = Float64Array.from({ length: rows }, (_, row) => values.subarray(indptr[row], indptr[row + 1]).reduce((sum, value) => sum + value, 0) || NaN);
  const X = streamOfMatrix(matrix, { slotEntries: 60_000 }).cut({ orientation: BY_CELLS });
  let turns = 0;
  const watched = watchedBy(([phase, , scores, turn]) => {
    if (phase === 'keptCells' && scores === 1) turns = turn + 1;
  });
  const genes = Int32Array.of(0, 1, 2, 3);
  const run = (keep, options = {}) => {
    turns = 0;
    const given = {
      params: { values: 'pearson_residuals', theta: 100, clip: 9, k: 2, l: 3, q: 1, seed: 0, zeroCenter: true, scale: false },
      inputs: { X: { ...X, keep }, totals, geneTotal: Float64Array.from(genes, gene => 1000 + gene), genes, scopeRow: new Uint32Array(0) },
      slots: 2,
    };
    return options.members === undefined ? runInline(watched, { ...given, kernels: twin, ...options }) : runOnGang(gang, PCA_KRYLOV, { ...given, module: kernels, ...options });
  };
  const kernels = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));
  const gang = startNodeGang(3);
  try {
    const nothing = run(0);
    assert.equal(turns, 0);
    for (const [keep, share] of [[2 ** 24, 'all'], [1e5, 'a part']]) {
      assertSameRun(nothing, run(keep), `room for ${share}`);
      assert.ok(share === 'all' ? turns === 3 : turns > 0 && turns < 3, `room for ${share}: its cells lie in ${turns} turns`);
      assertSameRun(nothing, run(keep, { order: 'reverse' }), `room for ${share}, units reversed`);
      for (const transport of ['shared', 'handed']) assertSameRun(nothing, await run(keep, { members: 3, transport }), `room for ${share}, 3 workers ${transport}`);
    }
  } finally {
    await gang.close();
  }
});
