/**
 * @fileoverview The history model's records: histories, branches, groups, steps,
 * notes, turns and the journal, with their exact fields, the rules every
 * history holds, and pure constructors and validators. Importable in Node,
 * no page.
 *
 * The history (`history.js`), the autosave, the session file, the State
 * panel and the agents' reads all hold these records, and Python and R build
 * their reading model from the same description (`historyModelDocument`,
 * written as `history_model.schema.json` by
 * `scripts/generate-history-model.mjs`, the same bytes in the three
 * repositories). A field is added here first, or nowhere.
 *
 * **The records** (every key always present; `null` where a field does not
 * apply; times in milliseconds since 1970 UTC, or `null` in a file shared
 * without times):
 *
 * - `Histories`: `{dataset, activeHistory, histories}`, one per open dataset.
 * - `History`: one tree of steps. Ids never reused: steps `s<n>` (the root
 *   is `s0`), branches `b<n>`, groups `g<n>`, notes `n<n>`, journal entries
 *   `j<n>`, each numbered by the history's own counter (`nextStep`, …); a
 *   history is `t-<uuid>`. `start` says what it started from; `removed` is
 *   set while it sits in Recently deleted. `paused` is its recording switch:
 *   null while it records; while paused, changes still
 *   apply but make no step, and `paused` says since when, who acted, and
 *   (in this browser's autosave) the draft of what differs from the head,
 *   kept as values; resuming adds one squashed step for what differs.
 * - `Branch`: an object with a unique name, a fork step (`base`, null for
 *   the branch that holds the root), its last step (`tip`), who made it, a
 *   color slot (`lane`), and the flags `locked` and `archived`. Which branch
 *   is main is the history's `mainBranch`.
 * - `Group`: a named folder over consecutive steps of one branch, metadata
 *   only. Each step names its group (`Step.group`); the group holds
 *   no list of its steps, so it costs the same whatever it spans, and
 *   deleting steps shrinks it. One level: a group holds no group; it holds
 *   whole turns, never part of one.
 * - `Step`: of a `kind`. An `action` (type and parameters, by name, at the
 *   parameters' version `v`), a change made `outside` an action, the `root`,
 *   or a `squashed` step: the net change of steps merged into
 *   one, or of what changed while recording was paused, with no action of
 *   its own (`squashed` says why and from what). Each records the branch it
 *   was made on, who took it (`by`), when (`at`, `until`, `merged`), how
 *   long (`ms`), the hash of each touched domain's value before and after,
 *   the hash of each input it read (`reads`), its status and the system's
 *   reason, notes, a bookmark and its group. No picture of a step is ever
 *   stored: a picture is drawn from the live view when asked for.
 * - `By`: who acted (`origin`), the agent and model, the notebook host, the
 *   person's name when they chose to record it, and the turn.
 * - `Turn`: one agent or notebook turn: its label, where it started, its
 *   conversation and message, its notes (the first is its summary).
 * - `Note`: authored, timestamped Markdown-subset text on a step, a branch,
 *   a turn or the history.
 * - `JournalEntry`: one structural edit (a delete, a rename, a note, a group,
 *   a squash, …) with the exact records it replaced (`before`) and made
 *   (`after`), so it can be undone; `purged` once Recently deleted is emptied
 *   of it.
 * - `StaleStep` (a session file's `stale`): a step whose result no longer
 *   matches what it read at its history's head, with each input that changed
 *   (`StaleInput`: its cause and the sentence). Staleness is derived from the
 *   steps' records and the owners' parts (`provenance.js`); a file carries the
 *   reading the history that wrote it made, for a reader that cannot compare
 *   values by part (Python, R), and the web app derives it again.
 *
 * **Branch membership is stored.** Each step records the branch it was made
 * on, and the steps of a branch form one chain from its fork step to its tip.
 * A step's id is always greater than its parent's, so the steps in id order
 * are parents before children (the order every reader lists them in).
 *
 * **Names** (branches, groups, bookmarks, histories) are kept in their stored
 * form (`normalizeName`: NFC, trimmed, inner white space one space) and
 * compared in their key form (`nameKey`: the stored form lower-cased).
 * Branch, group and bookmark names are unique per history, history names per
 * dataset (removed histories aside). A branch, group or history cannot be
 * named like an id of its kind, since actions accept either.
 *
 * **Validators** (`validateHistory`, `validateHistories`, `validateSession`,
 * and one per record) throw a `HistoryModelError` (a TypeError) whose message
 * names the path and the rule: `history.steps["s3"].by.origin must be one of
 * …`. A session file reader says them after "This session file is damaged:".
 *
 * @module app/history/model
 */

import { DOMAIN_IDS, METHOD_DOMAINS } from '../actions/domains.js';
import { ACTION_HOSTS, ACTION_ORIGINS } from '../actions/dispatcher.js';
import { ACTION_READ_INPUTS } from '../actions/catalog.js';
import { isPlainRecord } from '../../utils/exact-record.js';
import { formatCountOf } from '../../utils/format-units.js';
import { plainSentence, quoteName } from '../actions/targets/names.js';
import { lowerFirst } from '../../utils/text-case.js';
import { ELEMENT_SLOT_NAMES } from '../../data/anndata/element-slots.js';
import { geneAxisOfElement } from '../../data/anndata/var-axes.js';
import { HIGHLIGHT_PREFIX } from '../../data/anndata/reserved-names.js';
import { valuesName } from '../../data/kept/computed-format.js';
import { RESULT_CODE_PATTERN } from '../../data/kept/result-code.js';

/** The version of the description (`historyModelDocument`); bumped with any change to it. */
const HISTORY_MODEL_VERSION = 7;

/** Id forms. A history id is `t-` and a lower-case UUID (`createOpaqueId`). */
export const HISTORY_ID_PATTERNS = Object.freeze({
  history: /^t-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  step: /^s(0|[1-9][0-9]*)$/,
  branch: /^b(0|[1-9][0-9]*)$/,
  group: /^g(0|[1-9][0-9]*)$/,
  note: /^n(0|[1-9][0-9]*)$/,
  journal: /^j(0|[1-9][0-9]*)$/,
});
const ID_EXAMPLES = Object.freeze({
  history: 't-0b7c6f0e-3c1a-4a52-9d1e-5f2b8c4a7e10', step: 's12', branch: 'b3', group: 'g1', note: 'n4', journal: 'j2',
});

/** The root step of every history, the branch that first holds it, and that branch's name. */
export const ROOT_STEP_ID = 's0';
export const FIRST_BRANCH_ID = 'b0';
export const FIRST_BRANCH_NAME = 'Main';

/** A value's content hash (`value-pool.js`): SHA-256, lower-case hex. */
const VALUE_HASH_PATTERN = /^[0-9a-f]{64}$/;

/** The type of the step the history keeps for a change made outside an action. */
export const OUTSIDE_CHANGE_TYPE = 'history.outside-change';

/**
 * What a step is: the history's `root` (no action), an `action` of the
 * catalog, a change made `outside` an action (`OUTSIDE_CHANGE_TYPE`), or a
 * `squashed` step (no action of its own: the net change of several, `Squash`).
 */
export const STEP_KINDS = Object.freeze(['root', 'action', 'outside', 'squashed']);

/**
 * Why a squashed step was made (`Squash.cause`): recording was `paused` (the
 * changes made meanwhile, added on resuming or before the history moved);
 * consecutive `steps` were squashed into one (Merge into one step, a group or
 * a turn squashed); the history was `clear`ed keeping the state (the path
 * from the root to the head, on the branch "Fresh start"); or a state was
 * `share`d without its history (Current state).
 */
export const SQUASH_CAUSES = Object.freeze(['paused', 'steps', 'clear', 'share']);

/** The branch "Clear history, keep the state" makes. */
export const FRESH_START_BRANCH_NAME = 'Fresh start';

/**
 * Who a step, a note or a turn is by. The dispatcher's origins, and
 * `outside`: a change made outside an action, whose author is not known
 * (written only by the history itself).
 */
export const BY_ORIGINS = Object.freeze([...ACTION_ORIGINS, 'outside']);

export const STEP_STATUSES = Object.freeze(['applied', 'unapplicable']);

/**
 * What a history started from: the dataset as opened (its first history's
 * root values), what was shown, a replay of recorded steps, or a session
 * file loaded beside the person's own histories.
 */
export const HISTORY_START_KINDS = Object.freeze(['opened', 'shown', 'replay', 'import']);

/** The root step's label for each start. */
const ROOT_LABELS = Object.freeze({
  opened: 'Opened',
  shown: 'Started from the state shown',
  replay: 'Started a replay',
  import: 'Loaded from a session file',
});

/**
 * What became of one step of a replay: applied and recorded; applied and
 * changing nothing here (no step); not applied, kept flagged with the reason;
 * skipped (a change made outside the recorded steps names no action);
 * stopped before it was reached.
 */
export const REPLAY_OUTCOMES = Object.freeze(['applied', 'unchanged', 'unmatched', 'skipped', 'stopped']);

/** What a name a replayed step gave and nothing here resolves can be (`ReplayEntry.missing`). */
export const REPLAY_MISSING_KINDS = Object.freeze(['field', 'category', 'gene']);

/**
 * The structural edits the journal keeps, each named by its action without
 * `history.` (`branch.delete` is `history.branch.delete`). `turn.undo` is
 * kept only when it deletes the turn's own steps; `journal.undo` is a
 * restore, itself undoable. `load` is a history loaded beside the others
 * from a file (a session file, Load): it records no change of its own, and
 * undoing it removes the history to Recently deleted (`remove`).
 */
export const JOURNAL_OPS = Object.freeze([
  'step.delete', 'branch.delete', 'branch.rename', 'branch.archive', 'branch.set-main', 'branch.lock',
  'group.create', 'group.rename', 'group.extend', 'group.remove', 'squash', 'clear',
  'note.add', 'note.edit', 'note.remove', 'bookmark.set', 'rename', 'remove',
  'turn.undo', 'journal.undo', 'load',
]);

/** The history fields a journal entry may put back. */
export const HISTORY_PATCH_FIELDS = Object.freeze(['name', 'headId', 'activeBranch', 'mainBranch', 'notes', 'removed']);

/** The branch color slots (`--history-lane-0` … `--history-lane-7`); a branch keeps its slot. */
export const HISTORY_LANE_COUNT = 8;

/**
 * What a Share or a Save chose (`Scope`). `content`: the
 * `history` (the histories and branches chosen, with every value), the
 * current `state` only (one history: the root and one squashed step), or the
 * `steps` only (a replay plan: no values, no cells). `results`: analysis
 * results, and the values of the computed results a person asked for (a
 * clustering, an embedding), `include`d, or left out to `recompute` on open
 * from their recorded provenance. `intermediates`: the values of what was
 * computed on the way to those (a neighbor graph), likewise. `library`: the
 * person's own library files its steps name, with their content
 * (`include`), or by name alone.
 */
export const SHARE_CONTENTS = Object.freeze(['history', 'state', 'steps']);
/** The other file `history.share` writes: the view a catalog opens the dataset in (`session/published-default.js`), no share of a history. */
export const STARTING_VIEW = 'starting-view';
export const SHARE_RESULTS = Object.freeze(['include', 'recompute']);
export const SHARE_INTERMEDIATES = Object.freeze(['recompute', 'include']);
export const SHARE_LIBRARY = Object.freeze(['include', 'leave-out']);
/** What an element of a computed result is to the person: asked for (`final`), or made on the way (`intermediate`). */
const COMPUTED_ELEMENT_ROLES = Object.freeze(['final', 'intermediate']);
export const SHARE_TIMES = Object.freeze(['exact', 'dates', 'none']);
export const SHARE_SOURCES = Object.freeze(['full', 'name']);

/**
 * Rows of an apply plan (Python, R and the browser's AnnData copy plan alike).
 * `computed`: one element of a computed result (a column, an embedding, a
 * graph, an `uns` record), written as its structure says.
 * `column-colors`: a dataset column the session recolored, written with the
 * colors it is shown in (`uns['<column>_colors']`).
 * `analysis-result`: one analysis result written in `uns` (a Marker genes
 * result as scanpy keeps it, `rank_genes_groups`; an Enrichment result as
 * `enrichment`), recorded in `uns['cellucid']['analyses']`
 * (`AppliedAnalysis`).
 */
export const APPLY_ROW_KINDS = Object.freeze([
  'computed', 'user-field', 'highlight', 'column-renamed', 'categories-renamed', 'categories-merged', 'categories-ordered', 'field-deleted',
  'gene-set', 'column-colors', 'analysis-result', 'presentation',
]);
/** The analysis results an apply or a copy writes in `uns` (`AppliedAnalysis.kind`; `app/analysis/shared/analysis-records.js`): Marker genes as scanpy keeps them, Enrichment as a table. */
const APPLIED_ANALYSIS_KINDS = Object.freeze(['markers', 'enrichment']);
/**
 * What an apply plan does with a row. `remove` is a save into a Zarr folder's
 * alone (`app/history/exports/anndata-copy.js`, its in-place mode): an element
 * an earlier save into the folder wrote, which the state no longer holds. The
 * packages never plan it.
 */
export const APPLY_ROW_STATUSES = Object.freeze(['write', 'replace', 'unchanged', 'remove', 'not-applied']);
const APPLY_PACKAGES = Object.freeze(['python', 'r', 'web']);

/**
 * A history record, file or patch that breaks the history model: `code`
 * names the rule (`history-id-twice`, `history-step-parent-order`, …), the
 * same whatever the words, and is what a test of the rule asserts. A
 * `TypeError`, as every check of the code's own contracts is
 * (`utils/errors.js` `isInternalFailure`).
 */
export class HistoryModelError extends TypeError {
  /**
   * @param {string} code - The rule broken
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'HistoryModelError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new HistoryModelError(code, message);
}

/** The number of an id (`s12` → 12). */
export function idNumber(id) {
  return Number(id.slice(1));
}

/** Whether a step only arranged the page (a row of Analysis opened, a panel docked): it changed the `layout` domain alone. */
export function onlyArranged(step) {
  return step.touches.length > 0 && step.touches.every(domain => domain === 'layout');
}

/**
 * A step as a person reads it named, wherever it is named to them (the State
 * panel's timeline, a chat's figure card, the connector's view card, a
 * transcript): "step 12", the root "the opening".
 * @param {string} id
 */
export function stepName(id) {
  return id === ROOT_STEP_ID ? 'the opening' : `step ${idNumber(id)}`;
}

/**
 * A step named in a sentence to a person: its number and its label, "step 12
 * (“Hid alpha”)". The rows of the graph show labels and no numbers, so the
 * number alone names nothing that can be found by eye.
 * @param {{id: string, label: string}} step
 * @param {(label: string) => string} [quote] - how the label is quoted, for a sentence that quotes names its own way
 */
export function stepInWords(step, quote = label => `“${label}”`) {
  return step.id === ROOT_STEP_ID ? stepName(step.id) : `${stepName(step.id)} (${quote(step.label)})`;
}

/** The next id of a kind from a history's counter (`nextStep` 4 → `s4`). */
export function idOf(kind, number) {
  const prefix = { step: 's', branch: 'b', group: 'g', note: 'n', journal: 'j' }[kind];
  if (prefix === undefined || !Number.isSafeInteger(number) || number < 0) {
    fail('history-id-form', `An id is a step, branch, group, note or journal number, not ${kind} ${number}`);
  }
  return `${prefix}${number}`;
}

/** A branch's color slot from its number. */
export function laneOf(branchId) {
  return idNumber(branchId) % HISTORY_LANE_COUNT;
}

// ---------------------------------------------------------------------------
// Names

/**
 * White space in a name, as code points: trimmed from both ends, and each run
 * inside becomes one space. The same set as JavaScript's `\s`, spelled out so
 * Python and R match it exactly.
 */
const NAME_WHITE_SPACE = Object.freeze([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005,
  0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
]);
const WHITE_CLASS = NAME_WHITE_SPACE.map(code => `\\u{${code.toString(16)}}`).join('');
const WHITE_RUN = new RegExp(`[${WHITE_CLASS}]+`, 'gu');
const WHITE_EDGES = new RegExp(`^[${WHITE_CLASS}]+|[${WHITE_CLASS}]+$`, 'gu');
/** Control characters (C0 and C1) a name may not hold once its white space is folded. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/**
 * A name in its stored form: NFC, white space trimmed, each inner run of
 * white space one space. Empty when nothing is left.
 * @param {string} text
 */
export function normalizeName(text) {
  if (typeof text !== 'string') fail('history-name-text', 'A name is text');
  return text.normalize('NFC').replace(WHITE_EDGES, '').replace(WHITE_RUN, ' ');
}

/**
 * A name's key, what uniqueness compares: its stored form lower-cased with
 * the Unicode default mapping (JavaScript `toLowerCase`, Python `str.lower`),
 * then NFC.
 * @param {string} text
 */
export function nameKey(text) {
  return normalizeName(text).toLowerCase().normalize('NFC');
}

/** Names that would read as an id of their kind, so a reference could mean either. */
const ID_LIKE = Object.freeze({
  branch: HISTORY_ID_PATTERNS.branch,
  group: HISTORY_ID_PATTERNS.group,
  history: HISTORY_ID_PATTERNS.history,
  bookmark: null,
});

/**
 * Why `text` cannot name a `kind` ('branch', 'group', 'history', 'bookmark'),
 * or null. Uniqueness is the caller's (it knows the other names).
 * @param {'branch'|'group'|'history'|'bookmark'} kind
 * @param {string} text
 */
export function nameProblem(kind, text) {
  if (!Object.hasOwn(ID_LIKE, kind)) fail('history-name-kind', `There is no kind of name "${kind}"`);
  const name = normalizeName(text);
  if (name.length === 0) return HISTORY_SENTENCES.nameEmpty({ kind });
  if (CONTROL.test(name)) return HISTORY_SENTENCES.nameControl({ kind });
  if (ID_LIKE[kind]?.test(nameKey(name))) return HISTORY_SENTENCES.nameLikeId({ kind, name });
  return null;
}

// ---------------------------------------------------------------------------
// A step's sentence

/** Words that name a view already ("Selected View 2", "the live view"): such a text is not told which views again. */
export const NAMES_A_VIEW = /\bView \d+\b|\blive view\b/;

/**
 * A step's sentence (`Step.sentence`) from its action's (`sentence` in the
 * catalog): followed by the views it changed of several, unless it names a
 * view already ("Colored by gene Sox9 in View 2"), and by the action that
 * required it ("…, for Compute Leiden").
 *
 * @param {string} sentence - The action's sentence
 * @param {string[]} views - The views it changed (`changedViews`), none when it changed every one
 * @param {string|null} purpose - The title of the action that required it, or null
 * @returns {string}
 */
export function stepSentence(sentence, views, purpose) {
  const where = views.length === 0 || NAMES_A_VIEW.test(sentence) ? ''
    : ` in ${views.length === 1 ? views[0] : `${views.slice(0, -1).join(', ')} and ${views.at(-1)}`}`;
  return `${sentence}${where}${purpose === null ? '' : `, for ${purpose}`}`;
}

// ---------------------------------------------------------------------------
// Category labels

/**
 * How an apply names a category of a column (`x-categoryLabels`): by its
 * label's text, as the viewer shows it and a session records it. A rename, a
 * merge or a recolor of a session finds the category of the column whose
 * label reads the same, whether the column holds it as text, as a number or
 * as a flag (an R factor's levels are text; anndata's integer categories are
 * numbers; a session records a category as the dataset it was made on held
 * it). Each reads so here, in cellucid-python and in cellucid-r.
 */
const CATEGORY_LABEL_RULE = Object.freeze({
  rule: 'A category of a column is named by its label\'s text, as the viewer shows it and a session records it: a '
    + 'rename, a merge or a recolor names the category whose label reads the same, whether the column holds it as '
    + 'text, a number or a flag. Two categories whose labels read alike are one name: a rename takes both, and '
    + 'merges them in the place of the first. A relabeled column is written with text categories.',
  text: 'Text is itself; a flag is "true" or "false"; an integer of an integer type is its decimal digits; any '
    + 'other number is the shortest decimal text that reads back as the same double, as JavaScript writes it '
    + '(Number::toString: no ".0" on a whole number, an exponent from 1e21 up and below 1e-6, "e-7" not "e-07"). '
    + 'A 64-bit integer past 2^53 is read as its exact decimal text, so it is that text.',
});

/** The values `x-categoryLabels` shows the text of: each kind of label and every edge of a number's text. */
const CATEGORY_LABEL_EXAMPLES = Object.freeze([
  'B cell', '01', '2', '', 'Café', true, false, 0, 2, -3, 1.5, 0.1, 0.30000000000000004, 100, 1e-6, 1e-7, 1.5e-7,
  123456789.125, 1e20, 1e21, 1.5e21, 9007199254740991, 2 ** 53, 5e-324, 1.7976931348623157e308,
]);

/**
 * A category label's text, the one way an apply names a category
 * (`CATEGORY_LABEL_RULE`): JavaScript's `String` of the label (a 64-bit
 * integer read as a `BigInt` is its decimal digits).
 *
 * @param {string|number|boolean|bigint} value
 * @returns {string}
 */
export function categoryLabelText(value) {
  return typeof value === 'string' ? value : String(value);
}

// ---------------------------------------------------------------------------
// Highlight columns

/**
 * How every writer names a highlight group's obs column
 * (`x-highlightColumns`): a copy and an apply (here, in cellucid-python and
 * in cellucid-r), the cell exports, and a pull of each package. One name,
 * readable and told apart by its page, so a group read back through any of
 * them lands in one column.
 */
const HIGHLIGHT_COLUMN_RULE = Object.freeze({
  rule: `A highlight group is the obs column ${HIGHLIGHT_PREFIX}<page>__<group>: <page> is its page's name and `
    + '<group> its label, each written with every run of characters other than ASCII letters and digits as one '
    + 'underscore and none at either end; a part left empty is the page\'s id, or the group\'s. A name an earlier '
    + 'group of the same write took is <name>_2, <name>_3 and on, the first not taken, in the order the groups '
    + 'are written (page by page, each page\'s groups in its order).',
});

/** The groups `x-highlightColumns` names: `[page, page id, label, group id]` each, and every edge of a part. */
const HIGHLIGHT_COLUMN_EXAMPLES = Object.freeze([
  ['QC', 'page_1', 'Doublets', 'highlight_1'],
  ['Types', 'page_2', 'cell_type: T cell', 'highlight_2'],
  ['  Late  stage ', 'page_3', '--B/plasma--', 'highlight_3'],
  ['Café', 'page_4', 'Ünïcode → ok', 'highlight_4'],
  ['—', 'page_5', '***', 'highlight_5'],
  ['', 'page_6', '', 'highlight_6'],
]);

const NOT_A_WORD = /[^A-Za-z0-9]+/g;

/**
 * A name as part of a column name (`HIGHLIGHT_COLUMN_RULE`): each run of
 * characters other than ASCII letters and digits one underscore, none at
 * either end; `identifier` when nothing is left. A gene set's var column
 * is made of it too (`exports/anndata-copy.js` `geneSetColumns`).
 *
 * @param {string} text
 * @param {string} identifier
 * @returns {string}
 */
export function columnNamePart(text, identifier) {
  const part = text.replace(NOT_A_WORD, '_').replace(/^_+|_+$/g, '');
  return part === '' ? identifier : part;
}

/**
 * `name`, or `name_2`, `name_3`… -- the first not in `taken` -- added to
 * `taken`: a column the same write named already (`HIGHLIGHT_COLUMN_RULE`).
 *
 * @param {string} name
 * @param {Set<string>} taken
 * @returns {string}
 */
export function uniqueColumnName(name, taken) {
  let candidate = name;
  for (let number = 2; taken.has(candidate); number++) candidate = `${name}_${number}`;
  taken.add(candidate);
  return candidate;
}

/**
 * A highlight group's obs column before a write makes it unique
 * (`HIGHLIGHT_COLUMN_RULE`): `cellucid_highlight__<page>__<group>`.
 *
 * @param {string} page - Its page's name
 * @param {string} pageId
 * @param {string} label - The group's label
 * @param {string} groupId
 * @returns {string}
 */
export function highlightColumn(page, pageId, label, groupId) {
  return `${HIGHLIGHT_PREFIX}${columnNamePart(page, pageId)}__${columnNamePart(label, groupId)}`;
}

// ---------------------------------------------------------------------------
// The order the work was computed in

/**
 * The order of a path's steps for all that describes the work or does it
 * again (`x-stepOrder`): the methods text, the pseudocode, the report, a
 * script, a replay, a verify, what an agent is told. Long work lands after
 * what a person did meanwhile, and its step stays where it landed (undo, the
 * timeline); said or done again there, it would read what was changed since
 * it began. Each orders so here, in cellucid-python and in cellucid-r.
 */
const STEP_ORDER_RULE = Object.freeze({
  rule: 'Steps stand in the order they were recorded, but for a step with readAt: it stands right after the last step of the '
    + 'path numbered no higher than readAt (ahead of all when there is none), and several there in the order they were recorded. '
    + 'It stands no earlier than after the last squashed step or outside change recorded before it that changed a domain it '
    + 'changes: these put the whole value of a domain back.',
});

/**
 * Paths, each step `[id, readAt, kind, touches]`, and the order of their
 * steps (`STEP_ORDER_RULE`): a step that read where it landed; one a
 * change came before; two long runs that overlap; one whose input landed
 * while another ran; one whose readAt was deleted since, or is before the
 * path; and one a squashed step keeps after it.
 */
const STEP_ORDER_EXAMPLES = Object.freeze([
  [[['s0', null, 'root', []], ['s1', null, 'action', ['filters']], ['s2', 's1', 'action', ['computed']]], ['s0', 's1', 's2']],
  [[['s0', null, 'root', []], ['s1', null, 'action', ['filters']], ['s2', null, 'action', ['field-overlays']], ['s3', 's1', 'action', ['analysis']]], ['s0', 's1', 's3', 's2']],
  [[['s0', null, 'root', []], ['s1', null, 'action', ['filters']], ['s2', 's1', 'action', ['computed']], ['s3', 's1', 'action', ['computed']], ['s4', null, 'action', ['coloring']]], ['s0', 's1', 's3', 's2', 's4']],
  [[['s0', null, 'root', []], ['s1', null, 'action', ['filters']], ['s2', 's1', 'action', ['computed']], ['s3', 's0', 'action', ['analysis']], ['s4', 's2', 'action', ['analysis']]], ['s0', 's3', 's1', 's2', 's4']],
  [[['s0', null, 'root', []], ['s1', null, 'action', ['filters']], ['s4', null, 'action', ['field-overlays']], ['s5', 's3', 'action', ['analysis']]], ['s0', 's1', 's5', 's4']],
  [[['s7', null, 'action', ['filters']], ['s8', 's5', 'action', ['analysis']], ['s9', 's4', 'action', ['analysis']]], ['s8', 's9', 's7']],
  [[['s0', null, 'root', []], ['s1', null, 'squashed', ['filters', 'analysis']], ['s2', null, 'action', ['filters']], ['s3', 's0', 'action', ['analysis']], ['s4', 's0', 'action', ['computed']]], ['s0', 's4', 's1', 's3', 's2']],
]);

/**
 * `path` (steps of one branch in the order they were recorded, from the root
 * or from any step of it) in the order the work was computed
 * (`STEP_ORDER_RULE`).
 *
 * @template {{id: string, kind: string, readAt: string|null, touches: string[]}} S
 * @param {readonly S[]} path
 * @returns {S[]}
 */
export function asComputed(path) {
  const placed = path.map((step, index) => {
    let after = index - 1;
    if (step.readAt !== null) {
      const read = idNumber(step.readAt);
      const holds = before => before.kind !== 'action' && before.touches.some(domain => step.touches.includes(domain));
      while (after >= 0 && idNumber(path[after].id) > read && !holds(path[after])) after--;
    }
    return { step, index, after, moved: after < index - 1 };
  });
  return placed.sort((a, b) => a.after - b.after || Number(b.moved) - Number(a.moved) || a.index - b.index).map(({ step }) => step);
}

// ---------------------------------------------------------------------------
// The same numbers

/**
 * When an apply finds the values it would write held already (`x-sameNumbers`),
 * so a row is `unchanged`: a number held at another width is the same
 * number. An R object holds every float as a double and every integer at
 * one width, so what an R apply wrote reads back at that width. Each
 * compares so here, in cellucid-python and in cellucid-r.
 */
const SAME_NUMBERS_RULE = Object.freeze({
  rule: 'Two lists of numbers are the same when they are of one kind and hold the same values, in order, at any '
    + 'width: floats (float32, float64; NaN the same as NaN), or integers of any width and sign (int8 to int64, '
    + 'uint8 to uint64), compared by value. A float and an integer are never the same, whatever they hold.',
});

/**
 * Pairs of number lists and whether they are the same (`SAME_NUMBERS_RULE`):
 * each width of each kind, a value that only one sign holds, and a kind
 * against the other. Values are JSON numbers, `"NaN"` for NaN.
 */
const SAME_NUMBERS_EXAMPLES = Object.freeze([
  [{ dtype: 'float32', values: [0.5, -2, 'NaN'] }, { dtype: 'float64', values: [0.5, -2, 'NaN'] }, true],
  [{ dtype: 'float32', values: [0.5, 1] }, { dtype: 'float64', values: [0.5, 1.25] }, false],
  [{ dtype: 'int32', values: [1, 2, 3] }, { dtype: 'int64', values: [1, 2, 3] }, true],
  [{ dtype: 'int32', values: [1, 2, 3] }, { dtype: 'uint8', values: [1, 2, 3] }, true],
  [{ dtype: 'int16', values: [0, 7] }, { dtype: 'uint64', values: [0, 7] }, true],
  [{ dtype: 'uint16', values: [65535] }, { dtype: 'int32', values: [65535] }, true],
  [{ dtype: 'int8', values: [-1] }, { dtype: 'int64', values: [-1] }, true],
  [{ dtype: 'int64', values: [3000000000] }, { dtype: 'uint32', values: [3000000000] }, true],
  [{ dtype: 'int8', values: [-1] }, { dtype: 'uint8', values: [255] }, false],
  [{ dtype: 'int64', values: [1, 2] }, { dtype: 'int32', values: [1, 3] }, false],
  [{ dtype: 'int32', values: [1, 2] }, { dtype: 'float64', values: [1, 2] }, false],
  [{ dtype: 'int64', values: [1, 2] }, { dtype: 'float32', values: [1, 2] }, false],
]);

/** A typed array's kind of number: `f` floats, `i` integers of any width and sign (a 64-bit one read as BigInts). */
const numberKind = values => (values instanceof Float32Array || values instanceof Float64Array ? 'f' : 'i');

/**
 * Whether two typed arrays of numbers hold the same numbers
 * (`SAME_NUMBERS_RULE`): of one kind, at any width, value for value (NaN as
 * NaN; a 64-bit integer, read as a BigInt, by its value).
 *
 * @param {ArrayBufferView} a
 * @param {ArrayBufferView} b
 * @returns {boolean}
 */
export function sameNumbers(a, b) {
  const [x, y] = /** @type {Array<ArrayLike<number|bigint>>} */ ([a, b]);
  if (x.length !== y.length || numberKind(a) !== numberKind(b)) return false;
  for (let i = 0; i < x.length; i++) {
    const [p, q] = [x[i], y[i]];
    if (typeof p === typeof q ? p !== q && !(Number.isNaN(p) && Number.isNaN(q)) : BigInt(p) !== BigInt(q)) return false;
  }
  return true;
}

/**
 * `${prefix} ${n}` for the first n from `start` whose key no name in `taken`
 * has: the default names `Branch 4`, `History 2`.
 * @param {string} prefix
 * @param {number} start
 * @param {Iterable<string>} taken - names (any form)
 */
export function defaultName(prefix, start, taken) {
  const keys = new Set([...taken].map(nameKey));
  let n = start;
  while (keys.has(nameKey(`${prefix} ${n}`))) n++;
  return `${prefix} ${n}`;
}

/**
 * `name` itself when free, else `name (suffix)`, `name (suffix 2)`, …: a
 * session's history loaded beside one of the same name ("History 1
 * (shared)"), a branch restored over a name taken since ("X (restored)").
 * @param {string} name
 * @param {string} suffix
 * @param {Iterable<string>} taken
 */
export function suffixedName(name, suffix, taken) {
  const keys = new Set([...taken].map(nameKey));
  if (!keys.has(nameKey(name))) return normalizeName(name);
  let candidate = `${normalizeName(name)} (${suffix})`;
  for (let n = 2; keys.has(nameKey(candidate)); n++) candidate = `${normalizeName(name)} (${suffix} ${n})`;
  return candidate;
}

// ---------------------------------------------------------------------------
// Sentences: the refusals the history's actions give, said once.

function quotedList(items) {
  const quoted = items.map(quoteName);
  return quoted.length <= 1 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

/** Every sentence the history says when it refuses or tells, built from its facts. */
export const HISTORY_SENTENCES = Object.freeze({
  nameEmpty: ({ kind }) => `A ${kind} needs a name.`,
  nameControl: ({ kind }) => `A ${kind} name cannot hold control characters.`,
  nameLikeId: ({ kind, name }) => `A ${kind} cannot be called ${quoteName(name)}: that is the form of a ${kind} id. Choose another name.`,
  /** `where`: what tells the other apart ("from step 2"), or null. */
  nameTaken: ({ kind, name, where = null }) => `A ${kind} is already called ${quoteName(name)}${where === null ? '' : ` (${where})`}; choose another name.`,
  bookmarkTaken: ({ name, step }) => `Step ${idNumber(step)} is already bookmarked ${quoteName(name)}; choose another name.`,
  mainBranch: () => 'Make another branch main first.',
  locked: ({ name }) => `${quoteName(name)} is locked; unlock it first.`,
  lockedStarted: ({ name, started }) => `${quoteName(name)} is locked; your change started ${quoteName(started)}.`,
  /** `from`: the step in words, `stepName` to an agent (its label may be withheld), `stepInWords` to a person. */
  pending: ({ name, from }) => `Next change starts ${quoteName(name)} from ${from}.`,
  moved: ({ name }) => `The person is now on branch ${quoteName(name)}. Ask before continuing there, or call history_branch_switch.`,
  notAuthor: () => 'Notes are edited by their author; add a reply note instead.',
  notRevertible: ({ domains }) => `Later steps also change ${domains.join(', ')}; use Branch without this step.`,
  noBranch: ({ ref, names }) => `There is no branch ${quoteName(ref)}; the branches are ${quotedList(names)}.`,
  noHistory: ({ ref, names }) => `There is no history ${quoteName(ref)}; the histories are ${quotedList(names)}.`,
  // Said to agents and to a notebook's viewer actions (history_get, viewer.history_get(),
  // cellucid_history_get()); the packages' session readers name their own call instead
  // (cellucid-python `History.steps`, cellucid-r `cellucid_steps(history)`).
  noStep: ({ step, history }) => `There is no step ${quoteName(step)} in the history ${quoteName(history)}; history_get lists its steps.`,
  /**
   * A turn the history has no record of: a turn is recorded with its first
   * step (or act outside the state), so one that only read or changed
   * nothing has none. `then`: what that means for the action ("nothing to undo").
   */
  noTurn: ({ turn, history, then }) => `The history ${quoteName(history)} has no record of the turn ${quoteName(turn)}: a turn is recorded with its first step, so one that only read or changed nothing has ${then}; history_summary lists the turns it has.`,
  noGroup: ({ ref, names }) => (names.length === 0
    ? `There is no group ${quoteName(ref)}; the history has no group.`
    : `There is no group ${quoteName(ref)}; the groups are ${quotedList(names)}.`),
  /** A group or a squash over steps that are not one run of one branch's own steps. */
  notConsecutive: ({ from, to }) => `Steps ${idNumber(from)} to ${idNumber(to)} are not consecutive steps of one branch; group or squash a run of one branch's own steps.`,
  /** A group would hold part of a turn: `from`, `to` widened to whole turns. */
  splitsTurn: ({ label, from, to }) => `That would split the turn ${quoteName(label)}; a group holds whole turns: steps ${idNumber(from)} to ${idNumber(to)}.`,
  /** A group is extended to a step it holds already (a turn's later steps join its group, `history.js`). */
  alreadyInGroup: ({ step, name }) => `Step ${idNumber(step)} is in the group ${quoteName(name)} already: a turn's later steps join its group; extend it to a step after it.`,
  /** A step of the range is in another group already (one level of groups). */
  inGroup: ({ step, name }) => `Step ${idNumber(step)} is in the group ${quoteName(name)} already; extend it, or ungroup it first.`,
  /** A squash would cut a group: it stays inside one group or covers whole groups. */
  cutsGroup: ({ name }) => `That would cut the group ${quoteName(name)}; squash inside it, or all of its steps.`,
  /** Branches start inside a range to squash; `upTo`: the last step a squash may reach, or null. */
  forksInside: ({ names, upTo }) => `${names.length === 1 ? `The branch ${quotedList(names)} starts inside` : `${formatCountOf(names.length, 'branch', 'branches')} start inside (${quotedList(names)})`}: group instead${upTo === null ? '' : `, or squash up to step ${idNumber(upTo)}`}.`,
  /** An agent squashes only its own turn's steps. */
  notOwnSteps: () => 'An agent squashes only its own turn\'s steps; ask the person to squash the others.',
});

/**
 * The label of a squashed step, from why it was made and the domains it
 * changes (each by its name, "Colors"): "While paused: Colors, Filters",
 * "Merged 6 steps: Camera", "Fresh start: Fields and labels, Highlights",
 * "Shared state".
 * @param {{cause: string, count: number|null, domains: string[]}} facts - `domains`: names, in domain order
 */
export function squashedLabel({ cause, count, domains }) {
  const listed = domains.length === 0 ? 'nothing changed' : domains.join(', ');
  switch (cause) {
    case 'paused': return `While paused: ${listed}`;
    case 'steps': return `Merged ${formatCountOf(count, 'step')}: ${listed}`;
    case 'clear': return `Fresh start: ${listed}`;
    case 'share': return 'Shared state';
    default: return fail('history-squash-cause', `A squashed step is made for one of ${SQUASH_CAUSES.join(', ')}, not ${cause}`);
  }
}

// ---------------------------------------------------------------------------
// Field specs: one table the validators check and the document describes.

const T = Object.freeze({
  text: Object.freeze({ type: 'text' }),
  string: Object.freeze({ type: 'string' }),
  name: Object.freeze({ type: 'name' }),
  time: Object.freeze({ type: 'time' }),
  boolean: Object.freeze({ type: 'boolean' }),
  hash: Object.freeze({ type: 'hash' }),
  json: Object.freeze({ type: 'json' }),
  object: Object.freeze({ type: 'object' }),
  resultCode: Object.freeze({ type: 'string', pattern: RESULT_CODE_PATTERN }),
  cellDigest: Object.freeze({ type: 'string', pattern: /^[0-9a-f]{16}$/ }),
});
const id = kind => Object.freeze({ type: 'id', kind });
const integer = (minimum, maximum = null) => Object.freeze({ type: 'integer', minimum, maximum });
const number = minimum => Object.freeze({ type: 'number', minimum });
const oneOf = values => Object.freeze({ type: 'enum', values });
const list = item => Object.freeze({ type: 'array', item });
const pair = (first, second) => Object.freeze({ type: 'pair', items: Object.freeze([first, second]) });
const record = name => Object.freeze({ type: 'record', name });
const nullable = spec => Object.freeze({ ...spec, nullable: true });
const optional = spec => Object.freeze({ ...spec, optional: true });
/** `spec` with its description (what the document and the reading models say of the field). */
const about = (spec, description) => Object.freeze({ ...spec, description });

const DOMAIN_HASHES = Object.freeze(Object.fromEntries(DOMAIN_IDS.map(domain => [
  domain, about(optional(T.hash), `The value hash of "${domain}".`),
])));

/**
 * Every record: its description and fields, in the order a reader lists them.
 * @type {Record<string, {description: string, fields: Record<string, object>}>}
 */
const RECORDS = {
  By: {
    description: 'Who acted: a person, an agent for them, a notebook, a replay, a session, the opening, or a change made outside an action.',
    fields: {
      origin: about(oneOf(BY_ORIGINS), 'Who acted.'),
      agent: about(nullable(T.text), 'The agent (Claude, ChatGPT, …) when the origin is agent.'),
      model: about(nullable(T.text), 'The agent\'s model when known, by its provider\'s id.'),
      host: about(nullable(oneOf(ACTION_HOSTS)), 'The notebook language when the origin is host.'),
      person: about(nullable(T.text), 'The person\'s display name, only when they chose to record it.'),
      turn: about(nullable(T.text), 'The agent or notebook turn it belongs to.'),
    },
  },
  Note: {
    description: 'A note on a step, a branch, a turn or the history: history metadata, never part of a step\'s identity.',
    fields: {
      id: about(id('note'), 'n<n>, unique in its history.'),
      text: about(T.text, 'Markdown subset: emphasis, inline code, http(s) links; rendered without HTML.'),
      by: about(record('By'), 'Its author.'),
      at: about(T.time, 'When it was written.'),
      editedAt: about(T.time, 'When it was last edited, or null.'),
      fromReply: about(T.boolean, 'Written for an agent from the first sentence of its final reply (a turn summary it did not write).'),
    },
  },
  Branch: {
    description: 'A line of steps with a unique name, from its fork step to its tip.',
    fields: {
      id: about(id('branch'), 'b<n>, never reused in its history.'),
      name: about(T.name, 'Unique in its history (by its key).'),
      base: about(nullable(id('step')), 'The step it forks from; null for the branch that holds the root.'),
      tip: about(id('step'), 'Its last step, one of its own.'),
      createdAt: about(T.time, 'When its first step was made.'),
      by: about(record('By'), 'Who made it.'),
      lane: about(integer(0, HISTORY_LANE_COUNT - 1), 'Its color slot (--history-lane-<lane>).'),
      locked: about(T.boolean, 'No new step, rename, delete or compaction until unlocked.'),
      archived: about(T.boolean, 'Hidden from the graph and the pickers; kept.'),
      notes: about(list(record('Note')), 'Its notes, oldest first.'),
    },
  },
  Group: {
    description: 'A named folder over consecutive steps of one branch (metadata only): each of its steps names it (Step.group).',
    fields: {
      id: about(id('group'), 'g<n>, never reused in its history.'),
      name: about(T.name, 'Unique in its history (by its key).'),
      createdAt: about(T.time, 'When it was made.'),
      by: about(record('By'), 'Who made it.'),
      asOne: about(optional(T.boolean), 'True when one press did its steps: Undo and Redo take them together. Left out of any other group, whose steps go one by one.'),
      notes: about(list(record('Note')), 'Its notes, oldest first.'),
    },
  },
  Squash: {
    description: 'What a squashed step stands for: why it was made and from what.',
    fields: {
      cause: about(oneOf(SQUASH_CAUSES), 'paused (changes made while recording was paused), steps (consecutive steps merged into one), clear (the history cleared, the state kept) or share (a state shared without its history).'),
      count: about(nullable(integer(1)), 'How many steps it replaced; null for paused (no step was recorded) and share (left out).'),
      by: about(list(record('By')), 'Everyone who acted in what it replaced, in the order they first acted; empty for share.'),
      carried: about(record('Carried'), 'What the steps it replaced carried that it keeps: their notes (now its own) and bookmarks.'),
    },
  },
  Carried: {
    description: 'The notes and bookmarks of the steps a squash replaced, kept by the squashed step.',
    fields: {
      notes: about(list(id('note')), 'Its notes that were on the steps it replaced, the last one\'s included, each once (they keep their ids).'),
      bookmarks: about(list(T.name), 'The bookmarks of the steps it replaced: jumping to one shows this step.'),
    },
  },
  Pause: {
    description: 'A history\'s recording, paused: since when, who acted, and what differs from its head.',
    fields: {
      at: about(T.time, 'When recording was paused.'),
      by: about(list(record('By')), 'Who paused it, then everyone who acted while it was paused, each once.'),
      draft: about(nullable(record('DomainValues')), 'The value hash of each domain that differs from the head (this browser\'s autosave keeps it, so a crash loses nothing; its values are referenced, never pruned); null in a file, which squashes it first, and when nothing differs.'),
    },
  },
  Membership: {
    description: 'Which steps a group held: a run of consecutive steps of one branch, from its first to its last.',
    fields: {
      group: about(id('group'), 'The group.'),
      from: about(id('step'), 'Its first step.'),
      to: about(id('step'), 'Its last step (from itself for one step).'),
    },
  },
  DomainValues: {
    description: 'The value hash of each state domain a step changed (or, for the root, of every domain).',
    fields: DOMAIN_HASHES,
  },
  BranchTip: {
    description: 'Another branch\'s last step, an input a kept view of a branch reads.',
    fields: {
      history: about(id('history'), 'The history of the branch.'),
      branch: about(id('branch'), 'The branch.'),
      tip: about(id('step'), 'Its tip when the step was recorded.'),
    },
  },
  Reads: {
    description: 'What a step\'s result depends on, as recorded: the value hash of each state domain its action reads, and another branch\'s tip for a view of a branch.',
    fields: {
      ...DOMAIN_HASHES,
      history: about(optional(record('BranchTip')), 'The branch a kept view of a branch shows.'),
    },
  },
  DatasetName: {
    description: 'A dataset as a link names it.',
    fields: {
      id: about(nullable(T.text), 'Its identity id.'),
      name: about(nullable(T.text), 'Its name.'),
    },
  },
  ReplayOf: {
    description: 'The recorded step a replayed step was made from.',
    fields: {
      history: about(id('history'), 'Its history.'),
      step: about(id('step'), 'Its step.'),
      dataset: about(record('DatasetName'), 'The dataset it was recorded on.'),
    },
  },
  Step: {
    description: 'One action as recorded, or the root (which records none).',
    fields: {
      id: about(id('step'), 's<n>, greater than its parent\'s; the root is s0.'),
      parent: about(nullable(id('step')), 'The step it was made after; null for the root.'),
      children: about(list(id('step')), 'The steps made after it, oldest first.'),
      branch: about(id('branch'), 'The branch it was made on.'),
      kind: about(oneOf(STEP_KINDS), 'root, action, outside (a change made outside an action) or squashed (several merged into one, or what changed while paused).'),
      type: about(nullable(T.text), 'The action (history.outside-change for a change made outside one); null for the root and a squashed step.'),
      params: about(nullable(T.object), 'The action\'s parameters, by name (cells by original position); null for the root and a squashed step.'),
      v: about(nullable(integer(1)), 'The version of the action\'s parameters it was recorded with (the catalog\'s version); null but for an action.'),
      code: about(nullable(T.text), 'Its pseudocode line as recorded; null for the root, an outside change and a squashed step.'),
      label: about(T.text, 'What it did, in a few words: its history row (the catalog\'s describe).'),
      sentence: about(optional(T.text), 'An action\'s: what it did, as the methods text says it: what was done, on which cells and fields, with which inputs and results (the catalog\'s sentence), then the views it changed ("in View 2") and the action that required it (", for Compute Leiden"). Left out of the root, an outside change and a squashed step.'),
      by: about(record('By'), 'Who took it.'),
      at: about(T.time, 'When it was made (the first change, when several merged).'),
      until: about(T.time, 'Its last merged change (equal to at when one).'),
      merged: about(integer(1), 'How many changes it holds (a drag, a gesture).'),
      ms: about(nullable(number(0)), 'How long its action took; null when not measured.'),
      touches: about(list(oneOf(DOMAIN_IDS)), 'The state domains it changed, in domain order.'),
      views: about(optional(list(T.text)), 'An action\'s: the views it changed, as the Compare views list numbered them then ("View 2"), when several were open and it changed some of them, not all, and its label names none; empty otherwise. Its row shows them beside its label; its sentence names them with their labels. Left out of the root, an outside change and a squashed step.'),
      before: about(record('DomainValues'), 'Each touched domain\'s value hash before it.'),
      after: about(record('DomainValues'), 'Each touched domain\'s value hash after it (the root: every domain).'),
      reads: about(record('Reads'), 'Each input its action declares (reads), as it was when it was recorded.'),
      readAt: about(nullable(id('step')), 'A step whose result was prepared before it landed (a computation, an analysis): the last step on its path whose state held everything it read. Null for every other step, and when no state of its path held it. What describes the work or does it again takes the step there (x-stepOrder).'),
      status: about(oneOf(STEP_STATUSES), 'Whether it still applies.'),
      reason: about(nullable(T.text), 'The system\'s sentence: why it no longer applies, or why it changes nothing.'),
      outcome: about(nullable(T.object), 'What its action answered: counts, names, ids (never cells).'),
      coalesceKey: about(nullable(T.text), 'What a following change must share to merge into it.'),
      replayOf: about(nullable(record('ReplayOf')), 'The recorded step it replays.'),
      squashed: about(nullable(record('Squash')), 'What a squashed step stands for; null for every other kind.'),
      notes: about(list(record('Note')), 'Its notes, oldest first.'),
      bookmark: about(nullable(T.name), 'Its bookmark, unique in its history.'),
      group: about(nullable(id('group')), 'The group it is in, or null.'),
    },
  },
  OutsideAct: {
    description: 'What a turn did outside the state that no undo takes back (a vote published, a file written): no step records it.',
    fields: {
      type: about(T.text, 'The action (annotation.publish, figure.export, …).'),
      label: about(T.text, 'What it did, as its step would be labeled.'),
      at: about(T.time, 'When it was done.'),
    },
  },
  Turn: {
    description: 'One agent or notebook turn: its steps undo together; what it did outside the state stays done.',
    fields: {
      id: about(T.text, 'The turn id the dispatch carried.'),
      by: about(record('By'), 'The agent or notebook (by.turn is this id).'),
      label: about(T.text, 'What it was asked to do, in a few words.'),
      conversation: about(nullable(T.text), 'Its conversation, when a chat holds it.'),
      message: about(nullable(T.text), 'The message that acted.'),
      startedAt: about(T.time, 'Its first step.'),
      endedAt: about(T.time, 'Its last step.'),
      branch: about(id('branch'), 'The branch it acts on (where it started, or where it switched to).'),
      notes: about(list(record('Note')), 'Its notes; the first is its summary.'),
      outside: about(list(record('OutsideAct')), 'What it did outside the state, which Undo turn does not take back, oldest first.'),
    },
  },
  HistoryPatch: {
    description: 'History fields a journal entry replaced.',
    fields: {
      name: about(optional(T.name), 'The history\'s name.'),
      headId: about(optional(id('step')), 'The step shown.'),
      activeBranch: about(optional(id('branch')), 'The active branch.'),
      mainBranch: about(optional(id('branch')), 'The main branch.'),
      notes: about(optional(list(record('Note'))), 'The history\'s notes.'),
      removed: about(optional(nullable(record('Removal'))), 'Whether it was removed.'),
    },
  },
  Patch: {
    description: 'The exact records an edit replaced or removed (before) or made (after), by id: in before only, it removed them; in after only, it made them.',
    fields: {
      steps: about(list(record('Step')), 'Steps.'),
      branches: about(list(record('Branch')), 'Branches.'),
      groups: about(list(record('Group')), 'Groups.'),
      memberships: about(list(record('Membership')), 'Which steps each group held (a group edit records these, never the member steps).'),
      turns: about(list(record('Turn')), 'Turns.'),
      history: about(record('HistoryPatch'), 'History fields.'),
    },
  },
  JournalEntry: {
    description: 'One structural edit of the history, undoable from Recently deleted or the toast.',
    fields: {
      id: about(id('journal'), 'j<n>, never reused in its history.'),
      op: about(oneOf(JOURNAL_OPS), 'The edit.'),
      at: about(T.time, 'When.'),
      by: about(record('By'), 'Who.'),
      label: about(T.text, 'What it did, in a sentence ("Deleted branch "X" (4 steps)").'),
      before: about(nullable(record('Patch')), 'What it replaced; null once purged.'),
      after: about(nullable(record('Patch')), 'What it made; null once purged.'),
      purged: about(T.boolean, 'Emptied from Recently deleted: it can no longer be undone.'),
    },
  },
  CellOrderEmbedding: {
    description: 'The stored embedding a cell-order digest is over.',
    fields: {
      key: about(T.text, 'Its obsm key.'),
      columns: about(list(integer(0)), 'Its 0-based columns.'),
    },
  },
  CellOrder: {
    description: 'The cell-order digest of a dataset (session-context.js): over an embedding the file stores, or, when the data mapping enables none, over the cells\' obs names.',
    fields: {
      embedding: about(nullable(record('CellOrderEmbedding')), 'The embedding it is over; null: over the obs names.'),
      dimension: about(nullable(integer(1, 3)), 'Its dimension; null: over the obs names.'),
      digest: about(Object.freeze({ type: 'string', pattern: /^[0-9a-f]{16}$/ }), '16 lower-case hex digits.'),
    },
  },
  DatasetIdentity: {
    description: 'The dataset a history is of.',
    fields: {
      id: about(nullable(T.text), 'Its identity id.'),
      name: about(nullable(T.text), 'Its name.'),
      cellOrder: about(nullable(record('CellOrder')), 'Its cell order, when known.'),
    },
  },
  HistoryName: {
    description: 'A history as a link names it.',
    fields: { id: about(id('history'), 'Its id.'), name: about(T.text, 'Its name then.') },
  },
  BranchName: {
    description: 'A branch as a link names it.',
    fields: { id: about(id('branch'), 'Its id.'), name: about(T.text, 'Its name then.') },
  },
  Link: {
    description: 'Where a replayed or loaded history comes from.',
    fields: {
      dataset: about(record('DatasetName'), 'The dataset its steps were recorded on.'),
      history: about(record('HistoryName'), 'The history they come from.'),
      branch: about(nullable(record('BranchName')), 'The branch replayed; null for a loaded history.'),
      step: about(nullable(id('step')), 'The last step replayed; null for a loaded history.'),
      file: about(nullable(T.text), 'The session file\'s name, when it came from one.'),
      saved: about(nullable(T.text), 'The saved state\'s id, when it came from one of this browser.'),
    },
  },
  ReplayEntry: {
    description: 'What became of one step of a replay.',
    fields: {
      source: about(id('step'), 'The step replayed.'),
      label: about(T.text, 'Its label.'),
      outcome: about(oneOf(REPLAY_OUTCOMES), 'What became of it.'),
      step: about(nullable(id('step')), 'The step it became here.'),
      reason: about(nullable(T.text), 'Why it was not applied.'),
      missing: about(nullable(record('ReplayMissing')), 'The name it gave that resolves to nothing here (a field, a category or a gene), so another can be used instead; null otherwise.'),
      note: about(nullable(T.text), 'What to check of a step applied on another dataset: a cell it named, left out; a category it names by a number alone, as clusters are, which are numbered anew there; null otherwise.'),
    },
  },
  ReplayMissing: {
    description: 'A name a replayed step gave that resolves to nothing here.',
    fields: {
      kind: about(oneOf(REPLAY_MISSING_KINDS), 'What it names: field, category or gene.'),
      name: about(T.text, 'The name as the step gave it.'),
      field: about(nullable(T.text), 'For a category, the field it was looked for in; null otherwise.'),
    },
  },
  NameMap: {
    description: 'One name used in place of another.',
    fields: { from: about(T.text, 'The recorded name.'), to: about(T.text, 'The name used here.') },
  },
  CategoryMap: {
    description: 'One category label used in place of another, in a field.',
    fields: {
      field: about(T.text, 'The obs field (its recorded key).'),
      from: about(T.text, 'The recorded label.'),
      to: about(T.text, 'The label used here.'),
    },
  },
  Mapping: {
    description: 'The names a replay used in place of the recorded ones, applied before names resolve.',
    fields: {
      fields: about(list(record('NameMap')), 'obs fields.'),
      categories: about(list(record('CategoryMap')), 'Categories.'),
      genes: about(list(record('NameMap')), 'Genes.'),
    },
  },
  Start: {
    description: 'What a history started from.',
    fields: {
      kind: about(oneOf(HISTORY_START_KINDS), 'opened, shown, replay or import.'),
      from: about(nullable(record('Link')), 'Where its steps come from (replay, import).'),
      report: about(nullable(list(record('ReplayEntry'))), 'The replay\'s report (replay only).'),
      mapping: about(nullable(record('Mapping')), 'The names the replay mapped (replay only).'),
    },
  },
  Removal: {
    description: 'A history in Recently deleted.',
    fields: { at: about(T.time, 'When it was removed.'), by: about(record('By'), 'Who removed it.') },
  },
  History: {
    description: 'One tree of steps on the dataset, with its branches, turns, notes and journal.',
    fields: {
      id: about(id('history'), 't-<uuid>, unique among the dataset\'s histories.'),
      name: about(T.name, 'Unique among the dataset\'s histories that are not removed.'),
      dataset: about(record('DatasetIdentity'), 'The dataset.'),
      createdAt: about(T.time, 'When it started.'),
      by: about(record('By'), 'Who started it (the root step\'s by).'),
      start: about(record('Start'), 'What it started from.'),
      removed: about(nullable(record('Removal')), 'Set while it is in Recently deleted.'),
      rootId: about(id('step'), 'Its root, s0.'),
      headId: about(id('step'), 'The step shown, on the active branch\'s path.'),
      activeBranch: about(id('branch'), 'The branch redo follows and the panel shows.'),
      mainBranch: about(id('branch'), 'What sharing, replay and load default to.'),
      paused: about(nullable(record('Pause')), 'Null while it records; while paused, changes apply without a step, and resuming adds one squashed step for what differs.'),
      branches: about(list(record('Branch')), 'Its branches in id order.'),
      groups: about(list(record('Group')), 'Its groups in id order.'),
      steps: about(list(record('Step')), 'Its steps in id order (parents before children).'),
      turns: about(list(record('Turn')), 'Its turns, in the order they started.'),
      notes: about(list(record('Note')), 'Notes on the history (the first is its abstract).'),
      journal: about(list(record('JournalEntry')), 'Its structural edits in id order.'),
      chats: about(list(pair(T.text, T.json)), 'Conversations kept with it: [conversation id, transcript].'),
      nextStep: about(integer(1), 'The number of its next step.'),
      nextBranch: about(integer(1), 'The number of its next branch.'),
      nextGroup: about(integer(0), 'The number of its next group.'),
      nextNote: about(integer(0), 'The number of its next note.'),
      nextJournal: about(integer(0), 'The number of its next journal entry.'),
    },
  },
  Histories: {
    description: 'Every history of the open dataset.',
    fields: {
      dataset: about(record('DatasetIdentity'), 'The dataset.'),
      activeHistory: about(id('history'), 'The history in use.'),
      histories: about(list(record('History')), 'Its histories, in the order they started.'),
    },
  },
  AppStamp: {
    description: 'What wrote a session file.',
    fields: {
      version: about(T.text, 'The Cellucid version.'),
      catalog: about(T.hash, 'The SHA-256 of the action catalog document it was written with.'),
    },
  },
  ActionStamp: {
    description: 'One version of one action a session\'s steps use (one stamp per type and version present).',
    fields: {
      type: about(T.text, 'The action.'),
      version: about(integer(1), 'The version of its parameters the steps were recorded with (Step.v).'),
      params: about(nullable(T.hash), 'SHA-256 of the shape of that version\'s params schema (actionParamsShape, canonical JSON) when the writer\'s catalog is at that version; null for another version (a step kept from another Cellucid, shown and not applied again).'),
    },
  },
  ScopeBranches: {
    description: 'The branches of one history a share includes.',
    fields: { history: about(id('history'), 'The history.'), branches: about(list(id('branch')), 'Its branches included.') },
  },
  Scope: {
    description: 'What a Share or a Save chose to include.',
    fields: {
      histories: about(list(id('history')), 'The histories included.'),
      branches: about(list(record('ScopeBranches')), 'The branches included, per history.'),
      content: about(oneOf(SHARE_CONTENTS), 'history: the histories and branches with their values; state: the current state only (one history: the root and one squashed step); steps: steps only, no values (a replay plan).'),
      results: about(oneOf(SHARE_RESULTS), 'include: analysis results kept, and the values of the computed results a person asked for (a clustering, an embedding); recompute: left out, computed again on open from their recorded inputs (always so for steps).'),
      intermediates: about(optional(oneOf(SHARE_INTERMEDIATES)), 'recompute: the values of what was computed on the way to a result (a neighbor graph) are left out and computed again when first needed (always so for steps); include: kept. A file leaves it out for recompute, as every file written before it existed does.'),
      library: about(optional(oneOf(SHARE_LIBRARY)), 'include: the content of the person\'s own library files its steps name goes with the file; leave-out: their names alone, in the steps, so what they made is shown and is made again only where the same files are opened. A file leaves it out for include.'),
      notes: about(T.boolean, 'Notes and bookmarks included.'),
      chats: about(T.boolean, 'Conversations included.'),
      journal: about(T.boolean, 'Recently deleted included.'),
      times: about(oneOf(SHARE_TIMES), 'exact; dates (each time rounded down to its UTC day); none (every time null).'),
      source: about(oneOf(SHARE_SOURCES), 'full: where the dataset opens from, and its citation; name: its name only (source and citation null).'),
    },
  },
  Requires: {
    description: 'The dataset fields a state uses.',
    fields: { obs: about(list(T.text), 'obs fields.'), var: about(list(T.text), 'Genes.') },
  },
  FieldValues: {
    description: 'What the cells a session was saved on carried in one obs column of the dataset that its shown state rests on.',
    fields: {
      key: about(T.text, 'The column, by its key in the dataset.'),
      kind: about(oneOf(['category', 'continuous']), 'How it was read: labels, or numbers.'),
      digest: about(T.cellDigest, 'The digest of each cell\'s label or number (data/field-digest.js).'),
    },
  },
  ComputedElement: {
    description: 'One element of a computed result a session file names, with its values when the file carries them: on the rows of the result\'s scope (the cells it was computed on, in ascending original position); an element of a gene axis on every gene of that axis.',
    fields: {
      slot: about(oneOf(ELEMENT_SLOT_NAMES), 'Where it is in an AnnData (raw.var and raw.varm: the genes of raw.X).'),
      key: about(T.text, 'Its key there.'),
      modality: about(nullable(T.text), 'The modality the element is of (an obs, var, obsm, varm or uns element of one modality\'s computation, under mod/<modality>/); null otherwise.'),
      role: about(oneOf(COMPUTED_ELEMENT_ROLES), 'final: a person asked for it; intermediate: computed on the way.'),
      literals: about(nullable(T.object), 'What it is beside its arrays: its form (column, array, frame, sparse, value, table, cell, cells or matrix) and what that form names (a column\'s kind, categories and order; an array\'s shape; a frame\'s shape and its column names; a table\'s columns, each its name, its kind and the texts its codes name; a sparse matrix\'s format and shape; an uns record\'s JSON, an array inside it named {$part, shape} and a sparse matrix {$sparse, format, shape}, and the labeling its entries are by ({key, categories}) when they are by the categories of one; a cell\'s original position; cells\' original positions are its array; a matrix\'s counts, by slot and key, and the elements of its result they are corrected by). Null when the file does not carry its values.'),
      arrays: about(nullable(T.object), 'Its arrays by part (codes, values, mask, indptr, indices, data, or the path of one inside an uns record), each the digest of an array chunk of the file. Null when the file does not carry its values.'),
    },
  },
  ComputedResult: {
    description: 'One computed result the values of a session file name, by one code behind its values.',
    fields: {
      id: about(T.hash, 'The SHA-256 of its recipe.'),
      code: about(T.resultCode, 'The code behind its values: every method behind them, its own and that of each computed result it read, with the fingerprint of the code that computed it, as method:fingerprint, sorted, a space between; empty for an array a notebook pushed. The values of one result by another code are another entry.'),
      scope: about(nullable(T.text), 'The digest of the cells it was computed on (a key of the file\'s scopes); null: every cell of the dataset.'),
      elements: about(list(record('ComputedElement')), 'Its elements: every one of them with its values, or (the file holds its recipe only, and it is computed again when its values are first needed) the ones the file\'s values mount, each without.'),
    },
  },
  ComputedCarried: {
    description: 'The computed results a session file names (manifest.computed), beside its history: their values travel as array chunks, never inside a state value.',
    fields: {
      results: about(list(record('ComputedResult')), 'Every result a state value of the file mounts, sorted by id, then by code; each pair once.'),
      scopes: about(T.object, 'The cells of every scope a recipe of the file names: the scope\'s digest to the digest of an array chunk (a Uint32Array of ascending original positions).'),
      genes: about(T.object, 'Which genes the rows of its elements on a gene axis are: each axis such an element carries values on (X, raw, mod/<modality> or mod/<modality>/raw) to the digest of its gene names in their order. Where a dataset answers another digest, those values are other genes\'.'),
    },
  },
  OwnLibraryFile: {
    description: 'One of the person\'s own library files (gene sets, networks, interactions, cell type models) a session\'s steps name, which the file carries the content of. A file of the library itself is named in the steps by its entry, version and digest, and is never carried.',
    fields: {
      sha256: about(T.hash, 'The SHA-256 of its content, by which every option, recipe and result names it.'),
      kind: about(T.text, 'What it is: gene-sets, network, or another kind of the library.'),
      file: about(T.text, 'Its name, as it was opened.'),
      array: about(T.text, 'The digest of the array chunk that holds its content (a Uint8Array: text in the library\'s own form of its kind).'),
    },
  },
  StaleInput: {
    description: 'One input a stale step read that changed, as the history that wrote the file told it.',
    fields: {
      input: about(oneOf(ACTION_READ_INPUTS), 'The input: a state domain, or history (the branch a kept view of a branch shows).'),
      cause: about(nullable(id('step')), 'The step since which it is not what the step read (before the step when it changed while the step\'s result was computed); null for history, and when that step is no longer in the history.'),
      during: about(T.boolean, 'It changed while the step\'s result was computed: its cause comes before the step.'),
      reason: about(T.text, 'Why, in a sentence, as the web app says it ("Filters changed at step 23 (…).").'),
    },
  },
  StaleStep: {
    description: 'A step whose result no longer matches what it read, at its history\'s head in the file: what the web app\'s history computed when it wrote the file (each input compared by the part its domain\'s owner names), which a reader takes as it is.',
    fields: {
      history: about(id('history'), 'Its history.'),
      step: about(id('step'), 'The step, on the path from the root to the history\'s head.'),
      cause: about(nullable(id('step')), 'The step it is stale from: the earliest of its inputs\' causes; null when none of them is in the history.'),
      inputs: about(list(record('StaleInput')), 'The inputs that changed, in the order of x-readInputs.'),
    },
  },
  Session: {
    description: 'A session file as read: its header and every history it holds.',
    fields: {
      createdAt: about(T.text, 'Canonical ISO time of the save.'),
      app: about(record('AppStamp'), 'What wrote it.'),
      actions: about(list(record('ActionStamp')), 'Each action type and version its steps use, sorted by type then version.'),
      scope: about(record('Scope'), 'What was shared.'),
      datasetFingerprint: about(T.object, 'The dataset it was saved on (session-context.js).'),
      source: about(nullable(T.object), 'Where that dataset opens from (dataset-source-record.js).'),
      requires: about(record('Requires'), 'The fields the shown state uses.'),
      cells: about(nullable(T.object), 'The subsample it was saved on (cell-subset-record.js).'),
      genes: about(nullable(T.object), 'The cells genes were read for.'),
      fieldValues: about(list(record('FieldValues')), 'The obs columns its shown state rests on, as its cells carried them, sorted by key: what a load or an apply compares with the cells there.'),
      citation: about(nullable(T.text), 'How the dataset is to be cited, one line (its text, then its address), or null where it names none or was shared by its name only.'),
      computed: about(record('ComputedCarried'), 'The computed results its values name, with the values it carries of them.'),
      library: about(list(record('OwnLibraryFile')), 'The person\'s own library files its steps name, sorted by digest; one that was not in the browser that wrote the file is not here.'),
      activeHistory: about(id('history'), 'The history shown.'),
      histories: about(list(record('History')), 'Its histories.'),
      stale: about(list(record('StaleStep')), 'Every step stale at its history\'s head, history by history in the order of histories, then in path order: the web app\'s reading, written with the file (a reader that cannot compare values by part takes it as it is).'),
    },
  },
  ApplyPlanRow: {
    description: 'One change an apply makes to an AnnData, a Seurat object or a SingleCellExperiment.',
    fields: {
      kind: about(oneOf(APPLY_ROW_KINDS), 'What it is.'),
      domain: about(oneOf(DOMAIN_IDS), 'The state domain it comes from.'),
      name: about(T.text, 'The column, gene set or domain it writes or reports; a computed element as slot/key (obsm/X_umap), <modality>:slot/key for a modality\'s; an analysis result as uns/<key> (uns/rank_genes_groups).'),
      column: about(nullable(T.text), 'The column a category row is in.'),
      from: about(list(T.text), 'The earlier names (renames, merges).'),
      cells: about(nullable(integer(0)), 'The cells it marks or labels; a computed element on an axis (cells or genes): the cells it was computed on; an analysis result: the cells it was computed on.'),
      status: about(oneOf(APPLY_ROW_STATUSES), 'write, replace (an earlier apply\'s column, with overwrite; in a save into a Zarr folder, an element an earlier save into it wrote), unchanged (already applied), remove (a computed element the object holds that no longer follows the categories of the labeling it was computed by, which the apply changed; in a save into a Zarr folder also an element an earlier save into it wrote, which the state no longer holds) or not-applied.'),
      note: about(nullable(T.text), 'Why, when not applied or replaced; for a computed element or an analysis result written, the cells it was computed on when they are not every cell; for an analysis result also the values it was tested on when they are not those stored.'),
    },
  },
  ApplyPlan: {
    description: 'What applying a step would change, written nowhere yet (a dry run).',
    fields: {
      session_sha256: about(T.hash, 'The session file\'s SHA-256.'),
      history: about(id('history'), 'The history.'),
      branch: about(id('branch'), 'The branch.'),
      step: about(id('step'), 'The step applied.'),
      requires: about(record('Requires'), 'The fields the step\'s state uses.'),
      rows: about(list(record('ApplyPlanRow')), 'Every change, in domain order.'),
    },
  },
  Renamed: {
    description: 'One rename an apply made. Those of one apply are made at once; one that makes categories one lists each of them, the one whose name they take as renamed to itself.',
    fields: {
      kind: about(oneOf(['column', 'category']), 'A column or a category.'),
      column: about(nullable(T.text), 'The column of a category.'),
      from: about(T.text, 'The earlier name.'),
      to: about(T.text, 'The new name.'),
    },
  },
  Skipped: {
    description: 'One change an apply did not make.',
    fields: { kind: about(oneOf(APPLY_ROW_KINDS), 'What it is.'), name: about(T.text, 'Its name.'), note: about(T.text, 'Why.') },
  },
  ExpressionValues: {
    description: 'The expression values the genes were shown in at a step (its `expression` value: the Data mapping\'s Expression values): the transform asked, which never changes the values an object stores.',
    fields: {
      normalize: about(T.boolean, 'Each cell scaled to the target total (scanpy\'s normalize_total(target_sum=<target>)).'),
      log1p: about(T.boolean, 'Then ln(1 + x) (scanpy\'s log1p); both false: the values as stored.'),
      target: about(record('ExpressionTarget'), 'The total each cell is scaled to, held while normalize is off.'),
      proteins: about(oneOf(['raw', 'clr', 'dsb']), 'The values of the proteins and hashtags of a CITE-seq dataset, which these switches never scale: raw, their counts as stored; clr, their centered log ratio within each cell; dsb, their values normalized by dsb, a layer of theirs.'),
    },
  },
  ExpressionTarget: {
    description: 'The total normalized values scale each cell to: fixed, 10,000; or the median of the cells\' totals, a number taken when chosen and kept (a state put back onto another subsample keeps it); or, of proteins, none (clr): each cell is divided by g, the exponential of the mean of ln(1 + x) over its proteins.',
    fields: {
      rule: about(oneOf(['fixed', 'median', 'clr']), 'fixed (10,000), median or clr (an analysis of proteins).'),
      sum: about(number(0), 'The total: exactly 10,000 for fixed; for median the median of the cells\' totals above 0, above 0; 1 for clr.'),
      cells: about(nullable(integer(1)), 'The cells a median was taken over (their totals above 0); null for fixed and clr.'),
    },
  },
  Provenance: {
    description: 'One apply, or one pull from a viewer that renamed something, recorded in uns[\'cellucid\'][\'history_applied\'] (misc / metadata in R).',
    fields: {
      session_sha256: about(nullable(T.hash), 'The session file\'s SHA-256. Null for a pull: it reads no file.'),
      history: about(id('history'), 'The history.'),
      branch: about(id('branch'), 'The branch.'),
      step: about(id('step'), 'The step applied; for a pull, one whose names it wrote.'),
      applied_at: about(T.text, 'Canonical ISO time (UTC).'),
      cellucid_version: about(T.text, 'The package version.'),
      package: about(oneOf(APPLY_PACKAGES), 'What applied it.'),
      columns: about(list(T.text), 'The columns it owns (replaced only with overwrite).'),
      renamed: about(list(record('Renamed')), 'What it renamed.'),
      skipped: about(list(record('Skipped')), 'What it did not apply.'),
      expression: about(nullable(record('ExpressionValues')), 'The expression values of the step applied (what the person looked at the genes in), recorded, never applied: X keeps its values. Null when the session holds none (a session from before them: the values as stored).'),
      session: about(nullable(T.text), 'The session file itself, base64, when kept to rebuild the history.'),
    },
  },
  AppliedComputed: {
    description: 'One computed result an apply or a copy wrote into an object, recorded in uns[\'cellucid\'][\'computed\'] (JSON text: a list of these; misc / metadata in R).',
    fields: {
      id: about(T.hash, 'The SHA-256 of its recipe.'),
      code: about(T.resultCode, 'The code behind the values written, as ComputedResult\'s names it: values by another code are other values, though the id is the same.'),
      method: about(T.text, 'The method that made it.'),
      recipe: about(T.object, 'Everything its values depend on: the method, its parameters, its inputs, the cells, the seed and the keys.'),
      keys: about(list(T.text), 'The elements of it the object holds, each as slot/key (obs/leiden, obsm/X_umap, raw.var/highly_variable), <modality>:slot/key for a modality\'s (rna:obsm/X_pca).'),
      tables: about(list(T.text), 'Of those, the tables: data frames whose columns have names of their own, kept as they are whatever they say (1 and 2 are two clusters, never the places of two columns).'),
      follows: about(list(record('FollowedLabeling')), 'Of those, each element by the categories of the labeling its result read (a graph of groups, each group\'s size), with that labeling: what every later apply holds it to, whether or not its step mounts the result.'),
    },
  },
  FollowedLabeling: {
    description: 'The labeling an element of a computed result is by (its structure follows a labeling): the obs column and its categories, in order, as computed.',
    fields: {
      key: about(T.text, 'The element, as AppliedComputed\'s keys name it (uns/paga, rna:uns/paga).'),
      groups: about(T.text, 'The obs column it was computed by (of the element\'s modality for a modality\'s).'),
      categories: about(list(T.text), 'That column\'s categories, in order, as computed.'),
      columns: about(optional(list(T.text)), 'Of a table: its columns that name those categories, each by the name the obs column has for it.'),
      of: about(optional(T.text), 'Of numbered clusters a computation wrote: the digest of the values it was computed by. Another run gives its clusters the same numbers, so the values say which they are.'),
    },
  },
  FollowedClusters: {
    description: 'The numbered clusters an analysis result is by: the obs column a computation wrote, and which run\'s values it held.',
    fields: {
      groups: about(T.text, 'The obs column (a modality\'s as <modality>:<key>).'),
      of: about(T.text, 'The digest of its values as the result read them.'),
    },
  },
  AnalysisProvenance: {
    description: 'What an analysis result written into an object was computed on (an enrichment: what the result it read was): the cells, the matrix it read, and the values it made of that matrix\'s stored ones, so that it can be repeated.',
    fields: {
      cells: about(integer(0), 'How many cells.'),
      scope: about(nullable(T.text), 'The digest of the open cells it was computed among (cell-identity.js digest); null when every cell was open.'),
      gene_sample: about(T.boolean, 'Computed on the cells genes were read for (a cell-major file\'s gene sample).'),
      matrix: about(T.text, 'The expression matrix it read: X, raw or layer:<name>.'),
      modality: about(nullable(T.text), 'The MuData modality whose matrix it read; null in an AnnData.'),
      values: about(nullable(record('AnalysisValues')), 'What it made of the matrix\'s values before it computed; null: the values as stored.'),
      fold_change: about(nullable(record('AnalysisFoldChange')), 'What the fold changes it holds, or that the result it read holds, are made of; null of gene programs, which have none.'),
    },
  },
  AnalysisFoldChange: {
    description: 'What the log2 fold changes of an analysis result are made of, and what said so.',
    fields: {
      mode: about(oneOf(['log1p', 'stored', 'log2cpm', 'difference']), 'log1p: the means after undoing log1p (scanpy\'s); stored: the means of the values as tested, no log1p undone; log2cpm: a model\'s coefficient of each sample\'s log2-CPM; difference: of means, no ratio.'),
      base: about(nullable(number(0)), 'The base of the log1p undone; null for e, and where none was undone.'),
      by: about(nullable(oneOf(['run', 'chosen', 'values', 'record', 'set', 'assumed', 'negative'])), 'What said whether the values are logged. run: the analysis logged them itself; chosen: the person, for this run; values: the values themselves; record: the file\'s uns[\'log1p\']; set: the person, in the data mapping; assumed: nothing, and values that are not counts are taken for log1p ones, as scanpy takes them; negative: nothing, and some are below 0, which the log1p of a count never is. Null where it was not known, and for a model\'s coefficient or a difference.'),
    },
  },
  AnalysisValues: {
    description: 'The values an analysis result was computed from, made of the ones its matrix stores: each cell scaled to a target total (scanpy\'s normalize_total), then ln(1 + x) (scanpy\'s log1p), one or both.',
    fields: {
      normalize: about(T.boolean, 'Each cell scaled to the target total.'),
      log1p: about(T.boolean, 'Then ln(1 + x).'),
      target: about(nullable(record('ExpressionTarget')), 'The total each cell was scaled to (its sum is scanpy\'s target_sum); null when normalize is false.'),
      totals: about(nullable(T.text), 'The obs column each cell\'s own total was read from; null when it was the sum of the cell\'s values in the matrix, as scanpy takes it, and when normalize is false.'),
    },
  },
  AppliedAnalysis: {
    description: 'One analysis result an apply or a copy wrote into an object, recorded in uns[\'cellucid\'][\'analyses\'] (JSON text: a list of these; misc / metadata in R).',
    fields: {
      kind: about(oneOf(APPLIED_ANALYSIS_KINDS), 'markers: a Marker genes result, written as scanpy\'s rank_genes_groups; enrichment: an Enrichment result, written as its settings, its gene sets or network and a table of a row a group and set.'),
      key: about(T.text, 'Its key in uns (rank_genes_groups, enrichment; the next of a kind numbered: rank_genes_groups_2).'),
      code: about(T.resultCode, 'The code behind it, as ComputedResult\'s names it: the analysis\'s own and that of each computed result it read.'),
      provenance: about(record('AnalysisProvenance'), 'What it was computed on.'),
      clusters: about(optional(record('FollowedClusters')), 'The numbered clusters its groups are, when they are: every later apply takes the result off the object once it writes others over them.'),
    },
  },
  ApplyReport: {
    description: 'What an apply did.',
    fields: {
      plan: about(record('ApplyPlan'), 'Its plan.'),
      applied: about(T.boolean, 'False when every row was already applied (nothing written).'),
      provenance: about(nullable(record('Provenance')), 'The record written; null when nothing was.'),
    },
  },
};
for (const definition of Object.values(RECORDS)) Object.freeze(definition.fields);
Object.freeze(RECORDS);

/** A record's field names, in order (what a reader exposes). */
export function recordFields(name) {
  const definition = RECORDS[name];
  if (definition === undefined) fail('history-record-name', `There is no history record "${name}"`);
  return Object.keys(definition.fields);
}

// ---------------------------------------------------------------------------
// Shape checks, from the specs.

function expected(spec) {
  const base = (() => {
    switch (spec.type) {
      case 'text': return 'a non-empty text';
      case 'string': return spec.pattern ? `text of the form ${spec.pattern.source}` : 'text';
      case 'name': return 'a name in its stored form (NFC, trimmed, single-spaced)';
      case 'time': return 'a time in milliseconds since 1970 or null';
      case 'boolean': return 'true or false';
      case 'hash': return 'a value hash (64 lower-case hex digits)';
      case 'id': return `a ${spec.kind} id like "${ID_EXAMPLES[spec.kind]}"`;
      case 'integer': return spec.maximum === null ? `a whole number from ${spec.minimum}` : `a whole number from ${spec.minimum} to ${spec.maximum}`;
      case 'number': return `a number from ${spec.minimum}`;
      case 'enum': return `one of ${spec.values.map(value => JSON.stringify(value)).join(', ')}`;
      case 'array': return 'a list';
      case 'pair': return 'a pair';
      case 'record': return `a ${spec.name} record`;
      case 'object': return 'a record';
      default: return 'a value';
    }
  })();
  return spec.nullable && spec.type !== 'time' ? `${base} or null` : base;
}

function itemPath(path, item, index) {
  return isPlainRecord(item) && typeof item.id === 'string' ? `${path}[${JSON.stringify(item.id)}]` : `${path}[${index}]`;
}

function checkValue(spec, value, path) {
  if (value === null && (spec.nullable || spec.type === 'time' || spec.type === 'json')) return;
  const wrong = () => fail('history-value', `${path} must be ${expected(spec)}`);
  switch (spec.type) {
    case 'text': if (typeof value !== 'string' || value.length === 0) wrong(); return;
    case 'string': if (typeof value !== 'string' || (spec.pattern && !spec.pattern.test(value))) wrong(); return;
    case 'name': if (typeof value !== 'string' || value.length === 0 || normalizeName(value) !== value) wrong(); return;
    case 'time': if (typeof value !== 'number' || !Number.isFinite(value)) wrong(); return;
    case 'boolean': if (typeof value !== 'boolean') wrong(); return;
    case 'hash': if (typeof value !== 'string' || !VALUE_HASH_PATTERN.test(value)) wrong(); return;
    case 'id': if (typeof value !== 'string' || !HISTORY_ID_PATTERNS[spec.kind].test(value)) wrong(); return;
    case 'integer':
      if (!Number.isSafeInteger(value) || value < spec.minimum || (spec.maximum !== null && value > spec.maximum)) wrong();
      return;
    case 'number': if (typeof value !== 'number' || !Number.isFinite(value) || value < spec.minimum) wrong(); return;
    case 'enum': if (!spec.values.includes(value)) wrong(); return;
    case 'array':
      if (!Array.isArray(value)) wrong();
      value.forEach((item, index) => checkValue(spec.item, item, itemPath(path, item, index)));
      return;
    case 'pair':
      if (!Array.isArray(value) || value.length !== 2) wrong();
      spec.items.forEach((item, index) => checkValue(item, value[index], `${path}[${index}]`));
      return;
    case 'record': checkRecord(spec.name, value, path); return;
    case 'object': if (value === null || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value)) wrong(); return;
    case 'json': if (value === undefined || typeof value === 'function' || typeof value === 'symbol') wrong(); return;
    default: fail('history-spec', `${path} has an unknown spec`);
  }
}

function checkRecord(name, value, path) {
  const { fields } = RECORDS[name];
  checkFields(name, fields, value, path);
  NESTED_RULES[name]?.(value, path);
}

/** The rules of a record kept wherever it is nested, beyond its fields' types. */
const NESTED_RULES = Object.freeze({
  CellOrder: (order, path) => {
    if ((order.embedding === null) !== (order.dimension === null)) fail('history-cell-order', `${path} names an embedding and its dimension, or neither (a digest over the obs names)`);
  },
});

function checkFields(name, fields, value, path) {
  if (!isPlainRecord(value)) fail('history-record', `${path} must be a ${name} record`);
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) fail('history-unknown-field', `${path} has an unknown field "${key}"`);
  }
  for (const [key, spec] of Object.entries(fields)) {
    if (!Object.hasOwn(value, key)) {
      if (spec.optional) continue;
      fail('history-missing-field', `${path} lacks "${key}"`);
    }
    checkValue(spec, value[key], `${path}.${key}`);
  }
}

// ---------------------------------------------------------------------------
// Record rules beyond their shape.

function checkBy(by, path) {
  if ((by.origin === 'agent') !== (by.agent !== null)) fail('history-by-agent', `${path} names an agent exactly when its origin is "agent"`);
  if (by.model !== null && by.origin !== 'agent') fail('history-by-model', `${path} names a model only for an agent`);
  if ((by.origin === 'host') !== (by.host !== null)) fail('history-by-host', `${path} names a host exactly when its origin is "host"`);
  if (by.turn !== null && by.origin !== 'agent' && by.origin !== 'host') fail('history-by-turn', `${path} belongs to a turn only for an agent or a host`);
}

/** Whether two `By` records say the same. */
export function sameBy(a, b) {
  return Object.keys(RECORDS.By.fields).every(key => a[key] === b[key]);
}

function checkNote(note, path) {
  checkBy(note.by, `${path}.by`);
  if (note.fromReply && note.by.origin !== 'agent') fail('history-note-from-reply', `${path} is from an agent's reply only when an agent is its author`);
}

function checkNotes(notes, path) {
  notes.forEach(note => checkNote(note, `${path}[${JSON.stringify(note.id)}]`));
}

function sameKeys(record, keys) {
  const own = Object.keys(record).sort();
  const want = [...keys].sort();
  return own.length === want.length && own.every((key, index) => key === want[index]);
}

/** One step's own rules (whatever tree it is in). */
function checkStepRules(step, path) {
  checkBy(step.by, `${path}.by`);
  checkNotes(step.notes, `${path}.notes`);
  const number = idNumber(step.id);
  if (new Set(step.children).size !== step.children.length) fail('history-step-children-twice', `${path} lists a child twice`);
  if (step.children.some(child => idNumber(child) <= number)) fail('history-step-child-order', `${path} has a child numbered before it`);
  if (step.at !== null && step.until !== null && step.until < step.at) fail('history-step-time-order', `${path} ends (until) before it starts (at)`);
  if (step.status === 'unapplicable' && step.reason === null) fail('history-step-reason', `${path} no longer applies and must say why (reason)`);
  if ((step.parent === null) !== (step.kind === 'root')) fail('history-step-root-kind', `${path} is the root (kind "root") exactly when it has no parent`);
  if ((step.kind === 'squashed') !== (step.squashed !== null)) fail('history-step-squashed', `${path} says what it stands for (squashed) exactly when it is squashed`);
  if (step.kind !== 'action' && step.v !== null) fail('history-step-version-kind', `${path} records a parameters version (v) only for an action`);
  if (step.parent === null) {
    if (step.id !== ROOT_STEP_ID) fail('history-step-root-id', `${path} has no parent, and only the root (${ROOT_STEP_ID}) has none`);
    if (step.type !== null || step.params !== null || step.code !== null || step.touches.length !== 0
      || Object.keys(step.before).length !== 0 || Object.keys(step.reads).length !== 0 || step.readAt !== null || step.outcome !== null
      || step.coalesceKey !== null || step.replayOf !== null || step.merged !== 1 || step.ms !== null
      || step.status !== 'applied' || step.reason !== null || step.group !== null || Object.hasOwn(step, 'sentence') || Object.hasOwn(step, 'views')) {
      fail('history-step-root-action', `${path} is the root and records no action`);
    }
    return;
  }
  if (idNumber(step.parent) >= number) fail('history-step-parent-order', `${path} is numbered before its parent`);
  if (step.readAt !== null && (step.kind !== 'action' || idNumber(step.readAt) >= number)) fail('history-step-read-at', `${path} read its inputs (readAt) at a step numbered before it, and only an action says so`);
  if ((step.kind === 'outside') !== (step.type === OUTSIDE_CHANGE_TYPE)) {
    fail('history-step-outside-kind', `${path} is of kind "outside" exactly when it is a change made outside an action (${OUTSIDE_CHANGE_TYPE})`);
  }
  if ((step.type === OUTSIDE_CHANGE_TYPE) !== (step.by.origin === 'outside')) {
    fail('history-step-outside-by', `${path} is by "outside" exactly when it is a change made outside an action (${OUTSIDE_CHANGE_TYPE})`);
  }
  if (step.kind === 'squashed') {
    if (step.type !== null || step.params !== null || step.code !== null || step.coalesceKey !== null || step.replayOf !== null) {
      fail('history-step-squashed-action', `${path} is squashed and records no action of its own (type, params, code, coalesceKey and replayOf null)`);
    }
    checkSquashRules(step.squashed, `${path}.squashed`);
  } else {
    if (step.type === null) fail('history-step-action-type', `${path} names no action`);
    if (step.params === null) fail('history-step-action-params', `${path} records an action and its parameters (params)`);
  }
  if (step.kind === 'action' && step.v === null) fail('history-step-action-version', `${path} records the version of its action's parameters (v)`);
  for (const key of ['sentence', 'views']) {
    if ((step.kind === 'action') !== Object.hasOwn(step, key)) fail('history-step-action-fields', `${path} holds ${key} exactly when it records an action`);
  }
  if (new Set(step.touches).size !== step.touches.length) fail('history-step-touches-twice', `${path} lists a touched domain twice`);
  const ordered = DOMAIN_IDS.filter(domain => step.touches.includes(domain));
  if (ordered.some((domain, index) => step.touches[index] !== domain)) fail('history-step-touches-order', `${path} lists its touched domains out of domain order`);
  if (!sameKeys(step.before, step.touches) || !sameKeys(step.after, step.touches)) {
    fail('history-step-touches-values', `${path} must hold a value before and after for exactly the domains it touches`);
  }
}

function checkSquashRules(squash, path) {
  const counted = squash.cause === 'steps' || squash.cause === 'clear';
  if (counted !== (squash.count !== null)) fail('history-squash-count', `${path} counts the steps it replaced (count) exactly when they were recorded and shown (steps, clear)`);
  if ((squash.cause === 'share') !== (squash.by.length === 0)) fail('history-squash-by', `${path} names who acted (by) exactly unless it is a shared state`);
  checkDistinctBys(squash.by, `${path}.by`);
  const { notes, bookmarks } = squash.carried;
  if (squash.cause !== 'steps' && (notes.length > 0 || bookmarks.length > 0)) {
    fail('history-squash-carried', `${path} carries notes or bookmarks only for squashed steps (cause steps)`);
  }
  if (new Set(notes).size !== notes.length) fail('history-squash-carried-twice', `${path}.carried names a note twice`);
  if (new Set(bookmarks.map(nameKey)).size !== bookmarks.length) fail('history-squash-carried-twice', `${path}.carried names a bookmark twice`);
}

function checkDistinctBys(list, path) {
  list.forEach((by, index) => checkBy(by, `${path}[${index}]`));
  for (let index = 1; index < list.length; index++) {
    if (list.slice(0, index).some(other => sameBy(other, list[index]))) fail('history-by-twice', `${path} names one author twice`);
  }
}

function checkPauseRules(pause, path) {
  if (pause.by.length === 0) fail('history-pause-by', `${path} names who paused it (by)`);
  checkDistinctBys(pause.by, `${path}.by`);
}

/** How many recorded steps a step stands for: a squashed step its count (one when none was recorded), any other one. */
function stepCount(step) {
  return step.kind === 'squashed' && step.squashed.count !== null ? step.squashed.count : 1;
}

/**
 * A squash's journal entry (op `squash`): what it replaced (`before`) and
 * made (`after`), held to the squash rules. The squashed step takes the id
 * of the range's last step, the one exception to ids never being reused, so
 * a step or a branch after the range keeps its parent; the range is one
 * line of one branch; its count adds up the counts of what it replaced; the
 * notes and bookmarks of the replaced steps are carried; and it stays inside
 * one group (and keeps it) or leaves no group.
 */
function checkSquashEntry(entry, path) {
  // The step it made: squashed (cause steps) here, and not before with the
  // same squash. The range's parent is in the patch too (its children
  // change) and may itself be a squashed step of an earlier squash.
  const was = new Map(entry.before.steps.map(step => [step.id, step]));
  const made = entry.after.steps.filter(step => {
    if (step.kind !== 'squashed' || step.squashed.cause !== 'steps') return false;
    const before = was.get(step.id);
    return before === undefined || before.kind !== 'squashed' || JSON.stringify(before.squashed) !== JSON.stringify(step.squashed);
  });
  if (made.length !== 1) fail('history-squash-made', `${path} makes exactly one squashed step (cause steps)`);
  const [squashed] = made;
  const kept = new Set(entry.after.steps.map(step => step.id));
  const replaced = entry.before.steps.filter(step => !kept.has(step.id) || step.id === squashed.id);
  const last = replaced.find(step => step.id === squashed.id);
  if (last === undefined || replaced.some(step => idNumber(step.id) > idNumber(squashed.id))) {
    fail('history-squash-id', `${path}: the squashed step takes the id of the last step it replaced`);
  }
  const ordered = [...replaced].sort((a, b) => idNumber(a.id) - idNumber(b.id));
  if (ordered.some((step, index) => step.branch !== squashed.branch || (index > 0 && step.parent !== ordered[index - 1].id))) {
    fail('history-squash-run', `${path} replaces consecutive steps of one branch`);
  }
  if (squashed.parent !== ordered[0].parent || squashed.children.join() !== last.children.join()) {
    fail('history-squash-links', `${path}: the squashed step keeps the first replaced step's parent and the last one's children`);
  }
  if (squashed.squashed.count !== replaced.reduce((sum, step) => sum + stepCount(step), 0)) {
    fail('history-squash-count-sum', `${path}: its count adds up the steps it replaced (a squashed one counts its own)`);
  }
  const notes = replaced.flatMap(step => [...step.notes.map(note => note.id), ...(step.kind === 'squashed' ? step.squashed.carried.notes : [])]);
  const bookmarks = replaced.flatMap(step => [...(step.bookmark === null ? [] : [step.bookmark]), ...(step.kind === 'squashed' ? step.squashed.carried.bookmarks : [])]);
  const own = new Set(squashed.notes.map(note => note.id));
  if (notes.some(note => !own.has(note)) || [...new Set(notes)].sort().join() !== [...squashed.squashed.carried.notes].sort().join()) {
    fail('history-squash-notes', `${path}: the notes of the steps it replaced are carried by the squashed step`);
  }
  if ([...bookmarks].sort().join('\u0000') !== [...squashed.squashed.carried.bookmarks].sort().join('\u0000')) {
    fail('history-squash-bookmarks', `${path}: the bookmarks of the steps it replaced are carried by the squashed step`);
  }
  const groups = new Set(replaced.map(step => step.group));
  if (squashed.group !== null && (groups.size !== 1 || !groups.has(squashed.group))) {
    fail('history-squash-groups', `${path}: a squash inside a group keeps it, and one that covers whole groups leaves none`);
  }
}

function checkGroupRules(group, path) {
  checkBy(group.by, `${path}.by`);
  checkNotes(group.notes, `${path}.notes`);
}

function checkTurnRules(turn, path) {
  checkBy(turn.by, `${path}.by`);
  if (turn.by.origin !== 'agent' && turn.by.origin !== 'host') fail('history-turn-origin', `${path} is an agent's or a notebook's`);
  if (turn.by.turn !== turn.id) fail('history-turn-id', `${path}.by.turn must be the turn's own id`);
  if (turn.startedAt !== null && turn.endedAt !== null && turn.endedAt < turn.startedAt) fail('history-turn-time-order', `${path} ends before it starts`);
  checkNotes(turn.notes, `${path}.notes`);
}

function checkStartRules(start, path) {
  const replay = start.kind === 'replay';
  const linked = replay || start.kind === 'import';
  if (linked !== (start.from !== null)) fail('history-start-from', `${path} names where it comes from (from) exactly for a replay or an import`);
  if (replay !== (start.report !== null)) fail('history-start-report', `${path} keeps a report exactly for a replay`);
  if (!replay && start.mapping !== null) fail('history-start-mapping', `${path} keeps a name mapping only for a replay`);
  if (start.kind === 'import' && start.from.file === null) fail('history-start-import-file', `${path} of an import names its file`);
}

function checkPatchRules(patch, path) {
  patch.steps.forEach(step => checkStepRules(step, `${path}.steps[${JSON.stringify(step.id)}]`));
  patch.branches.forEach(branch => {
    checkBy(branch.by, `${path}.branches[${JSON.stringify(branch.id)}].by`);
    checkNotes(branch.notes, `${path}.branches[${JSON.stringify(branch.id)}].notes`);
  });
  patch.groups.forEach(group => checkGroupRules(group, `${path}.groups[${JSON.stringify(group.id)}]`));
  patch.memberships.forEach((membership, index) => {
    if (idNumber(membership.from) > idNumber(membership.to)) fail('history-membership-order', `${path}.memberships[${index}] runs from a later step to an earlier one`);
  });
  if (new Set(patch.memberships.map(membership => membership.group)).size !== patch.memberships.length) {
    fail('history-membership-twice', `${path}.memberships names one group twice`);
  }
  patch.turns.forEach(turn => checkTurnRules(turn, `${path}.turns[${JSON.stringify(turn.id)}]`));
  for (const kind of ['steps', 'branches', 'groups', 'turns']) {
    const ids = patch[kind].map(item => item.id);
    if (new Set(ids).size !== ids.length) fail('history-patch-record-twice', `${path}.${kind} holds one record twice`);
  }
}

function checkJournalRules(entry, path) {
  checkBy(entry.by, `${path}.by`);
  if (entry.purged !== (entry.before === null) || entry.purged !== (entry.after === null)) {
    fail('history-journal-purge', `${path} keeps what it replaced and made (before, after) exactly until it is purged`);
  }
  if (entry.purged) return;
  checkPatchRules(entry.before, `${path}.before`);
  checkPatchRules(entry.after, `${path}.after`);
  if (!sameKeys(entry.before.history, Object.keys(entry.after.history))) {
    fail('history-journal-history-fields', `${path} must replace the same history fields it puts back`);
  }
  if (entry.op.startsWith('group.') && (entry.before.steps.length > 0 || entry.after.steps.length > 0)) {
    fail('history-journal-group-steps', `${path} records which steps a group held (memberships), never the steps`);
  }
  if (entry.op === 'squash') checkSquashEntry(entry, path);
  if (entry.op === 'load' && (!isEmptyPatch(entry.before) || !isEmptyPatch(entry.after))) {
    fail('history-journal-history-load', `${path} records a history loaded beside the others: no change of its own (undoing it removes the history)`);
  }
}

function isEmptyPatch(patch) {
  return Object.keys(patch.history).length === 0 && ['steps', 'branches', 'groups', 'turns', 'memberships'].every(kind => patch[kind].length === 0);
}

function inIdOrder(items) {
  for (let index = 1; index < items.length; index++) {
    if (idNumber(items[index - 1].id) >= idNumber(items[index].id)) return false;
  }
  return true;
}

function checkUniqueNames(items, kind, label, nameOf, path) {
  const seen = new Map();
  for (const item of items) {
    const name = nameOf(item);
    if (name === null) continue;
    const problem = nameProblem(kind, name);
    if (problem !== null) fail('history-name-form', `${path}: ${plainSentence(problem)}`);
    const key = nameKey(name);
    if (seen.has(key)) fail('history-name-shared', `${path}: ${label(seen.get(key))} and ${label(item)} share the name "${name}"`);
    seen.set(key, item);
  }
}

/**
 * A history record as this version holds it, and the state domains it held
 * that this version does not have: a history written by another
 * version of Cellucid (a domain since added, renamed or removed). Each
 * step's `touches`, `before`, `after` and `reads` (every journal entry's
 * steps too) and a paused draft keep this version's domains only; a step
 * that changed only such a domain stays, changing nothing here. The record
 * is copied where it changes; a field of a shape the model refuses is left
 * for `validateHistory` to refuse.
 * @param {object} history - a history record as read
 * @returns {{history: object, unknown: string[]}}
 */
export function knownDomainsOnly(history) {
  if (!isPlainRecord(history)) return { history, unknown: [] };
  const unknown = new Set();
  const isUnknown = (key, keep) => typeof key === 'string' && !DOMAIN_IDS.includes(key) && key !== keep;
  const known = (values, keep = null) => (isPlainRecord(values)
    ? Object.fromEntries(Object.entries(values).filter(([key]) => !isUnknown(key, keep)))
    : values);
  const step = record => (isPlainRecord(record) ? {
    ...record,
    touches: Array.isArray(record.touches) ? record.touches.filter(id => !isUnknown(id)) : record.touches,
    before: known(record.before), after: known(record.after), reads: known(record.reads, 'history'),
  } : record);
  const steps = list => (Array.isArray(list) ? list.filter(isPlainRecord) : []);
  const journalSteps = Array.isArray(history.journal)
    ? history.journal.flatMap(entry => [entry?.before?.steps, entry?.after?.steps].flatMap(steps))
    : [];
  for (const record of [...steps(history.steps), ...journalSteps]) {
    for (const id of Array.isArray(record.touches) ? record.touches : []) if (isUnknown(id)) unknown.add(id);
    for (const [values, keep] of [[record.before], [record.after], [record.reads, 'history']]) {
      if (isPlainRecord(values)) for (const key of Object.keys(values)) if (isUnknown(key, keep)) unknown.add(key);
    }
  }
  const draft = isPlainRecord(history.paused) ? history.paused.draft : null;
  if (isPlainRecord(draft)) for (const key of Object.keys(draft)) if (isUnknown(key)) unknown.add(key);
  if (unknown.size === 0) return { history, unknown: [] };
  const side = patch => (isPlainRecord(patch) && Array.isArray(patch.steps) ? { ...patch, steps: patch.steps.map(step) } : patch);
  return {
    history: {
      ...history,
      steps: Array.isArray(history.steps) ? history.steps.map(step) : history.steps,
      journal: Array.isArray(history.journal)
        ? history.journal.map(entry => (isPlainRecord(entry) ? { ...entry, before: side(entry.before), after: side(entry.after) } : entry))
        : history.journal,
      paused: isPlainRecord(draft) ? { ...history.paused, draft: known(draft) } : history.paused,
    },
    unknown: [...unknown].sort(),
  };
}

/**
 * Check one history whole: every record's shape and rules, and the tree's.
 * @param {object} history
 * @param {string} [path]
 * @returns {object} the history
 */
export function validateHistory(history, path = 'history') {
  checkRecord('History', history, path);
  return checkHistoryRules(history, path);
}

/** A history's rules beyond its records' shapes (checked already). */
function checkHistoryRules(history, path) {
  const where = `${path} "${history.id}"`;
  checkBy(history.by, `${path}.by`);
  checkStartRules(history.start, `${path}.start`);
  if (history.removed !== null) checkBy(history.removed.by, `${path}.removed.by`);
  checkNotes(history.notes, `${path}.notes`);

  // Steps: a tree rooted at s0, ids above their parents, children that agree.
  const steps = new Map();
  for (const step of history.steps) {
    if (steps.has(step.id)) fail('history-id-twice', `${where} holds the step "${step.id}" twice`);
    steps.set(step.id, step);
    checkStepRules(step, `${path}.steps[${JSON.stringify(step.id)}]`);
    if (idNumber(step.id) >= history.nextStep) fail('history-id-past-next', `${where}: step "${step.id}" is numbered past nextStep`);
  }
  if (!inIdOrder(history.steps)) fail('history-id-order', `${where} lists its steps out of id order`);
  if (history.rootId !== ROOT_STEP_ID) fail('history-root-id', `${where}'s root must be ${ROOT_STEP_ID}`);
  const root = steps.get(ROOT_STEP_ID);
  if (root === undefined) fail('history-root-missing', `${where} has no root step ${ROOT_STEP_ID}`);
  if (!sameBy(root.by, history.by)) fail('history-root-by', `${where}'s root is by whoever started it (history.by)`);
  for (const step of history.steps) {
    if (step.parent !== null) {
      const parent = steps.get(step.parent);
      if (parent === undefined || !parent.children.includes(step.id)) fail('history-step-parent-link', `${where}: step "${step.id}" and its parent disagree`);
    }
    for (const child of step.children) {
      if (steps.get(child)?.parent !== step.id) fail('history-step-child-link', `${where}: step "${step.id}" lists a child that is not its own`);
    }
  }

  // Branches: unique names, one holding the root, each a chain from its base to its tip.
  const branches = new Map();
  for (const branch of history.branches) {
    if (branches.has(branch.id)) fail('history-id-twice', `${where} holds the branch "${branch.id}" twice`);
    branches.set(branch.id, branch);
    checkBy(branch.by, `${path}.branches[${JSON.stringify(branch.id)}].by`);
    checkNotes(branch.notes, `${path}.branches[${JSON.stringify(branch.id)}].notes`);
    if (idNumber(branch.id) >= history.nextBranch) fail('history-id-past-next', `${where}: branch "${branch.id}" is numbered past nextBranch`);
  }
  if (!inIdOrder(history.branches)) fail('history-id-order', `${where} lists its branches out of id order`);
  checkUniqueNames(history.branches, 'branch', branch => `branch "${branch.id}"`, branch => branch.name, where);
  const ownSteps = new Map([...branches.keys()].map(branchId => [branchId, []]));
  for (const step of history.steps) {
    const own = ownSteps.get(step.branch);
    if (own === undefined) fail('history-step-branch', `${where}: step "${step.id}" is on the branch "${step.branch}", which it does not hold`);
    own.push(step);
  }
  const rootBranches = history.branches.filter(branch => branch.base === null);
  if (rootBranches.length !== 1) fail('history-branch-root', `${where} must have exactly one branch without a fork step (the one holding the root)`);
  if (root.branch !== rootBranches[0].id) fail('history-branch-root-step', `${where}: the root must be on the branch without a fork step`);
  for (const branch of history.branches) {
    const label = `${where}: branch "${branch.id}"`;
    const own = ownSteps.get(branch.id);
    if (own.length === 0) fail('history-branch-empty', `${label} has no step of its own`);
    if (branch.base !== null) {
      const base = steps.get(branch.base);
      if (base === undefined) fail('history-branch-fork-missing', `${label} forks from a step the history does not hold`);
      if (base.branch === branch.id) fail('history-branch-fork-own', `${label} forks from one of its own steps`);
    }
    const firsts = own.filter(step => step.parent === null || steps.get(step.parent).branch !== branch.id);
    if (firsts.length !== 1 || firsts[0].parent !== branch.base) {
      fail('history-branch-line', `${label}'s steps must form one line starting right after its fork step`);
    }
    let count = 1;
    let step = firsts[0];
    for (;;) {
      const next = step.children.filter(child => steps.get(child).branch === branch.id);
      if (next.length > 1) fail('history-branch-line', `${label} splits at step "${step.id}"; a branch is one line`);
      if (next.length === 0) break;
      step = steps.get(next[0]);
      count++;
    }
    if (count !== own.length) fail('history-branch-line', `${label}'s steps must form one line starting right after its fork step`);
    if (step.id !== branch.tip) fail('history-branch-tip', `${label}'s tip must be its last step ("${step.id}")`);
  }

  // Head, active and main branches.
  const head = steps.get(history.headId);
  if (head === undefined) fail('history-head-step', `${where}'s head is not one of its steps`);
  const active = branches.get(history.activeBranch);
  if (active === undefined) fail('history-active-branch', `${where}'s active branch is not one of its branches`);
  let onPath = false;
  for (let step = steps.get(active.tip); step !== undefined; step = step.parent === null ? undefined : steps.get(step.parent)) {
    if (step.id === head.id) { onPath = true; break; }
  }
  if (!onPath) fail('history-head-path', `${where}'s head must be on its active branch's path`);
  if (active.archived && head.branch !== active.id) fail('history-active-archived', `${where}'s active branch is archived, so the head must be on it`);
  const main = branches.get(history.mainBranch);
  if (main === undefined) fail('history-main-branch', `${where}'s main branch is not one of its branches`);
  if (main.archived) fail('history-main-archived', `${where}'s main branch cannot be archived`);
  if (history.paused !== null) checkPauseRules(history.paused, `${path}.paused`);

  // Groups: unique names; each a run of consecutive steps of one branch, holding whole turns.
  const groups = new Map();
  for (const group of history.groups) {
    if (groups.has(group.id)) fail('history-id-twice', `${where} holds the group "${group.id}" twice`);
    groups.set(group.id, []);
    checkGroupRules(group, `${path}.groups[${JSON.stringify(group.id)}]`);
    if (idNumber(group.id) >= history.nextGroup) fail('history-id-past-next', `${where}: group "${group.id}" is numbered past nextGroup`);
  }
  if (!inIdOrder(history.groups)) fail('history-id-order', `${where} lists its groups out of id order`);
  checkUniqueNames(history.groups, 'group', group => `group "${group.id}"`, group => group.name, where);
  for (const step of history.steps) {
    if (step.group === null) continue;
    const members = groups.get(step.group);
    if (members === undefined) fail('history-step-group', `${where}: step "${step.id}" is in the group "${step.group}", which it does not hold`);
    members.push(step);
  }
  for (const [groupId, members] of groups) {
    if (members.length === 0) fail('history-group-empty', `${where}: group "${groupId}" has no step`);
    // Steps are in id order, and along one branch a child's id is above its parent's.
    for (let index = 1; index < members.length; index++) {
      if (members[index].branch !== members[0].branch || members[index].parent !== members[index - 1].id) {
        fail('history-group-run', `${where}: group "${groupId}"'s steps must be consecutive steps of one branch`);
      }
    }
  }
  // A group never cuts a run of one turn's consecutive steps on its branch: a
  // grouped step's neighbor on the line (its parent, its child on the same
  // branch) of the same turn is in the same group. A turn that acts again
  // after someone else's step starts a new run, which the group need not hold.
  for (const step of history.steps) {
    if (step.by.turn === null) continue;
    const parent = step.parent === null ? undefined : steps.get(step.parent);
    if (parent !== undefined && parent.branch === step.branch && parent.by.turn === step.by.turn && parent.group !== step.group) {
      fail('history-group-turn', `${where}: a group cuts the run of turn "${step.by.turn}" between steps "${parent.id}" and "${step.id}"; a group holds whole runs of a turn`);
    }
  }

  // Bookmarks, notes, turns.
  const bookmarked = history.steps.flatMap(step => [
    ...(step.bookmark === null ? [] : [{ id: step.id, name: step.bookmark }]),
    ...(step.kind === 'squashed' ? step.squashed.carried.bookmarks.map(name => ({ id: step.id, name })) : []),
  ]);
  checkUniqueNames(bookmarked, 'bookmark', item => `step "${item.id}"`, item => item.name, where);
  for (const step of history.steps) {
    if (step.kind !== 'squashed') continue;
    const own = new Set(step.notes.map(note => note.id));
    if (step.squashed.carried.notes.some(note => !own.has(note))) fail('history-squash-note-held', `${where}: step "${step.id}" carries a note it does not hold`);
  }
  const noteIds = new Set();
  const notesOf = [
    history.notes, ...history.branches.map(b => b.notes), ...history.groups.map(g => g.notes), ...history.steps.map(s => s.notes),
    ...history.turns.map(t => t.notes),
  ];
  for (const note of notesOf.flat()) {
    if (noteIds.has(note.id)) fail('history-id-twice', `${where} holds the note "${note.id}" twice`);
    noteIds.add(note.id);
    if (idNumber(note.id) >= history.nextNote) fail('history-id-past-next', `${where}: note "${note.id}" is numbered past nextNote`);
  }
  const turns = new Map();
  for (const turn of history.turns) {
    if (turns.has(turn.id)) fail('history-id-twice', `${where} holds the turn "${turn.id}" twice`);
    turns.set(turn.id, turn);
    checkTurnRules(turn, `${path}.turns[${JSON.stringify(turn.id)}]`);
    if (!branches.has(turn.branch)) fail('history-turn-branch', `${where}: turn "${turn.id}" acts on a branch the history does not hold`);
  }
  const turnSteps = new Set();
  for (const step of history.steps) {
    if (step.by.turn === null) continue;
    if (!turns.has(step.by.turn)) fail('history-step-turn', `${where}: step "${step.id}" belongs to the turn "${step.by.turn}", which it does not hold`);
    turnSteps.add(step.by.turn);
  }
  for (const turn of history.turns) {
    if (!turnSteps.has(turn.id) && turn.outside.length === 0) fail('history-turn-empty', `${where}: turn "${turn.id}" has no step and did nothing outside the state`);
  }

  // Journal.
  const journalIds = new Set();
  history.journal.forEach(entry => {
    if (journalIds.has(entry.id)) fail('history-id-twice', `${where} holds the journal entry "${entry.id}" twice`);
    journalIds.add(entry.id);
    if (idNumber(entry.id) >= history.nextJournal) fail('history-id-past-next', `${where}: journal entry "${entry.id}" is numbered past nextJournal`);
    checkJournalRules(entry, `${path}.journal[${JSON.stringify(entry.id)}]`);
  });
  if (!inIdOrder(history.journal)) fail('history-id-order', `${where} lists its journal out of id order`);
  if (history.removed !== null && !history.journal.some(entry => entry.op === 'remove' && !entry.purged)) {
    fail('history-removed-journal', `${where} is removed, so its journal must keep the removal (to restore it)`);
  }
  return history;
}

/**
 * The histories together: each one's rules (`rules`: false when each was
 * checked whole already), distinct ids and names, and the active one held
 * and not removed. `others`: the ids of histories left out as unreadable
 * (`validateSession`'s `unreadable`), which count as held: the active one
 * may be one of them.
 */
function checkHistories(histories, activeHistory, path, { rules = true, others = [] } = {}) {
  const ids = new Set(others);
  histories.forEach(history => {
    if (rules) checkHistoryRules(history, 'history');
    if (ids.has(history.id)) fail('history-id-twice', `${path} holds the history "${history.id}" twice`);
    ids.add(history.id);
  });
  checkUniqueNames(
    histories.filter(history => history.removed === null), 'history', history => `history "${history.id}"`,
    history => history.name, path,
  );
  if (others.includes(activeHistory)) return;
  const active = histories.find(history => history.id === activeHistory);
  if (active === undefined) fail('history-active-unknown', `${path}'s active history is not one of its histories`);
  if (active.removed !== null) fail('history-active-removed', `${path}'s active history cannot be removed`);
}

/**
 * Check a dataset's histories whole (`history.snapshot()`'s form, the autosave's).
 * @param {object} all - the `Histories` record
 */
export function validateHistories(all) {
  checkRecord('Histories', all, 'histories');
  checkHistories(all.histories, all.activeHistory, 'histories');
  return all;
}

/**
 * Check a session file as read: its header records and every history, that
 * its scope names exactly the histories it holds, and that the stale steps it
 * names hold on those histories (`checkStale`).
 *
 * `unreadable` (a reader's list): given, a history whose own records
 * or rules this version refuses (`validateHistory`: one another version of
 * the model wrote) is listed `{id, name, error}` (its id and name as read,
 * null when not text) and left out of the checks that span histories, which
 * the others still pass: the reader restores the others (`history.js`
 * `readSaved` says which was left out). The header, and how the histories
 * agree with each other and with the scope, are checked whole. Not given
 * (a writer), one history refused refuses the session.
 * @param {object} session
 * @param {{unreadable?: Array<{id: string|null, name: string|null, error: HistoryModelError}>|null}} [options]
 */
export function validateSession(session, { unreadable = null } = {}) {
  let histories = session?.histories;
  if (unreadable === null) {
    checkRecord('Session', session, 'session');
    checkHistories(histories, session.activeHistory, 'session');
  } else {
    if (!Array.isArray(histories)) fail('history-session-histories', 'session.histories must be a list');
    checkRecord('Session', { ...session, histories: [] }, 'session');
    const textOrNull = value => (typeof value === 'string' ? value : null);
    histories = histories.filter((history, index) => {
      try {
        validateHistory(history, `session.histories[${index}]`);
        return true;
      } catch (error) {
        if (!(error instanceof HistoryModelError)) throw error;
        unreadable.push({ id: textOrNull(history?.id), name: textOrNull(history?.name), error });
        return false;
      }
    });
    checkHistories(histories, session.activeHistory, 'session', { rules: false, others: unreadable.map(each => each.id) });
  }
  const held = session.histories.map(history => history?.id);
  if (JSON.stringify(session.scope.histories) !== JSON.stringify(held)) fail('history-scope-histories', 'session.scope must name exactly the histories it holds, in order');
  const left = new Set((unreadable ?? []).map(each => each.id));
  for (const entry of session.scope.branches) {
    if (left.has(entry.history)) continue;
    const history = histories.find(candidate => candidate.id === entry.history);
    if (history === undefined) fail('history-scope-history', `session.scope names branches of a history it does not hold ("${entry.history}")`);
    const known = new Set(history.branches.map(branch => branch.id));
    if (entry.branches.some(branch => !known.has(branch))) fail('history-scope-branch', `session.scope names a branch the history "${entry.history}" does not hold`);
  }
  const stamps = session.actions.map(stamp => [stamp.type, stamp.version]);
  if (stamps.some(([type, version], index) => index > 0 && (stamps[index - 1][0] > type
    || (stamps[index - 1][0] === type && stamps[index - 1][1] >= version)))) {
    fail('history-session-actions-order', 'session.actions must be sorted by type then version, each pair once');
  }
  const used = new Set();
  for (const history of histories) {
    const steps = [...history.steps, ...history.journal.flatMap(entry => (entry.purged ? [] : [...entry.before.steps, ...entry.after.steps]))];
    for (const step of steps) if (step.kind === 'action') used.add(`${step.type}@${step.v}`);
    if (history.paused !== null && history.paused.draft !== null) {
      fail('history-session-paused-draft', `session: history "${history.id}" keeps a paused draft; a file squashes it into a step first`);
    }
  }
  const stamped = stamps.map(([type, version]) => `${type}@${version}`);
  // With a history left out, the actions its steps use are not known: the others' must be stamped.
  if ([...used].some(stamp => !stamped.includes(stamp)) || (left.size === 0 && stamped.length !== used.size)) {
    fail('history-session-actions', 'session.actions must stamp exactly each action and version its steps use');
  }
  checkScopeHolds(session.scope, histories);
  validateCarried(session.computed, session.scope);
  validateLibraryFiles(session.library, session.scope);
  checkStale(session.stale, held, histories, left);
  return session;
}

/**
 * Check the stale steps a file names (`Session.stale`, `StaleStep`) against
 * its histories: grouped by history in the file's order, each step once and in
 * path order, applied and on the path to its history's head; each input one
 * the step read, once, in `ACTION_READ_INPUTS` order, with its cause on that
 * path (before the step exactly when it changed while the step's result was
 * computed); the step's cause the earliest of them. A history this version
 * left out (`left`) is not checked.
 *
 * @param {object[]} stale
 * @param {string[]} order - the file's history ids, in order
 * @param {object[]} histories - the histories read
 * @param {Set<string>} left - ids of the histories left out
 */
function checkStale(stale, order, histories, left) {
  const byId = new Map(histories.map(history => [history.id, history]));
  let last = { history: -1, depth: -1 };
  stale.forEach((entry, index) => {
    const where = `session.stale[${index}]`;
    const at = order.indexOf(entry.history);
    if (at < 0) fail('history-stale-owner', `${where} names a history the file does not hold ("${entry.history}")`);
    if (at < last.history) fail('history-stale-order', 'session.stale lists its histories in another order than the file holds them');
    if (left.has(entry.history)) {
      last = { history: at, depth: -1 };
      return;
    }
    const history = byId.get(entry.history);
    const steps = new Map(history.steps.map(step => [step.id, step]));
    const path = [];
    for (let step = steps.get(history.headId); step !== undefined; step = step.parent === null ? undefined : steps.get(step.parent)) path.unshift(step);
    const depth = new Map(path.map((step, position) => [step.id, position]));
    const own = depth.get(entry.step);
    if (own === undefined) fail('history-stale-step-path', `${where} names step ${entry.step}, which is not on the path to the head of "${history.id}"`);
    if (at === last.history && own <= last.depth) fail('history-stale-order', `session.stale lists the steps of "${history.id}" more than once or out of path order`);
    last = { history: at, depth: own };
    const step = path[own];
    if (step.status !== 'applied') fail('history-stale-step-applied', `${where} names step ${step.id}, which no longer applies`);
    if (entry.inputs.length === 0) fail('history-stale-inputs', `${where} names no input that changed`);
    const ranks = entry.inputs.map(input => ACTION_READ_INPUTS.indexOf(input.input));
    if (ranks.some((rank, i) => i > 0 && rank <= ranks[i - 1])) fail('history-stale-inputs-order', `${where} lists its inputs more than once or out of order`);
    let first = null;
    for (const input of entry.inputs) {
      if (!Object.hasOwn(step.reads, input.input)) fail('history-stale-input-read', `${where} names ${input.input}, which step ${step.id} did not read`);
      if (input.cause === null) {
        if (input.during) fail('history-stale-input-during', `${where}: ${input.input} changed while the step was computed, so its cause is a step`);
        continue;
      }
      const position = depth.get(input.cause);
      if (input.input === 'history' || position === undefined || position === own) {
        fail('history-stale-cause-path', `${where}: the cause of ${input.input} is not another step on the path to the head`);
      }
      if ((position < own) !== input.during) fail('history-stale-cause-order', `${where}: ${input.input}'s cause comes ${input.during ? 'after' : 'before'} the step`);
      if (first === null || position < depth.get(first)) first = input.cause;
    }
    if (entry.cause !== first) fail('history-stale-cause', `${where}'s cause must be the earliest of its inputs' causes`);
  });
}

/**
 * The gene axes the elements of `results` carry values on, sorted, each once
 * (`data/anndata/var-axes.js`).
 *
 * @param {Array<{elements: Array<{slot: string, modality: string|null, arrays?: object|null}>}>} results
 * @returns {string[]}
 */
function geneAxesCarried(results) {
  const axes = results.flatMap(({ elements }) => elements.filter(element => element.arrays !== null).map(geneAxisOfElement));
  return [...new Set(axes.filter(axis => axis !== null))].sort();
}

/**
 * Check the computed results a file names (`ComputedCarried`) against what it
 * shares (`Scope`): each result once a code, in the order of their ids and
 * codes, with each element once; its values are carried for every element or for none, and
 * with them the file holds the cells of the scope their rows are (a result
 * that travels as its recipe may name a scope whose cells were not known
 * where the file was written: it can be made again only where they are),
 * and the digest of every gene axis its values lie on; a file of steps only
 * names none.
 *
 * @param {object} carried
 * @param {object} scope
 */
export function validateCarried(carried, scope) {
  checkRecord('ComputedCarried', carried, 'session.computed');
  if (scope.content === 'steps' && (carried.results.length > 0 || Object.keys(carried.scopes).length > 0)) {
    fail('history-computed-scope', 'session.computed of steps only names no computed result');
  }
  carried.results.forEach((result, index) => {
    const where = `session.computed.results[${index}]`;
    if (index > 0 && !(valuesName(carried.results[index - 1].id, carried.results[index - 1].code) < valuesName(result.id, result.code))) fail('history-computed-order', 'session.computed.results must be sorted by id and code, each once');
    if (result.elements.length === 0) fail('history-computed-elements', `${where} names no element`);
    const withValues = result.elements[0].arrays !== null;
    if (withValues && result.scope !== null && !Object.hasOwn(carried.scopes, result.scope)) fail('history-computed-scope-held', `${where} carries values on a scope the file does not hold the cells of`);
    const seen = new Set();
    for (const element of result.elements) {
      const at = `${element.modality ?? ''}\u0000${element.slot}\u0000${element.key}`;
      if (seen.has(at)) fail('history-computed-element-twice', `${where} holds ${element.slot}/${element.key} twice`);
      seen.add(at);
      if ((element.arrays !== null) !== withValues || (element.literals !== null) !== withValues) fail('history-computed-values', `${where} carries the values of every element of it, or of none`);
      for (const digest of Object.values(element.arrays ?? {})) if (typeof digest !== 'string') fail('history-computed-digest', `${where} names an array of ${element.slot}/${element.key} without its digest`);
    }
  });
  for (const digest of Object.values(carried.scopes)) if (typeof digest !== 'string') fail('history-computed-scope-digest', 'session.computed.scopes must name each scope\'s cells by the digest of an array');
  if (JSON.stringify(Object.keys(carried.genes).sort()) !== JSON.stringify(geneAxesCarried(carried.results))
    || !Object.values(carried.genes).every(digest => typeof digest === 'string' && /^[0-9a-f]{16}$/.test(digest))) {
    fail('history-computed-genes', 'session.computed.genes must name the digest of every gene axis its values lie on, and no other');
  }
}

/**
 * Check the person's own files a session carries (`OwnLibraryFile`) against
 * what it shares (`Scope`): each once, in the order of their digests, the
 * content of each a `Uint8Array` with that digest, and none where the share
 * left them out.
 *
 * @param {object[]} files
 * @param {object} scope
 */
export function validateLibraryFiles(files, scope) {
  if (!Array.isArray(files)) fail('history-library-list', 'session.library must be a list');
  if (scope.library === 'leave-out' && files.length > 0) fail('history-library-scope', 'session.library holds files its scope leaves out (library)');
  files.forEach((file, index) => {
    const where = `session.library[${index}]`;
    checkRecord('OwnLibraryFile', file, where);
    if (index > 0 && !(files[index - 1].sha256 < file.sha256)) fail('history-library-order', 'session.library must be sorted by digest, each file once');
    if (!/^Uint8Array:[1-9][0-9]*:[0-9a-f]{64}$/.test(file.array) || !file.array.endsWith(`:${file.sha256}`)) {
      fail('history-library-digest', `${where} names a content that is not the file's own`);
    }
  });
}

/** What the share chose is what the file holds (`Scope`). */
function checkScopeHolds(scope, histories) {
  if (scope.content === 'steps' && (scope.results !== 'recompute' || (scope.intermediates ?? 'recompute') !== 'recompute')) {
    fail('history-scope-steps-results', 'session.scope of steps only holds no results (results and intermediates are recompute)');
  }
  for (const history of histories) {
    const where = `session: history "${history.id}"`;
    if (!scope.chats && history.chats.length > 0) fail('history-scope-chats', `${where} holds conversations its scope leaves out (chats)`);
    if (!scope.journal && history.journal.length > 0) fail('history-scope-journal', `${where} holds Recently deleted, which its scope leaves out (journal)`);
    if (!scope.notes) {
      const noted = [history, ...history.branches, ...history.groups, ...history.steps, ...history.turns].some(item => item.notes.length > 0);
      if (noted || history.steps.some(step => step.bookmark !== null)) fail('history-scope-notes', `${where} holds notes or bookmarks its scope leaves out (notes)`);
    }
  }
  if (scope.content !== 'state') return;
  const [history] = histories;
  if (histories.length !== 1 || history.branches.length !== 1) fail('history-state-shape', 'session.scope of a state holds one history of one branch');
  const [root, state] = history.steps;
  if (history.steps.length !== 2 || state.kind !== 'squashed' || state.squashed.cause !== 'share' || history.headId !== state.id) {
    fail('history-state-steps', 'session.scope of a state holds the root and one squashed step (cause share), shown');
  }
  if (history.turns.length > 0 || history.groups.length > 0 || history.notes.length > 0 || root.notes.length > 0 || state.notes.length > 0
    || history.journal.length > 0 || history.chats.length > 0) {
    fail('history-state-records', 'session.scope of a state holds no turn, group, note, journal or conversation');
  }
  // Privacy: a state shared without its history names nobody (no agent, model, notebook, person or turn).
  const anonymous = by => by.agent === null && by.model === null && by.host === null && by.person === null && by.turn === null
    && (by.origin === 'user' || by.origin === 'startup');
  if (![history.by, root.by, state.by, ...(history.paused === null ? [] : history.paused.by)].every(anonymous)) {
    fail('history-state-by', 'session.scope of a state names nobody: every by is the person or the opening, with no agent, model, notebook, name or turn');
  }
}

/**
 * Check one record of the model by its name (a name of the document's `$defs`), with its
 * own rules where it has them (a step's, a turn's, a note's, a journal
 * entry's; a history's whole tree with `validateHistory`).
 * @param {string} name
 * @param {unknown} value
 * @param {string} [path]
 */
export function validateRecord(name, value, path = lowerFirst(name)) {
  if (!Object.hasOwn(RECORDS, name)) fail('history-record-name', `There is no history record "${name}"`);
  if (name === 'History') return validateHistory(value, path);
  if (name === 'Histories') return validateHistories(value);
  if (name === 'Session') return validateSession(value);
  checkRecord(name, value, path);
  switch (name) {
    case 'By': checkBy(value, path); break;
    case 'Note': checkNote(value, path); break;
    case 'Step': checkStepRules(value, path); break;
    case 'Turn': checkTurnRules(value, path); break;
    case 'Branch': checkBy(value.by, `${path}.by`); checkNotes(value.notes, `${path}.notes`); break;
    case 'Group': checkGroupRules(value, path); break;
    case 'Squash': checkSquashRules(value, path); break;
    case 'Pause': checkPauseRules(value, path); break;
    case 'Start': checkStartRules(value, path); break;
    case 'Patch': checkPatchRules(value, path); break;
    case 'JournalEntry': checkJournalRules(value, path); break;
    default: break;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Constructors: exact records, checked.

/**
 * @param {{origin: string, agent?: string|null, model?: string|null, host?: string|null,
 *   person?: string|null, turn?: string|null}} fields
 */
export function createBy({ origin, agent = null, model = null, host = null, person = null, turn = null }) {
  return validateRecord('By', { origin, agent, model, host, person, turn });
}

/** @param {{id: string, text: string, by: object, at: number|null, fromReply?: boolean}} fields */
export function createNote({ id: noteId, text, by, at, fromReply = false }) {
  return validateRecord('Note', { id: noteId, text, by, at, editedAt: null, fromReply });
}

/**
 * @param {{id: string, name: string, base: string|null, tip: string, createdAt: number|null, by: object,
 *   lane?: number, locked?: boolean, archived?: boolean}} fields
 */
export function createBranch({ id: branchId, name, base, tip, createdAt, by, lane = laneOf(branchId), locked = false, archived = false }) {
  return validateRecord('Branch', { id: branchId, name, base, tip, createdAt, by, lane, locked, archived, notes: [] });
}

/**
 * A step as recorded (not the root): `status` applied, no reason or bookmark
 * yet, no children. An `action` names its type, parameters and their version
 * `v`; an `outside` change its type (`OUTSIDE_CHANGE_TYPE`) and parameters; a
 * `squashed` step none of them, and what it stands for (`squashed`, a
 * `Squash`), with the notes it carries (`notes`). An action's step holds its
 * sentence (its label when none is given: an action that says none,
 * `sentenceOf` in `actions/catalog.js`) and its views; a step of another kind
 * holds neither.
 *
 * A squash of consecutive steps (cause `steps`) gives the squashed step the
 * id of the range's last step: the one exception to ids never being reused,
 * so a step or a branch after the range keeps its parent and no other branch
 * is rewritten (`checkSquashEntry` holds its journal entry to it).
 *
 * @param {{id: string, parent: string, branch: string, kind?: string, type?: string|null, params?: object|null,
 *   v?: number|null, code?: string|null, label: string, sentence?: string|null, by: object, at: number|null,
 *   until?: number|null, merged?: number, ms?: number|null, touches: string[], views?: string[], before: object,
 *   after: object, reads?: object, readAt?: string|null,
 *   outcome?: object|null, coalesceKey?: string|null, replayOf?: object|null, squashed?: object|null,
 *   group?: string|null}} fields
 */
export function createStep({
  id: stepId, parent, branch, kind = 'action', type = null, params = null, v = null, code = null, label, sentence = label, by, at,
  until = at, merged = 1, ms = null, touches, views = [], before, after, reads = {}, readAt = null, outcome = null, coalesceKey = null,
  replayOf = null, squashed = null, group = null, notes = [],
}) {
  if (parent === null) fail('history-step-parent', 'A step made by an action has a parent; createHistory makes the root');
  return validateRecord('Step', {
    id: stepId, parent, children: [], branch, kind, type, params, v, code, label,
    ...(kind === 'action' ? { sentence } : {}), by, at, until, merged, ms,
    touches: [...touches], ...(kind === 'action' ? { views: [...views] } : {}), before: { ...before }, after: { ...after }, reads: { ...reads }, readAt,
    status: 'applied', reason: null, outcome, coalesceKey, replayOf,
    squashed: squashed === null ? null : {
      ...squashed, by: [...squashed.by], carried: { notes: [...squashed.carried.notes], bookmarks: [...squashed.carried.bookmarks] },
    },
    notes: [...notes], bookmark: null, group,
  });
}

/** @param {{id: string, name: string, createdAt: number|null, by: object, asOne?: boolean}} fields */
export function createGroup({ id: groupId, name, createdAt, by, asOne = false }) {
  return validateRecord('Group', { id: groupId, name, createdAt, by, ...(asOne ? { asOne } : {}), notes: [] });
}

/**
 * @param {{id: string, by: object, label: string, conversation?: string|null, message?: string|null,
 *   startedAt: number|null, branch: string}} fields
 */
export function createTurn({ id: turnId, by, label, conversation = null, message = null, startedAt, branch }) {
  return validateRecord('Turn', { id: turnId, by, label, conversation, message, startedAt, endedAt: startedAt, branch, notes: [], outside: [] });
}

/** @param {{type: string, label: string, at: number|null}} fields */
export function createOutsideAct({ type, label, at }) {
  return validateRecord('OutsideAct', { type, label, at });
}

/** @param {{id: string, op: string, at: number|null, by: object, label: string, before: object, after: object}} fields */
export function createJournalEntry({ id: entryId, op, at, by, label, before, after }) {
  return validateRecord('JournalEntry', { id: entryId, op, at, by, label, before, after, purged: false });
}

/** An empty patch: what an edit that replaced nothing of a kind holds for it. */
export function emptyPatch() {
  return { steps: [], branches: [], groups: [], memberships: [], turns: [], history: {} };
}

/**
 * A new history: its root `s0` (holding `rootValues`, every domain's value
 * hash) on its first branch `b0` "Main", shown, active and main; recording
 * unless `recording` is false (Settings › History › Record history for new
 * datasets), paused then since it started.
 *
 * @param {{id: string, name: string, dataset: object, createdAt: number|null, by: object,
 *   start?: object, rootValues: Record<string, string>, recording?: boolean}} fields - `recording` false:
 *   started paused, by whoever started it
 */
export function createHistory({
  id: historyId, name, dataset, createdAt, by,
  start = { kind: 'opened', from: null, report: null, mapping: null }, rootValues, recording = true,
}) {
  const root = {
    id: ROOT_STEP_ID, parent: null, children: [], branch: FIRST_BRANCH_ID, kind: 'root', type: null, params: null, v: null,
    code: null, label: ROOT_LABELS[start?.kind] ?? ROOT_LABELS.opened, by, at: createdAt, until: createdAt, merged: 1, ms: null,
    touches: [], before: {}, after: { ...rootValues }, reads: {}, readAt: null, status: 'applied', reason: null, outcome: null,
    coalesceKey: null, replayOf: null, squashed: null, notes: [], bookmark: null, group: null,
  };
  const branch = {
    id: FIRST_BRANCH_ID, name: FIRST_BRANCH_NAME, base: null, tip: ROOT_STEP_ID, createdAt, by,
    lane: laneOf(FIRST_BRANCH_ID), locked: false, archived: false, notes: [],
  };
  return validateHistory({
    id: historyId, name, dataset, createdAt, by, start, removed: null, rootId: ROOT_STEP_ID, headId: ROOT_STEP_ID,
    activeBranch: FIRST_BRANCH_ID, mainBranch: FIRST_BRANCH_ID, paused: recording ? null : { at: createdAt, by: [by], draft: null },
    branches: [branch], groups: [], steps: [root], turns: [], notes: [], journal: [], chats: [],
    nextStep: 1, nextBranch: 1, nextGroup: 0, nextNote: 0, nextJournal: 0,
  });
}

// ---------------------------------------------------------------------------
// The language-neutral description (history_model.schema.json).

function specSchema(spec) {
  let schema;
  switch (spec.type) {
    case 'text': schema = { type: 'string', minLength: 1 }; break;
    case 'string': schema = spec.pattern ? { type: 'string', pattern: spec.pattern.source } : { type: 'string' }; break;
    case 'name': schema = { type: 'string', minLength: 1, 'x-name': true }; break;
    case 'time': schema = { type: ['number', 'null'], 'x-time': 'ms-since-1970-utc' }; break;
    case 'boolean': schema = { type: 'boolean' }; break;
    case 'hash': schema = { type: 'string', pattern: VALUE_HASH_PATTERN.source }; break;
    case 'id': schema = { type: 'string', pattern: HISTORY_ID_PATTERNS[spec.kind].source, 'x-id': spec.kind }; break;
    case 'integer':
      schema = { type: 'integer', minimum: spec.minimum, ...(spec.maximum === null ? {} : { maximum: spec.maximum }) };
      break;
    case 'number': schema = { type: 'number', minimum: spec.minimum }; break;
    case 'enum': schema = { enum: [...spec.values] }; break;
    case 'array': schema = { type: 'array', items: specSchema(spec.item) }; break;
    case 'pair': schema = { type: 'array', prefixItems: spec.items.map(specSchema), minItems: 2, maxItems: 2, items: false }; break;
    case 'record': schema = { $ref: `#/$defs/${spec.name}` }; break;
    case 'object': schema = { type: 'object' }; break;
    case 'json': schema = {}; break;
    default: fail('history-spec', `Unknown spec ${spec.type}`);
  }
  if (spec.nullable && spec.type !== 'time') {
    if (schema.$ref !== undefined) schema = { anyOf: [schema, { type: 'null' }] };
    else if (schema.enum !== undefined) schema = { enum: [...schema.enum, null] };
    else schema = { ...schema, type: [schema.type, 'null'] };
  }
  if (spec.description !== undefined) schema.description = spec.description;
  return schema;
}

/** The rules each record keeps beyond its fields' types, as the validators check them. */
const INVARIANTS = Object.freeze({
  By: [
    'agent is set exactly when origin is "agent"; model only for an agent.',
    'host is set exactly when origin is "host".',
    'turn is set only for an agent or a host.',
  ],
  Note: ['fromReply only for a note by an agent.'],
  Squash: [
    'count is set exactly for steps and clear (the steps it replaced); paused and share leave it null.',
    'by names each author once, in the order they first acted; it is empty exactly for share.',
    'carried is empty but for cause steps.',
  ],
  Pause: ['by is not empty and names each author once.'],
  CellOrder: ['embedding and dimension are both set (a digest over a stored embedding) or both null (over the obs names).'],
  Patch: ['memberships run from an earlier step to a later one, one per group.'],
  JournalEntry: [
    'before and after are set exactly until it is purged, and replace the same history fields.',
    'A group edit (group.*) records memberships, never steps.',
    'A load (a history loaded beside the others from a file) records no change of its own: both patches are empty; undoing it removes the history to Recently deleted.',
    'A squash makes one squashed step (cause steps) with the id of the last step it replaced (the one exception to ids never being reused), the first one\'s parent and the last one\'s children; the replaced steps are consecutive steps of one branch; its count adds up theirs (a squashed one counts its own); it carries their notes and bookmarks; it keeps a group only when every replaced step was in it.',
  ],
  Step: [
    'kind is root exactly for the root, s0: no parent, no action (type, params, v, code null; touches, before, reads empty; readAt null; merged 1; ms null; status applied; no group).',
    'Every other step\'s id is greater than its parent\'s.',
    'An action names its type, its parameters and their version (v); an outside change its type (history.outside-change) and parameters; a squashed step none of them (type, params, v, code, coalesceKey, replayOf null) and says what it stands for (squashed).',
    'squashed is set exactly for kind squashed; v only for kind action; sentence and views are there exactly for kind action.',
    'touches are distinct, in domain order, and before and after hold exactly those domains.',
    'unapplicable steps say why (reason).',
    'until is not before at.',
    'readAt is set only for kind action, and is numbered before the step; the step it names may have been deleted or squashed since.',
    'kind is outside exactly when type is history.outside-change, and exactly when by.origin is "outside".',
  ],
  Turn: ['by.origin is agent or host, and by.turn is the turn\'s id.', 'Every turn has at least one step of its history.'],
  Start: [
    'from is set exactly for replay and import; report exactly for replay; mapping only for replay.',
    'An import names its file (from.file).',
  ],
  History: [
    'Steps, branches and the journal are listed in id order; every id is below its counter (nextStep, …).',
    'One root (s0); every step is its parent\'s child and every child its step\'s.',
    'Exactly one branch has no fork step (base null); it holds the root.',
    'The steps of a branch form one line, from the child of its base to its tip, with no other step.',
    'A branch does not fork from its own step.',
    'Branch and group names are unique by key, and none has the form of an id of its kind; bookmarks are unique by key.',
    'Every group has at least one step; its steps (those naming it) are consecutive steps of one branch.',
    'A group never cuts a run of one turn\'s consecutive steps on its branch: a step and its parent on the same branch, of the same turn, are in the same group (or both in none). A turn acting again after someone else\'s step starts a new run.',
    'A paused history names who paused it, then who acted while paused, each once.',
    'Bookmarks are unique by key across steps and the bookmarks squashed steps carry; a squashed step holds the notes it carries.',
    'The head is on the path of the active branch\'s tip; an archived active branch holds the head.',
    'The main branch is not archived.',
    'Note ids are unique across the history (its notes, branches, groups, steps and turns).',
    'Every step\'s turn is one of its turns; the root is by whoever started the history.',
    'A removed history keeps its removal (an unpurged remove entry) in its journal.',
  ],
  Histories: [
    'History ids are unique; names of histories not removed are unique by key and none has the form of a history id.',
    'The active history is one of them and is not removed.',
  ],
  Session: [
    'scope.histories names exactly its histories, in order; scope.branches only theirs.',
    'actions stamp exactly each action type and version its steps use (journal included), sorted by type then version.',
    'No history keeps a paused draft (a file squashes it first).',
    'What scope leaves out is not held: no conversation without chats, no journal without journal, no note or bookmark without notes.',
    'scope.content steps has results recompute.',
    'scope.content state holds one history of one branch: the root and one squashed step (cause share), shown, with no turn, group, note, journal or conversation, and names nobody (every by the person or the opening).',
    'stale names steps of its histories, history by history in their order, each once, in path order.',
  ],
  StaleStep: [
    'step is an applied step on the path from its history\'s root to its head.',
    'inputs is not empty; each is an input the step read (a key of its reads), once, in the order of x-readInputs.',
    'Each input\'s cause is null or a step on that path other than the step: before it exactly when during, else after it; history\'s is null and never during.',
    'cause is the input cause that comes first on the path, or null when every input\'s is.',
  ],
});

/**
 * The model as a JSON Schema (draft 2020-12) document: one `$defs` entry per
 * record, plus what the types cannot say (`x-…`): id forms, the name rule,
 * the enumerations, and every record's rules. Byte-stable for a given model.
 */
export function historyModelDocument() {
  const defs = {};
  for (const [name, { description, fields }] of Object.entries(RECORDS)) {
    defs[name] = {
      type: 'object',
      additionalProperties: false,
      required: Object.entries(fields).filter(([, spec]) => !spec.optional).map(([key]) => key),
      properties: Object.fromEntries(Object.entries(fields).map(([key, spec]) => [key, specSchema(spec)])),
      description,
      ...(INVARIANTS[name] ? { 'x-invariants': [...INVARIANTS[name]] } : {}),
    };
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Cellucid history model',
    description: 'The records of a Cellucid history (app/history/model.js): what a session file and a saved state hold, and what Python and R read.',
    version: HISTORY_MODEL_VERSION,
    $defs: defs,
    'x-ids': Object.fromEntries(Object.entries(HISTORY_ID_PATTERNS).map(([kind, pattern]) => [kind, pattern.source])),
    'x-constants': {
      rootStep: ROOT_STEP_ID,
      firstBranch: FIRST_BRANCH_ID,
      firstBranchName: FIRST_BRANCH_NAME,
      laneCount: HISTORY_LANE_COUNT,
      outsideChangeType: OUTSIDE_CHANGE_TYPE,
      freshStartBranchName: FRESH_START_BRANCH_NAME,
      rootLabels: { ...ROOT_LABELS },
    },
    'x-names': {
      whiteSpace: NAME_WHITE_SPACE.map(code => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`),
      stored: 'NFC; white space (whiteSpace) trimmed from both ends; each inner run of it one U+0020.',
      key: 'The stored form lower-cased with the Unicode default full case mapping (JavaScript toLowerCase, Python str.lower), then NFC.',
      refused: 'Empty; holding a control character (U+0000-U+001F, U+007F-U+009F); for a branch, a group or a history, a key of the form of its id.',
    },
    'x-categoryLabels': {
      ...CATEGORY_LABEL_RULE,
      examples: CATEGORY_LABEL_EXAMPLES.map(value => [value, categoryLabelText(value)]),
    },
    'x-sameNumbers': {
      ...SAME_NUMBERS_RULE,
      examples: SAME_NUMBERS_EXAMPLES,
    },
    'x-stepOrder': {
      ...STEP_ORDER_RULE,
      examples: STEP_ORDER_EXAMPLES,
    },
    'x-highlightColumns': {
      ...HIGHLIGHT_COLUMN_RULE,
      examples: HIGHLIGHT_COLUMN_EXAMPLES.map(group => [group, highlightColumn(...group)]),
    },
    'x-domains': [...DOMAIN_IDS],
    'x-methodDomains': DOMAIN_IDS.filter(domain => METHOD_DOMAINS.has(domain)),
    'x-readInputs': [...ACTION_READ_INPUTS],
    'x-journalOps': [...JOURNAL_OPS],
    'x-historyPatchFields': [...HISTORY_PATCH_FIELDS],
  };
}
