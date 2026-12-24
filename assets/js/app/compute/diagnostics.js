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
 *   with `colors`, what the view in focus colors the cells by;
 *   with `siblings`, the rungs of the ladder it stands in, its own summary's
 *   declared numbers of each: `computed-value.js` `siblingsOf`; with
 *   `grouping`, a categorical field of the page chosen above the plot, the
 *   cells' identity until another is; a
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
 *   selected on an analysis worker (`order-statistics.js`).
 * - **A choice above the preview** (the metric, the group) is page chrome:
 *   `picks` says what can be chosen and what is drawn; nothing is recorded.
 * - **An input changed since the run** is drawn as it reads now; a gone
 *   grouping draws every cell of the scope together, with a note. A field
 *   renamed since, or a category of it, is drawn by the names of now
 *   (`own-groups.js`); one whose cells changed groups, or under whose key
 *   another run put its clusters, is a gone one.
 *
 * @module app/compute/diagnostics
 */

import { getComputeManager } from '../analysis/operations/compute-manager.js';
import { toCSVCell } from '../analysis/operations/csv-export.js';
import { foldOfLog2 } from '../analysis/shared/number-utils.js';
import { OperationType } from '../analysis/operations/operations.js';
import { flavorRow } from '../../numerics/programs/hvg-flavors.js';
import { dendrogramNodes, mergesOf } from '../../numerics/hierarchy.js';
import { finiteOf, medianOf, quantilesOf } from './order-statistics.js';
import { fieldCategoryCss } from '../utils/category-state.js';
import { formatCount, formatCountOf, formatPValue, formatSignificant } from '../../utils/format-units.js';
import { EXPECTED_LEAST } from './kernels/facts/neighborhood-enrichment.js';
import { DIFFERS_UNDER } from './kernels/facts/edistance.js';
import { GENES_READ_PLACE } from '../../data/gene-read-plan.js';
import { siblingsOf } from './computed-value.js';
import { groupingInputOf, outputsOf } from './methods/define-method.js';
import { resultMethodOf } from './methods/index.js';
import { STRUCTURES } from './structures.js';
import { identityField } from '../utils/field-roles.js';
import { ContractError } from '../../utils/errors.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { THRESHOLD_ROLES } from './kernels/facts/qc-flags.js';
import { sampleKeysOf } from './kernels/facts/scrublet.js';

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
 *   at the result's cells: a labeling `{codes, categories}` (null: none read), with `ran`, what its categories were
 *   called at the run, where that is another; `{gone: true}` where nothing groups the cells so any more, with `changed`
 *   where the field is there and groups them otherwise; a result read `{[role]: values}`; a matrix `{gene(position)}`:
 *   that gene's values, or why the page has not all of them (`diagnostic-reads.js` `geneAtCells`); a graph
 *   `{joined()}`: the rows of the cells it joins, `{indptr, indices}`
 * @property {(role: string, names: string[]) => Promise<ReadonlyArray<string>>} [readNames] - What the categories a
 *   labeling the result read or wrote had at the run (`names`) are called now
 * @property {(role: string, names: string[]) => Promise<Array<{name: string, color: string}>>} [readKey] - The same
 *   names with the color the view draws each category in
 * @property {(role: string) => Promise<string[]>} [geneNames] - The names of the gene axis the element of `role` is on
 * @property {() => Array<{key: string, categoryCount: number|null}>} [groupings] - The categorical fields of the page a
 *   diagnostic can be drawn by (`reads.grouping`), as they are now
 * @property {(key: string) => Promise<{codes: ArrayLike<number>, categories: ReadonlyArray<unknown>}>} [readGrouping] - One of
 *   them at the result's cells
 * @property {ReadonlyArray<any>} [results] - The mounted results (another result read from this one: a neighbor
 *   graph of a PCA's components)
 * @property {() => Promise<ReturnType<typeof import('./diagnostic-reads.js').viewColorsAt>>} [colors] - What the view in focus
 *   colors the result's cells by
 * @property {boolean} [tableOnly] - Whether only the table is asked for: a builder whose table needs less than its plot
 *   answers no plot then
 * @property {Record<string, string>} [choice] - The picks above the preview (`picks`), by key
 * @property {AbortSignal|null} [signal] - Stops the reads and the selections of a draw no longer wanted
 */

/**
 * @typedef {Object} Diagnostic
 * @property {{plotType: string, pageData: Object[]|Object, options: Object, valueLabel?: string}|null} plot - `pageData`: its type's pages, or a heatmap's one page of its matrix;
 *   null where only the table was asked for (`tableOnly`)
 * @property {{columns: string[], rows: Array<Array<string|number|null>>, page?: {key: string, value: string, values: string[]}}|null} table -
 *   `page`: a table of several pages (one a lineage) says the pick that chooses its page (`key`), the page it is of
 *   and every page in order; drawn with another of them chosen, the table is that page's
 * @property {Array<{key: string, label: string, options: Array<{value: string, label: string}>, value: string, search?: boolean}>} picks -
 *   `search`: one of a long list, found by typing its name
 * @property {string[]} notes
 * @property {'cells'|'groups'} marks - What one mark of its plot stands for (`DIAGNOSTIC_BUILDERS`)
 * @property {string|null} by - The field of the page it is drawn by (`reads.grouping`): its numbers are of that field's
 *   groups too; null for one drawn from the result alone
 */

/**
 * @typedef {{id: string, title: string, plot: string, when: Function|null,
 *   reads: {summary: ReadonlyArray<string>, elements: ReadonlyArray<string>, inputs: ReadonlyArray<string>, ranked: boolean, dependants: boolean, colors: boolean,
 *   grouping: boolean, siblings: string|null}, says: ((rungs: Array<Record<string, number>>) => string|null)|null,
 *   axes: {x: string|null, y: string, color: string|null, log: ReadonlyArray<'x'|'y'>}|null}} DiagnosticEntry
 *   - One of a method's `diagnostics` (`define-method.js`)
 */

/**
 * What a builder reaches: each part only by what its diagnostic declares.
 *
 * @typedef {Object} DeclaredReads
 * @property {(role: string) => Promise<ElementRead|null>} element
 * @property {(role: string) => Promise<any>} input - null where the caller reads no inputs
 * @property {(role: string, names: string[]) => Promise<ReadonlyArray<string>>} names - What the categories an input, or an output, had at the run are called now
 * @property {(role: string, names: string[]) => Promise<Array<{name: string, color: string}>>} key - The same, with the color the view draws each in
 * @property {(role: string) => Promise<string[]|null>} geneNames - null where the caller names no genes
 * @property {(key: string) => unknown} summary
 * @property {(family: string) => Array<{role: string, value: string}>} instances - The instances the recipe writes of
 *   a family over a list the diagnostic declares (`each: {list}`: one a lineage), each with its role and its value
 * @property {() => ReadonlyArray<any>} dependants - The mounted results computed from this one
 * @property {() => Promise<ReturnType<typeof import('./diagnostic-reads.js').viewColorsAt>>} colors - null where the caller has no view
 * @property {boolean} tableOnly
 * @property {() => ReadonlyArray<any>} siblings - The rungs of the ladder this one stands in (it among them), by the
 *   value its method's sweep sets, ascending
 * @property {() => Promise<{key: string|null, groups: ReturnType<typeof groupsOfCodes>, picks: Diagnostic['picks']}>} grouping -
 *   The cells of each category of the field chosen above the plot, with the pick that chooses it; every cell together
 *   (key null, no pick) where the page has no categorical field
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
  if (column === undefined) throw new ContractError('diagnostic-column-missing', 'A diagnostic reads a column here, and the element is none.');
  const { values, mask } = column;
  if (mask === undefined && (values instanceof Float32Array || values instanceof Float64Array)) return values;
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = mask !== undefined && mask[i] === 1 ? NaN : Number(values[i]);
  return out;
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

/** The key a recipe wrote an output role under. */
const keyOf = (result, role) => String(result.recipe.keys[role] ?? role);

/** The structure of an output role a method declares: an output's, or a family's over a list (its instances' structure). */
const structureOfRole = (method, role) => (method.superset.find(output => output.role === role) ?? method.outputs.find(output => output.role === role))?.structure;

/** The elements a diagnostic reads whose structure is `structure`, in its declaration's order. */
const rolesOfStructure = (diagnostic, method, structure) => diagnostic.reads.elements.filter(role => structureOfRole(method, role) === structure);

/** The one element a diagnostic reads whose structure is `structure` (`structures.js`). */
function roleOfStructure(diagnostic, method, structure) {
  const roles = rolesOfStructure(diagnostic, method, structure);
  if (roles.length !== 1) throw new ContractError('diagnostic-one-element', `The diagnostic '${diagnostic.id}' of ${method.id} reads one element of structure '${structure}', not ${roles.length}.`);
  return roles[0];
}

/** The one input a diagnostic reads of kind `kind` (`define-method.js` `INPUT_KINDS`). */
function inputOfKind(diagnostic, method, kind) {
  const roles = diagnostic.reads.inputs.filter(role => method.inputs.find(input => input.role === role)?.kind === kind);
  if (roles.length !== 1) throw new ContractError('diagnostic-one-input', `The diagnostic '${diagnostic.id}' of ${method.id} reads one input of kind '${kind}', not ${roles.length}.`);
  return roles[0];
}

/** The kinds of input a by-group diagnostic takes its groups from: a labeling, or the field a root is a category of or categories were named of. */
const GROUPING_KINDS = Object.freeze(['labeling', 'cell', 'categories']);

/**
 * The groups a diagnostic draws by: the cells of each category of the
 * field it reads (its input of a kind in `GROUPING_KINDS`; of several the
 * recipe read a field of, one chosen above the plot, `picks`), as the dataset
 * holds that field now, with the root's category where the input is a root
 * (kind `cell`); one group of every cell where the recipe read no field (a
 * density over every cell) or the field is gone (said in `notes`).
 *
 * @returns {Promise<{names: string[], slotOf: (cell: number) => number, root: string|null, none: number|null, picks: Diagnostic['picks'], notes: string[]}>} -
 *   `slotOf`: a cell's group, its index in `names`; a cell in no category is in the last group, `(no group)`, whose
 *   index is `none` (null where every cell is drawn together)
 */
async function fieldGroups(result, diagnostic, use) {
  const roles = diagnostic.reads.inputs.filter(role => GROUPING_KINDS.includes(use.method.inputs.find(input => input.role === role)?.kind));
  if (roles.length === 0) throw new ContractError('diagnostic-no-grouping', `The diagnostic '${diagnostic.id}' of ${use.method.id} reads no input of kind ${GROUPING_KINDS.join(' or ')}: one says the groups it draws by.`);
  const fieldOf = role => result.recipe.inputs.find(each => each.role === role)?.key ?? null;
  const named = roles.filter(role => fieldOf(role) !== null);
  const role = named.find(each => each === use.choice.by) ?? named[0] ?? roles[0];
  const picks = named.length < 2 ? [] : [{ key: 'by', label: 'By', options: named.map(each => ({ value: each, label: String(fieldOf(each)) })), value: role }];
  const input = use.method.inputs.find(each => each.role === role);
  const root = input.kind === 'cell' ? result.recipe.params[input.option] ?? null : null;
  const groups = await use.input(role);
  if (groups === null || groups?.gone === true) {
    // Read where nothing groups the cells so any more (a caller that reads no inputs, and a recipe of no field, answer null).
    const notes = groups === null ? [] : [`The groups' field ${fieldOf(role)} ${goneWords(groups)}: every cell is drawn together.`];
    return { names: [EVERY_CELL], slotOf: () => 0, root: null, none: null, picks, notes };
  }
  return { ...groupsOfCodes(groups), root: root === null ? null : nameNow(groups, root.category), picks, notes: [] };
}

/** What a labeling that groups a result no more is, in words. */
const goneWords = ({ changed = false }) => (changed ? 'is no longer as it was when this was computed' : 'is no longer in the dataset');

/** What the category a labeling input called `name` at the run is called now (`DiagnosticReads.readInput`). */
function nameNow({ categories, ran = categories }, name) {
  const at = ran.findIndex(category => String(category) === String(name));
  return String(at < 0 ? name : categories[at]);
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
 * The order genes rank in: the selected ones (`marked`; none marked, those
 * with a number of the first statistic) by each statistic in turn, in its
 * direction, a gene with no statistic last, ties to the gene first in the
 * file. One order for a diagnostic's table and for `compute.result`'s genes.
 *
 * @param {ArrayLike<number>|null} marked - One a gene: 1 selected
 * @param {Array<ArrayLike<number>|null>} statistics - Each the method ranks by (`method.ranked`), null where not written
 * @param {ReadonlyArray<'ascending'|'descending'>} directions
 * @returns {number[]} The ranked genes' positions, first ranked first
 */
export function rankedGenes(marked, statistics, directions) {
  const order = [];
  const [first] = statistics;
  if (marked !== null) for (let gene = 0; gene < marked.length; gene++) if (marked[gene]) order.push(gene);
  if (marked === null && first !== null) for (let gene = 0; gene < first.length; gene++) if (Number.isFinite(first[gene])) order.push(gene);
  return order.sort((a, b) => {
    for (let at = 0; at < statistics.length; at++) {
      const values = statistics[at];
      // Two genes with no number are equal here (a consistent order, the same in every engine's sort).
      if (values === null || values[a] === values[b] || (Number.isNaN(values[a]) && Number.isNaN(values[b]))) continue;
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
  const names = groups === null || groups.gone === true ? record.groups.map(String) : record.groups.map(name => nameNow(groups, name));
  const groupName = slot => (slot < names.length ? names[slot] : names.length === 0 ? EVERY_CELL : NO_GROUP);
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
    notes.push(`The field of its groups ${goneWords(groups)}: every cell is drawn together.`);
  } else if (groups !== null) {
    const slotByName = new Map(names.map((name, slot) => [name, slot]));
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
  if (values === undefined) throw new ContractError('diagnostic-threshold-role', `The QC metrics result QC flags read holds no ${THRESHOLD_ROLES[metric]}, which the threshold of ${metric} is of.`);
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

/** The genes a ranking draws: as many names as its plot shows under each other. */
const GENES_FIRST = 20;

/**
 * A ranking of the genes (Moran's I): the first of them as bars under each
 * other, so an identifier as long as Ensembl's is read whole, the highest at
 * the top. The table is every gene that ranks, in that order, by each
 * number the diagnostic reads.
 */
async function geneRanking(result, diagnostic, use) {
  const { by: [score], order: directions } = use.method.ranked(result.recipe.params);
  const [names, columns] = await Promise.all([
    use.geneNames(score),
    Promise.all(diagnostic.reads.elements.map(async role => ({ role, key: keyOf(result, role), values: columnValues(await use.element(role)) }))),
  ]);
  const { key: label, values } = columns.find(column => column.role === score);
  const ranked = rankedGenes(null, [values], directions);
  const geneName = gene => names?.[gene] ?? String(gene);
  // Bars that lie stand from the foot up.
  const drawn = ranked.slice(0, GENES_FIRST).reverse();
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Genes', categories: drawn.map(geneName), heights: drawn.map(gene => values[gene]), heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false, orientation: 'horizontal' },
    },
    table: {
      columns: ['gene', ...columns.map(column => column.key), 'rank'],
      rows: ranked.map((gene, at) => [geneName(gene), ...columns.map(column => tableNumber(column.values[gene])), at + 1]),
    },
    picks: [],
    notes: ranked.length > drawn.length ? [`The first ${drawn.length} of ${formatCountOf(ranked.length, 'gene')}; the table holds every one.`] : [],
  };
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

/**
 * Whether every value is above 0 and the largest is more than a hundred times
 * the least: a list whose least bars a linear scale would not show. A log
 * scale of less than that has a label at every digit, which a small plot has
 * no room for.
 */
function spansDecades(values) {
  if (values.length === 0 || !values.every(value => value > 0)) return false;
  return Math.max(...values) > 100 * Math.min(...values);
}

/**
 * A number of a layout by iteration (its summary's list, `reads.summary`'s
 * first; its second, where declared, the iterations each was made at, else
 * one an iteration from the first): one bar an iteration, the question
 * being whether the last iterations still moved it. The bars are named by
 * the method's label of the list; the table is each iteration with it. A
 * list of positive numbers that spans more than two powers of ten (a layout's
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
      // Each box is named on its axis: a legend would say the groups again, and above many it takes the plot's room.
      options: { showPoints: 'none', emphasis, showLegend: false },
      valueLabel: drawn.key,
    },
    table: {
      columns: [...GROUPED_NUMBERS, ...columns.slice(1).map(column => `${column.key}_mean`)],
      rows,
    },
    picks: [...groups.picks, ...(columns.length === 1 ? [] : [{ key: 'values', label: 'Values', options: columns.map(column => ({ value: column.key, label: column.key })), value: drawn.key }])],
    notes: groups.notes,
  };
}

/**
 * Numbers of each cell before and after, by group: two boxes a group side
 * by side, of the group's cells in the first half of the numbers declared
 * (what the result measured) and in the second (the same measured before),
 * each beside the one of the same place; the groups in the order of their
 * median after. Of several, one is drawn, chosen above the plot; the table
 * gives both medians of every one, and the cells of each group.
 */
async function beforeAfter(result, diagnostic, use) {
  const roles = rolesOfStructure(diagnostic, use.method, 'obs.numbers');
  const pairs = roles.length / 2;
  if (pairs < 1 || !Number.isInteger(pairs)) {
    throw new ContractError('diagnostic-pairs', `The diagnostic '${diagnostic.id}' of ${use.method.id} reads each number twice, after and then before, not ${roles.length} numbers.`);
  }
  const [columns, groups] = await Promise.all([
    Promise.all(roles.map(async role => ({ key: keyOf(result, role), values: columnValues(await use.element(role)) }))),
    fieldGroups(result, diagnostic, use),
  ]);
  const measured = columns.slice(0, pairs);
  const at = Math.max(0, measured.findIndex(column => column.key === use.choice.values));
  const grouped = columns.map(column => valuesByGroup(column.values, groups.names.length, groups.slotOf));
  const medians = await Promise.all(grouped.map(async column => (await quartilesByGroup(column, use.signal)).map(([, median]) => tableNumber(median))));
  const order = groupOrder(groups, grouped[0].cells, slot => medians[at][slot] ?? NaN);
  const { key } = measured[at];
  return {
    plot: {
      plotType: 'boxplot',
      // The one before stands first, as the two are read; a group with no value in either draws no box there.
      pageData: order.flatMap(slot => [['Before', at + pairs], ['After', at]]
        .filter(([, column]) => grouped[column].values[slot].length > 0)
        .map(([series, column]) => ({ pageName: groups.names[slot], series, values: grouped[column].values[slot], variableInfo: { name: key } }))),
      options: { showPoints: 'none' },
      valueLabel: key,
    },
    table: {
      columns: ['group', 'cells', ...measured.flatMap((column, pair) => [`${columns[pair + pairs].key}_median`, `${column.key}_median`])],
      rows: order.map(slot => [groups.names[slot], grouped[0].cells[slot], ...measured.flatMap((column, pair) => [medians[pair + pairs][slot], medians[pair][slot]])]),
    },
    picks: [...groups.picks, ...(pairs === 1 ? [] : [{ key: 'values', label: 'Values', options: measured.map(column => ({ value: column.key, label: column.key })), value: key }])],
    notes: ['Left box before, right box after', ...groups.notes],
  };
}

/**
 * What a run found of each hashtag, from its record (`hashtags`, `singlets`,
 * `cutoff` and `background`, a value a hashtag): one bar a hashtag, its
 * singlets, in the panel's order; the table its cutoff and the background
 * the cutoff is of beside them.
 */
async function cellsByHashtag(result, diagnostic, use) {
  const { hashtags, singlets, cutoff, background } = revive((await use.element(roleOfStructure(diagnostic, use.method, 'uns.record'))).value);
  const names = Array.from(hashtags, String);
  const label = 'Singlets';
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Hashtags', categories: names, heights: Array.from(singlets, Number), heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false },
    },
    table: {
      columns: ['hashtag', 'singlets', 'cutoff', 'background_mean', 'background_cells'],
      rows: names.map((name, at) => [name, Number(singlets[at]), Number(cutoff[at]), tableNumber(Number(background.mean[at])), Number(background.cells[at])]),
    },
    picks: [],
    notes: ['A cell carries a hashtag where its count is above the cutoff'],
  };
}

/**
 * How far a correction moved each batch, from its record's `batches`
 * (`{name, cells, moved}`, a value a batch; `field` too where it corrected
 * for several fields, whose batches are then named under theirs): one bar a
 * batch, the one moved farthest first. `moved` is the mean distance the
 * batch's cells moved as a share of the spread of the space.
 */
async function movedByBatch(result, diagnostic, use) {
  const { batches } = revive((await use.element(roleOfStructure(diagnostic, use.method, 'uns.record'))).value);
  const several = new Set(batches.field ?? []).size > 1;
  const names = Array.from(batches.name, (name, at) => (several ? `${batches.field[at]}: ${name}` : String(name)));
  const moved = Array.from(batches.moved, Number);
  const order = names.map((_, at) => at).sort((a, b) => moved[b] - moved[a] || a - b);
  const label = 'Share of the spread';
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Batches', categories: order.map(at => names[at]), heights: order.map(at => moved[at]), heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false },
    },
    table: { columns: ['batch', 'cells', 'moved'], rows: order.map(at => [names[at], Number(batches.cells[at]), tableNumber(moved[at])]) },
    picks: [],
    notes: [],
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
  const names = await use.names(groupingInputOf(method).role, recordRead.labeling.categories.map(String));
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
      options: { colorscale: 'Blues', reverseColorscale: false, rangeMode: 'fixed', zmin: 0, zmax: 1, marks },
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
 * Fates by group: for each category of the field a root or the terminal
 * states are of, the mean probability of each fate over its cells, the
 * groups by their mean pseudotime where the result has one, else in the
 * field's order. Drawn as given, every probability on one scale.
 */
async function fatesByGroup(result, diagnostic, use) {
  const { method } = use;
  const timed = diagnostic.reads.elements.length > 1;
  const [fatesRead, pseudotimeRead, groups] = await Promise.all([
    use.element(roleOfStructure(diagnostic, method, 'obsm.table')),
    timed ? use.element(roleOfStructure(diagnostic, method, 'obs.numbers')) : null,
    fieldGroups(result, diagnostic, use),
  ]);
  const { values: probabilities, shape: [cells, fates], columns: states } = fatesRead.frame;
  const pseudotime = timed ? columnValues(pseudotimeRead) : null;
  const groupCount = groups.names.length;
  const counted = new Float64Array(groupCount);
  const sums = new Float64Array(groupCount * fates);
  const reached = new Float64Array(groupCount);
  const timeSums = new Float64Array(groupCount);
  for (let cell = 0; cell < cells; cell++) {
    const slot = groups.slotOf(cell);
    counted[slot] += 1;
    if (pseudotime !== null && Number.isFinite(pseudotime[cell])) {
      reached[slot] += 1;
      timeSums[slot] += pseudotime[cell];
    }
    for (let fate = 0; fate < fates; fate++) {
      const value = probabilities[cell * fates + fate];
      if (Number.isFinite(value)) sums[slot * fates + fate] += value;
    }
  }
  // By mean pseudotime: the root's group, which starts it, first by the same rule as the pseudotime's boxes.
  const order = groupOrder(groups, counted, slot => (!timed ? slot : reached[slot] === 0 ? NaN : timeSums[slot] / reached[slot]));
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
      options: { colorscale: 'Blues', reverseColorscale: false, rangeMode: 'fixed', zmin: 0, zmax: 1 },
      valueLabel: 'fate probability',
    },
    table: {
      columns: ['group', 'cells', ...states.map(state => `fate_${state}`)],
      rows: order.map(slot => [groups.names[slot], counted[slot], ...states.map((_, fate) => tableNumber(meanAt(slot, fate)))]),
    },
    picks: groups.picks,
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
  if (geneFamilies.length !== 2) throw new ContractError('diagnostic-two-families', `The diagnostic '${diagnostic.id}' of ${method.id} reads two families of structure 'var.numbers' (each gene's strength, then its peak), not ${geneFamilies.length}.`);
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
  const ranked = rankedGenes(null, [strength], ['descending']);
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
  const said = diagnostic.says?.(rungs.map(rung => ({ [each]: rung.recipe.params[each], ...Object.fromEntries(keys.map(key => [key, Number(rung.summary?.[key] ?? NaN)])) }))) ?? null;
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
    notes: rungs.length > 1 ? (said === null ? [] : [said]) : [`Only this ${use.method.options.entry(each).label.toLowerCase()} is computed of this ladder: compute several at once to compare them.`],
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
  const names = read.labeling.categories.map(name => (groups === null || groups.gone === true ? String(name) : nameNow(groups, name)));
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
      options: { colorscale: 'RdBu', reverseColorscale: false, rangeMode: 'fixed', zmin: -1, zmax: 1, showRowDendrogram: true, showColDendrogram: true },
      valueLabel: 'correlation',
    },
    table: {
      columns: ['rank', 'group', 'cells', 'joined_at'],
      rows: leaves.map((group, at) => [at + 1, names[group], counted ? cells[group] : null, joined[group]]),
    },
    picks: [],
    notes: groups?.gone === true
      ? [`The groups' field ${result.recipe.inputs.find(each => each.role === inputOfKind(diagnostic, method, 'labeling'))?.key ?? ''} ${goneWords(groups)}: their cells are not counted.`]
      : [],
  };
}

/** The ratios a scale of colors spans, in log2. */
const RATIO_SCALE = Object.freeze({ least: 1, most: 6 });

/**
 * A log2 ratio of every two of the types drawn as a heatmap, a row a type
 * and a column the type of its neighbors, a dot on the pairs marked. The
 * scale is `most` wide on both sides; a ratio of none seen is at its low end
 * and one that is not known is blank.
 *
 * @param {string[]} names - Of every type
 * @param {number[]} drawn - The types drawn, in order
 * @param {{ratio: ArrayLike<number>, marked: (at: number) => boolean, most: number, label: string}} of - `ratio`: of type
 *   `a` and neighbor `b` at `a × types + b`
 */
function typesHeatmap(names, drawn, { ratio, marked, most, label }) {
  const n = drawn.length;
  // The heatmap's matrix: its rows (`genes`, the x axis) the neighbors, its columns (`groupNames`, the y axis) the types.
  const values = new Float32Array(n * n);
  const marks = [];
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      const at = drawn[y] * names.length + drawn[x];
      values[x * n + y] = ratio[at] === -Infinity ? -most : ratio[at];
      if (marked(at)) marks.push({ row: y, column: x });
    }
  }
  const of = drawn.map(type => names[type]);
  return {
    plotType: 'gene-heatmap',
    pageData: { matrix: { values, genes: of, groupNames: of, nRows: n, nCols: n, transform: 'none' }, valueLabel: label },
    options: { colorscale: 'RdBu', reverseColorscale: false, rangeMode: 'fixed', zmin: -most, zmax: most, marks },
    valueLabel: label,
  };
}

/** Two types said together: "T cell with B cell". */
const pairWords = (names, { a, b }) => `${names[a]} with ${names[b]}`;

/** The note of the types a heatmap leaves out, with no cell of theirs; none where it draws every one. */
const typesLeftOut = without => (without > 0 ? [`${formatCountOf(without, 'type')} with no cell ${without === 1 ? 'is' : 'are'} not drawn.`] : []);

/**
 * Which cell types lie beside which in a tissue (`uns.pairs` of an
 * enrichment): the log2 ratio of the edges seen to those chance gives
 * (`typesHeatmap`), in the order of the field's categories; a type of no
 * cell is not drawn. The scale is as wide on both sides as the strongest
 * pair of two types, so a type gathered with itself does not wash out the
 * others. A dot marks a pair chance gives fewer than five edges. The table
 * is every pair, the strongest first. Of several sections, a pair said has
 * in how many of those that can tell it the same holds, and the table in how
 * many of them it lies together more than chance.
 */
async function typePairs(result, diagnostic, use) {
  const read = await use.element(roleOfStructure(diagnostic, use.method, 'uns.pairs'));
  const { log2, zscore, count, mean, cells, sections, sections_above: above } = revive(read.value);
  const names = await use.names(groupingInputOf(use.method).role, read.labeling.categories.map(String));
  const types = names.length;
  const several = Number(use.summary('sections')) > 1;
  const drawn = Array.from({ length: types }, (_, type) => type).filter(type => cells[type] > 0);
  /** @type {number} */
  let most = RATIO_SCALE.least;
  for (const a of drawn) {
    for (const b of drawn) {
      const at = a * types + b;
      if (a !== b && mean[at] >= EXPECTED_LEAST && count[at] > 0) most = Math.max(most, Math.abs(log2[at]));
    }
  }
  most = Math.min(most, RATIO_SCALE.most);
  const plot = typesHeatmap(names, drawn, { ratio: log2, marked: at => mean[at] < EXPECTED_LEAST, most, label: 'log2 of seen over chance' });
  // Two types are said together, whichever of them the edges start from.
  const said = [];
  for (const a of drawn) {
    for (const b of drawn) {
      if (b < a) continue;
      const [one, other] = [a * types + b, b * types + a];
      const expected = a === b ? mean[one] : mean[one] + mean[other];
      if (expected >= EXPECTED_LEAST) said.push({ a, b, ratio: (a === b ? count[one] : count[one] + count[other]) / expected });
    }
  }
  // The sections are counted from the first type's edges, as the table's row of the two says them.
  const words = ({ a, b, ratio }) => {
    const of = several ? sections[a * types + b] : 0;
    if (of === 0) return pairWords(names, { a, b });
    const holds = ratio > 1 ? above[a * types + b] : of - above[a * types + b];
    return `${pairWords(names, { a, b })} (in ${holds} of ${formatCountOf(of, 'section')})`;
  };
  const ranked = said.sort((p, q) => q.ratio - p.ratio);
  const [gathered, joined] = [ranked.find(({ a, b }) => a === b), ranked.find(({ a, b }) => a !== b)];
  const apart = ranked.findLast(({ a, b }) => a !== b);
  const strongest = [gathered, joined].filter(pair => pair !== undefined && pair.ratio > 1).map(words);
  return {
    plot,
    table: {
      columns: ['cell_type', 'neighbor_type', 'log2', 'z', 'edges', 'edges_by_chance', 'cells', ...(several ? ['sections', 'sections_above'] : [])],
      rows: drawn.flatMap(a => drawn.map(b => [a, b, a * types + b])).sort((p, q) => sortable(log2[q[2]]) - sortable(log2[p[2]]) || p[2] - q[2])
        .map(([a, b, at]) => [names[a], names[b], tableNumber(log2[at]), tableNumber(zscore[at]), count[at], mean[at], cells[a], ...(several ? [sections[at], above[at]] : [])]),
    },
    picks: [],
    notes: [
      ...(strongest.length > 0 ? [`Strongest: ${strongest.join('; ')}.`] : []),
      ...(apart !== undefined && apart !== joined && apart.ratio < 1 ? [`Least: ${words(apart)}.`] : []),
      ...(plot.options.marks.length > 0 ? [`A dot marks a pair chance gives fewer than ${EXPECTED_LEAST} edges: its color says little.`] : []),
      ...typesLeftOut(types - drawn.length),
    ],
  };
}

/** The pick of every type at once, in a list that otherwise names one. */
const ALL_TYPES = '(all types)';

/** Below this an adjusted p-value is called significant: a dot, and a pair the notes name. */
const SIGNIFICANT = 0.05;

/** How many pairs a note names, the smallest p-values first. */
const PAIRS_NAMED = 3;

/**
 * Which cell types lie together more in one condition than in another
 * (`uns.pairs` of a test between conditions). Of all types: the difference
 * of the two conditions' mean log2 ratios (`typesHeatmap`), a dot on a
 * significant pair, a pair not tested blank; the table every pair once, the
 * smallest p-value first. Of one type, chosen above the plot: a box of each
 * condition for each type of its neighbors, each point a sample, so what a
 * difference rests on is seen; the table a row a sample and neighbor. A type
 * of no cell is not drawn.
 */
async function typeChanges(result, diagnostic, use) {
  const read = await use.element(roleOfStructure(diagnostic, use.method, 'uns.pairs'));
  const record = revive(read.value);
  const { log2, count, mean, cells, difference, pvalue, pvalue_adj: adjusted, reference_samples: referenceSamples, test_samples: testSamples } = record;
  const [reference, test] = [String(record.params.reference), String(record.params.test)];
  const [names, conditions, samples] = await Promise.all([
    use.names(groupingInputOf(use.method).role, read.labeling.categories.map(String)),
    use.names('condition', [reference, test]),
    use.names('samples', record.samples.map(String)),
  ]);
  const types = names.length;
  const drawn = Array.from({ length: types }, (_, type) => type).filter(type => samples.some((_, sample) => cells[sample * types + type] > 0));
  // A pair stands in both its places of the record, with one test.
  const every = drawn.flatMap((a, place) => drawn.slice(place).map(b => ({ a, b, at: a * types + b })));
  const tested = every.filter(({ at }) => Number.isFinite(pvalue[at])).sort((p, q) => pvalue[p.at] - pvalue[q.at] || p.at - q.at);
  const significant = tested.filter(({ at }) => adjusted[at] < SIGNIFICANT);
  const chosen = drawn.find(type => names[type] === use.choice.type) ?? null;
  const picks = [{ key: 'type', label: 'Cell type', options: [{ value: ALL_TYPES, label: 'All types' }, ...drawn.map(type => ({ value: names[type], label: names[type] }))], value: chosen === null ? ALL_TYPES : names[chosen] }];
  const more = conditions[1];
  if (chosen !== null) {
    const pairAt = b => chosen * types + b;
    const valueOf = (sample, b) => log2[sample * types * types + pairAt(b)];
    const sampled = drawn.filter(b => samples.some((_, sample) => Number.isFinite(valueOf(sample, b))));
    const named = side => significant.filter(({ a, b, at }) => (a === chosen || b === chosen) && Math.sign(difference[at]) === side).map(({ a, b, at }) => `${names[a === chosen ? b : a]} (adjusted p ${formatPValue(adjusted[at])})`);
    const [together, apart] = [named(1), named(-1)];
    const pageData = sampled.flatMap(b => [reference, test].map((condition, side) => ({
      pageName: names[b], series: conditions[side], variableInfo: { name: 'log2 of seen over chance' },
      values: Float64Array.from(samples.keys()).map(sample => (record.sample_condition[sample] === condition ? valueOf(sample, b) : NaN)).filter(Number.isFinite),
    })).filter(({ values }) => values.length > 0));
    // The boxes of a neighbor stand in the order their series first come; the preview has no legend to say which is which.
    const [left, right = null] = [...new Set(pageData.map(({ series }) => series))];
    return {
      plot: {
        plotType: 'boxplot',
        pageData,
        options: { showPoints: 'all' },
        valueLabel: 'log2 of seen over chance',
      },
      table: {
        columns: ['cell_type', 'neighbor_type', 'sample', 'condition', 'log2', 'edges', 'edges_by_chance', 'cells'],
        rows: sampled.flatMap(b => samples.map((name, sample) => {
          const at = sample * types * types + pairAt(b);
          const back = sample * types * types + b * types + chosen;
          return [names[chosen], names[b], name, conditions[record.sample_condition[sample] === test ? 1 : 0], tableNumber(log2[at]), (count[at] + count[back]) / 2, mean[at], cells[sample * types + chosen]];
        })),
      },
      picks,
      notes: [
        ...(right === null ? [] : [`Of two boxes the left is ${left}, the right ${right}.`]),
        'A point is a sample.',
        ...(together.length > 0 ? [`More together in ${more}: ${together.join('; ')}.`] : []),
        ...(apart.length > 0 ? [`Less together in ${more}: ${apart.join('; ')}.`] : []),
        ...(together.length + apart.length === 0 ? [`No neighbor's difference is significant (adjusted p under ${SIGNIFICANT}).`] : []),
      ],
    };
  }
  const said = side => significant.filter(({ at }) => Math.sign(difference[at]) === side);
  const listed = pairs => `${pairs.slice(0, PAIRS_NAMED).map(pair => pairWords(names, pair)).join('; ')}${pairs.length > PAIRS_NAMED ? ` and ${pairs.length - PAIRS_NAMED} more` : ''}`;
  const [together, apart] = [said(1), said(-1)];
  const largest = tested.reduce((most, { at }) => Math.max(most, Math.abs(difference[at])), RATIO_SCALE.least);
  const order = new Map(tested.map(({ at }, place) => [at, place]));
  const placeOf = at => order.get(at) ?? tested.length + at;
  return {
    plot: typesHeatmap(names, drawn, { ratio: difference, marked: at => adjusted[at] < SIGNIFICANT, most: Math.min(RATIO_SCALE.most, largest), label: `log2 change, ${more}` }),
    table: {
      columns: ['cell_type', 'neighbor_type', 'log2_change', 'log2_reference', 'log2_test', 'p_value', 'p_adjusted', 'reference_samples', 'test_samples'],
      rows: every.sort((p, q) => placeOf(p.at) - placeOf(q.at)).map(({ a, b, at }) => [
        names[a], names[b], tableNumber(difference[at]), tableNumber(record.reference[at]), tableNumber(record.test[at]), tableNumber(pvalue[at]), tableNumber(adjusted[at]), referenceSamples[at], testSamples[at],
      ]),
    },
    picks,
    notes: [
      ...(together.length > 0 ? [`More together in ${more}: ${listed(together)}.`] : []),
      ...(apart.length > 0 ? [`Less together in ${more}: ${listed(apart)}.`] : []),
      significant.length > 0 ? `A dot marks a significant pair (adjusted p under ${SIGNIFICANT}).` : `No pair is significant (adjusted p under ${SIGNIFICANT}).`,
      ...(tested.length < every.length ? ['Blank: chance gives too few edges in too few samples to test.'] : []),
      ...typesLeftOut(types - drawn.length),
    ],
  };
}

/** The pick of each type against itself, in a list that otherwise names one type. */
const EACH_WITH_ITSELF = '(each with itself)';

/** How many curves a note names. */
const CURVES_NAMED = 2;

/**
 * How near each other cells of two types lie (`uns.pairs` of a
 * co-occurrence), a curve of the pairs seen over those chance gives against
 * the distance they lie within: of each type with itself, or (Cell type) of
 * one type with every type, each in the color the view draws its cells in.
 * The axis is logarithmic, so twice and half lie as far from 1, which is
 * chance; none seen is drawn at the ratio a heatmap's scale ends at. A curve
 * breaks where chance gives fewer than five pairs; a type with no place left
 * has none. The table is every curve's values, in the order of the field's
 * categories.
 */
async function typeCurves(result, diagnostic, use) {
  const read = await use.element(roleOfStructure(diagnostic, use.method, 'uns.pairs'));
  const { occ, count, mean, interval, cells, params: { micrometers } } = revive(read.value);
  const types = await use.key(groupingInputOf(use.method).role, read.labeling.categories.map(String));
  const steps = interval.length - 1;
  const known = typeof micrometers === 'number';
  const x = Float64Array.from({ length: steps }, (_, step) => interval[step + 1] * (known ? micrometers : 1));
  const drawn = types.map((_, type) => type).filter(type => cells[type] > 0);
  const chosen = drawn.find(type => types[type].name === use.choice.type) ?? null;
  const unit = known ? 'µm' : 'units';
  const said = distance => `${formatSignificant(distance)} ${unit}`;
  const curves = drawn.map(type => {
    const of = ((chosen ?? type) * types.length + type) * steps;
    // The place the curve lies farthest from chance.
    let [far, at] = [-1, -1];
    const y = Float64Array.from(x, (_, step) => {
      if (!(mean[of + step] >= EXPECTED_LEAST)) return NaN;
      const ratio = Math.max(occ[of + step], 2 ** -RATIO_SCALE.most);
      if (Math.abs(Math.log2(ratio)) > far) [far, at] = [Math.abs(Math.log2(ratio)), step];
      return ratio;
    });
    return { ...types[type], type, of, y, far, at };
  });
  const told = curves.filter(({ at }) => at >= 0).sort((p, q) => q.far - p.far || p.type - q.type);
  const [most, least] = [1, -1].map(side => told.filter(({ type, y, at }) => type !== chosen && Math.sign(Math.log2(y[at])) === side).slice(0, CURVES_NAMED)
    .map(({ name, of, at }) => `${name}, ${formatSignificant(occ[of + at])} times chance within ${said(x[at])}`));
  const near = chosen === null ? 'their own' : types[chosen].name;
  return {
    plot: {
      plotType: 'lineplot',
      pageData: {
        x,
        curves: told.map(({ name, color, y, of }) => ({
          name, color, y,
          said: Array.from(x, (distance, step) => `${formatSignificant(occ[of + step])} times chance within ${said(distance)}: ${formatCount(count[of + step])} of ${formatSignificant(mean[of + step])} pairs`),
        })),
        xLabel: `within this distance (${unit})`, yLabel: 'pairs seen over chance', emptyText: `Chance gives fewer than ${EXPECTED_LEAST} pairs at every distance.`,
      },
      options: { log: true, referenceLines: [{ axis: 'y', value: 1, label: 'chance' }] },
      valueLabel: 'pairs seen over chance',
    },
    table: {
      columns: ['cell_type', 'near_type', 'distance', 'ratio', 'pairs', 'pairs_by_chance'],
      rows: curves.flatMap(({ name, type, of }) => Array.from(x, (distance, step) => [
        types[chosen ?? type].name, name, distance, tableNumber(occ[of + step]), count[of + step], mean[of + step],
      ])),
    },
    picks: [{
      key: 'type', label: 'Cell type', value: chosen === null ? EACH_WITH_ITSELF : types[chosen].name,
      options: [{ value: EACH_WITH_ITSELF, label: 'Each with itself' }, ...drawn.map(type => ({ value: types[type].name, label: types[type].name }))],
    }],
    notes: [
      ...(most.length > 0 ? [`Most near ${near}: ${most.join('; ')}.`] : []),
      ...(least.length > 0 ? [`Least near ${near}: ${least.join('; ')}.`] : []),
      'The dashed line at 1 is chance.',
      ...(curves.some(({ y }) => y.some(Number.isNaN)) ? [`No curve where chance gives fewer than ${EXPECTED_LEAST} pairs.`] : []),
      ...typesLeftOut(types.length - drawn.length),
    ],
  };
}

/** What the colors of a niche's types say: each type's share of the surroundings, or that share against the type's share of all the cells. */
const NICHE_VALUES = Object.freeze([
  { value: 'share', label: 'Share of the niche', axis: 'share of the cells around' },
  { value: 'fold', label: 'Against all cells', axis: 'log2 of share over all cells' },
]);

/**
 * What each niche is made of (the `uns.record` of `niches`): the mean share
 * of each type among the cells around its cells, a row a niche and a column
 * a type, in the order of the field's categories; or (Colors) the log2 of
 * that share over the type's share of all the cells, which shows a rare
 * type gathered. A type of no cell is not drawn. The table is every type of
 * every niche, the largest share first, with both.
 */
async function nicheComposition(result, diagnostic, use) {
  const { method } = use;
  const read = await use.element(roleOfStructure(diagnostic, method, 'uns.record'));
  const { types, composition, cells, type_cells: typeCells } = revive(read.value);
  const [names, niches] = await Promise.all([
    use.names(groupingInputOf(method).role, types.map(String)),
    use.names(roleOfStructure(diagnostic, method, 'obs.labels'), Array.from(cells, (_, niche) => String(niche))),
  ]);
  const count = names.length;
  const drawn = Array.from({ length: count }, (_, type) => type).filter(type => typeCells[type] > 0);
  const total = typeCells.reduce((sum, of) => sum + of, 0);
  const shareAt = (niche, type) => composition[niche * count + type];
  const foldAt = (niche, type) => Math.log2(shareAt(niche, type) / (typeCells[type] / total));
  const chosen = NICHE_VALUES.find(each => each.value === use.choice.colors) ?? NICHE_VALUES[0];
  const fold = chosen.value === 'fold';
  const folds = niches.flatMap((_, niche) => drawn.map(type => Math.abs(foldAt(niche, type)))).filter(Number.isFinite);
  const most = Math.min(RATIO_SCALE.most, Math.max(RATIO_SCALE.least, ...folds));
  const largest = niches.reduce((top, _, niche) => drawn.reduce((least, type) => Math.max(least, shareAt(niche, type)), top), 0);
  // The heatmap's matrix: its rows (`genes`, the x axis) the types, its columns (`groupNames`, the y axis) the niches.
  const values = new Float32Array(drawn.length * niches.length);
  drawn.forEach((type, x) => niches.forEach((_, niche) => {
    values[x * niches.length + niche] = fold ? Math.max(-most, foldAt(niche, type)) : shareAt(niche, type);
  }));
  return {
    plot: {
      plotType: 'gene-heatmap',
      pageData: {
        matrix: { values, genes: drawn.map(type => names[type]), groupNames: niches, nRows: drawn.length, nCols: niches.length, transform: 'none' },
        valueLabel: chosen.axis,
      },
      options: fold
        ? { colorscale: 'RdBu', reverseColorscale: false, rangeMode: 'fixed', zmin: -most, zmax: most }
        : { colorscale: 'Blues', reverseColorscale: false, rangeMode: 'fixed', zmin: 0, zmax: largest },
      valueLabel: chosen.axis,
    },
    table: {
      columns: ['niche', 'cells', 'cell_type', 'share', 'share_of_all', 'log2'],
      rows: niches.flatMap((name, niche) => [...drawn].sort((a, b) => shareAt(niche, b) - shareAt(niche, a) || a - b)
        .map(type => [name, cells[niche], names[type], shareAt(niche, type), typeCells[type] / total, tableNumber(foldAt(niche, type))])),
    },
    picks: [{ key: 'colors', label: 'Colors', options: NICHE_VALUES.map(({ value, label }) => ({ value, label })), value: chosen.value }],
    notes: typesLeftOut(count - drawn.length),
  };
}

/** A ratio to sort by: one that is not known goes last, below a pair never seen. */
const sortable = ratio => (Number.isNaN(ratio) ? -Number.MAX_VALUE : Math.max(ratio, -Number.MAX_VALUE / 2));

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
    notes.push(`The sample field ${String(record.batched_by)} ${goneWords(samples ?? {})}: each sample's cells are not counted.`);
    rows = Object.entries(record.batches).map(([name, entry]) => ({ name, entry, of: null }));
  } else {
    const keys = sampleKeysOf(samples.ran ?? samples.categories);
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
 * spatial FDR: its place, its cells, its log fold change and the fold
 * itself, its p and its spatial FDR.
 */
async function neighborhoods(result, diagnostic, use) {
  const record = revive((await use.element(roleOfStructure(diagnostic, use.method, 'uns.record'))).value);
  const alpha = record.params?.alpha ?? NEIGHBORHOODS_ALPHA;
  const { logFC, PValue, SpatialFDR, size } = record;
  const change = `log₂ fold change of ${record.params.test} over ${record.params.reference}`;
  const tested = [];
  for (let h = 0; h < logFC.length; h++) if (Number.isFinite(logFC[h]) && Number.isFinite(PValue[h])) tested.push(h);
  const pageOf = (name, significant) => ({
    pageName: name, values: Float64Array.from(tested.filter(h => (SpatialFDR[h] < alpha) === significant), h => logFC[h]), variableInfo: { name: change },
  });
  const pageData = [pageOf(`Spatial FDR under ${alpha}`, true), pageOf('Not significant', false)].filter(page => page.values.length > 0);
  const rows = [...tested].sort((a, b) => SpatialFDR[a] - SpatialFDR[b] || a - b)
    .map(h => [h + 1, Number(size[h]), tableNumber(logFC[h]), foldOfLog2(logFC[h]), tableNumber(PValue[h]), tableNumber(SpatialFDR[h])]);
  const untested = logFC.length - tested.length;
  return {
    plot: { plotType: 'histogram', pageData, options: { nbins: HISTOGRAM_BINS, barmode: 'overlay', referenceLines: [{ x: 0, label: 'no change' }] }, valueLabel: change },
    table: { columns: ['neighborhood', 'cells', 'logFC', 'fold_change', 'p_value', 'spatial_fdr'], rows },
    picks: [],
    notes: untested > 0 ? [`${formatCountOf(untested, 'neighborhood')} held no cell of the samples tested and ${untested === 1 ? 'is' : 'are'} not drawn.`] : [],
  };
}

/**
 * The confidence of the labels a method gave the cells, by label, for the
 * labeling chosen above the plot: one a labeling a reference mapping
 * carried, each with its own confidence (instances of the two families the
 * diagnostic reads), or one a labeling the diagnostic reads, of the one
 * confidence (a prediction's voted labels and the cells' own). A box of
 * every cell's confidence in each label it was given, the least confident
 * label first, the cells given none as `(no group)` (counted in the table,
 * with no box where they have no confidence).
 */
async function confidenceByLabel(result, diagnostic, use) {
  const { method } = use;
  const roles = rolesOfStructure(diagnostic, method, 'obs.labels');
  const values = roleOfStructure(diagnostic, method, 'obs.numbers');
  const each = method.outputs.find(output => output.role === values).each !== null;
  const labelings = each ? use.instances(roles[0]) : roles.map(role => ({ role, value: keyOf(result, role) }));
  const labeling = labelings.find(({ value }) => value === use.choice.labeling) ?? labelings[0];
  const valuesRole = each ? use.instances(values).find(({ value }) => value === labeling.value).role : values;
  const [confidenceRead, labelsRead] = await Promise.all([
    use.element(valuesRole),
    use.element(labeling.role),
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
    table: {
      columns: [...GROUPED_NUMBERS], rows: order.map(slot => groupedNumbersRow(groups, grouped, quartiles, slot)),
      page: { key: 'labeling', value: labeling.value, values: labelings.map(each => each.value) },
    },
    picks: labelings.length === 1 ? [] : [{ key: 'labeling', label: 'Labels', options: labelings.map(({ value }) => ({ value, label: value })), value: labeling.value }],
    notes: [],
  };
}

/**
 * A table of a result (`uns.table`) as rows, each an object by its columns'
 * names: a number, a text, or the name now of the category a row is by.
 *
 * @param {ElementRead} read
 * @param {string[]} categories - What the categories the table is by are called now
 * @returns {Array<Record<string, any>>}
 */
function rowsOfTable({ table }, categories) {
  const columns = /** @type {any[]} */ (table.columns);
  const cellOf = {
    numbers: ({ values }, row) => tableNumber(values[row]),
    text: ({ codes, texts }, row) => texts[codes[row]],
    labels: ({ codes }, row) => categories[codes[row]],
  };
  const count = (columns[0].values ?? columns[0].codes).length;
  return Array.from({ length: count }, (_, row) => Object.fromEntries(columns.map(column => [column.name, cellOf[column.kind](column, row)])));
}

/** The rows of a table a diagnostic declares, its categories by the names they have now. */
async function readRows(use, role) {
  const read = await use.element(role);
  return rowsOfTable(read, await use.names(groupingInputOf(use.method).role, read.labeling.categories.map(String)));
}

/** A table's rows as a diagnostic's table: every column, in the element's order. */
const tableOfRows = rows => ({ columns: Object.keys(rows[0] ?? {}), rows: rows.map(row => Object.values(row)) });

/** The clusters a prediction's plot opens with, of more: as many bars as can be told apart at the preview's width. */
const CLUSTERS_FIRST = 30;

/**
 * A cluster and the label its cells voted for, as a bar and a choice name them.
 *
 * @param {Record<string, any>} row
 */
const clusterWords = ({ cluster, label }) => `${cluster} · ${label}`;

/**
 * The vote of each cluster (a prediction of cell types): the share of its
 * cells that were given the label it has, the smallest first, those of the
 * least sure label where there are many (every one on request, and in the
 * table: the label, its share, the next label and its share, the median
 * confidence and the genes behind the first over the next, those high in
 * the cluster and those low).
 */
async function clusterVotes(result, diagnostic, use) {
  const rows = await readRows(use, roleOfStructure(diagnostic, use.method, 'uns.table'));
  const many = rows.length > CLUSTERS_FIRST;
  const all = !many || use.choice.clusters === 'all';
  const drawn = all ? rows : rows.slice(0, CLUSTERS_FIRST);
  const label = 'Share of its cells';
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Clusters', categories: drawn.map(clusterWords), heights: drawn.map(row => row.share), heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false },
    },
    table: tableOfRows(rows),
    picks: many ? [{
      key: 'clusters', label: 'Clusters', value: all ? 'all' : 'first',
      options: [{ value: 'first', label: `${CLUSTERS_FIRST} least sure` }, { value: 'all', label: `All ${rows.length}` }],
    }] : [],
    notes: [],
  };
}

/**
 * Why a cluster has its label (a prediction of cell types): for the cluster
 * chosen above the plot, the one of the least sure label first, how much
 * each of the genes behind it adds to the score of its type over the type
 * that comes next. A gene the cluster has less of than the model's cells
 * speaks for the label by its absence, so its bar says low: read as a
 * marker it would say the opposite. The table is every cluster's.
 */
async function clusterReasons(result, diagnostic, use) {
  const [clustersRole, reasonsRole] = rolesOfStructure(diagnostic, use.method, 'uns.table');
  const [clusters, reasons] = await Promise.all([readRows(use, clustersRole), readRows(use, reasonsRole)]);
  const chosen = clusters.find(row => row.cluster === use.choice.cluster) ?? clusters[0];
  const drawn = reasons.filter(row => row.cluster === chosen?.cluster);
  const label = 'Adds to the score';
  const isLow = row => row.mean_z < 0;
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Genes', categories: drawn.map(row => (isLow(row) ? `${row.gene} · low` : row.gene)), heights: drawn.map(row => row.adds), heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false },
    },
    table: tableOfRows(reasons),
    picks: clusters.length < 2 ? [] : [{ key: 'cluster', label: 'Cluster', options: clusters.map(row => ({ value: row.cluster, label: clusterWords(row) })), value: chosen.cluster }],
    // The two labels are the note's: with their names an axis title would be longer than the axis.
    notes: chosen === undefined ? []
      : drawn.length === 0 ? ['No gene of the model speaks for this label over the next: its score is the higher by what the model starts from.']
        : [
          `What each gene adds to the score of ${drawn[0].type} over ${drawn[0].over}, in the mean of the cluster's cells.`,
          ...(drawn.some(isLow) ? ['A gene marked low is lower here than in the cells the model was trained on: having little of it is what speaks for the label.'] : []),
        ],
  };
}

/** The genes the plot of a sample's ambient RNA shows: as many bars as can be told apart at the preview's width. */
const AMBIENT_GENES = 30;

/**
 * What the ambient RNA of the sample chosen above the plot is made of: the
 * genes with the largest shares of it, from the table of every gene and
 * sample; the table every gene with a share of that sample's.
 */
async function ambientGenes(result, diagnostic, use) {
  const role = roleOfStructure(diagnostic, use.method, 'varm.table');
  const [read, names] = await Promise.all([use.element(role), use.geneNames(role)]);
  const { values, shape: [genes, samples], columns } = read.frame;
  // A sample left out has no share of any gene.
  const drawable = columns.map((name, column) => ({ name: String(name), column })).filter(({ column }) => {
    for (let gene = 0; gene < genes; gene++) if (values[gene * samples + column] > 0) return true;
    return false;
  });
  const sample = drawable.find(each => each.name === use.choice.sample) ?? drawable[0];
  const shares = sample === undefined ? new Float64Array(0) : Float64Array.from({ length: genes }, (_, gene) => values[gene * samples + sample.column]);
  const ranked = Array.from(shares.keys()).filter(gene => shares[gene] > 0).sort((a, b) => shares[b] - shares[a] || a - b);
  const drawn = ranked.slice(0, AMBIENT_GENES);
  const geneName = gene => names?.[gene] ?? String(gene);
  const label = 'Share';
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Genes', categories: drawn.map(geneName), heights: drawn.map(gene => shares[gene]), heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false },
    },
    table: {
      columns: ['gene', 'sample', 'share', 'rank'],
      rows: ranked.map((gene, at) => [geneName(gene), sample.name, tableNumber(shares[gene]), at + 1]),
      ...(sample === undefined ? {} : { page: { key: 'sample', value: sample.name, values: drawable.map(each => each.name) } }),
    },
    picks: drawable.length < 2 ? [] : [{ key: 'sample', label: 'Sample', options: drawable.map(({ name }) => ({ value: name, label: name })), value: sample.name }],
    notes: sample === undefined ? ['No sample has ambient RNA: the estimate took no molecule out.'] : [],
  };
}

/** The perturbations a screen's plot opens with, of more: as many bars as can be told apart at the preview's width. */
const PERTURBATIONS_FIRST = 40;

/** The adjusted p a perturbation is told from the control by. */
const DIFFERS_WORDS = `Adjusted p under ${DIFFERS_UNDER}`;

/** The gray of a perturbation the test does not tell from the control, readable on a light plot and a dark one. */
const NOT_TOLD_COLOR = '#9ca3af';

/**
 * How far each perturbation of a screen lies from the control (the energy
 * distance, `kernels/edistance.js`): a bar a perturbation, the farthest
 * first, those the test does not tell from the control in gray; the first
 * ones where there are many (every one on request, and in the table: cells,
 * distance, p and adjusted p).
 */
async function perturbationStrength(result, diagnostic, use) {
  const rows = (await readRows(use, roleOfStructure(diagnostic, use.method, 'uns.table'))).filter(row => row.distance !== null);
  const many = rows.length > PERTURBATIONS_FIRST;
  const all = !many || use.choice.perturbations === 'all';
  const drawn = all ? rows : rows.slice(0, PERTURBATIONS_FIRST);
  const label = 'Energy distance';
  const pageOf = (name, told, color) => ({
    pageName: name, ...(color === null ? {} : { pageColor: color }), categories: drawn.map(row => row.perturbation), heightsLabel: label, variableInfo: { name: label },
    heights: drawn.map(row => (row.pvalue_adj < DIFFERS_UNDER === told ? row.distance : 0)),
  });
  // Both hold every bar, so the bars keep one order; a page with none of its own is not named.
  const pageData = [pageOf(DIFFERS_WORDS, true, null), pageOf('Not told from the control', false, NOT_TOLD_COLOR)].filter(page => page.heights.some(height => height > 0));
  return {
    plot: { plotType: 'barplot', pageData, options: { sortBy: 'none', barMode: 'stack', showLegend: true } },
    table: tableOfRows(rows),
    picks: many ? [{
      key: 'perturbations', label: 'Perturbations', value: all ? 'all' : 'first',
      options: [{ value: 'first', label: `${PERTURBATIONS_FIRST} farthest` }, { value: 'all', label: `All ${rows.length}` }],
    }] : [],
    notes: [
      // A small plot shows no legend.
      ...(drawn.some(row => !(row.pvalue_adj < DIFFERS_UNDER)) ? [`Gray: not told from the control (adjusted p of ${DIFFERS_UNDER} or more).`] : []),
      'A perturbation of few cells lies farther by chance: the test counts that in, the height does not.',
    ],
  };
}

/** The names a note says in full, of more. */
const NAMES_SAID = 5;

/** Names in a note: the first few, and how many more. */
const namesSaid = names => `${names.slice(0, NAMES_SAID).join(', ')}${names.length > NAMES_SAID ? ` and ${names.length - NAMES_SAID} more` : ''}`;

/**
 * The share of each perturbation's cells that are perturbed (Mixscape): a
 * bar a perturbation, or one a replicate of it where the classes are each
 * replicate's own, the largest first; the first ones where there are many
 * (every one on request, and in the table: cells, changed genes, perturbed
 * cells and their share). Its notes name the perturbations with none and
 * why, and the replicates that were left out.
 */
async function perturbedCells(result, diagnostic, use) {
  const rows = await readRows(use, roleOfStructure(diagnostic, use.method, 'uns.table'));
  const { params } = revive((await use.element(roleOfStructure(diagnostic, use.method, 'uns.record'))).value);
  const nameOf = row => (row.replicate === undefined ? row.perturbation : `${row.perturbation} · ${row.replicate}`);
  const many = rows.length > PERTURBATIONS_FIRST;
  const all = !many || use.choice.perturbations === 'all';
  const drawn = all ? rows : rows.slice(0, PERTURBATIONS_FIRST);
  const label = `${params.perturbation_type} share of cells`;
  const few = rows.filter(row => row.perturbed === 0 && row.genes < params.min_de_genes);
  const none = rows.filter(row => row.perturbed === 0 && row.genes >= params.min_de_genes);
  const leftOut = params.split_left_out ?? [];
  return {
    plot: {
      plotType: 'barplot',
      pageData: [{ pageName: 'Perturbations', categories: drawn.map(nameOf), heights: drawn.map(row => row.share), heightsLabel: label, variableInfo: { name: label } }],
      options: { sortBy: 'none', showLegend: false },
    },
    table: tableOfRows(rows),
    picks: many ? [{
      key: 'perturbations', label: 'Perturbations', value: all ? 'all' : 'first',
      options: [{ value: 'first', label: `${PERTURBATIONS_FIRST} largest` }, { value: 'all', label: `All ${rows.length}` }],
    }] : [],
    notes: [
      ...(few.length > 0 ? [`Fewer than ${formatCountOf(params.min_de_genes, 'gene')} change, so no cell is called perturbed: ${namesSaid(few.map(row => `${nameOf(row)} (${row.genes})`))}.`] : []),
      ...(none.length > 0 ? [`Genes change, but too few cells stand apart from the control: ${namesSaid(none.map(nameOf))}.`] : []),
      ...(leftOut.length > 0 ? [`Left out, with fewer than 2 cells of the control or none of a perturbation: ${namesSaid(leftOut)}.`] : []),
    ],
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
  // The heatmap's matrix: its rows (`genes`, the x axis) the first axis's bins, its columns (`groupNames`) the second's
  // from its highest, since a heatmap names its groups from the top: up on the embedding is up here.
  const values = new Float32Array(size * size);
  const rows = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const bin = y * size + x;
      values[x * size + (size - 1 - y)] = shareOf(side, bin);
      if (density.query[bin] + density.reference[bin] > 0) rows.push([xs[x], ys[y], shareOf('query', bin), shareOf('reference', bin)]);
    }
  }
  return {
    plot: {
      plotType: 'gene-heatmap',
      // Bins in their order: a file names as many as it has room for.
      pageData: { matrix: { values, genes: xs, groupNames: [...ys].reverse(), nRows: size, nCols: size, transform: 'none' }, rowsInOrder: true, valueLabel: 'share of cells' },
      options: { colorscale: 'Blues', reverseColorscale: false, rangeMode: 'auto' },
      valueLabel: 'share of cells',
    },
    table: { columns: ['axis_1', 'axis_2', 'mapped_share', 'reference_share'], rows },
    picks,
    notes: [],
  };
}

/** What an input's matrix is called on an axis: a layer by its name. */
function matrixLabel(result, role) {
  const { slot, key } = result.recipe.inputs.find(input => input.role === role);
  return slot === 'layers' ? key : slot === 'raw' ? 'raw.X' : slot;
}

/** What draws a gene of a result's cells that the page has not read for all of them, by why (`diagnostic-reads.js` `geneAtCells`). */
const TO_DRAW_A_GENE = Object.freeze({
  cells: 'Open every cell it was computed on to draw this.',
  genes: `Read genes for every cell (${GENES_READ_PLACE}) to draw this.`,
});

/** The matrix the last phase portrait read last, by its name on an axis. */
let portraitReadLast = null;

/**
 * RNA velocity's phase portrait: one gene's unspliced against its spliced
 * counts, a point a cell in what the view in focus colors it by, each a mean
 * over the cell and its neighbors as the run read them
 * (`analysis/operations/neighbor-means.js`), with the line of no change its
 * velocity is read from. The genes fitted, best fitted first.
 *
 * Its elements are declared in one order: each layer's totals of the cells,
 * as its axes, then the genes' ratio, their fit, and whether each follows
 * the model.
 */
async function phasePortrait(result, diagnostic, use) {
  const { x, y } = diagnostic.axes;
  const [xTotal, yTotal, ratio, fit, follows] = diagnostic.reads.elements;
  const [ratioRead, fitRead, followsRead, names] = await Promise.all([use.element(ratio), use.element(fit), use.element(follows), use.geneNames(fit)]);
  const slopes = ratioRead.column.values;
  const fits = fitRead.column.values;
  const following = followsRead.column.values;
  const fitted = rankedGenes(Uint8Array.from(fits, (value, gene) => (Number.isFinite(value) && Number.isFinite(slopes[gene]) ? 1 : 0)), [fits], ['descending']);
  const geneName = gene => names?.[gene] ?? String(gene);
  /** The gene each name stands for: of two of one name, the better fitted. */
  const geneOf = new Map();
  for (const gene of fitted) if (!geneOf.has(geneName(gene))) geneOf.set(geneName(gene), gene);
  const gene = geneOf.get(use.choice.gene) ?? fitted[0];
  const table = {
    columns: ['gene', keyOf(result, fit), keyOf(result, ratio), keyOf(result, follows)],
    rows: fitted.map(each => [geneName(each), tableNumber(fits[each]), tableNumber(slopes[each]), following[each] === 1 ? 'yes' : 'no']),
  };
  const picks = fitted.length === 0 ? [] : [{ key: 'gene', label: 'Gene', search: true, options: [...geneOf.keys()].map(name => ({ value: name, label: name })), value: geneName(gene) }];
  if (use.tableOnly) return { plot: null, table, picks, notes: [] };
  // One matrix after the other, the one read last for the portrait before first: a file that keeps its counts by cell is
  // read whole for a matrix's first gene, which leaves an index its later genes are read by, and an index still being
  // built is let go once another matrix is read, so each is finished while the portrait it was read last for is looked at.
  const order = matrixLabel(result, y) === portraitReadLast ? [y, x] : [x, y];
  /** By role, the gene's counts. */
  const read = {};
  const undrawn = emptyText => ({ plot: { plotType: 'scatterplot', pageData: [], options: { emptyText } }, table, picks, notes: [] });
  if (gene === undefined) return undrawn('No gene was fitted.');
  for (const role of order) {
    const { values, unread } = await (await use.input(role)).gene(gene);
    if (values === null) return undrawn(TO_DRAW_A_GENE[unread]);
    read[role] = values;
  }
  portraitReadLast = matrixLabel(result, order[1]);
  const columns = [read[x], read[y]];
  const graph = diagnostic.reads.inputs.find(role => role !== x && role !== y);
  const [xTotals, yTotals, { indptr, indices }, colors] = await Promise.all([use.element(xTotal), use.element(yTotal), use.input(graph).then(input => input.joined()), use.colors()]);
  const { means: [xs, ys], most: [xMost, yMost] } = await getComputeManager().execute(OperationType.COMPUTE_NEIGHBOR_MEANS, {
    columns, totals: [columnValues(xTotals), columnValues(yTotals)], indptr, indices,
  }, { transfer: true, signal: use.signal });
  // The line within the points: a steep one would else make the axis its own.
  const slope = slopes[gene];
  const end = slope * xMost > yMost ? yMost / slope : xMost;
  const name = geneName(gene);
  return {
    plot: {
      plotType: 'scatterplot',
      pageData: [{
        pageName: 'Cells', xValues: xs, yValues: ys, xLabel: `${name} · ${matrixLabel(result, x)}`, yLabel: `${name} · ${matrixLabel(result, y)}`, variableInfo: { name },
        ...(colors?.labels === undefined ? {} : { colorValues: colors.labels, colorVariable: colors.name, categoryKey: colors.key }),
      }],
      options: {
        pointLayer: true, showTrendline: false, showR2: false, colorByPage: false, showDensity: false,
        curves: [{ x: [0, end], y: [0, slope * end], name: `no change: ${formatSignificant(slope, 2)} unspliced to 1 spliced` }],
        ...(colors?.values === undefined ? {} : { colorValues: { values: colors.values, label: colors.name } }),
      },
    },
    table,
    picks,
    notes: [
      `Above the line a cell is switching ${name} on, below it off.`,
      ...(following[gene] === 1 ? [] : [`${name} does not follow the model: no arrow reads it.`]),
    ],
  };
}

/** How many values a sum over a table of the cells takes before the page may draw a frame. */
const SUM_TURN = 2 ** 20;

/**
 * The mean of each column of a table of the cells in each group, over the
 * cells that hold a value of it: a group a row, a column a column, NaN where
 * no cell of a group does; with the cells of each group and the mean of the
 * cells outside it. In turns, so a table of a million cells holds no frame.
 *
 * @param {{values: ArrayLike<number>, shape: ReadonlyArray<number>}} frame
 * @param {{names: string[], slotOf: (cell: number) => number}} groups
 * @param {AbortSignal|null} signal
 */
async function meansByGroup({ values, shape: [cells, width] }, groups, signal) {
  const groupCount = groups.names.length;
  const counted = new Float64Array(groupCount);
  const sums = new Float64Array(groupCount * width);
  const held = new Float64Array(groupCount * width);
  const turn = Math.max(1, Math.floor(SUM_TURN / Math.max(1, width)));
  for (let from = 0; from < cells; from += turn) {
    if (from > 0) await yieldToMacrotask();
    signal?.throwIfAborted();
    for (let cell = from; cell < Math.min(cells, from + turn); cell++) {
      const slot = groups.slotOf(cell);
      counted[slot] += 1;
      for (let column = 0; column < width; column++) {
        const value = values[cell * width + column];
        if (!Number.isFinite(value)) continue;
        sums[slot * width + column] += value;
        held[slot * width + column] += 1;
      }
    }
  }
  const over = (array, column) => { let sum = 0; for (let slot = 0; slot < groupCount; slot++) sum += array[slot * width + column]; return sum; };
  const [allSums, allHeld] = [sums, held].map(array => Float64Array.from({ length: width }, (_, column) => over(array, column)));
  return {
    counted,
    mean: (slot, column) => sums[slot * width + column] / held[slot * width + column],
    outside: (slot, column) => (allSums[column] - sums[slot * width + column]) / (allHeld[column] - held[slot * width + column]),
  };
}

/** The rows with the `count` greatest values of one column of a table, the greatest first, ties in the table's order; a missing value is in none. */
function greatestRows({ values, shape: [rows, width] }, column, count) {
  const valueOf = row => values[row * width + column];
  const top = [];
  for (let row = 0; row < rows; row++) {
    const value = valueOf(row);
    if (Number.isNaN(value) || (top.length === count && value <= valueOf(top[count - 1]))) continue;
    let at = top.length;
    while (at > 0 && valueOf(top[at - 1]) < value) at -= 1;
    top.splice(at, 0, row);
    if (top.length > count) top.pop();
  }
  return top;
}

/** How many of a program's genes its table gives, and how many a sentence names. */
const PROGRAM_GENES = 10;
const PROGRAM_GENES_SAID = 3;

/**
 * Gene programs by the categories of a field of the page: the mean usage of
 * each program in each category (a program a column, the categories in the
 * order of the program they use most, so the strongest tiles run down the
 * plot), and in the table a row a program: the category it is strongest in
 * and its mean usage there, its genes of the highest scores, and what the
 * record says of it. The note names the program that stands out most: the
 * one whose mean in a category is furthest above the other cells'.
 */
async function programsByGroup(result, diagnostic, use) {
  const { method, signal } = use;
  const scoresRole = roleOfStructure(diagnostic, method, 'varm.table');
  const [{ frame: usages }, { frame: scores }, recordRead, genes, { key, groups, picks }] = await Promise.all([
    use.element(roleOfStructure(diagnostic, method, 'obsm.table')), use.element(scoresRole), use.element(roleOfStructure(diagnostic, method, 'uns.record')),
    use.geneNames(scoresRole), use.grouping(),
  ]);
  const record = revive(recordRead.value);
  const programs = usages.columns.map(String);
  const { counted, mean, outside } = await meansByGroup(usages, groups, signal);
  // The categories a program can be strongest in: those with a cell, never the cells in none.
  const categories = groups.names.map((_, slot) => slot).filter(slot => counted[slot] > 0 && slot !== groups.none);
  const strongest = (over, valueOf) => over.reduce((best, at) => (valueOf(at) > (best < 0 ? -Infinity : valueOf(best)) ? at : best), -1);
  const mostUsed = slot => strongest(programs.map((_, p) => p), p => mean(slot, p));
  const order = groupOrder({ ...groups, root: null }, counted, slot => { const p = mostUsed(slot); return p < 0 ? NaN : p - mean(slot, p); });
  const values = new Float32Array(programs.length * order.length);
  programs.forEach((_, p) => order.forEach((slot, at) => { values[p * order.length + at] = mean(slot, p); }));
  const best = programs.map((_, p) => strongest(categories, slot => mean(slot, p)));
  const genesOf = programs.map((_, p) => greatestRows(scores, p, PROGRAM_GENES).map(gene => String(genes?.[gene] ?? gene)));
  const more = ['total_correlation', 'top_sample', 'top_sample_share'].filter(name => record[name] !== undefined);
  const cellOf = value => (typeof value === 'string' ? value || null : tableNumber(value));
  const notes = [];
  if (key !== null && categories.length > 1) {
    const clearest = strongest(programs.map((_, p) => p), p => (best[p] < 0 ? NaN : mean(best[p], p) - outside(best[p], p)));
    if (clearest >= 0) notes.push(`${programs[clearest]} is strongest in ${groups.names[best[clearest]]}: ${genesOf[clearest].slice(0, PROGRAM_GENES_SAID).join(', ')}.`);
  }
  return {
    plot: {
      plotType: 'gene-heatmap',
      pageData: order.length === 0
        ? { matrix: null, emptyText: 'No cell has a usage.' }
        : { matrix: { values, genes: programs, groupNames: order.map(slot => groups.names[slot]), nRows: programs.length, nCols: order.length, transform: 'none' }, valueLabel: 'mean usage' },
      options: { colorscale: 'Blues', reverseColorscale: false, rangeMode: 'auto' },
      valueLabel: 'mean usage',
    },
    table: {
      columns: ['program', ...(key === null ? [] : ['strongest_in', 'usage_there']), 'usage_share', 'genes', 'restarts_found_in', ...more],
      rows: programs.map((name, p) => [
        name, ...(key === null ? [] : best[p] < 0 ? [null, null] : [groups.names[best[p]], tableNumber(mean(best[p], p))]),
        tableNumber(record.usage_share[p]), genesOf[p].join(', '), tableNumber(record.restarts_found_in[p]), ...more.map(each => cellOf(record[each][p])),
      ]),
    },
    picks,
    notes,
    by: key,
  };
}

/**
 * A result's table of the cells by the categories of a field
 * (`compute.result`'s `by`): the mean of each of its columns in each
 * category, a column of the table a row in the table's order, the cells in
 * no category last.
 *
 * @param {{values: ArrayLike<number>, shape: ReadonlyArray<number>, columns: ReadonlyArray<unknown>}} frame - The table as the store hands it
 * @param {{codes: ArrayLike<number>, categories: ReadonlyArray<unknown>}} by - The field's codes at the same cells
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<{columns: string[], rows: Array<Array<string|number|null>>}>}
 */
export async function frameBy(frame, by, signal = null) {
  const groups = groupsOfCodes(by);
  const { counted, mean } = await meansByGroup(frame, groups, signal);
  const held = groups.names.map((_, slot) => slot).filter(slot => counted[slot] > 0);
  return { columns: ['column', ...held.map(slot => groups.names[slot])], rows: frame.columns.map((name, column) => [String(name), ...held.map(slot => tableNumber(mean(slot, column)))]) };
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
  'before-after': { draw: beforeAfter, marks: 'cells' },
  'moved-by-batch': { draw: movedByBatch, marks: 'groups' },
  'cells-by-hashtag': { draw: cellsByHashtag, marks: 'groups' },
  connectivity: { draw: connectivity, marks: 'groups' },
  fates: { draw: fatesByGroup, marks: 'groups' },
  trends: { draw: trends, marks: 'groups' },
  'phase-portrait': { draw: phasePortrait, marks: 'cells' },
  ladder: { draw: ladder, marks: 'groups' },
  programs: { draw: programsByGroup, marks: 'groups' },
  dendrogram: { draw: dendrogram, marks: 'groups' },
  'type-pairs': { draw: typePairs, marks: 'groups' },
  'type-changes': { draw: typeChanges, marks: 'groups' },
  'type-curves': { draw: typeCurves, marks: 'groups' },
  'gene-ranking': { draw: geneRanking, marks: 'groups' },
  'niche-composition': { draw: nicheComposition, marks: 'groups' },
  'score-distribution': { draw: scoreDistribution, marks: 'cells' },
  neighborhoods: { draw: neighborhoods, marks: 'groups' },
  confidence: { draw: confidenceByLabel, marks: 'cells' },
  'voted-confidence': { draw: confidenceByLabel, marks: 'cells' },
  clusters: { draw: clusterVotes, marks: 'groups' },
  reasons: { draw: clusterReasons, marks: 'groups' },
  'ambient-genes': { draw: ambientGenes, marks: 'groups' },
  'perturbation-strength': { draw: perturbationStrength, marks: 'groups' },
  'perturbed-cells': { draw: perturbedCells, marks: 'groups' },
  placement: { draw: placementDensity, marks: 'cells', rows: 'cells' },
});

function builderOf(diagnostic) {
  if (!Object.hasOwn(DIAGNOSTIC_BUILDERS, diagnostic.id)) throw Object.assign(new RangeError(`No builder draws the diagnostic '${diagnostic.id}'.`), { code: 'diagnostic-no-builder' });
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
function declaredReads(result, diagnostic, { read, readInput, readNames, readKey, geneNames, colors, groupings, readGrouping, results = [], choice = {}, method, signal = null, tableOnly = false }) {
  const declared = (list, what) => name => {
    if (!list.includes(name)) throw Object.assign(new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the ${what} '${name}', which it does not declare.`), { code: 'diagnostic-undeclared-read' });
  };
  // A diagnostic that reads the genes its method ranks reads this recipe's selection and the statistics it ranks them by.
  const ranks = diagnostic.reads.ranked ? method.ranked(result.recipe.params) : null;
  // A family written once a value of a list (a recipe's lineages) is declared by its role: each of its instances is read.
  const families = new Set(diagnostic.reads.elements.filter(role => method.outputs.some(output => output.role === role && output.each !== null && typeof output.each === 'object')));
  const written = families.size === 0 ? [] : outputsOf(method, result.recipe.params);
  const instancesOf = family => written.filter(output => output.family === family && output.role !== family).map(output => ({ role: output.role, value: String(output.value) }));
  const isDeclaredElement = declared([...diagnostic.reads.elements, ...(ranks === null ? [] : [ranks.flag, ...ranks.by].filter(role => role !== null))], 'element');
  const isElement = role => {
    if (written.some(output => output.role === role && families.has(output.family))) return;
    isDeclaredElement(role);
  };
  const isInput = declared(diagnostic.reads.inputs, 'input');
  const isSummary = declared(diagnostic.reads.summary, 'summary number');
  return {
    element: async role => { isElement(role); return read(role); },
    input: async role => { isInput(role); return readInput === undefined ? null : readInput(role); },
    names: async (role, names) => (readNames === undefined ? names : readNames(role, names)),
    key: async (role, names) => (readKey === undefined ? names.map((name, code) => ({ name, color: fieldCategoryCss({ categories: names }, code) })) : readKey(role, names)),
    geneNames: async role => { isElement(role); return geneNames === undefined ? null : geneNames(role); },
    summary: key => { isSummary(key); return result.summary?.[key]; },
    instances: family => {
      if (!families.has(family)) throw Object.assign(new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the instances of '${family}', which is no family over a list it declares.`), { code: 'diagnostic-family-instances' });
      return instancesOf(family);
    },
    dependants: () => {
      if (!diagnostic.reads.dependants) throw Object.assign(new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the results computed from it, which it does not declare.`), { code: 'diagnostic-undeclared-results' });
      return results.filter(other => other.recipe?.inputs?.some(input => input.from?.result === result.id));
    },
    colors: async () => {
      if (!diagnostic.reads.colors) throw Object.assign(new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads what the view in focus colors by, which it does not declare.`), { code: 'diagnostic-undeclared-colors' });
      return colors === undefined ? null : colors();
    },
    siblings: () => {
      if (diagnostic.reads.siblings === null) throw Object.assign(new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads the rungs of its ladder, which it does not declare.`), { code: 'diagnostic-undeclared-rungs' });
      // The result itself is mounted where its details are drawn; one drawn from its record alone stands alone.
      const rungs = siblingsOf(results, result, diagnostic.reads.siblings);
      return rungs.some(rung => rung.id === result.id) ? rungs : [result];
    },
    grouping: async () => {
      if (!diagnostic.reads.grouping) throw Object.assign(new RangeError(`The diagnostic '${diagnostic.id}' of ${result.method} reads a field of the page, which it does not declare.`), { code: 'diagnostic-undeclared-grouping' });
      const fields = groupings?.() ?? [];
      const key = fields.some(field => field.key === choice.by) ? choice.by : identityField(fields);
      if (key === '') return { key: null, groups: { names: [EVERY_CELL], slotOf: () => 0, none: null }, picks: [] };
      return { key, groups: groupsOfCodes(await readGrouping(key)), picks: [{ key: 'by', label: 'By', options: fields.map(field => ({ value: field.key, label: field.key })), value: key }] };
    },
    choice, method, signal, tableOnly,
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
  return { by: null, ...(await draw(result, diagnostic, declaredReads(result, diagnostic, reads))), marks };
}

/**
 * The name a result's diagnostic's files are written under (its PNG, SVG, PDF and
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
