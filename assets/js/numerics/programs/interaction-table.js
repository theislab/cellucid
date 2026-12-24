/**
 * @fileoverview A table of ligands and receptors as LIANA writes it
 * (`liana.mt.rank_aggregate`'s data frame): its columns, by LIANA's names
 * and in the precision LIANA keeps each, the strongest magnitude first.
 *
 * The rows are put in the ascending order of the first combined rank, equal
 * ones in the order of source, target and pair, by one unit; then a unit
 * lays a run of rows, every column.
 *
 * Inputs: `interaction-scores.js`' rows, i32: `sourceType`, `targetType`,
 * `pair`, `ligandAt`, `receptorAt`, and `scores` (f64); `label-shuffles.js`'
 * `hits` (i32, one a row; none without shuffles); `rank-aggregate.js`'
 * `combined` (f64: the magnitude's rank of every row, then the
 * specificity's); `type-sums.js`' `sum` (f64), `cells` (i32), a row of
 * `types` a gene, and `size` (i32, one a type); and what names a row's
 * parts, i32: `categoryOf` (one a type), `ligandName`, `receptorName` (one
 * a pair). Params: `types`, `shuffles` (0 for none). Outputs, one a row, by
 * LIANA's names: every column of `COLUMNS`; `cellphone_pvals` holds none
 * without shuffles (`tableColumns`). Summary: `rows`.
 *
 * @module numerics/programs/interaction-table
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { ROW_SCORES } from '../interaction-scores.js';
import { ascendingOrderInto, ascendingOrderScratch } from '../numeric-order.js';
import { defineProgram } from '../program.js';

/** Rows a unit lays. */
const ROWS_A_UNIT = 4096;

/**
 * The table's columns in LIANA's order: the type each is kept in, and its
 * value at row `at` of the rows as they were made (`v`: the buffers, `S`:
 * the shape); `laid`, the state it is laid in. The first six are codes: into
 * the categories the types are of, the names of the list's ligands and
 * receptors, and the genes.
 */
const COLUMNS = Object.freeze([
  { name: 'source', type: 'i32', value: (v, S, at) => v.categoryOf[v.sourceType[at]] },
  { name: 'target', type: 'i32', value: (v, S, at) => v.categoryOf[v.targetType[at]] },
  { name: 'ligand_complex', type: 'i32', value: (v, S, at) => v.ligandName[v.pair[at]] },
  { name: 'receptor_complex', type: 'i32', value: (v, S, at) => v.receptorName[v.pair[at]] },
  { name: 'ligand', type: 'i32', value: (v, S, at) => v.ligandAt[at] },
  { name: 'receptor', type: 'i32', value: (v, S, at) => v.receptorAt[at] },
  { name: 'ligand_means', type: 'f32', value: (v, S, at) => v.sum[v.ligandAt[at] * S.types + v.sourceType[at]] / v.size[v.sourceType[at]] },
  { name: 'receptor_means', type: 'f32', value: (v, S, at) => v.sum[v.receptorAt[at] * S.types + v.targetType[at]] / v.size[v.targetType[at]] },
  { name: 'ligand_props', type: 'f64', value: (v, S, at) => v.cells[v.ligandAt[at] * S.types + v.sourceType[at]] / v.size[v.sourceType[at]] },
  { name: 'receptor_props', type: 'f64', value: (v, S, at) => v.cells[v.receptorAt[at] * S.types + v.targetType[at]] / v.size[v.targetType[at]] },
  { name: 'lr_means', type: 'f32', value: scoreOf('lr_means') },
  { name: 'cellphone_pvals', type: 'f64', value: (v, S, at) => v.hits[at] / S.shuffles },
  { name: 'expr_prod', type: 'f32', value: scoreOf('expr_prod') },
  { name: 'scaled_weight', type: 'f64', value: scoreOf('scaled_weight') },
  { name: 'lr_logfc', type: 'f64', value: scoreOf('lr_logfc') },
  { name: 'spec_weight', type: 'f32', value: scoreOf('spec_weight') },
  { name: 'lrscore', type: 'f32', value: scoreOf('lrscore') },
  { name: 'specificity_rank', type: 'f64', value: (v, S, at) => v.combined[S.rows + at] },
  { name: 'magnitude_rank', type: 'f64', value: (v, S, at) => v.combined[at] },
].map(column => ({ ...column, laid: `${column.name}_laid` })));

/** A row's score by LIANA's name. */
function scoreOf(name) {
  const score = ROW_SCORES.indexOf(name);
  return (v, S, at) => v.scores[score * S.rows + at];
}

/** The column that only shuffles give. */
const OF_SHUFFLES = 'cellphone_pvals';

/** The names of the table's columns, in LIANA's order; without shuffles, without the column they give. */
export const tableColumns = shuffled => COLUMNS.map(({ name }) => name).filter(name => shuffled || name !== OF_SHUFFLES);

/** The elements a column of the table of `S` has. */
const lengthOf = (S, name) => (S.shuffles > 0 || name !== OF_SHUFFLES ? S.rows : 0);

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'interaction-table': ${words}`);
}

export const INTERACTION_TABLE = defineProgram({
  id: 'interaction-table',
  wasm: false,

  shape({ types, shuffles }, lengths) {
    if (!Number.isSafeInteger(types) || types < 1) refuse('interaction-table-types', `types is how many types of cells there are, 1 or more, not ${String(types)}.`);
    if (!Number.isSafeInteger(shuffles) || shuffles < 0) refuse('interaction-table-shuffles', `shuffles is a whole number of 0 or more, not ${String(shuffles)}.`);
    const rows = lengths.sourceType;
    for (const [name, each] of Object.entries({ targetType: 1, pair: 1, ligandAt: 1, receptorAt: 1, scores: ROW_SCORES.length, combined: 2, hits: shuffles > 0 ? 1 : 0 })) {
      if (lengths[name] !== each * rows) refuse('interaction-table-rows-length', `${name} holds ${formatCountOf(lengths[name], 'value')}, where ${formatCountOf(rows, 'row')} take ${each * rows}.`);
    }
    if (lengths.sum % types !== 0 || lengths.cells !== lengths.sum || lengths.size !== types || lengths.categoryOf !== types || lengths.receptorName !== lengths.ligandName) {
      refuse('interaction-table-names', `sum and cells hold a value a gene and type, size and categoryOf one a type, ligandName and receptorName one a pair, not ${lengths.sum}, ${lengths.cells}, ${lengths.size}, ${lengths.categoryOf}, ${lengths.ligandName} and ${lengths.receptorName}.`);
    }
    return { types, shuffles, rows, genes: lengths.sum / types, pairs: lengths.ligandName, units: Math.ceil(rows / ROWS_A_UNIT) };
  },

  buffers: S => ({
    ...Object.fromEntries(['sourceType', 'targetType', 'pair', 'ligandAt', 'receptorAt'].map(name => [name, { type: 'i32', length: S.rows, role: 'input' }])),
    scores: { type: 'f64', length: ROW_SCORES.length * S.rows, role: 'input' },
    hits: { type: 'i32', length: S.shuffles > 0 ? S.rows : 0, role: 'input' },
    combined: { type: 'f64', length: 2 * S.rows, role: 'input' },
    sum: { type: 'f64', length: S.genes * S.types, role: 'input' },
    cells: { type: 'i32', length: S.genes * S.types, role: 'input' },
    size: { type: 'i32', length: S.types, role: 'input' },
    categoryOf: { type: 'i32', length: S.types, role: 'input' },
    ligandName: { type: 'i32', length: S.pairs, role: 'input' },
    receptorName: { type: 'i32', length: S.pairs, role: 'input' },
    // The row each place of the table is.
    placed: { type: 'u32', length: S.rows, role: 'state' },
    order: { type: 'u32', length: ascendingOrderScratch(S.rows).order, role: 'scratch' },
    keys: { type: 'u32', length: ascendingOrderScratch(S.rows).keys, role: 'scratch' },
    ...Object.fromEntries(COLUMNS.map(({ name, laid, type }) => [laid, { type, length: lengthOf(S, name), role: 'state' }])),
    ...Object.fromEntries(COLUMNS.map(({ name, laid, type }) => [name, { type, length: lengthOf(S, name), role: 'output', over: laid }])),
  }),

  phases: {
    order: {
      units: () => 1,
      scratch: ['order', 'keys'],
      sends: (S, b) => b.placed,
      writes: (S, a, u, P, into) => into.write('placed', 0, S.rows),
      run(c) {
        const { S, v } = c;
        ascendingOrderInto(v.combined, 0, S.rows, v.order, v.keys);
        for (let place = 0; place < S.rows; place++) v.placed[place] = v.order[place];
      },
    },
    lay: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => COLUMNS.reduce((bytes, { laid }) => bytes + b[laid], 0),
      writes: (S, a, u, P, into) => {
        const to = Math.min(S.rows, (u + 1) * ROWS_A_UNIT);
        for (let at = 0; at < COLUMNS.length; at++) if (lengthOf(S, COLUMNS[at].name) > 0) into.write(COLUMNS[at].laid, u * ROWS_A_UNIT, to);
      },
      run(c, u) {
        const { S, v } = c;
        const to = Math.min(S.rows, (u + 1) * ROWS_A_UNIT);
        for (let at = 0; at < COLUMNS.length; at++) {
          const { name, laid, value } = COLUMNS[at];
          if (lengthOf(S, name) === 0) continue;
          const column = v[laid];
          for (let place = u * ROWS_A_UNIT; place < to; place++) column[place] = value(v, S, v.placed[place]);
        }
      },
    },
  },

  *plan(S) {
    yield ['order'];
    yield ['lay'];
    return { summary: { rows: S.rows } };
  },

  work: S => [
    { phase: 'order', count: S.rows, calls: 1 },
    { phase: 'lay', count: S.rows, calls: 1 },
  ],
  rates: {
    shared: { order: 40, lay: 1000 },
    handed: { order: 40, lay: 2000 },
  },

  examples: [
    {
      name: 'more rows than a unit, ranks shared by many',
      params: { types: 4, shuffles: 100 },
      inputs: rng => exampleRows(rng, { rows: 5001, types: 4, genes: 12, pairs: 30, shuffles: 100 }),
    },
    {
      name: 'without shuffles, scores that are no number',
      params: { types: 2, shuffles: 0 },
      inputs: rng => {
        const inputs = exampleRows(rng, { rows: 40, types: 2, genes: 5, pairs: 9, shuffles: 0 });
        for (let row = 0; row < 40; row += 3) inputs.scores[5 * 40 + row] = NaN;
        return inputs;
      },
    },
    {
      name: 'no row',
      params: { types: 3, shuffles: 10 },
      inputs: rng => exampleRows(rng, { rows: 0, types: 3, genes: 4, pairs: 5, shuffles: 10 }),
    },
  ],
});

/** Example inputs: `rows` rows of any types, pairs and genes, their combined ranks of few values. */
function exampleRows(rng, { rows, types, genes, pairs, shuffles }) {
  const draw = (length, most) => Int32Array.from({ length }, () => rng.below(most));
  const size = Int32Array.from({ length: types }, () => 5 + rng.below(30));
  const cells = Int32Array.from({ length: genes * types }, (_, at) => rng.below(size[at % types] + 1));
  return {
    sourceType: draw(rows, types), targetType: draw(rows, types), pair: draw(rows, pairs), ligandAt: draw(rows, genes), receptorAt: draw(rows, genes),
    scores: Float64Array.from({ length: ROW_SCORES.length * rows }, () => rng.unit() - 0.25),
    hits: draw(shuffles > 0 ? rows : 0, shuffles + 1),
    combined: Float64Array.from({ length: 2 * rows }, () => rng.below(200) / 200),
    sum: Float64Array.from(cells, count => count * (0.5 + rng.unit())),
    cells, size,
    categoryOf: Int32Array.from({ length: types }, (_, type) => 2 * type + 1),
    ligandName: draw(pairs, 6), receptorName: draw(pairs, 7),
  };
}
