/**
 * @fileoverview The plot and the table of each diagnostic of a computed
 * result (a method's `diagnostics`, `methods/define-method.js`), from the
 * result alone: its summary, its elements and the inputs its recipe names.
 *
 * The plot is a drawing of an existing plot type (`analysis/plots/types/`),
 * fed through that type's own page data, so the Computed details draw it
 * through the plot panel (`analysis/ui/components/plot-panel.js`) like any
 * analysis plot. The table is the diagnostic's numbers in rows: what its
 * CSV writes and what `compute.result` answers (`tables`), one
 * implementation for both.
 *
 * - **Nothing is computed.** A result whose values are not in this
 *   browser answers null and reads nothing; a remade result answers the
 *   same, since everything drawn is read from its elements and record.
 * - **A diagnostic reads what it declares, and nothing else.** A builder
 *   reaches an element, an input, a gene axis or a summary number only by
 *   the role or key its declaration names (`reads`; its points by `axes`;
 *   with `ranked`, the selection and the statistics its recipe ranks genes
 *   by, `method.ranked`; with `dependants`, the results computed from it),
 *   and any other is refused, so a declaration that falls behind its
 *   builder fails at once, by name. Which of them is the record, the flags
 *   or the grouping follows from what each is (its structure, its input's
 *   kind), never from a role's spelling.
 * - **Reads are the caller's** (`read`, `readInput`, `geneNames`), so the
 *   same function draws for the page and answers an agent, and a contract
 *   test hands it arrays of its own.
 * - **The page's thread holds no frame.** A column is handed to its plot as
 *   it was read (the plot type passes over what it does not draw, off this
 *   thread where the plot is of every cell), and the medians of a table are
 *   selected on an analysis worker (`COMPUTE_ORDER_STATISTICS`).
 * - **A choice above the preview** (the metric, the group) is page chrome:
 *   `picks` says what can be chosen and what is drawn; nothing is recorded.
 * - **An input changed since the run** is drawn as it reads now; a gone
 *   grouping draws every cell of the scope together, with a note.
 *
 * @module app/compute/diagnostics
 */

import { toCSVCell } from '../analysis/operations/csv-export.js';
import { getComputeManager } from '../analysis/operations/compute-manager.js';
import { OperationType } from '../analysis/operations/operations.js';
import { flavorRow } from '../../numerics/programs/hvg-flavors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { THRESHOLD_ROLES } from './kernels/qc-flags.js';
import { resultMethodOf } from './methods/index.js';

/** The bins of a diagnostic's histogram: enough to show a distribution's shape at the preview's width. */
const HISTOGRAM_BINS = 50;

/** The name of the record's last group: the cells no group names, which is every cell when there were no groups. */
const NO_GROUP = '(no group)';
const EVERY_CELL = 'every cell';

/** @typedef {import('../../data/kept/computed-format.js').ElementSpec} ElementRead - One element as the computed store hands it (`specOfRead`) */

/**
 * @typedef {Object} DiagnosticReads
 * @property {boolean} made - Whether the result's values are in this browser
 * @property {(role: string) => Promise<ElementRead|null>} read - One element of the result, by its output's role; null
 *   for a role its recipe does not write
 * @property {(role: string) => Promise<any>} [readInput] - One input its recipe names, as the reader presents it now
 *   at the result's cells: a labeling `{codes, categories}` (null: none read; `{gone: true}`: the column is gone), a
 *   result read `{[role]: values}`
 * @property {(role: string) => Promise<string[]>} [geneNames] - The names of the gene axis the element of `role` is on
 * @property {ReadonlyArray<any>} [results] - The mounted results (another result read from this one: a neighbor
 *   graph of a PCA's components)
 * @property {Record<string, string>} [choice] - The picks above the preview (`picks`), by key
 * @property {AbortSignal|null} [signal] - Stops the reads and the selections of a draw no longer wanted
 */

/**
 * @typedef {Object} Diagnostic
 * @property {{plotType: string, pageData: Object[], options: Object, valueLabel?: string}} plot
 * @property {{columns: string[], rows: Array<Array<string|number|null>>}|null} table
 * @property {Array<{key: string, label: string, options: Array<{value: string, label: string}>, value: string}>} picks
 * @property {string[]} notes
 */

/**
 * @typedef {{id: string, title: string, plot: string, when: Function|null,
 *   reads: {summary: ReadonlyArray<string>, elements: ReadonlyArray<string>, inputs: ReadonlyArray<string>, ranked: boolean, dependants: boolean},
 *   axes: {x: string|null, y: string, color: string|null, log: ReadonlyArray<'x'|'y'>}|null}} DiagnosticEntry
 *   - One of a method's `diagnostics` (`define-method.js`)
 */

/**
 * What a builder reaches: each part only by what its diagnostic declares.
 *
 * @typedef {Object} DeclaredReads
 * @property {(role: string) => Promise<ElementRead|null>} element
 * @property {(role: string) => Promise<any>} input - null where the caller reads no inputs
 * @property {(role: string) => Promise<string[]|null>} geneNames - null where the caller names no genes
 * @property {(key: string) => unknown} summary
 * @property {() => ReadonlyArray<any>} dependants - The mounted results computed from this one
 * @property {Record<string, string>} choice
 * @property {Object} method
 * @property {AbortSignal|null} signal
 */

/**
 * The diagnostics a result of `method` with these params draws (those whose `when` holds).
 *
 * @param {{diagnostics: ReadonlyArray<DiagnosticEntry>}} method
 * @param {Object} params - The recipe's
 * @returns {DiagnosticEntry[]}
 */
export function diagnosticsOf(method, params) {
  return method.diagnostics.filter(diagnostic => diagnostic.when === null || diagnostic.when(params) === true);
}

/** A record with each array in place of what names it. */
function revive(value) {
  if (Array.isArray(value)) return value.map(revive);
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  if (ArrayBuffer.isView(value.$array)) return value.$array;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, revive(item)]));
}

/**
 * The values of a column a cell holds, NaN for a cell that holds none: a
 * float column as it was read (its missing cells are NaN already), any other
 * as float64 with a masked cell NaN (a nullable column's mask is 1 at a cell
 * with no value, anndata's mask, as a kernel writes it).
 *
 * @returns {Float32Array|Float64Array}
 */
function columnValues(read) {
  const column = read?.column;
  if (column === undefined) throw new TypeError('A diagnostic reads a column here, and the element is none.');
  const { values, mask } = column;
  if (mask === undefined && (values instanceof Float32Array || values instanceof Float64Array)) return values;
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = mask !== undefined && mask[i] === 1 ? NaN : Number(values[i]);
  return out;
}

/** The finite values among `values` at the rows `keep` takes (every row when null), as float64. */
function finiteOf(values, keep = null) {
  const out = new Float64Array(values.length);
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    if ((keep === null || keep(i)) && Number.isFinite(values[i])) out[n++] = values[i];
  }
  return out.subarray(0, n);
}

/**
 * The median of finite values, selected on an analysis worker (two order
 * statistics averaged in that order for an even count, as numpy's and
 * `numerics/order-stats.js` `medianInPlace` take it). `values` is given
 * away: it is moved to the worker.
 *
 * @param {Float64Array} values
 * @param {AbortSignal|null} signal
 */
async function medianOf(values, signal) {
  const count = values.length;
  if (count === 0) return NaN;
  const middle = count >>> 1;
  const positions = count % 2 === 0 ? [middle - 1, middle] : [middle];
  const { selected } = await getComputeManager().execute(OperationType.COMPUTE_ORDER_STATISTICS, { values, positions }, { transfer: true, signal });
  return count % 2 === 0 ? (selected[0] + selected[1]) / 2 : selected[0];
}

/** The median and the median absolute deviation (unscaled) of finite values, as QC flags take them. */
async function medianAndMad(finite, signal) {
  const median = await medianOf(Float64Array.from(finite), signal);
  const deviations = new Float64Array(finite.length);
  for (let i = 0; i < finite.length; i++) deviations[i] = Math.abs(finite[i] - median);
  return { median, mad: await medianOf(deviations, signal) };
}

/** The key a recipe wrote an output role under. */
const keyOf = (result, role) => String(result.recipe.keys[role] ?? role);

/** The one element a diagnostic reads whose structure is `structure` (`structures.js`). */
function roleOfStructure(diagnostic, method, structure) {
  const roles = diagnostic.reads.elements.filter(role => method.superset.find(output => output.role === role)?.structure === structure);
  if (roles.length !== 1) throw new TypeError(`The diagnostic '${diagnostic.id}' of ${method.id} reads one element of structure '${structure}', not ${roles.length}.`);
  return roles[0];
}

/** The one input a diagnostic reads of kind `kind` (`define-method.js` `INPUT_KINDS`). */
function inputOfKind(diagnostic, method, kind) {
  const roles = diagnostic.reads.inputs.filter(role => method.inputs.find(input => input.role === role)?.kind === kind);
  if (roles.length !== 1) throw new TypeError(`The diagnostic '${diagnostic.id}' of ${method.id} reads one input of kind '${kind}', not ${roles.length}.`);
  return roles[0];
}

/**
 * The order genes rank in: the selected ones (`marked`) by each statistic
 * in turn, in its direction, a gene with no statistic last, ties to the
 * gene first in the file. One order for a diagnostic's table and for
 * `compute.result`'s genes.
 *
 * @param {ArrayLike<number>} marked - One a gene: 1 selected
 * @param {Array<ArrayLike<number>|null>} statistics - Each the method ranks by (`method.ranked`), null where not written
 * @param {ReadonlyArray<'ascending'|'descending'>} directions
 * @returns {number[]} The selected genes' positions, first ranked first
 */
export function rankedGenes(marked, statistics, directions) {
  const order = [];
  for (let gene = 0; gene < marked.length; gene++) if (marked[gene]) order.push(gene);
  return order.sort((a, b) => {
    for (let at = 0; at < statistics.length; at++) {
      const values = statistics[at];
      if (values === null || values[a] === values[b]) continue;
      if (Number.isNaN(values[a]) || Number.isNaN(values[b])) return Number.isNaN(values[a]) ? 1 : -1;
      return directions[at] === 'ascending' ? values[a] - values[b] : values[b] - values[a];
    }
    return a - b;
  });
}

// -------------------------------------------------------------------------
// Each diagnostic

/** QC metrics' distributions: one metric's histogram over the cells, the metric chosen above it. */
async function distributions(result, diagnostic, use) {
  const columns = await Promise.all(diagnostic.reads.elements.map(async role => ({ key: keyOf(result, role), values: columnValues(await use.element(role)) })));
  const metric = columns.find(column => column.key === use.choice.metric) ?? columns[0];
  const rows = await Promise.all(columns.map(async column => {
    const finite = finiteOf(column.values);
    const { median, mad } = await medianAndMad(finite, use.signal);
    return [column.key, finite.length, median, mad];
  }));
  return {
    // The histogram passes over the cells with no value (`histogram.js`).
    plot: { plotType: 'histogram', pageData: [{ pageName: 'Cells', values: metric.values, variableInfo: { name: metric.key } }], options: { nbins: HISTOGRAM_BINS }, valueLabel: metric.key },
    table: { columns: ['metric', 'cells', 'median', 'mad'], rows },
    picks: [{ key: 'metric', label: 'Metric', options: columns.map(column => ({ value: column.key, label: column.key })), value: metric.key }],
    notes: [],
  };
}

/** QC metrics' total counts against genes: one point a cell, colored by a third column where the diagnostic says. */
async function countsAgainstGenes(result, diagnostic, use) {
  const { x, y, color } = diagnostic.axes;
  const [xs, ys, cs] = await Promise.all([x, y, color].map(async role => (role === null ? null : columnValues(await use.element(role)))));
  const xLabel = keyOf(result, x);
  const yLabel = keyOf(result, y);
  return {
    plot: {
      plotType: 'scatterplot',
      // Every cell, as read: the scatter draws the cells whose two values are numbers, off this thread (`pointLayer`).
      pageData: [{ pageName: 'Cells', xValues: xs, yValues: ys, xLabel, yLabel, variableInfo: { name: yLabel } }],
      options: {
        pointLayer: true, showTrendline: false, showR2: false, colorByPage: false, showDensity: false,
        ...(cs === null ? {} : { colorValues: { values: cs, label: keyOf(result, color) } }),
      },
    },
    // One point a cell is no table: the cells' numbers are columns of the dataset already.
    table: null,
    picks: [],
    notes: [],
  };
}

/** QC flags' thresholds: a metric's histogram in one group, with that group's bounds. */
async function thresholds(result, diagnostic, use) {
  const { method } = use;
  const [recordRead, flagsRead, groups, metrics] = await Promise.all([
    use.element(roleOfStructure(diagnostic, method, 'uns.record')),
    use.element(roleOfStructure(diagnostic, method, 'obs.flags')),
    use.input(inputOfKind(diagnostic, method, 'labeling')),
    use.input(inputOfKind(diagnostic, method, 'result')),
  ]);
  const record = revive(recordRead.value);
  const flags = columnValues(flagsRead);
  const slots = record.groups.length + 1;
  const groupName = slot => (slot < record.groups.length ? String(record.groups[slot]) : record.groups.length === 0 ? EVERY_CELL : NO_GROUP);
  const metricsAll = Object.keys(record.thresholds);
  const rows = [];
  for (let slot = 0; slot < slots; slot++) {
    for (const metric of metricsAll) {
      const at = record.thresholds[metric];
      if (!(at.cells[slot] > 0)) continue;
      rows.push([groupName(slot), metric, at.cells[slot], at.median[slot], at.mad[slot], at.lower[slot], at.upper[slot]]);
    }
  }
  const notes = [];
  // The slot of each cell: its group in the record's order, read as the dataset holds the grouping now.
  /** @type {(cell: number) => number} */
  let slotOf = () => slots - 1;
  if (groups !== null && groups?.gone === true) {
    notes.push('Its groups are no longer in the dataset: every cell is drawn together.');
  } else if (groups !== null) {
    const slotByName = new Map(record.groups.map((name, slot) => [String(name), slot]));
    const slotOfCode = groups.categories.map(name => slotByName.get(String(name)) ?? slots - 1);
    slotOf = cell => (groups.codes[cell] < 0 ? slots - 1 : slotOfCode[groups.codes[cell]]);
  }
  const flaggedIn = new Float64Array(slots);
  for (let cell = 0; cell < flags.length; cell++) if (flags[cell] === 1) flaggedIn[slotOf(cell)] += 1;
  const shownSlots = [];
  for (let slot = 0; slot < slots; slot++) if (record.thresholds[metricsAll[0]].cells[slot] > 0) shownSlots.push(slot);
  // The group with the most flags first, unless one is chosen.
  const byFlags = [...shownSlots].sort((a, b) => flaggedIn[b] - flaggedIn[a] || a - b);
  const groupChosen = shownSlots.find(slot => groupName(slot) === use.choice.group) ?? byFlags[0] ?? slots - 1;
  // A metric is drawn from the QC metrics column it is the values of (the kernel's one map of them).
  const drawable = metricsAll.filter(metric => Object.hasOwn(THRESHOLD_ROLES, metric));
  const metric = drawable.includes(use.choice.metric) ? use.choice.metric : drawable[0];
  const values = metrics?.[THRESHOLD_ROLES[metric]];
  if (values === undefined) throw new TypeError(`The QC metrics result QC flags read holds no ${THRESHOLD_ROLES[metric]}, which the threshold of ${metric} is of.`);
  const groupOnly = notes.length > 0 ? null : cell => slotOf(cell) === groupChosen;
  const shown = finiteOf(values, groupOnly);
  const bounds = record.thresholds[metric];
  const lines = [];
  if (bounds.mad[groupChosen] > 0) {
    for (const [side, at] of [['lower', bounds.lower[groupChosen]], ['upper', bounds.upper[groupChosen]]]) if (Number.isFinite(at)) lines.push({ x: at, label: side });
  } else {
    notes.push(`${metric} has no deviation in ${groupName(groupChosen)}: it flags no cell there.`);
  }
  return {
    plot: {
      plotType: 'histogram',
      pageData: [{ pageName: groupName(groupChosen), values: shown, variableInfo: { name: metric } }],
      options: { nbins: HISTOGRAM_BINS, referenceLines: lines },
      valueLabel: metric,
    },
    table: { columns: ['group', 'metric', 'cells', 'median', 'mad', 'lower', 'upper'], rows },
    picks: [
      { key: 'metric', label: 'Metric', options: drawable.map(each => ({ value: each, label: each })), value: metric },
      {
        key: 'group', label: 'Group',
        options: byFlags.map(slot => ({ value: groupName(slot), label: `${groupName(slot)} · ${formatCountOf(flaggedIn[slot], 'flag')}` })),
        value: groupName(groupChosen),
      },
    ],
    notes,
  };
}

/**
 * A gene selection: its genes on the diagnostic's axes (`x` null: by the
 * rank of `y` among every gene), the selected ones apart, and its cut: the
 * last gene selected where it ranks, the cut-offs where it selected by them.
 */
async function genePlot(result, diagnostic, use) {
  const { x, y, log } = diagnostic.axes;
  const params = result.recipe.params;
  const { flag, by, order: directions } = use.method.ranked(params);
  const [markedRead, statisticRead, meansRead, names, ranks] = await Promise.all([
    use.element(flag), use.element(y), x === null ? null : use.element(x), use.geneNames(flag),
    Promise.all(by.map(async role => (await use.element(role))?.column.values ?? null)),
  ]);
  const marked = markedRead.column.values;
  const statistic = statisticRead.column.values;
  const means = meansRead === null ? null : meansRead.column.values;
  const ranked = rankedGenes(marked, ranks, directions);
  const rankOf = new Int32Array(marked.length);
  ranked.forEach((gene, at) => { rankOf[gene] = at + 1; });
  const yLabel = keyOf(result, y);
  const xLabel = x === null ? 'rank' : keyOf(result, x);
  /** Each gene's place on the x axis: its mean, or the rank of its statistic among every gene with one. */
  let xOf = means;
  if (xOf === null) {
    const byStatistic = [];
    for (let gene = 0; gene < statistic.length; gene++) if (Number.isFinite(statistic[gene])) byStatistic.push(gene);
    byStatistic.sort((a, b) => statistic[b] - statistic[a] || a - b);
    const place = new Float64Array(statistic.length).fill(NaN);
    byStatistic.forEach((gene, at) => { place[gene] = at + 1; });
    xOf = place;
  }
  // Two pages, the selected genes and the others, each the genes in file order; the plot draws those with both numbers.
  const pageOf = on => {
    const genes = [];
    for (let gene = 0; gene < marked.length; gene++) if (Boolean(marked[gene]) === on) genes.push(gene);
    const xValues = new Float64Array(genes.length);
    const yValues = new Float64Array(genes.length);
    const pointNames = new Array(genes.length);
    genes.forEach((gene, at) => {
      xValues[at] = xOf[gene];
      yValues[at] = statistic[gene];
      pointNames[at] = names?.[gene] ?? String(gene);
    });
    return { pageName: on ? 'Selected' : 'Not selected', xValues, yValues, pointNames, xLabel, yLabel, variableInfo: { name: yLabel } };
  };
  const pageData = [pageOf(true), pageOf(false)].filter(page => page.xValues.length > 0);
  const options = {
    pointLayer: true, showTrendline: false, showR2: false, colorByPage: true, showDensity: false,
    logScaleX: log.includes('x'), logScaleY: log.includes('y'),
  };
  if (by.length === 1 && by[0] === y && x === null && ranked.length > 0) {
    // Ranked by the one statistic on its x axis: the cut stands after the last gene selected.
    options.referenceLines = [{ axis: 'x', value: ranked.length + 0.5, label: `${formatCountOf(ranked.length, 'gene')} selected` }];
  } else if (flavorRow(params.flavor).cutoffs && params.n_top_genes === null) {
    // Selected by the cut-offs of mean and dispersion: each one drawn.
    options.referenceLines = [
      { axis: 'x', value: params.min_mean, label: 'least mean' }, { axis: 'x', value: params.max_mean, label: 'most mean' },
      { axis: 'y', value: params.min_disp, label: 'least dispersion' },
      ...(params.max_disp === null || params.max_disp === undefined ? [] : [{ axis: 'y', value: params.max_disp, label: 'most dispersion' }]),
    ];
  }
  // The table: every gene, the selected ones by their rank first, then the others by the statistic.
  const others = [];
  for (let gene = 0; gene < marked.length; gene++) if (!marked[gene]) others.push(gene);
  others.sort((a, b) => {
    const [va, vb] = [statistic[a], statistic[b]];
    if (Number.isNaN(va) || Number.isNaN(vb)) return Number.isNaN(va) === Number.isNaN(vb) ? a - b : Number.isNaN(va) ? 1 : -1;
    return vb - va || a - b;
  });
  const columns = ['gene', ...(means === null ? [] : ['mean']), yLabel, keyOf(result, flag), 'rank'];
  const number = value => (Number.isFinite(value) ? Number(value) : null);
  const rows = [...ranked, ...others].map(gene => [
    names?.[gene] ?? String(gene), ...(means === null ? [] : [number(means[gene])]), number(statistic[gene]), marked[gene] ? 'true' : 'false', rankOf[gene] === 0 ? null : rankOf[gene],
  ]);
  return { plot: { plotType: 'scatterplot', pageData, options }, table: { columns, rows }, picks: [], notes: [] };
}

/**
 * PCA's variance: each component's share of the variance, the cumulative
 * share, the elbow, and the columns each result computed from this
 * decomposition reads (its recipe's columns of the obsm it wrote).
 */
async function variance(result, diagnostic, use) {
  const record = revive((await use.element(roleOfStructure(diagnostic, use.method, 'uns.decomposition'))).value);
  const ratio = Array.from(record.variance_ratio, Number);
  const each = Array.from(record.variance ?? [], Number);
  const categories = ratio.map((_, at) => `PC${at + 1}`);
  const cumulative = [];
  let sum = 0;
  for (const share of ratio) cumulative.push(sum += share);
  const markers = [];
  const mark = (columns, label) => {
    if (Number.isInteger(columns) && columns >= 1 && columns <= ratio.length && !markers.some(marker => marker.category === categories[columns - 1])) {
      markers.push({ category: categories[columns - 1], label });
    }
  };
  mark(use.summary('elbow'), 'elbow');
  // A result computed from these components reads their first columns (all of them when it names none).
  for (const other of use.dependants()) {
    for (const input of other.recipe?.inputs ?? []) {
      if (input.slot !== 'obsm' || input.from?.result !== result.id) continue;
      mark(input.columns === null ? ratio.length : input.columns?.[1], resultMethodOf(other.method).title);
    }
  }
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Components', categories, heights: ratio, heightsLabel: 'variance ratio', line: { values: cumulative, name: 'cumulative' }, variableInfo: { name: 'variance ratio' } }],
      options: { sortBy: 'none', showLegend: false, markers },
    },
    table: {
      columns: ['component', 'variance', 'variance_ratio', 'cumulative'],
      rows: ratio.map((share, at) => [at + 1, Number.isFinite(each[at]) ? each[at] : null, share, cumulative[at]]),
    },
    picks: [],
    notes: [],
  };
}

/** Each diagnostic's builder, by its id: a diagnostic a method declares that is not here fails the drift test. */
export const DIAGNOSTIC_BUILDERS = Object.freeze({
  distributions,
  'counts-genes': countsAgainstGenes,
  'counts-genes-mt': countsAgainstGenes,
  thresholds,
  dispersions: genePlot,
  variances: genePlot,
  residuals: genePlot,
  deviance: genePlot,
  variance,
});

/**
 * What a builder of `diagnostic` reaches of `reads`: each read by a role or
 * key the diagnostic declares, any other refused.
 *
 * @param {{id: string, method: string, summary: Object|null, recipe: {params: Object}}} result
 * @param {DiagnosticEntry} diagnostic
 * @param {DiagnosticReads & {method: Object}} reads
 * @returns {DeclaredReads}
 */
function declaredReads(result, diagnostic, { read, readInput, geneNames, results = [], choice = {}, method, signal = null }) {
  const declared = (list, what) => name => {
    if (!list.includes(name)) throw new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the ${what} '${name}', which it does not declare.`);
  };
  // A diagnostic that reads the genes its method ranks reads this recipe's selection and the statistics it ranks them by.
  const ranks = diagnostic.reads.ranked ? method.ranked(result.recipe.params) : null;
  const isElement = declared([...diagnostic.reads.elements, ...(ranks === null ? [] : [ranks.flag, ...ranks.by])], 'element');
  const isInput = declared(diagnostic.reads.inputs, 'input');
  const isSummary = declared(diagnostic.reads.summary, 'summary number');
  return {
    element: async role => { isElement(role); return read(role); },
    input: async role => { isInput(role); return readInput === undefined ? null : readInput(role); },
    geneNames: async role => { isElement(role); return geneNames === undefined ? null : geneNames(role); },
    summary: key => { isSummary(key); return result.summary?.[key]; },
    dependants: () => {
      if (!diagnostic.reads.dependants) throw new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the results computed from it, which it does not declare.`);
      return results.filter(other => other.recipe?.inputs?.some(input => input.from?.result === result.id));
    },
    choice, method, signal,
  };
}

/**
 * The plot and the table of one diagnostic of a result, from the result
 * alone. Never computes: a result whose values are not here answers null,
 * having read nothing.
 *
 * @param {{id: string, method: string, recipe: Object, summary: Object|null}} result - A mounted result
 * @param {DiagnosticEntry} diagnostic - Of its method
 * @param {DiagnosticReads & {method: Object}} reads - `method`: the result's (`methods/index.js`)
 * @returns {Promise<Diagnostic|null>}
 */
export async function diagnosticOf(result, diagnostic, reads) {
  if (!reads.made) return null;
  const build = DIAGNOSTIC_BUILDERS[diagnostic.id];
  if (build === undefined) throw new RangeError(`No builder draws the diagnostic '${diagnostic.id}' of ${result.method}.`);
  return build(result, diagnostic, declaredReads(result, diagnostic, reads));
}

/**
 * A table as a CSV file's text: a header of its columns, then a line a
 * row, each cell by the app's one CSV rule (`csv-export.js` `toCSVCell`: a
 * value with a comma, a quote or a line break quoted, a number that is not
 * finite and nothing blank).
 *
 * @param {{columns: string[], rows: Array<Array<string|number|null>>}} table
 * @returns {string}
 */
export function tableCsv(table) {
  return [table.columns, ...table.rows].map(row => row.map(toCSVCell).join(',')).join('\n');
}
