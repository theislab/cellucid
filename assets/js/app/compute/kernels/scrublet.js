/**
 * @fileoverview The numbers of the method `scrublet` ("Doublets"): each
 * cell's doublet score and call, sample by sample, as scanpy's
 * `pp.scrublet` with `batch_key` computes them (Wolock, Lopez & Klein
 * 2019), every sample on its own and every sample in the same passes over
 * the matrix.
 *
 * Everything that decides a value a result of this method keeps is here or
 * in the programs it imports: this module and what it imports are the
 * method's code fingerprint (kind `compute:scrublet`). Its words are
 * `../methods/scrublet.js`.
 *
 * The chain, in two parts (`chain.js`, "A second part made from what the
 * first made"):
 *
 * 1. `matrix-totals` over every gene: each cell's total and the genes it
 *    holds a value in.
 * 2. `group-medians`: each sample's median total (scanpy's
 *    `normalize_total` with no target) over its cells of at least
 *    `MIN_GENES` genes (`filter_cells(min_genes=3)`), which are the cells it
 *    scores.
 * 3. `hvg-pass`: each (gene, sample)'s moments of the counts scaled to the
 *    sample's median.
 * 4. `hvg-select`, each sample its own (`combine: 'each'`): seurat's
 *    selection by its cut-offs, over the sample's genes in at least
 *    `MIN_CELLS` of its cells (`filter_genes(min_cells=3)`).
 * 5. `matrix-totals` by sample: each cell's total over its own sample's
 *    genes.
 * 6. `pca-krylov` by sample: each sample's components of its own genes'
 *    counts, normalised to `SIM_TARGET_SUM` over those genes, z-scored as
 *    the options say.
 * 7. `scrublet-scores`: the doublets simulated in each sample's
 *    components, every point's nearest exactly, the scores and each
 *    sample's threshold.
 *
 * Steps 5 to 7 are the second part: which samples are scored, how many
 * cells and genes each holds, and so the groups and sizes of those
 * programs, are known once the first four ran (`second.make`). A sample
 * with fewer than two scored cells, whose doublets cannot be drawn at the
 * ratio asked, or whose selection keeps fewer than two genes, is left out
 * (`samplesScored`): its cells have no score. The price lays the second
 * part out at the most it can be (`boundsOf`): each sample's cells in the
 * scope (`sizedBy`, read from the sample field's codes) and every gene.
 * Both of the second part's passes read every gene of the matrix, each
 * cell's own sample's genes picked out by `member` (a sample's genes are
 * known only once selected, and the pass a run reads is cut before it
 * starts).
 *
 * A sample keeps its own code in the last step, whichever others are left
 * out, so its pairs are drawn alike (`scrublet-scores` keys its draws by
 * the sample's code); the grouped steps number the samples scored only.
 *
 * - `resolve(params, shape)`: the options, the constants of scanpy's
 *   pipeline the recipe records, the seed; refused on a matrix that holds
 *   no counts and at an expected rate of 1 or more.
 * - `elements`: `doublet_score` (float64, scanpy's dtype), `predicted_doublet`
 *   (missing where a cell has no score or its sample no threshold), and
 *   `uns['scrublet']` as scanpy writes it (by sample under `batches` with
 *   `batched_by`; one sample's alone), without `doublet_parents`.
 * - `summary`: cells, scored, samples scored and left out, samples with no
 *   threshold, doublets simulated, cells predicted.
 * - `ended`: a matrix read as counts that held a value that is not one.
 *
 * @module app/compute/kernels/scrublet
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { GROUP_MEDIANS } from '../../../numerics/programs/group-medians.js';
import { HVG_PASS } from '../../../numerics/programs/hvg-pass.js';
import { HVG_SELECT } from '../../../numerics/programs/hvg-select.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { PCA_KRYLOV, groupedKrylovSizes, krylovSizes } from '../../../numerics/programs/pca-krylov.js';
import { SCRUBLET_FACTS, SCRUBLET_SCORES, simulatedOf } from '../../../numerics/programs/scrublet-scores.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { estimatedOf, notCountsOf } from './counts.js';
import { sampleKeysOf } from './facts/scrublet.js';

/** scanpy's `filter_cells(min_genes=3)`: a cell scored holds a value in at least this many genes. */
export const MIN_GENES = 3;
/** scanpy's `filter_genes(min_cells=3)`: a gene a sample selects holds a value in at least this many of its cells. */
const MIN_CELLS = 3;
/** scanpy's `highly_variable_genes` defaults, the seurat flavour selecting by its cut-offs, as Scrublet's pipeline runs it. */
const SELECTION = Object.freeze({ flavor: 'seurat', min_mean: 0.0125, max_mean: 3, min_disp: 0.5, n_bins: 20 });
/** The total observed and simulated profiles are normalised to before the components: scanpy's `normalize_total(target_sum=1e6)`. */
const SIM_TARGET_SUM = 1e6;
/** A sample's components take two cells and two genes: one fewer than each (`krylovSizes`). */
const LEAST_CELLS = 2;
const LEAST_GENES = 2;

/** The steps of the chain, in order; the second part starts at `OWN_TOTALS`. */
const TOTALS = 0;
const MEDIANS = 1;
const PASS = 2;
const SELECT = 3;
const OWN_TOTALS = 4;
const PCA = 5;
const SCORES = 6;

/** Why a sample is left out, by the first rule it fails (`samplesScored`). */
export const LEFT_OUT = Object.freeze({ cells: 'cells', pairs: 'pairs', genes: 'genes' });

/** How many samples a recipe reads: its sample field's categories (the plan reads them first), else one. */
const samplesOf = (resolved, shape) => (resolved.params.batch_key === false ? 1 : Math.max(1, shape.labelings.samples?.categories ?? 1));

/** Whether a sample of `cells` cells draws its doublets at `ratio`: at least one, and no more than its pairs. */
const drawable = (cells, ratio) => {
  const simulated = simulatedOf(cells, ratio);
  return simulated >= 1 && simulated <= cells * cells;
};

/**
 * Which samples are scored, of each sample's cells kept and genes selected:
 * the reason each other one is left out (a sample of no cell is neither),
 * and the samples scored in order.
 *
 * @param {ArrayLike<number>} cells - Each sample's cells of at least `MIN_GENES` genes
 * @param {ArrayLike<number>} genes - Each sample's genes selected
 * @param {number} ratio
 * @returns {{scored: number[], leftOut: Array<{sample: number, why: string}>}}
 */
export function samplesScored(cells, genes, ratio) {
  const scored = [];
  const leftOut = [];
  for (let s = 0; s < cells.length; s++) {
    if (cells[s] === 0) continue;
    if (cells[s] < LEAST_CELLS) leftOut.push({ sample: s, why: LEFT_OUT.cells });
    else if (!drawable(cells[s], ratio)) leftOut.push({ sample: s, why: LEFT_OUT.pairs });
    else if (genes[s] < LEAST_GENES) leftOut.push({ sample: s, why: LEFT_OUT.genes });
    else scored.push(s);
  }
  return { scored, leftOut };
}

/**
 * The most each sample's cells can be in a run of `shape`: its cells in the
 * scope (`sizedBy`), on as many cells as the shape holds; where the plan was
 * not sized (a price of another share, or of a field not here), an equal
 * share of the scope's cells.
 */
function boundsOf(resolved, shape) {
  const S = samplesOf(resolved, shape);
  const sized = shape.sized ?? null;
  if (sized === null || sized.cells.length !== S) return Array.from({ length: S }, () => Math.ceil(shape.cells / S));
  const { sizedCells = shape.cells } = shape;
  return Array.from(sized.cells, cells => Math.ceil((cells * shape.cells) / sizedCells));
}

/** The params of the PCA by sample, of each scored sample's cells and genes. */
const pcaParams = (resolved, cellsOf, genesOf) => ({
  values: 'norm', targetSum: SIM_TARGET_SUM, seed: resolved.seed, zeroCenter: resolved.params.mean_center, scale: resolved.params.normalize_variance,
  estimated: resolved.params.estimated === true,
  ...groupedKrylovSizes({ components: resolved.params.n_prin_comps, cellsOf, genesOf }),
});

/** The params of the scores: each sample by its code, its cells and the columns of its components (none: 0 cells). */
const scoresParams = (resolved, d, groups) => ({
  d, groups, ratio: resolved.params.sim_doublet_ratio, nNeighbors: resolved.params.n_neighbors,
  expectedRate: resolved.params.expected_doublet_rate, seed: resolved.seed, threshold: resolved.params.threshold,
});

/**
 * The second part of a run as its first part made it (`chain.js`
 * `second.make`), of what the method reads of the first part: the samples
 * scored, each cell's place among them (the grouped steps) and its own
 * sample where scored (the scores), each scored sample's genes over every
 * gene of the stream, and each step's params. A read of fewer cells than
 * the run's (a share's, laying out the dataset's every cell at its
 * selection: `price.js` `secondPartOf`) keeps its samples scored and their
 * genes, each sample's cells scaled to the run's.
 */
function secondPart(resolved, shape, read) {
  const n = shape.cells;
  const G = shape.expression.genes;
  const { scored, leftOut } = samplesScored(read.cells, read.selected, resolved.params.sim_doublet_ratio);
  if (scored.length === 0) throw new KernelRefusal('no-samples', { samples: read.cells.length, leftOut: leftOut.length, cells: n });
  const readCells = read.kept.length;
  const cellsOf = readCells === n ? read.cells : Array.from(read.cells, cells => Math.ceil((cells * n) / readCells));
  const U = scored.length;
  const placeOf = new Int32Array(read.cells.length).fill(-1);
  scored.forEach((sample, place) => {
    placeOf[sample] = place;
  });
  const groupOf = new Int32Array(n);
  const sampleOf = new Int32Array(n);
  for (let cell = 0; cell < n; cell++) {
    const sample = read.kept[cell % readCells];
    const place = sample < 0 ? -1 : placeOf[sample];
    groupOf[cell] = place;
    sampleOf[cell] = place < 0 ? -1 : sample;
  }
  // Each gene of the stream (every gene) and each scored sample: its place among the sample's selected genes, or −1.
  const S = read.cells.length;
  const member = new Int32Array(G * U).fill(-1);
  for (let at = 0; at < read.positions.length; at++) {
    const gene = read.positions[at];
    for (let place = 0; place < U; place++) member[gene * U + place] = read.member[at * S + scored[place]];
  }
  const pca = pcaParams(resolved, scored.map(sample => cellsOf[sample]), scored.map(sample => read.selected[sample]));
  const groups = Array.from({ length: S }, (_, sample) => (placeOf[sample] < 0 ? { cells: 0, components: 1 } : { cells: cellsOf[sample], components: pca.groups[placeOf[sample]].k }));
  return {
    params: { [OWN_TOTALS]: { groups: U }, [PCA]: pca, [SCORES]: scoresParams(resolved, pca.k, groups) },
    given: [
      { step: OWN_TOTALS, input: 'groupOf', values: groupOf }, { step: OWN_TOTALS, input: 'member', values: member },
      { step: PCA, input: 'groupOf', values: groupOf }, { step: PCA, input: 'member', values: member },
      { step: SCORES, input: 'groupOf', values: sampleOf },
    ],
  };
}

/** Each sample's facts as `scrublet-scores` gives them (`SCRUBLET_FACTS`), by name. */
function factsOf(facts, sample) {
  return Object.fromEntries(SCRUBLET_FACTS.map((name, at) => [name, facts[sample * SCRUBLET_FACTS.length + at]]));
}

/** How many of the samples scored are keyed otherwise than their category is called (`sampleKeysOf`). */
function renamedSamples(scored, filled) {
  const categories = filled.samples?.codes?.categories ?? [];
  const keys = sampleKeysOf(categories);
  return scored.filter(sample => sample < keys.length && keys[sample] !== String(categories[sample])).length;
}

export const SCRUBLET_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, GROUP_MEDIANS, HVG_PASS, HVG_SELECT, PCA_KRYLOV, SCRUBLET_SCORES]),

  /**
   * @param {{batch_key: string|false|null, expected_doublet_rate: number, threshold: number|null, sim_doublet_ratio: number,
   *   n_neighbors: number|null, n_prin_comps: number, mean_center: boolean, normalize_variance: boolean, random_state: number}} params
   * @param {{expression: {holdsCounts: boolean|null}}} shape
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    // Never pooled: a sample field, or `false` for one sample, is named before a run (the option is required).
    if (params.batch_key === null) throw new KernelRefusal('needs-samples');
    if (shape.expression.holdsCounts === false) throw new KernelRefusal('needs-counts');
    if (!(params.expected_doublet_rate < 1)) throw new KernelRefusal('rate', { rate: params.expected_doublet_rate });
    return {
      params: {
        batch_key: params.batch_key, expected_doublet_rate: params.expected_doublet_rate, threshold: params.threshold,
        sim_doublet_ratio: params.sim_doublet_ratio, n_neighbors: params.n_neighbors, n_prin_comps: params.n_prin_comps,
        mean_center: params.mean_center, normalize_variance: params.normalize_variance,
        min_genes: MIN_GENES, min_cells: MIN_CELLS, min_mean: SELECTION.min_mean, max_mean: SELECTION.max_mean, min_disp: SELECTION.min_disp,
        n_bins: SELECTION.n_bins, profile_total: SIM_TARGET_SUM, ...estimatedOf(shape.expression),
      },
      seed: params.random_state,
      columns: {},
    };
  },

  /**
   * The cells of each sample in the scope, read from the sample field's
   * codes (`read.samples`, null for one sample), in steps a page runs one a
   * task: what the price lays the second part out by (`boundsOf`).
   */
  sizedBy: Object.freeze({
    roles: Object.freeze(['samples']),
    /**
     * @param {{cells: number, labelings: {samples: {categories: number}|null}}} shape
     * @param {{samples: Int32Array|null}} read - In the scope's order
     * @returns {Generator<undefined, {cells: number[]}, void>}
     */
    *sizes(shape, read) {
      if (read.samples === null) return { cells: [shape.cells] };
      const cells = new Array(Math.max(1, shape.labelings.samples?.categories ?? 1)).fill(0);
      const codes = read.samples;
      for (let from = 0; from < codes.length; from += SIZING_CELLS) {
        const to = Math.min(codes.length, from + SIZING_CELLS);
        for (let cell = from; cell < to; cell++) if (codes[cell] >= 0 && codes[cell] < cells.length) cells[codes[cell]]++;
        if (to < codes.length) yield;
      }
      return { cells };
    },
    /** One series: the codes read and counted, a few nanoseconds a cell (developer doc 40, doublets). */
    measured: () => ({ series: 'samples', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, expression: {genes: number}, labelings: {samples: {categories: number}|null}, sized?: {cells: number[]}|null, sizedCells?: number}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const n = shape.cells;
    const G = shape.expression.genes;
    const S = samplesOf(resolved, shape);
    const batched = params.batch_key !== false;
    const stream = { X: { matrix: 'matrix', order: 'scopeRow' } };
    const bounds = boundsOf(resolved, shape);
    const { scored } = samplesScored(bounds, bounds.map(() => G), params.sim_doublet_ratio);
    if (scored.length === 0) throw new KernelRefusal('no-samples', { samples: S, leftOut: bounds.filter(cells => cells > 0).length, cells: n });
    if (G < LEAST_GENES) throw new KernelRefusal('few-genes', { genes: G });
    const U = scored.length;
    // Laid out at the most: every sample its cells in the scope and every gene.
    const pca = pcaParams(resolved, scored.map(sample => bounds[sample]), scored.map(() => G));
    const groups = bounds.map((cells, sample) => (scored.includes(sample) ? { cells, components: krylovSizes({ components: params.n_prin_comps, cells, genes: G }).k } : { cells: 0, components: 1 }));
    const steps = [
      { program: MATRIX_TOTALS, params: {}, inputLengths: { genes: 0 }, links: {}, streams: stream },
      { program: GROUP_MEDIANS, params: { groups: S, least: MIN_GENES }, inputLengths: { groupOf: n }, links: { values: { step: TOTALS, output: 'total' }, count: { step: TOTALS, output: 'nonzero' } } },
      {
        program: HVG_PASS,
        params: { flavor: SELECTION.flavor, values: 'norm', batches: S, targetSum: null, logBase: null, span: null, theta: null, clip: null, estimated: params.estimated === true },
        inputLengths: {},
        links: { totals: { step: TOTALS, output: 'total' }, batchOf: { step: MEDIANS, output: 'kept' }, batchTarget: { step: MEDIANS, output: 'median' } },
        streams: stream,
      },
      {
        program: HVG_SELECT,
        params: {
          flavor: SELECTION.flavor, batches: S, batched: true, combine: 'each', nTop: 0, minCells: MIN_CELLS, nBins: SELECTION.n_bins,
          minMean: SELECTION.min_mean, maxMean: SELECTION.max_mean, minDisp: SELECTION.min_disp, maxDisp: null,
        },
        inputLengths: {},
        links: { moments: { step: PASS, output: 'moments' }, global: { step: PASS, output: 'global' }, batchStat: { step: PASS, output: 'batchStat' }, cells: { step: PASS, output: 'cells' } },
      },
      { program: MATRIX_TOTALS, params: { groups: U }, inputLengths: { genes: 0, groupOf: n, member: G * U }, links: {}, streams: stream },
      { program: PCA_KRYLOV, params: pca, inputLengths: { geneTotal: 0, groupOf: n, member: G * U }, links: { totals: { step: OWN_TOTALS, output: 'total' } }, streams: stream },
      {
        program: SCRUBLET_SCORES, params: scoresParams(resolved, pca.k, groups), inputLengths: { groupOf: n },
        links: { scores: { step: PCA, output: 'scores' }, totals: { step: OWN_TOTALS, output: 'total' } },
      },
    ];
    return {
      steps,
      part: OWN_TOTALS,
      second: {
        inputs: [
          { step: OWN_TOTALS, input: 'groupOf' }, { step: OWN_TOTALS, input: 'member' }, { step: PCA, input: 'groupOf' }, { step: PCA, input: 'member' },
          { step: SCORES, input: 'groupOf' },
        ],
        make: read => secondPart(resolved, shape, read),
      },
      // The components' draws are by each gene's var position: the stream holds every gene. One sample is every cell's.
      given: [
        { step: PCA, input: 'genes', values: Int32Array.from({ length: G }, (_, gene) => gene) },
        ...(batched ? [] : [{ step: MEDIANS, input: 'groupOf', values: new Int32Array(n) }]),
      ],
      takes: batched ? { samples: { step: MEDIANS, parts: { codes: 'groupOf' }, optional: {} } } : {},
      gives: {
        score: { step: SCORES, parts: { values: 'doubletScore' } },
        predicted: { step: SCORES, parts: { values: 'predicted' } },
      },
      reads: {
        cells: { step: MEDIANS, output: 'cells' },
        kept: { step: MEDIANS, output: 'kept' },
        selected: { step: SELECT, output: 'selectedOf' },
        positions: { step: SELECT, output: 'positions' },
        member: { step: SELECT, output: 'member' },
        ranks: { step: PCA, output: 'ranks' },
        threshold: { step: SCORES, output: 'threshold' },
        facts: { step: SCORES, output: 'facts' },
        simulated: { step: SCORES, output: 'simulatedScores' },
        // Which cells have no call: whether the column is scanpy's booleans or a nullable one is read of it.
        uncalled: { step: SCORES, output: 'predictedMask' },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, arrays: Record<string, Record<string, any>>, read: Record<string, any>,
   *   filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, arrays, read, filled }) {
    const { params } = resolved;
    const S = read.cells.length;
    const { scored } = samplesScored(read.cells, read.selected, params.sim_doublet_ratio);
    // Each sample's simulated doublets lie one sample after the other, a sample of no cell holding none.
    const records = [];
    let from = 0;
    for (let sample = 0; sample < S; sample++) {
      const facts = factsOf(read.facts, sample);
      const to = from + facts.simulated;
      if (scored.includes(sample)) {
        const record = {
          doublet_scores_sim: read.simulated.slice(from, to),
          parameters: { expected_doublet_rate: params.expected_doublet_rate, sim_doublet_ratio: params.sim_doublet_ratio, n_neighbors: facts.k, random_state: resolved.seed },
        };
        if (Number.isFinite(read.threshold[sample])) record.threshold = read.threshold[sample];
        records.push({ sample, record });
      }
      from = to;
    }
    let value;
    if (params.batch_key === false) {
      value = records[0].record;
    } else {
      const keys = sampleKeysOf(filled.samples?.codes?.categories ?? Array.from({ length: S }, (_, sample) => sample));
      value = { batches: Object.fromEntries(records.map(({ sample, record }) => [keys[sample], record])), batched_by: params.batch_key };
    }
    const { values: predicted } = arrays.predicted;
    const mask = read.uncalled;
    return {
      score: { column: { kind: 'numbers', values: arrays.score.values } },
      // scanpy's booleans where every cell has a call; else the cells with none (no score, no threshold) are missing.
      predicted: { column: mask.includes(1) ? { kind: 'nullable-boolean', values: predicted, mask } : { kind: 'booleans', values: predicted } },
      record: { value },
    };
  },

  /**
   * @param {{resolved: {params: Object}, read: Record<string, any>, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  summary({ resolved, read, summaries, filled }) {
    const scores = summaries[summaries.length - 1];
    const { scored, leftOut } = samplesScored(read.cells, read.selected, resolved.params.sim_doublet_ratio);
    return {
      cells: scores.cells,
      scored: scores.scored,
      unscored: scores.cells - scores.scored,
      samples: scored.length,
      samples_left_out: leftOut.length,
      no_threshold: scores.noThreshold,
      simulated: scores.simulated,
      predicted: scores.called,
      renamed_samples: resolved.params.batch_key === false ? 0 : renamedSamples(scored, filled),
      predicted_share: scores.scored === 0 ? 0 : scores.called / scores.scored,
    };
  },

  /**
   * The values it read as counts that are not counts (`counts.js`), or null.
   *
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended({ resolved, summaries, filled }) {
    return notCountsOf(summaries[TOTALS], filled.matrix?.matrix, true, resolved.params.estimated);
  },

  examples: Object.freeze([
    {
      name: 'three samples, one of a single cell left out, cells of no sample and of too few genes',
      params: { batch_key: 'sample', n_prin_comps: 6 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 150, genes: 60, density: 0.35, dropRows: [7, 31] }), { samples: 3, single: 2 }),
    },
    {
      name: 'one sample, its threshold given, its neighbors given, fewer doublets a cell',
      params: { batch_key: false, n_prin_comps: 5, threshold: 0.2, n_neighbors: 6, sim_doublet_ratio: 1.5, random_state: 4 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 120, genes: 48, density: 0.4 }), { samples: null }),
    },
    {
      name: 'two samples scaled but not centred, another expected rate',
      params: { batch_key: 'sample', n_prin_comps: 4, mean_center: false, expected_doublet_rate: 0.1 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 130, genes: 50, density: 0.35 }), { samples: 2 }),
    },
  ]),
});

/** What sizing a run takes a cell before this page measured one: the sample field's codes read and counted. */
const SIZING_CELL_NS = 4;

/** The cells a step of the sizing counts before the page draws. */
const SIZING_CELLS = 1 << 18;

/**
 * An example's shape and inputs on `matrix`: its cells in `samples`
 * samples by turns (null: one sample), the cells of the sample `single`
 * but one moved to the others, and every eleventh cell in no sample.
 *
 * @param {import('../../../numerics/pass/blocks.js').InMemoryMatrix} matrix
 * @param {{samples: number|null, single?: number}} of
 */
function exampleRun(matrix, { samples, single = -1 }) {
  const n = matrix.rows;
  const categories = samples === null ? [] : Array.from({ length: samples }, (_, sample) => `s${sample}`);
  let kept = false;
  const codes = samples === null ? null : Int32Array.from({ length: n }, (_, cell) => {
    if (cell % 11 === 5) return -1;
    const sample = cell % samples;
    if (sample !== single) return sample;
    if (!kept) {
      kept = true;
      return sample;
    }
    return (sample + 1) % samples;
  });
  const shape = {
    cells: n, labelings: { samples: samples === null ? null : { key: 'sample', categories: samples } },
    expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  };
  const sizes = SCRUBLET_KERNEL.sizedBy.sizes(shape, { samples: codes });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: {
      matrix: { key: null, slot: 'X', parts: { matrix } },
      samples: codes === null ? { key: null, parts: {} } : { key: 'sample', parts: { codes }, answers: { codes: { categories } } },
    },
  };
}
