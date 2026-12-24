/**
 * @fileoverview The numbers of the method `liana`: which ligands and
 * receptors the cell types express together, and how strong and how
 * particular each is, as LIANA's `mt.rank_aggregate` (2.1.2). A run is a
 * chain in two parts:
 *
 * 1. each cell's total where the values are normalized by totals summed
 *    over the matrix (`matrix-totals`), one pass over the whole matrix for
 *    the sums of every gene of the list in each type and the mean of all
 *    values (`type-sums`), and which rows the table has
 *    (`interaction-rows`);
 * 2. the rows and their scores (`interaction-scores`), the shuffles of the
 *    types over the cells and how often each row's mean is reached
 *    (`shuffle-starts`, `label-shuffles`, passes over the list's genes
 *    alone), the two combined ranks (`rank-aggregate`), and the table in
 *    its order (`interaction-table`).
 *
 * How many rows there are is known once the first part ran, and is a few in
 * a hundred of every pair in every two types, so the second is laid out at
 * one row, the least there is a table of, and made at the rows found
 * (`chain.js` `second`, `least`): its shuffles, most of its work, take what
 * they take whatever the rows are. A pass by genes and one by cells read the matrix
 * by the same rules, so the table is the same whichever the file is read by.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:liana`): a change here makes every kept result of the method
 * again. Its words are in `../methods/liana.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`, what
 * `libraries` does in `../library-inputs.js`.
 *
 * - **The cell types** are the categories of the field with `min_cells`
 *   cells or more among the run's (`sizedBy`), in the field's order; the
 *   others' cells count in no type and in no shuffle, but in which genes any
 *   cell has, as LIANA drops its empty genes before its small types.
 * - **The pairs** are the file's, laid over the matrix's genes: a pair with
 *   a gene the data lacks is left out, and of two pairs that are the same
 *   genes of the data the first counts. A ligand or a receptor is named by
 *   the data's names of its genes, joined by `_` in the file's order.
 * - **Refused**: fewer than two cell types, no pair of the file in the data,
 *   a value that is no number, a value below zero (scaled data, whose zero
 *   says nothing), and no pair expressed by enough of the cells.
 * - **What it writes**: `uns['<name>']`, LIANA's table with its columns, and
 *   `uns['<name>_params']`, the parameters and the list with its version,
 *   terms and genes found.
 *
 * @module app/compute/kernels/liana
 */

import { partsOfPartner } from '../../../data/library/ligand-receptor.js';
import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { MAGNITUDES, ROW_SCORES } from '../../../numerics/interaction-scores.js';
import { INTERACTION_ROWS } from '../../../numerics/programs/interaction-rows.js';
import { INTERACTION_SCORES } from '../../../numerics/programs/interaction-scores.js';
import { INTERACTION_TABLE, tableColumns } from '../../../numerics/programs/interaction-table.js';
import { LABEL_SHUFFLES } from '../../../numerics/programs/label-shuffles.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { RANK_AGGREGATE } from '../../../numerics/programs/rank-aggregate.js';
import { SHUFFLE_STARTS } from '../../../numerics/programs/shuffle-starts.js';
import { TYPE_FACTS, TYPE_SUMS } from '../../../numerics/programs/type-sums.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { batchesIn } from './batches.js';
import { totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { scoreValues, storedTotals, summedTotals } from './scores.js';

/** The option that names the cell types, and the input that reads them. */
const TYPES = 'groupby';

/** The option that names the pairs, and the input that reads them. */
const RESOURCE = 'resource';

/** What sizing a run takes a cell on the page before this page measured one: the field's codes read and counted. */
const SIZING_CELL_NS = 7;

/** The combined ranks: `rank-aggregate.js` counts the magnitudes in the first, the others and the shuffles in the second. */
const RANKS = 2;

/** The table's columns by how each is written: places among the cell types, places among texts, or numbers. */
const LABELS = Object.freeze(['source', 'target']);
const TEXTS = Object.freeze({ ligand_complex: 'ligands', receptor_complex: 'receptors', ligand: 'genes', receptor: 'genes' });

/**
 * The cell types of a run: the categories with `min_cells` cells or more,
 * each by its place among the field's categories, and the most cells they
 * hold on the cells the chain is laid out on. Before the field's codes were
 * read (a price), every category and every cell.
 *
 * @param {{min_cells: number}} params
 * @param {{cells: number, sizedCells?: number, labelings: Record<string, {categories: number}>, sized?: {types: import('./batches.js').BatchesHeld}|null}} shape
 * @returns {{categoryOf: Int32Array, typeOfCode: Int32Array, typed: number}}
 */
function typesOf({ min_cells: least }, { cells, sizedCells = cells, labelings, sized = null }) {
  const { categories } = labelings[TYPES];
  if (sized === null) {
    const every = Int32Array.from({ length: categories }, (_, code) => code);
    return { categoryOf: every, typeOfCode: every, typed: cells };
  }
  const kept = sized.types.batches.filter(type => type.cells >= least);
  const typeOfCode = new Int32Array(categories).fill(-1);
  kept.forEach(({ code }, type) => {
    typeOfCode[code] = type;
  });
  const typed = kept.reduce((sum, type) => sum + type.cells, 0);
  return { categoryOf: Int32Array.from(kept, ({ code }) => code), typeOfCode, typed: Math.min(cells, Math.ceil((typed * cells) / sizedCells)) };
}

/** Each of `texts` once, and by element its place among them. */
function placesAmong(texts) {
  const placeOf = new Map();
  const places = Int32Array.from(texts, text => {
    if (!placeOf.has(text)) placeOf.set(text, placeOf.size);
    return placeOf.get(text);
  });
  return { places, texts: [...placeOf.keys()] };
}

export const LIANA_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, TYPE_SUMS, INTERACTION_ROWS, INTERACTION_SCORES, SHUFFLE_STARTS, LABEL_SHUFFLES, RANK_AGGREGATE, INTERACTION_TABLE]),

  libraries: Object.freeze({
    [RESOURCE]: Object.freeze({
      orthologs: true,
      selects: true,

      /** @param {import('../../../data/library/ligand-receptor.js').LigandReceptorPairs} data */
      genes: ({ ligand, receptor }) => [...ligand, ...receptor].flatMap(partsOfPartner),

      /** @type {import('../library-inputs.js').LibraryReading['place']} */
      place({ data: { ligand, receptor }, positionOf, names }) {
        /** The genes of a partner in the data, each once, in the file's order; null where the data lacks one. */
        const genesOf = partner => {
          const at = partsOfPartner(partner).map(part => positionOf.get(part));
          return at.includes(undefined) ? null : [...new Set(at)];
        };
        const seen = new Set();
        /** @type {number[][]} */
        const partners = [];
        ligand.forEach((left, row) => {
          const pair = [genesOf(left), genesOf(receptor[row])];
          if (pair.includes(null)) return;
          // The parts of a complex are the same complex in any order.
          const key = pair.map(genes => [...genes].sort((a, b) => a - b).join('_')).join(' ');
          if (seen.has(key)) return;
          seen.add(key);
          partners.push(...pair);
        });
        if (partners.length === 0) throw new KernelRefusal('liana-no-pair', { pairs: ligand.length });
        const positions = Int32Array.from(new Set(partners.flat())).sort();
        const slotOf = new Map(Array.from(positions, (position, slot) => [position, slot]));
        const partStart = new Int32Array(partners.length + 1);
        partners.forEach((genes, side) => {
          partStart[side + 1] = partStart[side] + genes.length;
        });
        const named = side => placesAmong(partners.filter((_, at) => at % 2 === side).map(genes => genes.map(position => names[position]).join('_')));
        const ligands = named(0);
        const receptors = named(1);
        return {
          positions,
          parts: {
            genes: positions, partStart, parts: Int32Array.from(partners.flat(), position => slotOf.get(position)),
            ligandName: ligands.places, receptorName: receptors.places,
          },
          sizes: { genes: positions.length, pairs: partners.length / 2, members: partStart[partners.length] },
          said: { ligands: ligands.texts, receptors: receptors.texts, genes: Array.from(positions, position => names[position]), pairs: ligand.length, used: partners.length / 2 },
        };
      },

      most: ({ counts, genes }) => ({ genes: Math.min(counts.genes, genes), pairs: counts.pairs, members: counts.members }),
    }),
  }),

  /**
   * The cells of each cell type among the run's, read of the field's codes: which types are taken, and how many cells the
   * shuffles place.
   */
  sizedBy: Object.freeze({
    roles: Object.freeze([TYPES]),
    /**
     * @param {Object} shape
     * @param {Record<string, Int32Array>} read - In the scope's order
     * @param {Record<string, string[]>} names - The field's categories
     */
    *sizes(shape, read, names) {
      return { types: yield* batchesIn(read[TYPES], names[TYPES]) };
    },
    measured: () => ({ series: 'types', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{expr_prop: number, min_cells: number, n_perms: number|null, seed: number, values: string}} params - The method's options
   * @param {{expression: {holdsCounts: boolean|null}, target_sum?: number, totals?: {source: string, key?: string}}} shape
   * @returns {{params: Object, seed: number|null, columns: {}}} `seed` null without shuffles: nothing is drawn
   */
  resolve(params, shape) {
    const { expr_prop, min_cells, n_perms } = params;
    return { params: { expr_prop, min_cells, n_perms, ...scoreValues(params.values, shape) }, seed: n_perms === null ? null : params.seed, columns: {} };
  },

  /**
   * @param {{params: Object, seed: number|null}} resolved
   * @param {{cells: number, sizedCells?: number, labelings: Record<string, {categories: number}>, libraries: Record<string, {genes: number, pairs: number, members: number}>,
   *   sized?: {types: import('./batches.js').BatchesHeld}|null}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const { genes, pairs, members } = shape.libraries[RESOURCE];
    const { categoryOf, typeOfCode, typed } = typesOf(params, shape);
    const types = categoryOf.length;
    const labels = typeOfCode.length;
    if (types < 2) throw new KernelRefusal('liana-one-type', { types, least: params.min_cells });
    const summed = summedTotals(params);
    const shuffled = params.n_perms !== null;
    const read = { values: params.values, ...(targetSumOf(params) === undefined ? {} : { targetSum: targetSumOf(params) }) };
    /** Where a step that reads the matrix takes the cells' totals: of the step that sums them, or an obs field's, or none. */
    const totals = summed ? { lengths: {}, links: { totals: { step: 0, output: 'total' } } } : { lengths: { totals: storedTotals(params) ? shape.cells : 0 }, links: {} };
    const sums = summed ? 1 : 0;
    const found = sums + 1;
    const scored = found + 1;
    const shuffles = scored + 2;
    const ranked = shuffled ? shuffles + 1 : scored + 1;
    const table = ranked + 1;
    const links = (step, ...names) => Object.fromEntries(names.map(name => [name, { step, output: name }]));
    // Which rank each column counts in, and that the largest score is its strongest; of the shuffles that reach a row, the fewest.
    const rankOf = Int32Array.of(...ROW_SCORES.map((_, score) => (score < MAGNITUDES ? 0 : 1)), ...(shuffled ? [1] : []));
    const largest = Int32Array.from(rankOf, (_, column) => (column < ROW_SCORES.length ? 1 : 0));
    const steps = [
      ...(summed ? [totalsStep(params.totals)] : []),
      { program: TYPE_SUMS, params: { types, ...read }, inputLengths: { ...totals.lengths, codes: shape.cells, typeOfCode: labels, genes }, links: totals.links, streams: { X: { matrix: 'matrix', order: 'scopeRow' } } },
      { program: INTERACTION_ROWS, params: { types, least: params.expr_prop }, inputLengths: { partStart: 2 * pairs + 1, parts: members }, links: links(sums, 'sum', 'cells', 'given', 'size') },
      // Laid out at the least rows a table has: the first part says how many there are.
      { program: INTERACTION_SCORES, params: { types, rows: 1 }, inputLengths: {}, links: { ...links(found, 'ligand', 'receptor', 'rowStart'), ...links(sums, 'sum', 'raised', 'squares', 'size', 'facts') } },
      ...(shuffled ? [
        { program: SHUFFLE_STARTS, params: { n: typed, shuffles: params.n_perms, seed: resolved.seed }, inputLengths: {}, links: {} },
        {
          program: LABEL_SHUFFLES, params: { types, typed, ...read }, inputLengths: { ...totals.lengths, codes: shape.cells, typeOfCode: labels },
          links: {
            ...totals.links, ...links(scored + 1, 'starts'), ...links(sums, 'sum'), ...links(scored, 'source', 'target'),
            ligand: { step: scored, output: 'ligandAt' }, receptor: { step: scored, output: 'receptorAt' },
          },
          streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: RESOURCE } },
        },
      ] : []),
      {
        program: RANK_AGGREGATE, params: { ranks: RANKS }, inputLengths: { largest: largest.length, rankOf: rankOf.length, ...(shuffled ? {} : { counts: 0 }) },
        links: { ...links(scored, 'scores'), ...(shuffled ? { counts: { step: shuffles, output: 'hits' } } : {}) },
      },
      {
        program: INTERACTION_TABLE, params: { types, shuffles: params.n_perms ?? 0 }, inputLengths: { categoryOf: types, ligandName: pairs, receptorName: pairs, ...(shuffled ? {} : { hits: 0 }) },
        links: {
          sourceType: { step: scored, output: 'source' }, targetType: { step: scored, output: 'target' }, ...links(scored, 'pair', 'ligandAt', 'receptorAt', 'scores'),
          ...(shuffled ? links(shuffles, 'hits') : {}), ...links(ranked, 'combined'), ...links(sums, 'sum', 'cells', 'size'),
        },
      },
    ];
    const reading = [sums, ...(shuffled ? [shuffles] : [])];
    return {
      steps,
      part: scored,
      second: { least: true, inputs: [], make: ({ facts, rowStart }) => ({ params: { [scored]: { types, rows: rowsFound(facts, rowStart, params) } } }) },
      given: [
        ...reading.map(step => ({ step, input: 'typeOfCode', values: typeOfCode })),
        { step: ranked, input: 'largest', values: largest },
        { step: ranked, input: 'rankOf', values: rankOf },
        { step: table, input: 'categoryOf', values: categoryOf },
      ],
      takes: {
        [TYPES]: reading.map(step => ({ step, parts: { codes: 'codes' }, optional: {} })),
        [RESOURCE]: [
          { step: sums, parts: { genes: 'genes' }, optional: {} },
          { step: found, parts: { partStart: 'partStart', parts: 'parts' }, optional: {} },
          { step: table, parts: { ligandName: 'ligandName', receptorName: 'receptorName' }, optional: {} },
        ],
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(storedTotals(params) ? { matrix: reading.map(step => ({ step, parts: { totals: 'totals' }, optional: {} })) } : {}),
      },
      gives: { pairs: { step: table, parts: Object.fromEntries(tableColumns(shuffled).map(name => [name, name])) } },
      reads: { facts: { step: sums, output: 'facts' }, rowStart: { step: found, output: 'rowStart' } },
    };
  },

  /**
   * LIANA's table, its cell types as places among the field's categories and its names as places among the texts, and
   * what it was made with. The record names no cell type: a type renamed later is renamed in the table alone.
   *
   * @param {{resolved: {params: Object, seed: number|null}, inputs: Record<string, {key: string}>, arrays: Record<string, Record<string, any>>,
   *   filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, inputs, arrays, filled }) {
    const { file, pairs, used, ...texts } = filled[RESOURCE].partStart;
    const { params, seed } = resolved;
    return {
      pairs: {
        table: {
          columns: Object.entries(arrays.pairs).map(([name, made]) => {
            if (LABELS.includes(name)) return { name, kind: 'labels', codes: made };
            return Object.hasOwn(TEXTS, name) ? { name, kind: 'text', codes: made, texts: texts[TEXTS[name]] } : { name, kind: 'numbers', values: made };
          }),
        },
      },
      record: {
        value: {
          params: { method: 'rank_aggregate', [TYPES]: inputs[TYPES].key, ...params, seed },
          resource: { ...file, pairs, pairs_in_data: used },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: {types: import('./batches.js').BatchesHeld}}, summaries: Array<Record<string, number>>,
   *   read: {facts: Float64Array}, filled: Record<string, Record<string, any>>}} made
   */
  summary({ resolved, shape, summaries, read, filled }) {
    const { found, pairs, used } = filled[RESOURCE].partStart;
    const { batches } = shape.sized.types;
    const kept = batches.filter(({ cells }) => cells >= resolved.params.min_cells).length;
    return {
      interactions: summaries[summaries.length - 1].rows,
      types: kept,
      types_left_out: batches.length - kept,
      cells: read.facts[TYPE_FACTS.indexOf('typed')],
      pairs, pairs_in_data: used,
      list_genes: found.genes, found: found.found, shared: found.shared,
    };
  },

  examples: Object.freeze([
    {
      name: 'log-normalised by totals summed from the matrix, complexes, a type of too few cells and cells of none, more shuffles than a batch',
      params: { n_perms: 70, min_cells: 5 },
      run: rng => exampleRun(rng, { rows: 170, genes: 40 }),
    },
    {
      name: 'normalised by stored totals, no shuffles',
      params: { n_perms: null, values: 'normalized' },
      run: rng => exampleRun(rng, { rows: 120, genes: 36, totals: true }),
    },
    {
      name: 'the values as stored, every pair a cell has, one shuffle',
      params: { n_perms: 1, expr_prop: 0, values: 'stored', seed: 7 },
      run: rng => exampleRun(rng, { rows: 110, genes: 30 }),
    },
  ]),
});

/**
 * The rows the first part found, or why there is no table to make: values
 * that are no numbers or lie below zero, no pair expressed by enough cells.
 *
 * @param {Float64Array} facts - `TYPE_FACTS`
 * @param {Float64Array} rowStart
 * @param {{expr_prop: number}} params
 */
function rowsFound(facts, rowStart, { expr_prop: share }) {
  const fact = name => facts[TYPE_FACTS.indexOf(name)];
  if (fact('nonFinite') > 0) throw new KernelRefusal('matrix-not-finite', { count: fact('nonFinite') });
  if (fact('negative') > 0) throw new KernelRefusal('liana-negative', { count: fact('negative') });
  const rows = rowStart[rowStart.length - 1];
  if (rows === 0) throw new KernelRefusal('liana-no-row', { share });
  return rows;
}

/**
 * An example's shape and inputs: a matrix of counts with one gene no cell
 * holds; cells of four types, the third of three cells, and some of none;
 * and a file of pairs of genes and complexes, laid over the matrix's genes
 * as a plan lays it.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, totals?: boolean}} of
 */
function exampleRun(rng, { rows, genes, totals = false }) {
  const names = Array.from({ length: genes }, (_, gene) => `g${gene}`);
  const matrix = exampleCounts(rng, { rows, genes, density: 0.3, dropGenes: [4] });
  const categories = ['A', 'B', 'C', 'D'];
  const codes = Int32Array.from({ length: rows }, (_, row) => (row % 11 === 3 ? -1 : row === 0 || row === 20 || row === 40 ? 2 : [0, 1, 3][rng.below(3)]));
  const partner = () => Array.from({ length: rng.below(3) === 0 ? 2 : 1 }, () => names[rng.below(genes)]).join('_');
  const data = { ligand: Array.from({ length: 24 }, partner), receptor: Array.from({ length: 24 }, partner) };
  const { parts, sizes, said, positions } = LIANA_KERNEL.libraries[RESOURCE].place({ data, positionOf: new Map(names.map((name, at) => [name, at])), genes, names }, {});
  const answers = { ...said, file: { name: 'Example pairs' }, found: { genes: positions.length, found: positions.length, shared: 0 } };
  return {
    shape: {
      cells: rows, target_sum: 1e4, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' },
      expression: { genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      labelings: { [TYPES]: { key: 'cell_type', categories: categories.length } },
      libraries: { [RESOURCE]: sizes },
      sized: { types: sizedNow(batchesIn(codes, categories)) },
    },
    inputs: {
      matrix: { key: null, parts: totals ? { matrix, totals: Float64Array.from({ length: rows }, (_, row) => 1 + matrix.byRows.indptr[row + 1] - matrix.byRows.indptr[row]) } : { matrix } },
      [TYPES]: { key: 'cell_type', parts: { codes }, answers: { codes: { categories } } },
      [RESOURCE]: { key: null, parts: { ...parts, positions }, answers: Object.fromEntries(Object.keys(parts).map(part => [part, answers])) },
    },
  };
}

/** What a sizing in steps makes, made at once. */
function sizedNow(steps) {
  for (;;) {
    const { value, done } = steps.next();
    if (done) return value;
  }
}
