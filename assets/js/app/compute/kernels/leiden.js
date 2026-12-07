/**
 * @fileoverview The numbers of the method `leiden`: the program that
 * clusters a neighbor graph, with which parameters, and what the result
 * holds.
 *
 * The chain is two steps: `codes-subset` finds the scope rows of the
 * categories refined in the labeling's codes (none, reading nothing, for
 * every cell), and `leiden` clusters the graph, or **restricted to some
 * categories of a labeling** (`restrict_to`, scanpy's sub-clustering) the
 * subgraph their cells induce (`subset: true`). A refinement's column holds
 * a category for every cell of the scope:
 *
 * - a cell of a category not refined keeps it;
 * - a refined cell in a cluster is in `<refined>,<k>` (the categories refined
 *   joined by `-`, in the order they were named, then the cluster's number:
 *   scanpy's labels);
 * - a refined cell with no edge to another refined cell keeps its category,
 *   which stays only where such a cell does.
 *
 * Its categories are the labeling's in their order, the clusters by falling
 * size in the place of the first category refined. The recipe records the
 * categories refined as the field stores them, under the field's stored
 * key; a labeling holding a category a cluster would be named (`3,0` when
 * `3` is refined) is refused before anything is read.
 *
 * **A ladder** (the method's sweep of `resolutions`) is one chain of the
 * same two steps at every resolution not kept (`sweepChain`): the program
 * clusters each resolution as a unit of its own, its draws keyed by the
 * resolution's value, so each rung's labels are those a run at that
 * resolution alone makes. The labels of every rung are read into the page
 * once (`resolutions × cells`), and each rung is given its share of them
 * and its numbers of the summary (`sweepSplit`) as its own chain would
 * have made them; a refinement is one resolution (the option refuses a
 * ladder with it).
 *
 * **A search** (`../search.js`: the plot's Cut and Separate) is the same
 * two steps with `leiden-search` in place of `leiden` (`searchChain`), at
 * the recipe's iterations, seed and refinement, its two sides handed from
 * the page: it answers the lowest resolution that splits them cleanly
 * (`searched`), and makes no result.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:leiden`): a change here makes every kept result of the method
 * again. Its words are in `../methods/leiden.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * @module app/compute/kernels/leiden
 */

import { shapeOf } from '../../../numerics/program.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { CODES_SUBSET } from '../../../numerics/programs/codes-subset.js';
import { LEIDEN } from '../../../numerics/programs/leiden.js';
import { LEIDEN_SEARCH } from '../../../numerics/programs/leiden-search.js';

/** What the clusters are the best of, and how freely a vertex joins a group in the refinement: the one choice of each this method has. */
const QUALITY = 'modularity';
const RANDOMNESS = 0.01;

/** Whether a method's params (asked, or a recipe's) refine some categories of a labeling. */
export const isRestricted = params => params.restrict_to !== undefined && params.restrict_to !== null;

/** The clustering program's own parameters from a recipe's (`resolve`), at its resolution or at a ladder's. */
function clusteringOf(params, seed, resolutions = [params.resolution]) {
  return { resolutions, iterations: params.n_iterations, randomness: params.randomness, seed, subset: isRestricted(params) };
}

/** What a refined cell in a cluster is labelled before its cluster's number: the categories refined, joined as scanpy joins them. */
const prefixOf = categories => `${categories.map(String).join('-')},`;

/** Whether `label` is one a cluster of a refinement with this prefix is named: the prefix, then a whole number as text. */
const isClusterLabel = (label, prefix) => label.startsWith(prefix) && /^(0|[1-9][0-9]*)$/.test(label.slice(prefix.length));

/**
 * The categories refined as the recipe records them: the field's stored key
 * and its stored categories in the order named (`shape.categories`, as the
 * plan placed them; the names asked where no plan placed them).
 *
 * @param {{field: string, categories: string[]}} named
 * @param {{field: string, categories: string[]}|null|undefined} placed
 */
function restrictRecipe(named, placed) {
  return { field: placed?.field ?? named.field, categories: [...(placed?.categories ?? named.categories)] };
}

/**
 * The plan's placing of the categories refined: their codes, ascending, and
 * their cells among the scope's; none of every cell, clustered whole.
 */
function placedOf(params, shape) {
  if (!isRestricted(params)) return { chosen: [], cells: 0 };
  const placed = shape.categories;
  if (placed === undefined || placed === null || !Array.isArray(placed.cells)) {
    throw new TypeError('Leiden restricted to some categories is laid out where the plan placed them on the scope (shape.categories, with each one\'s cells).');
  }
  return { chosen: [...placed.codes].sort((a, b) => a - b), cells: placed.cells.reduce((sum, count) => sum + count, 0) };
}

/**
 * The column of a refinement (module overview), from the labeling's
 * categories and codes at the scope's rows, the codes refined, the scope
 * rows clustered and their clusters (−1 for a row with no edge among them).
 *
 * @param {{parent: string[], codes: Int32Array, chosen: ReadonlyArray<number>, prefix: string, subset: Int32Array,
 *   labels: Int32Array, clusters: number}} of
 * @returns {{categories: string[], codes: Int32Array}}
 */
function refinedColumn({ parent, codes, chosen, prefix, subset, labels, clusters }) {
  const refined = new Uint8Array(parent.length);
  for (const code of chosen) refined[code] = 1;
  // A refined category stays where a cell of it has no edge to another refined cell.
  const kept = new Uint8Array(parent.length);
  for (let p = 0; p < subset.length; p++) if (labels[p] < 0) kept[codes[subset[p]]] = 1;
  const placed = new Int32Array(parent.length).fill(-1);
  const categories = [];
  let first = -1;
  for (let code = 0; code < parent.length; code++) {
    if (refined[code] === 1 && first < 0) {
      first = categories.length;
      for (let cluster = 0; cluster < clusters; cluster++) categories.push(`${prefix}${cluster}`);
    }
    if (refined[code] === 0 || kept[code] === 1) {
      placed[code] = categories.length;
      categories.push(parent[code]);
    }
  }
  const column = new Int32Array(codes.length);
  for (let row = 0; row < codes.length; row++) column[row] = codes[row] < 0 ? -1 : placed[codes[row]];
  for (let p = 0; p < subset.length; p++) if (labels[p] >= 0) column[subset[p]] = first + labels[p];
  return { categories, codes: column };
}

/**
 * The two steps of a run at `resolutions` (one, or a ladder's), with what
 * each takes of the run's inputs.
 *
 * @param {{params: Object, seed: number}} resolved
 * @param {{cells: number, entriesMost?: number|null, categories?: Object|null}} shape
 * @param {ReadonlyArray<number>} resolutions
 */
function stepsAt(resolved, shape, resolutions) {
  const entries = shape.entriesMost ?? null;
  const restricted = isRestricted(resolved.params);
  const { chosen, cells } = placedOf(resolved.params, shape);
  return {
    steps: [
      // The cells of the categories refined; of every cell, none, and nothing is read.
      { program: CODES_SUBSET, params: { chosen, cells }, inputLengths: { codes: restricted ? shape.cells : 0 }, links: {} },
      {
        program: LEIDEN,
        params: clusteringOf(resolved.params, resolved.seed, [...resolutions]),
        // Each cell's weight to itself is handed over apart from its rows by whoever reads a stored graph.
        inputLengths: { indptr: shape.cells + 1, indices: entries, data: entries, selfWeight: shape.cells },
        links: { subset: { step: 0, output: 'subset' } },
      },
    ],
    takes: {
      graph: { step: 1, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: { diagonal: 'selfWeight' } },
      restrict: { step: 0, parts: { codes: 'codes' }, optional: {} },
    },
  };
}

export const LEIDEN_KERNEL = Object.freeze({
  programs: Object.freeze([LEIDEN, CODES_SUBSET, LEIDEN_SEARCH]),

  /**
   * @param {{resolution: number, n_iterations: number, random_state: number, restrict_to?: {field: string, categories: string[]}|null}} params -
   *   The method's options
   * @param {{cells: number, categories?: {field: string, categories: string[], codes: number[], cells: number[], all: string[]}|null}} shape -
   *   The cells of the scope; `categories`: the categories refined as the plan placed them
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { resolution, n_iterations, random_state } = params;
    const restrict = isRestricted(params) ? restrictRecipe(params.restrict_to, shape.categories) : null;
    const resolved = {
      params: { resolution, n_iterations, quality: QUALITY, randomness: RANDOMNESS, weighted: true, ...(restrict === null ? {} : { restrict_to: restrict }) },
      seed: random_state,
      columns: {},
    };
    let subset = 0;
    if (restrict !== null && Array.isArray(shape.categories?.all)) {
      // A category of the labeling a cluster would be named: two categories of one name.
      const prefix = prefixOf(restrict.categories);
      const taken = shape.categories.all.find((label, code) => !shape.categories.codes.includes(code) && isClusterLabel(label, prefix));
      if (taken !== undefined) throw new KernelRefusal('label-taken', { field: restrict.field, label: taken });
      subset = placedOf(resolved.params, shape).cells;
    }
    // The programs' own check of their parameters and of a run of this size, before anything is read.
    shapeOf(LEIDEN, clusteringOf(resolved.params, resolved.seed), { indptr: shape.cells + 1, indices: 0, data: 0, selfWeight: 0, subset });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, entriesMost?: number|null, categories?: Object|null}} shape - `entriesMost`: the most entries
   *   the graph holds, where it is handed over (a graph an earlier step of the chain makes says its own)
   */
  chain(resolved, shape) {
    const restricted = isRestricted(resolved.params);
    return {
      ...stepsAt(resolved, shape, [resolved.params.resolution]),
      // Of every cell, the clusters are the column; refined, the column is written over the whole scope in the page, from
      // the labeling's codes and the clusters of the rows refined.
      ...(restricted
        ? { gives: {}, reads: { parent: { step: 0, output: 'parent' }, subset: { step: 0, output: 'subset' }, labels: { step: 1, output: 'labels' } } }
        : { gives: { labels: { step: 1, parts: { codes: 'labels' } } } }),
    };
  },

  /**
   * The chain of a ladder: the chain of one rung's recipe (`resolved`) at
   * each of `values`, its labels read into the page (every rung's, one after
   * another) for `sweepSplit` to share out.
   *
   * @param {{params: Object, seed: number}} resolved
   * @param {Object} shape
   * @param {ReadonlyArray<number>} values - The resolutions, ascending
   */
  sweepChain(resolved, shape, values) {
    if (isRestricted(resolved.params)) throw new TypeError('A ladder of Leiden clusters every cell: a refinement is one resolution.');
    return { ...stepsAt(resolved, shape, values), gives: {}, reads: { labels: { step: 1, output: 'labels' } } };
  },

  /**
   * What the chain of rung `at` of a ladder of `count` alone would have
   * made, from what the ladder's chain made: its rows of the labels, given
   * as the column's codes are, and the clustering's numbers of its
   * resolution as a run of one resolution says them.
   *
   * @param {{read: {labels: Int32Array}, summaries: Array<Record<string, number>>}} made
   * @param {number} at
   * @param {number} count
   */
  sweepSplit({ read, summaries }, at, count) {
    const cells = read.labels.length / count;
    const ladder = summaries[1];
    const clustering = {
      vertices: ladder.vertices, iterations: ladder.iterations, resolutions: 1, edgeless: ladder.edgeless,
      clusters0: ladder[`clusters${at}`], quality0: ladder[`quality${at}`],
    };
    return { arrays: { labels: { codes: read.labels.subarray(at * cells, (at + 1) * cells) } }, read: {}, summaries: [summaries[0], clustering] };
  },

  /**
   * The chain of a search: the chain of the recipe's run with its clustering
   * step searching instead (`leiden-search`): the ladders and the share
   * asked, and the two sides (scope rows, ascending: for a refinement, rows
   * of the categories refined) handed from the page.
   *
   * @param {{params: Object, seed: number}} resolved
   * @param {Object} shape
   * @param {{ladder: ReadonlyArray<number>, refine: number, share: number, left: Int32Array, right: Int32Array}} search
   */
  searchChain(resolved, shape, { ladder, refine, share, left, right }) {
    const { steps, takes } = stepsAt(resolved, shape, [resolved.params.resolution]);
    const { resolutions, ...clustering } = steps[1].params;
    const searching = {
      program: LEIDEN_SEARCH,
      params: { ...clustering, ladder: [...ladder], refine, share },
      inputLengths: steps[1].inputLengths,
      links: steps[1].links,
    };
    return {
      steps: [steps[0], searching], takes, gives: {}, reads: {},
      given: [{ step: 1, input: 'left', values: left }, { step: 1, input: 'right', values: right }],
    };
  },

  /**
   * What a search found (`searchChain`), from the summary of its search
   * step: the lowest resolution that splits the sides cleanly (null where
   * none does), and each rung tested, in the order tested.
   *
   * @param {{summaries: Array<Record<string, number>>}} made
   * @returns {{found: number|null, rungs: Array<{resolution: number, clusters: number, left: number, right: number, clean: boolean}>}}
   */
  searched({ summaries }) {
    const searched = summaries[1];
    const rungs = Array.from({ length: searched.tested }, (_, i) => ({
      resolution: searched[`resolution${i}`], clusters: searched[`clusters${i}`], left: searched[`left${i}`], right: searched[`right${i}`], clean: searched[`clean${i}`] === 1,
    }));
    return { found: Number.isNaN(searched.found) ? null : searched.found, rungs };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, arrays: Record<string, Record<string, any>>,
   *   summaries: Array<Record<string, number>>, read: Record<string, Int32Array>, shape: Object,
   *   filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, arrays, summaries, read, shape, filled }) {
    const { params } = resolved;
    const leiden = { value: { params: { resolution: params.resolution, random_state: resolved.seed, n_iterations: params.n_iterations } } };
    if (!isRestricted(params)) {
      // The program numbers the clusters 0, 1, … by falling size, and gives a cell in none the code -1,
      // which is a categorical's missing value.
      const categories = Array.from({ length: summaries[1].clusters0 }, (_, cluster) => String(cluster));
      return { labels: { column: { kind: 'categorical', codes: arrays.labels.codes, categories, ordered: false } }, leiden };
    }
    const column = refinedColumn({
      parent: filled.restrict.codes.categories, codes: read.parent, chosen: placedOf(params, shape).chosen, prefix: prefixOf(params.restrict_to.categories),
      subset: read.subset, labels: read.labels, clusters: summaries[1].clusters0,
    });
    return { labels: { column: { kind: 'categorical', codes: column.codes, categories: column.categories, ordered: false } }, leiden };
  },

  /**
   * @param {{resolved: {params: Object}, shape: Object, summaries: Array<Record<string, number>>, about: {labels: {sizes: number[]}}}} made -
   *   `about`: what the store said of each element it took (a categorical's cells a category)
   */
  summary({ resolved, shape, summaries, about }) {
    const restricted = isRestricted(resolved.params);
    const clustering = summaries[1];
    const clusters = clustering.clusters0;
    // The clusters' sizes: every category, or the clusters in the place of the first category refined.
    const first = restricted ? placedOf(resolved.params, shape).chosen[0] : 0;
    const sizes = about.labels.sizes.slice(first, first + clusters);
    return {
      cells: clustering.vertices - clustering.edgeless,
      clusters,
      modularity: clustering.quality0,
      largest: sizes.length === 0 ? 0 : sizes[0],
      smallest: sizes.length === 0 ? 0 : sizes[sizes.length - 1],
      ...(restricted ? { kept: clustering.edgeless } : { edgeless: clustering.edgeless }),
    };
  },

  examples: Object.freeze([
    {
      name: 'a graph of 200 cells with cells of no edge, each cell\'s weight to itself handed apart',
      params: {},
      run: rng => {
        const graph = exampleGraph(rng, { n: 200, groups: 5, degree: 6, alone: 3 });
        const diagonal = Float32Array.from({ length: 200 }, (_, cell) => (cell % 9 === 0 ? 0.5 : 0));
        return { shape: { cells: 200, entriesMost: graph.indices.length }, inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal } }, restrict: NO_CATEGORIES } };
      },
    },
    {
      name: 'a finer resolution, more iterations, another seed',
      params: { resolution: 1.7, n_iterations: 4, random_state: 5 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 160, groups: 4, degree: 8 });
        return { shape: { cells: 160, entriesMost: graph.indices.length }, inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(160) } }, restrict: NO_CATEGORIES } };
      },
    },
    {
      name: 'two categories of a labeling refined together, cells of no category and refined cells with no edge among them',
      params: { restrict_to: { field: 'cell_type', categories: ['T', 'B'] }, resolution: 0.8 },
      run: rng => restrictedRun(rng, { n: 300, chosen: [2, 0], alone: 4 }),
    },
    {
      name: 'one category refined, the last of the labeling',
      params: { restrict_to: { field: 'cell_type', categories: ['NK'] } },
      run: rng => restrictedRun(rng, { n: 240, chosen: [3], alone: 0 }),
    },
  ]),
});

/** No categories named: the labeling read is none, handed over empty. */
const NO_CATEGORIES = Object.freeze({ key: null, parts: Object.freeze({ codes: new Int32Array(0) }) });

/** The labeling of a refinement's examples, by code. */
const EXAMPLE_CATEGORIES = Object.freeze(['B', 'Mono', 'T', 'NK']);

/**
 * A run of a refinement for an example: a graph of groups, a labeling whose
 * categories are its groups (`cell % 4`) with every 23rd cell of none, and
 * the categories refined by code, in the order named. Its last `alone` cells
 * have no edge at all.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, chosen: number[], alone: number}} of
 */
function restrictedRun(rng, { n, chosen, alone }) {
  const graph = exampleGraph(rng, { n, groups: 4, degree: 7, alone });
  const codes = Int32Array.from({ length: n }, (_, cell) => (cell % 23 === 5 ? -1 : cell % 4));
  const cells = chosen.map(code => codes.filter(each => each === code).length);
  return {
    shape: {
      cells: n, entriesMost: graph.indices.length,
      categories: { field: 'cell_type', categories: chosen.map(code => EXAMPLE_CATEGORIES[code]), codes: chosen, cells, all: [...EXAMPLE_CATEGORIES] },
    },
    inputs: {
      graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(n) } },
      restrict: { key: 'cell_type', parts: { codes }, answers: { codes: { categories: [...EXAMPLE_CATEGORIES] } } },
    },
  };
}
