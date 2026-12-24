/**
 * @fileoverview Deleting steps and restoring from Recently deleted, for `history.js`. A delete takes steps out and applies
 * again only the steps below them whose touched domains changed or whose
 * inputs (result inputs and name context) changed but for generated ids
 * (`canonical`), each on its new parent's values, with Cancel. An analysis's
 * run is flagged where a step that set what it runs on no longer applies
 * (`replay.js` `unsetFor`), as in a replay. A step applied
 * again in place adds no step: one that would need another action first
 * (`dispatcher.js`, required actions) is kept, flagged. A restore puts
 * an entry back exactly (tried on the records and checked whole first) or
 * as new objects (removed steps applied again by name as branches, each line
 * on its restored parent, journaled itself); undoing a rename whose old name
 * was taken since is refused with the name to use instead.
 *
 * @module app/history/delete-restore
 */

import { DOMAIN_IDS } from '../actions/domains.js';
import { throwIfAborted } from '../../utils/abort.js';
import { HISTORY_SENTENCES, idNumber, nameKey, suffixedName, validateHistory } from './model.js';
import { branchOf, branchSteps, setStepNotes, stepOf, historyRecord, valuesAt } from './tree.js';
import { bookmarked, setMainBranch, stepNamed, takeOut } from './branches.js';
import { beginEdit, commitEdit, entryOf, exactRestorable, membershipStepIds, restoreExactly, restoreNameClash, rollbackEdit, undoLabel } from './journal.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { sameValue } from '../state/domains/same-value.js';
import { quoteName } from '../actions/targets/names.js';
import { unsetAfter, unsetFor } from './replay.js';

const refuse = (message, code, type = null) => new ActionRefused(message, { code, type });

/** The journal ops that rename: undoing one whose old name was taken since is refused with the name to take instead. */
const RENAME_OPS = Object.freeze(['branch.rename', 'group.rename', 'rename', 'bookmark.set']);

/**
 * @param {object} h - the history's own context (`history.js`): its operations, and getters
 *   and setters of what it holds now (`active`, `coalesceStep`, `destroyed`, `exclusiveHeavy`, `headValues`, `pending`, `shown`)
 */
export function createDeleteRestore(h) {
  const {
    byOf, canonicalIds, canonicalValue, catalog, dispatcher, domains, foreignOf, journaled, liveHistories, notify, notifyEdit, now, off, parts, pausedDraftAt, pool, replayAsBranch, replayableParams, requireExclusive, withParams, restoreTo, sameCanonical, settleBeforeMove, show, withoutOff,
  } = h;

  // -------------------------------------------------------------------------
  // Deleting a step, with only its dependants applied again

  /** The domains a recorded step's action may write (its catalog's, else what it recorded). */
  function touchesOf(step) {
    if (step.type === null || !catalog.has(step.type)) return new Set(step.touches);
    return new Set([...catalog.get(step.type).touches, ...step.touches]);
  }

  /**
   * The domains a recorded step's action reads: the result inputs it took,
   * as its record holds them, and the state its parameters' names resolve in
   * (the catalog's `context`). An action declares every input any of its
   * parameters could make it read; the step records the ones it took
   * (`history.js`: its action's `reading`, or its plan's for one that
   * prepares), so a change of an input it never read applies nothing again
   * for the same result. One the action captures (its result holds the value
   * it read: `captures`) is none of them: the result stays the one it is.
   */
  function inputsOf(step) {
    const recorded = Object.keys(step.reads).filter(key => key !== 'history');
    if (step.type === null || !catalog.has(step.type)) return new Set(recorded);
    const { captures, context } = catalog.get(step.type);
    return new Set([...recorded.filter(input => !captures.includes(input)), ...(context ?? [])].filter(input => input !== 'history'));
  }

  /**
   * Whether the part of `domain` a recorded step read (its owner's
   * `partRead`, `parts.js`) is the same in two states (`{values, views}`:
   * domain → hash, and the `views` hash the step runs with there), values
   * compared in their canonical form. The part names a user field by the id
   * it had where the step read it, which the canonical form renames by its
   * place in each state's `field-overlays` (`canonicalIds`), and what the
   * domain's own value holds under a generated id (a highlight page) by its
   * place there (`parts.canonicalPart`); a part told in
   * the names of its state (`parts.named`) is compared with each state's
   * names, in the same form. False when the owner names no part (the whole
   * value is what it read), when the domain is the step's name context, not
   * a result input, or when the two states make it read another part
   * (another view in focus).
   */
  function readSamePart(step, domain, was, now) {
    if (!Object.hasOwn(step.reads, domain)) return false;
    const before = parts.which('read', domain, step, was.views);
    const after = parts.which('read', domain, step, now.views);
    if (before === undefined || after === undefined || before.key !== after.key) return false;
    const partIn = ({ values }) => {
      const names = parts.named(domain) ? canonicalValue('field-overlays', values) : undefined;
      const part = parts.canonicalPart(domain, canonicalIds(before.part, values), values[domain]);
      return parts.partIn(domain, canonicalValue(domain, values), part, names);
    };
    return sameValue(partIn(was), partIn(now));
  }

  /**
   * The domains whose value a step reads otherwise once those of `changed`
   * changed: they, and with the names each one told in the names of its
   * state (`parts.named`), whose value may be the same under other names: a
   * filter by "x" hides another category once "x" is another one's name.
   */
  function readOtherwise(changed) {
    return changed.has('field-overlays') ? new Set([...changed, ...DOMAIN_IDS.filter(domain => domains.has(domain) && parts.named(domain))]) : changed;
  }

  /**
   * The steps below a deleted step that a re-apply would run, by a static
   * reading (the estimate and the dialog): those whose action may write a
   * domain the deleted step changed, or reads one where the step changed
   * it (the part the step below read, when its owner names one). Parents
   * before children, oldest child first.
   */
  function dependantsOf(history, step) {
    const dirty = new Set(step.touches);
    const otherwise = readOtherwise(dirty);
    // What the deleted step changed, as two states a step below is read in: with it, and without.
    const without = valuesAt(history, step.parent);
    const withIt = { ...without, ...step.after };
    const out = [];
    // Each step below with the `views` value it ran with (the view it acted in).
    const stack = [...step.children].reverse().map(id => [id, withIt.views]);
    while (stack.length > 0) {
      const [id, views] = stack.pop();
      const each = stepOf(history, id);
      // Without the deleted step's change of the views, which view it acts in is not known here: the whole value.
      const read = domain => readSamePart(each, domain, { values: withIt, views }, { values: without, views: dirty.has('views') ? undefined : views });
      if (each.kind === 'action' && ([...touchesOf(each)].some(domain => dirty.has(domain)) || [...inputsOf(each)].some(domain => otherwise.has(domain) && !read(domain)))) out.push(each);
      for (let i = each.children.length - 1; i >= 0; i--) stack.push([each.children[i], each.after.views ?? views]);
    }
    return out;
  }

  async function deleteStepNow(history, stepId, { signal = null, meta = {}, op = 'step.delete', label = null } = {}) {
    const step = stepNamed(history, stepId);
    if (step.parent === null) throw refuse('The first step of a history cannot be deleted.', 'step-delete-first');
    const branch = branchOf(history, step.branch);
    if (branch.locked) throw refuse(HISTORY_SENTENCES.locked({ name: branch.name }), 'branch-locked');
    if (branch.id === history.mainBranch && branchSteps(history, branch.id).length === 1 && branch.base !== null) {
      throw refuse(HISTORY_SENTENCES.mainBranch(), 'branch-main');
    }
    return removeSteps(history, [step], { signal, meta, op, label: label ?? `Deleted step ${idNumber(step.id)} "${step.label}"` });
  }

  /**
   * What `step` makes when it is applied again keeps the ids it gave
   * (`remake`, `app/actions/domains.js`), which the steps below it name, until
   * the function answered is called.
   */
  function remaking(step) {
    const ends = [];
    for (const domain of Object.keys(step.after)) {
      const { remake } = domains.owner(domain);
      const [before, after] = [step.before[domain], step.after[domain]].map(hash => pool.shape(hash));
      if (remake !== undefined && before !== undefined && after !== undefined) ends.push(remake(before, after));
    }
    return () => { for (const end of ends) end(); };
  }

  /**
   * Take `removedSteps` out and apply again only the steps below them that
   * changed or read what they changed, each on its new parent's values;
   * one that no longer applies is kept, flagged. Journaled; Cancel (`signal`)
   * puts everything back exactly.
   */
  async function removeSteps(history, removedSteps, { signal, meta, op, label }) {
    requireExclusive('Taking steps out');
    const by = byOf(meta);
    if (history === h.active) settleBeforeMove(history, by);
    const edit = beginEdit(history, { op, by, at: now(), label });
    const shownAtStart = { ...h.shown };
    const headBefore = history.headId;
    // Old values at each step below, before anything changes: what "dirty" compares with. A top is a
    // step whose parent is taken out; its old parent's values are kept for it, so a top the walk from
    // another top reaches (A, P1, B, P2 with A and B taken out: P2 hangs below P1) is compared with its own
    // old parent, B, and is applied once. Ids are creation order, so a top below another comes later.
    const ids = new Set(removedSteps.map(step => step.id));
    const oldParentOf = new Map();
    for (const step of removedSteps) {
      for (const child of step.children) if (!ids.has(child)) oldParentOf.set(child, valuesAt(history, step.id));
    }
    const tops = [...oldParentOf.keys()].sort((a, b) => idNumber(a) - idNumber(b));
    const reached = new Set();
    const reapplied = [];
    const flagged = [];
    try {
      takeOut(history, edit, [...ids]);
      const stack = [];
      const pushTops = () => {
        // The next top no walk reached yet, on the values of its parent as they are now.
        while (tops.length > 0) {
          const id = tops.shift();
          if (reached.has(id) || !history.steps.has(id)) continue;
          stack.push({ id, oldParent: oldParentOf.get(id), newParent: valuesAt(history, stepOf(history, id).parent), unset: [] });
          return;
        }
      };
      pushTops();
      while (stack.length > 0) {
        throwIfAborted(signal);
        const { id, oldParent, newParent, unset } = stack.pop();
        const each = stepOf(history, id);
        /** What of the analyses the steps no longer applied leave out of place for those below. */
        let unsetBelow = unsetAfter(unset, each, true);
        const oldAt = { ...oldParent, ...each.after };
        const dirty = new Set(DOMAIN_IDS.filter(domain => oldParent[domain] !== newParent[domain]));
        // An input is changed when its canonical form is: a value that differs only by generated ids
        // (a highlight made again under a new id) changes nothing a step reads.
        const changed = new Set();
        for (const domain of dirty) if (!await sameCanonical(domain, oldParent, newParent)) changed.add(domain);
        const changedInputs = readOtherwise(changed);
        if (dirty.size > 0) {
          if (each.kind === 'outside') {
            const lost = each.touches.filter(domain => dirty.has(domain));
            if (lost.length > 0) {
              unsetBelow = unsetAfter(unset, each, !lost.includes('analysis'));
              edit.step(id);
              each.touches = each.touches.filter(domain => !dirty.has(domain));
              for (const domain of lost) { delete each.before[domain]; delete each.after[domain]; }
              if (each.touches.length === 0) each.reason = 'No longer changes anything';
            }
          } else if (each.kind === 'squashed') {
            const kept = each.touches.filter(domain => newParent[domain] !== each.after[domain]);
            edit.step(id);
            each.before = Object.fromEntries(kept.map(domain => [domain, newParent[domain]]));
            each.after = Object.fromEntries(kept.map(domain => [domain, each.after[domain]]));
            each.touches = kept;
          } else if (each.kind === 'action' && each.status === 'applied'
            && ([...touchesOf(each)].some(domain => dirty.has(domain))
              // An input changed where the step read it: the part its owner names, else the whole value.
              || [...inputsOf(each)].some(domain => changedInputs.has(domain)
                && !readSamePart(each, domain, { values: oldParent, views: oldParent.views }, { values: newParent, views: newParent.views })))) {
            edit.step(id);
            // Recorded with an action this catalogue cannot replay as recorded (a file's stamps said it): flagged.
            // Else its record names its parameters' arrays: the action takes them whole.
            const recorded = foreignOf(history.id, id);
            const prepared = recorded === null ? replayableParams(await withParams(each), null) : { reason: recorded };
            let failure = prepared.reason ?? unsetFor(unset, each, domain => (newParent[domain] === undefined ? undefined : pool.shape(newParent[domain])));
            if (failure === null) {
              await restoreTo(newParent, { signal });
              const remade = remaking(each);
              try {
                // Heavy work it finds is the delete's (its agent asked: `exclusiveHeavy`).
                await dispatcher.dispatch(each.type, prepared.params, { origin: 'replay', internal: true, rewrite: id, signal, heavy: h.exclusiveHeavy });
                reapplied.push(id);
              } catch (error) {
                if (signal?.aborted) throw error;
                failure = error?.message ?? String(error);
              } finally {
                remade();
              }
            }
            if (failure !== null) {
              unsetBelow = unsetAfter(unset, each, false);
              each.status = 'unapplicable';
              each.reason = failure;
              each.touches = [];
              each.before = {};
              each.after = {};
              flagged.push({ step: id, reason: failure });
            }
          }
        }
        const newAt = { ...newParent, ...each.after };
        for (let i = each.children.length - 1; i >= 0; i--) {
          const child = each.children[i];
          if (oldParentOf.has(child)) reached.add(child);
          stack.push({ id: child, oldParent: oldParentOf.get(child) ?? oldAt, newParent: newAt, unset: unsetBelow });
        }
        if (stack.length === 0) pushTops();
      }
      throwIfAborted(signal);
      const target = valuesAt(history, history.headId);
      if (history === h.active) {
        h.headValues = target;
        await restoreTo({ ...target, ...Object.fromEntries(off().map(id => [id, shownAtStart[id]]).filter(([, hash]) => hash !== undefined)) }, { signal });
      }
    } catch (error) {
      rollbackEdit(edit);
      history.headId = headBefore;
      if (history === h.active) {
        h.headValues = valuesAt(history, history.headId);
        try { await restoreTo(shownAtStart); } catch (rollbackError) { error.rollbackError ??= rollbackError; }
      }
      throw error;
    }
    const entry = commitEdit(edit);
    h.coalesceStep = null;
    if (entry !== null) notifyEdit(history, entry, edit);
    return { reapplied, flagged, head: history.headId, journal: entry?.id ?? null };
  }

  // -------------------------------------------------------------------------
  // Restoring from Recently deleted

  /**
   * Undo a journal entry: exactly when nothing changed what it made since,
   * else as new objects. Steps it removed come back applied again by name on
   * their nearest surviving step, as a branch named after theirs ("X
   * (restored)" when the name is taken), each flagged where it does not
   * apply; names and flags it changed are set back where their records
   * still exist (a name taken since gets "(restored)").
   */
  async function restoreEntry(history, entryId, { meta = {}, signal = null } = {}) {
    const entry = entryOf(history, entryId);
    if (entry === null) {
      throw refuse(`There is no entry ${quoteName(entryId)} in Recently deleted of the history ${quoteName(history.name)}.`, 'no-such-deleted-entry');
    }
    if (entry.purged) throw refuse(`${quoteName(entry.label)} was emptied from Recently deleted; it can no longer be restored.`, 'deleted-entry-emptied');
    const by = byOf(meta);
    if (entry.op === 'load') {
      // Undoing a load: the history it loaded goes to Recently deleted (restorable from there).
      const removal = await h.removeHistory(history, by, 'history.journal.undo');
      return { entry: entryId, restored: 'exact', journal: removal.id, branch: null, report: [] };
    }
    const clash = restoreClash(history, entry);
    if (clash !== null && RENAME_OPS.includes(entry.op)) {
      // Undoing a rename whose old name was taken since: refused, with the name it can take instead.
      const taken = clash.kind === 'history' ? liveHistories().map(other => other.name)
        : clash.kind === 'bookmark' ? [...history.steps.values()].flatMap(step => (step.bookmark === null ? [] : [step.bookmark]))
          : [...history[clash.kind === 'branch' ? 'branches' : 'groups'].values()].map(record => record.name);
      const instead = suffixedName(clash.name, 'restored', taken);
      const refusal = refuse(`${HISTORY_SENTENCES.nameTaken({ kind: clash.kind, name: clash.name })} Rename to ${quoteName(instead)} instead.`, 'restore-name-taken');
      refusal.suggestion = { name: instead };
      throw refusal;
    }
    if (clash === null && exactRestorable(history, entry)) {
      const headBefore = history.headId;
      const moves = Object.hasOwn(entry.before.history, 'headId') && entry.before.history.headId !== history.headId;
      if (history === h.active && moves) settleBeforeMove(history, by);
      const made = restoreExactly(history, entry, { by, at: now(), validate: validRestore });
      if (made !== null) {
        if (entry.op === 'remove') {
          const taken = liveHistories().filter(other => other !== history).map(other => other.name);
          history.name = suffixedName(history.name, 'restored', taken);
        }
        if (history === h.active) {
          h.headValues = valuesAt(history, history.headId);
          if (history.headId !== headBefore || DOMAIN_IDS.some(id => !h.isHead(id, h.shown[id]) && !off().includes(id))) {
            await restoreTo(withoutOff({ ...h.headValues, ...(pausedDraftAt(history, h.headValues) ?? {}) }));
          }
          h.pending = null;
          h.coalesceStep = null;
        }
        const steps = new Set([
          ...made.after.steps.map(step => step.id),
          ...made.before.steps.filter(step => history.steps.has(step.id)).map(step => step.id),
          // A restored group edit changes its steps' group without keeping them.
          ...membershipStepIds(history, made),
        ]);
        notify('edited', { history: history.id, op: made.op, journal: made.id, label: made.label, steps: [...steps], removed: made.before.steps.filter(step => !history.steps.has(step.id)).map(step => step.id), journalRemoved: [entry.id] });
        if (entry.op === 'remove') notify('history', { history: history.id });
        return { entry: entryId, restored: 'exact', journal: made.id, branch: null, report: [] };
      }
    }
    return restoreAsNew(history, entry, { meta, signal });
  }

  /** A name the restore would give that another record (or history) holds now, `{kind, name}`, or null. */
  function restoreClash(history, entry) {
    const clash = restoreNameClash(history, entry);
    if (clash !== null) return clash;
    const name = entry.before.history.name;
    if (name !== undefined && liveHistories().some(other => other !== history && nameKey(other.name) === nameKey(name))) {
      return { kind: 'history', name };
    }
    return null;
  }

  /** The check an exact restore's result passes before it is kept: the model's history, whole. */
  function validRestore(history) {
    validateHistory(historyRecord(history));
  }

  /**
   * Restore an entry as new objects (later edits changed what it made, or the
   * exact result would not be valid). Only names, flags, notes, bookmarks
   * and groups: set back where their records still exist. Steps it removed
   * (or replaced: a squash's run, from its before-patch, in full) are applied
   * again by name, each line of them as a branch named after theirs on its
   * nearest surviving step, or on the step this restore made of its parent
   * (a sub-branch lands on its restored parent). The restore is journaled
   * with the records it made, so it can be undone in turn. Returns
   * `{entry, restored: 'as-new', journal, branch, report}`.
   */
  async function restoreAsNew(history, entry, { meta, signal }) {
    const afterById = new Map(entry.after.steps.map(step => [step.id, step]));
    const replaced = step => {
      const now = afterById.get(step.id);
      return now !== undefined && now.kind === 'squashed' && JSON.stringify(now.squashed) !== JSON.stringify(step.squashed);
    };
    const again = entry.before.steps.filter(step => step.parent !== null && ((!history.steps.has(step.id) && !afterById.has(step.id)) || replaced(step)));
    if (again.length === 0) {
      const { entry: made } = await journaled(history, { op: 'journal.undo', label: undoLabel(entry, { asNew: true }), meta }, edit => {
        const names = kind => [...history[kind].values()].map(record => record.name);
        const afterOf = (kind, id) => entry.after[kind].find(record => record.id === id) ?? null;
        // Notes are set back as the edit changed them (those it added go, those it removed come back
        // unless they are held elsewhere now, a squash having carried them); notes added since stay.
        const holders = new Map();
        const hold = (key, notes) => { for (const note of notes) holders.set(note.id, key); };
        hold('history', history.notes);
        for (const kind of ['steps', 'branches', 'groups', 'turns']) for (const record of history[kind].values()) hold(`${kind}:${record.id}`, record.notes);
        const notesBack = (key, now, was, made) => {
          const added = new Set((made ?? []).map(note => note.id).filter(id => !was.some(note => note.id === id)));
          const out = now.filter(note => !added.has(note.id));
          for (const note of was) {
            const at = holders.get(note.id);
            if (!out.some(other => other.id === note.id) && (at === undefined || at === key)) out.push(structuredClone(note));
          }
          return out.sort((a, b) => idNumber(a.id) - idNumber(b.id));
        };
        for (const was of entry.before.branches) {
          const now = history.branches.get(was.id);
          if (now === undefined) continue;
          edit.branch(was.id);
          Object.assign(now, {
            name: nameKey(now.name) === nameKey(was.name) ? was.name : suffixedName(was.name, 'restored', names('branches').filter(name => name !== now.name)),
            locked: was.locked, archived: was.id === history.mainBranch ? false : was.archived,
            notes: notesBack(`branches:${was.id}`, now.notes, was.notes, afterOf('branches', was.id)?.notes),
          });
        }
        for (const was of entry.before.groups) {
          const now = history.groups.get(was.id);
          if (now === undefined) continue;
          edit.group(was.id);
          now.name = nameKey(now.name) === nameKey(was.name) ? was.name : suffixedName(was.name, 'restored', names('groups').filter(name => name !== now.name));
          now.notes = notesBack(`groups:${was.id}`, now.notes, was.notes, afterOf('groups', was.id)?.notes);
        }
        for (const was of entry.before.steps) {
          const now = history.steps.get(was.id);
          if (now === undefined) continue;
          edit.step(was.id);
          setStepNotes(now, notesBack(`steps:${was.id}`, now.notes, was.notes, afterOf('steps', was.id)?.notes));
          if (was.bookmark === null || bookmarked(history, was.bookmark) === null) now.bookmark = was.bookmark;
        }
        for (const was of entry.before.turns) {
          const now = history.turns.get(was.id);
          if (now === undefined) continue;
          edit.turn(was.id);
          now.notes = notesBack(`turns:${was.id}`, now.notes, was.notes, afterOf('turns', was.id)?.notes);
        }
        for (const [name, value] of Object.entries(entry.before.history)) {
          if (name === 'headId' || name === 'activeBranch') continue;
          if (name === 'mainBranch') {
            // Main again as any branch is made main: one archived since is shown again (the main branch never is archived).
            if (history.branches.has(value)) setMainBranch(history, edit, history.branches.get(value));
            continue;
          }
          if (name === 'name' && liveHistories().some(other => other !== history && nameKey(other.name) === nameKey(value))) continue;
          edit.field(name);
          history[name] = name === 'notes' ? notesBack('history', history.notes, value, entry.after.history.notes) : structuredClone(value);
        }
        if (history.branches.get(history.activeBranch)?.archived && stepOf(history, history.headId).branch !== history.activeBranch) {
          edit.field('activeBranch');
          history.activeBranch = stepOf(history, history.headId).branch;
        }
        // Whatever it set back, the result is a valid history, or nothing changes.
        validRestore(history);
      });
      return { entry: entry.id, restored: 'as-new', journal: made?.id ?? null, branch: null, report: [] };
    }
    // Lines of steps (one branch, each the parent of the next), in id order: parents come first.
    const before = new Map(entry.before.steps.map(step => [step.id, step]));
    const againIds = new Set(again.map(step => step.id));
    const lines = [];
    const lineEndingAt = new Map();
    for (const step of [...again].sort((a, b) => idNumber(a.id) - idNumber(b.id))) {
      const line = lineEndingAt.get(step.parent);
      if (line !== undefined && line.branch === step.branch) {
        lineEndingAt.delete(step.parent);
        line.steps.push(step);
        lineEndingAt.set(step.id, line);
      } else {
        const made = { parent: step.parent, branch: step.branch, steps: [step] };
        lines.push(made);
        lineEndingAt.set(step.id, made);
      }
    }
    const made = new Map();
    // The step a line hangs on: the step this restore made of its parent, else its nearest surviving one.
    const anchorOf = parentId => {
      for (let id = parentId; id !== null && id !== undefined; id = before.get(id)?.parent ?? null) {
        if (made.has(id)) return made.get(id);
        if (!againIds.has(id) && history.steps.has(id)) return id;
      }
      return history.rootId;
    };
    const by = byOf(meta);
    if (history === h.active) settleBeforeMove(history, by);
    const headBefore = history.headId;
    const firstStep = history.nextStep;
    const firstBranch = history.nextBranch;
    const edit = beginEdit(history, { op: 'journal.undo', by, at: now(), label: undoLabel(entry, { asNew: true }) });
    edit.field('headId');
    edit.field('activeBranch');
    const report = [];
    const branches = [];
    let failure = null;
    try {
      for (const line of lines) {
        const anchor = anchorOf(line.parent);
        if (idNumber(anchor) < firstStep) edit.step(anchor);
        const name = entry.before.branches.find(branch => branch.id === line.branch)?.name ?? branchOf(history, history.activeBranch).name;
        const taken = [...history.branches.values()].map(branch => branch.name);
        const result = await replayAsBranch(history, anchor, line.steps, suffixedName(name, 'restored', taken), { signal, meta, made });
        report.push(...result.report);
        if (result.branch !== null) branches.push(result.branch);
      }
      if (history.steps.has(headBefore) && history.headId !== headBefore) await show(history, headBefore);
    } catch (error) {
      // A stopped or failed restore keeps what it applied, journaled as made so far.
      failure = error;
    }
    for (const id of history.steps.keys()) if (idNumber(id) >= firstStep) edit.made('step', id);
    for (const id of history.branches.keys()) if (idNumber(id) >= firstBranch) edit.made('branch', id);
    const first = branches[0] ?? null;
    edit.relabel(`${undoLabel(entry, { asNew: true })}${first === null ? '' : ` (branch "${first.name}")`}`);
    // The entry is kept (what it removed stays in Recently deleted); the restore says what it made.
    const note = commitEdit(edit, { always: true });
    notifyEdit(history, note, edit);
    if (failure !== null && !signal?.aborted && !h.destroyed) throw failure;
    return { entry: entry.id, restored: 'as-new', journal: note.id, branch: first, report };
  }

  return { dependantsOf, deleteStepNow, removeSteps, restoreEntry };
}
