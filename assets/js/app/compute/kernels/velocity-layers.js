/**
 * @fileoverview What the methods that read a cell's velocity say alike
 * (`velocity.js`, `velocity-fates.js`): the two layers of counts, the steps
 * from them to each gene's degradation ratio, what those steps refuse and
 * what a run says of them.
 *
 * The steps, wherever a chain puts them:
 *
 * - each cell's total of each layer, over every gene (`matrix-totals.js`);
 * - the selected genes of each layer, kept as rows in the chain's order of
 *   the cells, each cell scaled to the layer's median total
 *   (`layer-rows.js`);
 * - each gene's ratio from its counts averaged over a cell and its
 *   neighbors, and which genes follow the model (`velocity-ratios.js`).
 *
 * The two layers are the matrix a method reads and the one read beside it
 * (`matrix`, `unspliced`), at the genes of one selection.
 *
 * @module app/compute/kernels/velocity-layers
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { inMemoryMatrix } from '../../../numerics/pass/blocks.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { LAYER_ROWS } from '../../../numerics/programs/layer-rows.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { VELOCITY_RATIOS } from '../../../numerics/programs/velocity-ratios.js';
import { camelJoined } from '../../../utils/text-case.js';

/** The programs of the steps. */
export const RATIO_PROGRAMS = Object.freeze([MATRIX_TOTALS, LAYER_ROWS, VELOCITY_RATIOS]);

/** The model that reads the second moments too, by the choice a recipe records. */
export const STOCHASTIC = 'stochastic';

/** The least ratio of a velocity gene: scVelo's `min_ratio`. */
const RATIO_LEAST = 0.01;

/** The fewest genes that say a direction: the cosines are of values less their mean. */
const GENES_LEAST = 2;

/** The two layers, by the input that reads each, what its rows are named in the programs and the output of its cells' totals. */
export const LAYERS = Object.freeze([{ role: 'matrix', rows: 's', counts: 'spliced_counts' }, { role: 'unspliced', rows: 'u', counts: 'unspliced_counts' }]);

/** Refuses a selection of too few genes to say a direction. */
export function requireGenes(shape) {
  if (shape.genesSelected < GENES_LEAST) throw new KernelRefusal('no-genes', { genes: shape.genesSelected });
}

/** The lengths of both layers' rows of `n` cells before a value is read, for a program's own check of its parameters. */
export const layerLengths = n => Object.fromEntries(LAYERS.flatMap(({ rows: r }) => [[`${r}From`, n], [`${r}Count`, n], [`${r}Gene`, 0], [`${r}Value`, 0]]));

/** The steps of each layer's totals, the spliced layer's first. */
export const totalSteps = () => LAYERS.map(({ role }) => ({ program: MATRIX_TOTALS, params: {}, inputLengths: { genes: 0 }, links: {}, streams: { X: { matrix: role, order: 'scopeRow' } } }));

/**
 * The steps from the totals to the ratios: each layer's rows, the spliced
 * layer's first, then the ratios.
 *
 * @param {{mode: string, min_r2: number}} params - The recipe's
 * @param {{genesSelected: number, expression: {genes: number}}} shape
 * @param {{totals: ReadonlyArray<number>, order: number, joined: number, rows: ReadonlyArray<number>}} at - Where the
 *   chain holds each step: the totals, the order of the cells, the graph in it, and these rows
 * @returns {{steps: Array<Object>, layers: Record<string, {step: number, output: string}>}} `layers`: the links of a
 *   step that reads the rows
 */
export function ratioSteps(params, shape, at) {
  const layers = Object.fromEntries(LAYERS.flatMap(({ rows: r }, layer) => ['from', 'count', 'gene', 'value'].map(part => [
    camelJoined(r, part), { step: at.rows[layer], output: part },
  ])));
  return {
    steps: [
      ...LAYERS.map(({ role }, layer) => ({
        program: LAYER_ROWS, params: {}, inputLengths: {},
        links: { total: { step: at.totals[layer], output: 'total' }, inv: { step: at.order, output: 'inv' } },
        streams: { X: { matrix: role, order: 'scopeRow', genes: 'genes' } },
      })),
      {
        program: VELOCITY_RATIOS,
        params: { axis: shape.expression.genes, stochastic: params.mode === STOCHASTIC ? 1 : 0, minR2: params.min_r2, minRatio: RATIO_LEAST },
        inputLengths: { genes: shape.genesSelected },
        links: { rowStart: { step: at.joined, output: 'rowStart' }, column: { step: at.joined, output: 'column' }, ...layers },
      },
    ],
    layers,
  };
}

/**
 * What the steps say of a run: the genes fitted and those that follow the
 * model, and the share of the molecules counted that are unspliced, over
 * every gene.
 *
 * @param {{genesSelected: number}} shape
 * @param {Array<Record<string, number>>} summaries - The chain's, a step each
 * @param {{totals: ReadonlyArray<number>, ratios: number}} at
 */
export function ratioSummary(shape, summaries, { totals, ratios }) {
  const [spliced, unspliced] = totals.map(step => summaries[step].total);
  const { genes, lowered, least } = summaries[ratios];
  return {
    genes: shape.genesSelected,
    velocity_genes: genes,
    unspliced: spliced + unspliced > 0 ? unspliced / (spliced + unspliced) : 0,
    r2_least: least,
    lowered: lowered === 1,
  };
}

/**
 * What the steps read that says no direction, refused before anything is
 * made of the ratios: a layer with values under 0, or too few genes that
 * follow the model. A step not yet run says nothing.
 *
 * @param {Array<Record<string, number>|undefined>} summaries
 * @param {{rows: ReadonlyArray<number>, ratios: number}} at
 */
export function refuseRatios(summaries, { rows, ratios }) {
  LAYERS.forEach(({ role }, layer) => {
    const negative = summaries[rows[layer]]?.negative ?? 0;
    if (negative > 0) throw new KernelRefusal('negative', { layer: role, count: negative });
  });
  const genes = summaries[ratios]?.genes ?? GENES_LEAST;
  if (genes < GENES_LEAST) throw new KernelRefusal('no-velocity-genes', { genes });
}

/** How far ahead of its spliced counts a gene's unspliced ones are in an example, as a share of the way its cells go. */
const EXAMPLE_AHEAD = 0.06;

/** The groups of an example's cells, along the way they go. */
const EXAMPLE_GROUPS = 8;

/**
 * An example's counts of one layer: each gene rises and falls about its own
 * place on a way the groups of cells go along, `ahead` of it, `most` counts
 * at its height and noise beside; of the layer ahead, some genes follow no
 * way at all.
 */
function exampleLayer(rng, { cells, genes, ahead, most }) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < cells; cell++) {
    const place = ((cell % EXAMPLE_GROUPS) + cell / cells) / EXAMPLE_GROUPS;
    for (let gene = 0; gene < genes; gene++) {
      const at = ahead > 0 && gene % 6 === 1 ? rng.unit() : place + ahead;
      const value = Math.floor(most * Math.max(0, 1 - 2 * Math.abs(at - ((gene * 7) % genes) / genes)) + 1.6 * rng.unit());
      if (value === 0) continue;
      indices.push(gene);
      data.push(value);
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr, indices, data });
}

/**
 * An example's shape and inputs, those every method of a velocity reads:
 * counts of both layers, the unspliced ahead of the spliced, every gene but
 * each fifth selected, and a graph.
 *
 * @param {any} rng
 * @param {{cells: number, genes: number, alone: number}} of - `alone`: the cells of no neighbor
 */
export function exampleCounts(rng, { cells, genes, alone }) {
  const spliced = exampleLayer(rng, { cells, genes, ahead: 0, most: 9 });
  const unspliced = exampleLayer(rng, { cells, genes, ahead: EXAMPLE_AHEAD, most: 5 });
  const graph = exampleGraph(rng, { n: cells, groups: EXAMPLE_GROUPS, degree: 5, alone });
  const positions = Int32Array.from({ length: genes }, (_, gene) => gene).filter(gene => gene % 5 !== 3);
  const facts = matrix => ({ genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' });
  return {
    shape: { cells, genesSelected: positions.length, entriesMost: graph.indices.length, expression: facts(spliced), beside: { unspliced: facts(unspliced) } },
    inputs: {
      matrix: { key: 'spliced', parts: { matrix: spliced } },
      unspliced: { key: 'unspliced', parts: { matrix: unspliced } },
      genes: { key: 'highly_variable', parts: { positions } },
      graph: { key: 'connectivities', parts: { indptr: graph.indptr, indices: graph.indices, data: graph.data } },
    },
  };
}

/** The group of each of an example's cells, along the way they go. */
export const exampleGroups = cells => Int32Array.from({ length: cells }, (_, cell) => cell % EXAMPLE_GROUPS);
