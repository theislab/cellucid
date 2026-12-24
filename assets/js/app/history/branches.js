/**
 * @fileoverview Branches, groups and bookmarks of one history: naming them,
 * finding them by name or id, where a new step goes, and the structural
 * edits (delete a branch, take a step out, squash a run, group a run) as
 * pure changes of the live records (`tree.js`), each told to the edit that
 * journals it (`journal.js`). No page: values are never read here, only their hashes.
 *
 * @module app/history/branches
 */

import { ActionRefused } from '../actions/dispatcher.js';
import {
  createBranch, createGroup, defaultName, HISTORY_ID_PATTERNS, HISTORY_SENTENCES, idNumber, idOf,
  nameKey, nameProblem, normalizeName, sameBy, squashedLabel, suffixedName,
} from './model.js';
import {
  branchOf, branchSteps, branchesForkingAt, detachSteps, isOnPath, orderedDomains, pathBetween,
  stepOf, valuesAt,
} from './tree.js';

const refuse = (message, code) => new ActionRefused(message, { code });

// ---------------------------------------------------------------------------
// Names

/** A name made ready for `kind`, or a refusal (`history-name-form`) saying why it cannot be one. */
export function checkedName(kind, text) {
  const problem = nameProblem(kind, text);
  if (problem !== null) throw refuse(problem, 'history-name-form');
  return normalizeName(text);
}

/** Refuse a name another branch has (by key), naming it. */
function requireFreeBranchName(history, name, exceptId = null) {
  const key = nameKey(name);
  for (const branch of history.branches.values()) {
    if (branch.id !== exceptId && nameKey(branch.name) === key) {
      const where = branch.base === null ? null : `from step ${idNumber(branch.base)}`;
      throw refuse(HISTORY_SENTENCES.nameTaken({ kind: 'branch', name: branch.name, where }), 'branch-name-taken');
    }
  }
}

function requireFreeGroupName(history, name, exceptId = null) {
  const key = nameKey(name);
  for (const group of history.groups.values()) {
    if (group.id !== exceptId && nameKey(group.name) === key) {
      throw refuse(HISTORY_SENTENCES.nameTaken({ kind: 'group', name: group.name }), 'step-group-name-taken');
    }
  }
}

/** The default name of the next branch: "Branch <nextBranch>", skipping names taken. */
function nextBranchName(history) {
  return defaultName('Branch', history.nextBranch, [...history.branches.values()].map(branch => branch.name));
}

/** A branch named or numbered `ref` (`b3` or its name, any case), or a refusal naming the branches. */
export function branchNamed(history, ref) {
  if (HISTORY_ID_PATTERNS.branch.test(ref) && history.branches.has(ref)) return history.branches.get(ref);
  const key = nameKey(ref);
  for (const branch of history.branches.values()) if (nameKey(branch.name) === key) return branch;
  throw refuse(HISTORY_SENTENCES.noBranch({ ref, names: [...history.branches.values()].map(branch => branch.name) }), 'no-such-branch');
}

/** A group named or numbered `ref`, or a refusal naming the groups. */
export function groupNamed(history, ref) {
  if (HISTORY_ID_PATTERNS.group.test(ref) && history.groups.has(ref)) return history.groups.get(ref);
  const key = nameKey(ref);
  for (const group of history.groups.values()) if (nameKey(group.name) === key) return group;
  throw refuse(HISTORY_SENTENCES.noGroup({ ref, names: [...history.groups.values()].map(group => group.name) }), 'no-such-step-group');
}

/** A step of `history` by id, or a refusal naming it. */
export function stepNamed(history, stepId) {
  const step = history.steps.get(stepId);
  if (step === undefined) throw refuse(HISTORY_SENTENCES.noStep({ step: stepId, history: history.name }), 'no-such-step');
  return step;
}

/** The step bookmarked `name` (any case): its own bookmark, or one a squash carried onto it; or null. */
export function bookmarked(history, name) {
  const key = nameKey(name);
  for (const step of history.steps.values()) {
    if (step.bookmark !== null && nameKey(step.bookmark) === key) return step;
    if (step.squashed?.carried.bookmarks.some(each => nameKey(each) === key)) return step;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Where a new step goes

/**
 * The branch a step appended at the head goes on: the active branch when the
 * head is its tip and it is not locked and no "Branch here" is pending, else
 * a new branch from the head (named the pending name, an agent's "Claude:
 * <label>", or the next "Branch n"). Returns `{branch, made, sentence}`;
 * `made` is the new branch's record (not yet in the history), `sentence` what
 * the status line says once (a locked branch's change started another).
 *
 * @param {object} history
 * @param {{pending: {name: string|null, from: string}|null, by: object, label: string, at: number|null, stepId: string}} facts
 */
export function branchForNewStep(history, { pending, by, label, at, stepId }) {
  const active = branchOf(history, history.activeBranch);
  if (pending === null && active.tip === history.headId && !active.locked) return { branch: active.id, made: null, sentence: null };
  const id = idOf('branch', history.nextBranch);
  let name = pending?.name ?? null;
  if (name === null && by.origin === 'agent') {
    name = suffixedName(`${by.agent}: ${label}`, 'more', [...history.branches.values()].map(branch => branch.name));
    if (nameProblem('branch', name) !== null) name = null;
  }
  if (name === null) name = nextBranchName(history);
  const made = createBranch({ id, name, base: history.headId, tip: stepId, createdAt: at, by });
  const sentence = pending === null && active.locked && active.tip === history.headId
    ? HISTORY_SENTENCES.lockedStarted({ name: active.name, started: name })
    : null;
  return { branch: id, made, sentence };
}

/** Put a step made by `branchForNewStep` on its branch (the history's counters, tip, active branch). */
export function placeStep(history, { branch, made }, step) {
  if (made !== null) {
    history.branches.set(made.id, made);
    history.nextBranch = idNumber(made.id) + 1;
  }
  const record = branchOf(history, branch);
  record.tip = step.id;
  // A change at an archived branch's tip continues it and shows it again.
  if (record.archived) record.archived = false;
  history.activeBranch = branch;
  history.headId = step.id;
}

// ---------------------------------------------------------------------------
// Moves

/**
 * The active branch after the head moves to `stepId`: `branchId` (the
 * active one by default) when the step is on its path (an archived one only
 * while the head is on its own steps), else the step's branch.
 */
export function activeBranchAt(history, stepId, branchId = history.activeBranch) {
  const active = history.branches.get(branchId);
  const own = stepOf(history, stepId).branch;
  if (active !== undefined && isOnPath(history, stepId, active.tip) && (!active.archived || own === active.id)) return active.id;
  return own;
}

/** After steps were taken out: the active branch as `activeBranchAt` says for the head, told to `edit` when it changes. */
function settleActiveBranch(history, edit) {
  const kept = activeBranchAt(history, history.headId);
  if (kept !== history.activeBranch) {
    edit.field('activeBranch');
    history.activeBranch = kept;
  }
}

// ---------------------------------------------------------------------------
// Renames and flags

export function renameBranch(history, edit, branch, text) {
  if (branch.locked) throw refuse(HISTORY_SENTENCES.locked({ name: branch.name }), 'branch-locked');
  const name = checkedName('branch', text);
  requireFreeBranchName(history, name, branch.id);
  edit.branch(branch.id);
  branch.name = name;
}

export function archiveBranch(history, edit, branch, archived) {
  if (archived && branch.id === history.mainBranch) throw refuse(HISTORY_SENTENCES.mainBranch(), 'branch-main');
  edit.branch(branch.id);
  branch.archived = archived;
  if (archived && history.activeBranch === branch.id && stepOf(history, history.headId).branch !== branch.id) {
    // The model keeps an archived active branch only while the head is on it.
    edit.field('activeBranch');
    history.activeBranch = stepOf(history, history.headId).branch;
  }
}

export function setMainBranch(history, edit, branch) {
  if (branch.archived) {
    edit.branch(branch.id);
    branch.archived = false;
  }
  edit.field('mainBranch');
  history.mainBranch = branch.id;
}

export function lockBranch(history, edit, branch, locked) {
  edit.branch(branch.id);
  branch.locked = locked;
}

// ---------------------------------------------------------------------------
// Bookmarks

export function setBookmark(history, edit, step, text) {
  if (text === null) {
    edit.step(step.id);
    step.bookmark = null;
    return null;
  }
  const name = checkedName('bookmark', text);
  const other = bookmarked(history, name);
  if (other !== null && (other.id !== step.id || nameKey(other.bookmark ?? '') !== nameKey(name))) {
    throw refuse(HISTORY_SENTENCES.bookmarkTaken({ name, step: other.id }), 'bookmark-name-taken');
  }
  edit.step(step.id);
  step.bookmark = name;
  return name;
}

// ---------------------------------------------------------------------------
// Groups

/** The steps from `fromId` to `toId` when they are consecutive steps of one branch's own steps, else a refusal. */
function runOf(history, fromId, toId) {
  const from = stepNamed(history, fromId);
  const to = stepNamed(history, toId);
  const fail = () => refuse(HISTORY_SENTENCES.notConsecutive({ from: fromId, to: toId }), 'steps-not-consecutive');
  if (from.parent === null || from.branch !== to.branch || !isOnPath(history, from.id, to.id)) throw fail();
  const run = [from, ...pathBetween(history, from.id, to.id)];
  if (run.some(step => step.branch !== from.branch)) throw fail();
  return run;
}

/** Refuse a run that holds part of a turn, naming the run widened to whole turns. */
function requireWholeTurns(history, run) {
  const inside = new Set(run.map(step => step.id));
  const turns = new Set(run.map(step => step.by.turn).filter(turn => turn !== null));
  if (turns.size === 0) return;
  const branch = run[0].branch;
  const own = branchSteps(history, branch);
  let first = idNumber(run[0].id);
  let last = idNumber(run[run.length - 1].id);
  let split = null;
  for (const step of own) {
    if (step.by.turn !== null && turns.has(step.by.turn) && !inside.has(step.id)) {
      split ??= history.turns.get(step.by.turn)?.label ?? step.by.turn;
      first = Math.min(first, idNumber(step.id));
      last = Math.max(last, idNumber(step.id));
    }
  }
  if (split !== null) throw refuse(HISTORY_SENTENCES.splitsTurn({ label: split, from: `s${first}`, to: `s${last}` }), 'steps-split-turn');
}

/** `asOne`: what one press did (`Group.asOne`). */
export function createGroupOver(history, edit, { from, to, name: text, by, at, asOne = false }) {
  const run = runOf(history, from, to);
  const name = checkedName('group', text);
  requireFreeGroupName(history, name);
  const grouped = run.find(step => step.group !== null);
  if (grouped !== undefined) throw refuse(HISTORY_SENTENCES.inGroup({ step: grouped.id, name: history.groups.get(grouped.group).name }), 'step-in-group');
  requireWholeTurns(history, run);
  const id = idOf('group', history.nextGroup);
  edit.group(id);
  edit.membership(id);
  history.groups.set(id, createGroup({ id, name, createdAt: at, by, asOne }));
  history.nextGroup++;
  for (const step of run) step.group = id;
  return { group: history.groups.get(id), steps: run.length };
}

/** A group's steps, first first (consecutive steps of one branch). */
function groupSteps(history, groupId) {
  const members = [...history.steps.values()].filter(step => step.group === groupId);
  return members.sort((a, b) => idNumber(a.id) - idNumber(b.id));
}

export function renameGroup(history, edit, group, text) {
  const name = checkedName('group', text);
  requireFreeGroupName(history, name, group.id);
  edit.group(group.id);
  group.name = name;
}

export function extendGroup(history, edit, group, toId) {
  const members = groupSteps(history, group.id);
  const last = members[members.length - 1];
  const to = stepNamed(history, toId);
  // A step it holds already (its last one, one before, or a later step of a turn of it, which joined it).
  if (to.group === group.id) throw refuse(HISTORY_SENTENCES.alreadyInGroup({ step: to.id, name: group.name }), 'step-already-in-group');
  if (to.branch !== last.branch || !isOnPath(history, last.id, to.id)) {
    throw refuse(HISTORY_SENTENCES.notConsecutive({ from: members[0].id, to: toId }), 'steps-not-consecutive');
  }
  const added = runOf(history, members[0].id, toId).slice(members.length);
  const grouped = added.find(step => step.group !== null);
  if (grouped !== undefined) throw refuse(HISTORY_SENTENCES.inGroup({ step: grouped.id, name: history.groups.get(grouped.group).name }), 'step-in-group');
  requireWholeTurns(history, [...members, ...added]);
  edit.membership(group.id);
  // With steps of other presses in it, it is no longer what one press did.
  if (group.asOne === true) {
    edit.group(group.id);
    delete group.asOne;
  }
  for (const step of added) step.group = group.id;
  return members.length + added.length;
}

export function removeGroup(history, edit, group) {
  edit.membership(group.id);
  for (const step of groupSteps(history, group.id)) step.group = null;
  edit.group(group.id);
  history.groups.delete(group.id);
}

/** Remove the groups left with no step (after steps were taken out), telling the edit. */
function dropEmptyGroups(history, edit) {
  const used = new Set();
  for (const step of history.steps.values()) if (step.group !== null) used.add(step.group);
  const removed = [];
  for (const group of [...history.groups.values()]) {
    if (used.has(group.id)) continue;
    edit.group(group.id);
    history.groups.delete(group.id);
    removed.push({ id: group.id, name: group.name });
  }
  return removed;
}

/** Remove the turns left with no step (and nothing done outside the state), and point each other turn at the branch of its last step if its own went. */
function settleTurns(history, edit) {
  const last = new Map();
  for (const step of history.steps.values()) {
    if (step.by.turn === null) continue;
    const seen = last.get(step.by.turn);
    if (seen === undefined || idNumber(step.id) > idNumber(seen.id)) last.set(step.by.turn, step);
  }
  for (const turn of [...history.turns.values()]) {
    const step = last.get(turn.id);
    if (step === undefined && turn.outside.length === 0) {
      edit.turn(turn.id);
      history.turns.delete(turn.id);
    } else if (!history.branches.has(turn.branch)) {
      // What it did outside the state stays on record: on its last step's branch, else the one shown.
      edit.turn(turn.id);
      turn.branch = step?.branch ?? history.activeBranch;
    }
  }
}

// ---------------------------------------------------------------------------
// Taking steps out (delete a step, delete a branch, squash)

/**
 * Take `stepIds` out of the history (each re-hanging its children on its
 * parent), keeping every branch a line from its fork step to its tip:
 * a tip moves to its parent on the branch; a branch with no step left is
 * removed; a fork step moves to the parent. The head, when taken out, moves
 * to the nearest step left on its path, and the active branch to a branch
 * still holding it. Groups and turns left empty go. Every record changed is
 * told to `edit`. Returns the branches removed.
 *
 * @param {object} history
 * @param {object} edit
 * @param {string[]} stepIds - in any order; the root is never among them
 */
export function takeOut(history, edit, stepIds) {
  const gone = new Set(stepIds);
  // Bottom-up, so each step's parent is still there when it is taken out.
  const ordered = [...gone].sort((a, b) => idNumber(b) - idNumber(a));
  let head = history.headId;
  while (gone.has(head)) head = stepOf(history, head).parent;
  for (const id of ordered) {
    const step = stepOf(history, id);
    edit.step(id);
    edit.step(step.parent);
    for (const child of step.children) edit.step(child);
    for (const branch of history.branches.values()) {
      if (branch.tip === id || branch.base === id) edit.branch(branch.id);
    }
    for (const branch of history.branches.values()) if (branch.base === id) branch.base = step.parent;
    const own = history.branches.get(step.branch);
    if (own !== undefined && own.tip === id) {
      // The tip moves to the nearest step of its own left above it (or the branch empties).
      let parent = stepOf(history, step.parent);
      while (gone.has(parent.id) && parent.branch === own.id) parent = stepOf(history, parent.parent);
      own.tip = parent.branch === own.id ? parent.id : null;
    }
  }
  // The steps left below one taken out hang on the step left above it: where that joins two runs of
  // one turn on a branch, they are one run, in one group.
  const rehung = new Set();
  for (const id of ordered) for (const child of stepOf(history, id).children) if (!gone.has(child)) rehung.add(child);
  // Every step taken out at once: the depths below are computed again once.
  detachSteps(history, ordered);
  for (const id of rehung) groupTurnAcrossJoin(history, edit, stepOf(history, stepOf(history, id).parent));
  const removed = [];
  for (const branch of [...history.branches.values()]) {
    if (branch.tip !== null) continue;
    edit.branch(branch.id);
    history.branches.delete(branch.id);
    removed.push({ id: branch.id, name: branch.name });
  }
  // A branch whose fork step became one of its own steps' (its base re-hung onto its own line) cannot be: it
  // never happens, since a base moves to its parent, which is never on the branch it starts.
  if (head !== history.headId) {
    edit.field('headId');
    history.headId = head;
  }
  settleActiveBranch(history, edit);
  dropEmptyGroups(history, edit);
  settleTurns(history, edit);
  return removed;
}

/**
 * What deleting branch X would do, from the same rule the delete follows,
 * with nothing changed: the steps it removes, the branch that
 * keeps its shared steps, the branches deleted with it, and where the head
 * would be. Main and locked branches are refused.
 *
 * @param {object} history
 * @param {object} branch
 * @param {{withSubBranches?: boolean}} [options]
 */
export function planBranchDelete(history, branch, { withSubBranches = false } = {}) {
  if (branch.id === history.mainBranch) throw refuse(HISTORY_SENTENCES.mainBranch(), 'branch-main');
  const branches = [branch];
  if (withSubBranches) {
    // Every branch whose fork step is in the subtree of X's steps.
    for (let i = 0; i < branches.length; i++) {
      for (const step of branchSteps(history, branches[i].id)) {
        for (const child of branchesForkingAt(history, step.id)) if (!branches.includes(child)) branches.push(child);
      }
    }
  }
  for (const each of branches) {
    if (each.id === history.mainBranch) throw refuse(HISTORY_SENTENCES.mainBranch(), 'branch-main');
    if (each.locked) throw refuse(HISTORY_SENTENCES.locked({ name: each.name }), 'branch-locked');
  }
  const deleted = new Set(branches.map(each => each.id));
  const own = branchSteps(history, branch.id);
  let removed;
  let absorber = null;
  let kept = [];
  if (withSubBranches) {
    removed = branches.flatMap(each => branchSteps(history, each.id));
  } else {
    // The last of X's steps another branch forks from: it and those before stay, with that branch.
    let lastBase = -1;
    own.forEach((step, index) => {
      const forks = branchesForkingAt(history, step.id).filter(child => !deleted.has(child.id));
      if (forks.length > 0) lastBase = index;
    });
    if (lastBase >= 0) {
      kept = own.slice(0, lastBase + 1);
      absorber = branchesForkingAt(history, own[lastBase].id).sort((a, b) => idNumber(a.id) - idNumber(b.id))[0];
    }
    removed = own.slice(lastBase + 1);
  }
  if (branch.base === null && kept.length === 0) {
    // The branch holding the root keeps the root: it is never removed.
    throw refuse(HISTORY_SENTENCES.mainBranch(), 'branch-main');
  }
  const gone = new Set(removed.map(step => step.id));
  let head = history.headId;
  while (gone.has(head)) head = stepOf(history, head).parent;
  return { branches, removed, kept, absorber, head };
}

/**
 * Keep a turn's run in one group where two lines of steps were joined into
 * one branch at `last` (the last step of the upper line): a group holds
 * whole runs of a turn, and a turn that went on from `last` on the branch
 * that now holds it was, until the join, a run of its own. The steps of the
 * run below the join take the group of those above it, as a turn's later
 * steps join its group when they are recorded; when only those below have a
 * group, the ones above join that.
 */
function groupTurnAcrossJoin(history, edit, last) {
  const turn = last.by.turn;
  if (turn === null) return;
  const ofRun = step => step !== undefined && step.branch === last.branch && step.by.turn === turn;
  const below = step => step.children.map(id => stepOf(history, id)).find(ofRun);
  const first = below(last);
  if (first === undefined || first.group === last.group) return;
  const regroup = (step, group) => {
    edit.step(step.id);
    step.group = group;
  };
  if (last.group !== null) {
    for (let step = first; step !== undefined; step = below(step)) regroup(step, last.group);
  } else {
    for (let step = last; ofRun(step); step = step.parent === null ? undefined : stepOf(history, step.parent)) regroup(step, first.group);
  }
}

/** Delete a branch as planned (`planBranchDelete`): the kept steps join the absorbing branch, the rest go. */
export function applyBranchDelete(history, edit, plan) {
  const { branch } = { branch: plan.branches[0] };
  if (plan.absorber !== null) {
    edit.branch(plan.absorber.id);
    edit.branch(branch.id);
    for (const step of plan.kept) {
      edit.step(step.id);
      step.branch = plan.absorber.id;
    }
    plan.absorber.base = branch.base;
    // The branch's own steps now end where the absorber's begin; X keeps only the removed ones.
    branch.tip = plan.removed.length > 0 ? branch.tip : null;
    groupTurnAcrossJoin(history, edit, plan.kept.at(-1));
  }
  const removed = takeOut(history, edit, plan.removed.map(step => step.id));
  for (const each of plan.branches) {
    if (!history.branches.has(each.id)) continue;
    edit.branch(each.id);
    history.branches.delete(each.id);
    removed.push({ id: each.id, name: each.name });
  }
  settleActiveBranch(history, edit);
  settleTurns(history, edit);
  return removed;
}

/**
 * Check a run to squash: consecutive steps of one branch, with no
 * branch starting inside it but at its last step, inside one group or
 * covering whole groups; an agent squashes only its own turn's steps.
 * Returns the run.
 */
export function squashableRun(history, fromId, toId, by) {
  const run = runOf(history, fromId, toId);
  const forks = [];
  let upTo = null;
  for (const step of run.slice(0, -1)) {
    const starting = branchesForkingAt(history, step.id);
    if (starting.length > 0) {
      upTo ??= step.id;
      forks.push(...starting.map(branch => branch.name));
    }
  }
  if (forks.length > 0) throw refuse(HISTORY_SENTENCES.forksInside({ names: forks, upTo }), 'steps-fork-inside');
  const branch = branchOf(history, run[0].branch);
  if (branch.locked) throw refuse(HISTORY_SENTENCES.locked({ name: branch.name }), 'branch-locked');
  const groups = [...new Set(run.map(step => step.group))];
  const inOne = groups.length === 1 && groups[0] !== null;
  if (!inOne) {
    for (const group of groups) {
      if (group === null) continue;
      const members = groupSteps(history, group);
      if (!members.every(step => run.includes(step))) {
        throw refuse(HISTORY_SENTENCES.cutsGroup({ name: history.groups.get(group).name }), 'steps-cut-group');
      }
    }
  }
  if (by.origin === 'agent' && run.some(step => step.by.origin !== 'agent' || step.by.agent !== by.agent || step.by.turn === null)) {
    throw refuse(HISTORY_SENTENCES.notOwnSteps(), 'steps-not-own');
  }
  return run;
}

/** Each author once, in the order they first acted. */
export function authorsOf(steps) {
  const out = [];
  for (const step of steps) {
    const authors = step.kind === 'squashed' ? step.squashed.by : [step.by];
    for (const by of authors) if (!out.some(other => sameBy(other, by))) out.push({ ...by });
  }
  return out;
}

/** How many recorded steps a run stands for: a squashed step counts the steps it replaced. */
function countOf(run) {
  return run.reduce((sum, step) => sum + (step.kind === 'squashed' ? (step.squashed.count ?? 1) : 1), 0);
}

/**
 * Replace a run (`squashableRun`) with one squashed step that keeps the
 * run's LAST id (the one exception to "ids are never reused": the steps
 * after it and the branches that start at it keep their parent): from the
 * first one's state to the last one's, the notes of every step moved onto it
 * (each marked with its step), the last bookmark. The head inside the run
 * moves to it. A run inside one group stays in it; groups it covers whole
 * go. Returns `{step, groupsRemoved}`.
 *
 * @param {object} history
 * @param {object} edit
 * @param {object[]} run
 * @param {{cause?: string, by: object, domainName: (domain: string) => string}} options -
 *   `domainName`: the name a label uses ("Colors")
 */
export function squashRun(history, edit, run, { cause = 'steps', by, domainName }) {
  const first = run[0];
  const last = run[run.length - 1];
  const before = valuesAt(history, first.parent);
  const after = valuesAt(history, last.id);
  const touches = orderedDomains(Object.keys(after).filter(domain => after[domain] !== before[domain]));
  const authors = authorsOf(run);
  // A run of one turn's own steps stays that turn's. A step's turn is its own `by`, which the turn's
  // record follows (`settleTurns`); who made what a squashed step replaced (`squashed.by`) outlives it.
  const turn = first.by.turn;
  const oneTurn = turn !== null && run.every(step => step.by.turn === turn);
  const groups = [...new Set(run.map(step => step.group))];
  const keepGroup = groups.length === 1 && groups[0] !== null && !groupSteps(history, groups[0]).every(step => run.includes(step))
    ? groups[0] : null;
  const whole = groups.filter(group => group !== null && group !== keepGroup);
  for (const step of run) edit.step(step.id);
  edit.step(first.parent);
  // The replaced steps' notes become its own (they keep their ids) and their bookmarks are carried:
  // jumping to one shows it.
  const notes = run.flatMap(step => step.notes);
  const carried = cause === 'steps' ? {
    // A squashed step's carried notes are among its own notes already.
    notes: [...new Set(run.flatMap(step => step.notes.map(note => note.id)))],
    bookmarks: run.flatMap(step => [...(step.bookmark === null ? [] : [step.bookmark]), ...(step.kind === 'squashed' ? step.squashed.carried.bookmarks : [])]),
  } : { notes: [], bookmarks: [] };
  const merged = run.reduce((sum, step) => sum + step.merged, 0);
  const ms = run.every(step => step.ms === null) ? null : run.reduce((sum, step) => sum + (step.ms ?? 0), 0);
  const squashed = { cause, count: cause === 'paused' || cause === 'share' ? null : countOf(run), by: authors, carried };
  const parent = first.parent;
  // Take out every step of the run but the last, bottom-up; the last hangs on the run's parent then.
  detachSteps(history, run.slice(0, -1).map(step => step.id));
  Object.assign(last, {
    kind: 'squashed', type: null, params: null, v: null, code: null,
    label: squashedLabel({ cause, count: squashed.count, domains: touches.map(domainName) }),
    by: oneTurn ? { ...first.by } : { ...by }, at: first.at, until: last.until, merged, ms, touches,
    before: Object.fromEntries(touches.map(domain => [domain, before[domain]])),
    after: Object.fromEntries(touches.map(domain => [domain, after[domain]])),
    reads: {}, readAt: null, status: 'applied', reason: null, outcome: null, coalesceKey: null, replayOf: null, squashed,
    notes, bookmark: null, group: keepGroup,
  });
  // A squashed step records no action: no sentence, no views.
  delete last.sentence;
  delete last.views;
  if (last.parent !== parent) throw new Error('A squashed run must hang from its first step\'s parent');
  if (run.some(step => step.id === history.headId)) {
    edit.field('headId');
    history.headId = last.id;
  }
  const groupsRemoved = [];
  for (const group of whole) {
    edit.group(group);
    groupsRemoved.push({ id: group, name: history.groups.get(group).name });
    history.groups.delete(group);
  }
  dropEmptyGroups(history, edit);
  settleTurns(history, edit);
  return { step: last, groupsRemoved };
}
