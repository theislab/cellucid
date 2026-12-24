/**
 * @fileoverview The numbers of the method `copy-number`: the copy number of
 * each cell along the genome, inferred from its expression against that of
 * normal cells, as infercnvpy's `tl.infercnv` (inferCNV's approach). A run
 * is one chain: each cell's total where the values are normalized by totals
 * summed over the matrix (`numerics/programs/matrix-totals.js`), each gene's
 * mean in every normal type (`type-sums.js`), and the windows of genes along
 * the genome with what is kept of them (`genome-windows.js`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:copy-number`): a change here makes every kept result of the
 * method again. Its words are in `../methods/copy-number.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`, what `libraries` does in `../library-inputs.js`.
 *
 * - **The normal cells** are categories of one field, a type each
 *   (`shape.categories`): a gene's change is measured from the range of its
 *   means over them. The other cells of the field are one more type, whose
 *   means say only how high a gene is expressed.
 * - **The genes** are the matrix's, each looked up in the file of positions
 *   and ordered by its start on its chromosome, those of one start in the
 *   matrix's order. The sex chromosomes are left out unless asked for.
 * - **What it writes**: `obs['<name>_score']`, the mean magnitude of a
 *   cell's windows; `obsm['<name>_arms']`, their mean on each chromosome
 *   arm; `obsm['X_<name>_pca']`, their components, which a neighbor graph of
 *   the copy number is made of; `uns['<name>']`, the windows with the mean of
 *   every category of the rows' field; and `uns['<name>_params']`, the
 *   parameters, the positions with their version and genes found, and the
 *   quiet band.
 *
 * @module app/compute/kernels/copy-number
 */

import { genesOfPositions, rowOfPosition } from '../../../data/library/gene-positions.js';
import { windowsAlong } from '../../../numerics/genome-windows.js';
import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { GENOME_WINDOWS } from '../../../numerics/programs/genome-windows.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { TYPE_SUMS } from '../../../numerics/programs/type-sums.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { chosenRecipe } from './labeling.js';
import { scoreValues, storedTotals, summedTotals } from './scores.js';

/** The options that name the normal cells, the rows of the windows' means, and the genes' positions; each its input's role. */
const NORMAL = 'reference';
const ROWS = 'groupby';
const POSITIONS = 'positions';

/** The chromosomes whose copies differ between the sexes, by the names assemblies give them. */
const SEX_CHROMOSOMES = new Set(['X', 'Y']);

/** The parts of the positions the last step takes, one a gene in the genome's order but `genes`. */
const PLACED = Object.freeze(['genes', 'order', 'chromosome', 'arm', 'start', 'end']);

/** Chromosomes in their usual order: by number, then those of letters. */
const inOrder = new Intl.Collator('en', { numeric: true });

/** Each of `texts` once, in the order `compare` gives them or as they come, and every element's place among them. */
function placesAmong(texts, compare = undefined) {
  const names = [...new Set(texts)];
  if (compare !== undefined) names.sort(compare);
  const placeOf = new Map(names.map((name, at) => [name, at]));
  return { names, at: Int32Array.from(texts, text => /** @type {number} */ (placeOf.get(text))) };
}

/**
 * The type of each code of the normal cells' field, as the plan placed the
 * types named on it: the normal ones first in the field's order, and one
 * more for every other.
 *
 * @param {{codes: number[], all: string[]}} placed - `shape.categories`
 */
function typesOf({ codes: named, all }) {
  const codes = [...named].sort((a, b) => a - b);
  const typeOfCode = new Int32Array(all.length).fill(codes.length);
  codes.forEach((code, type) => {
    typeOfCode[code] = type;
  });
  return { typeOfCode, normals: codes.length };
}

/** The components a recipe asks for: 0 for none. */
const componentsOf = params => params.n_comps ?? 0;

/**
 * What the windows of a part's cells may take: half of what the results
 * leave of the room, the rest being the stream's and what the run holds
 * beside it. No number depends on it.
 */
const windowsRoom = (room, results) => (room === undefined ? Number.MAX_SAFE_INTEGER : Math.max(1, Math.floor((room - results) / 2)));

/** The normal types of the examples. */
const EXAMPLE_NORMAL = Object.freeze({ field: 'cell_type', categories: Object.freeze(['B', 'T', 'myeloid']) });

export const COPY_NUMBER_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, TYPE_SUMS, GENOME_WINDOWS]),

  // By genes, the windows of the cells are held a part of them at a time.
  takesRoom: true,

  libraries: Object.freeze({
    [POSITIONS]: Object.freeze({
      /** @param {import('../../../data/library/gene-positions.js').GenePositions} data */
      listed: genesOfPositions,

      /** @type {import('../library-inputs.js').LibraryReading['place']} */
      place({ data, listedAs = new Map(), names }, params) {
        /** @type {Array<{gene: number, row: number}>} */
        const placed = [];
        names.forEach((name, gene) => {
          const as = listedAs.get(name);
          if (as === undefined) return;
          const row = rowOfPosition(as);
          if (params.sex_chromosomes === true || !SEX_CHROMOSOMES.has(data.chromosomes[row].toUpperCase())) placed.push({ gene, row });
        });
        if (placed.length === 0) throw new KernelRefusal('copy-number-no-gene', {});
        const chromosomes = placesAmong(placed.map(({ row }) => data.chromosomes[row]), inOrder.compare);
        const arms = placesAmong(placed.map(({ row }) => data.arms[row]), inOrder.compare);
        const order = Int32Array.from(placed.keys()).sort((a, b) => chromosomes.at[a] - chromosomes.at[b]
          || data.starts[placed[a].row] - data.starts[placed[b].row] || a - b);
        const along = of => order.map(at => of[at]);
        const onChromosome = new Int32Array(chromosomes.names.length);
        for (const chromosome of chromosomes.at) onChromosome[chromosome]++;
        return {
          parts: {
            genes: Int32Array.from(placed, ({ gene }) => gene), order, chromosome: along(chromosomes.at), arm: along(arms.at),
            start: Float64Array.from(order, at => data.starts[placed[at].row]), end: Float64Array.from(order, at => data.ends[placed[at].row]),
          },
          sizes: {
            genes: placed.length, chromosomes: chromosomes.names.length, arms: arms.names.length,
            windows: onChromosome.reduce((sum, genes) => sum + windowsAlong(genes, params.window_size, params.step), 0),
          },
          said: { chromosomes: chromosomes.names, arms: arms.names, genes: names.length },
        };
      },

      most: ({ counts, genes }, params) => ({
        genes, chromosomes: counts.chromosomes, arms: counts.arms, windows: Math.floor(genes / params.step) + counts.chromosomes,
      }),
    }),
  }),

  /**
   * @param {{reference?: Object|null, sex_chromosomes: boolean, window_size: number, step: number, min_mean: number, lfc_clip: number,
   *   dynamic_threshold: number|null, n_comps: number|null, values: string}} params - The method's options
   * @param {{cells: number, categories?: {field: string, categories: string[]}|null, expression: {holdsCounts: boolean|null}, target_sum?: number,
   *   totals?: {source: string, key?: string}}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { reference: normal, sex_chromosomes, window_size, step, min_mean, lfc_clip, dynamic_threshold, n_comps } = params;
    return {
      params: {
        // Named before a run: refused at the chain where a plan names none, so the docs' recipe of the defaults resolves.
        reference: chosenRecipe(normal, shape.categories),
        sex_chromosomes, window_size, step, min_mean, lfc_clip, dynamic_threshold, n_comps, ...scoreValues(params.values, shape),
      },
      seed: null, columns: {},
    };
  },

  /** The columns of the components, before they are made. */
  widths: ({ params }, shape) => ({ components: Math.min(componentsOf(params), shape.libraries[POSITIONS].windows, shape.cells) }),

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, categories: {field: string, categories: string[], codes: number[], cells: number[], all: string[]},
   *   labelings: Record<string, {categories: number}>, libraries: Record<string, {genes: number, arms: number, windows: number}>, room?: number}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    if (params.reference === null) throw new KernelRefusal('needs-normal', {});
    const n = shape.cells;
    const { genes, arms, windows } = shape.libraries[POSITIONS];
    const { typeOfCode, normals } = typesOf(shape.categories);
    const groups = Math.max(1, shape.labelings[ROWS].categories);
    const components = componentsOf(params);
    const summed = summedTotals(params);
    const read = { values: params.values, ...(targetSumOf(params) === undefined ? {} : { targetSum: targetSumOf(params) }) };
    const totals = summed ? { lengths: {}, links: { totals: { step: 0, output: 'total' } } } : { lengths: { totals: storedTotals(params) ? n : 0 }, links: {} };
    const sums = summed ? 1 : 0;
    const along = sums + 1;
    const streams = { X: { matrix: 'matrix', order: 'scopeRow' } };
    const types = normals + 1;
    return {
      steps: [
        ...(summed ? [totalsStep(params.totals)] : []),
        { program: TYPE_SUMS, params: { types, ...read }, inputLengths: { ...totals.lengths, codes: n, typeOfCode: typeOfCode.length, genes }, links: totals.links, streams },
        {
          program: GENOME_WINDOWS,
          params: {
            types, normals, groups, armCount: arms, window: params.window_size, step: params.step, windows, least: params.min_mean, most: params.lfc_clip,
            quiet: params.dynamic_threshold ?? 0, components, cells: true, room: windowsRoom(shape.room, n * (1 + arms + components) * Float32Array.BYTES_PER_ELEMENT), ...read,
          },
          inputLengths: {
            ...totals.lengths, codes: n, groupCodes: n, typeOfCode: typeOfCode.length, ...Object.fromEntries(PLACED.map(part => [part, genes])),
          },
          links: { ...totals.links, ...Object.fromEntries(['sum', 'raised', 'size', 'facts'].map(name => [name, { step: sums, output: name }])) },
          streams,
        },
      ],
      given: [sums, along].map(step => ({ step, input: 'typeOfCode', values: typeOfCode })),
      takes: {
        [NORMAL]: [sums, along].map(step => ({ step, parts: { codes: 'codes' }, optional: {} })),
        [ROWS]: { step: along, parts: { codes: 'groupCodes' }, optional: {} },
        [POSITIONS]: [{ step: sums, parts: { genes: 'genes' }, optional: {} }, { step: along, parts: Object.fromEntries(PLACED.map(part => [part, part])), optional: {} }],
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(storedTotals(params) ? { matrix: [sums, along].map(step => ({ step, parts: { totals: 'totals' }, optional: {} })) } : {}),
      },
      gives: {
        score: { step: along, parts: { values: 'score' } },
        arms: { step: along, parts: { values: 'arms' } },
        ...(components > 0 ? { components: { step: along, parts: { values: 'components' } } } : {}),
      },
      reads: Object.fromEntries([
        'armOf', 'windowChromosome', 'windowArm', 'windowGenes', 'windowStart', 'windowEnd', 'groupMeans', 'groupCells',
      ].map(output => [output, { step: along, output }])),
    };
  },

  /**
   * The cells' score, arms and components; the windows' means, a row a
   * category that has cells and a window; and what they were made with. The
   * record names no category: one renamed later is renamed in the table
   * alone.
   *
   * @param {{resolved: {params: Object}, shape: {cells: number}, inputs: Record<string, {key: string}>, arrays: Record<string, Record<string, any>>,
   *   summaries: Array<Record<string, number>>, read: Record<string, any>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, inputs, arrays, summaries, read, filled }) {
    const { file, chromosomes, arms: armNames } = filled[POSITIONS].genes;
    const { windows, genes, normal, centre, width } = summaries[summaries.length - 1];
    const { reference, ...params } = resolved.params;
    const arms = Array.from(read.armOf, arm => armNames[arm]);
    const groups = read.groupCells.length;
    const kept = Array.from(read.groupCells.keys()).filter(group => read.groupCells[group] > 0);
    /** A column of the table: what `of` says of each category's windows. */
    const column = (Type, of) => {
      const values = new Type(kept.length * windows);
      kept.forEach((group, row) => {
        for (let w = 0; w < windows; w++) values[row * windows + w] = of(w, group);
      });
      return values;
    };
    return {
      score: { column: { kind: 'numbers', values: arrays.score.values } },
      arms: { frame: { values: arrays.arms.values, shape: [shape.cells, arms.length], columns: arms } },
      ...(arrays.components === undefined ? {} : { components: { array: { values: arrays.components.values, shape: [shape.cells, arrays.components.values.length / shape.cells] } } }),
      windows: {
        table: {
          columns: [
            { name: 'group', kind: 'labels', codes: column(Int32Array, (_, group) => group) },
            { name: 'chromosome', kind: 'text', codes: column(Int32Array, w => read.windowChromosome[w]), texts: chromosomes },
            { name: 'arm', kind: 'text', codes: column(Int32Array, w => read.windowArm[w]), texts: armNames },
            { name: 'start', kind: 'numbers', values: column(Float64Array, w => read.windowStart[w]) },
            { name: 'end', kind: 'numbers', values: column(Float64Array, w => read.windowEnd[w]) },
            { name: 'genes', kind: 'numbers', values: column(Int32Array, w => read.windowGenes[w]) },
            { name: 'mean', kind: 'numbers', values: column(Float64Array, (w, group) => read.groupMeans[w * groups + group]) },
          ],
        },
      },
      record: {
        value: {
          params: { method: 'infercnv', [NORMAL]: reference.field, [ROWS]: inputs[ROWS].key, ...params },
          positions: { ...file },
          n_genes: genes, n_windows: windows, n_normal: normal, quiet_center: centre, quiet_width: width,
        },
      },
    };
  },

  /**
   * @param {{shape: {categories: {codes: number[]}}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  summary({ shape, summaries, filled }) {
    const { cells, windows, chromosomes, arms, genes, normal } = summaries[summaries.length - 1];
    const { found, genes: all } = filled[POSITIONS].genes;
    return {
      cells, windows, chromosomes, arms, normal_types: shape.categories.codes.length, normal_cells: normal, genes, found: found.found, matrix_genes: all,
    };
  },

  examples: Object.freeze([
    {
      name: 'log-normalised by totals summed from the matrix, three normal types, the cells in parts',
      params: { reference: EXAMPLE_NORMAL, window_size: 6, step: 2, n_comps: 3, values: 'normalized_log1p' },
      run: rng => exampleRun(rng, { rows: 150, genes: 44, room: 2e4 }),
    },
    {
      name: 'normalised by stored totals, a chromosome a window, the sex chromosomes too, no components',
      params: { reference: EXAMPLE_NORMAL, sex_chromosomes: true, n_comps: null, values: 'normalized_log1p' },
      run: rng => exampleRun(rng, { rows: 110, genes: 40, totals: true, sex_chromosomes: true, window_size: 100, step: 10 }),
    },
    {
      name: 'the values as stored, no quiet band, genes of low expression left out',
      params: { reference: EXAMPLE_NORMAL, window_size: 5, step: 1, n_comps: 2, dynamic_threshold: null, min_mean: 2, values: 'stored' },
      run: rng => exampleRun(rng, { rows: 90, genes: 48, window_size: 5, step: 1 }),
    },
  ]),
});

/**
 * An example's shape and inputs: a matrix of counts with one gene no cell
 * holds and every ninth gene of no place, on chromosomes 1, 2, 10 and X, the
 * first of two arms; cells of three normal types, tumor cells, and some of
 * none, their rows the clusters of another field.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, totals?: boolean, sex_chromosomes?: boolean, window_size?: number, step?: number, room?: number}} of
 */
function exampleRun(rng, { rows, genes, totals = false, sex_chromosomes = false, window_size = 6, step = 2, room = undefined }) {
  const names = Array.from({ length: genes }, (_, gene) => `g${gene}`);
  const matrix = exampleCounts(rng, { rows, genes, density: 0.4, dropGenes: [4] });
  const placed = names.filter((_, gene) => gene % 9 !== 8);
  const arms = ['1p', '1q', '2', '10', 'X'];
  const armOf = placed.map((_, at) => arms[(at * 7) % arms.length]);
  const starts = Float64Array.from(placed, () => 1 + rng.below(9e4));
  const data = {
    ids: placed.map(() => ''), symbols: placed, chromosomes: armOf.map(arm => arm.replace(/[pq]$/, '')), arms: armOf,
    starts, ends: starts.map(start => start + 1 + rng.below(4e3)), counts: { genes: placed.length, chromosomes: 4, arms: arms.length },
  };
  const { parts, sizes, said } = COPY_NUMBER_KERNEL.libraries[POSITIONS].place({
    data, positionOf: new Map(), listedAs: new Map(placed.map((name, at) => [name, genesOfPositions(data).names[at]])), genes, names,
  }, { window_size, step, sex_chromosomes });
  const types = ['tumor', 'T', 'B', 'myeloid'];
  const codes = Int32Array.from({ length: rows }, (_, row) => (row % 13 === 7 ? -1 : rng.below(types.length)));
  const clusters = ['0', '1', '2', '3'];
  const answers = { ...said, file: { name: 'Example positions' }, found: { genes: placed.length, found: placed.length, shared: 0 } };
  return {
    shape: {
      cells: rows, target_sum: 1e4, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' },
      expression: { genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      categories: { ...EXAMPLE_NORMAL, codes: [2, 1, 3], cells: [2, 1, 3].map(code => codes.filter(each => each === code).length), all: types },
      labelings: { [ROWS]: { key: 'leiden', categories: clusters.length } },
      libraries: { [POSITIONS]: sizes },
      ...(room === undefined ? {} : { room }),
    },
    inputs: {
      matrix: { key: null, parts: totals ? { matrix, totals: Float64Array.from({ length: rows }, (_, row) => 1 + matrix.byRows.indptr[row + 1] - matrix.byRows.indptr[row]) } : { matrix } },
      [NORMAL]: { key: 'cell_type', parts: { codes }, answers: { codes: { categories: types } } },
      [ROWS]: { key: 'leiden', parts: { codes: Int32Array.from({ length: rows }, (_, row) => (row % 17 === 3 ? -1 : (row * 5) % 3)) }, answers: { codes: { categories: clusters } } },
      [POSITIONS]: { key: null, parts, answers: Object.fromEntries(Object.keys(parts).map(part => [part, answers])) },
    },
  };
}
