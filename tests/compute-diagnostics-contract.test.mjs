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
 *   inputs and summary keys it declares; it draws its declared axes.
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
 * - The CSV of a table is the app's one CSV rule.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { toCSVCell } from '../assets/js/app/analysis/operations/csv-export.js';
import { DIAGNOSTIC_BUILDERS, diagnosticOf, diagnosticsOf, rankedGenes, tableCsv } from '../assets/js/app/compute/diagnostics.js';
import { THRESHOLD_ROLES } from '../assets/js/app/compute/kernels/qc-flags.js';
import { keysAt, outputsOf, parameterGrid } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { HVG_FLAVORS, HVG_FLAVOR_IDS } from '../assets/js/numerics/programs/hvg-flavors.js';
import { QC_FLAG_METRICS, QC_THRESHOLD_PARTS } from '../assets/js/numerics/programs/qc-flags.js';
import { computeInline } from './helpers/compute-inline.mjs';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/prepare-reference.json', import.meta.url), 'utf8')).qc;
const SAMPLES = ['s0', 's1', 's2'];

/** scanpy's column `key` of the seeded matrix, null as NaN. */
const column = (key, Type = Float32Array) => Type.from(REFERENCE.obs[key].values, value => (value === null ? NaN : value));

/** A result of `method` with these params as the page holds one: its id, recipe and summary. */
function resultOf(method, params, { summary = null, keys = null, inputs = [], id = `${method}-1` } = {}) {
  const of = methodOf(method);
  const asked = { ...of.options.defaults(), ...params };
  return { id, method, summary, recipe: { method, params: asked, keys: keys ?? keysAt(of, { params: asked }).written, inputs, scope: { cells: null, n: 0 } } };
}

/**
 * Reads of a result from arrays in hand that answer only what `diagnostic`
 * declares: any other element, input or gene axis is a failure of the test,
 * whatever the module under test lets through. Each read is counted.
 */
function readsOf(method, diagnostic, elements, { inputs = {}, names = null, made = true, results = [], choice = {}, params = null } = {}) {
  const asked = [];
  // With `ranked`, the recipe's selection and the statistics it ranks by are declared too.
  const ranks = diagnostic.reads.ranked && params !== null ? methodOf(method).ranked(params) : null;
  const elementRoles = [...diagnostic.reads.elements, ...(ranks === null ? [] : [ranks.flag, ...ranks.by])];
  const declared = (list, what, name) => {
    if (!list.includes(name)) throw new assert.AssertionError({ message: `${method} ${diagnostic.id} reads the ${what} '${name}', which it does not declare` });
  };
  return {
    asked,
    reads: {
      made, method: methodOf(method), results, choice, signal: null,
      read: async role => {
        declared(elementRoles, 'element', role);
        asked.push(role);
        return elements[role] ?? null;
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
  const output = method.superset.find(each => each.role === role);
  const { slot } = STRUCTURES[output.structure];
  const length = slot === 'obs' ? CELLS : GENES;
  switch (output.structure) {
    case 'obs.numbers': case 'var.numbers':
      return columnRead(Float32Array.from({ length }, (_, at) => (at % 7 === 3 ? NaN : 1 + random() * 100)));
    case 'obs.counts':
      return { column: { kind: 'nullable-integer', values: Int32Array.from({ length }, () => Math.floor(random() * 50)), mask: Uint8Array.from({ length }, (_, at) => (at % 9 === 4 ? 1 : 0)) } };
    case 'obs.flags': case 'var.selection': case 'var.flags':
      return { column: { kind: 'booleans', values: Uint8Array.from({ length }, (_, at) => (at % 3 === 0 ? 1 : 0)) } };
    case 'uns.record': {
      // QC flags' thresholds: for each metric it flags, its parts in each group and the last one.
      const metrics = QC_FLAG_METRICS.slice(0, params.mt_nmads === null ? 3 : 4);
      const groups = ['s0', 's1'];
      const part = () => Float64Array.from({ length: groups.length + 1 }, () => 1 + random() * 5);
      return { value: { params: {}, groups, thresholds: Object.fromEntries(metrics.map(metric => [metric, Object.fromEntries(QC_THRESHOLD_PARTS.map(name => [name, part()]))])) } };
    }
    case 'uns.decomposition':
      return { value: { params: {}, variance: { $array: Float32Array.of(4, 2, 1), shape: [3] }, variance_ratio: { $array: Float32Array.of(0.5, 0.25, 0.125), shape: [3] } } };
    default:
      throw new TypeError(`A diagnostic reads an element of structure ${output.structure}, which this test makes nothing of: add it here.`);
  }
}

/** The inputs a diagnostic reads, made up from each one's kind. */
function madeUpInputs(method, diagnostic, random) {
  const inputs = {};
  for (const role of diagnostic.reads.inputs) {
    const kind = method.inputs.find(input => input.role === role).kind;
    if (kind === 'labeling') inputs[role] = { codes: Int32Array.from({ length: CELLS }, (_, at) => (at % 5) - 1), categories: ['s0', 's1', 's2'] };
    else if (kind === 'result') inputs[role] = Object.fromEntries(Object.values(THRESHOLD_ROLES).map(of => [of, Float32Array.from({ length: CELLS }, () => random() * 10)]));
    else throw new TypeError(`A diagnostic reads an input of kind ${kind}, which this test makes nothing of: add it here.`);
  }
  return inputs;
}

/** The recipes a diagnostic is drawn for: each method's grid, and for gene selection each flavour, batched or not, by a number or by cut-offs. */
function recipesOf(method) {
  if (method.id !== 'highly-variable-genes') return parameterGrid(method);
  return HVG_FLAVOR_IDS.flatMap(flavor => [null, 'batch'].flatMap(batch => [5, ...(HVG_FLAVORS[flavor].cutoffs ? [null] : [])].map(nTop => ({
    ...method.options.defaults(), flavor, batch_key: batch, n_top_genes: nTop,
  }))));
}

test('every diagnostic a method declares has the builder that draws it', () => {
  const declared = METHODS.flatMap(method => method.diagnostics.map(diagnostic => `${method.id}:${diagnostic.id}`));
  const missing = declared.filter(name => DIAGNOSTIC_BUILDERS[name.split(':')[1]] === undefined);
  assert.deepEqual(missing, [], `diagnostics with no builder in app/compute/diagnostics.js: ${missing.join(', ')}`);
  assert.ok(declared.length >= 8, 'the Prepare methods declare their diagnostics');
});

test('every diagnostic of every recipe and flavour reads only what it declares and draws its declared axes', async () => {
  const drawn = new Set();
  for (const method of METHODS) {
    for (const params of recipesOf(method)) {
      const written = new Set(outputsOf(method, params).map(output => output.role));
      for (const diagnostic of diagnosticsOf(method, params)) {
        const random = drawer(drawn.size + 7);
        // What the recipe writes of what the diagnostic declares (with the genes it ranks, `ranked`); a role it does not write reads as null.
        const ranks = diagnostic.reads.ranked ? method.ranked(params) : { flag: null, by: [] };
        const declared = [...diagnostic.reads.elements, ...(diagnostic.reads.ranked ? [ranks.flag, ...ranks.by] : [])];
        for (const role of declared) assert.ok(written.has(role), `${method.id} ${diagnostic.id} reads ${role}, which ${JSON.stringify(params)} does not write`);
        const elements = Object.fromEntries(declared.map(role => [role, madeUpElement(method, role, params, random)]));
        const result = resultOf(method.id, params, { summary: Object.fromEntries(method.summary.map(entry => [entry.key, entry.type === 'integer' ? 2 : 0.5])) });
        const label = `${method.id} ${diagnostic.id} ${JSON.stringify(params)}`;
        const { reads } = readsOf(method.id, diagnostic, elements, { params, inputs: madeUpInputs(method, diagnostic, random), names: Array.from({ length: GENES }, (_, at) => `G${at}`) });
        const plot = (await diagnosticOf(result, diagnostic, reads))?.plot;
        assert.equal(plot?.plotType, diagnostic.plot, label);
        if (diagnostic.axes !== null) {
          const { x, y, log } = diagnostic.axes;
          for (const page of plot.pageData) {
            assert.equal(page.yLabel, result.recipe.keys[y], `${label}: its y axis`);
            assert.equal(page.xLabel, x === null ? 'rank' : result.recipe.keys[x], `${label}: its x axis`);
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
    const shape = { cells: codes.length, labeling: { categories: SAMPLES.length }, result: { roles: Object.keys(columns) } };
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

test('a table\'s CSV is the app\'s one CSV rule: a header, a line a row, each cell as every CSV the app writes says it', () => {
  const rows = [['A,1', 0.5], ['say "x"', null], ['line\nbreak', NaN], ['plain', Infinity], ['G', -0]];
  const csv = tableCsv({ columns: ['gene', 'mean'], rows });
  assert.equal(csv, ['gene,mean', ...rows.map(row => row.map(toCSVCell).join(','))].join('\n'));
  assert.equal(csv, 'gene,mean\n"A,1",0.5\n"say ""x""",\n"line\nbreak",\nplain,\nG,0');
});
