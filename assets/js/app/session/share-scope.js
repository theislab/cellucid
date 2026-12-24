/**
 * @fileoverview What a Save or a Share chose, made into the histories a
 * session file holds. Pure: no page, no pool
 * reads beyond the values it is handed; importable in Node.
 *
 * A **choice** (`ShareChoice`) names:
 * - `content`: `history` (the histories and branches chosen, with every
 *   value), `state` (Current state: one history of the dataset as
 *   opened and one squashed step "Shared state" holding what is shown), or
 *   `steps` (Steps only: a replay plan, no values and no cells);
 * - `histories` and `branches` (`[{history, branches}]`): which of them
 *   go. A branch brings the steps it starts from: a branch it forks from
 *   comes along up to its fork step (named in the file, not in `scope`);
 * - `notes` (notes and bookmarks), `chats` (conversations; one saved
 *   during a turn ends where the save took it, said so:
 *   `agent/chat/conversation.js` `transcriptForSave`; with them go the
 *   pictures of their figures the page can give, `writeSharedHistory`'s
 *   `figures`), `journal`
 *   (Recently deleted, and with it the histories that are in it);
 * - `times`: `exact`, `dates` (every time rounded down to its UTC day) or
 *   `none` (every time null; the file's own time is then 1970-01-01);
 * - `source`: `full`, or `name` (where the dataset opens from is left out);
 * - `results`: `include`, or `recompute` (each analysis result is left out,
 *   its settings and what it was computed on kept, and computed again when
 *   the file is opened; always so for steps only). The values of the
 *   computed results a person asked for (a clustering, an embedding: a
 *   result with a `final` element) follow it: carried, or left to their
 *   recipes;
 * - `intermediates`: `recompute`, or `include`: the values of what was
 *   computed on the way to a result (a neighbor graph: a result of
 *   intermediate elements alone), likewise;
 * - `library`: `include`, or `leave-out`: the person's own gene-set and
 *   network files the steps shared name go whole (`own-files.js`), so that
 *   what they made can be made again; steps only carry them too, for a
 *   replay needs them.
 *
 * **Computed results** (`carriedComputed`). A `computed` value is plain
 * JSON and is shared as it is; the values of the results it names travel
 * beside the history (`history-file.js`, `manifest.computed`). Every result
 * a value of the file mounts is listed; whether its values go is the two
 * choices above, and whether this browser holds them (one it does not hold
 * travels as its recipe, and is never computed for a save). The cells of
 * every scope a recipe names go with the file, so a recipe can be made
 * again where the file is opened.
 *
 * The defaults are what the dialogs open with: {@link SAVE_DEFAULTS} (all of
 * the history, as a backup, with every value), {@link SHARE_DEFAULTS} (the history shown, its
 * main and shown branches, notes; no conversation or Recently deleted) and
 * {@link STATE_DEFAULTS} (Current state leaves out notes,
 * conversations, who acted and times: what remains is the state's own
 * values and the dataset reference); the last two are the catalog's rule
 * for `history.share` (`shareScopeOf`).
 *
 * @module session/share-scope
 */

import {
  FIRST_BRANCH_ID, ROOT_STEP_ID, SHARE_CONTENTS, SHARE_INTERMEDIATES, SHARE_LIBRARY, SHARE_RESULTS, SHARE_SOURCES, SHARE_TIMES, createBy, createStep,
  createHistory, historyModelDocument, squashedLabel,
} from '../history/model.js';
import { DOMAIN_IDS } from '../actions/domains.js';
import { withoutMarked } from '../actions/schema.js';
import { setOwnDataProperty } from '../../utils/exact-record.js';
import { shareScopeOf } from '../actions/definitions/history.js';
import { hashValue } from '../history/value-pool.js';
import { NO_COMPUTED, NO_PAGE_CHROME, namedComputed, writeHistoryFile } from './history-file.js';
import { actionStamps, appStamp } from './app-stamp.js';
import { isLeftOutResult, leftOutResultOf } from '../analysis/shared/analysis-result-session.js';
import { resultsHeld } from '../state/domains/analysis.js';
import { transcriptForSave } from '../agent/chat/conversation.js';
import { carriedLibrary, ownLibraryNamed } from './own-files.js';
import { PLACES, placePath } from '../../words/place-names.js';
import { geneAxisOfElement } from '../../data/anndata/var-axes.js';
import { valuesName } from '../../data/kept/computed-format.js';
import { ContractError } from '../../utils/errors.js';

/** Save: the whole history as a backup of one's own work. */
export const SAVE_DEFAULTS = Object.freeze({
  content: 'history', histories: null, branches: null, notes: true, chats: false, journal: true, times: 'exact', source: 'full', results: 'include',
  intermediates: 'include', library: 'include',
});

/**
 * Share: the history shown with its main and shown branches, and the notes;
 * what `history.share` writes when its parameters are left out
 * (`shareScopeOf`, the catalog's one rule).
 */
export const SHARE_DEFAULTS = Object.freeze({ ...shareScopeOf({}), histories: 'active', branches: 'main-and-shown' });

/** Current state: the state's values and the dataset reference, nothing of who did what when (`shareScopeOf`). */
export const STATE_DEFAULTS = Object.freeze({ ...shareScopeOf({ content: 'state' }), histories: 'active', branches: 'main-and-shown' });

/** The file's own time when it is shared without times. */
export const TIMELESS_CREATED_AT = '1970-01-01T00:00:00.000Z';

/** The name of the one history of a state shared without its history. */
const SHARED_STATE_HISTORY_NAME = 'Shared state';

const DAY_MS = 24 * 60 * 60 * 1000;

function refuse(code, message) {
  return Object.assign(new RangeError(message), { code });
}

// ---------------------------------------------------------------------------
// Times, wherever the model holds one (its document says which fields: `x-time`).

let timeFieldsOf = null;
/** Record name → {time fields, record fields (field → record name, list or not)}, from the model's document. */
function timeFields() {
  if (timeFieldsOf !== null) return timeFieldsOf;
  const { $defs: defs } = historyModelDocument();
  const refOf = schema => {
    if (schema === undefined) return null;
    if (typeof schema.$ref === 'string') return schema.$ref.split('/').pop();
    if (Array.isArray(schema.anyOf)) return schema.anyOf.map(refOf).find(name => name !== null) ?? null;
    return null;
  };
  timeFieldsOf = new Map(Object.entries(defs).map(([name, def]) => {
    const times = [];
    const records = [];
    for (const [field, schema] of Object.entries(def.properties)) {
      if (schema['x-time'] !== undefined) times.push(field);
      const direct = refOf(schema);
      const item = schema.type === 'array' ? refOf(schema.items) : null;
      if (direct !== null) records.push([field, direct, false]);
      else if (item !== null) records.push([field, item, true]);
    }
    return [name, { times, records }];
  }));
  return timeFieldsOf;
}

/** `record` (of the model's `name`) with every time it holds mapped by `map`; a copy. */
function mapTimes(record, name, map) {
  if (record === null || typeof record !== 'object') return record;
  const { times, records } = timeFields().get(name);
  const out = { ...record };
  for (const field of times) if (Object.hasOwn(out, field) && out[field] !== null) out[field] = map(out[field]);
  for (const [field, inner, many] of records) {
    if (!Object.hasOwn(out, field) || out[field] === null) continue;
    out[field] = many ? out[field].map(item => mapTimes(item, inner, map)) : mapTimes(out[field], inner, map);
  }
  return out;
}

/** The time map a choice's `times` asks for. */
function timeMap(times) {
  if (times === 'exact') return null;
  if (times === 'dates') return at => Math.floor(at / DAY_MS) * DAY_MS;
  return () => null;
}

// ---------------------------------------------------------------------------
// Notes, cells, results

function withoutNotes(history) {
  const strip = item => ({ ...item, notes: [] });
  return {
    ...history,
    notes: [],
    branches: history.branches.map(strip),
    groups: history.groups.map(strip),
    turns: history.turns.map(strip),
    steps: history.steps.map(step => ({
      ...step, notes: [], bookmark: null,
      // A squashed step's carried notes and bookmarks go with them.
      squashed: step.squashed === null ? null : { ...step.squashed, carried: { notes: [], bookmarks: [] } },
    })),
  };
}

/**
 * A history without its conversations: and without what its turns say of
 * them (the conversation and the message that acted), so a file that leaves
 * them out names none. Each turn keeps its label and who acted.
 */
function withoutConversations(history) {
  return { ...history, chats: [], turns: history.turns.map(turn => ({ ...turn, conversation: null, message: null })) };
}

/**
 * Parameters with `null` in place of every value that names cells by their
 * original positions, at any depth: a list of cells (`x-cells`), a value per
 * cell (`x-values`), and one cell (`x-cell`: a root, whose category stays
 * beside it, so the step still runs on the earliest cell of that category);
 * and of what a person's table says of categories (`x-table`: the ages of
 * donors), values of their cells as much. The value itself where it holds
 * none of these.
 */
export function withoutCells(params, schema) {
  return withoutMarked(params, schema, each => each['x-cells'] === true || each['x-values'] === true || each['x-cell'] === true || each['x-table'] === true);
}

/**
 * An `analysis` value without its results (`app/state/domains/analysis.js`:
 * each window's and each docked mode's `{settings, result}`): every `result`
 * beside `settings` becomes the record of a result left out
 * (`analysis-result-session.js` `leftOutResultOf`: its kind and what it was
 * computed on, no payload; null stays null), the settings stay, so opening
 * the file runs each again from them (`recompute-results.js`).
 */
export function analysisWithoutResults(value) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map(analysisWithoutResults);
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    // Keys can be the data's own (a category named `__proto__` too): own properties, never the prototype.
    setOwnDataProperty(out, key, key === 'result' && Object.hasOwn(value, 'settings') ? leftOutResultOf(child) : analysisWithoutResults(child));
  }
  return out;
}

/**
 * The analysis results a file that keeps them carries of the `analysis`
 * values under `hashes`, each named once: a result stands in every value
 * from the step that made it until another takes its place, whatever is
 * opened, set or run beside it. Its kind and what it was computed on
 * (`provenance`) name it, so the same analysis run again on the same inputs
 * is one result. A result left out already is none.
 *
 * @param {Iterable<string|undefined>} hashes
 * @param {(hash: string) => unknown} valueOf - the pool's values, or their shapes
 * @returns {Set<string>}
 */
export function analysisResultsNamed(hashes, valueOf) {
  const named = new Set();
  for (const hash of new Set(hashes)) {
    if (hash === undefined) continue;
    for (const { result } of resultsHeld(valueOf(hash))) {
      if (!isLeftOutResult(result)) named.add(JSON.stringify([result.kind, result.provenance ?? null]));
    }
  }
  return named;
}

/**
 * `value` with every number under the key `name`, at any depth, mapped by
 * `map`; a copy. A result kept by the analyses is encoded
 * (`analysis/shared/analysis-result-codec.js`): an object there is
 * `{$: 'object', keys, values}` and an array of records `{$: 'records',
 * keys, columns}`, so a key is found in its `keys` and its number in the
 * value or column beside it.
 */
function mapKeyed(value, name, map) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map(item => mapKeyed(item, name, map));
  if (value.$ === 'object' && Array.isArray(value.keys) && Array.isArray(value.values)) {
    return { ...value, values: value.values.map((child, at) => (value.keys[at] === name && typeof child === 'number' ? map(child) : mapKeyed(child, name, map))) };
  }
  if (value.$ === 'records' && Array.isArray(value.keys) && Array.isArray(value.columns)) {
    return { ...value, columns: value.columns.map((column, at) => (value.keys[at] === name ? mapNumbers(column, map) : mapKeyed(column, name, map))) };
  }
  const out = {};
  for (const [key, child] of Object.entries(value)) out[key] = key === name && typeof child === 'number' ? map(child) : mapKeyed(child, name, map);
  return out;
}

/** An encoded column of numbers (a plain list, or `{$: 'numbers', values}`) with each number mapped by `map`; a copy. */
function mapNumbers(column, map) {
  if (Array.isArray(column)) return column.map(item => (typeof item === 'number' ? map(item) : item));
  if (column?.$ === 'numbers' && column.values instanceof Float64Array) return { ...column, values: Float64Array.from(column.values, map) };
  return column;
}

/**
 * The times domain values hold (their owners: `field-overlays.js` user
 * fields' `createdAt`, an analysis result's `computedAt`), mapped as the
 * records' times are when a share leaves exact times out.
 */
const VALUE_TIMES = Object.freeze({
  'field-overlays': (value, map) => (!Array.isArray(value?.userFields) ? value : {
    ...value, userFields: value.userFields.map(item => (item.createdAt == null ? item : { ...item, createdAt: map(item.createdAt) })),
  }),
  analysis: (value, map) => mapKeyed(value, 'computedAt', map),
});

/** Each domain's value as a share writes it (results left out, times mapped), by domain; only domains that change. */
function valueTransforms({ results, map }) {
  const out = new Map();
  for (const domain of new Set([...(map === null ? [] : Object.keys(VALUE_TIMES)), ...(results === 'recompute' ? ['analysis'] : [])])) {
    out.set(domain, value => {
      let next = domain === 'analysis' && results === 'recompute' ? analysisWithoutResults(value) : value;
      if (map !== null && VALUE_TIMES[domain] !== undefined) next = VALUE_TIMES[domain](next, map);
      return next;
    });
  }
  return out;
}

/**
 * A conversation's own times (`agent/chat/conversation.js` transcript),
 * mapped as the records' are: its own, its messages', and when each of its
 * figures was drawn (`agent/chat/figures.js`, the recipe's `at`).
 */
function transcriptWithTimes(transcript, map) {
  if (transcript === null || typeof transcript !== 'object') return transcript;
  const time = at => (typeof at === 'number' ? map(at) : at);
  return {
    ...transcript,
    createdAt: time(transcript.createdAt),
    updatedAt: time(transcript.updatedAt),
    summary: transcript.summary == null ? transcript.summary : { ...transcript.summary, at: time(transcript.summary.at) },
    messages: Array.isArray(transcript.messages)
      ? transcript.messages.map(message => (Object.hasOwn(message, 'at') ? { ...message, at: time(message.at) } : message)) : transcript.messages,
    ...(Array.isArray(transcript.figures) ? {
      figures: transcript.figures.map(figure => (figure?.recipe == null || typeof figure.recipe !== 'object' ? figure
        : { ...figure, recipe: { ...figure.recipe, at: time(figure.recipe.at) } })),
    } : {}),
  };
}

// ---------------------------------------------------------------------------
// The histories and branches chosen

/** The ids of the steps on the path root → `stepId`. */
function pathIds(byId, stepId) {
  const out = [];
  for (let step = byId.get(stepId); step !== undefined; step = step.parent === null ? undefined : byId.get(step.parent)) out.push(step.id);
  return out;
}

/** The branches of `history` a choice names. */
function chosenBranches(history, branches) {
  if (branches === null) return new Set(history.branches.map(branch => branch.id));
  if (branches === 'main-and-shown') return new Set([history.mainBranch, history.activeBranch]);
  const entry = branches.find(candidate => candidate.history === history.id);
  if (entry === undefined) return new Set([history.mainBranch, history.activeBranch]);
  const known = new Set(history.branches.map(branch => branch.id));
  for (const id of entry.branches) if (!known.has(id)) throw refuse('share-branch-unknown', `The history "${history.name}" has no branch "${id}" to share.`);
  if (entry.branches.length === 0) throw refuse('share-no-branch', `Choose at least one branch of "${history.name}" to share.`);
  return new Set(entry.branches);
}

/**
 * One history cut to the branches chosen: their steps and the steps they
 * start from; a branch only part of whose steps come along ends at the last
 * of them; the head, the active and the main branch stay where they can.
 */
function cutHistory(history, chosen) {
  const byId = new Map(history.steps.map(step => [step.id, step]));
  const kept = new Set();
  for (const branch of history.branches) if (chosen.has(branch.id)) for (const id of pathIds(byId, branch.tip)) kept.add(id);
  const steps = history.steps.filter(step => kept.has(step.id)).map(step => ({ ...step, children: step.children.filter(id => kept.has(id)) }));
  const keptById = new Map(steps.map(step => [step.id, step]));
  const branches = [];
  for (const branch of history.branches) {
    const own = steps.filter(step => step.branch === branch.id);
    if (own.length === 0) continue;
    // A branch's steps are a line in id order: its last kept step is its tip here.
    branches.push({ ...branch, tip: own[own.length - 1].id });
  }
  const held = new Map(branches.map(branch => [branch.id, branch]));
  const order = [...chosen].filter(id => held.has(id)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const activeBranch = chosen.has(history.activeBranch) ? history.activeBranch : (chosen.has(history.mainBranch) ? history.mainBranch : order[0]);
  const active = held.get(activeBranch);
  const headId = pathIds(keptById, active.tip).includes(history.headId) ? history.headId : active.tip;
  if (active.archived && keptById.get(headId).branch !== active.id) throw refuse('share-archived-branch-without-head', `The archived branch "${active.name}" is shared without the step shown; share it with the branch shown.`);
  const mainCandidate = [history.mainBranch, activeBranch, ...order].find(id => held.has(id) && !held.get(id).archived);
  const mainBranch = mainCandidate ?? activeBranch;
  if (held.get(mainBranch).archived) held.set(mainBranch, { ...held.get(mainBranch), archived: false });
  const groups = history.groups.filter(group => steps.some(step => step.group === group.id));
  const turns = history.turns
    .filter(turn => steps.some(step => step.by.turn === turn.id))
    .map(turn => (held.has(turn.branch) ? turn : { ...turn, branch: steps.find(step => step.by.turn === turn.id).branch }));
  return {
    ...history, steps, branches: branches.map(branch => held.get(branch.id)), groups, turns, headId, activeBranch, mainBranch,
  };
}

/**
 * The one history of a state shared without its history: the dataset as
 * opened (the root of the history shown) and one squashed step to `shown`.
 */
function stateHistory(source, shown, { historyId, at }) {
  const root = source.steps.find(step => step.id === ROOT_STEP_ID);
  // Nobody is named: the dataset as it opened, and the person's state.
  const opening = createBy({ origin: 'startup' });
  const person = createBy({ origin: 'user' });
  const touches = DOMAIN_IDS.filter(domain => Object.hasOwn(root.after, domain) && Object.hasOwn(shown, domain) && shown[domain] !== root.after[domain]);
  const history = createHistory({
    id: historyId, name: SHARED_STATE_HISTORY_NAME, dataset: source.dataset, createdAt: at, by: opening, rootValues: root.after,
  });
  const step = createStep({
    id: 's1', parent: ROOT_STEP_ID, branch: FIRST_BRANCH_ID, kind: 'squashed', label: squashedLabel({ cause: 'share', count: null, domains: [] }),
    by: person, at, touches,
    before: Object.fromEntries(touches.map(domain => [domain, root.after[domain]])),
    after: Object.fromEntries(touches.map(domain => [domain, shown[domain]])),
    squashed: { cause: 'share', count: null, by: [], carried: { notes: [], bookmarks: [] } },
  });
  return {
    ...history,
    steps: [{ ...history.steps[0], children: ['s1'] }, step],
    branches: history.branches.map(branch => ({ ...branch, tip: step.id })),
    headId: step.id,
    nextStep: 2,
  };
}

function requireChoice(choice) {
  if (!SHARE_CONTENTS.includes(choice.content)) throw refuse('share-content', `A share holds one of ${SHARE_CONTENTS.join(', ')}, not ${choice.content}.`);
  if (!SHARE_RESULTS.includes(choice.results)) throw refuse('share-results', `Analysis results are one of ${SHARE_RESULTS.join(', ')}, not ${choice.results}.`);
  if (!SHARE_INTERMEDIATES.includes(choice.intermediates)) throw refuse('share-intermediates', `Intermediates are one of ${SHARE_INTERMEDIATES.join(', ')}, not ${choice.intermediates}.`);
  if (!SHARE_LIBRARY.includes(choice.library)) throw refuse('share-library', `Your own gene-set files are one of ${SHARE_LIBRARY.join(', ')}, not ${choice.library}.`);
  if (!SHARE_TIMES.includes(choice.times)) throw refuse('share-times', `Times are one of ${SHARE_TIMES.join(', ')}, not ${choice.times}.`);
  if (!SHARE_SOURCES.includes(choice.source)) throw refuse('share-source', `The dataset is named ${SHARE_SOURCES.join(' or ')}, not ${choice.source}.`);
  for (const key of ['notes', 'chats', 'journal']) if (typeof choice[key] !== 'boolean') throw refuse('share-flags', `A share says whether it holds ${key}.`);
}

/**
 * Make what a choice holds from the history as it is.
 *
 * @param {{
 *   snapshot: {activeHistory: string, histories: object[]},
 *   shown: Record<string, string>,
 *   choice: object,
 *   valueOf: (hash: string) => unknown,
 *   catalog: {has: Function, get: Function},
 *   newHistoryId: () => string,
 *   now: number,
 * }} options - `snapshot`: `history.snapshot()` (the model's `Histories`);
 *   `shown`: the value hash of every domain shown now (`history.shownHashes()`,
 *   after the history settled what is shown); `choice`: a {@link SHARE_DEFAULTS}
 *   shape; `valueOf`: the pool's values
 * @returns {Promise<{history: {activeHistory: string, histories: object[]}, scope: object,
 *   valueOf: (hash: string) => unknown, createdAt: (iso: string) => string, keepSource: boolean,
 *   computed: ReturnType<typeof namedComputed>, library: ReturnType<typeof ownLibraryNamed>}>}
 *   `valueOf` answers the values the file names (results left out included);
 *   `createdAt` maps the file's own time as the times choice asks; `computed`: the
 *   computed results those values name, and which of them go with their values; `library`: the
 *   files its steps name that can be a person's own, none when they are left out
 */
export async function shareHistory({ snapshot, shown, choice, valueOf, catalog, newHistoryId, now }) {
  requireChoice(choice);
  const results = choice.content === 'steps' ? 'recompute' : choice.results;
  const intermediates = choice.content === 'steps' ? 'recompute' : choice.intermediates;
  const active = snapshot.histories.find(history => history.id === snapshot.activeHistory);
  if (active === undefined) throw refuse('share-no-history-shown', 'There is no history shown to share.');

  let histories;
  let branchesScope;
  if (choice.content === 'state') {
    histories = [stateHistory(active, shown, { historyId: newHistoryId(), at: now })];
    branchesScope = [{ history: histories[0].id, branches: [FIRST_BRANCH_ID] }];
  } else {
    let chosen;
    if (choice.histories === null) chosen = snapshot.histories.filter(history => choice.journal || history.removed === null);
    else if (choice.histories === 'active') chosen = [active];
    else {
      chosen = choice.histories.map(id => {
        const history = snapshot.histories.find(candidate => candidate.id === id);
        if (history === undefined) throw refuse('share-history-unknown', `There is no history "${id}" to share.`);
        return history;
      });
      if (!chosen.includes(active)) throw refuse('share-history-shown-left-out', 'A share holds the history shown.');
    }
    branchesScope = [];
    histories = chosen.map(history => {
      const branches = chosenBranches(history, choice.branches);
      branchesScope.push({ history: history.id, branches: [...branches].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))) });
      const all = branches.size === history.branches.length;
      return all ? history : cutHistory(history, branches);
    });
    if (!choice.journal) {
      histories = histories.filter(history => history.removed === null).map(history => ({ ...history, journal: [] }));
    }
    if (!choice.notes) histories = histories.map(withoutNotes);
    if (!choice.chats) histories = histories.map(withoutConversations);
    // A conversation saved during a turn ends where the save took it, said so (not "the page closed").
    else histories = histories.map(history => ({ ...history, chats: history.chats.map(([conversation, transcript]) => [conversation, transcriptForSave(transcript)]) }));
    if (choice.content === 'steps') {
      const strip = step => (step.params === null || !catalog.has(step.type) ? step : { ...step, params: withoutCells(step.params, catalog.get(step.type).params) });
      histories = histories.map(history => ({
        ...history,
        steps: history.steps.map(strip),
        journal: history.journal.map(entry => (entry.purged ? entry : {
          ...entry, before: { ...entry.before, steps: entry.before.steps.map(strip) }, after: { ...entry.after, steps: entry.after.steps.map(strip) },
        })),
      }));
    }
    branchesScope = branchesScope.filter(entry => histories.some(history => history.id === entry.history));
  }

  // What a domain's value is shared as: analysis without its results (recompute), and the times
  // values hold mapped as the records' are (times other than exact). Each is written under its own hash.
  const map = timeMap(choice.times);
  const transforms = choice.content === 'steps' ? new Map() : valueTransforms({ results, map });
  const extra = new Map();
  if (transforms.size > 0) {
    const renamed = new Map();
    const rename = async (domain, hash) => {
      const key = `${domain}\u0000${hash}`;
      if (!renamed.has(key)) {
        const shared = transforms.get(domain)(valueOf(hash));
        const sharedHash = await hashValue(shared);
        extra.set(sharedHash, shared);
        renamed.set(key, sharedHash);
      }
      return renamed.get(key);
    };
    // Every value a step names: what it changed (before, after) and what it read (`reads`, by domain).
    const renameStep = async step => {
      const out = { ...step, before: { ...step.before }, after: { ...step.after }, reads: { ...step.reads } };
      for (const side of ['before', 'after', 'reads']) {
        for (const domain of Object.keys(out[side])) if (transforms.has(domain)) out[side][domain] = await rename(domain, out[side][domain]);
      }
      return out;
    };
    const next = [];
    for (const history of histories) {
      const steps = [];
      for (const step of history.steps) steps.push(await renameStep(step));
      const journal = [];
      for (const entry of history.journal) {
        if (entry.purged) { journal.push(entry); continue; }
        const side = async patch => ({ ...patch, steps: await Promise.all(patch.steps.map(renameStep)) });
        journal.push({ ...entry, before: await side(entry.before), after: await side(entry.after) });
      }
      const paused = history.paused?.draft == null ? history.paused : {
        ...history.paused,
        draft: Object.fromEntries(await Promise.all(Object.entries(history.paused.draft).map(async ([domain, hash]) => [domain, transforms.has(domain) ? await rename(domain, hash) : hash]))),
      };
      // A step whose value differed only in what is left out (results, a time) changes nothing now in that domain.
      const sameNow = step => step.touches.filter(domain => transforms.has(domain) && step.before[domain] === step.after[domain]);
      next.push({
        ...history,
        paused,
        steps: steps.map(step => sameNow(step).reduce((out, domain) => (out.touches.length > 0 ? dropDomain(out, domain) : out), step)),
        journal,
      });
    }
    histories = next;
  }
  if (map !== null) {
    histories = histories.map(history => ({
      ...history,
      chats: history.chats.map(([conversation, transcript]) => [conversation, transcriptWithTimes(transcript, map)]),
    }));
  }

  if (map !== null) histories = histories.map(history => mapTimes(history, 'History', map));

  const scope = {
    histories: histories.map(history => history.id),
    branches: branchesScope,
    content: choice.content,
    results,
    intermediates,
    library: choice.library,
    notes: choice.content === 'state' ? false : choice.notes,
    chats: choice.content === 'state' ? false : choice.chats,
    journal: choice.content === 'state' ? false : choice.journal,
    times: choice.times,
    source: choice.source,
  };
  const activeHistory = choice.content === 'state' ? histories[0].id : snapshot.activeHistory;
  const createdAt = iso => (choice.times === 'exact' ? iso : choice.times === 'none' ? TIMELESS_CREATED_AT
    : new Date(Math.floor(Date.parse(iso) / DAY_MS) * DAY_MS).toISOString());
  const sharedValue = hash => (extra.has(hash) ? extra.get(hash) : valueOf(hash));
  return {
    history: { activeHistory, histories },
    scope,
    valueOf: sharedValue,
    createdAt,
    keepSource: choice.source === 'full',
    computed: namedComputed({ activeHistory, histories }, sharedValue, scope),
    library: choice.library === 'leave-out' ? new Map() : ownLibraryNamed(histories, choice.content === 'steps' ? () => undefined : sharedValue),
  };
}

/**
 * What a file carries of the computed results a shared history names, as
 * `history-file.js` `writeHistoryFile` takes it: each result to carry with
 * every element this browser holds of it, by the code behind its values
 * (those of the code the history names, else those the page shows in their
 * place, once); one it does not hold travels as
 * its recipe, with the elements the values mount; and the cells of every
 * scope.
 *
 * @param {ReturnType<typeof namedComputed>} named
 * @param {{
 *   record: (id: string, code: string) => Promise<{code: string, elements: Array<{slot: string, key: string, modality: string|null, role: string}>}|null>,
 *   read: (id: string, element: object, code: string) => Promise<{parts: Record<string, ArrayBufferView>, literals: object}>,
 *   scopeCells: (digest: string) => Promise<Uint32Array|null>,
 *   geneOrder: (axis: string) => Promise<string|null>,
 * }|null} source - the computed data of the dataset shown (`SessionSerializer`, from the adapter of the open
 *   dataset): `record(id, code)` the kept record of a result, that of the code or of the values shown in its place, or
 *   null when no values of it are in this browser; `read` one element of the values of a code whole; `scopeCells` the cells of a scope, or null when they are not known here;
 *   `geneOrder` the digest of a gene axis's names
 * @returns {Promise<Parameters<typeof writeHistoryFile>[0]['computed']>}
 */
export async function carriedComputed(named, source) {
  if (named.results.length === 0 && named.scopes.length === 0) return { ...NO_COMPUTED, read: null };
  if (source === null) throw Object.assign(new Error('This history names computed results, and their dataset is not open to read them from.'), { code: 'share-computed-dataset-closed' });
  const scopes = {};
  for (const digest of named.scopes) {
    const cells = await source.scopeCells(digest);
    if (cells === null) {
      throw Object.assign(new Error('The cells a computed result was computed on are no longer known in this browser, so the file could not say them. '
        + `Remove that result in ${placePath(PLACES.analysis, PLACES.computed)}, or undo to before it, then save again.`), { code: 'share-computed-cells-unknown' });
    }
    scopes[digest] = cells;
  }
  /** By their values' name: a result named by two codes whose values are of one is carried once. */
  const results = new Map();
  for (const { id, code, scope, carry, shown, elements } of named.results) {
    const record = carry ? await source.record(id, code) : null;
    const name = valuesName(id, record?.code ?? code);
    results.set(name, {
      id, code: record?.code ?? code, scope, shown: shown || results.get(name)?.shown === true, carry: record !== null,
      elements: record === null ? elements : record.elements.map(({ slot, key, modality, role }) => ({ slot, key, modality: modality ?? null, role })),
    });
  }
  const genes = {};
  for (const { carry, elements } of results.values()) {
    for (const axis of carry ? elements.map(geneAxisOfElement) : []) {
      if (axis !== null && !Object.hasOwn(genes, axis)) genes[axis] = await source.geneOrder(axis);
    }
  }
  return { results: [...results].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, result]) => result), scopes, genes, read: source.read };
}

/**
 * The steps a shared history's file says are stale at each head
 * (`Session.stale`): those of each history it holds at the head it shows of
 * it (a history cut to some branches keeps the path to its head), read on
 * the histories and values it was made from (`staleAt`): the file's values may be
 * stored under other hashes (results left out, times mapped), which name the
 * same parts. A state shared alone holds none.
 *
 * @param {Awaited<ReturnType<typeof shareHistory>>} shared
 * @param {(historyId: string, headId: string) => object[]} staleAt - `history.readWhole()`'s
 */
function sharedStale(shared, staleAt) {
  if (shared.scope.content === 'state') return [];
  return shared.history.histories.flatMap(history => staleAt(history.id, history.headId));
}

/**
 * What a share wrote down of the history it was made from, for the question
 * about work that is not kept (`dataset-history.js` `markSaved`): the history
 * and the point it was read at, and what the share leaves out
 * of the histories listed (one in Recently deleted the person removed): each
 * branch with steps it does not hold, `branch` null for a history it does not
 * hold. No step counts as saved while one is left out. Null for a share that
 * is no save of steps (the current state alone, steps without their values).
 *
 * @template {object} H
 * @param {Awaited<ReturnType<typeof shareHistory>>} shared
 * @param {{history: H, whole: {snapshot: {histories: object[]}, savePoint: import('../history/history.js').SavePoint}}} from - `whole`: `history.readWhole()`,
 *   which the share was made from
 * @returns {{history: H, savePoint: import('../history/history.js').SavePoint, leftOut: {history: string, branch: string|null}[]}|null}
 */
export function writtenDown(shared, { history, whole }) {
  if (shared.scope.content !== 'history') return null;
  const held = new Map(shared.history.histories.map(({ id, steps }) => [id, new Set(steps.map(step => step.id))]));
  const leftOut = whole.snapshot.histories.flatMap(({ id, steps, branches, removed }) => {
    const kept = held.get(id);
    if (removed !== null || kept?.size === steps.length) return [];
    // A share holds each step's path to the opening, so a branch it holds in part lacks its tip.
    const lacking = kept === undefined ? [] : branches.filter(branch => !kept.has(branch.tip));
    return lacking.length === 0 ? [{ history: id, branch: null }] : lacking.map(branch => ({ history: id, branch: branch.id }));
  });
  return { history, savePoint: whole.savePoint, leftOut };
}

/**
 * The pictures of the figures of the conversations a shared history holds,
 * as `figures` gives them (none when the share holds no conversation).
 *
 * @param {Awaited<ReturnType<typeof shareHistory>>} shared
 * @param {Parameters<typeof writeSharedHistory>[0]['figures']} figures
 * @param {AbortSignal|null} signal
 */
async function sharedFigures(shared, figures, signal) {
  const conversations = shared.history.histories.flatMap(history => history.chats.map(([conversation, transcript]) => ({
    history: history.id, conversation, transcript,
  })));
  if (figures === null || conversations.length === 0) return [];
  return figures(conversations, { signal });
}

/** A step without one of its domains (its value is the same before and after). */
function dropDomain(step, domain) {
  const { [domain]: _before, ...before } = step.before;
  const { [domain]: _after, ...after } = step.after;
  return { ...step, touches: step.touches.filter(id => id !== domain), before, after };
}

/**
 * A Save's or a Share's session file: what `choice` holds of the history
 * (`shareHistory`), stamped with what wrote it (`app-stamp.js`) and written
 * (`history-file.js`). The one way a file is made of a history: the page's
 * Save and Share (`session-serializer.js`), the `history.share` action, My
 * datasets' export and the tests.
 *
 * @param {{
 *   snapshot: object, shown: Record<string, string>, valueOf: (hash: string) => unknown,
 *   staleAt: (historyId: string, headId: string) => object[],
 *   choice: object, header: object, catalog: {has: Function, get: Function}, version: string,
 *   newHistoryId: () => string, now: number, chrome?: {pressed: Record<string, string>},
 *   computed?: Parameters<typeof carriedComputed>[1],
 *   figures?: ((conversations: import('./session-figures.js').HeldConversation[], options: {signal: AbortSignal|null}) =>
 *     Promise<import('./session-figures.js').FigurePicture[]>)|null,
 *   signal?: AbortSignal|null,
 * }} options - `staleAt`: the steps of a history stale at a step of it
 *   (`history.readWhole()`'s, of the moment of the snapshot), asked at the head the file shows of each
 *   history it holds (a state shared alone holds none); `header`: the dataset part (`SessionSerializer.captureSessionHeader`);
 *   `chrome`: the page chrome the file carries outside its history (`history-file.js` `assertPageChrome`);
 *   `computed`: where the values of computed results and the cells of their scopes are read
 *   (`carriedComputed`'s `source`; needed only when the history names a computed result);
 *   `figures`: the pictures of the figures of the conversations the file holds, as the page can give
 *   them (`session-figures.js` `figurePicturesOf`; none when null: each figure then goes as its recipe)
 * @returns {Promise<{blob: Blob, shared: Awaited<ReturnType<typeof shareHistory>>}>}
 */
export async function writeSharedHistory({
  snapshot, shown, valueOf, staleAt, choice, header, catalog, version, newHistoryId, now, chrome = NO_PAGE_CHROME, computed = null,
  figures = null, signal = null,
}) {
  if (typeof staleAt !== 'function') throw new ContractError('share-stale-list', 'A shared history says which of its steps are stale (staleAt: history.readWhole()\'s).');
  const shared = await shareHistory({ snapshot, shown, choice, valueOf, catalog, newHistoryId, now });
  const steps = shared.history.histories.flatMap(history => [
    ...history.steps, ...history.journal.flatMap(entry => (entry.purged ? [] : [...entry.before.steps, ...entry.after.steps])),
  ]);
  // A file of the steps only shows nothing it was saved with: its steps run on the values of the cells they are opened on.
  const { fieldValues = [], citation, ...dataset } = header;
  if (choice.content !== 'steps' && fieldValues.length > 0) dataset.fieldValues = fieldValues;
  // Shared by its name only, the dataset's citation would say more.
  if (shared.keepSource && citation !== undefined) dataset.citation = citation;
  const blob = await writeHistoryFile({
    header: { ...dataset, createdAt: shared.createdAt(header.createdAt), source: shared.keepSource ? header.source : null },
    app: await appStamp({ catalog, version }),
    actions: await actionStamps(steps, catalog),
    scope: shared.scope,
    history: shared.history,
    stale: sharedStale(shared, staleAt),
    valueOf: shared.valueOf,
    computed: await carriedComputed(shared.computed, computed),
    library: await carriedLibrary(shared.library),
    chrome,
    figures: await sharedFigures(shared, figures, signal),
    signal,
  });
  return { blob, shared };
}
