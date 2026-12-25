/**
 * The diagnostics of a computed result (`assets/js/app/compute/diagnostics.js`):
 * the plot each draws and the table it answers, from the result alone.
 *
 * - Every diagnostic a method declares is drawn: a method that adds one
 *   without its builder fails here, by name.
 * - Every diagnostic reads what it declares and nothing else: each is drawn
 *   for every recipe of its method's parameter grid and every gene-selection
 *   flavour of the flavour table (with and without batches, by a number of
 *   genes and by the cut-offs), from reads that answer only the roles,
 *   inputs and summary keys it declares; it draws its declared axes, and
 *   its marks are what it draws: cells exactly when its plot holds a value
 *   of a single cell (a number of an element on the cells' axis, of a
 *   result or of a gene it reads, as read or scaled to the cell's total),
 *   groups otherwise.
 * - Each table holds the result's own numbers: QC flags' thresholds are its
 *   record's (computed here by the method's kernel on the reference's
 *   metrics, per sample), QC metrics' medians and deviations are of its
 *   columns, a gene selection's selected genes are its `highly_variable`,
 *   ranked as `compute.result` ranks them, PCA's variance is its record's
 *   `variance_ratio`.
 * - The plot is fed through its type's own page data: the chosen group's
 *   values with that group's bounds, the selected genes apart and the cut,
 *   the elbow and the components each result computed from a PCA reads
 *   marked.
 * - A result whose values are not here answers null and reads nothing; the
 *   same result read again (as a remade result is) answers the same.
 * - A grouping no longer in the dataset draws every cell together, said in
 *   a note. A metric whose deviation is 0 in the group drawn has no bounds
 *   there: it draws no reference line, and a note says it flags no cell.
 * - Leiden's ladder draws the rungs mounted of the ladder its result
 *   stands in (another resolution of the same graph, cells and seed), its
 *   own marked.
 * - The CSV of a table is the app's one CSV rule.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { toCSVCell } from '../assets/js/app/analysis/operations/csv-export.js';
import { GENES_READ_PLACE } from '../assets/js/data/gene-read-plan.js';
import { DIAGNOSTIC_MARKS, diagnosticsOf } from '../assets/js/app/compute/diagnostic-marks.js';
import { DIAGNOSTIC_BUILDERS, diagnosticOf, rankedGenes, tableCsv } from '../assets/js/app/compute/diagnostics.js';
import { keysAt, outputsOf, parameterGrid } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { HVG_FLAVORS, HVG_FLAVOR_IDS } from '../assets/js/numerics/programs/hvg-flavors.js';
import { QC_THRESHOLD_PARTS } from '../assets/js/numerics/programs/qc-flags.js';
import { exampleCounted } from '../assets/js/numerics/programs/paga.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import barplot from '../assets/js/app/analysis/plots/types/barplot.js';
import boxplot from '../assets/js/app/analysis/plots/types/boxplot.js';
import { neighborMeans } from '../assets/js/app/analysis/operations/neighbor-means.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { THRESHOLD_ROLES } from '../assets/js/app/compute/kernels/facts/qc-flags.js';
import { QC_FLAG_METRICS } from '../assets/js/numerics/facts/qc-flags.js';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/prepare-reference.json', import.meta.url), 'utf8')).qc;
const SAMPLES = ['s0', 's1', 's2'];

/** scanpy's column `key` of the seeded matrix, null as NaN. */
const column = (key, Type = Float32Array) => Type.from(REFERENCE.obs[key].values, value => (value === null ? NaN : value));

/** A result of `method` with these params as the page holds one: its id, recipe and summary. */
/** Two values of each list a method writes an output for each value of (a fates frame's lineages), as a recipe holds them. */
const listsOf = method => Object.fromEntries(method.outputs.filter(output => output.each?.list !== undefined).map(output => [output.each.list, ['first', 'second']]));

function resultOf(method, params, { summary = null, keys = null, inputs = [], id = `${method}-1` } = {}) {
  const of = methodOf(method);
  const asked = { ...of.options.defaults(), ...listsOf(of), ...params };
  return { id, method, summary, recipe: { method, params: asked, keys: keys ?? keysAt(of, { params: asked }).written, inputs, scope: { cells: null, n: 0 } } };
}

/**
 * Reads of a result from arrays in hand that answer only what `diagnostic`
 * declares: any other element, input or gene axis is a failure of the test,
 * whatever the module under test lets through. Each read is counted.
 */
function readsOf(method, diagnostic, elements, { inputs = {}, names = null, made = true, results = [], choice = {}, params = null, colors = null, fields = {} } = {}) {
  const asked = [];
  // With `ranked`, the recipe's selection and the statistics it ranks by are declared too.
  const ranks = diagnostic.reads.ranked && params !== null ? methodOf(method).ranked(params) : null;
  const elementRoles = [...diagnostic.reads.elements, ...(ranks === null ? [] : [ranks.flag, ...ranks.by])];
  // An instance of a family over a list (`trends.0`) is declared by its family's role.
  const declared = (list, what, name) => {
    if (!list.includes(name) && !list.includes(name.split('.')[0])) throw new assert.AssertionError({ message: `${method} ${diagnostic.id} reads the ${what} '${name}', which it does not declare` });
  };
  return {
    asked,
    reads: {
      made, method: methodOf(method), results, choice, signal: null,
      read: async role => {
        declared(elementRoles, 'element', role);
        asked.push(role);
        return elements[role] ?? elements[role.split('.')[0]] ?? null;
      },
      readInput: async role => {
        declared(diagnostic.reads.inputs, 'input', role);
        asked.push(`input:${role}`);
        return inputs[role] ?? null;
      },
      geneNames: async role => {
        declared(elementRoles, 'gene axis of', role);
        asked.push(`names:${role}`);
        return names;
      },
      colors: async () => {
        if (diagnostic.reads.colors !== true) throw new assert.AssertionError({ message: `${method} ${diagnostic.id} reads what the view colors by, which it does not declare` });
        asked.push('colors');
        return colors;
      },
      // The categorical fields of the page (`fields`: each its codes and categories), which only one that declares it is drawn by.
      groupings: () => Object.entries(fields).map(([key, { categories }]) => ({ key, categoryCount: categories.length })),
      readGrouping: async key => {
        if (diagnostic.reads.grouping !== true) throw new assert.AssertionError({ message: `${method} ${diagnostic.id} reads the field '${key}' of the page, which it does not declare` });
        asked.push(`field:${key}`);
        return fields[key];
      },
    },
  };
}

const columnRead = (values, mask) => ({ column: mask === undefined ? { kind: 'numbers', values } : { kind: 'nullable-boolean', values, mask } });

/** The median and unscaled median absolute deviation, by sorting: the reference the builder's selection must equal. */
function medianMad(values) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  const mid = list => (list.length % 2 === 1 ? list[(list.length - 1) / 2] : (list[list.length / 2 - 1] + list[list.length / 2]) / 2);
  const median = mid(sorted);
  return { median, mad: mid(sorted.map(value => Math.abs(value - median)).sort((a, b) => a - b)), cells: sorted.length };
}

/** A seeded uniform draw in [0, 1). */
function drawer(seed) {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const CELLS = 40;
const GENES = 12;

/**
 * An element of every structure a diagnostic reads, made up from the
 * structure (`structures.js`): a column of a cell or a gene a value, some
 * missing; a record as its method's kernel writes one.
 */
function madeUpElement(method, role, params, random) {
  // An output, or a family over a list, each of whose instances is made up alike.
  const output = method.superset.find(each => each.role === role) ?? method.outputs.find(each => each.role === role);
  const { slot } = STRUCTURES[output.structure];
  const length = slot === 'obs' ? CELLS : GENES;
  switch (output.structure) {
    case 'obs.numbers': case 'var.numbers': case 'var.ranking':
      return columnRead(Float32Array.from({ length }, (_, at) => (at % 7 === 3 ? NaN : 1 + random() * 100)));
    case 'obs.counts':
      return { column: { kind: 'nullable-integer', values: Int32Array.from({ length }, () => Math.floor(random() * 50)), mask: Uint8Array.from({ length }, (_, at) => (at % 9 === 4 ? 1 : 0)) } };
    case 'obs.labels':
      // A labeling of three categories, a cell in none now and then.
      return { column: { kind: 'categorical', codes: Int32Array.from({ length }, (_, at) => (at % 13 === 6 ? -1 : at % 3)), categories: ['t0', 't1', 't2'], ordered: false } };
    case 'obs.flags': case 'var.selection': case 'var.flags':
      return { column: { kind: 'booleans', values: Uint8Array.from({ length }, (_, at) => (at % 3 === 0 ? 1 : 0)) } };
    case 'uns.record':
      return { value: MADE_UP_RECORDS[method.id](params, random) };
    case 'uns.decomposition':
      return { value: { params: {}, variance: { $array: Float32Array.of(4, 2, 1), shape: [3] }, variance_ratio: { $array: Float32Array.of(0.5, 0.25, 0.125), shape: [3] } } };
    case 'varm.table':
      // A gene's row of a frame: gene trends, a bin a column.
      return { frame: { values: Float32Array.from({ length: GENES * 4 }, () => random()), shape: [GENES, 4], columns: ['0', '0.33', '0.67', '1'] } };
    case 'uns.eigenvalues':
      // As the store hands back the array the kernel writes.
      return { value: { $array: Float64Array.of(1, 0.9, 0.5, 0.4, NaN), shape: [5] } };
    case 'obsm.table': {
      // Palantir's fates: a row a cell, a column a fate, each row's fates summing to 1 (a cell of none: NaN).
      const values = new Float32Array(CELLS * 3);
      for (let cell = 0; cell < CELLS; cell++) {
        const first = 0.2 + random() * 0.5;
        const second = (1 - first) * random();
        values.set(cell % 11 === 5 ? [NaN, NaN, NaN] : [first, second, 1 - first - second], cell * 3);
      }
      return { frame: { values, shape: [CELLS, 3], columns: ['Alpha', 'Beta', 'Beta_2'] } };
    }
    case 'uns.abstraction':
      return { value: abstraction(['s0', 's1', 's2'], [[0, 1, 0.5], [1, 2, 0.25]], [[0, 1, 0.5], [1, 2, 0.25]]), labeling: { key: 'sample', categories: ['s0', 's1', 's2'] } };
    case 'uns.sizes':
      return { value: { $array: Int32Array.of(10, 20, 10), shape: [3] }, labeling: { key: 'sample', categories: ['s0', 's1', 's2'] } };
    case 'uns.hierarchy':
      // A dendrogram of three groups: (s0, s1) at 0.25, then s2 at 0.75; their leaves s0, s1, s2.
      return {
        value: {
          linkage: { $array: Float64Array.of(0, 1, 0.25, 2, 2, 3, 0.75, 3), shape: [2, 4] },
          categories_idx_ordered: { $array: Int32Array.of(0, 1, 2), shape: [3] },
          correlation_matrix: { $array: Float64Array.of(1, 0.75, 0.25, 0.75, 1, 0.25, 0.25, 0.25, 1), shape: [3, 3] },
        },
        labeling: { key: 'sample', categories: ['s0', 's1', 's2'] },
      };
    case 'uns.pairs':
      return MADE_UP_PAIRS[method.id]();
    case 'uns.table':
      return MADE_UP_TABLES[method.id][role]();
    default:
      throw new TypeError(`A diagnostic reads an element of structure ${output.structure}, which this test makes nothing of: add it here.`);
  }
}

/**
 * The enrichment of the types s0, s1, s2 of `sample` by one another, as its kernel writes it: the edges seen, those of
 * chance, and the cells of each; over nine sections, each of which can tell every pair, a pair above chance in one more
 * than the type's place and in none where it is never seen.
 */
function enrichedPairs(count, mean, cells) {
  const square = values => ({ $array: Float32Array.from(values), shape: [3, 3] });
  const [seen, chance] = [count.flat(), mean.flat()];
  return {
    value: {
      zscore: square(seen.map((edges, at) => (edges - chance[at]) / 2)), count: { $array: Int32Array.from(seen), shape: [3, 3] },
      mean: square(chance), sd: square(chance.map(() => 2)), log2: square(seen.map((edges, at) => Math.log2(edges / chance[at]))),
      cells: { $array: Int32Array.from(cells), shape: [3] },
      sections: { $array: new Int32Array(9).fill(9), shape: [3, 3] }, sections_above: { $array: Int32Array.from(seen, (edges, at) => (edges === 0 ? 0 : 1 + Math.floor(at / 3))), shape: [3, 3] },
    },
    labeling: { key: 'sample', categories: ['s0', 's1', 's2'] },
  };
}

/**
 * The change of the types s0, s1, s2 of `sample` between the conditions `old` and `young` over four samples, two of
 * each, as its kernel writes it: s0 beside s1 more in young (twice chance to eight times), s1 beside s0 as much,
 * s2 never tested.
 */
function changedPairs() {
  const square = (values, Type = Float64Array) => ({ $array: Type.from(values), shape: [3, 3] });
  const cube = values => ({ $array: Float64Array.from(values.flat()), shape: [4, 3, 3] });
  const none = [NaN, NaN, NaN];
  const sample = (own, between) => [own, between, NaN, between, own, NaN, ...none];
  return {
    value: {
      params: { condition_key: 'time', reference: 'old', test: 'young', sample_key: 'donor', paired: false, edges_least: 5 },
      samples: ['a', 'b', 'c', 'd'], sample_condition: ['old', 'old', 'young', 'young'],
      log2: cube([sample(0, 1), sample(0.5, 1.5), sample(0, 3), sample(0.25, 3.5)]), count: cube(Array.from({ length: 4 }, () => [9, 38, 1, 42, 9, 1, 1, 1, 0])), mean: cube(Array.from({ length: 4 }, () => [8, 10, 2, 10, 8, 2, 2, 2, 1])),
      cells: { $array: Float64Array.of(20, 30, 2, 20, 30, 0, 20, 30, 1, 20, 30, 0), shape: [4, 3] },
      reference: square([0.25, 1.25, NaN, 1.25, 0.25, NaN, ...none]), test: square([0.125, 3.25, NaN, 3.25, 0.125, NaN, ...none]), difference: square([-0.125, 2, NaN, 2, -0.125, NaN, ...none]),
      statistic: square([-0.4, 5.6, NaN, 5.6, -0.4, NaN, ...none]), pvalue: square([0.7, 0.02, NaN, 0.02, 0.7, NaN, ...none]), pvalue_adj: square([0.7, 0.04, NaN, 0.04, 0.7, NaN, ...none]),
      reference_samples: square([2, 2, 0, 2, 2, 0, 0, 0, 0], Int32Array), test_samples: square([2, 2, 0, 2, 2, 0, 0, 0, 0], Int32Array),
    },
    labeling: { key: 'sample', categories: ['s0', 's1', 's2'] },
  };
}

/**
 * How near each other cells of the types s0, s1, s2 of `sample` lie within 10, 20 and 30 µm, as its kernel writes it: s0
 * with itself eight times chance and falling to 1, s1 with s0 never within 10 and then half, s2 of too few pairs but at
 * the last distance.
 */
function nearPairs() {
  const cube = values => ({ $array: Float64Array.from(values.flat()), shape: [3, 3, 3] });
  const mean = cube([[10, 20, 40], [10, 20, 40], [1, 2, 8], [10, 20, 40], [10, 20, 40], [1, 2, 8], [1, 2, 8], [1, 2, 8], [0, 1, 5]]);
  const count = cube([[80, 40, 40], [0, 10, 40], [1, 2, 8], [0, 10, 40], [40, 40, 40], [1, 2, 8], [1, 2, 8], [1, 2, 8], [0, 0, 0]]);
  return {
    value: {
      params: { cluster_key: 'sample', spatial_key: 'spatial', radius: 60, micrometers: 0.5 },
      occ: { $array: Float64Array.from(count.$array, (pairs, at) => pairs / mean.$array[at]), shape: [3, 3, 3] }, count, mean,
      interval: { $array: Float64Array.of(0, 20, 40, 60), shape: [4] }, cells: { $array: Int32Array.of(20, 30, 5), shape: [3] },
    },
    labeling: { key: 'sample', categories: ['s0', 's1', 's2'] },
  };
}

/** The records by pairs of types, by the method that writes each. */
const MADE_UP_PAIRS = Object.freeze({
  'neighborhood-enrichment': () => enrichedPairs([[8, 2, 6], [2, 12, 10], [6, 10, 0]], [[4, 5, 7], [5, 9, 8], [7, 8, 3]], [4, 6, 5]),
  'neighborhood-change': changedPairs,
  'co-occurrence': nearPairs,
});

/**
 * A record (`uns.record`) as each method whose diagnostic reads one writes
 * it, made up, by the method's id: a record's keys are its method's own.
 */
/** A table by the categories s0, s1, s2 of `sample`, its columns as `{name: values}`: a cluster's code, numbers, or texts. */
const madeUpTable = columns => ({
  table: {
    columns: Object.entries(columns).map(([name, values]) => {
      if (name === 'cluster' || name === 'perturbation') return { name, kind: 'labels', codes: Int32Array.from(values) };
      if (typeof values[0] === 'number') return { name, kind: 'numbers', values: Float64Array.from(values) };
      const texts = [...new Set(values)];
      return { name, kind: 'text', codes: Int32Array.from(values, text => texts.indexOf(text)), texts };
    }),
  },
  labeling: { key: 'sample', categories: ['s0', 's1', 's2'] },
});

/** The tables a method writes, by its output's role: a prediction's clusters, the least sure first, and the genes behind two of their labels. */
const MADE_UP_TABLES = Object.freeze({
  celltypist: {
    clusters: () => madeUpTable({
      cluster: [2, 0, 1], cells: [10, 20, 10], label: ['B', 'A', 'A'], share: [0.5, 0.75, 1], next_label: ['A', 'B', 'C'], next_share: [0.4, 0.25, 0], median_confidence: [0.3, 0.8, 0.9], high_genes: ['G2', 'G1', ''], low_genes: ['G0', '', ''],
    }),
    reasons: () => madeUpTable({ cluster: [2, 2, 0], type: ['B', 'B', 'A'], over: ['A', 'A', 'B'], gene: ['G2', 'G0', 'G1'], adds: [1.5, 0.25, 0.5], mean_z: [0.75, -0.5, 1] }),
  },
  // A screen's perturbations, the farthest first: two the test tells from the control, and one it does not.
  edistance: {
    distances: () => madeUpTable({ perturbation: [2, 0, 1], cells: [30, 3, 40], distance: [2.5, 1.25, 0.1], pvalue: [0.001, 0.02, 0.6], pvalue_adj: [0.003, 0.03, 0.6] }),
  },
  // Its perturbed cells, the most of a perturbation's first: one with some, one that changes genes and leaves too few cells, one that changes too few.
  mixscape: {
    perturbations: () => madeUpTable({ perturbation: [2, 0, 1], cells: [30, 12, 40], genes: [90, 7, 3], perturbed: [24, 0, 0], share: [0.8, 0, 0] }),
  },
});

const MADE_UP_RECORDS = Object.freeze({
  // A screen's perturbed cells: what they were told by, one replicate left out.
  mixscape: () => ({ params: { min_de_genes: 5, perturbation_type: 'KO', split_by: 'replicate', split_left_out: ['rep2'] } }),
  // Hashtag samples: a value a hashtag of each, the last carried by no cell.
  hashtags: () => ({
    params: {}, hashtags: ['tag b', 'tag a', 'tag c'], cutoff: { $array: Float64Array.of(44, 61, 0), shape: [3] }, singlets: { $array: Int32Array.of(70, 65, 0), shape: [3] },
    background: { mean: { $array: Float64Array.of(11.5, 20.25, 0), shape: [3] }, size: { $array: Float64Array.of(2, 4, NaN), shape: [3] }, cells: { $array: Int32Array.of(90, 80, 0), shape: [3] } },
  }),
  // QC flags' thresholds: for each metric it flags, its parts in each group and the last one.
  'qc-flags': (params, random) => {
    const metrics = QC_FLAG_METRICS.slice(0, params.mt_nmads === null ? 3 : 4);
    const groups = ['s0', 's1'];
    const part = () => Float64Array.from({ length: groups.length + 1 }, () => 1 + random() * 5);
    return { params: {}, groups, thresholds: Object.fromEntries(metrics.map(metric => [metric, Object.fromEntries(QC_THRESHOLD_PARTS.map(name => [name, part()]))])) };
  },
  // Gene programs: what is said of each program, one a column of the made-up table of the cells.
  'gene-programs': (params, random) => {
    const of = () => ({ $array: Float64Array.from({ length: 3 }, () => random()), shape: [3] });
    return {
      stability: 0.9, usage_share: of(), restarts_found_in: of(), ...(params.values === 'normalized' ? { total_correlation: of() } : {}),
      ...(params.by_sample ? { sample_key: 'sample', top_sample: ['s0', 's1', 's0'], top_sample_share: of() } : {}),
    };
  },
  // Doublets: each sample's simulated scores, its neighbors and its threshold (s1 none), by sample (s2 left out), or one sample's.
  scrublet: (params, random) => {
    const sample = threshold => ({
      doublet_scores_sim: { $array: Float64Array.from({ length: 40 }, () => random()), shape: [40] },
      parameters: { expected_doublet_rate: 0.05, sim_doublet_ratio: 2, n_neighbors: 4, random_state: 0 },
      ...(threshold === null ? {} : { threshold }),
    });
    return params.batch_key === false ? sample(0.4) : { batches: { s0: sample(0.4), s1: sample(null) }, batched_by: 'sample' };
  },
  // Condition enrichment's neighbourhoods: each one's change, p and spatial FDR, two untested (NaN), some significant.
  'condition-enrichment': (params, random) => {
    const nhoods = 30;
    const numbers = of => ({ $array: Float64Array.from({ length: nhoods }, (_, h) => (h % 13 === 12 ? NaN : of(h))), shape: [nhoods] });
    return {
      params: { reference: 'control', test: 'treated', alpha: params.alpha ?? 0.1 },
      size: numbers(() => 5 + Math.floor(random() * 20)), kth_distance: numbers(() => 1 + random()),
      logFC: numbers(() => random() * 4 - 2), PValue: numbers(() => random()), SpatialFDR: numbers(h => (h % 4 === 0 ? 0.01 : 0.5)),
    };
  },
  // Niches of three types, one of no cell: the mean shares of each, its cells, and those of each type.
  niches: () => ({
    params: {}, types: ['s0', 's1', 's2'], composition: { $array: Float64Array.of(0.75, 0.25, 0, 0.125, 0.875, 0), shape: [2, 3] },
    cells: { $array: Int32Array.of(25, 15), shape: [2] }, type_cells: { $array: Int32Array.of(22, 18, 0), shape: [3] },
  }),
  // Harmony's batches, of two fields: each one's cells and how far they moved, as a share of the spread.
  harmony: (params, random) => ({
    params: {},
    batches: { field: ['donor', 'donor', 'kit'], name: ['d1', 'd2', 'v3'], cells: { $array: Int32Array.of(30, 10, 40), shape: [3] }, moved: { $array: Float64Array.from({ length: 3 }, () => random()), shape: [3] } },
  }),
  // Reference mapping's density: the reference's cells and the mapped ones on a grid of the embedding.
  ingest: (params, random) => {
    const grid = () => ({ $array: Uint32Array.from({ length: 64 * 64 }, () => Math.floor(random() * 4)), shape: [64, 64] });
    return { params: {}, density: { reference: grid(), query: grid(), extent: Float64Array.of(-5, 5, -3, 7) } };
  },
});

/**
 * The values a mark of one cell takes in a plot drawn from a record that
 * counts the cells in bins of their values (`uns.record`, by its method's
 * id): a bin holding one cell, as a count and as a share of its side's cells
 * (in float32, as a heatmap's matrix holds it, and float64, as its table).
 * Such a mark stands for that cell's own place.
 */
const ONE_CELL_BINS = Object.freeze({
  ingest: ({ value }) => [value.density.query, value.density.reference].flatMap(grid => {
    const total = grid.$array.reduce((sum, count) => sum + count, 0);
    return [1 / total, Math.fround(1 / total)];
  }),
});

/**
 * A graph of groups as PAGA writes it (`uns['paga']`): its connectivities a
 * symmetric sparse matrix with no diagonal, its tree each edge once in the
 * row of its smaller group. `pairs` and `tree` are `[a, b, value]`, a < b.
 */
function abstraction(groups, pairs, tree) {
  const csr = (entries, both) => {
    const rows = groups.map(() => []);
    for (const [a, b, value] of entries) {
      rows[a].push([b, value]);
      if (both) rows[b].push([a, value]);
    }
    for (const row of rows) row.sort((x, y) => x[0] - y[0]);
    const indptr = Int32Array.from([0, ...rows.map((_, at) => rows.slice(0, at + 1).reduce((sum, row) => sum + row.length, 0))]);
    return { $sparse: { format: 'csr', shape: [groups.length, groups.length], indptr, indices: Int32Array.from(rows.flat().map(entry => entry[0])), data: Float64Array.from(rows.flat().map(entry => entry[1])) } };
  };
  return { connectivities: csr(pairs, true), connectivities_tree: csr(tree, false), groups: 'sample', pos: { $array: new Float64Array(groups.length * 2), shape: [groups.length, 2] } };
}

/** The inputs a diagnostic reads, made up from each one's kind: a graph that joins no cell to another. */
function madeUpInputs(method, diagnostic, random) {
  const inputs = {};
  for (const role of diagnostic.reads.inputs) {
    const kind = method.inputs.find(input => input.role === role).kind;
    // The field of a root, or of categories named, is read as a labeling is: its codes and categories.
    if (kind === 'labeling' || kind === 'cell' || kind === 'categories') inputs[role] = { codes: Int32Array.from({ length: CELLS }, (_, at) => (at % 5) - 1), categories: ['s0', 's1', 's2'] };
    else if (kind === 'result') inputs[role] = Object.fromEntries(Object.values(THRESHOLD_ROLES).map(of => [of, Float32Array.from({ length: CELLS }, () => random() * 10)]));
    else if (kind === 'expression') {
      const values = Float32Array.from({ length: CELLS }, () => Math.floor(random() * 9));
      inputs[role] = { values, gene: async () => ({ values: values.slice(), unread: null }) };
    } else if (kind === 'graph') inputs[role] = { joined: async () => ({ indptr: new Int32Array(CELLS + 1), indices: new Int32Array(0) }) };
    else throw new TypeError(`A diagnostic reads an input of kind ${kind}, which this test makes nothing of: add it here.`);
  }
  return inputs;
}

/** Every finite number in a value (arrays, typed arrays and records, walked through). */
function numbersIn(value, into = new Set()) {
  if (typeof value === 'number') {
    if (Number.isFinite(value)) into.add(value);
  } else if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    for (const each of value) numbersIn(each, into);
  } else if (value !== null && typeof value === 'object') {
    for (const each of Object.values(value)) numbersIn(each, into);
  }
  return into;
}

/**
 * The values of single cells a diagnostic is handed: its elements on the cells' axis, the columns of a result it
 * reads, a gene of a matrix at a cell that has no neighbor, scaled by a total of the cells it reads (`neighborMeans`),
 * and the value a bin of one cell takes in a record that counts the cells by bins of their values.
 */
function cellValuesOf(method, elements, inputs) {
  const totals = Object.entries(elements).filter(([role]) => method.superset.find(each => each.role === role)?.structure === 'obs.numbers').map(([, element]) => element.column.values);
  const values = new Set();
  for (const [role, element] of Object.entries(elements)) {
    const output = method.superset.find(each => each.role === role) ?? method.outputs.find(each => each.role === role);
    if (['obs', 'obsm'].includes(STRUCTURES[output.structure].slot)) numbersIn(element.column?.values ?? element.frame?.values, values);
    if (output.structure === 'uns.record' && Object.hasOwn(ONE_CELL_BINS, method.id)) numbersIn(ONE_CELL_BINS[method.id](element), values);
  }
  for (const [role, input] of Object.entries(inputs)) {
    const { kind } = method.inputs.find(each => each.role === role);
    if (kind === 'result') numbersIn(input, values);
    if (kind === 'expression') {
      const { means } = neighborMeans({ columns: totals.map(() => input.values), totals, indptr: new Int32Array(CELLS + 1), indices: new Int32Array(0) });
      numbersIn(means.map(each => each.filter(value => value > 0)), values);
    }
  }
  return values;
}

/** The recipes a diagnostic is drawn for: each method's grid, and for gene selection each flavour, batched or not, by a number or by cut-offs. */
function recipesOf(method) {
  // A list an output is written for each value of is the recipe's (a fates frame's lineages): two values of it here.
  if (method.id !== 'highly-variable-genes') return parameterGrid(method).map(asked => ({ ...asked, ...listsOf(method) }));
  return HVG_FLAVOR_IDS.flatMap(flavor => [null, 'batch'].flatMap(batch => [5, ...(HVG_FLAVORS[flavor].cutoffs ? [null] : [])].map(nTop => ({
    ...method.options.defaults(), flavor, batch_key: batch, n_top_genes: nTop,
  }))));
}

test('every diagnostic a method declares has the builder that draws it', () => {
  const declared = METHODS.flatMap(method => method.diagnostics.map(diagnostic => `${method.id}:${diagnostic.id}`));
  const missing = declared.filter(name => DIAGNOSTIC_BUILDERS[name.split(':')[1]] === undefined);
  assert.deepEqual(missing, [], `diagnostics with no builder in app/compute/diagnostics.js: ${missing.join(', ')}`);
  assert.deepEqual(Object.keys(DIAGNOSTIC_MARKS).sort(), Object.keys(DIAGNOSTIC_BUILDERS).sort(), 'what a mark stands for is said of each that is drawn');
  assert.ok(declared.length >= 8, 'the Prepare methods declare their diagnostics');
});

test('every diagnostic of every recipe and flavour reads only what it declares and draws its declared axes', async () => {
  const drawn = new Set();
  for (const method of METHODS) {
    for (const params of recipesOf(method)) {
      // Each output written, and each family over a list by its role: a diagnostic reads one whole.
      const written = new Set(outputsOf(method, params).flatMap(output => [output.role, output.family]));
      for (const diagnostic of diagnosticsOf(method, params)) {
        const random = drawer(drawn.size + 7);
        // What the recipe writes of what the diagnostic declares (with the genes it ranks, `ranked`); a role it does not write reads as null.
        const ranks = diagnostic.reads.ranked ? method.ranked(params) : { flag: null, by: [] };
        const declared = [...diagnostic.reads.elements, ...(diagnostic.reads.ranked ? [ranks.flag, ...ranks.by].filter(role => role !== null) : [])];
        for (const role of declared) assert.ok(written.has(role), `${method.id} ${diagnostic.id} reads ${role}, which ${JSON.stringify(params)} does not write`);
        const elements = Object.fromEntries(declared.map(role => [role, madeUpElement(method, role, params, random)]));
        // A summary of each number's type: a list as long as the recipe and the numbers before it say.
        const summary = {};
        for (const { key, type, length } of method.summary) summary[key] = type === 'names' ? ['batch'] : type === 'numbers' ? Array.from({ length: length(params, summary) }, () => random()) : type === 'integer' ? 2 : 0.5;
        const result = resultOf(method.id, params, { summary, inputs: method.inputs.map(({ role }) => ({ role, slot: 'layers', key: role })) });
        const label = `${method.id} ${diagnostic.id} ${JSON.stringify(params)}`;
        const inputs = madeUpInputs(method, diagnostic, random);
        const { reads } = readsOf(method.id, diagnostic, elements, { params, inputs, names: Array.from({ length: GENES }, (_, at) => `G${at}`) });
        const answer = await diagnosticOf(result, diagnostic, reads);
        const plot = answer?.plot;
        assert.equal(plot?.plotType, diagnostic.plot, label);
        const cellValues = cellValuesOf(method, elements, inputs);
        const drawsACell = [...numbersIn(plot.pageData)].some(value => cellValues.has(value));
        assert.equal(answer.marks, drawsACell ? 'cells' : 'groups', `${label}: what one mark of its plot stands for`);
        if (diagnostic.axes !== null) {
          const { x, y, log } = diagnostic.axes;
          // An axis is the element it is of; of a matrix, the gene drawn and the matrix.
          const said = role => result.recipe.keys[role] ?? `${answer.picks.find(pick => pick.key === 'gene').value} · ${role}`;
          for (const page of plot.pageData) {
            assert.equal(page.yLabel, said(y), `${label}: its y axis`);
            assert.equal(page.xLabel, x === null ? 'rank' : said(x), `${label}: its x axis`);
          }
          assert.equal(plot.options.logScaleX ?? false, log.includes('x'), `${label}: its x scale`);
          assert.equal(plot.options.logScaleY ?? false, log.includes('y'), `${label}: its y scale`);
        }
        drawn.add(`${method.id}:${diagnostic.id}`);
      }
    }
  }
  const declared = METHODS.flatMap(method => method.diagnostics.map(diagnostic => `${method.id}:${diagnostic.id}`));
  assert.deepEqual([...drawn].sort(), declared.sort(), 'every declared diagnostic is drawn for a recipe that draws it');
});

test('a read a diagnostic does not declare is refused by name', async () => {
  const QC = methodOf('qc-metrics');
  const result = resultOf('qc-metrics', {});
  const [, scatter] = diagnosticsOf(QC, result.recipe.params);
  // The scatter declared without the share it is colored by.
  const narrowed = { ...scatter, reads: { ...scatter.reads, elements: scatter.reads.elements.filter(role => role !== scatter.axes.color) } };
  const reads = { made: true, method: QC, read: async () => columnRead(Float32Array.of(1, 2)), choice: {} };
  await assert.rejects(diagnosticOf(result, narrowed, reads), new RangeError(`The diagnostic 'counts-genes-mt' of qc-metrics reads the element '${scatter.axes.color}', which it does not declare.`));
});

test('a diagnostic reads the results computed from its result only where it declares them', async () => {
  const PCA = methodOf('pca');
  const result = resultOf('pca', { n_comps: 2 }, { summary: { elbow: 1 }, id: 'pca-1' });
  const [variance] = diagnosticsOf(PCA, result.recipe.params);
  const record = { value: { params: {}, variance: { $array: Float32Array.of(2, 1), shape: [2] }, variance_ratio: { $array: Float32Array.of(0.6, 0.3), shape: [2] } } };
  const undeclared = { ...variance, reads: { ...variance.reads, dependants: false } };
  await assert.rejects(diagnosticOf(result, undeclared, readsOf('pca', undeclared, { record }).reads),
    new RangeError("The diagnostic 'variance' of pca reads the results computed from it, which it does not declare."));
});

test('RNA velocity: a gene\'s portrait is its two counts as the run read them, in the view\'s colors, with the line of its ratio; the genes in the order of their fit', async () => {
  const VELOCITY = methodOf('velocity');
  const [portrait] = diagnosticsOf(VELOCITY, {});
  // Four cells: the last joined to none, and one of no counts at all.
  const [spliced, unspliced] = [Float32Array.of(4, 8, 0, 6), Float32Array.of(1, 0, 0, 3)];
  const elements = {
    spliced_counts: columnRead(Float64Array.of(10, 20, 0, 40)), unspliced_counts: columnRead(Float64Array.of(4, 4, 0, 4)),
    gamma: columnRead(Float64Array.of(0.5, NaN, 0.25, 2)), r2: columnRead(Float64Array.of(0.1, NaN, 0.8, 0.4)), genes: { column: { kind: 'booleans', values: Uint8Array.of(1, 0, 1, 0) } },
  };
  const inputs = role => ({ gene: async gene => { asked.push([role, gene]); return { values: (role === 'matrix' ? spliced : unspliced).slice(), unread: null }; } });
  const graph = { joined: async () => ({ indptr: Int32Array.of(0, 2, 3, 4, 4), indices: Int32Array.of(1, 2, 0, 0) }) };
  const asked = [];
  const result = resultOf('velocity', {}, { inputs: [{ role: 'matrix', slot: 'layers', key: 'spliced' }, { role: 'unspliced', slot: 'layers', key: 'unspliced' }] });
  const drawn = async (choice, colors = null, given = {}) => diagnosticOf(result, portrait, readsOf('velocity', portrait, elements, {
    inputs: { matrix: inputs('matrix'), unspliced: inputs('unspliced'), graph, ...given }, names: ['A', 'B', 'C', 'D'], choice, colors,
  }).reads);

  const best = await drawn({});
  assert.deepEqual(best.table, { columns: ['gene', 'velocity_r2', 'velocity_gamma', 'velocity_genes'], rows: [['C', 0.8, 0.25, 'yes'], ['D', 0.4, 2, 'no'], ['A', 0.1, 0.5, 'yes']] });
  assert.deepEqual([best.picks[0].value, best.picks[0].options.map(option => option.value)], ['C', ['C', 'D', 'A']]);
  assert.deepEqual([...asked].sort(), [['matrix', 2], ['unspliced', 2]]);
  // The median total is 15 spliced and 4 unspliced: 4, 8 and 6 of 10, 20 and 40 are 6, 6 and 2.25.
  const [page] = best.plot.pageData;
  assert.deepEqual([Array.from(page.xValues), Array.from(page.yValues)], [[4, 6, 3, 2.25], [Math.fround(1 / 3), 0.5, 0.5, 3]]);
  assert.deepEqual([page.xLabel, page.yLabel], ['C · spliced', 'C · unspliced']);
  assert.deepEqual(best.plot.options.curves, [{ x: [0, 6], y: [0, 1.5], name: 'no change: 0.25 unspliced to 1 spliced' }]);
  assert.deepEqual(best.notes, ['Above the line a cell is switching C on, below it off.']);

  // A gene that does not follow says so, and its steep line ends at the points' own height; of the two matrices the one read last is read first.
  const steep = await drawn({ gene: 'D' });
  assert.deepEqual(asked.slice(2), [[asked[1][0], 3], [asked[0][0], 3]]);
  assert.deepEqual(steep.plot.options.curves[0], { x: [0, 1.5], y: [0, 3], name: 'no change: 2 unspliced to 1 spliced' });
  assert.equal(steep.notes[1], 'D does not follow the model: no arrow reads it.');

  const key = [{ value: 'a', name: 'a', color: 'rgb(1,2,3)' }, { value: null, name: 'Missing', color: 'rgb(9,9,9)' }];
  const [colored] = (await drawn({}, { name: 'clusters', labels: ['a', 'a', null, 'a'], key })).plot.pageData;
  assert.deepEqual([colored.colorVariable, colored.colorValues, colored.categoryKey], ['clusters', ['a', 'a', null, 'a'], key]);
  const shaded = (await drawn({}, { name: 'velocity_confidence', values: Float64Array.of(1, 2, 3, 4) })).plot.options;
  assert.deepEqual(shaded.colorValues, { values: Float64Array.of(1, 2, 3, 4), label: 'velocity_confidence' });

  // Not every cell open, or genes read for some of them: what to do in the plot's place, the genes still listed; and the table alone reads no gene.
  for (const [unread, said] of [['cells', 'Open every cell it was computed on to draw this.'], ['genes', `Read genes for every cell (${GENES_READ_PLACE}) to draw this.`]]) {
    const undrawn = await drawn({}, null, { matrix: { gene: async () => ({ values: null, unread }) } });
    assert.deepEqual([undrawn.plot.pageData, undrawn.plot.options.emptyText, undrawn.table.rows.length], [[], said, 3]);
  }
  asked.length = 0;
  const { reads } = readsOf('velocity', portrait, elements, { inputs: { matrix: inputs('matrix'), unspliced: inputs('unspliced'), graph }, names: ['A', 'B', 'C', 'D'] });
  assert.deepEqual([(await diagnosticOf(result, portrait, { ...reads, tableOnly: true })).table, asked], [best.table, []]);
});

test('a result whose values are not here answers null and reads nothing', async () => {
  for (const method of METHODS) {
    for (const diagnostic of method.diagnostics) {
      const { asked, reads } = readsOf(method.id, diagnostic, {}, { made: false });
      assert.equal(await diagnosticOf(resultOf(method.id, {}), diagnostic, reads), null, `${method.id} ${diagnostic.id}`);
      assert.deepEqual(asked, [], `${method.id} ${diagnostic.id} read nothing`);
    }
  }
});

test('QC flags: the thresholds table is the record\'s, the histogram the chosen group\'s values between its bounds', async () => {
  const FLAGS = methodOf('qc-flags');
  const metrics = {
    total_counts: column('total_counts'), log1p_total_counts: column('log1p_total_counts'), log1p_n_genes_by_counts: column('log1p_n_genes_by_counts', Float64Array),
    'pct_counts_in_top.20': column('pct_counts_in_top_20_genes', Float64Array), 'total_counts_qc.mt': column('total_counts_mt'), 'pct_counts_qc.mt': column('pct_counts_mt'),
  };
  const codes = Int32Array.from(REFERENCE.samples);
  const asked = { ...FLAGS.options.defaults(), per_sample: true };
  /** QC flags per sample on `columns`: its record, its outlier flags, and its diagnostic drawn for a choice. */
  const flagsOn = columns => {
    const shape = { cells: codes.length, labelings: { groups: { categories: SAMPLES.length } }, result: { roles: Object.keys(columns) } };
    const resolved = FLAGS.kernel.resolve(asked, shape);
    const [made] = computeInline([{
      method: FLAGS, resolved, shape, keys: keysAt(FLAGS, { params: { ...asked, ...resolved.params } }).written,
      inputs: { metrics: { key: 'total_counts', columns: null }, groups: { key: 'sample', columns: null } },
      arrays: { metrics: columns, groups: { codes } }, answers: { groups: { codes: { categories: [...SAMPLES] } } },
    }]);
    const elementOf = key => made.elements.find(element => element.key === key);
    const result = resultOf('qc-flags', asked, { summary: made.summary });
    const [diagnostic] = diagnosticsOf(FLAGS, result.recipe.params);
    const elements = { outlier: { column: elementOf('outlier').column }, thresholds: { value: elementOf('outlier_thresholds').value } };
    const draw = (choice = {}, inputs = { groups: { codes, categories: [...SAMPLES] }, metrics: columns }) => diagnosticOf(result, diagnostic, readsOf('qc-flags', diagnostic, elements, { inputs, choice }).reads);
    return { record: elements.thresholds.value, outlier: elements.outlier.column, draw };
  };
  const { record, outlier, draw } = flagsOn(metrics);
  const drawn = await draw();

  // The table: a row a group and metric, every number the record's.
  assert.deepEqual(drawn.table.columns, ['group', 'metric', 'cells', 'median', 'mad', 'lower', 'upper']);
  const groupName = slot => (slot < SAMPLES.length ? SAMPLES[slot] : '(no group)');
  const expected = [];
  for (let slot = 0; slot <= SAMPLES.length; slot++) {
    for (const [metric, parts] of Object.entries(record.thresholds)) {
      if (parts.cells[slot] > 0) expected.push([groupName(slot), metric, parts.cells[slot], parts.median[slot], parts.mad[slot], parts.lower[slot], parts.upper[slot]]);
    }
  }
  assert.deepEqual(drawn.table.rows, expected);

  // The group shown first is the one with the most flags; its histogram holds that group's finite values.
  // A flag a cell holds: a masked cell (no total) holds none.
  const flagsIn = SAMPLES.map((_, slot) => [...codes.keys()].filter(cell => codes[cell] === slot && outlier.values[cell] === 1 && outlier.mask?.[cell] !== 1).length);
  assert.ok(Math.max(...flagsIn) > 0, 'the run flags cells');
  const most = flagsIn.indexOf(Math.max(...flagsIn));
  const group = drawn.picks.find(pick => pick.key === 'group');
  assert.equal(group.value, SAMPLES[most]);
  // Each metric drawn is the QC metrics column the record's metric is of; the logit of the share is not drawn.
  assert.deepEqual(drawn.picks.find(pick => pick.key === 'metric').options.map(option => option.value), Object.keys(THRESHOLD_ROLES));
  const metric = drawn.picks.find(pick => pick.key === 'metric').value;
  assert.equal(metric, 'log1p_total_counts');
  const values = [...metrics.log1p_total_counts].filter((value, cell) => codes[cell] === most && Number.isFinite(value));
  assert.deepEqual([...drawn.plot.pageData[0].values], values);
  assert.deepEqual(drawn.plot.options.referenceLines, [
    { x: record.thresholds.log1p_total_counts.lower[most], label: 'lower' }, { x: record.thresholds.log1p_total_counts.upper[most], label: 'upper' },
  ]);
  assert.deepEqual(drawn.notes, [], 'a metric with bounds in the group drawn: nothing to say');

  // Another group and metric chosen: the top share drawn from the QC metrics role it is of.
  const chosen = await draw({ group: 's2', metric: 'pct_counts_in_top_20_genes' });
  assert.equal(chosen.plot.pageData[0].pageName, 's2');
  assert.equal(chosen.plot.pageData[0].variableInfo.name, 'pct_counts_in_top_20_genes');
  assert.deepEqual([...chosen.plot.pageData[0].values], [...metrics['pct_counts_in_top.20']].filter((value, cell) => codes[cell] === 2 && Number.isFinite(value)));
  // Then a grouping gone from the dataset: every cell together, said so.
  const whole = await draw({}, { groups: { gone: true }, metrics });
  assert.equal(whole.plot.pageData[0].values.length, [...metrics.log1p_total_counts].filter(Number.isFinite).length);
  assert.match(whole.notes.join(' '), /no longer in the dataset/);
  assert.deepEqual(whole.table, drawn.table, 'the thresholds are the record\'s whatever the grouping reads now');

  // A top share of one value in most of s1's cells, the rest far from it: its deviation there is 0. Drawn in s1, the
  // top share has no bounds to draw and a note says it flags nothing; total counts, which vary there, keep theirs.
  const s1 = SAMPLES.indexOf('s1');
  const flat = flagsOn({ ...metrics, 'pct_counts_in_top.20': metrics['pct_counts_in_top.20'].map((value, cell) => (codes[cell] !== s1 ? value : cell % 9 === 0 ? 95 : 40)) });
  assert.equal(flat.record.thresholds.pct_counts_in_top_20_genes.mad[s1], 0);
  const noDeviation = await flat.draw({ group: 's1', metric: 'pct_counts_in_top_20_genes' });
  assert.equal(noDeviation.plot.pageData[0].pageName, 's1');
  assert.deepEqual(noDeviation.plot.options.referenceLines, [], 'no bounds where the deviation is 0');
  assert.equal(noDeviation.notes.length, 1, 'the deviation of 0, said');
  const varies = await flat.draw({ group: 's1', metric: 'log1p_total_counts' });
  assert.deepEqual(varies.plot.options.referenceLines.map(line => line.label), ['lower', 'upper']);
  assert.deepEqual(varies.notes, []);
});

test('QC metrics: each metric\'s cells, median and deviation over the cells that have it; total counts against genes a point a cell, colored by the mitochondrial share where it was asked', async () => {
  const QC = methodOf('qc-metrics');
  const result = resultOf('qc-metrics', {});
  const logTotal = column('log1p_total_counts');
  const logGenes = column('log1p_n_genes_by_counts');
  const total = column('total_counts');
  const genes = Int32Array.from(REFERENCE.obs.n_genes_by_counts.values, value => value ?? 0);
  // anndata's mask: 1 at a cell that holds no value.
  const mask = Uint8Array.from(REFERENCE.obs.n_genes_by_counts.values, value => (value === null ? 1 : 0));
  const mt = column('pct_counts_mt');
  const elements = {
    log1p_total_counts: columnRead(logTotal), log1p_n_genes_by_counts: columnRead(logGenes),
    total_counts: columnRead(total), n_genes_by_counts: { column: { kind: 'nullable-integer', values: genes, mask } },
    'pct_counts_qc.mt': columnRead(mt),
  };
  const [distributions, scatter] = diagnosticsOf(QC, result.recipe.params);
  assert.equal(scatter.id, 'counts-genes-mt');
  const drawn = await diagnosticOf(result, distributions, readsOf('qc-metrics', distributions, elements).reads);
  assert.deepEqual(drawn.table.columns, ['metric', 'cells', 'median', 'mad']);
  for (const [at, values] of [logTotal, logGenes].entries()) {
    const { median, mad, cells } = medianMad(values);
    assert.deepEqual(drawn.table.rows[at].slice(1), [cells, median, mad]);
  }
  // The histogram is handed the column as read; it draws the cells that hold a value.
  assert.equal(drawn.plot.pageData[0].values, logTotal);
  const genesChosen = await diagnosticOf(result, distributions, readsOf('qc-metrics', distributions, elements, { choice: { metric: 'log1p_n_genes_by_counts' } }).reads);
  assert.equal(genesChosen.plot.pageData[0].variableInfo.name, 'log1p_n_genes_by_counts');
  const points = await diagnosticOf(result, scatter, readsOf('qc-metrics', scatter, elements).reads);
  assert.equal(points.table, null, 'a point a cell is no table');
  // Every cell, as read (a masked count NaN): the scatter draws those with both numbers.
  assert.equal(points.plot.pageData[0].xValues, total);
  assert.deepEqual([...points.plot.pageData[0].yValues], [...genes].map((value, cell) => (mask[cell] === 1 ? NaN : value)));
  assert.equal(points.plot.options.pointLayer, true);
  assert.equal(points.plot.options.colorValues.values, mt);
  assert.equal(points.plot.options.colorValues.label, 'pct_counts_mt');
  // With no mitochondrial family asked, the share is no element of the result: the points are not colored and it is not read.
  const ribo = resultOf('qc-metrics', { qc_vars: ['ribo'] });
  const [, riboScatter] = diagnosticsOf(QC, ribo.recipe.params);
  assert.equal(riboScatter.id, 'counts-genes');
  const plain = readsOf('qc-metrics', riboScatter, elements);
  assert.equal((await diagnosticOf(ribo, riboScatter, plain.reads)).plot.options.colorValues, undefined);
  assert.deepEqual(plain.asked.sort(), ['n_genes_by_counts', 'total_counts']);
});

test('gene selection: the table\'s selected genes are its highly_variable, ranked as compute.result ranks them; each flavour\'s plot on its axes, with its cut', async () => {
  const HVG = methodOf('highly-variable-genes');
  const names = ['A', 'B', 'C', 'D', 'E', 'F'];
  const marked = Uint8Array.from([1, 0, 1, 1, 0, 0]);
  const means = Float32Array.from([0.5, 1, 2, 0.1, 3, NaN]);
  const dispersions = Float32Array.from([2, 0.1, 3, 2, 0.5, NaN]);
  const result = resultOf('highly-variable-genes', { flavor: 'seurat', n_top_genes: 3 });
  const elements = { highly_variable: columnRead(marked), means: columnRead(means), dispersions_norm: columnRead(dispersions) };
  const [diagnostic] = diagnosticsOf(HVG, result.recipe.params);
  assert.equal(diagnostic.id, 'dispersions');
  const read = readsOf('highly-variable-genes', diagnostic, elements, { names, params: result.recipe.params });
  const drawn = await diagnosticOf(result, diagnostic, read.reads);
  assert.ok(read.asked.includes('names:highly_variable'), 'the genes are named on the axis of the selection');
  assert.deepEqual(drawn.table.columns, ['gene', 'mean', 'dispersions_norm', 'highly_variable', 'rank']);
  const { by, order } = HVG.ranked(result.recipe.params);
  const ranked = rankedGenes(marked, by.map(role => elements[role]?.column.values ?? null), order).map(gene => names[gene]);
  assert.deepEqual(drawn.table.rows.filter(row => row[3] === 'true').map(row => row[0]), ranked, 'C (3), then A and D (2, the first in the file first)');
  assert.deepEqual(drawn.table.rows.filter(row => row[3] === 'true').map(row => row[4]), [1, 2, 3]);
  assert.deepEqual(drawn.table.rows.map(row => row[0]), ['C', 'A', 'D', 'E', 'B', 'F'], 'the others after, by their dispersion, one with none last');
  // Genes selected with no rank (Pearson residuals' genes ranked in no batch, past the floor) follow, in file order.
  assert.deepEqual(rankedGenes(Uint8Array.from([1, 1, 1, 1, 1, 0]), [Float64Array.from([NaN, 1, NaN, 0, NaN, 2])], ['ascending']), [3, 1, 0, 2, 4]);
  assert.deepEqual(drawn.plot.pageData.map(page => [page.pageName, page.pointNames, [...page.xValues], [...page.yValues]]), [
    ['Selected', ['A', 'C', 'D'], [0.5, 2, Math.fround(0.1)], [2, 3, 2]],
    ['Not selected', ['B', 'E', 'F'], [1, 3, NaN], [Math.fround(0.1), 0.5, NaN]],
  ]);
  assert.equal(drawn.plot.options.referenceLines, undefined, 'a number of genes asked draws no cut-offs');

  // seurat by its cut-offs: the four lines of mean and dispersion, each at its own cut-off.
  const cut = resultOf('highly-variable-genes', { flavor: 'seurat', n_top_genes: null, min_mean: 0.0125, max_mean: 3, min_disp: 0.5, max_disp: 10 });
  const byCutoffs = await diagnosticOf(cut, diagnostic, readsOf('highly-variable-genes', diagnostic, elements, { names, params: cut.recipe.params }).reads);
  assert.deepEqual(byCutoffs.plot.options.referenceLines, [
    { axis: 'x', value: 0.0125, label: 'least mean' }, { axis: 'x', value: 3, label: 'most mean' },
    { axis: 'y', value: 0.5, label: 'least dispersion' }, { axis: 'y', value: 10, label: 'most dispersion' },
  ]);

  // Each flavour's statistic against the mean on its declared axes: seurat_v3's variances and Pearson's residual variances on log axes.
  for (const [flavor, y, id] of [['seurat_v3', 'variances', 'variances'], ['pearson_residuals', 'residual_variances', 'residuals']]) {
    const of = resultOf('highly-variable-genes', { flavor, n_top_genes: 2 });
    const [plotted] = diagnosticsOf(HVG, of.recipe.params);
    assert.equal(plotted.id, id);
    const statistic = Float32Array.from([4, 1, 9, 2, 0.5, 3]);
    const rank = Float32Array.from([2, NaN, 1, NaN, NaN, NaN]);
    const flavorDrawn = await diagnosticOf(of, plotted, readsOf('highly-variable-genes', plotted, {
      highly_variable: columnRead(Uint8Array.from([1, 0, 1, 0, 0, 0])), means: columnRead(means), [y]: columnRead(statistic), highly_variable_rank: columnRead(rank),
    }, { names, params: of.recipe.params }).reads);
    assert.deepEqual([flavorDrawn.plot.options.logScaleX, flavorDrawn.plot.options.logScaleY], [true, true], flavor);
    assert.deepEqual(flavorDrawn.plot.pageData.map(page => [page.xLabel, page.yLabel]), [['means', y], ['means', y]], flavor);
    assert.deepEqual(flavorDrawn.table.rows.filter(row => row[3] === 'true').map(row => row[0]), ['C', 'A'], `${flavor}: by its rank`);
  }

  // The deviance: its genes by rank, the cut after the last gene selected, on a log axis.
  const deviance = resultOf('highly-variable-genes', { flavor: 'deviance', n_top_genes: 2 });
  const devianceElements = { highly_variable: columnRead(Uint8Array.from([0, 1, 1, 0])), binomial_deviance: columnRead(Float32Array.from([5, 9, 7, 1])) };
  const [byRank] = diagnosticsOf(HVG, deviance.recipe.params);
  const devianceDrawn = await diagnosticOf(deviance, byRank, readsOf('highly-variable-genes', byRank, devianceElements, { names: names.slice(0, 4), params: deviance.recipe.params }).reads);
  assert.deepEqual([...devianceDrawn.plot.pageData[0].xValues], [1, 2]);
  assert.deepEqual(devianceDrawn.plot.options.referenceLines, [{ axis: 'x', value: 2.5, label: '2 genes selected' }]);
  assert.equal(devianceDrawn.plot.options.logScaleY, true);
});

test('PCA: the variance table is its record\'s variance ratio, the elbow and the components each result computed from it reads marked', async () => {
  const PCA = methodOf('pca');
  const ratio = Float32Array.from([0.5, 0.25, 0.125, 0.0625]);
  const variance = Float32Array.from([8, 4, 2, 1]);
  const result = resultOf('pca', { n_comps: 4 }, { summary: { elbow: 2 }, id: 'pca-1' });
  const record = { value: { params: {}, variance: { $array: variance, shape: [4] }, variance_ratio: { $array: ratio, shape: [4] } } };
  const latent = columns => ({ role: 'rep', slot: 'obsm', key: 'X_pca', from: { result: 'pca-1' }, columns });
  const neighbors = { id: 'n-1', method: 'neighbors', recipe: { inputs: [latent([0, 3])] } };
  const [diagnostic] = diagnosticsOf(PCA, result.recipe.params);
  const drawn = await diagnosticOf(result, diagnostic, readsOf('pca', diagnostic, { record }, { results: [neighbors] }).reads);
  assert.deepEqual(drawn.table.columns, ['component', 'variance', 'variance_ratio', 'cumulative']);
  assert.deepEqual(drawn.table.rows.map(row => row[2]), [...ratio]);
  assert.deepEqual(drawn.table.rows.map(row => row[3]), [0.5, 0.75, 0.875, 0.9375]);
  assert.deepEqual(drawn.plot.pageData[0].heights, [...ratio]);
  assert.deepEqual(drawn.plot.options.markers, [{ category: 'PC2', label: 'elbow' }, { category: 'PC3', label: 'neighbors' }]);
  // Read again, as a remade result is: the same answer.
  assert.deepEqual(await diagnosticOf(result, diagnostic, readsOf('pca', diagnostic, { record }, { results: [neighbors] }).reads), drawn);
  // A result that reads every column (none named) marks the last component; any method's result that reads them is
  // marked by its method's title, and one of another decomposition is not.
  const every = { id: 'n-2', method: 'neighbors', recipe: { inputs: [latent(null)] } };
  const layout = { id: 'u-1', method: 'umap', recipe: { inputs: [{ ...latent([0, 1]), role: 'rep' }] } };
  const elsewhere = { id: 'n-3', method: 'neighbors', recipe: { inputs: [{ ...latent([0, 2]), from: { result: 'pca-2' } }] } };
  const marked = await diagnosticOf(result, diagnostic, readsOf('pca', diagnostic, { record }, { results: [every, layout, elsewhere] }).reads);
  assert.deepEqual(marked.plot.options.markers, [{ category: 'PC2', label: 'elbow' }, { category: 'PC4', label: 'neighbors' }, { category: 'PC1', label: 'UMAP' }]);
  // With no elbow in its summary (a file's own uns['pca']), none is marked.
  const stored = await diagnosticOf(resultOf('pca', { n_comps: 4 }, { id: 'pca-1' }), diagnostic, readsOf('pca', diagnostic, { record }).reads);
  assert.deepEqual(stored.plot.options.markers, []);
});

/** numpy's quantile (linear) of the finite values, by sorting: the reference the worker's order statistics must equal. */
function quantile(values, p) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const h = (sorted.length - 1) * p;
  const i = Math.floor(h);
  return i + 1 >= sorted.length ? sorted[i] : sorted[i] + (h - i) * (sorted[i + 1] - sorted[i]);
}

test('diffusion map: one bar an eigenvalue, the largest gap marked and the connected parts\' stationary ones said, the table its record\'s', async () => {
  const DIFFMAP = methodOf('diffmap');
  const evals = Float64Array.of(1, 1, 0.96, 0.9, 0.5, 0.45, NaN);
  const result = resultOf('diffmap', { n_comps: 7 }, { summary: { segments: 2, gap: 4 } });
  const [diagnostic] = diagnosticsOf(DIFFMAP, result.recipe.params);
  assert.equal(diagnostic.id, 'eigenvalues');
  const record = { value: { $array: evals, shape: [7] } };
  const drawn = await diagnosticOf(result, diagnostic, readsOf('diffmap', diagnostic, { evals: record }).reads);
  assert.deepEqual(drawn.table.columns, ['component', 'eigenvalue', 'gap_after']);
  assert.deepEqual(drawn.table.rows.map(row => row[1]), [1, 1, 0.96, 0.9, 0.5, 0.45, null], 'its record\'s, a component the graph holds none of blank');
  assert.deepEqual(drawn.table.rows.map(row => row[2]), [0, 1 - 0.96, 0.96 - 0.9, 0.9 - 0.5, 0.5 - 0.45, null, null]);
  assert.deepEqual(drawn.plot.pageData[0].categories, ['DC0', 'DC1', 'DC2', 'DC3', 'DC4', 'DC5', 'DC6']);
  assert.deepEqual(drawn.plot.options.markers, [{ category: 'DC3', label: 'largest gap' }]);
  assert.deepEqual(drawn.notes, ['DC0 to DC1 are the stationary components of the graph\'s 2 connected parts.']);
  // One connected part: its one stationary component needs no word.
  const one = await diagnosticOf(resultOf('diffmap', { n_comps: 7 }, { summary: { segments: 1, gap: 3 } }), diagnostic, readsOf('diffmap', diagnostic, { evals: record }).reads);
  assert.deepEqual([one.plot.options.markers, one.notes], [[{ category: 'DC2', label: 'largest gap' }], []]);
});

test('a layout by iteration: one bar an iteration named by its list\'s label, a list that falls over decades on a log scale; the table each iteration\'s', async () => {
  const DRAW_GRAPH = methodOf('draw-graph');
  const moved = [0.9, 0.2, 0.05, 0.004];
  const result = resultOf('draw-graph', { maxiter: 40 }, { summary: { movement: 0.004, movement_by_iteration: moved, movement_iterations: [10, 20, 30, 40] } });
  const [diagnostic] = diagnosticsOf(DRAW_GRAPH, result.recipe.params);
  assert.equal(diagnostic.id, 'by-iteration');
  const drawn = await diagnosticOf(result, diagnostic, readsOf('draw-graph', diagnostic, {}).reads);
  assert.equal(drawn.plot.plotType, 'barplot');
  assert.deepEqual(drawn.plot.pageData[0].categories, ['10', '20', '30', '40']);
  assert.deepEqual(drawn.plot.pageData[0].heights, moved);
  assert.equal(drawn.plot.pageData[0].heightsLabel, 'Movement by iteration');
  assert.equal(drawn.plot.options.logScale, true);
  assert.deepEqual(drawn.table, { columns: ['iteration', 'movement_by_iteration'], rows: [[10, 0.9], [20, 0.2], [30, 0.05], [40, 0.004]] });
  // t-SNE's divergence, estimated at the iterations its second list names, within two powers of ten: a linear scale.
  const TSNE = methodOf('tsne');
  const tsne = resultOf('tsne', {}, { summary: { kl_by_iteration: [14.4, 3.1, 0.4], kl_iterations: [50, 100, 150] } });
  const [divergence] = diagnosticsOf(TSNE, tsne.recipe.params);
  const kl = await diagnosticOf(tsne, divergence, readsOf('tsne', divergence, {}).reads);
  assert.deepEqual([kl.plot.pageData[0].categories, kl.plot.options.logScale], [['50', '100', '150'], false]);
  // A movement of 0 (nothing moved) has no place on a log scale.
  const still = await diagnosticOf(resultOf('draw-graph', { maxiter: 25 }, { summary: { movement: 0, movement_by_iteration: [0.5, 0.001, 0], movement_iterations: [10, 20, 25] } }), diagnostic, readsOf('draw-graph', diagnostic, {}).reads);
  assert.equal(still.plot.options.logScale, false);
});

test('DPT: the pseudotime by the root\'s field, the root\'s group first and outlined, the others by their median; the table its quartiles and the cells not reached', async () => {
  const DPT_METHOD = methodOf('dpt');
  const categories = ['Ductal', 'Alpha', 'Beta', 'Gone'];
  const random = drawer(11);
  // 300 cells: Ductal early, Beta late, Alpha between; a few cells unreached and a few in no category.
  const codes = Int32Array.from({ length: 300 }, (_, cell) => (cell % 29 === 5 ? -1 : cell % 3));
  const pseudotime = Float32Array.from(codes, (code, cell) => (cell % 17 === 2 ? NaN : [0.1, 0.5, 0.9][Math.max(code, 0)] + random() * 0.2));
  const root = { field: 'clusters', category: 'Ductal', cell: null };
  const result = resultOf('dpt', { root }, { summary: { cells: 300, root_cell: 3, reached: 280, unreached: 20 }, inputs: [{ role: 'root', key: 'clusters' }] });
  const [diagnostic] = diagnosticsOf(DPT_METHOD, result.recipe.params);
  assert.equal(diagnostic.id, 'by-group');
  const read = readsOf('dpt', diagnostic, { pseudotime: columnRead(pseudotime) }, { inputs: { root: { codes, categories } } });
  const drawn = await diagnosticOf(result, diagnostic, read.reads);
  assert.deepEqual(read.asked.sort(), ['input:root', 'pseudotime']);
  assert.deepEqual(drawn.table.columns, ['group', 'cells', 'mean', 'median', 'q25', 'q75', 'without_value']);
  // The root's group first, then by median; a category with no cell is no row; the cells in none last.
  assert.deepEqual(drawn.table.rows.map(row => row[0]), ['Ductal', 'Alpha', 'Beta', '(no group)']);
  for (const row of drawn.table.rows) {
    const slot = row[0] === '(no group)' ? -1 : categories.indexOf(row[0]);
    const cells = [...codes.keys()].filter(cell => codes[cell] === slot);
    const values = cells.map(cell => pseudotime[cell]);
    const finite = values.filter(Number.isFinite);
    assert.equal(row[1], cells.length, `${row[0]}: its cells`);
    assert.ok(Math.abs(row[2] - finite.reduce((sum, value) => sum + value, 0) / finite.length) < 1e-12, `${row[0]}: its mean`);
    assert.deepEqual(row.slice(3, 6), [0.5, 0.25, 0.75].map(p => quantile(values, p)), `${row[0]}: its quartiles, numpy's`);
    assert.equal(row[6], values.length - finite.length, `${row[0]}: its cells not reached`);
  }
  // The plot: a box a group with a value, as the table orders them, the root's outlined.
  assert.equal(drawn.plot.plotType, 'boxplot');
  assert.deepEqual(drawn.plot.pageData.map(page => page.pageName), ['Ductal', 'Alpha', 'Beta', '(no group)']);
  assert.deepEqual(drawn.plot.options.emphasis, ['Ductal']);
  assert.ok(drawn.plot.pageData.every(page => page.values.every(Number.isFinite)), 'a box holds the values reached');
  // Each box named on the axis, no legend says the groups again.
  const { default: boxplot } = await import('../assets/js/app/analysis/plots/types/boxplot.js');
  assert.equal(boxplot.buildLayout(drawn.plot.pageData, { ...boxplot.defaultOptions, ...drawn.plot.options }).showlegend, false);
  // A root picked in a group no longer in the field: none outlined, every group by its median.
  const elsewhere = resultOf('dpt', { root: { field: 'clusters', category: 'Renamed', cell: 4 } });
  const moved = await diagnosticOf(elsewhere, diagnostic, readsOf('dpt', diagnostic, { pseudotime: columnRead(pseudotime) }, { inputs: { root: { codes, categories } } }).reads);
  assert.deepEqual(moved.plot.options.emphasis, []);
  assert.deepEqual(moved.table.rows.map(row => row[0]), ['Ductal', 'Alpha', 'Beta', '(no group)']);
  // The root's field gone from the dataset: every cell together, said so.
  const gone = await diagnosticOf(result, diagnostic, readsOf('dpt', diagnostic, { pseudotime: columnRead(pseudotime) }, { inputs: { root: { gone: true } } }).reads);
  assert.deepEqual(gone.table.rows.map(row => [row[0], row[1]]), [['every cell', 300]]);
  assert.match(gone.notes.join(' '), /clusters is no longer in the dataset/);
});

test('batch mixing before and after: two boxes a cell type side by side, before first, by the median after; the index drawn chosen above the plot; the table both medians of each index', async () => {
  const MIXING = methodOf('batch-mixing');
  const params = { batch_key: 'donor', label_key: 'cell_type', compare_to: 'X_pca' };
  const result = resultOf('batch-mixing', params);
  const [only, ...others] = diagnosticsOf(MIXING, result.recipe.params);
  assert.deepEqual([only.id, others.length], ['before-after', 0], 'in place of the plot of the one space');
  // Three types; the third cell of the first has no index before, the last type none in either.
  const codes = Int32Array.of(0, 0, 0, 1, 1, 1, 2, 2);
  const elements = {
    ilisi: columnRead(Float32Array.of(3, 4, 5, 1, 2, 2.5, NaN, NaN)), ilisi_before: columnRead(Float32Array.of(1, 1.5, NaN, 1, 1, 1.5, NaN, NaN)),
    clisi: columnRead(Float32Array.of(1, 1, 1, 1.5, 2, 2, NaN, NaN)), clisi_before: columnRead(Float32Array.of(1, 1, 1, 1, 1, 1, NaN, NaN)),
  };
  const inputs = { labels: { codes, categories: ['T', 'B', 'NK'] } };
  const drawn = choice => diagnosticOf(result, only, readsOf('batch-mixing', only, elements, { inputs, choice }).reads);
  const first = await drawn({});
  assert.deepEqual(first.plot.pageData.map(({ pageName, series, values }) => [pageName, series, [...values]]), [
    ['B', 'Before', [1, 1, 1.5]], ['B', 'After', [1, 2, 2.5]], ['T', 'Before', [1, 1.5]], ['T', 'After', [3, 4, 5]],
  ]);
  assert.deepEqual(first.table, {
    columns: ['group', 'cells', 'donor_lisi_before_median', 'donor_lisi_median', 'cell_type_lisi_before_median', 'cell_type_lisi_median'],
    rows: [['B', 3, 1, 2, 1, 2], ['T', 3, 1.25, 4, 1, 1], ['NK', 2, null, null, null, null]],
  });
  assert.deepEqual(first.picks, [{ key: 'values', label: 'Values', options: [{ value: 'donor_lisi', label: 'donor_lisi' }, { value: 'cell_type_lisi', label: 'cell_type_lisi' }], value: 'donor_lisi' }]);
  assert.deepEqual(first.notes, ['Left box before, right box after'], 'the preview has no legend');
  const second = await drawn({ values: 'cell_type_lisi' });
  assert.deepEqual([second.plot.valueLabel, second.plot.pageData.map(page => page.pageName)], ['cell_type_lisi', ['T', 'T', 'B', 'B']]);
  // Side by side: a series has one color and one legend entry, and no box a width that would put it over the other.
  const traces = boxplot.buildTraces(first.plot.pageData, first.plot.options, null);
  assert.deepEqual(traces.map(trace => [trace.x0, trace.name, trace.offsetgroup, trace.showlegend, trace.width]), [['B', 'Before', true], ['T', 'Before', false], ['B', 'After', true], ['T', 'After', false]].map(([at, name, listed]) => [at, name, name, listed, 0]));
  assert.deepEqual([traces[0].line.color === traces[1].line.color, traces[0].line.color === traces[2].line.color], [true, false]);
  assert.throws(() => boxplot.buildTraces([{ ...first.plot.pageData[0], series: undefined }, first.plot.pageData[1]], first.plot.options, null), { code: 'plot-series' });
  // A number read once has no before.
  const odd = { ...only, reads: { ...only.reads, elements: ['ilisi'] } };
  await assert.rejects(diagnosticOf(result, odd, readsOf('batch-mixing', odd, elements, { inputs }).reads), { code: 'diagnostic-pairs' });
});

test('hashtag samples: one bar a hashtag, its singlets, in the panel\'s order; the table its cutoff and background beside them', async () => {
  const method = methodOf('hashtags');
  const diagnostic = diagnosticsOf(method, method.options.defaults()).find(each => each.id === 'cells-by-hashtag');
  const result = resultOf('hashtags', {}, {});
  const read = readsOf('hashtags', diagnostic, { record: { value: MADE_UP_RECORDS.hashtags() } });
  const drawn = await diagnosticOf(result, diagnostic, read.reads);
  assert.deepEqual([drawn.plot.pageData[0].categories, drawn.plot.pageData[0].heights, drawn.marks], [['tag b', 'tag a', 'tag c'], [70, 65, 0], 'groups']);
  assert.deepEqual(drawn.table, { columns: ['hashtag', 'singlets', 'cutoff', 'background_mean', 'background_cells'], rows: [['tag b', 70, 44, 11.5, 90], ['tag a', 65, 61, 20.25, 80], ['tag c', 0, 0, 0, 0]] });
});

test('how far a correction moved each batch: one bar a batch of its record, the farthest first, a batch named under its field where it corrected for several', async () => {
  // A method of the family integration declares it: its record's `batches`.
  const method = { ...methodOf('ingest'), id: 'a-correction' };
  const diagnostic = { id: 'moved-by-batch', title: 'How far each batch moved', plot: 'barplot', when: null, axes: null, reads: { summary: [], elements: ['record'], inputs: [], ranked: false, dependants: false, siblings: null } };
  const result = { id: 'c', method: method.id, summary: null, recipe: { params: {}, keys: { record: 'harmony' }, inputs: [], scope: { cells: null, n: 0 } } };
  const drawn = batches => diagnosticOf(result, diagnostic, { made: true, method, choice: {}, read: async () => ({ value: { batches } }) });
  const one = await drawn({ field: ['donor', 'donor', 'donor'], name: ['d1', 'd2', 'd3'], cells: { $array: Int32Array.of(10, 1, 20), shape: [3] }, moved: { $array: Float64Array.of(0.25, 1, 0.5), shape: [3] } });
  assert.deepEqual([one.plot.pageData[0].categories, one.plot.pageData[0].heights, one.marks], [['d2', 'd3', 'd1'], [1, 0.5, 0.25], 'groups']);
  assert.deepEqual(one.table, { columns: ['batch', 'cells', 'moved'], rows: [['d2', 1, 1], ['d3', 20, 0.5], ['d1', 10, 0.25]] });
  const two = await drawn({ field: ['donor', 'tech'], name: ['1', '1'], cells: [3, 3], moved: [0.5, 0.75] });
  assert.deepEqual(two.table.rows.map(row => row[0]), ['tech: 1', 'donor: 1']);
});

test('neighborhoods by change: those tested, by spatial FDR, each with its log fold change and the fold itself beside it', async () => {
  const method = methodOf('condition-enrichment');
  const params = { condition: { field: 'state', reference: 'control', test: 'treated' }, sample_key: 'donor' };
  const numbers = values => ({ $array: Float64Array.from(values), shape: [values.length] });
  const record = {
    params: { reference: 'control', test: 'treated', alpha: 0.1 },
    size: numbers([20, 30, 40, 50]), logFC: numbers([-2, 3, NaN, 0.5]), PValue: numbers([0.02, 0.001, NaN, 0.6]), SpatialFDR: numbers([0.04, 0.002, NaN, 0.7]),
  };
  const result = resultOf('condition-enrichment', params);
  const diagnostic = method.diagnostics.find(({ id }) => id === 'neighborhoods');
  const drawn = await diagnosticOf(result, diagnostic, readsOf('condition-enrichment', diagnostic, { record: { value: record } }).reads);
  assert.deepEqual(drawn.table, {
    columns: ['neighborhood', 'cells', 'logFC', 'fold_change', 'p_value', 'spatial_fdr'],
    rows: [[2, 30, 3, 8, 0.001, 0.002], [1, 20, -2, 0.25, 0.02, 0.04], [4, 50, 0.5, 1.41, 0.6, 0.7]],
  });
  assert.deepEqual(drawn.notes, ['1 neighborhood held no cell of the samples tested and is not drawn.']);
});

test('where a mapping\'s cells land: a bin at its place on the embedding, up and right as there, and its share of its side\'s cells', async () => {
  const method = methodOf('ingest');
  const result = resultOf('ingest', {});
  const diagnostic = diagnosticsOf(method, result.recipe.params).find(({ id }) => id === 'placement');
  // Two by two bins of the axes 0 to 2 and 10 to 12, by rows from the lowest: three cells low on the left, one high on the right.
  const grid = counts => ({ $array: Uint32Array.from(counts), shape: [2, 2] });
  const record = { params: {}, density: { query: grid([3, 0, 0, 1]), reference: grid([0, 5, 5, 0]), extent: Float64Array.of(0, 2, 10, 12) } };
  const { plot, table } = await diagnosticOf(result, diagnostic, readsOf('ingest', diagnostic, { record: { value: record } }).reads);
  const { genes, groupNames, values, nCols } = plot.pageData.matrix;
  assert.deepEqual(genes.map(Number), [0.5, 1.5], 'to the right');
  assert.deepEqual(groupNames.map(Number), [11.5, 10.5], 'from the top');
  assert.deepEqual(genes.map((_, x) => groupNames.map((_, y) => values[x * nCols + y])), [[0, 0.75], [0.25, 0]]);
  assert.deepEqual(table.rows.map(row => row.map(Number)), [[0.5, 10.5, 0.75, 0], [1.5, 10.5, 0, 0.5], [0.5, 11.5, 0, 0.5], [1.5, 11.5, 0.25, 0]]);
});

test('the embedding density by its groups: each group\'s spread on its own scale, by median, the cells of no density counted; over every cell, no plot', async () => {
  const DENSITY = methodOf('embedding-density');
  const categories = ['Tight', 'Loose', 'Flat'];
  // Each group scaled to [0, 1] on its own: Tight's cells near its densest, Loose's spread, Flat's two cells none.
  const codes = Int32Array.from({ length: 90 }, (_, cell) => (cell < 2 ? 2 : cell % 13 === 0 ? -1 : cell % 2));
  const density = Float32Array.from(codes, (code, cell) => (code === 2 || code === -1 ? NaN : code === 0 ? 0.6 + (cell % 9) / 20 : (cell % 11) / 10));
  const result = resultOf('embedding-density', { groupby: 'clusters' }, { inputs: [{ role: 'embedding', key: 'X_umap' }, { role: 'groups', key: 'clusters' }] });
  const [diagnostic] = diagnosticsOf(DENSITY, result.recipe.params);
  assert.deepEqual([diagnostic.id, diagnostic.title], ['by-group', 'Density by group']);
  const read = readsOf('embedding-density', diagnostic, { density: columnRead(density) }, { inputs: { groups: { codes, categories } } });
  const drawn = await diagnosticOf(result, diagnostic, read.reads);
  assert.deepEqual(read.asked.sort(), ['density', 'input:groups']);
  assert.deepEqual(drawn.table.columns, ['group', 'cells', 'mean', 'median', 'q25', 'q75', 'without_value']);
  // No root: every group by its median, a group with no density after those with one, the cells of none last.
  assert.deepEqual(drawn.table.rows.map(row => row[0]), ['Loose', 'Tight', 'Flat', '(no group)']);
  for (const row of drawn.table.rows) {
    const slot = row[0] === '(no group)' ? -1 : categories.indexOf(row[0]);
    const values = [...codes.keys()].filter(cell => codes[cell] === slot).map(cell => density[cell]);
    assert.equal(row[1], values.length, `${row[0]}: its cells`);
    assert.deepEqual(row.slice(3, 6), [0.5, 0.25, 0.75].map(p => quantile(values, p)), `${row[0]}: its quartiles, numpy's`);
    assert.equal(row[6], values.filter(value => !Number.isFinite(value)).length, `${row[0]}: its cells with no density`);
  }
  assert.deepEqual(drawn.plot.pageData.map(page => page.pageName), ['Loose', 'Tight'], 'a box a group with a density');
  assert.deepEqual(drawn.plot.options.emphasis, []);
  // The groups' field gone from the dataset: every cell together, said so.
  const gone = await diagnosticOf(result, diagnostic, readsOf('embedding-density', diagnostic, { density: columnRead(density) }, { inputs: { groups: { gone: true } } }).reads);
  assert.deepEqual(gone.table.rows.map(row => [row[0], row[1]]), [['every cell', 90]]);
  assert.equal(gone.notes.length, drawn.notes.length + 1, 'the groups gone are noted');
  assert.ok(gone.notes.some(note => note.includes('clusters') && !drawn.notes.includes(note)), 'the note names the field');
  // A density over every cell is one scale for all: there is nothing by group to draw.
  assert.deepEqual(diagnosticsOf(DENSITY, resultOf('embedding-density', {}).recipe.params), []);
});

test('PAGA: the connectivities of its record by the groups it ran on, the tree dotted, the groups by a walk of the tree from the largest', async () => {
  const PAGA = methodOf('paga');
  const counted = exampleCounted(makeStream(5), { n: 400, groups: 6, neighbors: 7, ungrouped: 9, spare: 2 });
  const categories = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'none'];
  const params = { ...PAGA.options.defaults(), groups: 'clusters' };
  const shape = { cells: counted.codes.length, entriesMost: counted.indices.length, labelings: { groups: { key: 'clusters', categories: categories.length } }, distances: true };
  const resolved = PAGA.kernel.resolve(params, shape);
  const [made] = computeInline([{
    method: PAGA, params, resolved, shape, keys: keysAt(PAGA, { params: { ...params, ...resolved.params } }).written,
    inputs: { groups: { key: 'clusters', columns: null }, graph: { key: 'distances', columns: null } },
    arrays: { groups: { codes: counted.codes }, graph: { indptr: counted.indptr, indices: counted.indices, data: counted.data } },
    answers: { groups: { codes: { categories } } },
  }]);
  const keys = keysAt(PAGA, { params: { ...params, ...resolved.params } }).written;
  const record = made.elements.find(element => element.key === keys.paga);
  const sizesElement = made.elements.find(element => element.key === keys.sizes);
  const result = resultOf('paga', resolved.params, { summary: made.summary, keys });
  const [diagnostic] = diagnosticsOf(PAGA, result.recipe.params);
  const { reads } = readsOf('paga', diagnostic, { paga: record, sizes: sizesElement });
  const drawn = await diagnosticOf(result, diagnostic, reads);
  // Its groups a field of the person's own whose categories were renamed since: the same table, by the names there are now.
  const nowNamed = new Map(categories.map(name => [name, `${name} now`]));
  const renamed = await diagnosticOf(result, diagnostic, { ...reads, readNames: async (role, names) => (role === 'groups' ? names.map(name => nowNamed.get(name)) : names) });
  assert.deepEqual(renamed.table.rows, drawn.table.rows.map(([a, b, ...rest]) => [nowNamed.get(a), nowNamed.get(b), ...rest]));

  // The table: every pair joined at all, by falling connectivity, its number the record's.
  const { connectivities, connectivities_tree: tree } = record.value;
  const pairs = [];
  const { indptr, indices, data } = connectivities.$sparse;
  for (let row = 0; row < categories.length; row++) for (let at = indptr[row]; at < indptr[row + 1]; at++) if (row < indices[at]) pairs.push([row, indices[at], data[at]]);
  const treeEdges = new Set();
  for (let row = 0; row < categories.length; row++) for (let at = tree.$sparse.indptr[row]; at < tree.$sparse.indptr[row + 1]; at++) treeEdges.add(`${row}-${tree.$sparse.indices[at]}`);
  assert.deepEqual(drawn.table.columns, ['group_a', 'group_b', 'connectivity', 'tree']);
  assert.equal(drawn.table.rows.length, pairs.length);
  assert.deepEqual(new Set(drawn.table.rows.map(row => `${row[0]}-${row[1]}:${row[2]}:${row[3]}`)),
    new Set(pairs.map(([a, b, value]) => `${categories[a]}-${categories[b]}:${value}:${treeEdges.has(`${a}-${b}`)}`)));
  assert.ok(drawn.table.rows.every((row, at) => at === 0 || drawn.table.rows[at - 1][2] >= row[2]), 'by falling connectivity');
  assert.equal(drawn.table.rows.filter(row => row[3] === 'true').length, treeEdges.size);

  // The plot: a group of no cell is not drawn (said); the first is the largest group, each next one joined to one before by the tree.
  const sizes = [...sizesElement.value.$array];
  const { matrix } = drawn.plot.pageData;
  const order = matrix.genes.map(name => categories.indexOf(name));
  assert.deepEqual(matrix.groupNames, matrix.genes);
  assert.ok(!order.includes(6), 'the category of no cell is not drawn');
  assert.match(drawn.notes.join(' '), /1 group with no cell is not drawn/);
  assert.equal(sizes[order[0]], Math.max(...sizes));
  const joined = (a, b) => treeEdges.has(`${Math.min(a, b)}-${Math.max(a, b)}`);
  assert.ok(order.slice(1).every((group, at) => order.slice(0, at + 1).some(before => joined(before, group))), 'a walk of the tree');
  // Each place is the record's connectivity of its two groups; the tree's edges are dotted both ways.
  const n = order.length;
  const strength = (a, b) => pairs.find(pair => pair[0] === Math.min(a, b) && pair[1] === Math.max(a, b))?.[2] ?? 0;
  for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) {
    if (x === y) assert.ok(Number.isNaN(matrix.values[x * n + y]));
    else assert.equal(matrix.values[x * n + y], Math.fround(strength(order[x], order[y])));
  }
  assert.equal(drawn.plot.options.marks.length, treeEdges.size * 2);
  assert.ok(drawn.plot.options.marks.every(mark => joined(order[mark.row], order[mark.column])));
});

test('the enrichment of cell types: each type by the types of its neighbors, a dot on a pair chance gives few edges, the strongest and the least pair said, every pair in the table', async () => {
  const [diagnostic] = methodOf('neighborhood-enrichment').diagnostics;
  const result = resultOf('neighborhood-enrichment', { groupby: 'sample' }, { inputs: [{ role: 'groupby', key: 'sample' }] });
  // s0 gathers with itself at twice chance; s1 and s2 lie together above it, s0 and s1 below; s2 never beside itself, of 3 expected.
  const element = enrichedPairs([[80, 5, 70], [5, 90, 100], [70, 100, 0]], [[40, 20, 70], [20, 90, 50], [70, 50, 3]], [40, 60, 50]);
  const drawn = await diagnosticOf(result, diagnostic, readsOf('neighborhood-enrichment', diagnostic, { enrichment: element }).reads);
  const { matrix } = drawn.plot.pageData;
  assert.deepEqual([matrix.genes, matrix.groupNames], [['s0', 's1', 's2'], ['s0', 's1', 's2']]);
  // The scale is even about none, as wide as the strongest pair of two types: s0 with s1, a quarter of chance. A pair never seen is at its low end.
  assert.deepEqual([drawn.plot.options.zmin, drawn.plot.options.zmax], [-2, 2]);
  assert.deepEqual([...matrix.values], [1, -2, 0, -2, 0, 1, 0, 1, -2]);
  assert.deepEqual(drawn.plot.options.marks, [{ row: 2, column: 2 }]);
  assert.deepEqual(drawn.notes.slice(0, 2), ['Strongest: s0 with s0; s1 with s2.', 'Least: s0 with s1.']);
  assert.deepEqual(drawn.table.columns, ['cell_type', 'neighbor_type', 'log2', 'z', 'edges', 'edges_by_chance', 'cells']);
  assert.deepEqual(drawn.table.rows.map(row => row.slice(0, 2).join(' ')), ['s0 s0', 's1 s2', 's2 s1', 's0 s2', 's1 s1', 's2 s0', 's0 s1', 's1 s0', 's2 s2']);
  assert.deepEqual(drawn.table.rows[0], ['s0', 's0', 1, 20, 80, 40, 40]);
  // Of several sections, the pairs said and the table say in how many of those that can tell a pair it holds.
  const over = { ...result, summary: { sections: 9 } };
  const several = await diagnosticOf(over, diagnostic, readsOf('neighborhood-enrichment', diagnostic, { enrichment: element }).reads);
  assert.deepEqual(several.notes.slice(0, 2), ['Strongest: s0 with s0 (in 1 of 9 sections); s1 with s2 (in 2 of 9 sections).', 'Least: s0 with s1 (in 8 of 9 sections).']);
  assert.deepEqual(several.table.columns.slice(-2), ['sections', 'sections_above']);
  assert.deepEqual(several.table.rows.at(-1).slice(-2), [9, 0]);
  // A type with no cell here is not drawn, and the notes say how many.
  const absent = await diagnosticOf(result, diagnostic, readsOf('neighborhood-enrichment', diagnostic, { enrichment: enrichedPairs([[80, 5, 0], [5, 90, 0], [0, 0, 0]], [[40, 20, 0], [20, 90, 0], [0, 0, 0]], [40, 60, 0]) }).reads);
  assert.deepEqual(absent.plot.pageData.matrix.genes, ['s0', 's1']);
  assert.equal(absent.notes.at(-1), '1 type with no cell is not drawn.');
});

test('how near each other types lie: a curve of each with itself, or of one with every type, in the color of its cells, broken where chance gives too few pairs', async () => {
  const [diagnostic] = methodOf('co-occurrence').diagnostics;
  const result = resultOf('co-occurrence', { groupby: 'sample' });
  const colors = ['rgb(200,0,0)', 'rgb(0,200,0)', 'rgb(0,0,200)'];
  const draw = choice => {
    const { reads } = readsOf('co-occurrence', diagnostic, { pairs: nearPairs() }, { choice });
    return diagnosticOf(result, diagnostic, { ...reads, readKey: async (_role, names) => names.map((name, code) => ({ name: name.toUpperCase(), color: colors[code] })) });
  };
  const own = await draw({});
  assert.deepEqual([...own.plot.pageData.x], [10, 20, 30], 'in micrometers');
  // The curve farthest from chance first; none seen stands at the end of the scale, not at zero.
  assert.deepEqual(own.plot.pageData.curves.map(({ name, color, y }) => [name, color, [...y]]), [
    ['S2', colors[2], [NaN, NaN, 1 / 64]], ['S0', colors[0], [8, 2, 1]], ['S1', colors[1], [4, 2, 1]],
  ]);
  assert.equal(own.plot.pageData.curves.at(-1).said[0], '4 times chance within 10 µm: 40 of 10 pairs');
  assert.deepEqual(own.notes, [
    'Most near their own: S0, 8 times chance within 10 µm; S1, 4 times chance within 10 µm.', 'Least near their own: S2, 0 times chance within 30 µm.',
    'The dashed line at 1 is chance.', 'No curve where chance gives fewer than 5 pairs.',
  ]);
  assert.deepEqual(own.picks[0].options.map(({ label }) => label), ['Each with itself', 'S0', 'S1', 'S2']);
  const one = await draw({ type: 'S0' });
  assert.deepEqual(one.table.columns, ['cell_type', 'near_type', 'distance', 'ratio', 'pairs', 'pairs_by_chance']);
  assert.deepEqual(one.table.rows.slice(3, 5), [['S0', 'S1', 10, 0, 0, 10], ['S0', 'S1', 20, 0.5, 10, 20]]);
  assert.deepEqual(one.notes.slice(0, 2), ['Least near S0: S1, 0 times chance within 10 µm.', 'The dashed line at 1 is chance.']);
});

test('the change of who lies beside whom: the difference of every two types, a dot on a significant one and a blank where none was tested; of one type, a box a condition with each sample a point', async () => {
  const [diagnostic] = methodOf('neighborhood-change').diagnostics;
  const result = resultOf('neighborhood-change', { groupby: 'sample', condition: { field: 'time', reference: 'old', test: 'young' }, sample_key: 'donor' });
  const draw = choice => diagnosticOf(result, diagnostic, readsOf('neighborhood-change', diagnostic, { change: changedPairs() }, { choice }).reads);
  const all = await draw({});
  assert.deepEqual([...all.plot.pageData.matrix.values], [-0.125, 2, NaN, 2, -0.125, NaN, NaN, NaN, NaN]);
  assert.deepEqual([all.plot.options.zmin, all.plot.options.zmax], [-2, 2]);
  // A pair is one test: a dot in both its squares, a row of the table.
  assert.deepEqual(all.plot.options.marks, [{ row: 1, column: 0 }, { row: 0, column: 1 }]);
  assert.deepEqual(all.table.rows.slice(0, 2), [['s0', 's1', 2, 1.25, 3.25, 0.02, 0.04, 2, 2], ['s0', 's0', -0.125, 0.25, 0.125, 0.7, 0.7, 2, 2]]);
  assert.equal(all.table.rows.length, 6);
  assert.deepEqual(all.table.rows.at(-1), ['s2', 's2', null, null, null, null, null, 0, 0]);
  assert.deepEqual(all.notes, ['More together in young: s0 with s1.', 'A dot marks a significant pair (adjusted p under 0.05).', 'Blank: chance gives too few edges in too few samples to test.']);
  assert.deepEqual(all.picks[0].options.map(({ label }) => label), ['All types', 's0', 's1', 's2']);
  const one = await draw({ type: 's1' });
  assert.deepEqual(one.plot.pageData.map(({ pageName, series, values }) => [pageName, series, [...values]]), [
    ['s0', 'old', [1, 1.5]], ['s0', 'young', [3, 3.5]], ['s1', 'old', [0, 0.5]], ['s1', 'young', [0, 0.25]],
  ]);
  assert.deepEqual(one.table.rows.slice(0, 2), [['s1', 's0', 'a', 'old', 1, 40, 10, 30], ['s1', 's0', 'b', 'old', 1.5, 40, 10, 30]]);
  assert.deepEqual(one.notes, ['Of two boxes the left is old, the right young.', 'A point is a sample.', 'More together in young: s0 (adjusted p 0.04).']);
  assert.equal((await draw({ type: 's0' })).notes.at(-1), 'More together in young: s1 (adjusted p 0.04).');
  assert.equal((await draw({ type: 's2' })).notes.at(-1), 'No neighbor\'s difference is significant (adjusted p under 0.05).');
});

test('the dendrogram: its groups\' correlations in the tree\'s leaf order with the tree along both axes; the table each leaf in order, its cells now and the height it joins at', async () => {
  const DENDROGRAM = methodOf('dendrogram');
  const rng = makeStream(7);
  const n = 240;
  const width = 6;
  const categories = ['a', 'b', 'c', 'd', 'e'];
  const codes = Int32Array.from({ length: n }, (_, cell) => cell % categories.length);
  const values = Float32Array.from({ length: n * width }, (_, at) => codes[Math.floor(at / width)] * ((at % width) - 2) + rng.unit());
  const params = { ...DENDROGRAM.options.defaults(), groupby: 'clusters' };
  const shape = { cells: n, width, labelings: { groups: { key: 'clusters', categories: categories.length } } };
  const resolved = DENDROGRAM.kernel.resolve(params, shape);
  const keys = keysAt(DENDROGRAM, { params: { ...params, ...resolved.params } }).written;
  const [made] = computeInline([{
    method: DENDROGRAM, params, resolved, shape, keys,
    inputs: { groups: { key: 'clusters', columns: null }, rep: { key: 'X_pca', columns: null } },
    arrays: { groups: { codes }, rep: { values } },
    answers: { groups: { codes: { categories } } },
  }]);
  const [element] = made.elements;
  const record = element.value;
  const result = resultOf('dendrogram', resolved.params, { summary: made.summary, keys, inputs: [{ role: 'groups', key: 'clusters' }] });
  const [diagnostic] = diagnosticsOf(DENDROGRAM, result.recipe.params);
  // The field as it holds now: one category renamed since the run counts no cell.
  const now = { codes, categories: ['a', 'b', 'C', 'd', 'e'] };
  const drawn = await diagnosticOf(result, diagnostic, readsOf('dendrogram', diagnostic, { dendrogram: element }, { inputs: { groups: now } }).reads);

  const leaves = Array.from(record.categories_idx_ordered.$array);
  const Z = record.linkage.$array;
  assert.deepEqual(drawn.table.columns, ['rank', 'group', 'cells', 'joined_at']);
  assert.deepEqual(drawn.table.rows.map(row => row.slice(0, 2)), leaves.map((leaf, at) => [at + 1, categories[leaf]]));
  assert.deepEqual(drawn.table.rows.map(row => row[2]), leaves.map(leaf => (leaf === 2 ? 0 : n / categories.length)));
  // A leaf joins at the height of the one merge that holds it.
  for (const [, name, , height] of drawn.table.rows) {
    const leaf = categories.indexOf(name);
    const merge = [...Array(categories.length - 1).keys()].find(s => Z[4 * s] === leaf || Z[4 * s + 1] === leaf);
    assert.equal(height, Z[4 * merge + 2], `${name} joins at its merge's height`);
  }
  // The heatmap: the record's correlations in leaf order, both axes; the tree on both, its leaves in that order.
  const { matrix, clustering } = drawn.plot.pageData;
  assert.deepEqual(matrix.genes, leaves.map(leaf => categories[leaf]));
  assert.deepEqual(matrix.groupNames, matrix.genes);
  const k = categories.length;
  for (let x = 0; x < k; x++) for (let y = 0; y < k; y++) assert.equal(matrix.values[x * k + y], Math.fround(record.correlation_matrix.$array[leaves[x] * k + leaves[y]]));
  const leafOrder = [];
  const stack = [clustering.rowDendrogram];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.isLeaf) leafOrder.push(node.id);
    else stack.push(node.right, node.left);
  }
  assert.deepEqual(leafOrder, [...Array(k).keys()], 'the tree drawn over the matrix\'s order');
  assert.equal(clustering.rowDendrogram.height, Z[4 * (k - 2) + 2]);
  assert.equal(clustering.colDendrogram, clustering.rowDendrogram);
  assert.deepEqual(drawn.plot.options, { colorscale: 'RdBu', reverseColorscale: false, rangeMode: 'fixed', zmin: -1, zmax: 1, showRowDendrogram: true, showColDendrogram: true });

  // The field gone: the tree is drawn, its cells not counted, and the note says which field.
  const gone = await diagnosticOf(result, diagnostic, readsOf('dendrogram', diagnostic, { dendrogram: element }, { inputs: { groups: { gone: true } } }).reads);
  assert.ok(gone.table.rows.every(row => row[2] === null));
  assert.match(gone.notes.join(' '), /field clusters is no longer in the dataset: their cells are not counted/);
  // The categories of a field of the person's own renamed since: each leaf by the name it has now, its cells counted.
  const counted = { codes: Int32Array.from(categories, (_, code) => code), ran: categories, categories: categories.map(name => `${name} now`) };
  const renamed = await diagnosticOf(result, diagnostic, readsOf('dendrogram', diagnostic, { dendrogram: element }, { inputs: { groups: counted } }).reads);
  assert.deepEqual(renamed.table.rows.map(row => row.slice(1, 3)), leaves.map(leaf => [`${categories[leaf]} now`, 1]));
});

test('gene programs by a field of the page: the mean usage of each in each category, each with where it is strongest and its genes; another field when chosen', async () => {
  // Five cells, three programs, a fourth of the cells with no usage: B uses the first most, A the third.
  const usages = Float32Array.from([0.9, 0.1, 0, 0.7, 0.1, 0.2, 0.1, 0.2, 0.7, 0.2, 0.3, 0.5, NaN, NaN, NaN, 0.3, 0.3, 0.4]);
  const scores = Float32Array.from([1, 5, NaN, 3, 5, 0.5, NaN, -1, 2, 3, 0, 9]);
  const programs = ['Program 1', 'Program 2', 'Program 3'];
  const elements = {
    usages: { frame: { values: usages, shape: [6, 3], columns: programs } },
    scores: { frame: { values: scores, shape: [4, 3], columns: programs } },
    record: { value: { stability: 0.9, usage_share: { $array: Float64Array.of(0.44, 0.2, 0.36) }, restarts_found_in: { $array: Float64Array.of(1, 0.4, 0.95) }, top_sample: ['s1', '', 's2'], top_sample_share: { $array: Float64Array.of(0.5, 0, 0.93) } } },
  };
  const fields = {
    batch: { codes: Int8Array.of(0, 1, 0, 1, 0, 1), categories: ['x', 'y'] },
    cell_type: { codes: Int8Array.of(1, 1, 0, 0, 0, -1), categories: ['A', 'B', 'empty'] },
  };
  const result = resultOf('gene-programs', { n_programs: 3 });
  const diagnostic = methodOf('gene-programs').diagnostics.find(each => each.id === 'programs');
  const names = ['G0', 'G1', 'G2', 'G3'];
  const drawn = await diagnosticOf(result, diagnostic, readsOf('gene-programs', diagnostic, elements, { names, fields }).reads);
  // The cells' identity before the batch, whatever the page's order; what it is drawn by is said for the agents' data guard.
  assert.equal(drawn.by, 'cell_type');
  assert.deepEqual(drawn.picks, [{ key: 'by', label: 'By', options: [{ value: 'batch', label: 'batch' }, { value: 'cell_type', label: 'cell_type' }], value: 'cell_type' }]);
  const { matrix } = drawn.plot.pageData;
  // By the program each uses most, the cells in no category last, a category of no cell not drawn, a cell of no usage in no mean.
  assert.deepEqual([matrix.genes, matrix.groupNames, matrix.nRows, matrix.nCols], [programs, ['B', 'A', '(no group)'], 3, 3]);
  const near = (actual, expected) => actual.forEach((value, at) => assert.ok(Math.abs(value - expected[at]) < 1e-6, `${at}: ${value} against ${expected[at]}`));
  near([...matrix.values], [0.8, 0.15, 0.3, 0.1, 0.25, 0.3, 0.1, 0.6, 0.4]);
  assert.deepEqual(drawn.table.columns, ['program', 'strongest_in', 'usage_there', 'usage_share', 'genes', 'restarts_found_in', 'top_sample', 'top_sample_share']);
  // Genes of a missing score in none, of one score in the genes' order.
  assert.deepEqual(drawn.table.rows.map(row => [row[0], row[1], row[4], row[5], row[6]]), [
    ['Program 1', 'B', 'G1, G3, G0', 1, 's1'], ['Program 2', 'A', 'G0, G1, G3, G2', 0.4, null], ['Program 3', 'A', 'G3, G2, G1', 0.95, 's2'],
  ]);
  near(drawn.table.rows.map(row => row[2]), [0.8, 0.25, 0.6]);
  assert.deepEqual(drawn.notes, ['Program 1 is strongest in B: G1, G3, G0.'], 'the program furthest above the other cells');

  const byBatch = await diagnosticOf(result, diagnostic, readsOf('gene-programs', diagnostic, elements, { names, fields, choice: { by: 'batch' } }).reads);
  assert.deepEqual([byBatch.by, byBatch.picks[0].value, byBatch.plot.pageData.matrix.groupNames.length], ['batch', 'batch', 2]);
  // A field gone since it was chosen: the cells' identity again.
  assert.equal((await diagnosticOf(result, diagnostic, readsOf('gene-programs', diagnostic, elements, { names, fields, choice: { by: 'gone' } }).reads)).by, 'cell_type');
  // No categorical field on the page: every cell together, nothing said of where.
  const alone = await diagnosticOf(result, diagnostic, readsOf('gene-programs', diagnostic, elements, { names }).reads);
  assert.deepEqual([alone.by, alone.picks, alone.notes, alone.plot.pageData.matrix.groupNames], [null, [], [], ['every cell']]);
  assert.deepEqual(alone.table.columns, ['program', 'usage_share', 'genes', 'restarts_found_in', 'top_sample', 'top_sample_share']);
  // One that does not declare a field of the page reads none.
  await assert.rejects(diagnosticOf(result, { ...diagnostic, reads: { ...diagnostic.reads, grouping: false } }, readsOf('gene-programs', diagnostic, elements, { names, fields }).reads), { code: 'diagnostic-undeclared-grouping' });
});

test('a ladder of gene programs says where its stability falls most, and one that never falls that more can be asked for', async () => {
  const diagnostic = methodOf('gene-programs').diagnostics.find(each => each.id === 'ladder');
  const rungs = stabilities => stabilities.map((stability, at) => resultOf('gene-programs', { n_programs: 6 + 2 * at }, { id: `r${at}`, summary: { stability, error: 0.8 - at / 100 } }));
  const saidOf = async stabilities => {
    const results = rungs(stabilities);
    return (await diagnosticOf(results[0], diagnostic, readsOf('gene-programs', diagnostic, {}, { results }).reads)).notes;
  };
  assert.deepEqual(await saidOf([0.91, 0.93, 0.92, 0.71, 0.6]), ['Stability falls most after 10 programs: 0.92 to 0.71.']);
  assert.deepEqual(await saidOf([0.8, 0.85, 0.9]), ['Stability holds up to 10 programs: more can be asked for.']);
  assert.deepEqual(await saidOf([0.901, 0.9]), ['Stability holds up to 8 programs: more can be asked for.']);
  assert.match((await saidOf([0.9]))[0], /^Only this number of programs is computed/);
});

/**
 * The declarations of a method with fates (Palantir's) and of gene trends,
 * as their methods declare them: the builders are
 * drawn here before those methods are in the registry.
 */
const FATES_METHOD = Object.freeze({
  id: 'palantir',
  superset: [{ role: 'pseudotime', structure: 'obs.numbers' }, { role: 'entropy', structure: 'obs.numbers' }, { role: 'fates', structure: 'obsm.table' }],
  outputs: [],
  inputs: [{ role: 'root', kind: 'cell', option: 'root' }],
});
const declaredAs = (id, reads) => ({ id, title: id, plot: '', when: null, axes: null, reads: { summary: [], elements: [], inputs: [], ranked: false, dependants: false, ...reads } });

test('a pseudotime with fates: by group with its entropy chosen above the plot; the mean fate of each group, by mean pseudotime, or in the field\'s order where the result has none', async () => {
  const codes = Int32Array.from({ length: 60 }, (_, cell) => cell % 3);
  const pseudotime = Float32Array.from(codes, (code, cell) => [0.2, 0.8, 0.5][code] + (cell % 5) / 100);
  const entropy = Float32Array.from(codes, code => [1, 0.1, 0.5][code]);
  const states = ['Alpha', 'Beta'];
  const probabilities = Float32Array.from({ length: 120 }, (_, at) => (at % 2 === 0 ? [0.5, 0.9, 0.2][codes[at >> 1]] : [0.5, 0.1, 0.8][codes[at >> 1]]));
  const result = { id: 'p-1', method: 'palantir', summary: null, recipe: { params: { root: { field: 'clusters', category: 'Ductal', cell: null } }, keys: { pseudotime: 'palantir_pseudotime', entropy: 'palantir_entropy', fates: 'palantir_fate_probabilities' }, inputs: [] } };
  const elements = { pseudotime: columnRead(pseudotime), entropy: columnRead(entropy), fates: { frame: { values: probabilities, shape: [60, 2], columns: states } } };
  const inputs = { root: { codes, categories: ['Ductal', 'Alpha', 'Beta'] } };
  const readsFor = (diagnostic, choice = {}) => ({ made: true, method: FATES_METHOD, choice, signal: null, read: async role => elements[role], readInput: async role => inputs[role] });

  const byGroup = declaredAs('by-group', { elements: ['pseudotime', 'entropy'], inputs: ['root'] });
  const pseudotimes = await diagnosticOf(result, byGroup, readsFor(byGroup));
  assert.deepEqual(pseudotimes.table.columns, ['group', 'cells', 'mean', 'median', 'q25', 'q75', 'without_value', 'palantir_entropy_mean']);
  assert.deepEqual(pseudotimes.table.rows.map(row => [row[0], row[7]]), [['Ductal', 1], ['Beta', 0.5], ['Alpha', Math.fround(0.1)]]);
  assert.deepEqual(pseudotimes.picks, [{ key: 'values', label: 'Values', options: [{ value: 'palantir_pseudotime', label: 'palantir_pseudotime' }, { value: 'palantir_entropy', label: 'palantir_entropy' }], value: 'palantir_pseudotime' }]);
  const entropies = await diagnosticOf(result, byGroup, readsFor(byGroup, { values: 'palantir_entropy' }));
  assert.equal(entropies.plot.valueLabel, 'palantir_entropy');
  assert.deepEqual([...entropies.plot.pageData[0].values], new Array(20).fill(1));
  assert.deepEqual(entropies.table, pseudotimes.table, 'the table is the pseudotime\'s whatever is drawn');

  const fates = declaredAs('fates', { elements: ['fates', 'pseudotime'], inputs: ['root'] });
  const drawn = await diagnosticOf(result, fates, readsFor(fates));
  assert.deepEqual(drawn.table.columns, ['group', 'cells', 'fate_Alpha', 'fate_Beta']);
  assert.deepEqual(drawn.table.rows.map(row => row[0]), ['Ductal', 'Beta', 'Alpha'], 'by mean pseudotime');
  assert.deepEqual(drawn.table.rows.map(row => row.slice(2)), [[0.5, 0.5], [0.2, 0.8], [0.9, 0.1]].map(pair => pair.map(Math.fround)));
  const { matrix } = drawn.plot.pageData;
  assert.deepEqual([matrix.genes, matrix.groupNames, matrix.nRows, matrix.nCols], [states, ['Ductal', 'Beta', 'Alpha'], 2, 3]);
  assert.deepEqual([...matrix.values], [0.5, 0.2, 0.9, 0.5, 0.8, 0.1].map(Math.fround), 'a fate a row of the matrix, a group a column');
  // The fates of a velocity have no pseudotime, and their terminal states are categories of the field.
  const alone = declaredAs('fates', { elements: ['fates'], inputs: ['terminals'] });
  const method = { ...FATES_METHOD, superset: [{ role: 'fates', structure: 'obsm.table' }], inputs: [{ role: 'terminals', kind: 'categories', option: 'terminal_states' }] };
  const ofVelocity = await diagnosticOf(
    { ...result, recipe: { ...result.recipe, params: { terminal_states: { field: 'clusters', categories: states } } } }, alone,
    { ...readsFor(alone), method, readInput: async () => inputs.root },
  );
  assert.deepEqual(ofVelocity.table.rows.map(row => row[0]), ['Ductal', 'Alpha', 'Beta'], 'in the field\'s order');
  assert.deepEqual(ofVelocity.table.rows.map(row => row[2]), [0.5, 0.9, 0.2].map(Math.fround));
  // No fate found (fewer than two terminal states): an empty frame says so.
  const none = await diagnosticOf(result, fates, { ...readsFor(fates), read: async role => (role === 'fates' ? { frame: { values: new Float32Array(0), shape: [60, 0], columns: [] } } : elements[role]) });
  assert.equal(none.plot.pageData.matrix, null);
  assert.deepEqual(none.table.columns, ['group', 'cells']);
});

const TRENDS_METHOD = Object.freeze({
  id: 'gene-trends',
  superset: [],
  outputs: ['trends', 'strength', 'peak'].map(role => ({ role, slot: role === 'trends' ? 'varm' : 'var', structure: role === 'trends' ? 'varm.table' : 'var.numbers', final: true, when: null, each: { list: 'lineages' } })),
  inputs: [],
});

test('gene trends: every gene of the chosen lineage, the strongest first or by its peak, each scaled to its range, in a heatmap that scrolls them; the table every gene by strength', async () => {
  const genes = 60;
  const bins = 4;
  const names = Array.from({ length: genes }, (_, gene) => `G${gene}`);
  const lineageOf = shift => ({
    trends: { frame: { values: Float32Array.from({ length: genes * bins }, (_, at) => Math.sin(at + shift)), shape: [genes, bins], columns: ['0.0', '0.33', '0.67', '1.0'] } },
    strength: columnRead(Float32Array.from({ length: genes }, (_, gene) => (gene === 7 ? NaN : (gene * 37 + shift) % 61))),
    peak: columnRead(Float32Array.from({ length: genes }, (_, gene) => (gene === 11 ? NaN : ((gene * 13 + shift) % 10) / 10))),
  });
  const lineages = [lineageOf(0), lineageOf(5)];
  const result = { id: 't-1', method: 'gene-trends', summary: null, recipe: { params: { lineages: ['Alpha', 'Beta'] }, keys: {}, inputs: [] } };
  const asked = [];
  const reads = choice => ({
    made: true, method: TRENDS_METHOD, choice, signal: null,
    read: async role => { asked.push(role); const [family, at] = role.split('.'); return lineages[Number(at)][family]; },
    geneNames: async () => names,
  });
  const diagnostic = declaredAs('trends', { elements: ['trends', 'strength', 'peak'] });
  const alpha = await diagnosticOf(result, diagnostic, reads({}));
  assert.deepEqual(asked.sort(), ['peak.0', 'strength.0', 'trends.0'], 'one lineage read: its instance of each family');
  assert.deepEqual(alpha.picks.map(pick => [pick.key, pick.options.map(option => option.value), pick.value]), [['lineage', ['Alpha', 'Beta'], 'Alpha'], ['order', ['strength', 'peak'], 'strength']]);
  assert.deepEqual(alpha.table.page, { key: 'lineage', value: 'Alpha', values: ['Alpha', 'Beta'] }, 'a table a lineage, the pick choosing it');
  const strength = lineages[0].strength.column.values;
  const byStrength = [...names.keys()].filter(gene => Number.isFinite(strength[gene])).sort((a, b) => strength[b] - strength[a] || a - b);
  assert.deepEqual(alpha.table.rows.map(row => row[0]), byStrength.map(gene => names[gene]), 'every gene with a strength, by it');
  assert.deepEqual(alpha.table.rows[0], [names[byStrength[0]], 'Alpha', strength[byStrength[0]], lineages[0].peak.column.values[byStrength[0]], 1]);
  // Every gene with a trend is drawn, the strongest first: the trends as read (a gene a row, a bin a column), not a copy.
  const { matrix } = alpha.plot.pageData;
  assert.equal(matrix.values, lineages[0].trends.frame.values, 'the trends as read');
  assert.deepEqual([matrix.nRows, matrix.nCols, matrix.genes, matrix.groupNames], [genes, bins, names, ['0.0', '0.33', '0.67', '1.0']]);
  assert.deepEqual([...matrix.order], byStrength, 'every gene with a strength, the strongest first');
  assert.equal(alpha.plot.pageData.rowOrderLabel, 'by strength');
  assert.deepEqual([alpha.plot.options.scale, alpha.plot.options.scrollRows], ['row-range', true]);
  assert.deepEqual(alpha.notes, [], 'nothing left undrawn to say');
  // By peak: the pseudotime of each gene's peak, a gene with none last, ties by strength.
  const byPeak = await diagnosticOf(result, diagnostic, reads({ order: 'peak' }));
  const peak = lineages[0].peak.column.values;
  const rank = gene => byStrength.indexOf(gene);
  assert.deepEqual([...byPeak.plot.pageData.matrix.order], [...byStrength].sort((a, b) => (Number.isNaN(peak[a]) - Number.isNaN(peak[b])) || (Number.isNaN(peak[a]) ? 0 : peak[a] - peak[b]) || rank(a) - rank(b)));
  assert.equal(byPeak.plot.pageData.matrix.order.at(-1), 11, 'the gene with no peak last');
  assert.equal(byPeak.plot.pageData.rowOrderLabel, 'by peak');
  assert.deepEqual(byPeak.table, alpha.table, 'the table is by strength whatever is drawn');
  asked.length = 0;
  const beta = await diagnosticOf(result, diagnostic, reads({ lineage: 'Beta' }));
  assert.deepEqual(asked.sort(), ['peak.1', 'strength.1', 'trends.1']);
  assert.equal(beta.table.rows[0][1], 'Beta');
  assert.equal(beta.table.page.value, 'Beta');
  assert.equal(beta.plot.pageData.matrix.values, lineages[1].trends.frame.values);
  // A family it does not declare is not read.
  await assert.rejects(diagnosticOf(result, declaredAs('trends', { elements: ['trends', 'strength'] }), reads({})), { code: 'diagnostic-two-families' });
});

test('Leiden\'s ladder: one bar a rung of the ladder it stands in, by resolution, its own marked, the number drawn chosen above the plot; the table each rung', async () => {
  const LEIDEN = methodOf('leiden');
  const [ladder] = diagnosticsOf(LEIDEN, resultOf('leiden', {}).recipe.params);
  const rung = (resolution, clusters, modularity, params = {}) => ({
    ...resultOf('leiden', { resolution, ...params }, { id: `leiden-${resolution}-${JSON.stringify(params)}`, summary: { cells: 100, clusters, modularity, largest: 40, smallest: 2, edgeless: 0 } }),
  });
  const fine = rung(2, 9, 0.61);
  const usual = rung(1, 5, 0.72);
  const coarse = rung(0.5, 3, 0.75);
  // Not of its ladder: another seed, a refinement, another method.
  const others = [rung(0.8, 4, 0.7, { random_state: 3 }), rung(0.6, 6, 0.4, { restrict_to: { field: 'f', categories: ['a'] } }), resultOf('umap', {}, { id: 'umap-1' })];
  const results = [fine, ...others, coarse, usual];
  const { reads, asked } = readsOf('leiden', ladder, {}, { results, params: usual.recipe.params });
  const drawn = await diagnosticOf(usual, ladder, reads);
  assert.deepEqual(asked, [], 'it reads no element: the rungs\' own numbers');
  const [page] = drawn.plot.pageData;
  assert.deepEqual([drawn.plot.plotType, page.categories, page.heights, page.heightsLabel], ['barplot', ['0.5', '1', '2'], [3, 5, 9], 'Clusters']);
  assert.deepEqual(drawn.plot.options.markers, [{ category: '1', label: 'this one' }]);
  // The mark stands at its bar, not where its name read as a number would be: with a finer rung before it, "1" is the third.
  for (const orientation of ['vertical', 'horizontal']) {
    const [categories, heights] = [['0.1', '0.5', '1', '2'], [1, 3, 5, 9]];
    const layout = barplot.buildLayout([{ ...page, categories, heights }], { ...drawn.plot.options, orientation });
    const [[line], [label]] = [layout.shapes, layout.annotations];
    assert.deepEqual(orientation === 'vertical' ? [line.x0, line.x1, label.x] : [line.y0, line.y1, label.y], [2, 2, 2], orientation);
  }
  assert.deepEqual(drawn.table, {
    columns: ['resolution', 'key', 'clusters', 'modularity', 'largest', 'smallest'],
    rows: [[0.5, 'leiden_r0.5', 3, 0.75, 40, 2], [1, 'leiden', 5, 0.72, 40, 2], [2, 'leiden_r2', 9, 0.61, 40, 2]],
  });
  assert.deepEqual(drawn.picks.map(pick => [pick.key, pick.value, pick.options.map(option => option.value)]), [['number', 'clusters', ['clusters', 'modularity', 'largest', 'smallest']]]);
  assert.deepEqual(drawn.notes, []);
  const modularity = await diagnosticOf(usual, ladder, { ...reads, choice: { number: 'modularity' } });
  assert.deepEqual([modularity.plot.pageData[0].heights, modularity.plot.pageData[0].heightsLabel], [[0.75, 0.72, 0.61], 'Modularity']);
  // Alone (its rungs not mounted, or drawn from its record): its own bar, and a note.
  const alone = await diagnosticOf(usual, ladder, readsOf('leiden', ladder, {}, { results: [] }).reads);
  assert.deepEqual([alone.plot.pageData[0].categories, alone.notes.length], [['1'], 1]);
  // A diagnostic that does not declare the rungs reads none.
  const undeclared = { ...ladder, reads: { ...ladder.reads, siblings: null } };
  await assert.rejects(diagnosticOf(usual, undeclared, reads), { code: 'diagnostic-undeclared-rungs' });
});

test('a prediction: one bar a cluster by the share of its cells given its label, the least sure first, thirty of many until every one is asked for; for the cluster chosen, one bar a gene behind its label', async () => {
  const CELLTYPIST = methodOf('celltypist');
  const params = { ...CELLTYPIST.options.defaults(), over_clustering: 'sample' };
  const result = resultOf('celltypist', params);
  const [votes, why, voted] = diagnosticsOf(CELLTYPIST, params);
  assert.deepEqual([votes.id, why.id, voted.id], ['clusters', 'reasons', 'voted-confidence']);
  const inputs = { clusters: { categories: ['s0', 's1', 's2'], key: 'sample' } };
  const tables = Object.fromEntries(Object.entries(MADE_UP_TABLES.celltypist).map(([role, make]) => [role, make()]));
  const draw = (diagnostic, choice = {}, elements = tables) => diagnosticOf(result, diagnostic, readsOf('celltypist', diagnostic, elements, { inputs, choice }).reads);

  const drawn = await draw(votes);
  assert.deepEqual([drawn.plot.pageData[0].categories, drawn.plot.pageData[0].heights], [['s2 · B', 's0 · A', 's1 · A'], [0.5, 0.75, 1]]);
  assert.deepEqual(drawn.table.columns, ['cluster', 'cells', 'label', 'share', 'next_label', 'next_share', 'median_confidence', 'high_genes', 'low_genes']);
  assert.deepEqual(drawn.table.rows[0], ['s2', 10, 'B', 0.5, 'A', 0.4, 0.3, 'G2', 'G0']);
  assert.deepEqual(drawn.picks, []);
  const many = Array.from({ length: 45 }, (_, at) => at);
  const wide = madeUpTable({ cluster: many.map(at => at % 3), label: many.map(at => `t${at}`), share: many.map(at => at / 45) });
  assert.deepEqual([(await draw(votes, {}, { clusters: wide })).plot.pageData[0].heights.length, (await draw(votes, { clusters: 'all' }, { clusters: wide })).plot.pageData[0].heights.length], [30, 45]);
  assert.equal((await draw(votes, {}, { clusters: wide })).table.rows.length, 45);

  const first = await draw(why);
  assert.deepEqual([first.picks[0].value, first.plot.pageData[0].categories, first.plot.pageData[0].heights, first.plot.pageData[0].heightsLabel], ['s2', ['G2', 'G0 · low'], [1.5, 0.25], 'Adds to the score']);
  assert.match(first.notes[0], /B over A/);
  assert.equal(first.notes.length, 2);
  // Where no gene speaks by its absence, no word of low genes.
  const present = await draw(why, { cluster: 's0' });
  assert.deepEqual([present.plot.pageData[0].categories, present.notes.length], [['G1'], 1]);
  const none = await draw(why, { cluster: 's1' });
  assert.deepEqual([none.plot.pageData[0].categories, none.notes.length], [[], 1]);

  // The confidence by the voted labels or, chosen above the plot, by the cells' own.
  const labels = (codes, categories) => ({ column: { kind: 'categorical', codes: Int32Array.from(codes), categories, ordered: false } });
  const cells = { voted: labels([0, 0, 0, 0], ['A']), labels: labels([0, 0, 1, 1], ['A', 'B']), confidence: columnRead(Float32Array.of(0.5, 0.75, 0.25, 0.25)) };
  const [byVote, byOwn] = [await draw(voted, {}, cells), await draw(voted, { labeling: result.recipe.keys.labels }, cells)];
  assert.deepEqual([byVote, byOwn].map(({ plot }) => plot.pageData.map(page => page.pageName)), [['A'], ['B', 'A']]);
  assert.deepEqual(byVote.picks[0].options.map(option => option.value), [result.recipe.keys.voted, result.recipe.keys.labels]);
});

test('perturbation strength: a bar a perturbation in the table\'s order, those not told from the control on a gray page of their own; the farthest of many, or every one', async () => {
  const EDISTANCE = methodOf('edistance');
  const params = EDISTANCE.options.defaults();
  const result = resultOf('edistance', { ...params, control: { field: 'sample', categories: ['NT'] } });
  const [strength] = diagnosticsOf(EDISTANCE, params);
  const inputs = { control: { categories: ['s0', 's1', 's2'], key: 'sample' } };
  const draw = (distances, choice = {}) => diagnosticOf(result, strength, readsOf('edistance', strength, { distances }, { inputs, choice }).reads);

  const drawn = await draw(MADE_UP_TABLES.edistance.distances());
  assert.deepEqual(drawn.plot.pageData.map(page => [page.pageName, page.categories, page.heights]), [
    ['Adjusted p under 0.05', ['s2', 's0', 's1'], [2.5, 1.25, 0]], ['Not told from the control', ['s2', 's0', 's1'], [0, 0, 0.1]],
  ]);
  assert.deepEqual([drawn.table.columns, drawn.table.rows[1], drawn.picks], [['perturbation', 'cells', 'distance', 'pvalue', 'pvalue_adj'], ['s0', 3, 1.25, 0.02, 0.03], []]);
  // A page of no bar is not named in the legend; a perturbation of no cell compared has no bar.
  const numbers = { cells: 5, distance: 1, pvalue: 0.001, pvalue_adj: 0.002 };
  const of = (count, change = () => ({})) => madeUpTable(Object.fromEntries(['perturbation', ...Object.keys(numbers)].map(name => [name,
    Array.from({ length: count }, (_, at) => ({ perturbation: at % 3, ...numbers, ...change(at) })[name])])));
  const told = await draw(of(3, at => (at === 2 ? { distance: NaN } : {})));
  assert.deepEqual(told.plot.pageData.map(page => page.categories), [['s0', 's1']]);
  const many = of(45);
  assert.deepEqual([(await draw(many)).plot.pageData[0].heights.length, (await draw(many, { perturbations: 'all' })).plot.pageData[0].heights.length, (await draw(many)).table.rows.length], [40, 45, 45]);
});

test('perturbed cells: a bar a perturbation, of its share of perturbed cells, one a replicate where the classes are each one\'s own; its notes say why the others have none', async () => {
  const MIXSCAPE = methodOf('mixscape');
  const params = MIXSCAPE.options.defaults();
  const result = resultOf('mixscape', { ...params, control: { field: 'sample', categories: ['NT'] }, split_by: 'replicate' });
  const [cells] = diagnosticsOf(MIXSCAPE, params);
  const inputs = { control: { categories: ['s0', 's1', 's2'], key: 'sample' } };
  const draw = (perturbations, choice = {}) => diagnosticOf(result, cells, readsOf('mixscape', cells, { perturbations, record: { value: MADE_UP_RECORDS.mixscape() } }, { inputs, choice }).reads);

  const drawn = await draw(MADE_UP_TABLES.mixscape.perturbations());
  assert.deepEqual(drawn.plot.pageData.map(page => [page.categories, page.heights, page.heightsLabel]), [[['s2', 's0', 's1'], [0.8, 0, 0], 'KO share of cells']]);
  assert.deepEqual([drawn.table.columns, drawn.table.rows[1], drawn.picks], [['perturbation', 'cells', 'genes', 'perturbed', 'share'], ['s0', 12, 7, 0, 0], []]);
  assert.deepEqual(drawn.notes, [
    'Fewer than 5 genes change, so no cell is called perturbed: s1 (3).', 'Genes change, but too few cells stand apart from the control: s0.',
    'Left out, with fewer than 2 cells of the control or none of a perturbation: rep2.',
  ]);
  // Each replicate's own classes; more perturbations than bars can be told apart.
  const of = count => madeUpTable({
    perturbation: Array.from({ length: count }, (_, at) => at % 3), replicate: Array.from({ length: count }, (_, at) => `rep${at % 2}`), cells: new Array(count).fill(10),
    genes: Array.from({ length: count }, (_, at) => (at < 2 ? 9 : 1)), perturbed: Array.from({ length: count }, (_, at) => (at < 2 ? 5 : 0)), share: Array.from({ length: count }, (_, at) => (at < 2 ? 0.5 : 0)),
  });
  const many = await draw(of(45));
  assert.deepEqual([many.plot.pageData[0].categories.slice(0, 2), many.plot.pageData[0].heights.length, many.picks[0].options.map(option => option.label)], [['s0 · rep0', 's1 · rep1'], 40, ['40 largest', 'All 45']]);
  assert.match(many.notes[0], /^Fewer than 5 genes change.*: s2 · rep0 \(1\), .* and 38 more\.$/);
  assert.equal((await draw(of(45), { perturbations: 'all' })).plot.pageData[0].heights.length, 45);
});

test('a table\'s CSV is the app\'s one CSV rule: a header, a line a row, each cell as every CSV the app writes says it', () => {
  const rows = [['A,1', 0.5], ['say "x"', null], ['line\nbreak', NaN], ['plain', Infinity], ['G', -0]];
  const csv = tableCsv({ columns: ['gene', 'mean'], rows });
  assert.equal(csv, ['gene,mean', ...rows.map(row => row.map(toCSVCell).join(','))].join('\n'));
  assert.equal(csv, 'gene,mean\n"A,1",0.5\n"say ""x""",\n"line\nbreak",\nplain,Inf\nG,0');
});
