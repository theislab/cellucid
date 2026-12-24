/**
 * `copy-number` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/copy-number.js`, its program
 * `numerics/programs/genome-windows.js`), against infercnvpy 0.7.0
 * (`fixtures/copy-number-reference.json`,
 * `scripts/generate-copy-number-reference.py`): cells of eight types of lung
 * tumors over the genes of four chromosomes, the matrix read by cells and by
 * genes, a part of the cells at a time.
 *
 * - Every window of every cell within 1e-5 of infercnvpy's `tl.infercnv`
 *   (the windows' means of a group of one cell are the cell's), with the
 *   window's place on the genome; the score and the arms are what those
 *   windows give; each component is `tl.pca`'s up to its sign.
 * - A gain planted in half the tumor's cells: its arm, and no other, stands
 *   out in them, and the first component parts them from the rest.
 * - The genes laid along the genome: the order of chromosomes and of genes,
 *   the sex chromosomes, two genes of one place; and the refusals.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { COPY_NUMBER_KERNEL } from '../assets/js/app/compute/kernels/copy-number.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { genesOfPositions } from '../assets/js/data/library/gene-positions.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { drawing } from './helpers/properties.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/copy-number-reference.json', import.meta.url), 'utf8'));
const METHOD = methodOf('copy-number');
const TYPES = { float32: Float32Array, float64: Float64Array, uint16: Uint16Array, uint32: Uint32Array };

/** An array of the fixture: its type, then its bytes in base64. */
function unpacked(text) {
  const [type, data] = text.split(':');
  return new TYPES[type](Uint8Array.from(Buffer.from(data, 'base64')).buffer);
}

/** Positions of `names` as the library's parser gives them: a chromosome's genes before the middle of its starts are its arm p's. */
function positionsOf(names, chromosomes, starts, ends) {
  const middle = new Map([...new Set(chromosomes)].map(chromosome => {
    const own = starts.filter((_, at) => chromosomes[at] === chromosome).sort();
    return [chromosome, own[Math.floor(own.length / 2)]];
  }));
  const arms = chromosomes.map((chromosome, at) => `${chromosome}${starts[at] < middle.get(chromosome) ? 'p' : 'q'}`);
  return { ids: names.map(() => ''), symbols: [...names], chromosomes, arms, starts, ends, counts: { genes: names.length, chromosomes: middle.size, arms: new Set(arms).size } };
}

/** The genes `names` laid along the genome as a plan lays them (`library-inputs.js`). */
const laidOver = (data, names, params) => COPY_NUMBER_KERNEL.libraries.positions.place({
  data, positionOf: new Map(), listedAs: new Map(data.symbols.map((name, at) => [name, genesOfPositions(data).names[at]])), genes: names.length, names,
}, { ...METHOD.options.defaults(), ...params });

/** What each output holds of the method run whole on `matrix`: `types` a label a cell, `normal` those that are, `rows` the field of the windows' means. */
function runOn({ matrix, names, data, types, normal, rows = types }, asked = {}, { orientation = BY_CELLS, room = undefined } = {}) {
  const field = labels => {
    const categories = [...new Set(labels)].sort();
    return { categories, codes: Int32Array.from(labels, label => categories.indexOf(label)) };
  };
  const [typed, grouped] = [field(types), field(rows)];
  const params = { ...METHOD.options.defaults(), values: 'stored', reference: { field: 'cell_type', categories: normal }, ...asked };
  const { parts, sizes, said } = laidOver(data, names, params);
  const shape = {
    cells: matrix.rows, target_sum: 1e4, totals: { source: 'summed' }, libraries: { positions: sizes }, ...(room === undefined ? {} : { room }),
    expression: { genes: names.length, selected: names.length, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: false, varAxis: 'var' },
    categories: {
      field: 'cell_type', categories: normal, codes: normal.map(name => typed.categories.indexOf(name)), cells: normal.map(name => types.filter(type => type === name).length), all: typed.categories,
    },
    labelings: { groupby: { key: 'rows', categories: grouped.categories.length } },
  };
  const resolved = COPY_NUMBER_KERNEL.resolve(params, shape);
  const answers = { ...said, file: { name: 'the fixture' }, found: { genes: names.length, found: names.length, shared: 0 } };
  const [made] = computeInline([{
    method: METHOD, resolved, shape, keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: { matrix: { key: null, columns: null }, reference: { key: 'cell_type', columns: null }, groupby: { key: 'rows', columns: null }, positions: { key: null, columns: null } },
    arrays: { matrix: { matrix, orientation }, reference: { codes: typed.codes }, groupby: { codes: grouped.codes }, positions: parts },
    answers: { groupby: { codes: { categories: grouped.categories } }, positions: Object.fromEntries(Object.keys(parts).map(part => [part, answers])) },
  }]);
  const byKey = Object.fromEntries(made.elements.map(element => [element.key, element]));
  const columns = Object.fromEntries(byKey.cnv.table.columns.map(({ name, codes, texts, values }) => [name, codes === undefined ? values : texts === undefined ? codes : Array.from(codes, code => texts[code])]));
  return { elements: made.elements, summary: made.summary, score: byKey.cnv_score.column.values, arms: byKey.cnv_arms.frame, components: byKey.X_cnv_pca?.array ?? null, record: byKey.cnv_params.value, columns, groups: grouped.categories };
}

/** The fixture's cells. */
const CELLS = (() => {
  const { cells } = FIXTURE;
  const matrix = inMemoryMatrix({
    format: 'csr', shape: [cells.types.length, cells.genes.length], indptr: Int32Array.from(unpacked(cells.start)), indices: Int32Array.from(unpacked(cells.gene)), data: unpacked(cells.value),
  });
  return { matrix, names: cells.genes, types: cells.types, data: positionsOf(cells.genes, cells.chromosome.map(name => name.replace(/^chr/, '')), unpacked(cells.geneStart), unpacked(cells.geneEnd)) };
})();

/** The options of a case of the fixture, as the method names them. */
function askedOf({ exclude_chromosomes: excluded, ...options }) {
  return { ...options, ...(excluded === null ? { sex_chromosomes: true } : {}) };
}

/** The largest distance of `ours` from `theirs`. */
function largestDistance(ours, theirs) {
  assert.equal(ours.length, theirs.length);
  return theirs.reduce((most, value, at) => Math.max(most, Math.abs(ours[at] - value)), 0);
}

for (const each of FIXTURE.cases) {
  test(`the windows of every cell, their score, arms and components are infercnvpy's: ${each.name}`, t => {
    const [n, windows] = each.shape;
    const expected = unpacked(each.windows);
    const pca = unpacked(each.pca);
    const components = pca.length / n;
    const asked = { ...askedOf(each.options), n_comps: components };
    // A row of the table a cell, so its windows' means are the cell's windows.
    const cells = Array.from({ length: n }, (_, cell) => `cell ${String(cell).padStart(3, '0')}`);
    const made = runOn({ ...CELLS, normal: each.normal, rows: cells }, asked);
    assert.deepEqual([made.summary.cells, made.summary.windows, made.summary.normal_types], [n, windows, each.normal.length]);
    const apart = largestDistance(made.columns.mean, expected);
    t.diagnostic(`largest distance of a window ${apart.toExponential(2)}`);
    assert.ok(apart <= 1e-5, `a window is ${apart} from infercnvpy's`);
    assert.deepEqual(Array.from(made.columns.start.slice(0, windows)), Array.from(unpacked(each.start)));
    assert.deepEqual(Array.from(made.columns.end.slice(0, windows)), Array.from(unpacked(each.end)));
    const first = Object.fromEntries(Object.keys(each.chr_pos).map(name => [name, made.columns.chromosome.indexOf(name.replace(/^chr/, ''))]));
    assert.deepEqual(first, each.chr_pos);

    // The mean magnitude of the cells of a type is infercnvpy's score of it.
    for (const [type, score] of Object.entries(each.score)) {
      const own = made.score.filter((_, cell) => CELLS.types[cell] === type);
      const mean = own.reduce((sum, value) => sum + value, 0) / own.length;
      assert.ok(Math.abs(mean - score) <= 1e-6, `${type}: ${mean} and ${score}`);
    }
    const { values, columns } = made.arms;
    columns.forEach((arm, at) => {
      const own = Array.from({ length: windows }, (_, w) => w).filter(w => made.columns.arm[w] === arm);
      for (let cell = 0; cell < n; cell++) {
        const mean = own.reduce((sum, w) => sum + expected[cell * windows + w], 0) / own.length;
        assert.ok(Math.abs(values[cell * columns.length + at] - mean) <= 1e-5, `cell ${cell}, arm ${arm}`);
      }
    });
    for (let c = 0; c < components; c++) {
      const [ours, theirs] = [made.components.values, pca].map(all => Array.from({ length: n }, (_, cell) => all[cell * components + c]));
      const sign = Math.sign(ours.reduce((sum, value, cell) => sum + value * theirs[cell], 0));
      const largest = Math.max(...theirs.map(Math.abs));
      assert.ok(largestDistance(ours.map(value => value * sign), theirs) <= 1e-4 * largest, `component ${c}`);
    }

    for (const room of [undefined, 1]) {
      const byGenes = runOn({ ...CELLS, normal: each.normal, rows: cells }, asked, { orientation: BY_GENES, room });
      assert.ok(largestDistance(byGenes.columns.mean, made.columns.mean) <= 1e-6, `by genes, room ${room}`);
      assert.ok(largestDistance(byGenes.score, made.score) <= 1e-6, `by genes, room ${room}`);
    }
  });
}

test('a gain planted on one arm of half the tumor\'s cells stands out there alone, and the first component parts them', () => {
  const rng = drawing(3);
  const chromosomes = ['1', '2', '7', '12'];
  const perArm = 150;
  const names = Array.from({ length: chromosomes.length * 2 * perArm }, (_, gene) => `g${gene}`);
  const placeOf = gene => Math.floor(gene / perArm);
  const data = positionsOf(names, names.map((_, gene) => chromosomes[Math.floor(placeOf(gene) / 2)]), Float64Array.from(names, (_, gene) => 1 + 1000 * gene), Float64Array.from(names, (_, gene) => 500 + 1000 * gene));
  const types = Array.from({ length: 120 }, (_, cell) => ['T', 'B', 'tumor'][cell % 3]);
  const gained = types.map((type, cell) => type === 'tumor' && cell % 2 === 0);
  const [indptr, indices, values] = [[0], [], []];
  const level = Float64Array.from(names, () => 0.5 + 2 * rng.unit());
  types.forEach((_, cell) => {
    names.forEach((name, gene) => {
      const value = level[gene] * (0.8 + 0.4 * rng.unit()) * (gained[cell] && data.arms[gene] === '7q' ? 1.5 : 1);
      if (rng.unit() < 0.1) return;
      indices.push(gene);
      values.push(Math.log1p(value));
    });
    indptr.push(indices.length);
  });
  const matrix = inMemoryMatrix({ format: 'csr', shape: [types.length, names.length], indptr, indices, data: Float32Array.from(values) });
  const made = runOn({ matrix, names, data, types, normal: ['T', 'B'], rows: types.map((type, cell) => (gained[cell] ? 'gained' : type)) }, { window_size: 50, step: 10, n_comps: 2 });
  const width = made.arms.columns.length;
  const meanOf = (arm, holds) => {
    const own = types.map((_, cell) => cell).filter(holds);
    return own.reduce((sum, cell) => sum + made.arms.values[cell * width + made.arms.columns.indexOf(arm)], 0) / own.length;
  };
  const inGained = Object.fromEntries(made.arms.columns.map(arm => [arm, meanOf(arm, cell => gained[cell])]));
  const strongest = Object.entries(inGained).sort((one, other) => Math.abs(other[1]) - Math.abs(one[1]));
  assert.equal(strongest[0][0], '7q');
  assert.ok(strongest[0][1] > 0.1 && Math.abs(strongest[1][1]) < strongest[0][1] / 5, JSON.stringify(inGained));
  for (const arm of made.arms.columns) assert.ok(Math.abs(meanOf(arm, cell => types[cell] === 'tumor' && !gained[cell])) < strongest[0][1] / 5, arm);
  const firsts = types.map((_, cell) => Math.abs(made.components.values[cell * 2]));
  assert.ok(Math.min(...firsts.filter((_, cell) => gained[cell])) > Math.max(...firsts.filter((_, cell) => !gained[cell])), 'the first component');
  const mean = holds => { const own = made.score.filter((_, cell) => holds(cell)); return own.reduce((sum, value) => sum + value, 0) / own.length; };
  assert.ok(mean(cell => gained[cell]) > 2 * mean(cell => !gained[cell]), 'the score');
});

test('genes are laid along the genome by chromosome and start, of one start in the matrix\'s order; X and Y are left out unless asked for', () => {
  const names = ['a', 'b', 'c', 'nowhere', 'd', 'e', 'f'];
  const data = {
    ids: ['', '', '', '', '', ''], symbols: ['f', 'e', 'd', 'c', 'b', 'a'], chromosomes: ['2', 'X', '10', '2', '2', '10'], arms: ['2q', 'Xq', '10p', '2p', '2p', '10q'],
    starts: Float64Array.of(500, 10, 100, 40, 40, 900), ends: Float64Array.of(600, 20, 200, 90, 50, 950), counts: { genes: 6, chromosomes: 3, arms: 5 },
  };
  const { parts, sizes, said } = laidOver(data, names, { window_size: 2, step: 1 });
  assert.deepEqual([...parts.genes], [0, 1, 2, 4, 6]);
  assert.deepEqual(Array.from(parts.order, at => names[parts.genes[at]]), ['b', 'c', 'f', 'd', 'a']);
  assert.deepEqual(said, { chromosomes: ['2', '10'], arms: ['2p', '2q', '10p', '10q'], genes: 7 });
  assert.deepEqual([...parts.chromosome], [0, 0, 0, 1, 1]);
  assert.deepEqual([...parts.arm], [0, 0, 1, 2, 3]);
  assert.deepEqual([...parts.start], [40, 40, 500, 100, 900]);
  assert.deepEqual(sizes, { genes: 5, chromosomes: 2, arms: 4, windows: 3 });
  assert.deepEqual(laidOver(data, names, { sex_chromosomes: true }).said.chromosomes, ['2', '10', 'X']);
  assert.deepEqual(COPY_NUMBER_KERNEL.libraries.positions.most({ counts: data.counts, genes: 7 }, { step: 2 }), { genes: 7, chromosomes: 3, arms: 5, windows: 6 });
});

test('no normal cells named, no gene with a place, and values below 0 or not finite are refused in the method\'s words', () => {
  const refusedAs = (run, words) => assert.throws(run, error => {
    assert.ok(error instanceof KernelRefusal, error.stack);
    assert.match(refusalSentence(METHOD, error), words);
    return true;
  });
  const immune = FIXTURE.cases[0].normal;
  refusedAs(() => runOn({ ...CELLS, normal: immune }, { reference: null }), /^Copy number is read against normal cells: under Normal cells, choose/);
  refusedAs(() => laidOver(CELLS.data, ['none of them'], {}), /^No gene is left to read along the genome/);
  const withValue = value => {
    const { rows, genes, byRows } = CELLS.matrix;
    const values = Float32Array.from(byRows.values);
    values[7] = value;
    return inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr: byRows.indptr, indices: byRows.indices, data: values });
  };
  refusedAs(() => runOn({ ...CELLS, matrix: withValue(NaN), normal: immune }), /^1 value of the matrix is not a finite number/);
  refusedAs(() => runOn({ ...CELLS, matrix: withValue(-2), normal: immune }), /^The values are z-scores \(1 value below 0\)/);
});
