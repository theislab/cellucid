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
 * implementation for both. A result's column of the cells by the groups of
 * any field (`compute.result`'s `by`, `tableBy`) is a table by the same
 * rules as the by-group diagnostic's.
 *
 * - **Nothing is computed.** A result whose values are not in this
 *   browser answers null and reads nothing; a remade result answers the
 *   same, since everything drawn is read from its elements and record.
 * - **A diagnostic reads what it declares, and nothing else.** A builder
 *   reaches an element, an input, a gene axis or a summary number only by
 *   the role or key its declaration names (`reads`; its points by `axes`;
 *   with `ranked`, the selection and the statistics its recipe ranks genes
 *   by, `method.ranked`; with `dependants`, the results computed from it;
 *   with `siblings`, the rungs of the ladder it stands in, its own summary's
 *   declared numbers of each: `computed-value.js` `siblingsOf`; a
 *   family written once a value of a list, by its role, each instance its
 *   recipe writes: `instances`),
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
import { dendrogramNodes, mergesOf } from '../../numerics/hierarchy.js';
import { quantileLinear } from '../../numerics/order-stats.js';
import { formatCountOf } from '../../utils/format-units.js';
import { THRESHOLD_ROLES } from './kernels/qc-flags.js';
import { sampleKeysOf } from './kernels/scrublet.js';
import { siblingsOf } from './computed-value.js';
import { outputsOf } from './methods/define-method.js';
import { resultMethodOf } from './methods/index.js';
import { STRUCTURES } from './structures.js';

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
 * @property {{plotType: string, pageData: Object[]|Object, options: Object, valueLabel?: string}} plot - `pageData`: its type's pages, or a heatmap's one page of its matrix
 * @property {{columns: string[], rows: Array<Array<string|number|null>>, page?: {key: string, value: string, values: string[]}}|null} table -
 *   `page`: a table of several pages (one a lineage) says the pick that chooses its page (`key`), the page it is of
 *   and every page in order; drawn with another of them chosen, the table is that page's
 * @property {Array<{key: string, label: string, options: Array<{value: string, label: string}>, value: string}>} picks
 * @property {string[]} notes
 * @property {'cells'|'groups'} marks - What one mark of its plot stands for (`DIAGNOSTIC_BUILDERS`)
 */

/**
 * @typedef {{id: string, title: string, plot: string, when: Function|null,
 *   reads: {summary: ReadonlyArray<string>, elements: ReadonlyArray<string>, inputs: ReadonlyArray<string>, ranked: boolean, dependants: boolean,
 *   siblings: string|null},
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
 * @property {(family: string) => Array<{role: string, value: string}>} instances - The instances the recipe writes of
 *   a family over a list the diagnostic declares (`each: {list}`: one a lineage), each with its role and its value
 * @property {() => ReadonlyArray<any>} dependants - The mounted results computed from this one
 * @property {() => ReadonlyArray<any>} siblings - The rungs of the ladder this one stands in (it among them), by the
 *   value its method's sweep sets, ascending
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

/** The quartiles a by-group table gives: the first, the median and the third. */
const QUARTILES = Object.freeze([0.25, 0.5, 0.75]);

/**
 * Quantiles of finite values by numpy's linear rule (`order-stats.js`
 * `quantileLinear`, the one rule), their two order statistics each selected
 * on an analysis worker. `values` is given away: it is moved to the worker.
 *
 * @param {Float64Array} values
 * @param {ReadonlyArray<number>} probabilities - Each in [0, 1]
 * @param {AbortSignal|null} signal
 * @returns {Promise<number[]>} NaN each for no values
 */
async function quantilesOf(values, probabilities, signal) {
  const count = values.length;
  if (count === 0) return probabilities.map(() => NaN);
  // The two neighbours of each quantile's place in the order, asked once each.
  const wanted = new Set();
  for (const p of probabilities) {
    const at = Math.floor((count - 1) * p);
    wanted.add(at);
    if (at + 1 < count) wanted.add(at + 1);
  }
  const positions = [...wanted].sort((a, b) => a - b);
  const { selected } = await getComputeManager().execute(OperationType.COMPUTE_ORDER_STATISTICS, { values, positions }, { transfer: true, signal });
  // The order statistics stand at their places: the rule reads only the two it interpolates between.
  const sorted = Object.fromEntries(positions.map((position, at) => [position, selected[at]]));
  return probabilities.map(p => quantileLinear(/** @type {ArrayLike<number>} */ (/** @type {unknown} */ ({ ...sorted, length: count })), count, p));
}

/** The key a recipe wrote an output role under. */
const keyOf = (result, role) => String(result.recipe.keys[role] ?? role);

/** The structure of an output role a method declares: an output's, or a family's over a list (its instances' structure). */
const structureOfRole = (method, role) => (method.superset.find(output => output.role === role) ?? method.outputs.find(output => output.role === role))?.structure;

/** The elements a diagnostic reads whose structure is `structure`, in its declaration's order. */
const rolesOfStructure = (diagnostic, method, structure) => diagnostic.reads.elements.filter(role => structureOfRole(method, role) === structure);

/** The one element a diagnostic reads whose structure is `structure` (`structures.js`). */
function roleOfStructure(diagnostic, method, structure) {
  const roles = rolesOfStructure(diagnostic, method, structure);
  if (roles.length !== 1) throw new TypeError(`The diagnostic '${diagnostic.id}' of ${method.id} reads one element of structure '${structure}', not ${roles.length}.`);
  return roles[0];
}

/** The one input a diagnostic reads of kind `kind` (`define-method.js` `INPUT_KINDS`). */
function inputOfKind(diagnostic, method, kind) {
  const roles = diagnostic.reads.inputs.filter(role => method.inputs.find(input => input.role === role)?.kind === kind);
  if (roles.length !== 1) throw new TypeError(`The diagnostic '${diagnostic.id}' of ${method.id} reads one input of kind '${kind}', not ${roles.length}.`);
  return roles[0];
}

/** The kinds of input a by-group diagnostic takes its groups from: a labeling, or the field a root is a category of. */
const GROUPING_KINDS = Object.freeze(['labeling', 'cell']);

/**
 * The groups a diagnostic draws by: the cells of each category of the one
 * field it reads (its input of a kind in `GROUPING_KINDS`), as the dataset
 * holds that field now, with the root's category where the input is a root
 * (kind `cell`); one group of every cell where the recipe read no field (a
 * density over every cell) or the field is gone (said in `notes`).
 *
 * @returns {Promise<{names: string[], slotOf: (cell: number) => number, root: string|null, none: number|null, notes: string[]}>} -
 *   `slotOf`: a cell's group, its index in `names`; a cell in no category is in the last group, `(no group)`, whose
 *   index is `none` (null where every cell is drawn together)
 */
async function fieldGroups(result, diagnostic, use) {
  const roles = diagnostic.reads.inputs.filter(role => GROUPING_KINDS.includes(use.method.inputs.find(input => input.role === role)?.kind));
  if (roles.length !== 1) throw new TypeError(`The diagnostic '${diagnostic.id}' of ${use.method.id} reads one input of kind ${GROUPING_KINDS.join(' or ')}, not ${roles.length}.`);
  const [role] = roles;
  const input = use.method.inputs.find(each => each.role === role);
  const root = input.kind === 'cell' ? result.recipe.params[input.option] ?? null : null;
  const groups = await use.input(role);
  if (groups === null || groups?.gone === true) {
    // Read where the field is no longer in the dataset (a caller that reads no inputs, and a recipe of no field, answer null).
    const field = result.recipe.inputs.find(each => each.role === role)?.key ?? null;
    const notes = groups === null ? [] : [`The groups' field ${field} is no longer in the dataset: every cell is drawn together.`];
    return { names: [EVERY_CELL], slotOf: () => 0, root: null, none: null, notes };
  }
  return { ...groupsOfCodes(groups), root: root === null ? null : String(root.category), notes: [] };
}

/**
 * The groups of a field's codes (`{codes, categories}`, a code below zero
 * in no category): one a category, in the field's order, then `(no
 * group)`, whose index is `none`.
 *
 * @param {{codes: ArrayLike<number>, categories: ReadonlyArray<unknown>}} field
 * @returns {{names: string[], slotOf: (cell: number) => number, none: number}}
 */
function groupsOfCodes({ codes, categories }) {
  const names = [...categories.map(String), NO_GROUP];
  const none = names.length - 1;
  return { names, slotOf: cell => (codes[cell] < 0 ? none : codes[cell]), none };
}

/**
 * The groups of `fieldGroups` (or `groupsOfCodes`, with no root) that hold
 * a cell, in the order a by-group table gives them: the root's first, then
 * by `key` (a group with no value of it after those with one), the cells in
 * no category last; ties in the field's order.
 */
function groupOrder(groups, cells, key) {
  const held = [];
  for (let slot = 0; slot < groups.names.length; slot++) if (cells[slot] > 0) held.push(slot);
  const rank = slot => (groups.names[slot] === groups.root ? 0 : slot === groups.none ? 2 : 1);
  return held.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const [ka, kb] = [key(a), key(b)];
    if (Number.isNaN(ka) !== Number.isNaN(kb)) return Number.isNaN(ka) ? 1 : -1;
    return (Number.isNaN(ka) ? 0 : ka - kb) || a - b;
  });
}

/** The finite values of `values` in each group, and the cells of each group, in one pass over the cells. */
function valuesByGroup(values, groupCount, slotOf) {
  const cells = new Float64Array(groupCount);
  const finite = new Float64Array(groupCount);
  for (let cell = 0; cell < values.length; cell++) {
    const slot = slotOf(cell);
    cells[slot] += 1;
    if (Number.isFinite(values[cell])) finite[slot] += 1;
  }
  const out = Array.from({ length: groupCount }, (_, slot) => new Float64Array(finite[slot]));
  const filled = new Float64Array(groupCount);
  for (let cell = 0; cell < values.length; cell++) {
    if (!Number.isFinite(values[cell])) continue;
    const slot = slotOf(cell);
    out[slot][filled[slot]++] = values[cell];
  }
  return { cells, values: out };
}

/** The mean of finite values; NaN for none. */
function meanOf(values) {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return values.length === 0 ? NaN : sum / values.length;
}

/** A number as a table holds it: null where it is none. */
const tableNumber = value => (Number.isFinite(value) ? Number(value) : null);

/** The columns of a table of numbers by group: each group's cells, mean, quartiles and cells with no value. */
const GROUPED_NUMBERS = Object.freeze(['group', 'cells', 'mean', 'median', 'q25', 'q75', 'without_value']);

/** The quartiles of each group's values (`valuesByGroup`), each group's selected on an analysis worker. */
const quartilesByGroup = (grouped, signal) => Promise.all(grouped.values.map(values => quantilesOf(Float64Array.from(values), QUARTILES, signal)));

/** A group's row of a table of numbers by group (`GROUPED_NUMBERS`), from `valuesByGroup` and `quartilesByGroup`. */
function groupedNumbersRow(groups, grouped, quartiles, slot) {
  const [q25, median, q75] = quartiles[slot].map(tableNumber);
  return [groups.names[slot], grouped.cells[slot], tableNumber(meanOf(grouped.values[slot])), median, q25, q75, grouped.cells[slot] - grouped.values[slot].length];
}

/** The entries of a CSR matrix, row by row: `visit(row, column, value)`. */
function eachEntry(sparse, visit) {
  const { indptr, indices, data } = sparse;
  for (let row = 0; row + 1 < indptr.length; row++) {
    for (let at = Number(indptr[row]); at < Number(indptr[row + 1]); at++) visit(row, Number(indices[at]), Number(data[at]));
  }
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

/** A diffusion map's components as the barplot names them: DC0 (the stationary one), DC1, … as scanpy's plots count them. */
const componentName = at => `DC${at}`;

/**
 * A diffusion map's eigenvalues: one bar a component, the largest gap
 * marked on the last component before it (its summary's `gap`); the
 * connected parts' stationary components (the first `segments`, each of
 * eigenvalue 1) said in a note where there are several. The table is each
 * eigenvalue with the fall to the next. A component the graph does not hold
 * (NaN) has no bar.
 */
async function eigenvalues(result, diagnostic, use) {
  const read = await use.element(roleOfStructure(diagnostic, use.method, 'uns.eigenvalues'));
  const values = Array.from(revive(read.value), Number);
  const categories = values.map((_, at) => componentName(at));
  const segments = Number(use.summary('segments'));
  const gap = Number(use.summary('gap'));
  // One marker: two labels above neighbouring bars run into each other at the sidebar's width.
  const markers = Number.isInteger(gap) && gap >= 1 && gap <= values.length ? [{ category: categories[gap - 1], label: 'largest gap' }] : [];
  const notes = Number.isInteger(segments) && segments > 1 && segments <= values.length
    ? [`${categories[0]} to ${categories[segments - 1]} are the stationary components of the graph's ${segments} connected parts.`]
    : [];
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Components', categories, heights: values, heightsLabel: 'eigenvalue', variableInfo: { name: 'eigenvalue' } }],
      options: { sortBy: 'none', showLegend: false, markers },
    },
    table: {
      columns: ['component', 'eigenvalue', 'gap_after'],
      rows: values.map((value, at) => [at, tableNumber(value), at + 1 < values.length ? tableNumber(value - values[at + 1]) : null]),
    },
    picks: [],
    notes,
  };
}

/** Whether every value is above 0 and the largest is more than ten times the least: a list a log scale reads. */
function spansDecades(values) {
  if (values.length === 0 || !values.every(value => value > 0)) return false;
  return Math.max(...values) > 10 * Math.min(...values);
}

/**
 * A number of a layout by iteration (its summary's list, `reads.summary`'s
 * first; its second, where declared, the iterations each was made at, else
 * one an iteration from the first): one bar an iteration, the question
 * being whether the last iterations still moved it. The bars are named by
 * the method's label of the list; the table is each iteration with it. A
 * list of positive numbers that spans more than a power of ten (a layout's
 * movement, which falls from about its size to a thousandth of it) is
 * drawn on a log scale, where its last iterations can be read.
 */
async function byIteration(result, diagnostic, use) {
  const [key, at] = diagnostic.reads.summary;
  const values = Array.from(use.summary(key), Number);
  const iterations = at === undefined ? values.map((_, index) => index + 1) : Array.from(use.summary(at), Number);
  const label = use.method.summary.find(entry => entry.key === key).label;
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Iterations', categories: iterations.map(String), heights: values, heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false, logScale: spansDecades(values) },
    },
    table: { columns: ['iteration', key], rows: values.map((value, index) => [iterations[index], tableNumber(value)]) },
    picks: [],
    notes: [],
  };
}

/**
 * A number of each cell by group: the values of each category of the field
 * the result read (`fieldGroups`: a pseudotime by its root's field, a
 * density by its groups), a root's category first and outlined, the others
 * by their median. Where the result writes several numbers a cell (a
 * pseudotime and its entropy), one is drawn, chosen above the plot, and the
 * table gives the mean of each other. The table counts each group's cells
 * without a value of the first (a pseudotime's cells the root does not
 * reach, a density's cells of no density).
 */
async function byGroup(result, diagnostic, use) {
  const roles = rolesOfStructure(diagnostic, use.method, 'obs.numbers');
  const [columns, groups] = await Promise.all([
    Promise.all(roles.map(async role => ({ key: keyOf(result, role), values: columnValues(await use.element(role)) }))),
    fieldGroups(result, diagnostic, use),
  ]);
  const drawn = columns.find(column => column.key === use.choice.values) ?? columns[0];
  const groupCount = groups.names.length;
  const byColumn = columns.map(column => valuesByGroup(column.values, groupCount, groups.slotOf));
  const main = byColumn[0];
  const shown = byColumn[columns.indexOf(drawn)];
  const quartiles = await quartilesByGroup(main, use.signal);
  const order = groupOrder(groups, main.cells, slot => quartiles[slot][1]);
  const rows = order.map(slot => [...groupedNumbersRow(groups, main, quartiles, slot), ...byColumn.slice(1).map(other => tableNumber(meanOf(other.values[slot])))]);
  const emphasis = groups.root !== null && order.some(slot => groups.names[slot] === groups.root) ? [groups.root] : [];
  return {
    plot: {
      plotType: 'boxplot',
      // A group with no value is no box; the table still counts it.
      pageData: order.filter(slot => shown.values[slot].length > 0).map(slot => ({ pageName: groups.names[slot], values: shown.values[slot], variableInfo: { name: drawn.key } })),
      options: { showPoints: 'none', emphasis },
      valueLabel: drawn.key,
    },
    table: {
      columns: [...GROUPED_NUMBERS, ...columns.slice(1).map(column => `${column.key}_mean`)],
      rows,
    },
    picks: columns.length === 1 ? [] : [{ key: 'values', label: 'Values', options: columns.map(column => ({ value: column.key, label: column.key })), value: drawn.key }],
    notes: groups.notes,
  };
}

/**
 * A column of a result's cells by the categories of another field (what
 * `compute.result` answers with `by`: a score by cell type, the phase by
 * sample), the cells in no category of the field last, as `(no group)`. A
 * column of numbers gives each group's cells, mean, quartiles and cells
 * with no value, as the by-group diagnostic's table does, the groups by
 * falling mean; a labeling, the cells each group holds of each of its
 * categories (a column `<key>_<category>` each, then the cells in none of
 * them), the groups by falling cells. Reads nothing: the caller hands both
 * at the result's cells.
 *
 * @param {{key: string, read: ElementRead}|{key: string, codes: ArrayLike<number>, categories: ReadonlyArray<unknown>}} column -
 *   A column of numbers as the store hands it, or a labeling's codes (below zero where a cell is in no category) and
 *   its categories
 * @param {{codes: ArrayLike<number>, categories: ReadonlyArray<unknown>}} by - The field's codes at the same cells
 * @param {AbortSignal|null} [signal] - Stops the selection of the quartiles
 * @returns {Promise<{columns: string[], rows: Array<Array<string|number|null>>}>}
 */
export async function tableBy(column, by, signal = null) {
  const groups = { ...groupsOfCodes(by), root: null };
  const groupCount = groups.names.length;
  if ('read' in column) {
    const grouped = valuesByGroup(columnValues(column.read), groupCount, groups.slotOf);
    const [quartiles, means] = [await quartilesByGroup(grouped, signal), grouped.values.map(meanOf)];
    const order = groupOrder(groups, grouped.cells, slot => -means[slot]);
    return { columns: [...GROUPED_NUMBERS], rows: order.map(slot => groupedNumbersRow(groups, grouped, quartiles, slot)) };
  }
  // A row a group: its cells of each category of the labeling, then its cells in none.
  const width = column.categories.length + 1;
  const cells = new Float64Array(groupCount);
  const crossed = new Float64Array(groupCount * width);
  for (let cell = 0; cell < column.codes.length; cell++) {
    const slot = groups.slotOf(cell);
    const code = column.codes[cell];
    cells[slot] += 1;
    crossed[slot * width + (code < 0 ? width - 1 : code)] += 1;
  }
  const order = groupOrder(groups, cells, slot => -cells[slot]);
  return {
    columns: ['group', 'cells', ...column.categories.map(category => `${column.key}_${String(category)}`), 'without_value'],
    rows: order.map(slot => [groups.names[slot], cells[slot], ...crossed.subarray(slot * width, (slot + 1) * width)]),
  };
}

/**
 * A graph of groups (PAGA): its connectivities as a groups × groups matrix,
 * the tree's edges marked with a dot, the groups ordered by a walk of the
 * tree from the largest group (each group's neighbours by falling
 * connectivity; another part of a forest from its own largest group). A
 * group of no cell is not drawn. The table is every pair joined at all, by
 * falling connectivity.
 */
async function connectivity(result, diagnostic, use) {
  // Plotly's Blues runs from its darkest at 0: reversed, no connectivity is the light end (so in `fatesByGroup`).
  const { method } = use;
  const [recordRead, sizesRead] = await Promise.all([
    use.element(roleOfStructure(diagnostic, method, 'uns.abstraction')),
    use.element(roleOfStructure(diagnostic, method, 'uns.sizes')),
  ]);
  const record = revive(recordRead.value);
  const names = recordRead.labeling.categories.map(String);
  const sizes = revive(sizesRead.value);
  const count = names.length;
  const strength = new Map();
  const pairKey = (a, b) => (a < b ? a * count + b : b * count + a);
  eachEntry(record.connectivities.$sparse, (row, column, value) => { if (row !== column && value > 0) strength.set(pairKey(row, column), value); });
  const tree = new Set();
  const treeNeighbours = Array.from({ length: count }, () => []);
  eachEntry(record.connectivities_tree.$sparse, (row, column, value) => {
    if (row === column || !(value > 0) || tree.has(pairKey(row, column))) return;
    tree.add(pairKey(row, column));
    treeNeighbours[row].push(column);
    treeNeighbours[column].push(row);
  });
  const weight = (a, b) => strength.get(pairKey(a, b)) ?? 0;
  // The walk: from the largest group not yet placed, depth first, the stronger neighbour first.
  const placed = new Uint8Array(count);
  const order = [];
  const bySize = Array.from({ length: count }, (_, group) => group).filter(group => sizes[group] > 0).sort((a, b) => sizes[b] - sizes[a] || a - b);
  for (const start of bySize) {
    if (placed[start]) continue;
    const stack = [start];
    while (stack.length > 0) {
      const group = stack.pop();
      if (placed[group]) continue;
      placed[group] = 1;
      order.push(group);
      // Pushed weakest first, so the strongest is walked next.
      const next = treeNeighbours[group].filter(other => !placed[other] && sizes[other] > 0).sort((a, b) => weight(group, a) - weight(group, b) || b - a);
      stack.push(...next);
    }
  }
  const drawnNames = order.map(group => names[group]);
  const n = order.length;
  // The heatmap's matrix: its rows (`genes`, the x axis) and its columns (`groupNames`, the y axis) both the groups.
  const values = new Float32Array(n * n);
  const marks = [];
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      values[x * n + y] = x === y ? NaN : weight(order[x], order[y]);
      if (x !== y && tree.has(pairKey(order[x], order[y]))) marks.push({ row: y, column: x });
    }
  }
  const pairs = [...strength.entries()].map(([key, value]) => [Math.floor(key / count), key % count, value])
    .sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]);
  const empty = count - n;
  return {
    plot: {
      plotType: 'gene-heatmap',
      pageData: n === 0
        ? { matrix: null, emptyText: 'No group has a cell.' }
        : { matrix: { values, genes: drawnNames, groupNames: drawnNames, nRows: n, nCols: n, transform: 'none' }, valueLabel: 'connectivity' },
      options: { colorscale: 'Blues', reverseColorscale: true, rangeMode: 'fixed', zmin: 0, zmax: 1, marks },
      valueLabel: 'connectivity',
    },
    table: {
      columns: ['group_a', 'group_b', 'connectivity', 'tree'],
      rows: pairs.map(([a, b, value]) => [names[a], names[b], value, tree.has(pairKey(a, b)) ? 'true' : 'false']),
    },
    picks: [],
    notes: empty > 0 ? [`${formatCountOf(empty, 'group')} with no cell ${empty === 1 ? 'is' : 'are'} not drawn.`] : [],
  };
}

/**
 * Fates by group (a pseudotime with fates): for each category of the root's
 * field, the mean probability of each fate over its cells, the groups by
 * their mean pseudotime. Drawn as given, every probability on one scale.
 */
async function fatesByGroup(result, diagnostic, use) {
  const { method } = use;
  const [fatesRead, pseudotimeRead, groups] = await Promise.all([
    use.element(roleOfStructure(diagnostic, method, 'obsm.table')),
    use.element(roleOfStructure(diagnostic, method, 'obs.numbers')),
    fieldGroups(result, diagnostic, use),
  ]);
  const { values: probabilities, shape: [cells, fates], columns: states } = fatesRead.frame;
  const pseudotime = columnValues(pseudotimeRead);
  const groupCount = groups.names.length;
  const counted = new Float64Array(groupCount);
  const sums = new Float64Array(groupCount * fates);
  const reached = new Float64Array(groupCount);
  const timeSums = new Float64Array(groupCount);
  for (let cell = 0; cell < cells; cell++) {
    const slot = groups.slotOf(cell);
    counted[slot] += 1;
    if (Number.isFinite(pseudotime[cell])) {
      reached[slot] += 1;
      timeSums[slot] += pseudotime[cell];
    }
    for (let fate = 0; fate < fates; fate++) {
      const value = probabilities[cell * fates + fate];
      if (Number.isFinite(value)) sums[slot * fates + fate] += value;
    }
  }
  // By mean pseudotime: the root's group, which starts it, first by the same rule as the pseudotime's boxes.
  const order = groupOrder(groups, counted, slot => (reached[slot] === 0 ? NaN : timeSums[slot] / reached[slot]));
  const meanAt = (slot, fate) => sums[slot * fates + fate] / counted[slot];
  // The heatmap's rows (`genes`, its x axis) are the fates; its columns (`groupNames`, its y axis) the groups.
  const values = new Float32Array(fates * order.length);
  for (let fate = 0; fate < fates; fate++) order.forEach((slot, at) => { values[fate * order.length + at] = meanAt(slot, fate); });
  return {
    plot: {
      plotType: 'gene-heatmap',
      pageData: fates === 0 || order.length === 0
        ? { matrix: null, emptyText: 'No fate was found.' }
        : { matrix: { values, genes: states.map(String), groupNames: order.map(slot => groups.names[slot]), nRows: fates, nCols: order.length, transform: 'none' }, valueLabel: 'fate probability' },
      options: { colorscale: 'Blues', reverseColorscale: true, rangeMode: 'fixed', zmin: 0, zmax: 1 },
      valueLabel: 'fate probability',
    },
    table: {
      columns: ['group', 'cells', ...states.map(state => `fate_${state}`)],
      rows: order.map(slot => [groups.names[slot], counted[slot], ...states.map((_, fate) => tableNumber(meanAt(slot, fate)))]),
    },
    picks: [],
    notes: groups.notes,
  };
}

/** The orders gene trends are drawn in, chosen above the plot: by strength (the table's), or by where each peaks. */
const TREND_ORDERS = Object.freeze([
  { value: 'strength', label: 'By strength', axis: 'by strength' },
  { value: 'peak', label: 'By peak', axis: 'by peak' },
]);

/**
 * Gene trends along a pseudotime: for the lineage chosen above the plot (one
 * instance a lineage of each family the diagnostic reads), every gene's
 * trend over the pseudotime's bins, each gene scaled to its own range, drawn
 * as a heatmap that scrolls its genes (`gene-heatmap.js` `scrollRows`): the
 * strongest first, or (Order) by the pseudotime of their peak, a gene with
 * none last. The heatmap reads the lineage's trends as they were read, in
 * the order given; nothing is copied. The table is every gene of the
 * lineage, by its strength.
 */
async function trends(result, diagnostic, use) {
  const { method } = use;
  const trendFamily = roleOfStructure(diagnostic, method, 'varm.table');
  const geneFamilies = rolesOfStructure(diagnostic, method, 'var.numbers');
  if (geneFamilies.length !== 2) throw new TypeError(`The diagnostic '${diagnostic.id}' of ${method.id} reads two families of structure 'var.numbers' (each gene's strength, then its peak), not ${geneFamilies.length}.`);
  const [strengthFamily, peakFamily] = geneFamilies;
  const lineages = use.instances(trendFamily);
  const lineage = lineages.find(each => each.value === use.choice.lineage) ?? lineages[0];
  const instanceOf = family => use.instances(family).find(each => each.value === lineage.value).role;
  const [trendRead, strengthRead, peakRead, names] = await Promise.all([
    use.element(lineage.role), use.element(instanceOf(strengthFamily)), use.element(instanceOf(peakFamily)), use.geneNames(lineage.role),
  ]);
  const { values: curves, shape: [genes, bins], columns: binNames } = trendRead.frame;
  const strength = columnValues(strengthRead);
  const peak = columnValues(peakRead);
  const ranked = rankedGenes(Uint8Array.from({ length: genes }, (_, gene) => (Number.isFinite(strength[gene]) ? 1 : 0)), [strength], ['descending']);
  const rankOf = new Int32Array(genes);
  ranked.forEach((gene, at) => { rankOf[gene] = at + 1; });
  const order = TREND_ORDERS.find(each => each.value === use.choice.order) ?? TREND_ORDERS[0];
  const drawn = Int32Array.from(ranked);
  // By the pseudotime of the peak, a gene with none last, ties by strength.
  if (order.value === 'peak') drawn.sort((a, b) => (Number(Number.isNaN(peak[a])) - Number(Number.isNaN(peak[b]))) || (Number.isNaN(peak[a]) ? 0 : peak[a] - peak[b]) || rankOf[a] - rankOf[b]);
  const geneName = gene => names?.[gene] ?? String(gene);
  return {
    plot: {
      plotType: 'gene-heatmap',
      pageData: ranked.length === 0 || bins === 0
        ? { matrix: null, emptyText: 'No gene has a trend.' }
        : {
          // The matrix's rows are the genes (the trends as read, a gene a row), its columns the bins.
          matrix: { values: curves, genes: Array.from({ length: genes }, (_, gene) => geneName(gene)), groupNames: binNames.map(String), nRows: genes, nCols: bins, transform: 'none', order: drawn },
          valueLabel: 'trend, scaled to each gene',
          rowOrderLabel: order.axis,
        },
      options: { colorscale: 'Viridis', reverseColorscale: false, rangeMode: 'fixed', zmin: 0, zmax: 1, scale: 'row-range', scrollRows: true },
      valueLabel: 'trend',
    },
    table: {
      columns: ['gene', 'lineage', 'strength', 'peak_pseudotime', 'rank'],
      rows: ranked.map(gene => [geneName(gene), lineage.value, tableNumber(strength[gene]), tableNumber(peak[gene]), rankOf[gene]]),
      page: { key: 'lineage', value: lineage.value, values: lineages.map(each => each.value) },
    },
    picks: [
      ...(lineages.length === 1 ? [] : [{ key: 'lineage', label: 'Lineage', options: lineages.map(each => ({ value: each.value, label: each.value })), value: lineage.value }]),
      { key: 'order', label: 'Order', options: TREND_ORDERS.map(each => ({ value: each.value, label: each.label })), value: order.value },
    ],
    notes: [],
  };
}

/**
 * A ladder's numbers by its value (Leiden's clusters and modularity by
 * resolution): one bar a rung mounted of the ladder this result stands in
 * (`siblings`: the same method, cells, graph and seed at another value),
 * the number drawn chosen above the plot (the first declared by default),
 * this result's own bar marked. The table is each rung with the key it is
 * named by and every number declared.
 */
async function ladder(result, diagnostic, use) {
  const each = /** @type {string} */ (diagnostic.reads.siblings);
  const keys = diagnostic.reads.summary;
  const rungs = use.siblings();
  const labelOf = key => use.method.summary.find(entry => entry.key === key).label;
  const drawn = keys.includes(use.choice.number) ? use.choice.number : keys[0];
  const categories = rungs.map(rung => String(rung.recipe.params[each]));
  const heights = rungs.map(rung => Number(rung.summary?.[drawn] ?? NaN));
  const own = rungs.findIndex(rung => rung.id === result.id);
  // A rung by the key it is named by: its first output that lands (Leiden's clusters).
  const naming = use.method.outputs.find(output => STRUCTURES[output.structure].lands !== null) ?? use.method.outputs[0];
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: use.method.options.entry(each).label, categories, heights, heightsLabel: labelOf(drawn), variableInfo: { name: labelOf(drawn) } }],
      options: { sortBy: 'none', showLegend: false, markers: own < 0 ? [] : [{ category: categories[own], label: 'this one' }] },
    },
    table: {
      columns: [each, 'key', ...keys],
      rows: rungs.map(rung => [rung.recipe.params[each], keyOf(rung, naming.role), ...keys.map(key => tableNumber(Number(rung.summary?.[key] ?? NaN)))]),
    },
    picks: keys.length === 1 ? [] : [{ key: 'number', label: 'Number', options: keys.map(key => ({ value: key, label: labelOf(key) })), value: drawn }],
    notes: rungs.length > 1 ? [] : [`Only this ${use.method.options.entry(each).label.toLowerCase()} is computed of this ladder: compute several at once to compare them.`],
  };
}

/**
 * A dendrogram of a labeling's groups (`uns.hierarchy`): the groups'
 * correlations as a heatmap, both axes in the tree's leaf order with the tree
 * drawn along each (the heatmap's own dendrograms, from the record's
 * linkage). The table is the leaves in order: each group, its cells as the
 * labeling holds them now, and the height at which it first joins another
 * branch.
 */
async function dendrogram(result, diagnostic, use) {
  const { method } = use;
  const [read, groups] = await Promise.all([
    use.element(roleOfStructure(diagnostic, method, 'uns.hierarchy')),
    use.input(inputOfKind(diagnostic, method, 'labeling')),
  ]);
  const record = revive(read.value);
  const names = read.labeling.categories.map(String);
  const count = names.length;
  const { left, right, height } = mergesOf(record.linkage, count);
  const leaves = Array.from(record.categories_idx_ordered, Number);
  // The height at which each group first joins a branch: the merge that holds it as a leaf.
  const joined = new Float64Array(count);
  for (let s = 0; s < count - 1; s++) {
    if (left[s] < count) joined[left[s]] = height[s];
    if (right[s] < count) joined[right[s]] = height[s];
  }
  // The heatmap's matrix in leaf order: its rows (`genes`, the x axis) and its columns (`groupNames`, the y axis).
  const drawn = leaves.map(group => names[group]);
  const values = new Float32Array(count * count);
  for (let x = 0; x < count; x++) for (let y = 0; y < count; y++) values[x * count + y] = record.correlation_matrix[leaves[x] * count + leaves[y]];
  // The tree by the leaves' places in the drawn matrix.
  const place = new Int32Array(count);
  leaves.forEach((group, at) => { place[group] = at; });
  const placed = nodes => Int32Array.from(nodes, node => (node < count ? place[node] : node));
  const root = dendrogramNodes(placed(left), placed(right), height, count);
  const order = Array.from({ length: count }, (_, at) => at);
  // Each group's cells as the field holds them now, by category name (a category renamed or gone since counts none).
  const counted = groups !== null && groups.gone !== true;
  const cells = new Float64Array(count);
  if (counted) {
    const slotByName = new Map(names.map((name, slot) => [name, slot]));
    const slotOfCode = groups.categories.map(name => slotByName.get(String(name)) ?? -1);
    for (const code of groups.codes) if (code >= 0 && code < slotOfCode.length && slotOfCode[code] >= 0) cells[slotOfCode[code]]++;
  }
  return {
    plot: {
      plotType: 'gene-heatmap',
      pageData: {
        matrix: { values, genes: drawn, groupNames: drawn, nRows: count, nCols: count, transform: 'none' },
        clustering: { rowDendrogram: root, rowOrder: order, colDendrogram: root, colOrder: order },
        valueLabel: 'correlation',
      },
      options: { colorscale: 'RdBu', reverseColorscale: true, rangeMode: 'fixed', zmin: -1, zmax: 1, showRowDendrogram: true, showColDendrogram: true },
      valueLabel: 'correlation',
    },
    table: {
      columns: ['rank', 'group', 'cells', 'joined_at'],
      rows: leaves.map((group, at) => [at + 1, names[group], counted ? cells[group] : null, joined[group]]),
    },
    picks: [],
    notes: groups?.gone === true
      ? [`The groups' field ${result.recipe.inputs.find(each => each.role === inputOfKind(diagnostic, method, 'labeling'))?.key ?? ''} is no longer in the dataset: their cells are not counted.`]
      : [],
  };
}

/** A share of a count, as a table holds it: null where the count it is of is 0. */
const shareOf = (part, whole) => (whole > 0 ? part / whole : null);

/**
 * Doublets by sample: the observed and simulated scores of one sample, the
 * sample chosen above it (the one with the most cells called first),
 * overlaid on log counts with its threshold drawn, as scanpy's
 * `pl.scrublet_score_distribution` draws a sample. The table is a row a
 * sample of the field as it reads now (each sample's own record by the key
 * the run wrote it under, `sampleKeysOf`): its cells, those scored, its
 * simulated doublets, its neighbors, its threshold, the cells called, and
 * Scrublet's rates (detected, the share of the simulated doublets above the
 * threshold, and their ratio). The notes name the samples left out and
 * those with no threshold.
 */
async function scoreDistribution(result, diagnostic, use) {
  const { method } = use;
  const [scoreRead, calledRead, recordRead, samples] = await Promise.all([
    use.element(roleOfStructure(diagnostic, method, 'obs.numbers')),
    use.element(roleOfStructure(diagnostic, method, 'obs.flags')),
    use.element(roleOfStructure(diagnostic, method, 'uns.record')),
    use.input(inputOfKind(diagnostic, method, 'labeling')),
  ]);
  const record = revive(recordRead.value);
  const scores = columnValues(scoreRead);
  const called = columnValues(calledRead);
  const batched = record.batches !== undefined;
  const notes = [];
  // Each row a sample: its name, its record, and which cells are its own (null: not known now).
  let rows;
  if (!batched) {
    rows = [{ name: EVERY_CELL, entry: record, of: () => true }];
  } else if (samples === null || samples?.gone === true) {
    notes.push(`The sample field ${String(record.batched_by)} is no longer in the dataset: each sample's cells are not counted.`);
    rows = Object.entries(record.batches).map(([name, entry]) => ({ name, entry, of: null }));
  } else {
    const keys = sampleKeysOf(samples.categories);
    rows = samples.categories.map((name, code) => ({ name: String(name), entry: record.batches[keys[code]] ?? null, of: cell => samples.codes[cell] === code }));
  }
  const counted = rows.map(row => {
    let cells = 0;
    let scored = 0;
    let calls = 0;
    if (row.of !== null) {
      for (let cell = 0; cell < scores.length; cell++) {
        if (!row.of(cell)) continue;
        cells++;
        if (Number.isFinite(scores[cell])) scored++;
        if (called[cell] === 1) calls++;
      }
    }
    const simulated = row.entry === null ? null : row.entry.doublet_scores_sim;
    const threshold = row.entry?.threshold ?? null;
    let above = 0;
    if (simulated !== null && threshold !== null) for (const value of simulated) if (value > threshold) above++;
    const detected = threshold === null ? null : shareOf(calls, scored);
    const detectable = threshold === null || simulated === null ? null : shareOf(above, simulated.length);
    return { ...row, cells: row.of === null ? null : cells, scored: row.of === null ? null : scored, calls: row.of === null || threshold === null ? null : calls, simulated, threshold, detected, detectable };
  }).filter(row => row.of === null || row.cells > 0);
  const leftOut = counted.filter(row => row.entry === null && row.cells > 0).map(row => row.name);
  const unthresholded = counted.filter(row => row.entry !== null && row.threshold === null).map(row => row.name);
  if (leftOut.length > 0) notes.push(`Left out, with too few cells or genes to score: ${leftOut.join(', ')}.`);
  if (unthresholded.length > 0) notes.push(`No threshold found, so no cell called: ${unthresholded.join(', ')}.`);
  const drawable = counted.filter(row => row.entry !== null);
  const byCalls = [...drawable].sort((a, b) => (b.calls ?? -1) - (a.calls ?? -1));
  const shown = drawable.find(row => row.name === use.choice.sample) ?? byCalls[0] ?? null;
  const label = keyOf(result, roleOfStructure(diagnostic, method, 'obs.numbers'));
  const own = shown === null || shown.of === null ? null : finiteOf(scores, shown.of);
  return {
    plot: {
      plotType: 'histogram',
      pageData: shown === null ? [] : [
        ...(own === null ? [] : [{ pageName: 'Observed', values: own, variableInfo: { name: label } }]),
        { pageName: 'Simulated doublets', values: Float64Array.from(shown.simulated), variableInfo: { name: label } },
      ],
      options: { nbins: HISTOGRAM_BINS, logY: true, barmode: 'overlay', referenceLines: shown?.threshold === null || shown === null ? [] : [{ x: shown.threshold, label: 'threshold' }] },
      valueLabel: label,
    },
    table: {
      columns: ['sample', 'cells', 'scored', 'simulated', 'neighbors', 'threshold', 'called', 'detected_rate', 'detectable_fraction', 'overall_rate'],
      rows: counted.map(row => [
        row.name, row.cells, row.scored, row.simulated?.length ?? null, row.entry?.parameters?.n_neighbors ?? null, row.threshold === null ? null : tableNumber(row.threshold),
        row.calls, row.detected, row.detectable, row.detected === null || row.detectable === null ? null : shareOf(row.detected, row.detectable),
      ]),
    },
    picks: drawable.length < 2 ? [] : [{
      key: 'sample', label: 'Sample',
      options: byCalls.map(row => ({ value: row.name, label: row.calls === null ? row.name : `${row.name} · ${formatCountOf(row.calls, 'cell')} called` })),
      value: shown.name,
    }],
    notes,
  };
}

/** The significance a neighbourhood is marked by where its recipe says none: Milo's spatial FDR of 0.1. */
const NEIGHBORHOODS_ALPHA = 0.1;

/**
 * Neighbourhoods tested across samples (condition enrichment): the log fold
 * change of each, those under the recipe's spatial FDR drawn apart from the
 * others (Milo's neighbourhoods by change and significance), from the
 * result's record. The table is every neighbourhood tested, by rising
 * spatial FDR: its place, its cells, its log fold change, its p and its
 * spatial FDR.
 */
async function neighborhoods(result, diagnostic, use) {
  const record = revive((await use.element(roleOfStructure(diagnostic, use.method, 'uns.record'))).value);
  const alpha = record.params?.alpha ?? NEIGHBORHOODS_ALPHA;
  const { logFC, PValue, SpatialFDR, size } = record;
  const tested = [];
  for (let h = 0; h < logFC.length; h++) if (Number.isFinite(logFC[h]) && Number.isFinite(PValue[h])) tested.push(h);
  const pageOf = (name, significant) => ({
    pageName: name, values: Float64Array.from(tested.filter(h => (SpatialFDR[h] < alpha) === significant), h => logFC[h]), variableInfo: { name: 'logFC' },
  });
  const pageData = [pageOf(`Spatial FDR under ${alpha}`, true), pageOf('Not significant', false)].filter(page => page.values.length > 0);
  const rows = [...tested].sort((a, b) => SpatialFDR[a] - SpatialFDR[b] || a - b)
    .map(h => [h + 1, Number(size[h]), tableNumber(logFC[h]), tableNumber(PValue[h]), tableNumber(SpatialFDR[h])]);
  const untested = logFC.length - tested.length;
  return {
    plot: { plotType: 'histogram', pageData, options: { nbins: HISTOGRAM_BINS, barmode: 'overlay', referenceLines: [{ x: 0, label: 'no change' }] }, valueLabel: 'logFC' },
    table: { columns: ['neighborhood', 'cells', 'logFC', 'p_value', 'spatial_fdr'], rows },
    picks: [],
    notes: untested > 0 ? [`${formatCountOf(untested, 'neighborhood')} held no cell of the samples tested and ${untested === 1 ? 'is' : 'are'} not drawn.`] : [],
  };
}

/**
 * The confidence of a reference mapping's labels, by label: a box of every
 * cell's confidence in each label it was given, the least confident label
 * first, the cells given none as `(no group)` (counted in the table, with
 * no box: they have no confidence).
 */
async function confidenceByLabel(result, diagnostic, use) {
  const { method } = use;
  const valuesRole = roleOfStructure(diagnostic, method, 'obs.numbers');
  const [confidenceRead, labelsRead] = await Promise.all([
    use.element(valuesRole),
    use.element(roleOfStructure(diagnostic, method, 'obs.labels')),
  ]);
  const groups = { ...groupsOfCodes(labelsRead.column), root: null };
  const grouped = valuesByGroup(columnValues(confidenceRead), groups.names.length, groups.slotOf);
  const quartiles = await quartilesByGroup(grouped, use.signal);
  const order = groupOrder(groups, grouped.cells, slot => quartiles[slot][1]);
  const key = keyOf(result, valuesRole);
  return {
    plot: {
      plotType: 'boxplot',
      pageData: order.filter(slot => grouped.values[slot].length > 0).map(slot => ({ pageName: groups.names[slot], values: grouped.values[slot], variableInfo: { name: key } })),
      options: { showPoints: 'none', emphasis: [] },
      valueLabel: key,
    },
    table: { columns: [...GROUPED_NUMBERS], rows: order.map(slot => groupedNumbersRow(groups, grouped, quartiles, slot)) },
    picks: [],
    notes: [],
  };
}

/** The label of each of `count` bins over `[low, high]`: its centre, else its place where two centres read alike. */
function binNames(low, high, count) {
  const width = (high - low) / count;
  const names = Array.from({ length: count }, (_, bin) => (low + (bin + 0.5) * width).toPrecision(4));
  return new Set(names).size === count ? names : names.map((_, bin) => String(bin + 1));
}

/**
 * Where a reference mapping's cells land on the reference's embedding: the
 * record's two density grids (`uns['ingest']['density']`) on its first two
 * axes, the cells mapped or the reference's (the pick), each bin as its
 * share of that side's cells, so the two read on one scale. The table is
 * every bin holding a cell of either side, both shares beside it.
 */
async function placementDensity(result, diagnostic, use) {
  const recordRead = await use.element(roleOfStructure(diagnostic, use.method, 'uns.record'));
  const { density } = revive(recordRead.value);
  const side = use.choice.side === 'reference' ? 'reference' : 'query';
  const picks = [{ key: 'side', label: 'Cells', options: [{ value: 'query', label: 'Mapped' }, { value: 'reference', label: 'Reference' }], value: side }];
  if (density === undefined || density.extent === null) {
    return { plot: { plotType: 'gene-heatmap', pageData: { matrix: null, emptyText: 'No cell has a place.' }, options: {}, valueLabel: 'share of cells' }, table: null, picks, notes: [] };
  }
  const [x0, x1, y0, y1] = density.extent;
  const size = Math.round(Math.sqrt(density.query.length));
  const xs = binNames(x0, x1, size);
  const ys = binNames(y0, y1, size);
  const totalOf = grid => grid.reduce((sum, count) => sum + count, 0);
  const totals = { query: totalOf(density.query), reference: totalOf(density.reference) };
  const shareOf = (which, bin) => (totals[which] > 0 ? density[which][bin] / totals[which] : 0);
  // The heatmap's matrix: its rows (`genes`, the x axis) the first axis's bins, its columns (`groupNames`) the second's.
  const values = new Float32Array(size * size);
  const rows = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const bin = y * size + x;
      values[x * size + y] = shareOf(side, bin);
      if (density.query[bin] + density.reference[bin] > 0) rows.push([xs[x], ys[y], shareOf('query', bin), shareOf('reference', bin)]);
    }
  }
  return {
    plot: {
      plotType: 'gene-heatmap',
      pageData: { matrix: { values, genes: xs, groupNames: ys, nRows: size, nCols: size, transform: 'none' }, valueLabel: 'share of cells' },
      options: { colorscale: 'Blues', reverseColorscale: true, rangeMode: 'auto' },
      valueLabel: 'share of cells',
    },
    table: { columns: ['axis_1', 'axis_2', 'mapped_share', 'reference_share'], rows },
    picks,
    notes: [],
  };
}

/**
 * Each diagnostic's builder by its id (a diagnostic a method declares that is
 * not here fails the drift test), with what one mark of its plot stands for
 * (`marks`, as a plot type says it, `analysis/plots/plot-picture.js`):
 * `'cells'` when the plot holds a value of each cell (a point a cell, a
 * histogram or a box of the cells' values) or a count of the cells in bins
 * of their values small enough to hold one cell (a bin of the cells' places,
 * whose edges are their extremes), `'groups'` when every mark is a summary
 * (a gene, a component, a group, an iteration, a neighbourhood). `rows:
 * 'cells'` where its table is a row a mark of such a plot (a bin of the
 * cells' places), not a summary of groups. The agents' data guard reads
 * both; the drift test holds `marks` to what the builder draws.
 */
export const DIAGNOSTIC_BUILDERS = Object.freeze({
  distributions: { draw: distributions, marks: 'cells' },
  'counts-genes': { draw: countsAgainstGenes, marks: 'cells' },
  'counts-genes-mt': { draw: countsAgainstGenes, marks: 'cells' },
  thresholds: { draw: thresholds, marks: 'cells' },
  dispersions: { draw: genePlot, marks: 'groups' },
  variances: { draw: genePlot, marks: 'groups' },
  residuals: { draw: genePlot, marks: 'groups' },
  deviance: { draw: genePlot, marks: 'groups' },
  variance: { draw: variance, marks: 'groups' },
  eigenvalues: { draw: eigenvalues, marks: 'groups' },
  'by-iteration': { draw: byIteration, marks: 'groups' },
  'by-group': { draw: byGroup, marks: 'cells' },
  connectivity: { draw: connectivity, marks: 'groups' },
  fates: { draw: fatesByGroup, marks: 'groups' },
  trends: { draw: trends, marks: 'groups' },
  ladder: { draw: ladder, marks: 'groups' },
  dendrogram: { draw: dendrogram, marks: 'groups' },
  'score-distribution': { draw: scoreDistribution, marks: 'cells' },
  neighborhoods: { draw: neighborhoods, marks: 'groups' },
  confidence: { draw: confidenceByLabel, marks: 'cells' },
  placement: { draw: placementDensity, marks: 'cells', rows: 'cells' },
});

function builderOf(diagnostic) {
  if (!Object.hasOwn(DIAGNOSTIC_BUILDERS, diagnostic.id)) throw new RangeError(`No builder draws the diagnostic '${diagnostic.id}'.`);
  return DIAGNOSTIC_BUILDERS[diagnostic.id];
}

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
  // A family written once a value of a list (a recipe's lineages) is declared by its role: each of its instances is read.
  const families = new Set(diagnostic.reads.elements.filter(role => method.outputs.some(output => output.role === role && output.each !== null && typeof output.each === 'object')));
  const written = families.size === 0 ? [] : outputsOf(method, result.recipe.params);
  const instancesOf = family => written.filter(output => output.family === family && output.role !== family).map(output => ({ role: output.role, value: String(output.value) }));
  const isDeclaredElement = declared([...diagnostic.reads.elements, ...(ranks === null ? [] : [ranks.flag, ...ranks.by])], 'element');
  const isElement = role => {
    if (written.some(output => output.role === role && families.has(output.family))) return;
    isDeclaredElement(role);
  };
  const isInput = declared(diagnostic.reads.inputs, 'input');
  const isSummary = declared(diagnostic.reads.summary, 'summary number');
  return {
    element: async role => { isElement(role); return read(role); },
    input: async role => { isInput(role); return readInput === undefined ? null : readInput(role); },
    geneNames: async role => { isElement(role); return geneNames === undefined ? null : geneNames(role); },
    summary: key => { isSummary(key); return result.summary?.[key]; },
    instances: family => {
      if (!families.has(family)) throw new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the instances of '${family}', which is no family over a list it declares.`);
      return instancesOf(family);
    },
    dependants: () => {
      if (!diagnostic.reads.dependants) throw new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the results computed from it, which it does not declare.`);
      return results.filter(other => other.recipe?.inputs?.some(input => input.from?.result === result.id));
    },
    siblings: () => {
      if (diagnostic.reads.siblings === null) throw new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the rungs of its ladder, which it does not declare.`);
      // The result itself is mounted where its details are drawn; one drawn from its record alone stands alone.
      const rungs = siblingsOf(results, result, diagnostic.reads.siblings);
      return rungs.some(rung => rung.id === result.id) ? rungs : [result];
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
  const { draw, marks } = builderOf(diagnostic);
  return { ...(await draw(result, diagnostic, declaredReads(result, diagnostic, reads))), marks };
}

/**
 * The name a result's diagnostic's files are written under (its PNG, SVG and
 * CSV, from its Computed details or an agent's export), without extension:
 * the result's name and the diagnostic's id, safe as a file name.
 * @param {string} result - The result's name (`results.js` `resultName`)
 * @param {string} id - The diagnostic's id
 */
export const diagnosticFileName = (result, id) => `${result.replace(/[^A-Za-z0-9._-]+/g, '_')}_${id}`;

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
