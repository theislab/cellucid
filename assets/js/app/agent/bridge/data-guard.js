/**
 * @fileoverview What a tool result may carry of the data while the dataset
 * shown is set to "Agents see names and summaries only" (`../data-scope.js`):
 * names, counts, settings and statistics of groups and pictures of plots of
 * groups, never a value of a single cell, a statistic that is one cell's own
 * value, a picture that draws single cells, or a summary of a group an agent
 * shaped by naming cells. Pure; applied by the
 * one tool call both ways in run (`tool-call.js`), so the chat bar and the
 * connector are guarded alike.
 *
 * **Every read is classified** by what its result holds (a read, a move of
 * the history, opening a dataset and an act outside the state answer with
 * their result; a change answers with its step and a short note):
 *
 * - `cells` (`CELL_LEVEL_READS`): values of single cells, or a picture of the
 *   plot (it draws each cell). Refused before it runs, with one sentence.
 * - A picture of a plot (`analysis.picture`, `PICTURES_BY_MARKS`) is of the
 *   class its marks are (what one mark of its plot stands for, the plot
 *   type's or the diagnostic's `marks`): a picture whose marks are groups is
 *   a summary, sent with its image; one whose marks are cells is refused by
 *   its read before it draws (`cellPictureRefusal`, told the switch by
 *   `meta.summariesOnly`), and its image is never sent under the switch.
 * - `summaries` (`SUMMARY_READS`, an analysis's settings, every move or edit
 *   of the history, `OUTSIDE_RESULTS`, a change that says what its answer
 *   holds, a computation, `COMPUTE_RESULTS`: its step answers the numbers its
 *   method says of the whole result, counts and qualities, never a cell's value):
 *   names, counts, settings, statistics of groups. Sent, without its
 *   single-cell statistics (`SINGLE_CELL_STATISTICS`: a minimum, a maximum
 *   and a median are each one cell's own value, and a median absolute
 *   deviation and the bounds placed from a median are functions of a few
 *   cells' values; means, counts, sums and shares stay).
 * - A change says itself what each member of its answer holds (its
 *   definition's `outcome`, `actions/catalog.js`): what it declares is sent,
 *   a member that is one cell's own value withheld, and a member it does not
 *   declare left out (`outcomeAsSent`).
 * - Anything else (a read nobody classified, an act outside the state nobody
 *   classified, a change that does not say what it answers) is refused while
 *   the switch is on, so an action added later is guarded before anyone
 *   classifies it; `tests/agent-data-guard.test.mjs` fails until it is.
 *
 * **A refusal is an answer too.** Its sentence is made for its reader: one
 * that says a cell's value carries the sentence without it (`ActionRefused`
 * `withheld`), which is what an agent reads while the switch is on
 * (`mcp-content.js` `errorSentenceOf`).
 *
 * **A file the person receives is not sent to the provider.** An export
 * (`figure.export`, `cells.export`, `field.export`, `analysis.export`, `history.report`,
 * `history.share`) writes its file to the person's computer through the
 * browser; what the agent is told is its name, its size and counts
 * (`OUTSIDE_RESULTS`), so it runs with the switch on (the switch keeps
 * cell-level values out of tool results, not files the person receives).
 * An agent on that computer can open files itself, so the answer that names
 * one says that it holds what the switch withholds (`fileWrittenNote`).
 * The report given as text holds what `history.get` holds, never a picture.
 *
 * **Groups an agent shaped** by naming cells (`../data-scope.js`
 * `createShapeTracker`) are refused as the groups of a value summary
 * (`SHAPED_INPUTS`): a field summarized by such a field, an analysis
 * computed on such a page or grouped by such a field, a computation on such
 * a page or on categories of such a field, a computed result's numbers,
 * tables and pictures where it was computed on or grouped by such groups or
 * is tabled by such a field (its `of`, `compute/candidates.js`
 * `groupsNamedNow`), and a labeling computed of such groups. Groups of the
 * dataset's categories and groups the person made stay summarizable.
 *
 * What it does not do: a summary of a very small group the person or the
 * data defines (a narrow range, a filter, a rare category) can still reveal
 * its cells' values. The switch is not anonymization, and every place that
 * describes it says so (`SUMMARIES_ONLY_CAVEAT`); no group size is made up.
 *
 * @module app/agent/bridge/data-guard
 */

import { quoteName } from '../../actions/targets/names.js';
import { ANALYSIS_MODES } from '../../analysis/options/analysis-modes.js';
import { METHODS, resultMethodOf } from '../../compute/methods/index.js';
import { TARGET_SUM, cellsNamedBy, groupingFields, medianTargetSum } from '../../compute/methods/define-method.js';
import { DIAGNOSTIC_BUILDERS } from '../../compute/diagnostics.js';
import { sentenceOf } from '../../actions/catalog.js';
import { CELL_VALUE_REFUSALS } from '../../actions/refusal-codes.js';
import { withoutMarked } from '../../actions/schema.js';
import { SUMMARIES_ONLY_LABEL, SUMMARIES_ONLY_PLACE } from '../data-scope.js';
import { setOwnDataProperty } from '../../../utils/exact-record.js';

/** The reads whose results are values of single cells, each with what it would send. */
export const CELL_LEVEL_READS = Object.freeze({
  'cells.values': 'values of single cells',
  'view.picture': 'a picture of the plot, which draws each cell',
});

/** The reads (and the dataset and saved-state openings) whose results are names, counts, settings and statistics of groups. */
export const SUMMARY_READS = Object.freeze(new Set([
  'dataset.summary', 'fields.list', 'field.categories', 'genes.search', 'field.summary', 'views.state',
  // Where groups sit (means and spreads) and the cameras framing them; the camera path's keyframes.
  'camera.framing', 'camera-path.get',
  'settings.list', 'figure-export.get', 'figure.page.get', 'layout.get', 'datasets.list', 'dataset.open', 'session.open', 'history.saved.open',
  'analysis.list', 'analysis.result',
  // A picture of a plot whose marks are groups (`PICTURES_BY_MARKS`; one of cells is refused by the read itself).
  'analysis.picture',
  // An analysis's settings (`analysis.<name>.get`, one per analysis with options).
  ...ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => `analysis.${mode.name}.get`),
  'history.get', 'history.summary', 'history.step', 'history.diff', 'history.stale', 'history.search',
  'history.methods', 'history.pseudocode', 'history.script', 'history.saved.list',
  'stored.list', 'annotation.suggestions',
  // Where each category's arrows lead: means and shares over its cells.
  'vector-field.summary',
  // What was computed (methods, keys, cell counts, cluster sizes, qualities), a method's options, and what a computation would cost.
  'compute.list', 'compute.result', 'compute.interactions', 'compute.options', 'compute.price',
  // The library's entries and the person's own files, by name, size and count.
  'library.list',
]));

/**
 * The computations (`compute.<method>`, one per method Compute offers): a
 * change that declares a result, which is the numbers its method answers of
 * the whole result (`methods/define-method.js` `summary`): cells, clusters,
 * a recall, a modularity. And the pushes of an embedding or a graph, whose
 * step answers what it was written as and how many cells and entries it
 * holds, never a value.
 */
const COMPUTE_RESULTS = Object.freeze(new Set([...METHODS.map(method => method.action), 'embedding.push', 'graph.push']));

/**
 * The acts outside the state (effect `outside`) whose results are names,
 * sizes, counts and links, never a value of a cell or a picture: the file a
 * person receives is told by its name and size; what is removed or
 * published, by what it was; a result made here, by its name and how long
 * it took.
 */
export const OUTSIDE_RESULTS = Object.freeze(new Set([
  'history.share', 'history.save', 'history.saved.delete', 'history.report', 'history.anndata.save',
  'my-datasets.forget', 'dataset.share-link', 'stored.remove',
  'figure.export', 'figure.page.export', 'cells.export', 'field.export', 'analysis.export', 'analysis.redraw', 'annotation.publish', 'compute.make',
]));

/**
 * The reads whose picture is of the class of its marks (`json.marks`: what
 * one mark of the plot stands for): a picture of groups is a summary and its
 * image is sent under the switch; a picture of cells is refused by the read
 * before it draws (`cellPictureRefusal`), and its image, were one drawn, is
 * never sent.
 */
const PICTURES_BY_MARKS = Object.freeze(new Set(['analysis.picture']));

/**
 * Whether the pictures of a result made under the switch are sent: those of
 * a read whose marks are groups (`PICTURES_BY_MARKS`); never any other.
 * @param {{type: string}} definition
 * @param {unknown} json - The result's JSON
 */
export function picturesSent(definition, json) {
  return PICTURES_BY_MARKS.has(definition.type) && json !== null && typeof json === 'object' && /** @type {{marks?: unknown}} */ (json).marks === 'groups';
}

/**
 * The sentence a picture read refuses with under the switch when the plot
 * it would draw marks single cells (code `summaries-only`), before it draws.
 * @param {{type: string, title: string}} definition
 * @param {string} instead - The read that gives the plot's summary
 */
export function cellPictureRefusal(definition, instead) {
  return refusalSentence(definition, `its plot draws a mark for each cell, so its picture would send values of single cells (${instead} gives the plot's numbers by group)`);
}

/**
 * What an action's result holds of the data: `cells`, `summaries`, or null
 * when it is not known (a read nobody classified yet).
 * @param {{type: string, effect: string}} definition
 * @returns {'cells'|'summaries'|null}
 */
export function resultDataOf(definition) {
  if (Object.hasOwn(CELL_LEVEL_READS, definition.type)) return 'cells';
  if (SUMMARY_READS.has(definition.type) || OUTSIDE_RESULTS.has(definition.type) || COMPUTE_RESULTS.has(definition.type)) return 'summaries';
  // A move or an edit of the history answers with ids, labels and notes;
  // a stop of work under way (`control`), with whether it stopped.
  if (definition.effect === 'history' || definition.effect === 'control') return 'summaries';
  // A change answers with its step and what it did, sent as far as it says what that holds (`outcomeAsSent`).
  return definition.outcome === null || definition.outcome === undefined ? null : 'summaries';
}

/**
 * The sentence an agent reads when the dataset's switch refuses `definition`
 * before it runs, or null when it may run.
 * @param {{type: string, title: string, effect: string}} definition
 * @param {{summariesOnly: boolean}} scope
 * @returns {string|null}
 */
export function summariesOnlyRefusal(definition, scope) {
  if (!scope?.summariesOnly) return null;
  const data = resultDataOf(definition);
  if (data === 'summaries') return null;
  const what = data === 'cells' ? CELL_LEVEL_READS[definition.type] : 'what it sends is not known to be names and summaries only';
  return refusalSentence(definition, `it would send ${what}`);
}

/**
 * A refusal of the switch's. Cellucid's own words it quotes (the switch, the
 * action's title) are in typographic quotes; a name it quotes (a field, a
 * page) is in straight quotes, which the tool error marks as data
 * (`mcp-content.js` `refusalText`).
 */
function refusalSentence(definition, why) {
  return `The person set this dataset to “${SUMMARIES_ONLY_LABEL}” in Cellucid, so “${definition.title}” was not done: ${why}. `
    + 'Work from names, counts and summaries of groups the dataset or the person defines (the categories of a field, a field summarized per category, the analyses\' results); '
    + `the person can change it in Cellucid (${SUMMARIES_ONLY_PLACE}). Do not try again.`;
}

// ------------------------------------------------- Single-cell statistics

/**
 * A table column named as one cell's own value (a minimum, a maximum, a
 * median, a quantile), or as one placed from such values: a median absolute
 * deviation (the median of the cells' distances from the median) and the
 * lower and upper bounds a number of them from the median (QC flags'
 * thresholds). A table's columns are named by the data, so a column by
 * this name is left out; a summary number is classified by its method's
 * declaration (`cellValueKeys`), never by its name.
 */
export const SINGLE_CELL_COLUMN = /(^|_)(min|max|minimum|maximum|median|mad|lower|upper|quantile|percentile|q\d+)(_|$)/i;

/**
 * The diagnostics whose table is a row a mark of a plot of single cells
 * (`compute/diagnostics.js` `DIAGNOSTIC_BUILDERS`, `rows: 'cells'`: a bin of
 * the cells' places may hold one cell, and its edges are their extremes):
 * `compute.result` sends its diagnostics' tables without them, as the picture
 * of the same diagnostic is refused.
 */
const CELL_TABLES = Object.freeze(new Set(Object.entries(DIAGNOSTIC_BUILDERS).filter(([, builder]) => builder.rows === 'cells').map(([id]) => id)));

/** The summary numbers of `methods` each declares one cell's own value (`define-method.js` `cellValue`), each once. */
function cellValueKeys(methods) {
  return [...new Set(methods.flatMap(method => method.summary.filter(entry => entry.cellValue).map(entry => entry.key)))];
}

/**
 * The total a computation's values were normalized to, as its step answers
 * it (`resolved.target_sum`, the Expression values target its recipe
 * records under scanpy's name, `define-method.js` `TARGET_SUM`): withheld
 * when it is a median of the cells' totals (`medianTargetSum`), said when it
 * is the fixed 10,000.
 */
const COMPUTED_TARGET = Object.freeze({ at: Object.freeze(['resolved', TARGET_SUM]), when: medianTargetSum });

/**
 * The single-cell statistics each summary read's and each computation's
 * result holds (another change says its own, `outcomeAsSent`): object keys
 * (`keys`, anywhere in the result), values at a path (`paths`, each `{at,
 * when?(value, holder)}`: a number, or words that say one, left out where
 * `when` holds of it and the record holding it, or always),
 * table columns (`columns` with `rows`) and whole tables of a list of them
 * (`tables`: the ids of the entries of a `tables` list left out); `words(sent)`: the words the result
 * says of them, said again from what is sent (a computation's notes, by its
 * method). The label of a step said from its
 * outcome is said from it without them (`stepAsSent`).
 * `tests/agent-data-guard.test.mjs` fails on a summary read whose result
 * schema names such a statistic not listed here (nor among the keys it knows are not of cells),
 * on one whose result holds a table (`columns` and `rows`) whose columns
 * are not classified here, and on a label, a history read or a read of the
 * dataset that sends a number withheld here.
 */
export const SINGLE_CELL_STATISTICS = Object.freeze({
  'field.summary': Object.freeze({ keys: Object.freeze(['min', 'max', 'median']) }),
  'analysis.result': Object.freeze({ columns: SINGLE_CELL_COLUMN }),
  'compute.interactions': Object.freeze({ columns: SINGLE_CELL_COLUMN }),
  // The Expression values target as the dataset's summary reports it: a median's total and the words that say it,
  // never its rule or its cells.
  'dataset.summary': Object.freeze({
    paths: Object.freeze([
      Object.freeze({ at: Object.freeze(['genes', 'values', 'target', 'sum']), when: (sum, target) => target?.rule === 'median' }),
      Object.freeze({ at: Object.freeze(['genes', 'values', 'shown']), when: (shown, values) => values?.target?.rule === 'median' }),
    ]),
  }),
  // A computation's summary numbers declared one cell's value (QC metrics' median total), in its step's outcome, and
  // the median target its values were normalized to.
  // Its notes are said again by its method from the summary without them.
  ...Object.fromEntries(METHODS.map(method => [method.action, Object.freeze({
    keys: Object.freeze(cellValueKeys([method])),
    ...(Object.hasOwn(method.recorded, TARGET_SUM) ? { paths: Object.freeze([COMPUTED_TARGET]) } : {}),
    words: withheld => (Array.isArray(withheld.notes) ? { notes: method.notes(withheld) } : {}),
  })]).filter(([, rule]) => rule.keys.length > 0 || rule.paths !== undefined)),
  // A result's numbers read back, the tables of its diagnostics (QC's medians, deviations and thresholds by group) and
  // of its columns by a field's groups (`by`: a score's median and quartiles by cell type), its notes said again by its
  // method; its recipe and the lines of its reference are said for the reader (`SAID_FOR_THE_READER`).
  'compute.result': Object.freeze({
    keys: Object.freeze(cellValueKeys(METHODS)),
    columns: SINGLE_CELL_COLUMN,
    tables: CELL_TABLES,
    words: withheld => (Array.isArray(withheld.notes) && withheld.summary !== null && typeof withheld.summary === 'object'
      ? { notes: resultMethodOf(withheld.method).notes(withheld.summary) } : {}),
  }),
});

/**
 * The reads whose words are said for their reader: told by the call that
 * the dataset is set to names and summaries only (`meta.summariesOnly`),
 * they say a withheld number nowhere in their text, because the guard can
 * null a number or whole words in a result, never a number inside a
 * sentence:
 *
 * - `compute.list`, `compute.result` and `compute.interactions`: a result's
 *   recipe and the lines of its reference without a median target's sum, and
 *   the steps its stale reasons quote as the guard lets them out
 *   (`stepAsSent`);
 * - `field.summary` and the analyses' reads (a result, the list, an
 *   analysis's settings with what its result was computed on and why it is
 *   stale): the expression values the genes are read in, a median target
 *   said without its sum (`data/expression-words.js` `describeValues`,
 *   the provenance's words);
 * - `analysis.picture`: a picture whose marks are single cells is refused
 *   before it is drawn (`cellPictureRefusal`);
 * - the history's reads, its report as text and the moves that answer with
 *   a replay's report or the lines of what differs: every step as the
 *   guard lets it out (`stepAsSent`), every line of the expression values
 *   without a median's sum.
 *
 * A read made before the switch was turned on said them for another
 * reader, and is not sent.
 */
export const SAID_FOR_THE_READER = Object.freeze(new Set([
  'compute.list', 'compute.result', 'compute.interactions',
  // A picture refuses a plot of single cells before it draws.
  'analysis.picture',
  'field.summary', 'analysis.list', 'analysis.result', ...ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => `analysis.${mode.name}.get`),
  'history.get', 'history.step', 'history.stale', 'history.search', 'history.diff', 'history.methods', 'history.pseudocode', 'history.script', 'history.report',
  'history.verify', 'history.branch.without', 'history.branch.apply', 'history.replay', 'history.journal.undo',
]));

/**
 * `json` (a summary read's result) without its single-cell statistics: each
 * listed key's value null, each listed column gone from the table, each
 * listed table gone from its list. Returns
 * the result and the names left out (none: the same object).
 * @param {string} type
 * @param {unknown} json
 * @returns {{json: unknown, leftOut: string[]}}
 */
export function withoutSingleCellStatistics(type, json) {
  const rule = SINGLE_CELL_STATISTICS[type];
  if (rule === undefined || json === null || typeof json !== 'object') return { json, leftOut: [] };
  const leftOut = new Set();
  const keys = new Set(rule.keys ?? []);
  /**
   * A copy of `value` with the number or the words at `path.at` (from `depth`) null where `path.when` holds of it
   * and the record that holds it: the records on the path copied, the rest shared.
   */
  const withoutAt = (value, path, depth = 0, holder = null) => {
    if (depth === path.at.length) {
      if ((typeof value !== 'number' && typeof value !== 'string') || (path.when !== undefined && path.when(value, holder) !== true)) return value;
      leftOut.add(path.at.join('.'));
      return null;
    }
    const key = path.at[depth];
    if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key)) return value;
    const inner = withoutAt(value[key], path, depth + 1, value);
    if (inner === value[key]) return value;
    const out = { ...value };
    setOwnDataProperty(out, key, inner);
    return out;
  };
  const walk = value => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== 'object') return value;
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      // A key is the data's own (a category named `__proto__` too): an own property, never the prototype.
      if (keys.has(key) && (typeof item === 'number' || item === null)) {
        if (item !== null) leftOut.add(key);
        setOwnDataProperty(out, key, null);
      } else {
        setOwnDataProperty(out, key, walk(item));
      }
    }
    if (rule.tables && Array.isArray(out.tables)) {
      const kept = out.tables.filter(table => !(table !== null && typeof table === 'object' && rule.tables.has(table.id)));
      if (kept.length < out.tables.length) {
        for (const table of out.tables) if (!kept.includes(table)) leftOut.add(`the ${table.id} table`);
        out.tables = kept;
      }
    }
    if (rule.columns && Array.isArray(out.columns) && Array.isArray(out.rows)) {
      const dropped = out.columns.map((column, index) => (typeof column === 'string' && rule.columns.test(column) ? index : -1)).filter(index => index !== -1);
      if (dropped.length > 0) {
        for (const index of dropped) leftOut.add(out.columns[index]);
        out.columns = out.columns.filter((_, index) => !dropped.includes(index));
        out.rows = out.rows.map(row => (Array.isArray(row) ? row.filter((_, index) => !dropped.includes(index)) : row));
      }
    }
    return out;
  };
  let reduced = walk(json);
  for (const path of rule.paths ?? []) reduced = withoutAt(reduced, path);
  if (leftOut.size === 0) return { json, leftOut: [] };
  // Words said from what was left out are said again from what is sent (`words`: a computation's notes).
  return { json: rule.words === undefined ? reduced : { ...reduced, ...rule.words(reduced) }, leftOut: [...leftOut] };
}

/**
 * What an action answered as an agent under names and summaries only is sent
 * it: a change that says what each member of its answer holds (its
 * definition's `outcome`) without the members that are one cell's own value
 * (null) and without any it does not declare; any other answer without its
 * single-cell statistics (`withoutSingleCellStatistics`). Returns the answer
 * and the names left out (none: the same object).
 *
 * @param {{type: string, outcome?: Record<string, string|((value: unknown, outcome: object) => boolean)>|null}} definition
 * @param {unknown} json
 * @returns {{json: unknown, leftOut: string[]}}
 */
export function outcomeAsSent(definition, json) {
  const kinds = definition.outcome ?? null;
  if (kinds === null) return withoutSingleCellStatistics(definition.type, json);
  if (json === null || typeof json !== 'object') return { json, leftOut: [] };
  const sent = {};
  const leftOut = [];
  for (const [key, value] of Object.entries(json)) {
    const declared = Object.hasOwn(kinds, key);
    const kind = declared ? kinds[key] : null;
    const withheld = !declared || kind === 'cell' || (typeof kind === 'function' && kind(value, json));
    if (withheld && value !== null && value !== undefined) leftOut.push(key);
    if (declared) setOwnDataProperty(sent, key, withheld ? null : value);
  }
  return leftOut.length === 0 ? { json, leftOut } : { json: sent, leftOut };
}

/**
 * A step as an agent under names and summaries only is sent it: its outcome
 * without what the guard withholds (`outcomeAsSent`), its parameters without
 * what a person's table says of categories (`x-table`: a donor's age is the
 * value of every cell of that donor) and without one of the name of a member
 * withheld (a range's bound a slider left at the field's own end), its label
 * and its pseudocode line said again from those, and its sentence too, with
 * what the history added to it (the views it changed, the action it was made
 * for) kept. A step's label and sentence are said from its parameters and
 * outcome alone (`describe`, `sentence`), so each is the same words but for
 * what is withheld. The step itself when it holds none of it. The tool
 * call sends a change's step so, and the history says every step so to such
 * a reader (`history/describe.js` `historyAsSent`), and makes every name it
 * takes from a label from this one, since a name is said to every reader as
 * it was made.
 *
 * @template {{label: string, sentence?: string|null, code?: string|null, params: object|null, outcome: object|null}} Step
 * @param {{type: string, outcome?: object|null, describe: (params: object, outcome: object|null) => string,
 *   sentence: ((params: object, outcome: object|null) => string)|null, code?: (params: object, outcome?: object|null) => string, params?: object}} definition
 * @param {Step} step - The step as the history records it
 * @returns {Step}
 */
export function stepAsSent(definition, step) {
  const params = withoutMarked(step.params, definition.params, schema => schema['x-table'] === true);
  return withoutOutcomeStatistics(definition, params === step.params ? step : { ...step, params });
}

/** `stepAsSent`'s outcome, label and sentence. */
function withoutOutcomeStatistics(definition, step) {
  if (step.outcome === null || step.outcome === undefined) return step;
  const { json: withheld, leftOut } = outcomeAsSent(definition, step.outcome);
  if (leftOut.length === 0) return step;
  const asked = step.params ?? {};
  // A computation's option of a withheld number's name (a target sum) is a setting: only a change that says its answer
  // itself names a member after the parameter whose value it applied.
  const held = (definition.outcome ?? null) === null ? [] : leftOut.filter(key => Object.hasOwn(asked, key));
  const params = held.length === 0 ? asked : { ...asked, ...Object.fromEntries(held.map(key => [key, null])) };
  const sent = { ...step, label: definition.describe(params, /** @type {object} */ (withheld)), outcome: /** @type {object} */ (withheld) };
  if (held.length > 0) sent.params = params;
  if (typeof step.code === 'string') sent.code = definition.code(params, /** @type {object} */ (withheld));
  if (typeof step.sentence === 'string') {
    const said = sentenceOf(definition, asked, step.outcome);
    const told = sentenceOf(definition, params, /** @type {object} */ (withheld));
    // What the history added follows the action's words; a sentence it cannot find them in is said again whole.
    sent.sentence = step.sentence.startsWith(said) ? `${told}${step.sentence.slice(said.length)}` : told;
  }
  return sent;
}

/** The note that says which single-cell statistics were left out. */
export function statisticsLeftOutNote(names) {
  return `[Cellucid: ${names.join(', ')} left out: each is one cell's own value, and this dataset is set to “${SUMMARIES_ONLY_LABEL}”.]`;
}

/**
 * Said under the switch with an answer that names a file it wrote: the file
 * is whole, and an agent that runs beside it could read it past the switch.
 * Null when none was written. An action that writes one says so itself
 * (`confirm: 'writes-file'`), so a new export is told of unasked.
 * @param {{confirm?: string|null}} definition
 * @param {any} json - The action's answer
 * @returns {string|null}
 */
export function fileWrittenNote(definition, json) {
  if (definition.confirm !== 'writes-file' || !(json?.file || json?.files?.length > 0)) return null;
  return `[Cellucid: a file written is whole: it can hold values and pictures of single cells. It is the person's, and this dataset is set to “${SUMMARIES_ONLY_LABEL}”: do not open or read it.]`;
}

// ----------------------------------------------------------- Shaped groups

/** The field and the page a computation's `cells` names (`define-method.js` `cellsNamedBy`), each as a list of none or one. */
const cellsField = params => [cellsNamedBy(params.cells).field].filter(key => key !== null);
const cellsPage = params => [cellsNamedBy(params.cells).page].filter(name => name !== null);

/** The analyses with settings to read (`analysis.<name>.get`): those with an options form. */
const SETTINGS_READ = new Set(ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => mode.name));

/** The read of an analysis's settings where a read names it (`in`). */
const analysisSettingsRead = params => ({ type: `analysis.${params.analysis}.get`, params: params.in === undefined ? {} : { in: params.in } });

/** The strings of a list an outcome holds; none for anything else. */
const stringList = value => (Array.isArray(value) ? value.filter(item => typeof item === 'string') : []);

/** The groups an outcome says its numbers are of (`of`). */
const GROUPS_OF_ITS_OUTCOME = Object.freeze({
  fields: (params, outcome) => stringList(outcome?.of?.fields),
  pages: (params, outcome) => stringList(outcome?.of?.pages),
});

/**
 * The groups a value summary is of, by read: what to check against what an
 * agent shaped (`scope.shaped`). `fields`, `pages`: from its parameters
 * before it runs, and from its outcome once it ran (null before);
 * `inputs`: reads whose results name them (made by the tool call, as the
 * same agent), checked with the result. A computation summarizes the cells
 * it is computed on, and the fields its inputs group cells by (each input
 * kind says whether it does, `INPUT_KINDS` `groups`: a labeling, a root's
 * field, terminal states' field): one named, before it runs; a labeling
 * left to Automatic, once it ran, as its outcome says it resolved
 * (`labelings`). A computed result read back summarizes its numbers over
 * the groups its outcome says it is of (`of`: the fields its inputs group
 * cells by, the field or page its cells were named by), and with `by` its
 * columns over that field's groups.
 */
export const SHAPED_INPUTS = Object.freeze({
  ...Object.fromEntries(METHODS.map(method => [method.action, Object.freeze({
    fields: (params, outcome) => [
      ...cellsField(params),
      ...method.inputs.filter(input => input.option !== null).flatMap(input => groupingFields(input.kind, params[input.option])),
      ...(Array.isArray(outcome?.labelings) ? outcome.labelings : []),
    ],
    pages: cellsPage,
  })])),
  'field.summary': Object.freeze({ fields: params => [params.by?.key, params.within?.field?.key].filter(key => key !== undefined) }),
  // A computed result's numbers and tables: over the field `by` names, and over the groups the result is of, as its
  // outcome names them (`of`: the fields its inputs group cells by, the field or page its cells were named by).
  'compute.result': Object.freeze({
    fields: (params, outcome) => [...(params.by === undefined ? [] : [params.by]), ...GROUPS_OF_ITS_OUTCOME.fields(params, outcome)],
    pages: GROUPS_OF_ITS_OUTCOME.pages,
  }),
  'compute.interactions': GROUPS_OF_ITS_OUTCOME,
  'vector-field.summary': Object.freeze({ fields: params => [params.by?.key] }),
  // An analysis that shows a computed result (Communication, Genome heatmap) names that one's groups as the result does.
  'analysis.result': Object.freeze({
    ...GROUPS_OF_ITS_OUTCOME,
    inputs: params => [analysisSettingsRead(params)],
  }),
  // A plot's picture: an analysis's by its settings (an analysis with a form) and the pages and fields it is drawn
  // of; a diagnostic's by the fields its groups are of. Each as the picture's `of` says it.
  'analysis.picture': Object.freeze({
    ...GROUPS_OF_ITS_OUTCOME,
    inputs: params => (typeof params.analysis === 'string' && SETTINGS_READ.has(params.analysis) ? [analysisSettingsRead(params)] : []),
  }),
});

/** Every string in a JSON value (an analysis's settings, its pages). */
function stringsOf(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsOf(item, out);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) stringsOf(item, out);
  return out;
}

/**
 * The sentence an agent reads when a value summary is of a group an agent
 * shaped by naming cells, or null. `inputs`: the results of the read's
 * `SHAPED_INPUTS` reads, as JSON; `outcome`: what it answered (both left
 * out before it runs).
 * @param {{type: string, title: string}} definition
 * @param {object} params
 * @param {{summariesOnly: boolean, shaped?: {page: Function, field: Function}}} scope
 * @param {unknown[]} [inputs]
 * @param {object|null} [outcome]
 */
export function shapedRefusal(definition, params, scope, inputs = [], outcome = null) {
  const rule = SHAPED_INPUTS[definition.type];
  if (!scope?.summariesOnly || rule === undefined || scope.shaped === undefined) return null;
  const fields = (rule.fields?.(params, outcome) ?? []).filter(key => typeof key === 'string');
  const named = stringsOf(inputs);
  const shapedField = [...fields, ...named].find(key => scope.shaped.field(key));
  const pages = (rule.pages?.(params, outcome) ?? []).filter(name => typeof name === 'string');
  const shapedPage = [...pages, ...named].find(name => scope.shaped.page(name));
  const what = shapedField !== undefined ? `the field ${quoteName(shapedField)}` : shapedPage !== undefined ? `the page ${quoteName(shapedPage)}` : null;
  if (what === null) return null;
  return refusalSentence(definition, `it would summarize values over ${what}, whose groups an agent made by naming cells`);
}

/** The sentence when the switch was turned on while an action that says its words for its reader ran (its answer is not sent). */
export function saidBeforeRefusal(definition) {
  return `The person set this dataset to “${SUMMARIES_ONLY_LABEL}” in Cellucid while “${definition.title}” ran, so what it answered is not sent: `
    + 'it was said before, and may hold a number that is one cell\'s own value. Read what you need again: it is said for the switch now.';
}

/** The sentence when what a value summary was computed on cannot be read (it is not sent). */
export function unknownGroupsRefusal(definition) {
  return refusalSentence(definition, 'what it was computed on could not be read, so it is not known to be of groups an agent did not make');
}

/** The reads a value summary's groups are named by (`SHAPED_INPUTS`), to make with the read. */
export function shapedInputReads(definition, params) {
  return SHAPED_INPUTS[definition.type]?.inputs?.(params) ?? [];
}


/** The note that stands for a picture left out while the switch is on. */
export function pictureLeftOutNote(index) {
  return `[Cellucid: picture ${index} is left out: this dataset is set to “${SUMMARIES_ONLY_LABEL}”.]`;
}

// --------------------------------------------------------- Sent again

/**
 * What an earlier tool result of a conversation is sent as, now that the
 * dataset is set to names and summaries only: a model's request carries the
 * conversation again each time, so a result read before the switch was on
 * (`result.summariesOnly` not true) is withheld when it could hold values of
 * cells (a cell-level or unclassified read, a summary with single-cell
 * statistics or of groups an agent shaped, a change whose answer has a member
 * that is one cell's own value, a refusal by a rule that says one), and its
 * pictures are left out; one sentence says so. A result made under the switch
 * is sent as it was.
 * @param {{type: string, effect: string, result?: object|null, answersWith?: {read: string}|null}|null} definition - the tool's action (null: not an action)
 * @param {{content: object[], isError: boolean, summariesOnly?: boolean, code?: string}} result
 * @returns {object[]}
 */
export function earlierResultContent(definition, result) {
  if (result.summariesOnly === true || definition === null) return result.content;
  // A change that answers with a read holds what that one does (`answersWith`).
  const reads = [definition.type, ...((definition.answersWith ?? null) === null ? [] : [definition.answersWith.read])];
  const risky = result.isError
    ? CELL_VALUE_REFUSALS.has(result.code)
    : resultDataOf(definition) !== 'summaries' || reads.some(type => Object.hasOwn(SINGLE_CELL_STATISTICS, type) || Object.hasOwn(SHAPED_INPUTS, type))
      || Object.values(definition.outcome ?? {}).some(kind => kind === 'cell' || typeof kind === 'function');
  if (risky) {
    return [{ type: 'text', text: `[Cellucid: this result is withheld: it was read before the dataset was set to “${SUMMARIES_ONLY_LABEL}”, and it may hold values of cells. Read it again if you need it.]` }];
  }
  if (!result.content.some(item => item.type === 'image')) return result.content;
  return [...result.content.filter(item => item.type !== 'image'),
    { type: 'text', text: `[Cellucid: its pictures are withheld: they were taken before the dataset was set to “${SUMMARIES_ONLY_LABEL}”.]` }];
}
