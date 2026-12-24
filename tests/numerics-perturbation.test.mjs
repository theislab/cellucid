/**
 * Perturbation screens as numbers: `programs/pair-distances.js` against the
 * definition of the energy distance in float64, its test against what a test
 * promises (as many false finds as its p says, a planted change found), and
 * what it takes no part in: other groups beside a group, the order of the
 * groups, rows that are not finite; `programs/changed-genes.js` against the
 * rank-sum test from its definition; and the programs that say which cells are
 * perturbed (`screen-cells.js`, `nearest-references.js`,
 * `mixture-classes.js`), run as a run links them, against Mixscape written out
 * plainly over a dense matrix. pertpy's own numbers on a real screen are held
 * in `compute-validation-edistance.test.mjs` and
 * `compute-validation-mixscape.test.mjs`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { blocksOf, inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { CHANGED_GENES } from '../assets/js/numerics/programs/changed-genes.js';
import { CLASS_FACTS, MIXTURE_CLASSES, classParts } from '../assets/js/numerics/programs/mixture-classes.js';
import { NEAREST_REFERENCES } from '../assets/js/numerics/programs/nearest-references.js';
import { PAIR_DISTANCES, PREFIX_CELLS, drawnPairsOf, pairsOf, prefixOf } from '../assets/js/numerics/programs/pair-distances.js';
import { SCREEN_CELLS, SCREEN_FACTS } from '../assets/js/numerics/programs/screen-cells.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';

/** The kernels as built; what the JavaScript twin of each gives is the same (`numerics-programs.test.mjs`). */
const kernels = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));

/** Rows as float32 read off a squared distance: its share of a distance's size, and of a difference of their means. */
const FLOAT32_SUMS = 1e-6;

/** The groups of rows held one after another, each of its size, the reference first: 0, 0, …, 1, 1, … */
const inTurn = sizes => Int32Array.from(sizes.flatMap((size, group) => new Array(size).fill(group)));

/**
 * The distances of the groups of `latent`, whose rows are group after group
 * unless `codes` says, by the groups' places after the reference; `order`:
 * those places, the farthest first.
 */
function distancesOf(latent, d, sizes, { permutations = 1, seed = 0, codes = inTurn(sizes), ...params } = {}) {
  const groupOf = sizes.map((_, group) => group);
  const { outputs, summary } = runInline(PAIR_DISTANCES, { params: { d, groupOf, sizes, permutations, seed, ...params }, inputs: { latent, codes }, kernels });
  const rows = [];
  outputs.group.forEach((group, row) => {
    rows[group - 1] = { cells: outputs.cells[row], distance: outputs.distance[row], p: outputs.pValue[row], adjusted: outputs.adjusted[row] };
  });
  return { rows, summary, order: Array.from(outputs.group, group => group - 1) };
}

/** The energy distance as it is defined: means over every ordered pair, in float64. */
function energyDistance(latent, d, a, b) {
  const mean = (left, right) => {
    let sum = 0;
    for (const i of left) for (const j of right) sum += Math.hypot(...Array.from({ length: d }, (_, t) => latent[i * d + t] - latent[j * d + t]));
    return sum / (left.length * right.length);
  };
  return 2 * mean(a, b) - mean(a, a) - mean(b, b);
}

/** A draw of the standard normal (Box and Muller). */
const normal = rng => Math.sqrt(-2 * Math.log(1 - rng.unit())) * Math.cos(2 * Math.PI * rng.unit());

const range = (from, to) => Array.from({ length: to - from }, (_, at) => from + at);

test('each distance is the energy distance of its definition, for groups of any size, of one cell and of more cells than the reference', () => {
  const rng = makeStream(3);
  const [d, sizes] = [7, [60, 1, 2, 37, 90]];
  const cells = sizes.reduce((sum, size) => sum + size, 0);
  const latent = Float32Array.from({ length: cells * d }, () => normal(rng) * 2);
  for (let at = 63 * d; at < 100 * d; at += d) latent[at] += 1.5;
  const { rows } = distancesOf(latent, d, sizes);
  let from = sizes[0];
  sizes.slice(1).forEach((size, group) => {
    const own = energyDistance(latent, d, range(from, from + size), range(0, sizes[0]));
    assert.ok(Math.abs(rows[group].distance - own) <= FLOAT32_SUMS * own, `${size} cells: ${rows[group].distance}, ${own}`);
    from += size;
  });
});

test('groups of the reference\'s own law are found as often as p says, whatever their size, and one that lies apart is found', () => {
  const rng = makeStream(11);
  const d = 5;
  const sizes = [600, ...Array.from({ length: 400 }, (_, group) => [2, 6, 20, 60][group % 4]), 25];
  const cells = sizes.reduce((sum, size) => sum + size, 0);
  // Columns of falling spread and heavy ends, as principal components have them.
  const latent = Float32Array.from({ length: cells * d }, (_, at) => (normal(rng) + (rng.below(20) === 0 ? 3 * normal(rng) : 0)) * 2 ** -(at % d));
  for (let row = cells - 25; row < cells; row++) latent[row * d] += 1.2;
  const { rows } = distancesOf(latent, d, sizes, { permutations: 999, seed: 5 });
  assert.equal(rows.pop().p, 0.001);
  // Every group is compared with one reference, so their p lean together: the share is held to a wider interval than independent groups' (0.022 and 0.034).
  for (const [level, off] of [[0.05, 0.035], [0.5, 0.12]]) {
    const share = rows.filter(row => row.p <= level).length / rows.length;
    assert.ok(Math.abs(share - level) <= off, `p ${level}: ${share} of the groups`);
  }
  for (const at of [0, 1, 2, 3]) {
    const share = rows.filter((row, group) => group % 4 === at && row.p <= 0.05).length / 100;
    assert.ok(share <= 0.13, `groups of ${[2, 6, 20, 60][at]} cells: ${share} under 0.05`);
  }
});

test('p counts the observed distance among the draws, and is adjusted by Benjamini and Hochberg over the groups that hold a cell', () => {
  const rng = makeStream(8);
  const d = 3;
  const sizes = [40, 8, 0, 8, 8, 8, 8];
  const latent = Float32Array.from({ length: 80 * d }, () => normal(rng));
  for (let row = 48; row < 56; row++) latent[row * d] += 0.9;
  for (let row = 56; row < 64; row++) latent[row * d] += 20;
  const { rows, order } = distancesOf(latent, d, sizes, { permutations: 199, level: 0.5 });
  assert.deepEqual([rows[1].cells, rows[1].distance, rows[1].p, rows[1].adjusted], [0, NaN, NaN, NaN]);
  assert.equal(order.at(-1), 1, 'a group of no cell is last');
  const held = rows.filter(row => row.cells > 0);
  for (const { p } of held) assert.ok(Number.isInteger(Math.round(p * 200 * 1e6) / 1e6) && p >= 1 / 200 && p <= 1, String(p));
  assert.equal(rows[3].p, 1 / 200);
  const ascending = held.map(row => row.p).sort((a, b) => a - b);
  for (const { p, adjusted } of held) {
    const own = Math.min(1, ...ascending.map((value, at) => (value >= p ? (value * held.length) / (at + 1) : Infinity)));
    assert.ok(Math.abs(adjusted - own) < 1e-12, `${p}: ${adjusted}, ${own}`);
  }
});

test('a group\'s distance and p are its own: they stay with other groups beside it, in another order of the groups, and with its category told of the reference', () => {
  const rng = makeStream(21);
  const d = 4;
  const latent = Float32Array.from({ length: 200 * d }, () => normal(rng));
  for (let at = 100 * d; at < 130 * d; at += d) latent[at] += 0.7;
  const options = { permutations: 99, seed: 2 };
  const codes = inTurn([100, 30, 45, 25]);
  const all = distancesOf(latent, d, [100, 30, 45, 25], options);
  const alone = distancesOf(latent, d, [100, 30], { ...options, codes: codes.map(group => (group < 2 ? group : -1)) });
  const said = ({ cells, distance, p }) => [cells, distance, p];
  assert.deepEqual(said(alone.rows[0]), said(all.rows[0]));
  const turned = distancesOf(latent, d, [100, 25, 30, 45], { ...options, codes: codes.map(group => [0, 2, 3, 1][group]) });
  assert.deepEqual([turned.rows[1], turned.rows[2], turned.rows[0]], all.rows);
  // Two categories are the reference as one is, and a group is told by its category wherever it stands.
  const split = codes.map((group, row) => (group === 0 ? [4, 0][row % 2] : group));
  const { outputs } = runInline(PAIR_DISTANCES, { params: { d, groupOf: [0, 3, 1, 2, 0], sizes: [100, 45, 25, 30], ...options }, inputs: { latent, codes: split }, kernels });
  assert.deepEqual([Array.from(outputs.group, group => group - 1), Array.from(outputs.distance)], [all.order, all.order.map(group => all.rows[group].distance)]);
});

test('a row that is not finite is of no group: the others give what they give without it', () => {
  const rng = makeStream(4);
  const d = 3;
  const latent = Float32Array.from({ length: 60 * d }, () => normal(rng));
  const codes = Int32Array.from({ length: 60 }, (_, row) => (row < 32 ? 0 : row < 53 ? 1 : -1));
  const without = distancesOf(latent, d, [31, 20], { permutations: 49, codes: codes.map((code, row) => (row === 7 || row === 40 ? -1 : code)) });
  latent[7 * d + 1] = NaN;
  latent[40 * d] = -Infinity;
  const { rows, summary } = distancesOf(latent, d, [32, 21], { permutations: 49, codes });
  assert.deepEqual(rows, without.rows);
  assert.deepEqual([summary.nonFinite, summary.reference, summary.compared], [2, 31, 20]);
});

test('a reference of one cell is refused, whatever else it held', () => {
  const latent = Float32Array.from({ length: 12 }, (_, at) => at);
  latent[2] = NaN;
  assert.throws(() => distancesOf(latent, 2, [2, 4]), error => error instanceof KernelRefusal && error.code === 'reference-too-few' && error.facts.cells === 1);
});

test('what a run compares: every pair with the reference and within a group, and of a permutation no more pairs than half the reference has, or the longest prefix', () => {
  assert.equal(pairsOf([10, 3, 4]), 100 + 30 + 3 + 40 + 6);
  assert.deepEqual([prefixOf(9), prefixOf(10 * PREFIX_CELLS)], [4, PREFIX_CELLS]);
  assert.equal(drawnPairsOf([100, 7, 12]), 66);
  assert.equal(drawnPairsOf([20, 7, 12]), 45);
});

/** The genes a group changes against the reference by their definition: every pair of cells compared, p over the genes, means before the logarithm. */
function changedByDefinition(dense, own, reference, { level, leastFold }) {
  const genes = dense[0].length;
  const tested = range(0, genes).map(gene => {
    let above = 0;
    for (const a of own) for (const b of reference) above += dense[a][gene] > dense[b][gene] ? 1 : dense[a][gene] === dense[b][gene] ? 0.5 : 0;
    const [n, m] = [own.length, reference.length];
    const z = Math.abs(above - n * m / 2) / Math.sqrt(n * m * (n + m + 1) / 12);
    // The normal's tail by its integral, to far under the level's own distance from any p.
    let tail = 0;
    for (let x = z + 5e-4; x < z + 12; x += 1e-3) tail += Math.exp(-x * x / 2) * 1e-3;
    const mean = cells => cells.reduce((sum, cell) => sum + dense[cell][gene], 0) / cells.length;
    return { gene, p: Math.min(1, 2 * tail / Math.sqrt(2 * Math.PI)), fold: Math.log2((Math.expm1(mean(own)) + 1e-9) / (Math.expm1(mean(reference)) + 1e-9)) };
  });
  const order = [...tested].sort((a, b) => a.p - b.p);
  let least = 1;
  for (let at = genes - 1; at >= 0; at--) {
    least = Math.min(least, order[at].p * genes / (at + 1));
    order[at].adjusted = least;
  }
  return tested.filter(({ adjusted, fold }) => adjusted < level && Math.abs(fold) >= leastFold).map(({ gene }) => gene);
}

/** What `changed-genes` marks, the genes of each group, the matrix read by cells or by genes (`orientation`). */
function changedOf(matrix, codes, params, { orientation, setOf = new Int32Array(0) }) {
  const X = blocksOf(matrix, { orientation });
  const { outputs, summary } = runInline(CHANGED_GENES, {
    params: { sets: 1, room: 1e7, values: 'log1p', ...params },
    inputs: { X, codes, setOf, scopeRow: new Uint32Array(0), totals: new Float64Array(0) },
    guard: true,
  });
  const words = Math.ceil(matrix.genes / 32);
  const rows = range(0, params.targets * (params.sets ?? 1)).map(group => ({
    cells: outputs.counts[3 * group], reference: outputs.counts[3 * group + 1], count: outputs.counts[3 * group + 2],
    genes: range(0, matrix.genes).filter(gene => (outputs.changed[group * words + (gene >> 5)] >>> (gene & 31)) & 1),
  }));
  return { rows, summary };
}

test('a target changes the genes the rank-sum test and the fold change say, in each replicate apart, by cells and by genes, all at once or in parts', () => {
  const rng = makeStream(17);
  const [cells, genes] = [420, 70];
  const codes = Int32Array.from({ length: cells }, (_, cell) => (cell % 23 === 4 ? -1 : [0, 1, 2, 0, 3, 0][cell % 6]));
  const setOf = Int32Array.from({ length: cells }, (_, cell) => (cell % 31 === 9 ? -1 : Math.floor(cell / 6) % 2));
  // Genes from rare to held by every cell; a target raises some and lowers others, one of them in the second set only.
  const dense = range(0, cells).map(cell => range(0, genes).map(gene => {
    const code = codes[cell];
    const shift = code === 1 && gene % 7 === 0 ? 3 : code === 2 && gene % 9 === 0 ? 0.2 : code === 3 && gene % 5 === 0 && setOf[cell] === 1 ? 4 : 1;
    return rng.unit() < Math.min(1, (0.05 + gene / genes) * shift) ? Math.floor(1 + rng.unit() * 3 * shift) : 0;
  }));
  const matrix = inMemoryMatrix({
    format: 'csr', shape: [cells, genes], indptr: dense.reduce((starts, row) => [...starts, starts.at(-1) + row.filter(value => value > 0).length], [0]),
    indices: dense.flatMap(row => row.flatMap((value, gene) => (value > 0 ? [gene] : []))), data: dense.flatMap(row => row.filter(value => value > 0)),
  });
  const logged = dense.map(row => row.map(value => Math.fround(Math.log1p(value))));
  const params = { groupOf: [0, 1, 2, 3], targets: 3, reference: codes.filter(code => code === 0).length, level: 0.05, leastFold: 0.25 };
  const held = (code, set) => range(0, cells).filter(cell => codes[cell] === code && (set === null || setOf[cell] === set));
  const whole = [1, 2, 3].map(code => changedByDefinition(logged, held(code, null), held(0, null), params));
  const apart = [1, 2, 3].flatMap(code => [0, 1].map(set => changedByDefinition(logged, held(code, set), held(0, set), params)));
  assert.ok(whole.every(found => found.length > 4) && apart[4].length < 3 && apart[5].length > 5, 'the screen holds changes to find');
  for (const [by, orientation] of [['by cells', BY_CELLS], ['by genes', BY_GENES]]) {
    for (const room of [1e7, 10]) {
      const all = changedOf(matrix, codes, { ...params, room }, { orientation });
      assert.deepEqual(all.rows.map(row => row.genes), whole, `${by}, ${room}`);
      assert.deepEqual(all.rows.map(row => [row.cells, row.reference, row.count]), [1, 2, 3].map((code, at) => [held(code, null).length, held(0, null).length, whole[at].length]));
      assert.deepEqual([all.summary.nonFinite, all.summary.negative], [0, 0]);
      const split = changedOf(matrix, codes, { ...params, sets: 2, room }, { orientation, setOf });
      assert.deepEqual(split.rows.map(row => row.genes), apart, `${by}, ${room}, in each set`);
    }
  }
});

const meanOf = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const varianceOf = values => values.reduce((sum, value) => sum + (value - meanOf(values)) ** 2, 0) / (values.length - 1);

/** The chance of each of `scores` to be of the second of two normal distributions fitted to all of them, the first's mean and variance those of the control's scores. */
function mixtureByDefinition(control, own, perturbed) {
  const all = [...control, ...own];
  const density = (x, mean, variance) => Math.exp(-((x - mean) ** 2) / (2 * variance)) / Math.sqrt(2 * Math.PI * variance);
  const [mean0, variance0] = [meanOf(control), varianceOf(control)];
  const taken = own.filter((_, at) => perturbed[at]);
  let [mean1, variance1] = [meanOf(taken), varianceOf(taken)];
  let centers = [mean0, mean1];
  for (let moved = Infinity; moved > 1e-4 * varianceOf(all);) {
    const near = [0, 1].map(which => all.filter(x => (Math.abs(x - centers[1]) < Math.abs(x - centers[0]) ? 1 : 0) === which));
    const next = near.map(meanOf);
    moved = (next[0] - centers[0]) ** 2 + (next[1] - centers[1]) ** 2;
    centers = next;
  }
  let share1 = all.filter(x => Math.abs(x - centers[1]) < Math.abs(x - centers[0])).length / all.length;
  const chanceOf = x => (share1 * density(x, mean1, variance1)) / (share1 * density(x, mean1, variance1) + (1 - share1) * density(x, mean0, variance0));
  for (let step = 0, likely = -Infinity; step < 100; step++) {
    const now = meanOf(all.map(x => Math.log(share1 * density(x, mean1, variance1) + (1 - share1) * density(x, mean0, variance0))));
    const chances = all.map(chanceOf);
    const count = chances.reduce((sum, chance) => sum + chance, 0);
    mean1 = all.reduce((sum, x, at) => sum + chances[at] * x, 0) / count;
    variance1 = all.reduce((sum, x, at) => sum + chances[at] * x * x, 0) / count - mean1 ** 2 + 1e-6;
    share1 = count / all.length;
    if (Math.abs(now - likely) < 1e-3) break;
    likely = now;
  }
  return own.map(chanceOf);
}

/** Mixscape over a dense matrix: the chance of each of the cells `own` to be perturbed, and whether it is, with the control's cells `near` a cell and those it is compared with. */
function classesByDefinition(dense, own, control, genes, near, least) {
  const signature = cell => genes.map(gene => Math.log1p(meanOf(near(cell).map(other => Math.expm1(dense[other][gene])))) - dense[cell][gene]);
  const rows = [...control, ...own].map(signature);
  const spread = genes.map((_, at) => Math.sqrt(varianceOf(rows.map(row => row[at]))) || 1);
  const scaled = rows.map(row => row.map((value, at) => value / spread[at]));
  const mean = of => genes.map((_, at) => meanOf(of.map(row => row[at])));
  const middle = mean(scaled);
  let perturbed = own.map(() => true);
  let chances = [];
  for (let round = 0; round < 10; round++) {
    const toward = mean(scaled.slice(control.length).filter((_, at) => perturbed[at]));
    const from = mean(scaled.slice(0, control.length));
    const direction = toward.map((value, at) => value - from[at]);
    const length = direction.reduce((sum, value) => sum + value * value, 0);
    const scores = scaled.map(row => row.reduce((sum, value, at) => sum + (value - middle[at]) * direction[at], 0) / length);
    chances = mixtureByDefinition(scores.slice(0, control.length), scores.slice(control.length), perturbed);
    const now = chances.map(chance => chance > 0.5);
    if (now.filter(Boolean).length < least) return { chances, perturbed: own.map(() => false) };
    const same = now.every((is, at) => is === perturbed[at]);
    perturbed = now;
    if (same) break;
  }
  return { chances, perturbed };
}

/** The classes of a screen's cells as a run links the programs that make them: `changes` the genes each group changes, by group. */
function classesOf({ matrix, latent, d, codes, setIn, targets, sets = 1, apart = false, changes, k, least }, { orientation, room }) {
  const cells = runInline(SCREEN_CELLS, { params: { d, width: d, groupOf: range(0, targets + 1), sets, setOf: sets > 1 ? range(0, sets) : null, least: 2 }, inputs: { latent, codes, splits: sets > 1 ? setIn : new Int32Array(0) }, guard: true });
  const { role, set: setOf, facts } = cells.outputs;
  const groups = apart ? targets * sets : targets;
  const groupAt = cell => (apart ? (role[cell] - 1) * sets + (sets > 1 ? setOf[cell] : 0) : role[cell] - 1);
  const taken = range(0, groups).map(group => (changes[group].length === 0 ? 0 : range(0, codes.length).filter(cell => role[cell] > 0 && groupAt(cell) === group).length));
  const words = Math.ceil(matrix.genes / 32);
  const changed = new Uint32Array(groups * words);
  changes.forEach((genes, group) => genes.forEach(gene => { changed[group * words + (gene >> 5)] |= 1 << (gene & 31); }));
  const references = range(0, sets).map(set => (facts[set * SCREEN_FACTS.length] < 2 ? 0 : facts[set * SCREEN_FACTS.length]));
  const near = runInline(NEAREST_REFERENCES, { params: { d, width: d, k, sets, apart, references, taken }, inputs: { latent, role, setOf }, kernels, guard: true });
  const compared = apart ? references : [references.reduce((sum, count) => sum + count, 0)];
  const parts = classParts({ genes: matrix.genes, changed, taken, references: compared, byCells: orientation === BY_CELLS, room });
  const { outputs, summary } = runInline(MIXTURE_CLASSES, {
    params: { k, sets: compared.length, references: compared, taken, changes: changes.map(genes => genes.length), parts, least, values: 'log1p' },
    inputs: { X: blocksOf(matrix, { orientation }), scopeRow: new Uint32Array(0), totals: new Float64Array(0), role, ...near.outputs, changed },
    guard: true,
  });
  return { ...outputs, order: near.outputs.order, summary, screened: cells.summary, parts: parts.length };
}

/** A screen of a control and three targets: the first changes a third of the genes, in all its cells; the second in half of them; the third none. Two replicates. */
function plantedScreen(seed) {
  const rng = makeStream(seed);
  const [cells, genes, d] = [480, 60, 4];
  const codes = Int32Array.from({ length: cells }, (_, cell) => (cell % 29 === 4 ? -1 : [0, 1, 2, 0, 3, 0][cell % 6]));
  const setIn = Int32Array.from({ length: cells }, (_, cell) => Math.floor(cell / 6) % 2);
  const latent = Float32Array.from({ length: cells * d }, (_, at) => normal(rng) * 2 + 9 * setIn[Math.floor(at / d)]);
  const changes = [range(0, 20), range(20, 45), []];
  const isMoved = cell => codes[cell] === 1 || (codes[cell] === 2 && Math.floor(cell / 12) % 2 === 0);
  const dense = range(0, cells).map(cell => range(0, genes).map(gene => {
    const more = isMoved(cell) && changes[codes[cell] - 1].includes(gene) ? 4 : 1;
    return rng.unit() < 0.3 + 0.1 * more ? Math.floor(1 + rng.unit() * 4 * more) : 0;
  }));
  const matrix = inMemoryMatrix({
    format: 'csr', shape: [cells, genes], indptr: dense.reduce((starts, row) => [...starts, starts.at(-1) + row.filter(value => value > 0).length], [0]),
    indices: dense.flatMap(row => row.flatMap((value, gene) => (value > 0 ? [gene] : []))), data: dense.flatMap(row => row.filter(value => value > 0)),
  });
  return { matrix, logged: dense.map(row => row.map(value => Math.fround(Math.log1p(value)))), latent, d, codes, setIn, targets: 3, changes, isMoved, k: 5, least: 3 };
}

/** The `k` cells of `from` nearest to `cell`, the first of those as near. */
const nearestTo = ({ latent, d, k }, cell, from) => from
  .map(other => ({ other, far: range(0, d).reduce((sum, t) => sum + (latent[cell * d + t] - latent[other * d + t]) ** 2, 0) }))
  .sort((a, b) => a.far - b.far || a.other - b.other).slice(0, k).map(({ other }) => other);

test('the classes are Mixscape\'s of its definition: whole, by replicate, and with neighbors of the replicate alone; by cells and by genes, all at once or in parts', () => {
  const screen = plantedScreen(29);
  const { codes, setIn, targets, changes, least, logged } = screen;
  const held = (code, set) => range(0, codes.length).filter(cell => codes[cell] === code && (set === null || setIn[cell] === set));
  for (const { sets, apart } of [{ sets: 1, apart: false }, { sets: 2, apart: false }, { sets: 2, apart: true }]) {
    const within = apart ? [0, 1] : [null];
    const asked = { ...screen, sets, apart, changes: apart ? changes.flatMap(genes => [genes, genes]) : changes };
    const near = cell => nearestTo(screen, cell, held(0, sets > 1 ? setIn[cell] : null));
    const own = range(0, targets).flatMap(target => within.map(set => {
      const cells = held(target + 1, set);
      return { cells, target, ...(changes[target].length === 0 ? { chances: cells.map(() => 0), perturbed: cells.map(() => false) } : classesByDefinition(logged, cells, held(0, set), changes[target], near, least)) };
    }));
    for (const orientation of [BY_CELLS, BY_GENES]) {
      for (const room of [1e9, 10]) {
        const made = classesOf(asked, { orientation, room });
        const where = `${sets} sets, ${apart ? 'apart' : 'together'}, ${orientation}, ${made.parts} parts`;
        assert.equal(made.parts, room === 10 ? 2 * within.length : 1);
        held(0, null).forEach(cell => assert.deepEqual([made.classOf[cell], made.chance[cell]], [0, 0]));
        made.classOf.forEach((label, cell) => assert.equal(Number.isNaN(made.chance[cell]), label < 0));
        own.forEach(({ cells, target, chances, perturbed }, group) => {
          assert.deepEqual(cells.map(cell => made.classOf[cell]), perturbed.map(is => 1 + 2 * target + (is ? 1 : 0)), `${where}: target ${target}`);
          cells.forEach((cell, at) => assert.ok(Math.abs(made.chance[cell] - chances[at]) < 1e-5, `${where}: ${made.chance[cell]}, ${chances[at]}`));
          assert.equal(made.facts[group * CLASS_FACTS.length], perturbed.filter(Boolean).length);
        });
        assert.equal(made.summary.perturbed, own.flatMap(({ perturbed }) => perturbed.filter(Boolean)).length);
      }
    }
  }
});

test('the cells a perturbation moved are the ones found perturbed, and none is of a target with fewer of them than asked for', () => {
  const screen = plantedScreen(31);
  const { codes, isMoved } = screen;
  const made = classesOf(screen, { orientation: BY_CELLS, room: 1e9 });
  const cells = range(0, codes.length).filter(cell => codes[cell] === 2);
  const right = cells.filter(cell => (made.classOf[cell] === 4) === isMoved(cell)).length;
  assert.ok(right / cells.length > 0.95, `${right} of ${cells.length}`);
  const few = classesOf({ ...screen, least: cells.length }, { orientation: BY_CELLS, room: 1e9 });
  assert.deepEqual([...new Set(cells.map(cell => few.classOf[cell]))], [3]);
});

test('a cell with no place, of no replicate, or of a replicate with too few of the control\'s cells, has no class and is nobody\'s neighbor', () => {
  const screen = plantedScreen(37);
  const latent = Float32Array.from(screen.latent);
  const setIn = Int32Array.from(screen.setIn);
  const codes = Int32Array.from(screen.codes);
  latent[0] = NaN;
  latent[1 * screen.d] = Infinity;
  setIn[2] = -1;
  // A third replicate: one cell of the control and nine of targets.
  range(100, 110).forEach(cell => {
    setIn[cell] = 2;
    codes[cell] = cell === 100 ? 0 : 1 + cell % 3;
  });
  const made = classesOf({ ...screen, latent, setIn, codes, sets: 3 }, { orientation: BY_GENES, room: 1e9 });
  assert.deepEqual([made.screened.nonFinite, made.screened.withoutSet, made.screened.alone], [2, 1, 10]);
  for (const cell of [0, 1, 2, ...range(100, 110)]) {
    assert.equal(made.classOf[cell], -1);
    assert.ok(!made.order.includes(cell));
  }
});
