/**
 * Ligand and receptor inference as numbers: `programs/type-sums.js`,
 * `programs/interaction-rows.js`, `programs/interaction-scores.js`,
 * `programs/shuffle-starts.js`, `programs/label-shuffles.js` and
 * `programs/rank-aggregate.js` in a row, against LIANA's table and against
 * its definitions in float64 numpy (`tests/fixtures/annotation/liana-*.json`,
 * written by `scripts/generate-liana-reference.py`, which says what each
 * holds). The table a run writes, in LIANA's order and precision, is held to
 * LIANA in `compute-validation-liana.test.mjs`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { ROW_SCORES } from '../assets/js/numerics/interaction-scores.js';
import { INTERACTION_ROWS } from '../assets/js/numerics/programs/interaction-rows.js';
import { INTERACTION_SCORES } from '../assets/js/numerics/programs/interaction-scores.js';
import { LABEL_SHUFFLES } from '../assets/js/numerics/programs/label-shuffles.js';
import { RANK_AGGREGATE } from '../assets/js/numerics/programs/rank-aggregate.js';
import { SHUFFLE_STARTS } from '../assets/js/numerics/programs/shuffle-starts.js';
import { TYPE_SUMS } from '../assets/js/numerics/programs/type-sums.js';
import { BOTH_WAYS, LOGGED, annotationFixture, madeData, realData } from './helpers/annotation-data.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

/** The kernels as built; what the JavaScript twin of each gives is the same (`numerics-programs.test.mjs`). */
const kernels = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));

const COLUMNS = [...ROW_SCORES, 'magnitude_rank', 'specificity_rank'];

/**
 * How near LIANA's numbers are to its definitions: it adds in float32, and a
 * p a sum's rounding moves by a shuffle moves the ranks beside it.
 */
const LIANA_NUMBER = 1e-5;
const LIANA_RANK = 5e-3;
const LIANA_SAME_P = 0.999;

/** Every type of `types` with `least` cells or more in the order of the names; the codes are of every name, in the order met. */
function typesOf(types, least) {
  const count = new Map();
  for (const type of types) if (type !== null) count.set(type, (count.get(type) ?? 0) + 1);
  const all = [...count.keys()];
  const names = all.filter(name => count.get(name) >= least).sort();
  return {
    names, typed: names.reduce((sum, name) => sum + count.get(name), 0),
    codes: Int32Array.from(types, type => (type === null ? -1 : all.indexOf(type))), typeOfCode: Int32Array.from(all, name => names.indexOf(name)),
  };
}

/** The pairs as gene slots: the genes named, ascending, and each pair's parts among them (a repeated name is its first gene). */
function placePairs(names, pairs) {
  const position = new Map();
  names.forEach((name, at) => {
    if (!position.has(name)) position.set(name, at);
  });
  const sides = pairs.flatMap(pair => pair.map(side => side.split('_').map(part => position.get(part) ?? -1)));
  const genes = Int32Array.from(new Set(sides.flat().filter(gene => gene >= 0))).sort();
  const slot = new Map(Array.from(genes, (gene, at) => [gene, at]));
  const partStart = new Int32Array(sides.length + 1);
  sides.forEach((parts, at) => {
    partStart[at + 1] = partStart[at] + parts.length;
  });
  return { genes, partStart, parts: Int32Array.from(sides.flat(), gene => slot.get(gene) ?? -1) };
}

/** LIANA's table of a dataset, by the programs: its rows, its scores, its hits and both ranks. */
async function tableOf(data, types, pairs, { expr_prop, min_cells, n_perms, seed }, orientation) {
  const kinds = typesOf(types, min_cells);
  const placed = placePairs(data.names, pairs);
  const { codes, typeOfCode } = kinds;
  const T = kinds.names.length;
  const every = await data.read(null, orientation);
  const { outputs: sums, summary } = runInline(TYPE_SUMS, {
    params: { types: T, ...LOGGED },
    inputs: { ...every, totals: data.totals, codes, typeOfCode, genes: placed.genes },
  });
  assert.deepEqual([summary.typed, summary.nonFinite, summary.negative], [kinds.typed, 0, 0]);
  const { sum, cells, raised, squares, given, size, facts } = sums;
  const found = runInline(INTERACTION_ROWS, { params: { types: T, least: expr_prop }, inputs: { partStart: placed.partStart, parts: placed.parts, sum, cells, given, size } });
  const count = found.summary.rows;
  const { scores, ...rows } = runInline(INTERACTION_SCORES, { params: { types: T, rows: count }, inputs: { ...found.outputs, sum, raised, squares, size, facts } }).outputs;
  const { source, target, ligandAt, receptorAt } = rows;
  let hits = new Int32Array(0);
  if (n_perms !== null) {
    // The shuffles read the pairs' genes, and no other.
    const own = await data.read(placed.genes, orientation);
    const { starts } = runInline(SHUFFLE_STARTS, { params: { n: kinds.typed, shuffles: n_perms, seed }, inputs: {}, kernels }).outputs;
    ({ hits } = runInline(LABEL_SHUFFLES, {
      params: { types: T, typed: kinds.typed, ...LOGGED },
      inputs: { ...own, totals: data.totals, codes, typeOfCode, starts, sum, source, target, ligand: ligandAt, receptor: receptorAt },
    }).outputs);
  }
  // The magnitudes count in the first rank, the others and the shuffles in the second; the fewest hits rank first.
  const rankOf = [0, 0, 0, 1, 1, 1, ...(n_perms === null ? [] : [1])];
  const { combined } = runInline(RANK_AGGREGATE, { params: { ranks: 2 }, inputs: { scores, counts: hits, largest: Int32Array.from(rankOf, (_, at) => (at < 6 ? 1 : 0)), rankOf: Int32Array.from(rankOf) } }).outputs;
  return {
    kinds, count, rows, hits, genesWithValue: summary.genes, genes: placed.genes,
    wholeMean: summary.total / (kinds.typed * summary.genes),
    columns: {
      ...Object.fromEntries(ROW_SCORES.map((name, at) => [name, scores.subarray(at * count, (at + 1) * count)])),
      magnitude_rank: combined.subarray(0, count), specificity_rank: combined.subarray(count),
    },
  };
}

/** The largest difference between two columns, a part of the larger of the two (of 1 for a score that may cross 0). */
function farthest(name, ours, theirs, every = 1) {
  let most = 0;
  for (let at = 0; at < theirs.length; at++) {
    const a = ours[at * every];
    const b = theirs[at];
    if (b === null || Number.isNaN(b)) {
      assert.ok(Number.isNaN(a), `${name} of row ${at * every} is no number`);
      continue;
    }
    const scale = name === 'scaled_weight' || name === 'lr_logfc' ? Math.max(1, Math.abs(b)) : Math.max(Math.abs(a), Math.abs(b));
    if (a !== b) most = Math.max(most, Math.abs(a - b) / scale);
  }
  return most;
}

test('interactions: every row, score, hit and rank of the made data is the definitions\' and LIANA\'s, by cells and by genes', async t => {
  const reference = annotationFixture('liana-made');
  const data = madeData();
  for (const [run, expected] of Object.entries(reference.runs)) {
    for (const [way, orientation] of BOTH_WAYS) {
      const made = await tableOf(data, data.types, reference.pairs, expected.options, orientation);
      const what = `${run}, ${way}`;
      assert.deepEqual(made.kinds.names, expected.types, `${what}: the types kept`);
      assert.equal(made.genesWithValue, expected.genes, `${what}: the genes with a value`);
      assert.ok(Math.abs(made.wholeMean / expected.wholeMean - 1) < 1e-12, `${what}: the whole matrix's mean`);
      for (const name of ['source', 'target', 'pair']) assert.deepEqual([...made.rows[name]], expected[name], `${what}: ${name}`);
      for (const name of ['ligand', 'receptor']) assert.deepEqual(Array.from(made.rows[`${name}At`], slot => data.names[made.genes[slot]]), expected[name], `${what}: the part each ${name} stands for`);
      for (const name of COLUMNS) {
        const own = farthest(name, made.columns[name], expected.definitions[name]);
        assert.ok(own < 1e-12, `${what}: ${name} is ${own} from its definition`);
        const theirs = farthest(name, made.columns[name], expected.liana[name]);
        // With every pair kept, rows of one z-score tie; LIANA's float32 sets some of them apart, and so a few ranks.
        const bar = name === 'specificity_rank' && run === 'every pair' ? 0.05 : name.endsWith('_rank') ? LIANA_RANK : LIANA_NUMBER;
        assert.ok(theirs < bar, `${what}: ${name} is ${theirs} from LIANA's`);
      }
      if (expected.options.n_perms === null) continue;
      const p = Array.from(made.hits, count => count / expected.options.n_perms);
      assert.deepEqual(p, expected.definitions.cellphone_pvals, `${what}: every p is the definitions'`);
      assert.deepEqual(p, expected.liana.cellphone_pvals, `${what}: every p is LIANA's`);
    }
  }
  t.diagnostic(`${Object.keys(reference.runs).length} runs`);
});

/** A real table held to its fixture; the numbers of how near it is. */
function holdTable(made, expected, shuffles, what) {
  assert.deepEqual(made.kinds.names, expected.types, `${what}: the types kept`);
  assert.equal(made.genesWithValue, expected.genes, `${what}: the genes with a value`);
  assert.equal(made.count, expected.rows, `${what}: the rows`);
  for (const name of ['source', 'target', 'pair']) assert.deepEqual(made.rows[name], Int32Array.from(unpacked(expected[name])), `${what}: ${name}`);
  const near = { definitions: 0, liana: 0, ranks: 0 };
  for (const name of COLUMNS) {
    near.definitions = Math.max(near.definitions, farthest(name, made.columns[name], unpacked(expected.definitions[name]), expected.definitions.every));
    const theirs = farthest(name, made.columns[name], unpacked(expected.liana[name]));
    if (name.endsWith('_rank')) near.ranks = Math.max(near.ranks, theirs);
    else near.liana = Math.max(near.liana, theirs);
  }
  assert.deepEqual(made.hits, Int32Array.from(unpacked(expected.definitions.hits)), `${what}: every p is the definitions'`);
  const theirs = unpacked(expected.liana.hits);
  let same = 0;
  made.hits.forEach((count, row) => {
    assert.ok(Math.abs(count - theirs[row]) <= 1, `${what}: the p of row ${row} is ${count} and ${theirs[row]} of ${shuffles} shuffles`);
    if (count === theirs[row]) same++;
  });
  assert.ok(near.definitions < 1e-11, `${what}: ${near.definitions} from the definitions`);
  assert.ok(near.liana < LIANA_NUMBER, `${what}: ${near.liana} from LIANA`);
  assert.ok(near.ranks < LIANA_RANK, `${what}: ranks ${near.ranks} from LIANA's`);
  assert.ok(same >= LIANA_SAME_P * made.count, `${what}: ${same} of ${made.count} p are LIANA's`);
  return { ...near, same: same / made.count };
}

test('interactions: 10k PBMCs with CellPhoneDB\'s pairs give LIANA\'s table, and CellPhoneDB\'s calls', async t => {
  const reference = annotationFixture('liana-pbmc');
  const data = await realData(t, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
  if (data === null) return;
  const [expected] = reference.tables;
  const types = Array.from(unpacked(reference.typeCodes), code => reference.typeNames[code] ?? null);
  const made = await tableOf(data, types, annotationFixture('cellphonedb-pairs').pairs, reference.options);
  t.diagnostic(JSON.stringify(holdTable(made, expected, reference.options.n_perms, 'PBMC')));
  // CellPhoneDB writes three digits of a mean it adds in float32, and draws shuffles of its own: its calls are what agree.
  const { rows, means, hits } = Object.fromEntries(['rows', 'means', 'hits'].map(name => [name, unpacked(expected.cellphonedb[name])]));
  const called = count => count < 0.05 * reference.options.n_perms;
  let same = 0;
  rows.forEach((row, at) => {
    const mean = made.columns.lr_means[row];
    assert.ok(Math.abs(mean - means[at]) <= 0.0005 + 1e-5 * mean, `the mean of row ${row} is ${mean} and CellPhoneDB's ${means[at]}`);
    if (called(made.hits[row]) === called(hits[at])) same++;
  });
  assert.ok(same >= 0.99 * rows.length, `${same} of ${rows.length} calls at 0.05 are CellPhoneDB's`);
  t.diagnostic(`CellPhoneDB: ${rows.length} rows, ${same} the same call at 0.05`);
});

test('interactions: Pancreas with CellPhoneDB\'s pairs by their mouse orthologs gives LIANA\'s table', async t => {
  const reference = annotationFixture('liana-pancreas');
  const data = await realData(t, 'pancreas.zarr');
  if (data === null) return;
  const expected = reference.tables.find(({ list }) => list.orthologs);
  const { pairs, orthologs } = annotationFixture('cellphonedb-pairs');
  const mouse = new Map(orthologs.pairs);
  // A gene without one ortholog keeps a name the data does not hold.
  const translated = pairs.map(pair => pair.map(side => side.split('_').map(part => mouse.get(part) ?? `${part} (human)`).join('_')));
  const made = await tableOf(data, await data.labels('clusters'), translated, reference.options);
  t.diagnostic(JSON.stringify(holdTable(made, expected, reference.options.n_perms, 'Pancreas')));
});
