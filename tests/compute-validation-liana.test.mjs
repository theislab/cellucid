/**
 * `liana` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/liana.js`), against LIANA 2.1.2's
 * `mt.rank_aggregate` (`fixtures/annotation/liana-*.json`,
 * `scripts/generate-liana-reference.py`): made data in four runs, 10k PBMCs
 * with LIANA's consensus of human pairs, Pancreas with its consensus of
 * mouse pairs, and Pancreas with CellPhoneDB's human pairs by their
 * orthologs.
 *
 * - The table is LIANA's: its rows, its columns in their order and
 *   precision, its scores within 1e-5 of their size (LIANA adds in
 *   float32), its p equal in 99.9 of 100 rows and never more than a shuffle
 *   apart, its ranks within half a hundredth of their size, the strongest
 *   first and the 1,000 strongest rows the same.
 * - What the file's pairs become over the data's genes, and what is refused.
 *
 * What the programs give before the table is written, and CellPhoneDB's own
 * answers, are held in `numerics-interactions.test.mjs`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { LIANA_KERNEL } from '../assets/js/app/compute/kernels/liana.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { parseLigandReceptor } from '../assets/js/data/library/ligand-receptor.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { skipAbsentSibling } from '../scripts/shared-files.mjs';
import { siblingFile } from './helpers/sibling-file.mjs';
import { BOTH_WAYS, annotationFixture, madeData, realData } from './helpers/annotation-data.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

const METHOD = methodOf('liana');

/** LIANA's columns in their order, each with the array its precision takes; the names are places among texts. */
const COLUMNS = Object.freeze({
  source: Int32Array, target: Int32Array, ligand_complex: Int32Array, receptor_complex: Int32Array, ligand: Int32Array, receptor: Int32Array,
  ligand_means: Float32Array, receptor_means: Float32Array, ligand_props: Float64Array, receptor_props: Float64Array, lr_means: Float32Array, cellphone_pvals: Float64Array,
  expr_prod: Float32Array, scaled_weight: Float64Array, lr_logfc: Float64Array, spec_weight: Float32Array, lrscore: Float32Array, specificity_rank: Float64Array, magnitude_rank: Float64Array,
});

/** How near LIANA's numbers ours are, and its ranks, which a p that moves by a shuffle moves. */
const NUMBER = 1e-5;
const RANK = 5e-3;
const SCORES = ['lr_means', 'expr_prod', 'lrscore', 'scaled_weight', 'lr_logfc', 'spec_weight'];

/** A field's labels as the reader hands them over: its categories in the order of their names, and each cell's code. */
function labelsOf(types) {
  const categories = [...new Set(types.filter(type => type !== null))].sort();
  const codeOf = new Map(categories.map((name, code) => [name, code]));
  return { categories, codes: Int32Array.from(types, type => codeOf.get(type) ?? -1) };
}

/** `run` made at once: a sizing the page makes in steps. */
function atOnce(run) {
  let step;
  do step = run.next(); while (step.done !== true);
  return step.value;
}

/**
 * The method run whole on a dataset (`annotation-data.mjs`): its table's columns by name, its record and its summary.
 * `find`: the data's name of a gene of the list (its own unless said).
 */
async function run(data, types, pairs, options, { orientation = undefined, find = gene => gene } = {}) {
  const params = { ...METHOD.options.defaults(), groupby: 'cell_type', values: 'normalized_log1p', ...options };
  const positions = new Map([...data.names.entries()].reverse().map(([position, name]) => [name, position]));
  const list = { ligand: pairs.map(([ligand]) => ligand), receptor: pairs.map(([, receptor]) => receptor) };
  const wanted = [...new Set(LIANA_KERNEL.libraries.resource.genes(list))];
  const positionOf = new Map(wanted.filter(gene => positions.has(find(gene))).map(gene => [gene, positions.get(find(gene))]));
  const placed = LIANA_KERNEL.libraries.resource.place({ data: list, positionOf, genes: data.names.length, names: data.names }, params);
  const { categories, codes } = labelsOf(types);
  const every = await data.read(null, orientation);
  const own = await data.read(placed.positions, orientation);
  const shape = {
    cells: data.cells, target_sum: 1e4, totals: { source: 'summed' }, libraries: { resource: placed.sizes }, labelings: { groupby: { key: 'cell_type', categories: categories.length } },
    expression: { genes: data.names.length, selected: data.names.length, entries: every.X.integers.entries, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    sized: atOnce(LIANA_KERNEL.sizedBy.sizes({}, { groupby: codes }, { groupby: categories })),
  };
  const resolved = LIANA_KERNEL.resolve(params, shape);
  const said = { ...placed.said, file: { name: 'the fixture' }, found: { genes: wanted.length, found: placed.sizes.genes, shared: 0 } };
  const [made] = computeInline([{
    method: METHOD, resolved, shape, keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: { matrix: { key: null, columns: null }, groupby: { key: 'cell_type', columns: null }, resource: { key: null, columns: null } },
    arrays: { matrix: { streams: { matrix: every.X, 'matrix@resource': own.X }, order: every.scopeRow }, groupby: { codes }, resource: { ...placed.parts, positions: placed.positions } },
    answers: { groupby: { codes: { categories } }, resource: Object.fromEntries(Object.keys(placed.parts).map(part => [part, said])) },
  }]);
  const [table, record] = made.elements;
  assert.deepEqual([table.slot, table.key, record.slot, record.key], ['uns', 'liana_res', 'uns', 'liana_res_params']);
  return { table: Object.fromEntries(table.table.columns.map(column => [column.name, column])), record: record.value, summary: made.summary, categories: table.labeling.categories };
}

/** What a row of the table is of, as text: its two types, its ligand and its receptor. */
const rowName = (...parts) => parts.join(' | ');

/** The rows of a table by what each is of. */
function rowsOf({ table, categories }) {
  const { source, target, ligand_complex: ligands, receptor_complex: receptors } = table;
  return Array.from(source.codes, (code, row) => rowName(categories[code], categories[target.codes[row]], ligands.texts[ligands.codes[row]], receptors.texts[receptors.codes[row]]));
}

/**
 * The farthest of our numbers from LIANA's: of the size of theirs, or of 1 for a score that may cross 0. A number LIANA
 * has none for (NaN, `null` in a fixture of text) is one we have none for, else nothing is near.
 */
function farthest(name, ours, theirs) {
  const least = name === 'scaled_weight' || name === 'lr_logfc' ? 1 : 0;
  let most = 0;
  ours.forEach((value, at) => {
    const theirsHere = theirs[at] ?? NaN;
    if (Number.isNaN(value) || Number.isNaN(theirsHere)) {
      if (Number.isNaN(value) !== Number.isNaN(theirsHere)) most = Infinity;
    } else if (value !== theirsHere) {
      most = Math.max(most, Math.abs(value - theirsHere) / Math.max(least, Math.abs(theirsHere)));
    }
  });
  return most;
}

/**
 * A table held to LIANA's (`expected`: its rows by source, target and pair, `liana` its numbers): the same rows and
 * numbers, in the order of the magnitude.
 */
function holdToLiana(made, expected, { named, shuffles, rankBar = RANK, samePs = 0.999, what }) {
  const { table } = made;
  const columns = Object.entries(COLUMNS).filter(([name]) => shuffles !== null || name !== 'cellphone_pvals');
  assert.deepEqual(Object.entries(table).map(([name, { codes, values }]) => [name, (codes ?? values).constructor]), columns, `${what}: LIANA's columns, their order and precision`);
  const theirRow = new Map(expected.source.map((source, row) => [rowName(expected.types[source], expected.types[expected.target[row]], ...named(expected.pair[row])), row]));
  const names = rowsOf(made);
  assert.equal(names.length, theirRow.size, `${what}: the rows`);
  const at = names.map(name => {
    assert.ok(theirRow.has(name), `${what}: ${name} is no row of LIANA's`);
    return theirRow.get(name);
  });
  const near = {};
  for (const name of [...SCORES, 'magnitude_rank', 'specificity_rank']) {
    near[name] = farthest(name, table[name].values, at.map(row => expected.liana[name][row]));
    const bar = name === 'specificity_rank' ? rankBar : name.endsWith('_rank') ? RANK : NUMBER;
    assert.ok(near[name] < bar, `${what}: ${name} is ${near[name]} from LIANA's`);
  }
  if (shuffles !== null) {
    const apart = Array.from(table.cellphone_pvals.values, (p, row) => Math.abs(Math.round(p * shuffles) - Math.round(expected.hits[at[row]])));
    assert.ok(apart.every(count => count <= 1), `${what}: a p is more than a shuffle from LIANA's`);
    near.sameP = apart.filter(count => count === 0).length / apart.length;
    assert.ok(near.sameP >= samePs, `${what}: ${near.sameP} of the p are LIANA's`);
  }
  // The strongest first; rows of one rank in the order of source, target and pair.
  const rank = table.magnitude_rank.values;
  for (let row = 1; row < rank.length; row++) assert.ok(rank[row - 1] < rank[row] || (rank[row - 1] === rank[row] && at[row - 1] < at[row]), `${what}: row ${row} is out of order`);
  // What a person reads first is the same: every one of our strongest 1,000 rows is as strong in LIANA's as its own 1,000th.
  const theirs = Float64Array.from(expected.liana.magnitude_rank).sort();
  const last = theirs[Math.min(theirs.length, 1000) - 1];
  assert.ok(at.slice(0, 1000).every(row => expected.liana.magnitude_rank[row] <= last), `${what}: the strongest 1,000 rows`);
  return near;
}

test('the table of the made data is LIANA\'s in every run, the same read by cells and by genes', async () => {
  const reference = annotationFixture('liana-made');
  const data = madeData();
  for (const [what, { options, liana, ...expected }] of Object.entries(reference.runs)) {
    const both = [];
    for (const [, orientation] of BOTH_WAYS) both.push(await run(data, data.types, reference.pairs, options, { orientation }));
    const [made, byGenes] = both;
    assert.deepEqual(byGenes, made, `${what}: by genes`);
    // With every pair kept, rows of one z-score tie; LIANA's float32 sets some of them apart, and so a few ranks.
    holdToLiana(made, { ...expected, liana, hits: liana.cellphone_pvals?.map(p => p * options.n_perms) }, {
      named: pair => reference.pairs[pair], shuffles: options.n_perms, rankBar: what === 'every pair' ? 0.05 : RANK, samePs: 1, what,
    });
    const { ligand, receptor, source, target } = made.table;
    const order = rowsOf(made).map(name => expected.source.findIndex((from, row) => rowName(expected.types[from], expected.types[expected.target[row]], ...reference.pairs[expected.pair[row]]) === name));
    assert.deepEqual(Array.from(ligand.codes, code => ligand.texts[code]), order.map(row => expected.ligand[row]), `${what}: the part each ligand stands for`);
    assert.deepEqual(Array.from(receptor.codes, code => receptor.texts[code]), order.map(row => expected.receptor[row]), `${what}: the part each receptor stands for`);
    assert.deepEqual([source.kind, target.kind, ligand.kind], ['labels', 'labels', 'text']);
    const { params } = made.record;
    assert.deepEqual([params.method, params.groupby, params.expr_prop, params.min_cells, params.n_perms, params.seed], ['rank_aggregate', 'cell_type', options.expr_prop, options.min_cells, options.n_perms, options.n_perms === null ? null : options.seed]);
    assert.deepEqual([made.summary.interactions, made.summary.types, made.summary.cells], [expected.source.length, expected.types.length, expected.cells]);
    assert.equal(made.summary.types + made.summary.types_left_out, made.categories.length);
  }
});

/** The pairs of LIANA's own list a fixture names, from the library's file of it, checked to be the list the fixture was made with; null, the test skipped, without the library. */
function lianaList(t, entry, { sha256 }) {
  const library = siblingFile('cellucid-library', 'library/');
  if (skipAbsentSibling(t, library !== null, 'no checkout of cellucid-library (CELLUCID_LIBRARY_ROOT)')) return null;
  const { ligand, receptor } = parseLigandReceptor(gunzipSync(readFileSync(`${library}${entry}/2.1.2/${entry}.tsv.gz`)));
  const before = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const pairs = ligand.map((name, at) => [name, receptor[at]]).sort((a, b) => before(a[0], b[0]) || before(a[1], b[1]));
  assert.equal(createHash('sha256').update(pairs.map(pair => `${pair.join('\t')}\n`).join('')).digest('hex'), sha256, `${entry} is LIANA's list`);
  return pairs;
}

/** A fixture's packed table as `holdToLiana` reads one. */
const expectedOf = ({ types, source, target, pair, liana }) => ({
  types, source: Array.from(unpacked(source)), target: unpacked(target), pair: unpacked(pair), hits: unpacked(liana.hits),
  liana: Object.fromEntries([...SCORES, 'magnitude_rank', 'specificity_rank'].map(name => [name, unpacked(liana[name])])),
});

test('10k PBMCs with LIANA\'s consensus of human pairs give LIANA\'s table', async t => {
  const reference = annotationFixture('liana-pbmc');
  const expected = reference.tables.find(({ list }) => list.name?.endsWith('consensus'));
  const pairs = lianaList(t, 'liana-consensus-human', expected.list);
  const data = pairs === null ? null : await realData(t, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
  if (data === null) return;
  const types = Array.from(unpacked(reference.typeCodes), code => reference.typeNames[code] ?? null);
  const made = await run(data, types, pairs, reference.options);
  t.diagnostic(JSON.stringify({ ...holdToLiana(made, expectedOf(expected), { named: pair => pairs[pair], shuffles: reference.options.n_perms, what: 'PBMC' }), ...made.summary }));
});

test('Pancreas gives LIANA\'s table with its consensus of mouse pairs, and with human pairs by their orthologs', async t => {
  const reference = annotationFixture('liana-pancreas');
  const consensus = reference.tables.find(({ list }) => list.orthologs !== true);
  const pairs = lianaList(t, 'liana-consensus-mouse', consensus.list);
  const data = pairs === null ? null : await realData(t, 'pancreas.zarr');
  if (data === null) return;
  const types = await data.labels('clusters');
  const made = await run(data, types, pairs, reference.options);
  t.diagnostic(JSON.stringify({ ...holdToLiana(made, expectedOf(consensus), { named: pair => pairs[pair], shuffles: reference.options.n_perms, what: 'Pancreas' }), ...made.summary }));

  const human = annotationFixture('cellphonedb-pairs');
  const mouse = new Map(human.orthologs.pairs);
  const across = await run(data, types, human.pairs, reference.options, { find: gene => mouse.get(gene) });
  // The table names the genes as the data does.
  const named = pair => human.pairs[pair].map(side => side.split('_').map(part => mouse.get(part)).join('_'));
  t.diagnostic(JSON.stringify({ ...holdToLiana(across, expectedOf(reference.tables.find(({ list }) => list.orthologs === true)), { named, shuffles: reference.options.n_perms, what: 'Pancreas, by orthologs' }), ...across.summary }));
});

const NAMES = ['A', 'B', 'C', 'D', 'E'];
const place = (pairs, positionOf = new Map(NAMES.map((name, at) => [name, at]))) => LIANA_KERNEL.libraries.resource.place({
  data: { ligand: pairs.map(([ligand]) => ligand), receptor: pairs.map(([, receptor]) => receptor) }, positionOf, genes: NAMES.length, names: NAMES,
}, {});

test('a list is laid over the data\'s genes: named as the data names them, a pair with a gene the data lacks left out, one of the same genes once', () => {
  const found = new Map([...NAMES.map((name, at) => [name, at]), ['old name of E', 4]]);
  const { positions, parts, sizes, said } = place([['E', 'C_B'], ['old name of E', 'B_C'], ['A', 'nowhere'], ['A_nowhere', 'B'], ['C', 'old name of E'], ['E', 'B']], found);
  assert.deepEqual([[...positions], [...parts.genes]], [[1, 2, 4], [1, 2, 4]]);
  assert.deepEqual([[...parts.partStart], [...parts.parts]], [[0, 1, 3, 4, 5, 6, 7], [2, 1, 0, 1, 2, 2, 0]]);
  assert.deepEqual([said.ligands, [...parts.ligandName], said.receptors, [...parts.receptorName], said.genes], [['E', 'C'], [0, 1, 0], ['C_B', 'E', 'B'], [0, 1, 2], ['B', 'C', 'E']]);
  assert.deepEqual([sizes, said.pairs, said.used], [{ genes: 3, pairs: 3, members: 7 }, 6, 3]);
  assert.deepEqual(LIANA_KERNEL.libraries.resource.most({ counts: { pairs: 4620, genes: 1876, members: 10379 }, genes: 500 }), { genes: 500, pairs: 4620, members: 10379 });
});

test('what cannot be ranked is refused with what to do: one cell type, no pair in the data, values below 0 or not finite, nothing expressed enough', async () => {
  const data = madeData();
  const { pairs } = annotationFixture('liana-made');
  const refusal = async run => {
    try {
      await run();
    } catch (error) {
      assert.ok(error instanceof KernelRefusal, String(error));
      return [error.code, refusalSentence(METHOD, error)];
    }
    return assert.fail('it ran');
  };
  const says = async (run, code, words) => {
    const [refused, sentence] = await refusal(run);
    assert.equal(refused, code);
    assert.match(sentence, words);
  };
  await says(() => run(data, data.types, pairs, { min_cells: 100 }), 'liana-one-type', /^(No|Only one) cell type has 100 cells or more/);
  await says(() => place([['A', 'nowhere']]), 'liana-no-pair', /^None of the 1 pair /);
  // No cell holds G57.
  await says(() => run(data, data.types, [['G57', 'G06']], { expr_prop: 0.9 }), 'liana-no-row', /90% of the cells/);
  /** The made data with `value` in place of its first stored value, read as stored. */
  const holding = value => ({
    ...data,
    read: async (genes, orientation) => {
      const { X, scopeRow } = await data.read(genes, orientation);
      const block = at => {
        const read = X.block(at);
        return at === 0 && genes === null ? { ...read, val: read.val.map((stored, entry) => (entry === 0 ? value : stored)) } : read;
      };
      return { X: { ...X, block }, scopeRow };
    },
  });
  await says(() => run(holding(-1.5), data.types, pairs, { values: 'stored' }), 'liana-negative', /z-scores \(1 value below 0\)/);
  await says(() => run(holding(NaN), data.types, pairs, { values: 'stored' }), 'matrix-not-finite', /1 value of the matrix is not a finite number/);
});
