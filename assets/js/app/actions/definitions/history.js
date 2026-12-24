/**
 * @fileoverview The history's own actions: everything a person, an agent, a
 * Python or R host does to the history itself, one path for all of them.
 *
 * - **Reads** (effect `read`): `history.get`, `history.summary`,
 *   `history.step`, `history.diff`, `history.stale`, `history.search`,
 *   `history.methods`, `history.pseudocode`, `history.saved.list`.
 * - **Deleting a saved state of this browser** (`history.saved.delete`,
 *   effect `outside`, asked of an agent as `deletes-saved`): nothing in the
 *   history shown changes, and nothing brings it back.
 * - **Opening a saved state to continue it** (`history.saved.open`, effect
 *   `dataset`: the Session's Open…, its dataset first when another is shown, then
 *   its history; a whole-file download asked of an agent as
 *   `large-download`): provided with the dataset opening
 *   (`ui/modules/dataset-open-action.js`), whose download gate and opening
 *   it shares.
 * - **Moves** (effect `history`, nothing to undo but the move itself):
 *   undo, redo, a jump, switching branch, using another history, starting a
 *   branch from a step (`history.branch.create`, which names the branch the
 *   next step starts) and canceling it; the recording switch
 *   (`history.recording.pause`: changes apply without a step, asked of an
 *   agent as `pauses-recording`; `history.recording.resume`: one squashed
 *   step holds what differs, never asked).
 * - **Edits** (effect `history`, kept in the history's journal, undoable from
 *   Recently deleted): renaming, archiving, making main and locking a
 *   branch; notes and bookmarks; groups (a named folder over consecutive
 *   steps: made, renamed, extended, removed); squashing consecutive steps
 *   into one (`history.squash`) and clearing the history while keeping the
 *   state (`history.clear`); deleting a step or a branch; renaming and
 *   removing a history; undoing a turn's own steps; a restore itself
 *   (`app/history/model.js` `JOURNAL_OPS`: each op is its action's type
 *   without `history.`).
 * - **Writing it out** (effect `outside`, nothing recorded): a session file
 *   to share (`history.share`, asked as `writes-file`) and a named saved
 *   state of this browser (`history.save`), each as the history, the current
 *   state only, or the steps only (`content`), with analysis results kept or
 *   left to compute again (`results`); a new AnnData file of the dataset
 *   with the state shown applied (`history.anndata.save`, asked as
 *   `writes-file` once its implementation knows what it writes; the apply
 *   plan Python and R follow), or the same added to the Zarr folder the
 *   dataset was opened from (`in_place`, asked as `writes-dataset` with
 *   what it adds, replaces and removes); and the printable
 *   report of the branch shown (`history.report`: as a file, asked as
 *   `writes-file` by its implementation once it writes one, or as its
 *   text). The State panel opens the report in a window of its own, which a
 *   browser lets only a click open, so an agent gets the same document as
 *   an `.html` file downloaded, or as text.
 * - **The guided tour** (`history.tour.start`, `history.tour.stop`, effect
 *   `history`: each step is shown by a jump, and Stop returns to the step
 *   shown before): the panel's Tour, started and stopped.
 * - **Work that makes steps** (effect `history`): replaying a saved state,
 *   branching without a step, applying a branch's steps here, verifying a
 *   branch, and starting another history. Their steps are recorded as any
 *   other (origin `replay`); what they cost is told to the agent's
 *   permissions by their estimate (`provideEstimate`), not by `confirm`.
 * - **Revert** (`history.step.revert`, effect `state`): a step like any other,
 *   whose after-values are the reverted step's before-values.
 *
 * `confirm` (`deletes-saved`) asks the person before an agent's delete of a
 * step, a branch or a history, a squash, a clear, an emptying of Recently
 * deleted, or a saved state of this browser; `writes-file` before it writes a session file or an AnnData copy; a host's call is
 * its person's own code, and the panel asks with its own dialog. Every other
 * history action of an agent is asked as a `change`, but pausing the
 * recording, asked as `pauses-recording` (while paused, an agent's change
 * cannot be undone on its own).
 *
 * The history provides them (`app/history/history.js`), but for those that
 * write it down or read it out, which its persistence provides
 * (`app/history/persistence-actions.js`: the methods, the pseudocode, the
 * saved states listed and deleted, Share and Save in this browser; and
 * `app/history/anndata-copy-save.js`: the AnnData copy), and the tour and the
 * report, which the State panel provides (`ui/modules/state/index.js`,
 * through `tour.js` and `share.js`).
 *
 * Branches, groups and histories are named by name or by id (`b3`, `g1`,
 * `t-…`), which cannot be confused (`app/history/model.js` `nameProblem`);
 * steps by id (`s12`), notes `n4`, journal entries `j2`, turns by their id.
 *
 * @module app/actions/definitions/history
 */

import { defineAction } from '../catalog.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { DOMAIN_IDS } from '../domains.js';
import { ACTION_HOSTS } from '../dispatcher.js';
import {
  APPLY_ROW_KINDS, APPLY_ROW_STATUSES, BY_ORIGINS, HISTORY_ID_PATTERNS, idNumber, REPLAY_MISSING_KINDS, REPLAY_OUTCOMES, SHARE_CONTENTS, STARTING_VIEW, SHARE_INTERMEDIATES,
  SHARE_LIBRARY, SHARE_RESULTS, SHARE_SOURCES,
  SHARE_TIMES, SQUASH_CAUSES, STEP_KINDS, STEP_STATUSES, HISTORY_START_KINDS,
} from '../../history/model.js';
import { RESULT_TEXT_CHARS } from '../../agent/bridge/relay-protocol.js';

const GROUP = 'History';

/**
 * The steps one page of `history.get` holds when the caller names no
 * `limit`: a step with its label and its sentence is about 450 characters
 * there, so 150 steps are about 68,000 characters, well under what a
 * connector's tool result carries (`RESULT_TEXT_CHARS`; measured:
 * 33_decisions_actions_domains_and_history.md). Not a cap: any `limit` is
 * answered.
 */
export const HISTORY_PAGE_STEPS = 150;
/** The entries of Recently deleted `history.summary` lists unless asked for more: a line each, beside a summary of a few lines. */
export const HISTORY_SUMMARY_DELETED = 20;
if (HISTORY_PAGE_STEPS * 450 > RESULT_TEXT_CHARS / 2) throw new Error('A page of history_get must stay well under a tool result');

const NO_PARAMS = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });

function pattern(kind, example, description) {
  return Object.freeze({ type: 'string', pattern: HISTORY_ID_PATTERNS[kind].source, examples: [example], description });
}

/** A step of the history in use, by its id (`history.get` lists them). */
const STEP_ID = pattern('step', 's3', 'A step of the history in use, by its id (history_get lists the steps).');
/** A step of a history named beside it. */
const ANY_STEP_ID = pattern('step', 's3', 'A step, by its id (history_get lists the steps).');
const NOTE_ID = pattern('note', 'n0', 'A note, by its id (history_step and history_summary list them).');
const JOURNAL_ID = pattern('journal', 'j0', 'An entry of Recently deleted, by its id (history_summary lists them, with the history each is of).');
const HISTORY = Object.freeze({
  type: 'string', minLength: 1, examples: ['History 1'],
  description: 'A history by its name or its id (history_summary lists them); the history in use when left out.',
});
const HISTORY_REQUIRED = Object.freeze({ ...HISTORY, description: 'A history by its name or its id (history_summary lists them).' });
const BRANCH = Object.freeze({
  type: 'string', minLength: 1, examples: ['Main'],
  description: 'A branch by its name or its id (history_summary lists them).',
});
const NAME = Object.freeze({
  type: 'string', minLength: 1, examples: ['Without alpha'],
  description: 'A name, unique among its kind (compared without case and extra spaces); no length limit.',
});
const GROUP_REF = Object.freeze({
  type: 'string', minLength: 1, examples: ['QC'],
  description: 'A group by its name or its id (history_summary lists them).',
});
const TURN_ID = Object.freeze({ type: 'string', minLength: 1, examples: ['turn-1'], description: 'A turn, by its id: each change an agent makes names its turn in its result (step.turn); history_summary lists them all.' });
const TEXT = Object.freeze({
  type: 'string', minLength: 1, examples: ['Top hits match the paper.'],
  description: 'Markdown: emphasis, inline code and http(s) links; shown without HTML.',
});

const ID_NAME = Object.freeze({
  type: 'object', additionalProperties: false, required: ['id', 'name'],
  properties: { id: { type: 'string' }, name: { type: 'string' } },
});
const HEAD = Object.freeze({ type: 'string', description: 'The step shown now.' });
const BY = Object.freeze({
  type: 'object', additionalProperties: false, required: ['origin', 'agent', 'model', 'host', 'person', 'turn'],
  description: 'Who acted.',
  properties: {
    origin: { enum: [...BY_ORIGINS], description: 'user (the person), agent, host (a notebook), session, replay, startup, or outside (not recorded as an action).' },
    agent: { type: ['string', 'null'], description: 'The agent, for an agent.' },
    model: { type: ['string', 'null'], description: 'The agent\'s model, when known.' },
    host: { enum: [...ACTION_HOSTS, null], description: 'The notebook language, for a host.' },
    person: { type: ['string', 'null'], description: 'The person\'s name, only when they chose to record it.' },
    turn: { type: ['string', 'null'], description: 'The turn it belongs to.' },
  },
});
const NOTE = Object.freeze({
  type: 'object', additionalProperties: false, required: ['id', 'text', 'by', 'at', 'edited_at', 'from_reply'],
  properties: {
    id: { type: 'string' },
    text: { type: 'string' },
    by: BY,
    at: { type: ['number', 'null'], description: 'When, in milliseconds since 1970.' },
    edited_at: { type: ['number', 'null'] },
    from_reply: { type: 'boolean', description: 'Taken from an agent\'s final reply (a turn summary it did not write).' },
  },
});

const READ_AT = Object.freeze({ type: ['string', 'null'], description: 'Long work: the last step whose state held all it read. A change recorded between that step and this one was made while it was computed, and is not in its result. Null for every other step.' });

const STEP = Object.freeze({
  type: 'object', additionalProperties: false,
  required: ['id', 'parent', 'kind', 'squash', 'label', 'sentence', 'type', 'v', 'code', 'origin', 'agent', 'host', 'turn', 'at', 'read_at', 'status', 'note', 'touches', 'group', 'shown'],
  properties: {
    id: { type: 'string' },
    parent: { type: ['string', 'null'] },
    kind: { enum: [...STEP_KINDS], description: 'root (the opening step), action, outside (a change made outside an action) or squashed (several steps merged into one, or what changed while recording was paused).' },
    squash: { enum: [...SQUASH_CAUSES, null], description: 'Why a squashed step was made (paused, steps, clear, share); null for every other kind.' },
    label: { type: 'string', description: 'Its label, as its history row shows it: the act and its value in a few words.' },
    sentence: { type: ['string', 'null'], description: 'What it did in full, as the methods text says it: on which cells and fields, with which inputs and results (null but for an action, whose label says it whole).' },
    type: { type: ['string', 'null'], description: 'The action it applied (null for the opening step and a squashed step).' },
    v: { type: ['integer', 'null'], description: 'The version of the action\'s parameters it was recorded with (null but for an action).' },
    code: { type: ['string', 'null'], description: 'The step as one line of pseudocode.' },
    origin: { type: 'string', description: 'Who took it: user, agent, host (a notebook), session, replay, startup.' },
    agent: { type: ['string', 'null'], description: 'The agent that took it (Claude, ChatGPT), for an agent\'s step.' },
    host: { type: ['string', 'null'], description: 'The notebook host (Python, R), for a host\'s step.' },
    turn: { type: ['string', 'null'], description: 'The agent turn it belongs to (one click undoes a turn).' },
    at: { type: 'number', description: 'When, in milliseconds since 1970.' },
    read_at: READ_AT,
    status: { type: 'string', enum: ['applied', 'unapplicable'] },
    note: { type: ['string', 'null'], description: 'Why a step no longer applies.' },
    touches: { type: 'array', items: { type: 'string' }, description: 'The state it changed.' },
    group: { type: ['string', 'null'], description: 'The group it is in (its id; history_summary names the groups), or null.' },
    shown: { type: 'boolean', description: 'On the path to the step shown now.' },
    params: {
      type: 'array', description: 'Its parameters, each as a label and a value in words (fields: params).',
      items: { type: 'object', additionalProperties: false, required: ['label', 'value'], properties: { label: { type: 'string' }, value: { type: 'string' } } },
    },
    notes: { type: 'array', items: NOTE, description: 'Its notes (fields: notes).' },
    bookmark: { type: ['string', 'null'], description: 'Its bookmark (fields: bookmark).' },
  },
});

/** What `history.get` may add to each step (`fields`). */
const HISTORY_STEP_FIELDS = Object.freeze(['params', 'notes', 'bookmark']);
const REPLAY_REPORT = Object.freeze({
  type: 'array',
  description: 'Every step replayed and what became of it.',
  items: {
    type: 'object', additionalProperties: false, required: ['source', 'label', 'outcome', 'step', 'reason', 'missing', 'note'],
    properties: {
      source: { type: 'string', description: 'The step replayed.' },
      label: { type: 'string' },
      outcome: { enum: [...REPLAY_OUTCOMES] },
      step: { type: ['string', 'null'], description: 'The step it became here.' },
      reason: { type: ['string', 'null'], description: 'Why it was not applied.' },
      missing: {
        oneOf: [
          {
            type: 'object', additionalProperties: false, required: ['kind', 'name', 'field'],
            properties: {
              kind: { enum: [...REPLAY_MISSING_KINDS] },
              name: { type: 'string', description: 'The name the step gave.' },
              field: { type: ['string', 'null'], description: 'For a category, the field it was looked for in.' },
            },
          },
          { type: 'null' },
        ],
        description: 'The name it gave that resolves to nothing here (a field, a category or a gene): replay again with a mapping that uses another.',
      },
      note: { type: ['string', 'null'], description: 'What to check of a step applied on another dataset: a cell it named, left out; a category it names by a number alone (a cluster), which is another group of cells there.' },
    },
  },
});
const NEW_BRANCH = Object.freeze({
  type: 'object', additionalProperties: false, required: ['branch', 'head', 'report'],
  properties: {
    branch: { oneOf: [ID_NAME, { type: 'null', description: 'No step applied, so no branch was made.' }] },
    head: HEAD,
    report: REPLAY_REPORT,
  },
});
const TEXT_RESULT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['history', 'branch', 'to', 'text'],
  properties: { history: ID_NAME, branch: ID_NAME, to: { type: 'string', description: 'The last step covered.' }, text: { type: 'string' } },
});
const NAME_MAP = Object.freeze({
  type: 'array',
  items: {
    type: 'object', additionalProperties: false, required: ['from', 'to'],
    properties: { from: { type: 'string', minLength: 1 }, to: { type: 'string', minLength: 1 } },
  },
});
const MAPPING = Object.freeze({
  type: 'object', additionalProperties: false, required: [],
  description: 'Names to use in place of the recorded ones, each from its recorded name (the replay report offers them: a step\'s missing names what matched nothing here). A category is named by its field\'s recorded key.',
  properties: {
    fields: { ...NAME_MAP, default: [], description: 'obs fields: recorded key → key here.' },
    categories: {
      type: 'array', default: [], description: 'Categories: in a field (its recorded key), recorded label → label here.',
      items: {
        type: 'object', additionalProperties: false, required: ['field', 'from', 'to'],
        properties: { field: { type: 'string', minLength: 1 }, from: { type: 'string', minLength: 1 }, to: { type: 'string', minLength: 1 } },
      },
    },
    genes: { ...NAME_MAP, default: [], description: 'Genes: recorded name → name here.' },
  },
});
const NOTE_TARGET = Object.freeze({
  description: 'What the note is on: a step, a branch, a group, a turn, or a history itself.',
  examples: [{ step: 's3' }],
  oneOf: [
    { type: 'object', additionalProperties: false, required: ['step'], properties: { step: ANY_STEP_ID, history: HISTORY } },
    { type: 'object', additionalProperties: false, required: ['branch'], properties: { branch: BRANCH, history: HISTORY } },
    { type: 'object', additionalProperties: false, required: ['group'], properties: { group: GROUP_REF, history: HISTORY } },
    { type: 'object', additionalProperties: false, required: ['turn'], properties: { turn: TURN_ID, history: HISTORY } },
    { type: 'object', additionalProperties: false, required: ['history'], properties: { history: HISTORY_REQUIRED } },
  ],
});
const STEP_REF = Object.freeze({
  type: 'object', additionalProperties: false, required: ['step'],
  properties: { step: ANY_STEP_ID, history: HISTORY },
});
const SQUASHED = Object.freeze({
  oneOf: [
    {
      type: 'object', additionalProperties: false, required: ['cause', 'count', 'by', 'carried'],
      properties: {
        cause: { enum: [...SQUASH_CAUSES], description: 'paused (changed while recording was paused), steps (merged into one), clear (the history cleared, the state kept), share (a state shared without its history).' },
        count: { type: ['integer', 'null'], description: 'The steps it replaced; null when none was recorded (paused) or the count was left out (share).' },
        by: { type: 'array', items: BY, description: 'Everyone who acted in what it replaced.' },
        carried: {
          type: 'object', additionalProperties: false, required: ['notes', 'bookmarks'],
          description: 'The notes (now its own) and bookmarks of the steps it replaced.',
          properties: { notes: { type: 'array', items: { type: 'string' } }, bookmarks: { type: 'array', items: { type: 'string' } } },
        },
      },
    },
    { type: 'null', description: 'Not a squashed step.' },
  ],
});
const CONTENT = Object.freeze({
  enum: [...SHARE_CONTENTS], default: 'history',
  description: 'history: the histories and branches with their values; state: the current state only, without its history (one squashed step "Shared state"); steps: the steps only, no cells or values (a replay plan for any dataset).',
});
/** What a file can be: a share's contents, or the starting view of a catalog. */
const FILE_CONTENT = Object.freeze({
  enum: [...SHARE_CONTENTS, STARTING_VIEW], default: 'history',
  description: `${CONTENT.description.replace(/\.$/, '')}; starting-view: what is shown now as the view a catalog (datasets.json) opens this dataset in, with nothing a person made and every cell open; of the other parameters it takes dataset_id and file only.`,
});
const RESULTS = Object.freeze({
  enum: [...SHARE_RESULTS], default: 'include',
  description: 'Analysis results, and the values of computed results (a clustering, an embedding): include them, or leave them out to compute again on open from their recorded inputs (smaller; always so for steps).',
});
const INTERMEDIATES = Object.freeze({
  enum: [...SHARE_INTERMEDIATES], default: 'recompute',
  description: 'What was computed on the way to a result (a neighbor graph): leave its values out to compute again when first needed, or include them (larger; never for steps).',
});
const LIBRARY = Object.freeze({
  enum: [...SHARE_LIBRARY], default: 'include',
  description: 'The person\'s own library files (gene sets, networks, interactions, cell type models) the steps name: include them, so a result can be made again from the file, or leave them out (their names stay in the steps).',
});

function object(required, properties) {
  return { type: 'object', additionalProperties: false, required, properties };
}

/** Pseudocode arguments: each given parameter as `name=value`, in schema order. */
function args(params, order) {
  return order.filter(key => params[key] !== undefined).map(key => `${key}=${JSON.stringify(params[key])}`).join(', ');
}

function onHistory(params, quote = PLAIN_QUOTE) {
  return params.history === undefined ? '' : ` of history ${quote(params.history)}`;
}

/**
 * A step as the person reads it in the State panel: "step 3" (its number),
 * never its id ("s3"), which only an agent's calls use; a step named another
 * way (a bookmark) by its name.
 */
function stepWords(step, quote = PLAIN_QUOTE) {
  return HISTORY_ID_PATTERNS.step.test(step) ? `step ${idNumber(step)}` : `step ${quote(step)}`;
}

/** A revert's label and its sentence: "Reverted step 12". */
const revertedWords = (params, outcome, quote = PLAIN_QUOTE) => `Reverted ${stepWords(params.step, quote)}`;

/** Steps `from` to `to` as the person reads them ("steps 4 to 9"). */
function stepsWords(from, to, quote = PLAIN_QUOTE) {
  return `steps ${stepWords(from, quote).slice(5)} to ${stepWords(to, quote).slice(5)}`;
}

function targetText(target, quote = PLAIN_QUOTE) {
  if (target.step !== undefined) return stepWords(target.step, quote);
  if (target.branch !== undefined) return `branch ${quote(target.branch)}`;
  if (target.turn !== undefined) return 'a turn';
  return `history ${quote(target.history)}`;
}

/**
 * The history's actions every surface reaches (the State panel, agents,
 * Python, R). The undo, redo and jump of `history.js`, and `history.get`,
 * are provided now.
 */
export const historyActions = Object.freeze([
  defineAction({
    type: 'history.get',
    title: 'Read the history',
    summary: 'The steps taken on this dataset, who took each (person, agent, notebook), branches and the step shown.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        history: HISTORY,
        branch: { ...BRANCH, description: 'The path to this branch\'s tip (by its name or id) instead of the path to the step shown; not with all_branches.' },
        all_branches: { type: 'boolean', default: false, description: 'Every branch, not only the path to the step shown.' },
        since: { type: 'number', description: 'Only the steps recorded at or after this time (milliseconds since 1970: a step\'s "at"), so a second read lists what came since.' },
        limit: { type: 'integer', minimum: 1, default: HISTORY_PAGE_STEPS, description: `The steps of one page (${HISTORY_PAGE_STEPS} when left out: well under what a tool result carries).` },
        cursor: { type: 'string', minLength: 1, examples: ['s200'], description: 'Where the page starts: the next of the last page (its last step\'s id); the first page when left out.' },
        fields: {
          type: 'array', uniqueItems: true, items: { enum: [...HISTORY_STEP_FIELDS] },
          description: 'What to add to each step: params (each parameter in words), notes, bookmark.',
        },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['history', 'histories', 'head', 'now', 'branches', 'steps', 'total', 'next'],
      properties: {
        history: {
          type: 'object', additionalProperties: false, required: ['id', 'name'],
          properties: { id: { type: 'string' }, name: { type: 'string' } },
        },
        histories: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['id', 'name', 'active'],
            properties: { id: { type: 'string' }, name: { type: 'string' }, active: { type: 'boolean' } },
          },
        },
        head: { type: 'string', description: 'The step shown now.' },
        now: { type: 'number', description: 'The time of this answer, in milliseconds since 1970 as a step\'s "at".' },
        branches: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'tip', 'active'],
            properties: { name: { type: 'string' }, tip: { type: 'string' }, active: { type: 'boolean' } },
          },
        },
        steps: { type: 'array', items: STEP, description: 'One page, root first: a path in the order the work was computed (a step that landed after later changes stands where it read its inputs, read_at); every branch as recorded, parents before children.' },
        total: { type: 'integer', description: 'Steps on every page (the path to the step shown, or every branch).' },
        next: { type: ['string', 'null'], description: 'The cursor of the next page; null on the last.' },
      },
    },
    describe: () => 'Read the history',
    code: params => `get_history(${args(params, ['all_branches', 'limit', 'cursor'])})`,
  }),
  defineAction({
    type: 'history.summary',
    title: 'Summarize the history',
    summary: 'The history at a glance: histories, branches (fork step, tip, steps, main, locked, archived), bookmarks, turns, stale results and what is in Recently deleted, the newest first, without the steps; the notes on the history, each branch, group and turn in full (a shared session\'s notes are its sender\'s account). Read it before acting on the history.',
    group: GROUP,
    params: object([], {
      history: HISTORY,
      deleted: { type: 'integer', minimum: 1, default: HISTORY_SUMMARY_DELETED, description: `How many entries of Recently deleted to list, the newest first (${HISTORY_SUMMARY_DELETED} when left out).` },
    }),
    reads: [],
    effect: 'read',
    result: object(
      ['history', 'notes', 'histories', 'head', 'active_branch', 'main_branch', 'recording', 'pending', 'steps', 'branches', 'groups', 'bookmarks', 'turns', 'stale', 'recently_deleted'],
      {
        history: ID_NAME,
        notes: { type: 'array', items: NOTE, description: 'The notes on the history itself (the methods paragraph\'s opening).' },
        histories: {
          type: 'array', description: 'Every history not removed.',
          items: object(['id', 'name', 'active', 'steps', 'start'], {
            id: { type: 'string' }, name: { type: 'string' }, active: { type: 'boolean' }, steps: { type: 'integer' },
            start: { enum: [...HISTORY_START_KINDS], description: 'What it started from.' },
          }),
        },
        head: HEAD,
        active_branch: { type: 'string' },
        main_branch: { type: 'string' },
        recording: object(['on', 'since'], {
          on: { type: 'boolean', description: 'Whether changes become steps; while paused they apply without one.' },
          since: { type: ['number', 'null'], description: 'When it was paused (milliseconds since 1970); null while recording.' },
        }),
        pending: {
          oneOf: [
            object(['name', 'from'], { name: { type: 'string' }, from: { type: 'string', description: 'The step the next change starts it from.' } }),
            { type: 'null' },
          ],
        },
        steps: { type: 'integer', description: 'Steps of the history, the root included.' },
        branches: {
          type: 'array', description: 'Every branch, in id order (archived ones flagged).',
          items: object(['id', 'name', 'base', 'tip', 'steps', 'main', 'locked', 'archived', 'active', 'notes'], {
            id: { type: 'string' }, name: { type: 'string' },
            base: { type: ['string', 'null'], description: 'The step it forks from.' },
            tip: { type: 'string' }, steps: { type: 'integer', description: 'Its own steps.' },
            main: { type: 'boolean' }, locked: { type: 'boolean' }, archived: { type: 'boolean' }, active: { type: 'boolean' },
            notes: { type: 'array', items: NOTE },
          }),
        },
        groups: {
          type: 'array', description: 'Every group, in id order: a named run of consecutive steps of one branch.',
          items: object(['id', 'name', 'branch', 'first', 'last', 'steps', 'notes'], {
            id: { type: 'string' }, name: { type: 'string' }, branch: { type: 'string' },
            first: { type: 'string', description: 'Its first step.' }, last: { type: 'string', description: 'Its last step.' },
            steps: { type: 'integer' }, notes: { type: 'array', items: NOTE },
          }),
        },
        bookmarks: { type: 'array', items: object(['name', 'step'], { name: { type: 'string' }, step: { type: 'string' } }) },
        turns: {
          type: 'array',
          items: object(['id', 'label', 'by', 'steps', 'branch', 'notes'], {
            id: { type: 'string' }, label: { type: 'string' }, by: BY, steps: { type: 'integer' },
            branch: { type: 'string' }, notes: { type: 'array', items: NOTE, description: 'Its notes; the first is its summary.' },
          }),
        },
        stale: { type: 'integer', description: 'Results whose inputs changed since (history_stale lists them).' },
        recently_deleted: {
          description: 'What Recently deleted holds, of every history (removed ones too) or of the one named. A deleted field is not here: fields_list lists those.',
          ...object(['total', 'entries'], {
            total: { type: 'integer', description: 'Edits of the histories (a delete, a rename, a note) that can still be undone.' },
            entries: {
              type: 'array', description: 'The newest of them, newest first; history_journal_undo restores one by its entry and history.',
              items: object(['entry', 'history', 'label', 'at'], {
                entry: { type: 'string' }, history: { type: 'string', description: 'The id of the history it is of.' },
                label: { type: 'string', description: 'What was done (Deleted branch "Try 2" (4 steps)).' },
                at: { type: ['number', 'null'], description: 'When, in milliseconds since 1970.' },
              }),
            },
          }),
        },
      },
    ),
    describe: () => 'Read the history\'s summary',
    code: params => `history_summary(${args(params, ['history'])})`,
  }),
  defineAction({
    type: 'history.step',
    title: 'Read a step',
    summary: 'One step in full: its sentence, parameters, pseudocode, who took it and when, what it changed and read, its notes and bookmark, and why it is stale.',
    group: GROUP,
    params: object(['step'], { step: ANY_STEP_ID, history: HISTORY }),
    reads: [],
    effect: 'read',
    result: object(
      ['history', 'id', 'parent', 'children', 'branch', 'kind', 'type', 'v', 'label', 'sentence', 'code', 'params', 'by', 'at', 'until', 'merged', 'ms',
        'touches', 'views', 'reads', 'read_at', 'status', 'reason', 'squashed', 'notes', 'bookmark', 'group', 'replay_of', 'stale', 'shown'],
      {
        history: ID_NAME, id: { type: 'string' }, parent: { type: ['string', 'null'] },
        children: { type: 'array', items: { type: 'string' } }, branch: ID_NAME, kind: { enum: [...STEP_KINDS] },
        type: { type: ['string', 'null'] }, v: { type: ['integer', 'null'] }, label: { type: 'string' },
        sentence: { type: ['string', 'null'], description: 'What it did in full, as the methods text says it: on which cells and fields, with which inputs and results (null but for an action).' },
        code: { type: ['string', 'null'] },
        params: {
          type: 'array', description: 'Its parameters as the details show them (cells as counts).',
          items: object(['label', 'value'], { label: { type: 'string' }, value: { type: 'string' } }),
        },
        by: BY,
        at: { type: ['number', 'null'] }, until: { type: ['number', 'null'] },
        merged: { type: 'integer', description: 'Changes merged into it (a drag, a gesture).' },
        ms: { type: ['number', 'null'], description: 'How long its action took.' },
        touches: { type: 'array', items: { enum: [...DOMAIN_IDS] } },
        views: { type: 'array', items: { type: 'string' }, description: 'The views it changed, when several were open and it changed some of them, not all.' },
        reads: { type: 'array', items: { type: 'string' }, description: 'The inputs its result depends on.' },
        read_at: READ_AT,
        status: { enum: [...STEP_STATUSES] }, reason: { type: ['string', 'null'] }, squashed: SQUASHED,
        notes: { type: 'array', items: NOTE }, bookmark: { type: ['string', 'null'] },
        group: { oneOf: [ID_NAME, { type: 'null', description: 'In no group.' }] },
        replay_of: {
          oneOf: [object(['history', 'step'], { history: { type: 'string' }, step: { type: 'string' } }), { type: 'null' }],
        },
        stale: {
          oneOf: [
            object(['cause', 'reasons'], {
              cause: { oneOf: [object(['step', 'label'], { step: { type: 'string' }, label: { type: 'string' } }), { type: 'null' }] },
              reasons: { type: 'array', items: { type: 'string' } },
            }),
            { type: 'null', description: 'Not stale.' },
          ],
        },
        shown: { type: 'boolean', description: 'On the path to the step shown now.' },
      },
    ),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Read ${stepWords(params.step, quote)}`,
    code: params => `history_step(${args(params, ['step', 'history'])})`,
  }),
  defineAction({
    type: 'history.diff',
    title: 'Compare two steps',
    summary: 'What differs between the state after two steps, part by part (filters, labels, highlights, …); the steps may be of two histories.',
    group: GROUP,
    params: object(['a', 'b'], {
      a: { ...STEP_REF, examples: [{ step: 's1' }], description: 'The first step.' },
      b: { ...STEP_REF, examples: [{ step: 's2' }], description: 'The second step.' },
    }),
    reads: [],
    effect: 'read',
    result: object(['a', 'b', 'common', 'domains'], {
      a: object(['history', 'step'], { history: ID_NAME, step: { type: 'string' } }),
      b: object(['history', 'step'], { history: ID_NAME, step: { type: 'string' } }),
      common: { type: ['string', 'null'], description: 'Their last common step (null across histories).' },
      domains: {
        type: 'array',
        items: object(['domain', 'name', 'lines'], {
          domain: { enum: [...DOMAIN_IDS] }, name: { type: 'string' }, lines: { type: 'array', items: { type: 'string' } },
        }),
      },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Compared ${stepWords(params.a.step, quote)} with ${stepWords(params.b.step, quote)}`,
    code: params => `history_diff(${JSON.stringify(params.a.step)}, ${JSON.stringify(params.b.step)})`,
  }),
  defineAction({
    type: 'history.stale',
    title: 'List stale results',
    summary: 'Steps whose result no longer matches its inputs (the cells, the mapping, a highlight changed since), each with the step that made it stale and why.',
    group: GROUP,
    params: object([], { history: HISTORY }),
    reads: [],
    effect: 'read',
    result: object(['history', 'stale'], {
      history: ID_NAME,
      stale: {
        type: 'array',
        items: object(['step', 'label', 'cause', 'reasons'], {
          step: { type: 'string' }, label: { type: 'string' },
          cause: { oneOf: [object(['step', 'label'], { step: { type: 'string' }, label: { type: 'string' } }), { type: 'null' }] },
          reasons: { type: 'array', items: { type: 'string' } },
        }),
      },
    }),
    describe: () => 'Listed stale results',
    code: params => `history_stale(${args(params, ['history'])})`,
  }),
  defineAction({
    type: 'history.search',
    title: 'Search the history',
    summary: 'The steps whose label, sentence, parameters, notes or bookmark match, filtered by who took them, their kind, the part of the state they changed, notes, bookmarks and flags.',
    group: GROUP,
    params: object([], {
      text: { type: 'string', minLength: 1, description: 'Words to find (any case).' },
      by: { enum: ['person', 'agent', 'python', 'r', 'replay', 'outside'], description: 'Who took them.' },
      kind: { enum: ['state', 'view', 'layout'], description: 'What their action changes.' },
      step_kind: { enum: [...STEP_KINDS], description: 'What they are: root, action, outside (changed outside an action) or squashed.' },
      domain: { enum: [...DOMAIN_IDS], description: 'The part of the state they changed.' },
      has_note: { type: 'boolean' },
      bookmarked: { type: 'boolean' },
      flagged: { type: 'boolean', description: 'Stale, or no longer applying.' },
      history: HISTORY,
    }),
    reads: [],
    effect: 'read',
    result: object(['history', 'steps', 'total'], {
      history: ID_NAME,
      steps: { type: 'array', items: { type: 'string' }, description: 'The matching steps, in step order.' },
      total: { type: 'integer', description: 'Steps in the history.' },
    }),
    describe: () => 'Searched the history',
    code: params => `history_search(${args(params, ['text', 'by', 'kind', 'step_kind', 'domain', 'has_note', 'bookmarked', 'flagged', 'history'])})`,
  }),
  defineAction({
    type: 'history.methods',
    title: 'Write the methods paragraph',
    summary: 'The methods paragraph of what is shown (the branch shown up to the step shown), or of a branch named, to its last step: the dataset and its citation, the cells used, each step that changed the analysis, the history\'s notes as its opening, and the Cellucid version.',
    group: GROUP,
    params: object([], { branch: BRANCH, history: HISTORY }),
    reads: [],
    effect: 'read',
    result: TEXT_RESULT,
    describe: () => 'Wrote the methods paragraph',
    code: params => `history_methods(${args(params, ['branch', 'history'])})`,
  }),
  defineAction({
    type: 'history.pseudocode',
    title: 'Write the pseudocode',
    summary: 'The steps of what is shown (the branch shown up to the step shown), or of a branch named, to its last step, as pseudocode: one line each, as recorded.',
    group: GROUP,
    params: object([], { branch: BRANCH, history: HISTORY }),
    reads: [],
    effect: 'read',
    result: TEXT_RESULT,
    describe: () => 'Wrote the pseudocode',
    code: params => `history_pseudocode(${args(params, ['branch', 'history'])})`,
  }),
  defineAction({
    type: 'history.script',
    title: 'Write the history as a script',
    summary: 'The steps of what is shown (the branch shown up to the step shown), or of a branch named, to its last step, as a Python script for scanpy that a person runs on their own file: the cells hidden as conditions on obs, each computation with the lines of its method, the names given to clusters, then marker genes, the comparison of samples (pseudobulk), enrichment and composition, each with the package that does it. It opens with what to install and names what it does not do.',
    group: GROUP,
    params: object([], {
      branch: BRANCH,
      history: HISTORY,
      file: { type: 'string', minLength: 1, examples: ['pbmc.h5ad'], description: 'The file the script reads, a path on the computer it is run on: .h5ad, .zarr or .h5mu. The name the page knows the dataset by when left out.' },
    }),
    reads: [],
    effect: 'read',
    result: object(['history', 'branch', 'to', 'text', 'packages', 'left_out'], {
      ...TEXT_RESULT.properties,
      packages: { type: 'array', items: { type: 'string' }, description: 'What it calls, by the names pip installs.' },
      left_out: {
        type: 'array', description: 'What it does not do, by step.',
        items: object(['step', 'what'], { step: { type: 'integer', description: 'The step\'s number in the methods text and the script.' }, what: { type: 'string' } }),
      },
    }),
    describe: () => 'Wrote the history as a script',
    code: params => `history_script(${args(params, ['branch', 'history', 'file'])})`,
  }),
  defineAction({
    type: 'history.saved.list',
    title: 'List saved states',
    summary: 'The histories kept in this browser (each dataset\'s autosave and the named saves): name, dataset, the histories each holds, steps, size, and whether this version opens them.',
    group: GROUP,
    params: NO_PARAMS,
    reads: [],
    effect: 'read',
    result: object(['saved'], {
      saved: {
        type: 'array', description: 'Most recently written first.',
        items: object(['id', 'kind', 'name', 'dataset', 'this_dataset', 'created_at', 'updated_at', 'steps', 'histories', 'bytes', 'openable', 'in_file'], {
          id: { type: 'string' }, kind: { enum: ['autosave', 'named'] }, name: { type: ['string', 'null'] },
          dataset: object(['id', 'name'], { id: { type: ['string', 'null'] }, name: { type: ['string', 'null'] } }),
          this_dataset: { type: 'boolean', description: 'Kept on the cells of the dataset open now.' },
          created_at: { type: 'number' }, updated_at: { type: 'number' }, steps: { type: 'integer' },
          histories: { type: 'array', items: object(['id', 'name', 'steps'], { id: { type: 'string' }, name: { type: 'string' }, steps: { type: 'integer' } }) },
          bytes: { type: 'integer' }, openable: { type: 'boolean' },
          in_file: { type: 'boolean', description: 'A file holds all of it; false: it is only in this browser, which can remove it.' },
        }),
      },
    }),
    describe: () => 'Listed the saved states',
    code: () => 'history_saved_list()',
  }),
  defineAction({
    type: 'history.saved.delete',
    title: 'Delete a saved state',
    summary: 'Remove one saved state of this browser (an autosave or a named save, by its id from history_saved_list) with every value only it held; it cannot be brought back. The history shown stays open. One an open tab keeps writing, this tab\'s included, is refused (busy) until that tab closes.',
    group: GROUP,
    params: object(['saved'], {
      saved: { type: 'string', minLength: 1, examples: ['state-1'], description: 'Its id (history_saved_list).' },
    }),
    reads: [],
    effect: 'outside',
    confirm: 'deletes-saved',
    acts: { one: 'saved state deleted', other: 'saved states deleted' },
    result: object(['saved', 'name', 'dataset', 'steps'], {
      saved: { type: 'string' }, name: { type: ['string', 'null'] },
      dataset: { type: ['string', 'null'], description: 'The name of its dataset.' }, steps: { type: 'integer' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Deleted the saved state ${quote.bare(params.saved)}`,
    code: params => `history_saved_delete(${JSON.stringify(params.saved)})`,
  }),
  defineAction({
    type: 'history.saved.open',
    title: 'Open a saved state',
    summary: 'Open one saved state of this browser (by its id from history_saved_list) to continue it, as the Session\'s Open… does for the person: its dataset first when another is shown (with the cells it was saved on), then its history, which goes on where it left off (an autosave keeps being written; a named save stays as it was and the history goes on as a new autosave). The history shown before stays kept in this browser while Autosave keeps it (steps it does not keep are asked about first). To apply its steps to the dataset shown instead, use history_replay. A whole-file download is asked about first.',
    group: GROUP,
    params: object(['saved'], {
      saved: { type: 'string', minLength: 1, examples: ['state-1'], description: 'Its id (history_saved_list).' },
    }),
    reads: [],
    effect: 'dataset',
    confirm: 'large-download',
    confirmAt: 'handler',
    result: object(['saved', 'name', 'dataset', 'steps', 'dataset_opened', 'already_shown', 'not_restored'], {
      saved: { type: 'string' },
      name: { type: ['string', 'null'], description: 'Its name; null for an autosave.' },
      dataset: { type: ['string', 'null'], description: 'The name of its dataset, now open.' },
      steps: { type: 'integer' },
      dataset_opened: { type: 'boolean', description: 'Its dataset was opened first (another one was shown).' },
      already_shown: { type: 'boolean', description: 'It is the history shown already, which goes on; nothing was opened.' },
      not_restored: { type: ['string', 'null'], description: 'Null when every part was restored on the values it was saved with. Otherwise what differs, as the person was told: the fields whose cells carry other values now, and each part that could not be restored (a state domain such as the Expression values, a history\'s steps), one sentence each: that part is left as it was shown (a part saved by another version of Cellucid that this one cannot read says so), the rest is restored, and the saved state is kept as it was while the history goes on beside it.' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Opened the saved state ${quote.bare(params.saved)}`,
    code: params => `history_saved_open(${JSON.stringify(params.saved)})`,
  }),
  defineAction({
    type: 'history.undo',
    title: 'Undo',
    summary: 'Show the state before the step shown now (before all of them, when one press made several), as the State panel\'s Undo does; what is undone stays in the history, to redo.',
    group: GROUP,
    params: NO_PARAMS,
    reads: [],
    effect: 'history',
    result: object(['moved', 'head'], {
      moved: { type: 'boolean', description: 'Whether the history moved: not when there was no step to move to (nothing to undo, or nothing to redo).' },
      head: HEAD,
    }),
    describe: () => 'Undid a step',
    code: () => 'undo()',
  }),
  defineAction({
    type: 'history.redo',
    title: 'Redo',
    summary: 'Show the step after the one shown now on the branch last taken, as the State panel\'s Redo does.',
    group: GROUP,
    params: NO_PARAMS,
    reads: [],
    effect: 'history',
    result: object(['moved', 'head'], {
      moved: { type: 'boolean', description: 'Whether the history moved: not when there was no step to move to (nothing to undo, or nothing to redo).' },
      head: HEAD,
    }),
    describe: () => 'Redid a step',
    code: () => 'redo()',
  }),
  defineAction({
    type: 'history.jump',
    title: 'Show a step',
    summary: 'Show the state after any step of the history in use, on any branch, as clicking it in the timeline does; nothing is undone or lost. Name exactly one of step, bookmark or at.',
    group: GROUP,
    params: object([], {
      step: STEP_ID,
      bookmark: { type: 'string', minLength: 1, examples: ['Before reclustering'], description: 'A bookmark\'s name (any case): show the step it marks.' },
      at: { type: 'number', examples: [1767225600000], description: 'A time (milliseconds since 1970): show the last step at or before it on the branch shown.' },
    }),
    reads: [],
    effect: 'history',
    result: object(['head'], { head: HEAD }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.step !== undefined ? `Showed ${stepWords(params.step, quote)}`
      : params.bookmark !== undefined ? `Showed the bookmark ${quote(params.bookmark)}` : 'Showed the step at a time'),
    code: params => `jump(${args(params, ['step', 'bookmark', 'at'])})`,
  }),
  defineAction({
    type: 'history.branch.switch',
    title: 'Switch branch',
    summary: 'Show a branch\'s last step and continue on it; an agent\'s turn continues on it too.',
    group: GROUP,
    params: object(['branch'], { branch: BRANCH, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['branch', 'head'], { branch: ID_NAME, head: HEAD }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Switched to branch ${quote(params.branch)}${onHistory(params, quote)}`,
    code: params => `switch_branch(${args(params, ['branch', 'history'])})`,
  }),
  defineAction({
    type: 'history.branch.create',
    title: 'Branch here',
    summary: 'Show a step and start a new branch from it with the next change (a branch exists from its first step); the name defaults to the next "Branch n".',
    group: GROUP,
    params: object(['step'], { step: STEP_ID, name: NAME }),
    reads: [],
    effect: 'history',
    result: object(['pending', 'from', 'head'], {
      pending: { type: 'string', description: 'The name the next change\'s branch takes.' }, from: { type: 'string' }, head: HEAD,
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.name === undefined ? `Branched from ${stepWords(params.step, quote)}` : `Branched ${quote(params.name)} from ${stepWords(params.step, quote)}`),
    code: params => `branch_here(${args(params, ['step', 'name'])})`,
  }),
  defineAction({
    type: 'history.branch.cancel',
    title: 'Cancel a new branch',
    summary: 'Forget the branch "Branch here" set to start with the next change.',
    group: GROUP,
    params: NO_PARAMS,
    reads: [],
    effect: 'history',
    result: object(['cancelled'], { cancelled: { type: ['string', 'null'], description: 'The name forgotten; null when none was set.' } }),
    describe: () => 'Canceled the new branch',
    code: () => 'cancel_branch()',
  }),
  defineAction({
    type: 'history.branch.rename',
    title: 'Rename a branch',
    summary: 'Give a branch another name, unique in its history.',
    group: GROUP,
    params: object(['branch', 'name'], { branch: BRANCH, name: NAME, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['branch', 'journal'], { branch: ID_NAME, journal: { type: 'string', description: 'Its Recently changed entry.' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Renamed branch ${quote(params.branch)} to ${quote(params.name)}${onHistory(params, quote)}`,
    code: params => `rename_branch(${args(params, ['branch', 'name', 'history'])})`,
  }),
  defineAction({
    type: 'history.branch.archive',
    title: 'Archive a branch',
    summary: 'Hide a branch from the graph and the pickers, or show it again; it is kept and can be shared. Main cannot be archived.',
    group: GROUP,
    params: object(['branch', 'archived'], { branch: BRANCH, archived: { type: 'boolean', examples: [true] }, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['branch', 'archived', 'journal'], { branch: ID_NAME, archived: { type: 'boolean' }, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `${params.archived ? 'Archived' : 'Unarchived'} branch ${quote(params.branch)}${onHistory(params, quote)}`,
    code: params => `archive_branch(${args(params, ['branch', 'archived', 'history'])})`,
  }),
  defineAction({
    type: 'history.branch.set-main',
    title: 'Make a branch main',
    summary: 'Make a branch the history\'s main one, what sharing, replay and loading default to.',
    group: GROUP,
    params: object(['branch'], { branch: BRANCH, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['branch', 'journal'], { branch: ID_NAME, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Made branch ${quote(params.branch)} main${onHistory(params, quote)}`,
    code: params => `set_main_branch(${args(params, ['branch', 'history'])})`,
  }),
  defineAction({
    type: 'history.branch.lock',
    title: 'Lock a branch',
    summary: 'Lock a branch (no new step, rename, delete or compaction until unlocked; a change at its tip starts a new branch), or unlock it.',
    group: GROUP,
    params: object(['branch', 'locked'], { branch: BRANCH, locked: { type: 'boolean', examples: [true] }, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['branch', 'locked', 'journal'], { branch: ID_NAME, locked: { type: 'boolean' }, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `${params.locked ? 'Locked' : 'Unlocked'} branch ${quote(params.branch)}${onHistory(params, quote)}`,
    code: params => `lock_branch(${args(params, ['branch', 'locked', 'history'])})`,
  }),
  defineAction({
    type: 'history.branch.delete',
    title: 'Delete a branch',
    summary: 'Move a branch\'s own steps (those no other branch starts from) to Recently deleted, where they can be restored; with with_sub_branches, the branches that start from it too. Main and locked branches cannot be deleted.',
    group: GROUP,
    params: object(['branch'], {
      branch: BRANCH,
      with_sub_branches: { type: 'boolean', default: false, description: 'Also delete every branch that starts from it.' },
      history: HISTORY,
    }),
    reads: [],
    effect: 'history',
    confirm: 'deletes-saved',
    result: object(['branches', 'steps', 'results', 'kept_views', 'replays', 'absorbed_by', 'head', 'journal'], {
      branches: { type: 'array', items: ID_NAME, description: 'The branches deleted.' },
      steps: { type: 'integer', description: 'Steps moved to Recently deleted.' },
      results: { type: 'integer', description: 'Results computed on them.' },
      kept_views: { type: 'integer', description: 'Kept views elsewhere made from it (they keep their picture).' },
      replays: { type: 'integer', description: 'Histories replayed from it.' },
      absorbed_by: { oneOf: [ID_NAME, { type: 'null' }], description: 'The branch that keeps its shared steps.' },
      head: HEAD,
      journal: { type: 'string', description: 'Its Recently deleted entry.' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Deleted branch ${quote(params.branch)}${params.with_sub_branches ? ' and the branches that start from it' : ''}${onHistory(params, quote)}`,
    code: params => `delete_branch(${args(params, ['branch', 'with_sub_branches', 'history'])})`,
  }),
  defineAction({
    type: 'history.branch.without',
    title: 'Branch without a step',
    summary: 'Make a new branch from a step\'s parent that applies the later steps of the path again without it, by name; nothing existing changes. The report says what did not apply.',
    group: GROUP,
    params: object(['step'], { step: STEP_ID, name: NAME }),
    reads: [],
    effect: 'history',
    result: NEW_BRANCH,
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Branched without ${stepWords(params.step, quote)}`,
    code: params => `branch_without(${args(params, ['step', 'name'])})`,
  }),
  defineAction({
    type: 'history.branch.apply',
    title: 'Apply a branch\'s steps here',
    summary: 'Apply a branch\'s own steps again, by name, on top of the step shown, as a new branch (no values are merged; a step that does not apply here is flagged).',
    group: GROUP,
    params: object(['branch'], { branch: BRANCH, name: NAME, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: NEW_BRANCH,
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Applied the steps of branch ${quote(params.branch)} here${onHistory(params, quote)}`,
    code: params => `apply_branch(${args(params, ['branch', 'name', 'history'])})`,
  }),
  defineAction({
    type: 'history.verify',
    title: 'Verify a branch',
    summary: 'Replay a branch on this dataset into a scratch history and compare every part of the state at the end with its last step: reproduced exactly, or the first step whose values differ.',
    group: GROUP,
    params: object(['branch'], {
      branch: BRANCH, history: HISTORY,
      keep: { type: 'boolean', default: false, description: 'Keep the scratch history afterwards.' },
    }),
    reads: [],
    effect: 'history',
    awaitsOpening: true,
    result: object(['reproduced', 'steps', 'domains', 'scratch'], {
      reproduced: { type: 'boolean' },
      steps: { type: 'integer', description: 'Steps replayed.' },
      domains: {
        type: 'array', description: 'Each part of the state that differs.',
        items: object(['domain', 'first_step', 'lines'], {
          domain: { enum: [...DOMAIN_IDS] }, first_step: { type: ['string', 'null'] }, lines: { type: 'array', items: { type: 'string' } },
        }),
      },
      scratch: { oneOf: [ID_NAME, { type: 'null', description: 'Removed.' }] },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Verified branch ${quote(params.branch)}${onHistory(params, quote)}`,
    code: params => `verify_branch(${args(params, ['branch', 'history', 'keep'])})`,
  }),
  defineAction({
    type: 'history.step.delete',
    title: 'Delete a step',
    summary: 'Move one step to Recently deleted; only the later steps that changed or read what it changed are applied again, and one that no longer applies is kept, flagged.',
    group: GROUP,
    params: object(['step'], { step: STEP_ID }),
    reads: [],
    effect: 'history',
    confirm: 'deletes-saved',
    result: object(['reapplied', 'flagged', 'head', 'journal'], {
      reapplied: { type: 'array', items: { type: 'string' }, description: 'Steps applied again.' },
      flagged: {
        type: 'array', description: 'Steps that no longer apply.',
        items: object(['step', 'reason'], { step: { type: 'string' }, reason: { type: 'string' } }),
      },
      head: HEAD,
      journal: { type: 'string', description: 'Its Recently deleted entry.' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Deleted ${stepWords(params.step, quote)}`,
    code: params => `delete_step(${JSON.stringify(params.step)})`,
  }),
  defineAction({
    type: 'history.step.revert',
    title: 'Revert a step',
    summary: 'Add a step that puts back exactly what a step changed, when no later step on the path changed the same parts (else use Branch without a step).',
    group: GROUP,
    params: object(['step'], { step: STEP_ID }),
    touches: [...DOMAIN_IDS],
    reads: [],
    context: ['history'],
    effect: 'state',
    outcome: { reverted: 'name' },
    describe: revertedWords,
    sentence: revertedWords,
    code: params => `revert_step(${JSON.stringify(params.step)})`,
  }),
  defineAction({
    type: 'history.squash',
    title: 'Merge steps into one',
    summary: 'Replace consecutive steps of one branch (from first to last, whole turns; a group\'s are its steps) with one squashed step from the first one\'s state to the last one\'s; elsewhere it replays as values only. Refused when another branch starts inside; the steps go to Recently deleted. An agent squashes only its own turn\'s steps.',
    group: GROUP,
    params: object(['from', 'to'], {
      from: { ...STEP_ID, examples: ['s4'], description: 'The first step to merge.' },
      to: { ...STEP_ID, examples: ['s9'], description: 'The last step to merge.' },
    }),
    reads: [],
    effect: 'history',
    confirm: 'deletes-saved',
    result: object(['step', 'squashed', 'groups_removed', 'head', 'journal'], {
      step: { type: 'string', description: 'The squashed step.' },
      squashed: { type: 'integer', description: 'Steps it replaced.' },
      groups_removed: { type: 'array', items: ID_NAME, description: 'Groups that held only these steps, removed with them.' },
      head: HEAD,
      journal: { type: 'string', description: 'Its Recently deleted entry.' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Merged ${stepsWords(params.from, params.to, quote)} into one`,
    code: params => `squash(${JSON.stringify(params.from)}, ${JSON.stringify(params.to)})`,
  }),
  defineAction({
    type: 'history.clear',
    title: 'Clear the history',
    summary: 'Start the branch "Fresh start" from the opening step with nothing behind it: keeping the state shown (one squashed step from the dataset as opened to it), or from the dataset as opened (the branch starts with the next change). Every branch stays, archivable; either way it is kept in Recently changed and can be undone there.',
    group: GROUP,
    params: object(['keep_state'], {
      keep_state: { type: 'boolean', examples: [true], description: 'True keeps the state shown as one step; false starts over from the dataset as opened.' },
    }),
    reads: [],
    effect: 'history',
    confirm: 'deletes-saved',
    result: object(['branch', 'head', 'journal'], {
      branch: { oneOf: [ID_NAME, { type: 'null', description: 'Not made yet: it starts with the next change.' }] },
      head: HEAD,
      journal: { type: 'string', description: 'Its Recently changed entry.' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.keep_state ? 'Cleared the history, keeping the state' : 'Cleared the history, starting over'),
    code: params => `clear_history(keep_state=${params.keep_state ? 'True' : 'False'})`,
  }),
  defineAction({
    type: 'history.recording.pause',
    title: 'Pause recording',
    summary: 'Pause a history: changes still apply but make no step until it is resumed, and an agent\'s change cannot be undone on its own meanwhile.',
    group: GROUP,
    params: object([], { history: HISTORY }),
    reads: [],
    effect: 'history',
    confirm: 'pauses-recording',
    result: object(['since', 'head'], {
      since: { type: ['number', 'null'], description: 'When it was paused (milliseconds since 1970).' },
      head: HEAD,
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Paused recording${onHistory(params, quote)}`,
    code: params => `pause_history(${args(params, ['history'])})`,
  }),
  defineAction({
    type: 'history.recording.resume',
    title: 'Resume recording',
    summary: 'Record again: what differs from the step shown becomes one squashed step ("While paused: …"), by everyone who acted meanwhile; nothing when nothing differs.',
    group: GROUP,
    params: object([], { history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['squashed', 'head'], {
      squashed: { type: ['string', 'null'], description: 'The squashed step resuming made; null when nothing differed.' },
      head: HEAD,
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Resumed recording${onHistory(params, quote)}`,
    code: params => `resume_history(${args(params, ['history'])})`,
  }),
  defineAction({
    type: 'history.group.create',
    title: 'Group steps',
    summary: 'Name a run of consecutive steps of one branch as a group (a folder; nothing is changed or merged). It holds whole turns; a step is in one group at most. Group a multi-step analysis under a short name.',
    group: GROUP,
    params: object(['from', 'to', 'name'], {
      from: { ...STEP_ID, examples: ['s4'], description: 'Its first step.' },
      to: { ...STEP_ID, examples: ['s9'], description: 'Its last step.' },
      name: { ...NAME, examples: ['QC'] },
      as_one: { type: 'boolean', default: false, description: 'Undo and redo take its steps together.' },
    }),
    reads: [],
    effect: 'history',
    result: object(['group', 'steps', 'journal'], {
      group: ID_NAME, steps: { type: 'integer', description: 'Steps in it.' }, journal: { type: 'string', description: 'Its Recently changed entry.' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Grouped ${stepsWords(params.from, params.to, quote)} as ${quote(params.name)}`,
    code: params => `group_steps(${JSON.stringify(params.from)}, ${JSON.stringify(params.to)}, ${JSON.stringify(params.name)}${params.as_one === true ? ', as_one=True' : ''})`,
  }),
  defineAction({
    type: 'history.group.rename',
    title: 'Rename a group',
    summary: 'Give a group another name, unique in its history.',
    group: GROUP,
    params: object(['group', 'name'], { group: GROUP_REF, name: NAME, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['group', 'journal'], { group: ID_NAME, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Renamed the group ${quote(params.group)} to ${quote(params.name)}${onHistory(params, quote)}`,
    code: params => `rename_group(${args(params, ['group', 'name', 'history'])})`,
  }),
  defineAction({
    type: 'history.group.extend',
    title: 'Add steps to a group',
    summary: 'Extend a group to a later step of its branch, taking in every step between (whole turns, none of another group). A turn\'s later steps join its group by themselves.',
    group: GROUP,
    params: object(['group', 'to'], {
      group: GROUP_REF,
      to: { ...ANY_STEP_ID, examples: ['s12'], description: 'Its new last step.' },
      history: HISTORY,
    }),
    reads: [],
    effect: 'history',
    result: object(['group', 'steps', 'journal'], { group: ID_NAME, steps: { type: 'integer', description: 'Steps in it now.' }, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Extended the group ${quote(params.group)} to ${stepWords(params.to, quote)}${onHistory(params, quote)}`,
    code: params => `extend_group(${args(params, ['group', 'to', 'history'])})`,
  }),
  defineAction({
    type: 'history.group.remove',
    title: 'Ungroup',
    summary: 'Remove a group; its steps stay as they are.',
    group: GROUP,
    params: object(['group'], { group: GROUP_REF, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['group', 'journal'], { group: ID_NAME, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Ungrouped ${quote(params.group)}${onHistory(params, quote)}`,
    code: params => `ungroup(${args(params, ['group', 'history'])})`,
  }),
  defineAction({
    type: 'history.note.add',
    title: 'Add a note',
    summary: 'Write a note on a step, a branch, a turn or a history. End each turn that changed something with a one-line summary note on the turn.',
    group: GROUP,
    params: object(['target', 'text'], {
      target: NOTE_TARGET, text: TEXT,
      from_reply: { type: 'boolean', default: false, description: 'Taken from the agent\'s final reply (the turn summary written for an agent that wrote none).' },
    }),
    reads: [],
    effect: 'history',
    result: object(['note', 'journal'], { note: { type: 'string' }, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Added a note on ${targetText(params.target, quote)}`,
    code: params => `add_note(${JSON.stringify(params.target)}, ${JSON.stringify(params.text)})`,
  }),
  defineAction({
    type: 'history.note.edit',
    title: 'Edit a note',
    summary: 'Change a note\'s text. An agent edits only its own notes; the person edits any.',
    group: GROUP,
    params: object(['note', 'text'], { note: NOTE_ID, text: TEXT, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['note', 'journal'], { note: { type: 'string' }, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => 'Edited a note',
    code: params => `edit_note(${args(params, ['note', 'text', 'history'])})`,
  }),
  defineAction({
    type: 'history.note.remove',
    title: 'Remove a note',
    summary: 'Remove a note. An agent removes only its own notes; the person removes any.',
    group: GROUP,
    params: object(['note'], { note: NOTE_ID, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['note', 'journal'], { note: { type: 'string' }, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => 'Removed a note',
    code: params => `remove_note(${args(params, ['note', 'history'])})`,
  }),
  defineAction({
    type: 'history.bookmark.set',
    title: 'Bookmark a step',
    summary: 'Give a step a bookmark name, unique in its history (jump to it by name), or remove it with null. Bookmark before destructive or heavy work.',
    group: GROUP,
    params: object(['step', 'name'], {
      step: STEP_ID,
      name: { type: ['string', 'null'], minLength: 1, examples: ['Before reclustering'], description: 'The bookmark, or null to remove it.' },
    }),
    reads: [],
    effect: 'history',
    result: object(['step', 'bookmark', 'journal'], { step: { type: 'string' }, bookmark: { type: ['string', 'null'] }, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.name === null ? `Removed the bookmark of ${stepWords(params.step, quote)}` : `Bookmarked ${stepWords(params.step, quote)} as ${quote(params.name)}`),
    code: params => `bookmark(${JSON.stringify(params.step)}, ${JSON.stringify(params.name)})`,
  }),
  defineAction({
    type: 'history.start',
    title: 'Start another history',
    summary: 'Start a new history, an independent tree of steps on this dataset: from the dataset as opened (the default), or from what is shown.',
    group: GROUP,
    params: object([], {
      start: { enum: ['opened', 'shown'], default: 'opened', description: 'opened: the dataset as it was opened; shown: what is shown now.' },
      name: NAME,
    }),
    reads: [],
    effect: 'history',
    result: object(['history', 'head'], { history: ID_NAME, head: HEAD }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.name === undefined ? 'Started another history' : `Started the history ${quote(params.name)}`),
    code: params => `start_history(${args(params, ['start', 'name'])})`,
  }),
  defineAction({
    type: 'history.use',
    title: 'Use another history',
    summary: 'Show another history\'s step shown and record into it.',
    group: GROUP,
    params: object(['history'], { history: HISTORY_REQUIRED }),
    reads: [],
    effect: 'history',
    result: object(['history', 'head'], { history: ID_NAME, head: HEAD }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Used the history ${quote(params.history)}`,
    code: params => `use_history(${JSON.stringify(params.history)})`,
  }),
  defineAction({
    type: 'history.rename',
    title: 'Rename a history',
    summary: 'Give a history another name, unique among this dataset\'s histories.',
    group: GROUP,
    params: object(['history', 'name'], { history: HISTORY_REQUIRED, name: NAME }),
    reads: [],
    effect: 'history',
    result: object(['history', 'journal'], { history: ID_NAME, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Renamed the history ${quote(params.history)} to ${quote(params.name)}`,
    code: params => `rename_history(${JSON.stringify(params.history)}, ${JSON.stringify(params.name)})`,
  }),
  defineAction({
    type: 'history.remove',
    title: 'Remove a history',
    summary: 'Move a history to Recently deleted, where it can be restored; when it is the one in use, the one used before it is shown first.',
    group: GROUP,
    params: object(['history'], { history: HISTORY_REQUIRED }),
    reads: [],
    effect: 'history',
    confirm: 'deletes-saved',
    result: object(['history', 'shown', 'journal'], { history: ID_NAME, shown: ID_NAME, journal: { type: 'string' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Removed the history ${quote(params.history)}`,
    code: params => `remove_history(${JSON.stringify(params.history)})`,
  }),
  defineAction({
    type: 'history.turn.undo',
    title: 'Undo a turn',
    summary: 'Take back one agent or notebook turn on the branch shown: show the step before it, or, with only_own, delete only the turn\'s own steps (applying the others again) when someone else\'s steps came in between.',
    group: GROUP,
    params: object(['turn'], {
      turn: TURN_ID,
      only_own: { type: 'boolean', default: false, description: 'Delete only the turn\'s own steps, keeping the others (to Recently deleted).' },
    }),
    reads: [],
    effect: 'history',
    result: object(['head', 'removed', 'other_branches', 'journal'], {
      head: HEAD,
      removed: { type: 'integer', description: 'Steps deleted (only_own).' },
      other_branches: { type: 'array', items: ID_NAME, description: 'Branches holding more of its steps, undone there separately.' },
      journal: { type: ['string', 'null'] },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.only_own ? 'Undid only the turn\'s own steps' : 'Undid a turn'),
    code: params => `undo_turn(${args(params, ['turn', 'only_own'])})`,
  }),
  defineAction({
    type: 'history.journal.undo',
    title: 'Restore from Recently deleted',
    summary: 'Undo an edit of the history (a delete, a rename, a note, …) from Recently deleted: exactly as it was when nothing changed it since, else as new objects ("X (restored)", removed steps applied again as a branch). Undoing a rename whose old name was taken since is refused, naming the name to use instead.',
    group: GROUP,
    params: object(['entry'], { entry: JOURNAL_ID, history: HISTORY }),
    reads: [],
    effect: 'history',
    result: object(['entry', 'restored', 'journal', 'branch', 'report'], {
      entry: { type: 'string' },
      restored: { enum: ['exact', 'as-new'] },
      journal: { type: 'string', description: 'The entry the restore itself made (undoable).' },
      branch: { oneOf: [ID_NAME, { type: 'null', description: 'Restored exactly, or no step was applied again.' }], description: 'The first branch a restore as new made of the steps it applied again.' },
      report: { ...REPLAY_REPORT, description: 'The steps a restore as new applied again and what became of each (empty for an exact restore).' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Restored an entry of Recently deleted${onHistory(params, quote)}`,
    code: params => `restore(${args(params, ['entry', 'history'])})`,
  }),
  defineAction({
    type: 'history.journal.empty',
    title: 'Empty Recently deleted',
    summary: 'Drop what Recently deleted keeps (one entry, or all of them) so its values can be freed; it can no longer be restored.',
    group: GROUP,
    params: object([], { entry: JOURNAL_ID, history: HISTORY }),
    reads: [],
    effect: 'history',
    confirm: 'deletes-saved',
    result: object(['purged', 'bytes'], { purged: { type: 'integer' }, bytes: { type: 'integer', description: 'Memory freed.' } }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.entry === undefined ? 'Emptied Recently deleted' : 'Emptied an entry of Recently deleted'),
    code: params => `empty_recently_deleted(${args(params, ['entry', 'history'])})`,
  }),
  defineAction({
    type: 'history.replay',
    title: 'Replay a saved history',
    summary: 'Apply a saved state\'s branch (its main branch when left out) again here, step by step by name, in a new history linked to it; with a mapping, other names are used for fields, categories and genes. The report says what did not match.',
    group: GROUP,
    params: object(['saved'], {
      saved: { type: 'string', minLength: 1, examples: ['state-1'], description: 'The id of a saved state of this browser (history_saved_list).' },
      history: { ...HISTORY, description: 'Its history, by name or id; its history shown when left out.' },
      branch: { ...BRANCH, description: 'Its branch; its main branch when left out.' },
      mapping: MAPPING,
      name: NAME,
    }),
    reads: [],
    effect: 'history',
    awaitsOpening: true,
    result: object(['history', 'report'], { history: ID_NAME, report: REPLAY_REPORT }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Replayed the saved state ${quote(params.saved)}`,
    code: params => `replay(${args(params, ['saved', 'history', 'branch', 'mapping', 'name'])})`,
  }),
  defineAction({
    type: 'history.share',
    title: 'Share the history as a file',
    summary: 'Write a session file to share: the histories and branches chosen (the history in use, its main and shown branches by default), the current state only, or the steps only; with or without notes, conversations, Recently deleted, times and where the dataset opens from. Or the starting view of one\'s own dataset catalog, with the entry to paste into its datasets.json.',
    group: GROUP,
    everyday: true,
    params: object([], {
      include: {
        type: 'array', minItems: 1,
        description: 'The histories to include, each with its branches (its main and shown branches when left out); the history in use when left out.',
        items: object(['history'], {
          history: HISTORY_REQUIRED,
          branches: { type: 'array', items: BRANCH, minItems: 1, uniqueItems: true },
        }),
      },
      content: FILE_CONTENT,
      results: { ...RESULTS, description: `${RESULTS.description} Steps only always recompute, whatever is given.` },
      intermediates: INTERMEDIATES,
      library: LIBRARY,
      notes: { type: 'boolean', default: true, description: 'Notes and bookmarks (never with a state).' },
      chats: { type: 'boolean', default: false, description: 'Conversations kept with the histories (never with a state).' },
      journal: { type: 'boolean', default: false, description: 'Recently deleted (never with a state).' },
      times: { enum: [...SHARE_TIMES], description: 'exact; dates (each rounded down to its day); none. When left out: exact for a history or steps, none for a state.' },
      source: { enum: [...SHARE_SOURCES], default: 'full', description: 'full: the dataset\'s name, its citation and where it opens from; name: its name only.' },
      file: { type: 'string', minLength: 1, examples: ['T cell analysis.cellucid-session'], description: 'The file\'s name (.cellucid-session is added when it does not end so); the dataset\'s name when left out (a starting view\'s: its dataset id).' },
      dataset_id: { type: 'string', minLength: 1, examples: ['islets'], description: 'A starting view only: the id the catalog lists this dataset under; the open dataset\'s own when left out.' },
    }),
    reads: [],
    effect: 'outside',
    awaitsOpening: true,
    awaitsLoads: true,
    confirm: 'writes-file',
    acts: { one: 'file written', other: 'files written' },
    result: object(['file', 'bytes', 'content', 'histories', 'steps'], {
      file: { type: 'string' }, bytes: { type: 'integer' }, content: { enum: [...FILE_CONTENT.enum] },
      histories: { type: 'array', items: ID_NAME }, steps: { type: 'integer', description: 'Steps written.' },
      catalog_entry: {
        ...object(['id', 'session'], {
          id: { type: 'string', description: 'The dataset\'s id in the catalog.' },
          session: object(['path', 'bytes', 'sha256'], { path: { type: 'string' }, bytes: { type: 'integer' }, sha256: { type: 'string' } }),
        }),
        description: 'A starting view only: what its dataset\'s entry of datasets.json then holds as session, the file lying beside it.',
      },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Shared ${{ state: 'the current state', steps: 'the steps', [STARTING_VIEW]: 'the starting view' }[params.content] ?? 'the history'} as a file`,
    code: params => `share_history(${args(params, ['include', 'content', 'results', 'intermediates', 'library', 'notes', 'chats', 'journal', 'times', 'source', 'file', 'dataset_id'])})`,
  }),
  defineAction({
    type: 'history.save',
    title: 'Save the history in this browser',
    summary: 'Keep every history of this dataset, the current state only, or the steps only as a named saved state of this browser (history_saved_list lists them; replay or load it later).',
    group: GROUP,
    params: object([], {
      name: { ...NAME, examples: ['Before reclustering'], description: 'Its name; the dataset\'s name and the time when left out.' },
      content: CONTENT,
      results: RESULTS,
    }),
    reads: [],
    effect: 'outside',
    awaitsOpening: true,
    awaitsLoads: true,
    result: object(['saved', 'name', 'content', 'bytes', 'steps'], {
      saved: { type: 'string', description: 'Its id (history_saved_list).' }, name: { type: 'string' }, content: { enum: [...SHARE_CONTENTS] },
      bytes: { type: 'integer' }, steps: { type: 'integer' },
    }),
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.name === undefined ? 'Saved the history in this browser' : `Saved the history as ${quote(params.name)}`),
    code: params => `save_history(${args(params, ['name', 'content', 'results'])})`,
  }),
  defineAction({
    type: 'history.anndata.save',
    title: 'Save AnnData with this state',
    summary: 'Write a new Cellucid-ready AnnData file (.zarr.zip) of the whole open dataset with the state shown applied, as Python and R apply a session: renamed labels, user-defined fields and highlight groups as obs columns, gene sets in uns and var, computed results, and a record of what was applied; never over the dataset\'s own file. With in_place, add the same to the Zarr folder the dataset was opened from instead (Chrome or Edge).',
    group: GROUP,
    params: object([], {
      file: {
        type: 'string', minLength: 1, examples: ['PBMC annotated.zarr.zip'],
        description: 'The new file\'s name (.zarr.zip is added when it does not end so); "<dataset> with this state.zarr.zip" when left out. Not with in_place.',
      },
      in_place: {
        type: 'boolean',
        description: 'Add to the Zarr folder the dataset was opened from on this computer instead of writing a new file: the folder\'s own elements are never touched (a rename, relabel or recolor of them is left to a copy); only what earlier saves into it wrote is replaced or removed. Refused, saying why, where that is not possible (another browser than Chrome or Edge, a file or a link, a folder not opened with Open…). False when left out.',
      },
      overwrite: {
        type: 'boolean',
        description: 'In a new file, replace what an earlier apply or copy wrote with other values (a computed element of another result, a field, a gene set or a Marker genes result), as Python\'s and R\'s apply take overwrite; such a change is left out, saying so, without it. A save into the folder replaces what earlier saves into it wrote whatever this says. Left out: true for a person\'s own Save (what is shown is what is saved), else false.',
      },
    }),
    reads: [],
    effect: 'outside',
    awaitsOpening: true,
    awaitsLoads: true,
    confirm: 'writes-file',
    // Asked once it knows where it writes: a new file (`writes-file`), or the dataset's folder (`writes-dataset`).
    confirmAt: 'handler',
    acts: { one: 'AnnData saved', other: 'AnnData saves' },
    result: object(['file', 'to', 'bytes', 'layout', 'cells', 'history', 'branch', 'step', 'applied', 'rows', 'left_out'], {
      file: { type: 'string', description: 'The file\'s name, or the folder\'s.' },
      to: { enum: ['file', 'download', 'folder'], description: 'file: a file the person chose in the save dialog; download: the browser\'s downloads, or where a script\'s save_to says; folder: the dataset\'s own Zarr folder (in_place).' },
      bytes: { type: ['integer', 'null'], description: 'The new file\'s size; null for a save into the folder.' },
      layout: { enum: ['anndata', 'mudata'], description: 'A Cellucid-ready AnnData, or a MuData for a dataset of several modalities.' },
      cells: { type: 'integer', description: 'Cells written: every cell of the dataset, whichever were open.' },
      history: ID_NAME,
      branch: ID_NAME,
      step: { type: 'string', description: 'The step applied: the one shown.' },
      applied: { type: 'boolean', description: 'False when every change was in the dataset already (no record added).' },
      rows: {
        type: 'array', description: 'Every change of the apply plan, in domain order, as Python and R plan it.',
        items: object(['kind', 'name', 'status', 'cells', 'note'], {
          kind: { enum: [...APPLY_ROW_KINDS] },
          name: { type: 'string' },
          status: { enum: [...APPLY_ROW_STATUSES] },
          cells: { type: ['integer', 'null'], description: 'The cells it marks or labels.' },
          note: { type: ['string', 'null'], description: 'Why, when not applied or replaced.' },
        }),
      },
      left_out: { type: 'array', items: { type: 'string' }, description: 'What the copy (or the folder) does not hold of the state, or of the dataset, one sentence each.' },
    }),
    describe: params => (params.in_place === true ? 'Saved this state into the dataset\'s folder' : 'Saved an AnnData copy with this state'),
    code: params => `save_anndata(${args(params, ['file', 'in_place', 'overwrite'])})`,
  }),
  defineAction({
    type: 'history.report',
    title: 'Make the printable report',
    summary: 'The State panel\'s printable report of the branch shown up to the step shown (the dataset, the methods text, every step with who took it, its parameters, what it changed and its notes, then the pseudocode), as an .html file the person receives (asked first) or as its text; with pictures of the views after the steps chosen (a file only). Or the methods text alone, as a .txt file.',
    group: GROUP,
    everyday: true,
    params: object([], {
      as: { enum: ['file', 'text', 'methods', 'script'], default: 'file', description: 'file: an .html file downloaded to the person\'s computer, which they open, print or save as PDF; text: the same HTML document in the result (no pictures); methods: a .txt file of the methods text alone (what history_methods answers); script: a .py file of the steps as a script for scanpy (what history_script answers).' },
      pictures: {
        oneOf: [
          { enum: ['none', 'default'], description: 'none; or default: the bookmarks, the last step of each group and the step shown.' },
          { type: 'array', items: STEP_ID, minItems: 1, uniqueItems: true, description: 'These steps of the branch shown.' },
        ],
        default: 'none',
        description: 'The steps that get a picture of the views after them (each is shown in turn and drawn, then the history returns to the step shown). A file only.',
      },
      file: { type: 'string', minLength: 1, examples: ['T cell analysis report.html'], description: 'The file\'s name (its ending is added when it has none: .html, .txt for the methods, which may be .md, or .py for the script); the dataset\'s name and "history report" ("methods", "script") when left out.' },
    }),
    reads: [],
    effect: 'outside',
    awaitsOpening: true,
    confirm: 'writes-file',
    acts: { one: 'report written', other: 'reports written', when: params => params.as !== 'text' },
    confirmAt: 'handler',
    result: object(['as', 'history', 'branch', 'to', 'steps', 'pictures', 'file', 'bytes', 'html'], {
      as: { enum: ['file', 'text', 'methods', 'script'] },
      history: ID_NAME,
      branch: ID_NAME,
      to: { type: ['string', 'null'], description: 'The last step it covers, or null at the branch\'s tip.' },
      steps: { type: 'integer', description: 'Steps in it.' },
      pictures: { type: 'integer', description: 'Pictures in it.' },
      file: { type: ['string', 'null'], description: 'The file written (none as text).' },
      bytes: { type: 'integer', description: 'Its size.' },
      html: { type: ['string', 'null'], description: 'The report as one HTML document (as text).' },
    }),
    describe: params => ({ text: 'Read the printable report', methods: 'Wrote the methods text as a file', script: 'Wrote the history as a script file' }[params.as] ?? 'Wrote the printable report as a file'),
    code: params => `history_report(${args(params, ['as', 'pictures', 'file'])})`,
  }),
  defineAction({
    type: 'history.tour.start',
    title: 'Start the guided tour',
    summary: 'Play the State panel\'s guided tour of the branch shown, from the opening to the step shown: each step is shown in turn with its caption and notes (a camera step is flown to), for a talk or a class. It returns once the tour plays; the person pauses, steps or stops it, or history_tour_stop does.',
    group: GROUP,
    params: NO_PARAMS,
    reads: [],
    effect: 'history',
    result: object(['history', 'branch', 'steps', 'returns_to'], {
      history: ID_NAME,
      branch: ID_NAME,
      steps: { type: 'integer', description: 'Steps the tour shows after the opening.' },
      returns_to: { type: 'string', description: 'The step shown again when the tour ends.' },
    }),
    describe: () => 'Started the guided tour',
    code: () => 'tour_start()',
  }),
  defineAction({
    type: 'history.tour.stop',
    title: 'Stop the guided tour',
    summary: 'Stop the guided tour, as its Stop button does: the history returns to the step shown before it began (unless the person made a step meanwhile).',
    group: GROUP,
    params: NO_PARAMS,
    reads: [],
    effect: 'history',
    result: object(['stopped', 'head'], {
      stopped: { type: 'boolean', description: 'False when no tour was playing.' },
      head: { type: ['string', 'null'], description: 'The step shown now.' },
    }),
    describe: () => 'Stopped the guided tour',
    code: () => 'tour_stop()',
  }),
]);

/**
 * What a `history.share` or `history.save` writes, from its parameters (the
 * catalog's defaults applied): one rule for the panel, agents, Python and R.
 * A state names nobody and keeps no notes, conversations, Recently deleted or
 * times unless asked; steps only never hold results, nor the values of
 * computed intermediates. A person's own gene-set files go unless left out.
 *
 * @param {{content?: string, results?: string, intermediates?: string, library?: string, notes?: boolean, chats?: boolean, journal?: boolean,
 *   times?: string, source?: string}} params
 * @returns {{content: string, results: string, intermediates: string, library: string, notes: boolean, chats: boolean, journal: boolean,
 *   times: string, source: string}}
 */
export function shareScopeOf({
  content = 'history', results = 'include', intermediates = 'recompute', library = 'include', notes = true, chats = false, journal = false, times,
  source = 'full',
}) {
  const state = content === 'state';
  return {
    content,
    results: content === 'steps' ? 'recompute' : results,
    intermediates: content === 'steps' ? 'recompute' : intermediates,
    library,
    notes: state ? false : notes,
    chats: state ? false : chats,
    journal: state ? false : journal,
    times: times ?? (state ? 'none' : 'exact'),
    source,
  };
}
