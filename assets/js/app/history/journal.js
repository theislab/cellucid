/**
 * @fileoverview The journal: every structural edit of a history kept as the
 * exact records it replaced and made, so it can be undone (Recently
 * deleted / changed). Pure data, no page.
 *
 * An edit is opened (`beginEdit`), told each record before it changes one
 * (`edit.step(id)`, `edit.branch(id)`, `edit.group(id)`, `edit.turn(id)`,
 * `edit.field(name)`; a record about to be made is told too, and is kept as
 * "did not exist"), and committed (`commitEdit`): the entry's `before`
 * holds the records as they were, its `after` the records as they are, each
 * by id (in `before` only, the edit removed it; in `after` only, it made it).
 * A record told but left as it was is in neither.
 *
 * A restore (`restoreExactly`) puts `before` back exactly when every record
 * in `after` is still as the edit left it (a step's `children` and the
 * history's head and active branch aside: a step added below one since, or a
 * move, is kept); it is itself an entry (op `journal.undo`, with the patches
 * the other way round) and takes the restored entry out of the journal. It
 * is tried on the records, checked whole (the model's validators: parents,
 * branch lines, group runs, names) and rolled back when the result would
 * not be a valid history, so a restore never leaves half an edit. When later
 * edits changed what the entry made, an exact restore would lose them:
 * `exactRestorable` says so, and the history restores as new objects instead
 * (`history.js`).
 *
 * Emptying (`purgeEntries`) drops an entry's patches, so the values only
 * they name can be freed; the entry keeps its id, op, time, author and label.
 *
 * @module app/history/journal
 */

import { createJournalEntry, emptyPatch, idNumber, idOf, nameKey, HISTORY_PATCH_FIELDS } from './model.js';
import { copyRecord, copyStep, reindex, valuesAt } from './tree.js';
import { activeBranchAt } from './branches.js';

const KINDS = Object.freeze({ step: 'steps', branch: 'branches', group: 'groups', turn: 'turns' });

/**
 * The entries Recently deleted lists: every unpurged journal entry of every
 * history, newest first.
 * @param {object[]} histories - History records (journal as a list)
 * @returns {Array<{history: object, entry: object}>}
 */
export function journalEntries(histories) {
  const out = [];
  for (const history of histories) {
    const journal = history.journal instanceof Map ? [...history.journal.values()] : history.journal ?? [];
    for (const entry of journal) if (!entry.purged) out.push({ history, entry });
  }
  return out.sort((a, b) => (b.entry.at ?? 0) - (a.entry.at ?? 0));
}

/** The run of steps a group holds now, `{group, from, to}`, or null for a group with no step. */
function membershipOf(history, groupId) {
  let from = null;
  let to = null;
  for (const step of history.steps.values()) {
    if (step.group !== groupId) continue;
    if (from === null || idNumber(step.id) < idNumber(from)) from = step.id;
    if (to === null || idNumber(step.id) > idNumber(to)) to = step.id;
  }
  return from === null ? null : { group: groupId, from, to };
}

/** The steps of a membership's run, from its last up to its first (one line of one branch). */
function runSteps(history, { from, to }) {
  const out = [];
  for (let id = to; ; id = history.steps.get(id).parent) {
    const step = history.steps.get(id);
    if (step === undefined) throw new RangeError(`A group's step "${id}" is not in the history`);
    out.push(step);
    if (id === from) return out;
    if (step.parent === null) throw new RangeError(`A group's steps from "${from}" to "${to}" are not one line`);
  }
}

/** Set the groups' runs as `memberships` say, after clearing the runs `clearing` names. */
function applyMemberships(history, clearing, memberships) {
  for (const membership of clearing) {
    for (const step of runSteps(history, membership)) if (step.group === membership.group) step.group = null;
  }
  for (const membership of memberships) for (const step of runSteps(history, membership)) step.group = membership.group;
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function copyOf(kind, record) {
  return kind === 'steps' ? copyStep(record) : copyRecord(record);
}

/**
 * Open an edit of `history`.
 * @param {object} history - live (`tree.js`)
 * @param {{op: string, by: object, at: number|null, label: string}} facts
 */
export function beginEdit(history, { op, by, at, label }) {
  const kept = { steps: new Map(), branches: new Map(), groups: new Map(), turns: new Map() };
  const fields = new Map();
  const memberships = new Map();
  const tell = kind => id => {
    if (!kept[kind].has(id)) {
      const record = history[kind].get(id);
      kept[kind].set(id, record === undefined ? null : copyOf(kind, record));
    }
  };
  return {
    history, op, by, at, label,
    step: tell('steps'),
    branch: tell('branches'),
    group: tell('groups'),
    turn: tell('turns'),
    /** Which steps a group holds, about to change (a group edit records this, never the member steps). */
    membership(groupId) {
      if (!memberships.has(groupId)) memberships.set(groupId, membershipOf(history, groupId));
    },
    /** A record made by work the edit does not run itself (a replay's steps and branch): kept as "did not exist". */
    made(kind, id) {
      if (!kept[KINDS[kind]].has(id) && !history[KINDS[kind]].has(id)) throw new RangeError(`An edit is told of a ${kind} "${id}" it made, which is not there`);
      if (!kept[KINDS[kind]].has(id)) kept[KINDS[kind]].set(id, null);
    },
    /** A history field (`HISTORY_PATCH_FIELDS`) about to change. */
    field(name) {
      if (!HISTORY_PATCH_FIELDS.includes(name)) throw new RangeError(`A journal entry does not keep the history's "${name}"`);
      if (!fields.has(name)) fields.set(name, structuredClone(history[name]));
    },
    kept,
    fields,
    memberships,
    /** Change the label once the edit knows what it did ("Deleted branch "X" (4 steps)"). */
    relabel(text) { this.label = text; },
  };
}

/** Whether the edit changed anything at all. */
function editChanged(edit) {
  const { history } = edit;
  for (const [kind, kept] of Object.entries(edit.kept)) {
    for (const [id, before] of kept) {
      const now = history[kind].get(id);
      if ((before === null) !== (now === undefined) || (before !== null && !same(before, now))) return true;
    }
  }
  for (const [name, before] of edit.fields) if (!same(before, edit.history[name])) return true;
  for (const [group, before] of edit.memberships) if (!same(before, membershipOf(history, group))) return true;
  return false;
}

/** The two patches of an edit, from what it kept and what holds now. */
function patchesOf(edit) {
  const { history } = edit;
  const before = emptyPatch();
  const after = emptyPatch();
  for (const [group, was] of edit.memberships) {
    const now = membershipOf(history, group);
    if (same(was, now)) continue;
    if (was !== null) before.memberships.push(was);
    if (now !== null) after.memberships.push(now);
  }
  for (const [kind, kept] of Object.entries(edit.kept)) {
    for (const [id, was] of kept) {
      const now = history[kind].get(id);
      if (was !== null && now !== undefined && same(was, now)) continue;
      if (was !== null) before[kind].push(was);
      if (now !== undefined) after[kind].push(copyOf(kind, now));
    }
  }
  for (const [name, was] of edit.fields) {
    before.history[name] = was;
    after.history[name] = structuredClone(history[name]);
  }
  return { before, after };
}

/**
 * Keep the edit as one journal entry of its history. An edit that changed
 * nothing is kept only when `always` (an action asked for it, and answers with
 * its entry). Returns the entry, or null.
 */
export function commitEdit(edit, { always = false } = {}) {
  if (!always && !editChanged(edit)) return null;
  const { history } = edit;
  const { before, after } = patchesOf(edit);
  const entry = createJournalEntry({
    id: idOf('journal', history.nextJournal), op: edit.op, at: edit.at, by: edit.by, label: edit.label, before, after,
  });
  history.nextJournal++;
  history.journal.push(entry);
  return entry;
}

/** How the label of an undone edit begins: it put back what the edit took, applied that again as new objects, or undid a change that took nothing. */
const UNDONE = Object.freeze({ restored: 'Restored: ', asNew: 'Restored as new: ', undid: 'Undid: ' });

/** Whether an entry took something out of its history (a step, a branch, a group, the history itself): undoing it brings that back. */
function tookOut({ before, after }) {
  return Boolean(after.history.removed) || Object.values(KINDS).some(kind => {
    const left = new Set(after[kind].map(record => record.id));
    return before[kind].some(record => !left.has(record.id));
  });
}

/**
 * What undoing `entry` is to a reader: `restore` (it took something out), `undo` (it changed or added something),
 * `undo-restore` and `redo` (it is itself the undoing of either, so undoing it does that edit again).
 * @param {object} entry
 * @returns {'restore'|'undo'|'undo-restore'|'redo'}
 */
export function undoKind(entry) {
  if (entry.op === 'journal.undo') {
    if (entry.label.startsWith(UNDONE.restored) || entry.label.startsWith(UNDONE.asNew)) return 'undo-restore';
    if (entry.label.startsWith(UNDONE.undid)) return 'redo';
  }
  return tookOut(entry) ? 'restore' : 'undo';
}

/** The label of the entry that undoing `entry` makes. An undoing undone is the first edit done again, under its own label. */
export function undoLabel(entry, { asNew = false } = {}) {
  const { label } = entry;
  const kind = undoKind(entry);
  if (kind === 'redo') return label.slice(UNDONE.undid.length);
  if (kind === 'undo-restore') return label.slice((label.startsWith(UNDONE.asNew) ? UNDONE.asNew : UNDONE.restored).length);
  return `${asNew ? UNDONE.asNew : kind === 'restore' ? UNDONE.restored : UNDONE.undid}${label}`;
}

/** A journal entry by id, or null. */
export function entryOf(history, entryId) {
  return history.journal.find(entry => entry.id === entryId) ?? null;
}

/** A step record without its children (a step added below one since does not change what an edit made). */
function stepFacts(step) {
  const { children: _children, ...facts } = step;
  return facts;
}

/** The history fields a move changes; an exact restore keeps the move (a head that moved since stays). */
const MOVE_FIELDS = Object.freeze(['headId', 'activeBranch']);

/**
 * Whether `entry` can be put back exactly: every record it made or changed
 * is still as it left it (a step's children and the head aside), and none it
 * removed has come back.
 */
export function exactRestorable(history, entry) {
  if (entry.purged) return false;
  for (const kind of Object.values(KINDS)) {
    const madeOrChanged = new Set(entry.after[kind].map(record => record.id));
    for (const record of entry.after[kind]) {
      const now = history[kind].get(record.id);
      if (now === undefined) return false;
      if (kind === 'steps' ? !same(stepFacts(record), stepFacts(now)) : !same(record, now)) return false;
    }
    for (const record of entry.before[kind]) {
      if (!madeOrChanged.has(record.id) && history[kind].has(record.id)) return false;
    }
  }
  for (const [name, value] of Object.entries(entry.after.history)) {
    if (!MOVE_FIELDS.includes(name) && !same(value, history[name])) return false;
  }
  for (const membership of entry.after.memberships) if (!same(membership, membershipOf(history, membership.group))) return false;
  for (const membership of entry.before.memberships) {
    if (!entry.after.memberships.some(other => other.group === membership.group) && membershipOf(history, membership.group) !== null) return false;
    // The steps it groups again are in no other group now.
    for (const step of runOrNull(history, membership) ?? []) {
      if (step.group !== null && step.group !== membership.group) return false;
    }
  }
  return true;
}

/**
 * The steps whose group `entry` changed, as ids: every step, in the history
 * now, of each run its patches name (before and after). A group edit records
 * the runs, never the member steps (`edit.membership`), so whatever writes
 * steps out as they change (the autosave, told by the history's `edited`
 * event) learns of them here; without them a grouped step would be kept without
 * its group, and the history kept in this browser would no longer open ("a
 * group cuts the run of turn …").
 * @param {object} history - live
 * @param {{before: {memberships: object[]}, after: {memberships: object[]}}} entry
 * @returns {Set<string>}
 */
export function membershipStepIds(history, entry) {
  const ids = new Set();
  for (const membership of [...entry.before.memberships, ...entry.after.memberships]) {
    for (const step of runOrNull(history, membership) ?? []) ids.add(step.id);
  }
  return ids;
}

/** A membership's steps, or null when they are not one line of the history now. */
function runOrNull(history, membership) {
  try {
    return runSteps(history, membership);
  } catch {
    return null;
  }
}

/**
 * The first name `entry`'s restore would give that another record holds now
 * (a branch, a group or a bookmark renamed or made since), `{kind, name}`,
 * or null. The history's own name is the controller's to check (`history.js`: it is
 * unique among the dataset's histories).
 */
export function restoreNameClash(history, entry) {
  if (entry.purged) return null;
  const replaced = kind => new Set([...entry.after[kind], ...entry.before[kind]].map(record => record.id));
  for (const [kind, label] of [['branches', 'branch'], ['groups', 'group']]) {
    const gone = replaced(kind);
    for (const record of entry.before[kind]) {
      const key = nameKey(record.name);
      for (const other of history[kind].values()) {
        if (!gone.has(other.id) && nameKey(other.name) === key) return { kind: label, name: record.name };
      }
    }
  }
  const gone = replaced('steps');
  for (const record of entry.before.steps) {
    if (record.bookmark === null) continue;
    const key = nameKey(record.bookmark);
    for (const other of history.steps.values()) {
      if (gone.has(other.id)) continue;
      if ((other.bookmark !== null && nameKey(other.bookmark) === key) || other.squashed?.carried.bookmarks.some(each => nameKey(each) === key)) {
        return { kind: 'bookmark', name: record.bookmark };
      }
    }
  }
  return null;
}

/**
 * Put back what an edit kept (a failed, canceled or invalid edit changes
 * nothing): its records, its history fields and its groups' runs.
 */
export function rollbackEdit(edit) {
  const { history } = edit;
  for (const [kind, kept] of Object.entries(edit.kept)) {
    for (const [id, was] of kept) {
      if (was === null) history[kind].delete(id);
      else history[kind].set(id, copyOf(kind, was));
    }
  }
  for (const [name, was] of edit.fields) history[name] = structuredClone(was);
  const now = [...edit.memberships.keys()].map(group => membershipOf(history, group)).filter(run => run !== null);
  applyMemberships(history, now, [...edit.memberships.values()].filter(run => run !== null));
  reindex(history);
}

/**
 * Put `entry`'s `before` back exactly (`exactRestorable` must hold), as a new
 * entry (op `journal.undo`) that takes the restored one out of the journal.
 * The records are changed, `validate(history)` checks the result whole, and
 * a result it refuses (or a step of the change that throws) is rolled back:
 * then nothing changed and null is returned. A step's children keep the
 * steps added below it since; the head stays where a move took it since, or
 * goes back where the edit found it.
 *
 * @param {object} history
 * @param {object} entry
 * @param {{by: object, at: number|null, validate: (history: object) => void}} facts
 * @returns {object|null} the new entry, or null when the restore would not be valid
 */
export function restoreExactly(history, entry, { by, at, validate }) {
  const edit = beginEdit(history, { op: 'journal.undo', by, at, label: undoLabel(entry) });
  for (const [kind, tell] of /** @type {const} */ ([['steps', edit.step], ['branches', edit.branch], ['groups', edit.group], ['turns', edit.turn]])) {
    for (const record of entry.after[kind]) tell(record.id);
    for (const record of entry.before[kind]) tell(record.id);
  }
  for (const name of new Set([...Object.keys(entry.before.history), ...MOVE_FIELDS])) edit.field(name);
  for (const membership of [...entry.after.memberships, ...entry.before.memberships]) {
    edit.membership(membership.group);
    // A group holding one of those steps now is told too: its run is kept, so a rollback gives it back.
    for (const step of runOrNull(history, membership) ?? []) if (step.group !== null) edit.membership(step.group);
  }
  // Every step whose children a restore may change, and its children now.
  const affected = new Set();
  for (const record of [...entry.before.steps, ...entry.after.steps]) {
    affected.add(record.id);
    if (record.parent !== null) affected.add(record.parent);
  }
  const childrenNow = new Map();
  for (const id of affected) if (history.steps.has(id)) childrenNow.set(id, [...history.steps.get(id).children]);
  const afterById = new Map(entry.after.steps.map(record => [record.id, record]));
  const activeNow = history.activeBranch;
  try {
    for (const kind of Object.values(KINDS)) {
      for (const record of entry.after[kind]) history[kind].delete(record.id);
      for (const record of entry.before[kind]) history[kind].set(record.id, copyOf(kind, record));
    }
    for (const id of affected) {
      const step = history.steps.get(id);
      if (step === undefined) continue;
      const candidates = new Set([...(childrenNow.get(id) ?? []), ...step.children]);
      for (const record of entry.before.steps) if (record.parent === id) candidates.add(record.id);
      step.children = [...candidates].filter(child => history.steps.get(child)?.parent === id).sort((a, b) => idNumber(a) - idNumber(b));
    }
    applyMemberships(history, entry.after.memberships, entry.before.memberships);
    for (const [name, value] of Object.entries(entry.before.history)) {
      if (!MOVE_FIELDS.includes(name)) history[name] = structuredClone(value);
    }
    reindex(history);
    // The head goes back where the edit found it unless a move took it elsewhere since (then it stays).
    const before = entry.before.history;
    if (Object.hasOwn(before, 'headId') && (history.headId === entry.after.history.headId || !history.steps.has(history.headId))) {
      history.headId = before.headId;
    }
    for (let id = history.headId; !history.steps.has(id);) {
      // A head on a step the restore takes out goes to its nearest step left.
      const parent = afterById.get(id)?.parent ?? null;
      if (parent === null) throw new RangeError('A restore would take out the step shown and every step above it');
      id = parent;
      history.headId = id;
    }
    // The active branch the edit found while the one it left is still active (no move since), else the one kept.
    const untouched = before.activeBranch !== undefined && entry.after.history.activeBranch === activeNow;
    const wanted = untouched ? before.activeBranch : history.activeBranch;
    history.activeBranch = activeBranchAt(history, history.headId, wanted);
    requireBeforeValues(history, entry);
    validate(history);
  } catch (error) {
    rollbackEdit(edit);
    if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
    return null;
  }
  history.journal = history.journal.filter(other => other.id !== entry.id);
  return commitEdit(edit);
}

/**
 * Every step a restore put back, and every step below one, has its parent's
 * values as its before-values (the values above a step may have changed
 * since the entry, when a later edit applied steps there again, and the
 * values below a step put back follow from it): else the restore is not
 * exact. One walk of each subtree, its values carried down.
 */
function requireBeforeValues(history, entry) {
  const seen = new Set();
  for (const record of [...entry.before.steps].sort((a, b) => idNumber(a.id) - idNumber(b.id))) {
    const top = history.steps.get(record.id);
    if (top === undefined || top.parent === null || seen.has(top.id)) continue;
    const stack = [[top.id, valuesAt(history, top.parent)]];
    while (stack.length > 0) {
      const [id, parentValues] = stack.pop();
      seen.add(id);
      const step = history.steps.get(id);
      for (const [domain, hash] of Object.entries(step.before)) {
        if (parentValues[domain] !== hash) throw new RangeError(`Step "${id}" would no longer follow from its parent's ${domain}`);
      }
      const values = { ...parentValues, ...step.after };
      for (const child of step.children) stack.push([child, values]);
    }
  }
}

/**
 * Empty Recently deleted of one entry, or of every entry: their patches go,
 * so the values only they name can be pruned. Returns the entries purged.
 */
export function purgeEntries(history, entryId = null) {
  const purged = [];
  history.journal = history.journal.map(entry => {
    if (entry.purged || (entryId !== null && entry.id !== entryId)) return entry;
    purged.push(entry.id);
    return { ...entry, before: null, after: null, purged: true };
  });
  return purged;
}
