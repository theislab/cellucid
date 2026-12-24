/**
 * @fileoverview The history as an agent, a notebook or the docs read it:
 * `history.summary` (the whole history at a glance, without its steps: a
 * size that grows with branches, groups and turns, never with steps),
 * `history.get` (one branch's path, a page at a time, so every answer stays
 * under the connector's result limit), and `history.step` (one step in
 * full). Pure: it reads the live histories (`tree.js`), never changes them.
 *
 * **Said for its reader.** An agent while the dataset is set to names and
 * summaries only reads the history through `historyAsSent`: every step as
 * the data guard lets it out (`agent/bridge/data-guard.js` `stepAsSent`:
 * its label said again from its outcome without a number that is one
 * cell's own value or a median target). A step's label is said for a
 * person once, when it is recorded, and every history text is built from
 * it, so each read for such a reader is built from that history instead.
 *
 * @module app/history/describe
 */

import { asComputed, idNumber } from './model.js';
import { depthOf, isOnPath, pathTo, stepOf } from './tree.js';
import { staleReasons } from './provenance.js';
import { parameterFacts } from './exports/step-text.js';

import { journalEntries } from './journal.js';
import { HISTORY_PAGE_STEPS as DEFAULT_PAGE_STEPS, HISTORY_SUMMARY_DELETED as DEFAULT_DELETED } from '../actions/definitions/history.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { stepAsSent } from '../agent/bridge/data-guard.js';

const idName = record => ({ id: record.id, name: record.name });

/**
 * A step as an agent under names and summaries only reads it (`stepAsSent`):
 * the step itself when its action is not in `catalog` or its outcome holds
 * nothing withheld.
 *
 * @template {{type: string|null, label: string, params: object|null, outcome: object|null}} Step
 * @param {Step} step
 * @param {{has: (type: string) => boolean, get: (type: string) => object}} catalog
 * @returns {Step}
 */
export function stepOfReader(step, catalog) {
  return step.type !== null && catalog.has(step.type) ? stepAsSent(catalog.get(step.type), step) : step;
}

/**
 * A history as an agent under names and summaries only reads it: each step
 * as `stepOfReader` says it, its branches, groups and notes shared; the
 * history itself when no step holds anything withheld. A live history (its
 * steps a Map, `tree.js`) or a record (an array, `historyRecord`), the same
 * form back.
 *
 * @template {{steps: Map<string, object>|object[]}} History
 * @param {History} history
 * @param {{has: (type: string) => boolean, get: (type: string) => object}} catalog
 * @returns {History}
 */
export function historyAsSent(history, catalog) {
  const listed = history.steps instanceof Map ? [...history.steps.values()] : history.steps;
  const sent = listed.map(step => stepOfReader(step, catalog));
  if (sent.every((step, index) => step === listed[index])) return history;
  return { ...history, steps: history.steps instanceof Map ? new Map(sent.map(step => [step.id, step])) : sent };
}

/**
 * A replay's report as an agent under names and summaries only reads it:
 * each entry's label, the label of the step it replayed (`sourceStep`, by
 * its id), as `stepOfReader` says it.
 *
 * @param {Array<{source: string, label: string}>} report
 * @param {(id: string) => object|null|undefined} sourceStep
 * @param {{has: (type: string) => boolean, get: (type: string) => object}} catalog
 */
export function reportAsSent(report, sourceStep, catalog) {
  return report.map(entry => {
    const step = sourceStep(entry.source);
    if (step === null || step === undefined) return entry;
    const { label } = stepOfReader({ ...step, label: entry.label }, catalog);
    return label === entry.label ? entry : { ...entry, label };
  });
}

/** Who acted, as reads give it (snake_case keys as every result). */
function byResult(by) {
  return { origin: by.origin, agent: by.agent, model: by.model, host: by.host, person: by.person, turn: by.turn };
}

/** A note, as reads give it. */
function noteResult(note) {
  return { id: note.id, text: note.text, by: byResult(note.by), at: note.at, edited_at: note.editedAt, from_reply: note.fromReply };
}

/**
 * `history.summary`: histories, branches (fork step, tip, own steps, flags),
 * groups, bookmarks, turns, the recording switch, the pending branch, stale
 * results and Recently deleted, without the steps; the notes on the history,
 * each branch, group and turn in full (a turn's first is its summary), not
 * only counted: an agent told "notes: 1" with no way to read the text could
 * report as not recorded what the note says was done. Of Recently deleted the
 * newest `deleted` entries of the histories `restorable`, each as
 * `history.journal.undo` takes it, and how many there are.
 */
export function historySummary(history, { histories, active, pending, stale, restorable, deleted = DEFAULT_DELETED }) {
  const entries = journalEntries(restorable);
  const own = new Map([...history.branches.keys()].map(id => [id, 0]));
  const groups = new Map([...history.groups.keys()].map(id => [id, { first: null, last: null, steps: 0, branch: null }]));
  const turnSteps = new Map();
  const bookmarks = [];
  for (const step of history.steps.values()) {
    own.set(step.branch, (own.get(step.branch) ?? 0) + 1);
    if (step.group !== null) {
      const facts = groups.get(step.group);
      facts.steps++;
      facts.branch = step.branch;
      if (facts.first === null || idNumber(step.id) < idNumber(facts.first)) facts.first = step.id;
      if (facts.last === null || idNumber(step.id) > idNumber(facts.last)) facts.last = step.id;
    }
    if (step.by.turn !== null) turnSteps.set(step.by.turn, (turnSteps.get(step.by.turn) ?? 0) + 1);
    if (step.bookmark !== null) bookmarks.push({ name: step.bookmark, step: step.id });
    // A squash carries the bookmarks of the steps it replaced: each shows the squashed step.
    for (const name of step.squashed?.carried.bookmarks ?? []) bookmarks.push({ name, step: step.id });
  }
  return {
    history: idName(history),
    notes: history.notes.map(noteResult),
    histories: histories.map(each => ({
      id: each.id, name: each.name, active: each === active, steps: each.steps.size, start: each.start.kind,
    })),
    head: history.headId,
    active_branch: history.activeBranch,
    main_branch: history.mainBranch,
    recording: { on: history.paused === null, since: history.paused?.at ?? null },
    pending: pending === null || history !== active ? null : { name: pending.name, from: pending.from },
    steps: history.steps.size,
    branches: [...history.branches.values()].sort((a, b) => idNumber(a.id) - idNumber(b.id)).map(branch => ({
      id: branch.id, name: branch.name, base: branch.base, tip: branch.tip, steps: own.get(branch.id) ?? 0,
      main: branch.id === history.mainBranch, locked: branch.locked, archived: branch.archived,
      active: branch.id === history.activeBranch, notes: branch.notes.map(noteResult),
    })),
    groups: [...history.groups.values()].sort((a, b) => idNumber(a.id) - idNumber(b.id)).map(group => {
      const facts = groups.get(group.id);
      return { id: group.id, name: group.name, branch: facts.branch, first: facts.first, last: facts.last, steps: facts.steps, notes: group.notes.map(noteResult) };
    }),
    bookmarks: bookmarks.sort((a, b) => idNumber(a.step) - idNumber(b.step)),
    turns: [...history.turns.values()].map(turn => ({
      id: turn.id, label: turn.label, by: byResult(turn.by), steps: turnSteps.get(turn.id) ?? 0, branch: turn.branch,
      notes: turn.notes.map(noteResult),
    })),
    stale,
    recently_deleted: {
      total: entries.length,
      entries: entries.slice(0, deleted).map(each => ({ entry: each.entry.id, history: each.history.id, label: each.entry.label, at: each.entry.at })),
    },
  };
}

/** One step as `history.get` lists it (the catalog's step row). */
function stepRow(step, shown) {
  return {
    id: step.id,
    parent: step.parent,
    kind: step.kind,
    squash: step.squashed?.cause ?? null,
    label: step.label,
    sentence: step.sentence ?? null,
    type: step.type,
    v: step.v,
    code: step.code,
    origin: step.by.origin,
    agent: step.by.agent,
    host: step.by.host,
    turn: step.by.turn,
    at: step.at,
    read_at: step.readAt,
    status: step.status,
    note: step.reason,
    touches: [...step.touches],
    group: step.group,
    shown,
  };
}

/** Every step of a history, root first, parents before children (oldest child first), without recursion. */
function stepsInOrder(history) {
  const out = [];
  const pending = [history.rootId];
  while (pending.length > 0) {
    const step = stepOf(history, pending.pop());
    out.push(step);
    for (let index = step.children.length - 1; index >= 0; index--) pending.push(step.children[index]);
  }
  return out;
}

/**
 * `history.get`: one page of steps of `history`: the path to the step shown,
 * to a branch's tip (`branch`), in the order the work was computed (`model.js`
 * `asComputed`), or every branch (`all_branches`), as recorded; only those
 * recorded at or after `since`; from `cursor`, `limit` of them; each with
 * the `fields` asked for (params in words, notes, bookmark). `now` is the
 * clock the steps' `at` are of: a model has none, and "an hour ago" needs it.
 */
export function historyPage(history, {
  branch = null, all_branches: allBranches = false, since = undefined, limit = DEFAULT_PAGE_STEPS, cursor = undefined, fields = [],
}, { histories, active, now, catalog = null }) {
  if (branch !== null && allBranches) throw new ActionRefused('Name a branch or ask for every branch, not both.', { code: 'history-branch-or-all', type: 'history.get' });
  const along = branch === null ? null : branch.tip;
  let listed = allBranches ? stepsInOrder(history) : asComputed(pathTo(history, along ?? history.headId));
  if (since !== undefined) listed = listed.filter(step => step.at !== null && step.at >= since);
  let start = 0;
  if (cursor !== undefined) {
    const at = listed.findIndex(step => step.id === cursor);
    if (at < 0) throw new ActionRefused(`There is no step "${cursor}" ${allBranches ? 'in the history' : `on the path to ${along === null ? 'the step shown' : `the tip of "${branch.name}"`}`}${since === undefined ? '' : ' since then'}; start again without a cursor.`, { code: 'no-such-step', type: 'history.get' });
    start = at + 1;
  }
  const page = listed.slice(start, start + limit);
  const headDepth = depthOf(history, history.headId);
  const last = start + page.length;
  const wanted = new Set(fields);
  return {
    history: idName(history),
    histories: histories.map(each => ({ id: each.id, name: each.name, active: each === active })),
    head: history.headId,
    now,
    branches: [...history.branches.values()].map(each => ({ name: each.name, tip: each.tip, active: each.id === history.activeBranch })),
    steps: page.map(step => {
      const depth = depthOf(history, step.id);
      const shown = (along === null && !allBranches) || (depth <= headDepth && isOnPath(history, step.id, history.headId));
      const row = stepRow(step, shown);
      if (wanted.has('params')) {
        const schema = step.type !== null && catalog?.has?.(step.type) ? catalog.get(step.type).params : null;
        row.params = step.params === null ? [] : parameterFacts(step.params, schema).map(fact => ({ label: fact.label, value: String(fact.value) }));
      }
      if (wanted.has('notes')) row.notes = step.notes.map(noteResult);
      if (wanted.has('bookmark')) row.bookmark = step.bookmark;
      return row;
    }),
    total: listed.length,
    next: last < listed.length ? page[page.length - 1].id : null,
  };
}

/** `history.step`: one step in full, with why it is stale. */
export function describeStep(history, step, { catalog, stale, onPath }) {
  const schema = step.type !== null && catalog?.has?.(step.type) ? catalog.get(step.type).params : null;
  const branch = history.branches.get(step.branch);
  const group = step.group === null ? null : history.groups.get(step.group);
  return {
    history: idName(history),
    id: step.id,
    parent: step.parent,
    children: [...step.children],
    branch: branch === undefined ? { id: step.branch, name: step.branch } : idName(branch),
    kind: step.kind,
    type: step.type,
    v: step.v,
    label: step.label,
    sentence: step.sentence ?? null,
    code: step.code,
    params: step.params === null ? [] : parameterFacts(step.params, schema).map(fact => ({ label: fact.label, value: String(fact.value) })),
    by: byResult(step.by),
    at: step.at,
    until: step.until,
    merged: step.merged,
    ms: step.ms,
    touches: [...step.touches],
    views: [...(step.views ?? [])],
    reads: Object.keys(step.reads),
    read_at: step.readAt,
    status: step.status,
    reason: step.reason,
    squashed: step.squashed === null ? null : {
      cause: step.squashed.cause, count: step.squashed.count, by: step.squashed.by.map(byResult),
      carried: { notes: [...step.squashed.carried.notes], bookmarks: [...step.squashed.carried.bookmarks] },
    },
    notes: step.notes.map(noteResult),
    bookmark: step.bookmark,
    group: group === undefined || group === null ? null : idName(group),
    replay_of: step.replayOf === null ? null : { history: step.replayOf.history, step: step.replayOf.step },
    stale: stale === null ? null : {
      cause: stale.cause === null ? null : { step: stale.cause.id, label: stale.cause.label },
      reasons: staleReasons(stale),
    },
    shown: onPath,
  };
}
