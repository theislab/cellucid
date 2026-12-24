/**
 * @fileoverview The history's own catalog actions (`definitions/history.js`)
 * for `history.js`: each resolves its parameters (histories, branches, steps,
 * groups, notes by name or id), runs inside the history's exclusive
 * operation when it changes anything, and answers as its result schema says;
 * and the estimates of the long ones (a delete's re-apply, a replay).
 *
 * @module app/history/actions
 */

import { DOMAIN_IDS, domainName } from '../actions/domains.js';
import { formatCountOf } from '../../utils/format-units.js';
import { createBy, createNote, FRESH_START_BRANCH_NAME, HISTORY_SENTENCES, idNumber, idOf, nameKey, stepName, suffixedName } from './model.js';
import { branchOf, branchSteps, isOnPath, orderedDomains, pathBetween, pathTo, setStepNotes, stepOf, valuesAt } from './tree.js';
import { applyBranchDelete, archiveBranch, bookmarked, branchNamed, checkedName, createGroupOver, extendGroup, groupNamed, lockBranch, planBranchDelete, removeGroup, renameBranch, renameGroup, setBookmark, setMainBranch, squashableRun, squashRun, stepNamed, authorsOf } from './branches.js';
import { purgeEntries } from './journal.js';
import { staleOnPath, staleReasons, stalenessOptions } from './provenance.js';
import { describeStep, historyPage, historySummary, reportAsSent, stepOfReader, historyAsSent } from './describe.js';
import { readReplayPlan, replayPlanOf } from './replay.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { quoteName } from '../actions/targets/names.js';
import { joinFailure, sayFailure } from '../../utils/errors.js';
import { awaitWithSignal } from '../../utils/abort.js';

const refuse = (message, code, type = null) => new ActionRefused(message, { code, type });

/** Why a branch got no verdict: the first step that could not run (`replaySteps` `failures`, its label as its reader reads it), in one sentence. */
function unverifiedSentence(branch, { step, error }, label) {
  return `${joinFailure(`${quoteName(branch.name)} was not verified, because step ${idNumber(step.id)} (${quoteName(label)}) could not run`, sayFailure(error))}`;
}

/**
 * @param {object} h - the history's own context (`history.js`): its operations, and getters
 *   and setters of what it holds now (`active`, `coalesceStep`, `headValues`, `pending`, `restoringDepth`, `shown`, `usedOrder`)
 */
export function createHistoryActions(h) {
  const {
    appendRecord, beginHistory, byOf, canonicalValue, carryTurn, catalog, dataset, domains, exclusive, journaled, jumpNow, liveHistories, notify, now, off, openSaved, parts, pool, prune, putBack, replayAsBranch, replaySteps, requireStarted, restoreEntry, restoreTo, sameCanonical, settleBeforeMove, show, startHistory, historyNamed, historyOf, histories, settled, use, useHistoryNow, withoutOff,
  } = h;

  /**
   * What a history read is said from for its reader: `history` itself, or,
   * for an agent while the dataset is set to names and summaries only
   * (`meta.summariesOnly`), each step as the data guard lets it out
   * (`describe.js` `historyAsSent`).
   */
  const readerHistory = (history, meta) => (meta?.summariesOnly === true ? historyAsSent(history, catalog) : history);
  /** A step's label as `meta`'s reader reads it (`readerHistory`). */
  const readerLabel = (step, meta) => (meta?.summariesOnly === true ? stepOfReader(step, catalog).label : step.label);
  /** A replay's report as `meta`'s reader reads it: each entry's label that of the step it replayed in `source` (`readerHistory`). */
  const readerReport = (report, source, meta) => (meta?.summariesOnly === true ? reportAsSent(report, id => source(id) ?? null, catalog) : report);

  /** Whether a kept view's branch has moved on since it was kept (or is gone). */
  function branchMoved(read) {
    const history = histories.get(read.history);
    const branch = history?.branches.get(read.branch);
    return branch === undefined || branch.tip !== read.tip;
  }

  /** What staleness asks (`provenance.js` `stalenessOptions`), over the dataset's histories and parts. */
  const staleness = stalenessOptions({ catalog, parts, branchMoved, settled });

  /** The dry run of a branch delete in the result's words. */
  function describeBranchDelete(history, plan) {
    const removedIds = new Set(plan.removed.map(step => step.id));
    const deletedBranches = new Set(plan.branches.map(branch => branch.id));
    let keptViews = 0;
    for (const each of histories.values()) {
      for (const step of each.steps.values()) {
        const read = step.reads.history;
        if (read !== undefined && read.history === history.id && deletedBranches.has(read.branch) && !removedIds.has(step.id)) keptViews++;
      }
    }
    const replays = [...histories.values()].filter(each => each.start.kind === 'replay' && each.start.from?.history.id === history.id
      && each.start.from.branch !== null && deletedBranches.has(each.start.from.branch.id)).length;
    return {
      branches: plan.branches.map(branch => ({ id: branch.id, name: branch.name })),
      steps: plan.removed.length,
      first: plan.removed[0]?.id ?? null,
      last: plan.removed.at(-1)?.id ?? null,
      // A result: the part of a domain its owner says the step made (`parts.js`), an analysis run's among them.
      results: plan.removed.filter(step => step.kind === 'action'
        && step.touches.some(domain => parts.which('made', domain, step, undefined) !== undefined)).length,
      kept_views: keptViews,
      replays,
      absorbed_by: plan.absorber === null ? null : { id: plan.absorber.id, name: plan.absorber.name },
      head: plan.head,
    };
  }

  // -------------------------------------------------------------------------
  // The history's own actions

  function journalResult(entry) {
    return entry?.id ?? null;
  }

  const handlers = {
    'history.get': (params, { meta }) => {
      const history = historyOf(params, 'history.get');
      const branch = params.branch === undefined ? null : branchNamed(history, params.branch);
      return historyPage(readerHistory(history, meta), { ...params, branch }, { histories: liveHistories(), active: h.active, catalog, now: now() });
    },
    'history.summary': params => {
      const history = historyOf(params, 'history.summary');
      return historySummary(history, {
        histories: liveHistories(), active: h.active, pending: h.pending, stale: staleOnPath(history, history.headId, staleness).length,
        // As the page's own list: a removed history's removal is restored from there too.
        restorable: params.history === undefined ? [...histories.values()] : [history], deleted: params.deleted,
      });
    },
    'history.step': async (params, { meta }) => {
      const history = readerHistory(historyOf(params, 'history.step'), meta);
      const step = stepNamed(history, params.step);
      const stale = staleOnPath(history, history.headId, staleness).find(entry => entry.step.id === step.id) ?? null;
      return describeStep(history, step, { catalog, stale, onPath: isOnPath(history, step.id, history.headId) });
    },
    'history.diff': async (params, { meta }) => {
      requireStarted('history.diff');
      const ta = params.a.history === undefined ? h.active : historyNamed(params.a.history);
      const tb = params.b.history === undefined ? h.active : historyNamed(params.b.history);
      const result = await h.api.diff({ history: ta.id, step: params.a.step }, { history: tb.id, step: params.b.step }, { withheld: meta?.summariesOnly === true });
      return {
        a: { history: { id: ta.id, name: ta.name }, step: params.a.step },
        b: { history: { id: tb.id, name: tb.name }, step: params.b.step },
        common: result.common,
        domains: result.domains.map(entry => ({ domain: entry.domain, name: domainName(entry.domain), lines: entry.lines })),
      };
    },
    'history.stale': (params, { meta }) => {
      const history = readerHistory(historyOf(params, 'history.stale'), meta);
      return {
        history: { id: history.id, name: history.name },
        stale: staleOnPath(history, history.headId, staleness).map(entry => ({
          step: entry.step.id, label: entry.step.label,
          cause: entry.cause === null ? null : { step: entry.cause.id, label: entry.cause.label },
          reasons: staleReasons(entry),
        })),
      };
    },
    'history.search': (params, { meta }) => {
      const history = historyOf(params, 'history.search');
      const { history: _ref, ...criteria } = params;
      return {
        history: { id: history.id, name: history.name },
        steps: h.api.search(criteria, history.id, { withheld: meta?.summariesOnly === true }),
        total: history.steps.size,
      };
    },
    'history.undo': async (params, { meta, signal }) => {
      requireStarted('history.undo');
      const moved = await h.api.undo(meta, { signal });
      return { moved, head: h.active.headId };
    },
    'history.redo': async (params, { meta, signal }) => {
      requireStarted('history.redo');
      const moved = await h.api.redo(meta, { signal });
      return { moved, head: h.active.headId };
    },
    'history.jump': (params, { meta, signal }) => exclusive(async () => {
      const history = requireStarted('history.jump');
      const given = ['step', 'bookmark', 'at'].filter(key => params[key] !== undefined);
      if (given.length !== 1) throw refuse('Name one of step, bookmark or at.', 'jump-one-target', 'history.jump');
      let target;
      if (params.step !== undefined) target = stepNamed(history, params.step).id;
      else if (params.bookmark !== undefined) {
        const step = bookmarked(history, params.bookmark);
        if (step === null) {
          const names = [...history.steps.values()].filter(each => each.bookmark !== null).map(each => each.bookmark);
          throw refuse(`There is no bookmark ${quoteName(params.bookmark)}${names.length ? `; the bookmarks are ${names.map(name => `${quoteName(name)}`).join(', ')}` : '; the history has no bookmark'}.`, 'no-such-bookmark', 'history.jump');
        }
        target = step.id;
      } else {
        const tip = branchOf(history, history.activeBranch).tip;
        const path = pathTo(history, tip);
        let found = null;
        for (const step of path) if (step.at !== null && step.at <= params.at) found = step;
        target = (found ?? path[0]).id;
      }
      await jumpNow(target, meta, { signal });
      return { head: h.active.headId };
    }, { signal }),
    'history.branch.switch': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.branch.switch');
      const branch = branchNamed(history, params.branch);
      if (history !== h.active) await useHistoryNow(history.id, meta, { signal });
      settleBeforeMove(history, byOf(meta));
      await show(history, branch.tip, { signal });
      history.activeBranch = branch.id;
      // The agent's own switch carries its turn on with it.
      carryTurn(history, meta);
      return { branch: { id: branch.id, name: branch.name }, head: history.headId };
    }, { signal }),
    'history.branch.create': (params, { meta, signal }) => exclusive(async () => {
      const history = requireStarted('history.branch.create');
      stepNamed(history, params.step);
      const name = params.name === undefined ? null : checkedName('branch', params.name);
      if (name !== null) {
        const clash = [...history.branches.values()].find(branch => nameKey(branch.name) === nameKey(name));
        if (clash) throw refuse(HISTORY_SENTENCES.nameTaken({ kind: 'branch', name: clash.name, where: clash.base === null ? null : `from step ${idNumber(clash.base)}` }), 'branch-name-taken', 'history.branch.create');
      }
      await jumpNow(params.step, meta, { signal });
      // An agent's unnamed branch is named after it and its next change ("Claude: Colored by leiden"),
      // as any branch its change starts; the person's takes the next "Branch n".
      const agentNamed = name === null && meta.origin === 'agent';
      h.pending = agentNamed ? { name: null, from: params.step, agent: meta.agent } : { name: name ?? defaultBranchName(history), from: params.step };
      const shownName = h.pending.name ?? `${meta.agent}: …`;
      notify('pending', { history: history.id, pending: { ...h.pending }, sentence: HISTORY_SENTENCES.pending({ name: shownName, from: stepName(h.pending.from) }) });
      return { pending: shownName, from: params.step, head: history.headId };
    }, { signal }),
    'history.branch.cancel': () => {
      const history = requireStarted('history.branch.cancel');
      const forgotten = h.pending === null ? null : (h.pending.name ?? `${h.pending.agent}: …`);
      h.pending = null;
      if (forgotten !== null) notify('pending', { history: history.id, pending: null });
      return { cancelled: forgotten };
    },
    'history.branch.rename': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.branch.rename');
      const branch = branchNamed(history, params.branch);
      const was = branch.name;
      const { entry } = await journaled(history, { op: 'branch.rename', label: `Renamed branch "${was}" to "${params.name}"`, meta }, edit => renameBranch(history, edit, branch, params.name));
      return { branch: { id: branch.id, name: branch.name }, journal: journalResult(entry) };
    }, { signal }),
    'history.branch.archive': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.branch.archive');
      const branch = branchNamed(history, params.branch);
      const { entry } = await journaled(history, { op: 'branch.archive', label: `${params.archived ? 'Archived' : 'Unarchived'} branch "${branch.name}"`, meta }, edit => archiveBranch(history, edit, branch, params.archived));
      return { branch: { id: branch.id, name: branch.name }, archived: branch.archived, journal: journalResult(entry) };
    }, { signal }),
    'history.branch.set-main': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.branch.set-main');
      const branch = branchNamed(history, params.branch);
      const { entry } = await journaled(history, { op: 'branch.set-main', label: `Made branch "${branch.name}" main`, meta }, edit => setMainBranch(history, edit, branch));
      return { branch: { id: branch.id, name: branch.name }, journal: journalResult(entry) };
    }, { signal }),
    'history.branch.lock': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.branch.lock');
      const branch = branchNamed(history, params.branch);
      const { entry } = await journaled(history, { op: 'branch.lock', label: `${params.locked ? 'Locked' : 'Unlocked'} branch "${branch.name}"`, meta }, edit => lockBranch(history, edit, branch, params.locked));
      return { branch: { id: branch.id, name: branch.name }, locked: branch.locked, journal: journalResult(entry) };
    }, { signal }),
    'history.branch.delete': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.branch.delete');
      const branch = branchNamed(history, params.branch);
      // Refused before anything changes; paused changes kept as a step first are planned with.
      const withSubBranches = params.with_sub_branches === true;
      let plan = planBranchDelete(history, branch, { withSubBranches });
      if (history === h.active && settleBeforeMove(history, byOf(meta)) !== null) plan = planBranchDelete(history, branch, { withSubBranches });
      const facts = describeBranchDelete(history, plan);
      const names = plan.branches.length > 1 ? `"${branch.name}" and ${plan.branches.length - 1} branch${plan.branches.length === 2 ? '' : 'es'} from it` : `"${branch.name}"`;
      const { entry } = await journaled(history, {
        op: 'branch.delete', label: `Deleted branch ${names} (${formatCountOf(plan.removed.length, 'step')})`, meta,
      }, edit => applyBranchDelete(history, edit, plan));
      if (history === h.active) notify('moved', { history: history.id, head: history.headId, branch: history.activeBranch });
      const { first: _first, last: _last, ...result } = facts;
      return { ...result, head: history.headId, journal: journalResult(entry) };
    }, { signal }),
    'history.branch.without': (params, { meta, signal }) => exclusive(async () => {
      const history = requireStarted('history.branch.without');
      const step = stepNamed(history, params.step);
      if (step.parent === null) throw refuse('The first step of a history cannot be left out.', 'step-leave-out-first', 'history.branch.without');
      const end = isOnPath(history, step.id, history.headId) ? history.headId : branchOf(history, history.activeBranch).tip;
      if (!isOnPath(history, step.id, end)) throw refuse(`Step ${idNumber(step.id)} is not on the branch shown; show a step after it first.`, 'step-off-branch', 'history.branch.without');
      const later = pathBetween(history, step.id, end);
      const taken = [...history.branches.values()].map(branch => branch.name);
      // A name is said to every reader as it was made: from the label as the data guard lets it out.
      const name = params.name === undefined ? suffixedName(`Without "${stepOfReader(step, catalog).label}"`, 'more', taken) : checkedName('branch', params.name);
      const made = await replayAsBranch(history, step.parent, later, name, { signal, meta });
      return { ...made, report: readerReport(made.report, id => history.steps.get(id), meta) };
    }, { signal }),
    'history.branch.apply': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.branch.apply');
      if (history !== h.active) throw refuse('A branch is applied here from the history in use; use its history first.', 'branch-other-history', 'history.branch.apply');
      const branch = branchNamed(history, params.branch);
      const own = branchSteps(history, branch.id).filter(step => step.parent !== null);
      const taken = [...history.branches.values()].map(each => each.name);
      const name = params.name === undefined ? suffixedName(`${branch.name} applied`, 'more', taken) : checkedName('branch', params.name);
      const made = await replayAsBranch(history, history.headId, own, name, { signal, meta });
      return { ...made, report: readerReport(made.report, id => history.steps.get(id), meta) };
    }, { signal }),
    'history.verify': (params, { meta, signal }) => exclusive(async () => {
      const source = historyOf(params, 'history.verify');
      const branch = branchNamed(source, params.branch);
      const path = pathTo(source, branch.tip);
      const before = h.active;
      settleBeforeMove(h.active, byOf(meta));
      // A domain switched off is never moved by the history: what it shows now comes back at the end.
      const offShown = Object.fromEntries(off().filter(id => h.shown[id] !== undefined).map(id => [id, h.shown[id]]));
      const rootValues = { ...path[0].after };
      // Nothing has moved when this fails: what was shown is put back, on the same history. A state
      // that cannot be shown (a read failing) gives no verdict, said as a step that could not run is
      // (never the read's own error, with its address).
      try {
        await restoreTo(withoutOff(rootValues), { signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw Object.assign(
          refuse(`${joinFailure(`${quoteName(branch.name)} was not verified, because the state it starts from could not be shown`, sayFailure(error))}`, 'branch-verify-start-unreadable', 'history.verify'),
          { reason: error },
        );
      }
      const scratch = beginHistory({
        name: suffixedName(`Verify ${branch.name}`, 'more', liveHistories().map(each => each.name)),
        start: { kind: 'replay', from: { dataset: { id: dataset.id ?? null, name: dataset.name ?? null }, history: { id: source.id, name: source.name }, branch: { id: branch.id, name: branch.name }, step: branch.tip, file: null, saved: null }, report: [], mapping: null },
        rootValues, by: createBy({ origin: 'replay' }),
      });
      scratch.paused = null;
      const domainsDiffering = [];
      let failure = null;
      try {
        const failures = [];
        const report = await replaySteps(scratch, path.slice(1), { source: { history: source.id, dataset: { id: dataset.id ?? null, name: dataset.name ?? null }, own: true }, signal, failures });
        scratch.start.report = report;
        // A step that could not run (its field unreadable now) says nothing about the branch: no verdict is given.
        if (failures.length > 0) {
          // The step's own failure goes with it (`reason`, not `cause`: the sentence says it once): a
          // problem inside Cellucid keeps its words under Details.
          throw Object.assign(refuse(unverifiedSentence(branch, failures[0], readerLabel(failures[0].step, meta)), 'branch-not-verified', 'history.verify'), { reason: failures[0].error });
        }
        const expected = valuesAt(source, branch.tip);
        const got = valuesAt(scratch, scratch.headId);
        const offIds = new Set(Object.keys(offShown));
        for (const id of DOMAIN_IDS) {
          // A domain switched off is not replayed, so it is not compared; values are compared but for
          // generated ids and times (`canonicalOf`).
          if (offIds.has(id) || await sameCanonical(id, expected, got)) continue;
          let first = null;
          // A step that changed nothing here made none: what it left is what it found.
          let madeAt = rootValues;
          for (const entry of report) {
            // Steps are applied in the order they were computed, not the one they landed in: what neither of the two
            // changed here says nothing of where they part.
            const made = entry.step === null ? null : stepOf(scratch, entry.step);
            if (made !== null) madeAt = valuesAt(scratch, made.id);
            const src = stepOf(source, entry.source);
            if (!src.touches.includes(id) && made?.touches.includes(id) !== true) continue;
            if (!await sameCanonical(id, madeAt, valuesAt(source, src.id))) { first = entry.source; break; }
          }
          const owner = domains.owner(id);
          // What an owner has no words for differs all the same.
          let lines = ['differs'];
          if (typeof owner.describe === 'function') {
            // An owner describes values whole: both are in memory while it does.
            const loaded = await pool.load([expected[id], got[id]]);
            try {
              const said = await owner.describe(canonicalValue(id, expected, pool.get), canonicalValue(id, got, pool.get), { withheld: meta?.summariesOnly === true });
              if (said.length > 0) lines = said;
            } finally {
              loaded();
            }
          }
          domainsDiffering.push({ domain: id, first_step: first, lines });
        }
      } catch (error) {
        failure = error;
      }
      if (failure === null && params.keep === true) {
        await restoreTo(offShown);
        return { reproduced: domainsDiffering.length === 0, steps: path.length - 1, domains: domainsDiffering, scratch: { id: scratch.id, name: scratch.name } };
      }
      // Back to what the person was looking at, then the scratch history goes: on a failure to go
      // back, what is shown and the history in use still agree, and they are told.
      const head = valuesAt(before, before.headId);
      try {
        await restoreTo({ ...head, ...(before.paused?.draft ?? {}), ...offShown });
      } catch (error) {
        throw refuse(`${joinFailure(`What ${quoteName(before.name)} shows could not be put back, so ${quoteName(scratch.name)} stays in use until ${quoteName(before.name)} is used again`, sayFailure(error))}`, 'branch-not-put-back', 'history.verify');
      }
      histories.delete(scratch.id);
      h.usedOrder = h.usedOrder.filter(id => id !== scratch.id);
      use(before);
      h.headValues = head;
      prune();
      notify('history', { history: before.id });
      if (failure !== null) throw failure;
      return { reproduced: domainsDiffering.length === 0, steps: path.length - 1, domains: domainsDiffering, scratch: null };
    }, { signal }),
    'history.step.delete': async (params, { meta, signal }) => {
      requireStarted('history.step.delete');
      const result = await h.api.deleteStep(params.step, { signal, meta });
      return result;
    },
    'history.step.revert': async (params, { meta }) => {
      // A state action: the values put back are the reverted step's before-values, exactly.
      const history = requireStarted('history.step.revert');
      const step = stepNamed(history, params.step);
      if (step.parent === null) throw refuse('The first step of a history cannot be reverted.', 'step-revert-first', 'history.step.revert');
      if (!isOnPath(history, step.id, history.headId)) throw refuse(`Step ${idNumber(step.id)} is not on the path to the step shown; show a step after it first.`, 'step-revert-off-path', 'history.step.revert');
      const later = pathBetween(history, step.id, history.headId);
      const clash = orderedDomains(step.touches.filter(domain => later.some(each => each.touches.includes(domain))));
      if (clash.length > 0) throw refuse(HISTORY_SENTENCES.notRevertible({ domains: clash.map(domainName) }), 'step-not-revertible', 'history.step.revert');
      h.restoringDepth++;
      try {
        await putBack(step.before, null);
      } finally {
        h.restoringDepth--;
      }
      return { reverted: step.id };
    },
    'history.squash': (params, { meta, signal }) => exclusive(async () => {
      const history = requireStarted('history.squash');
      const by = byOf(meta);
      const run = squashableRun(history, params.from, params.to, by);
      if (run.length === 1 && run[0].kind === 'squashed' && run[0].squashed.cause === 'steps') {
        throw refuse(`Step ${idNumber(run[0].id)} is one squashed step already; squash it with the steps beside it.`, 'step-squashed-already', 'history.squash');
      }
      let made;
      const { entry } = await journaled(history, { op: 'squash', label: `Merged ${formatCountOf(run.length, 'step')} into one`, meta }, edit => {
        made = squashRun(history, edit, run, { cause: 'steps', by, domainName });
        edit.relabel(`${made.step.label}`);
      });
      if (history === h.active) h.headValues = valuesAt(history, history.headId);
      return { step: made.step.id, squashed: run.length, groups_removed: made.groupsRemoved, head: history.headId, journal: journalResult(entry) };
    }, { signal }),
    'history.clear': (params, { meta, signal }) => exclusive(async () => {
      const history = requireStarted('history.clear');
      const by = byOf(meta);
      settleBeforeMove(history, by);
      const taken = [...history.branches.values()].map(branch => branch.name);
      const name = suffixedName(FRESH_START_BRANCH_NAME, 'more', taken);
      if (!params.keep_state) {
        // Starting over: the opening is shown and "Fresh start" begins with the next change; every
        // branch stays, and the move is kept in Recently changed (undo shows where it was).
        const { entry } = await journaled(history, { op: 'clear', label: `Cleared the history, starting over ("${name}")`, meta }, edit => {
          edit.field('headId');
          edit.field('activeBranch');
          history.headId = history.rootId;
          history.activeBranch = stepOf(history, history.rootId).branch;
        });
        h.pending = { name, from: history.rootId };
        carryTurn(history, meta);
        notify('moved', { history: history.id, head: history.headId, branch: history.activeBranch });
        notify('pending', { history: history.id, pending: { ...h.pending } });
        return { branch: null, head: history.headId, journal: journalResult(entry) };
      }
      const rootValues = stepOf(history, history.rootId).after;
      const path = pathTo(history, history.headId).slice(1);
      let made = null;
      const { entry } = await journaled(history, { op: 'clear', label: `Cleared the history, keeping the state ("${name}")`, meta }, edit => {
        const id = idOf('step', history.nextStep);
        const branchId = idOf('branch', history.nextBranch);
        edit.step(id);
        edit.step(history.rootId);
        edit.branch(branchId);
        edit.field('headId');
        edit.field('activeBranch');
        const touches = orderedDomains(Object.keys(h.headValues).filter(domain => h.headValues[domain] !== rootValues[domain]));
        history.headId = history.rootId;
        h.pending = { name, from: history.rootId };
        made = appendRecord(history, {
          kind: 'squashed', by, at: now(), touches,
          before: Object.fromEntries(touches.map(domain => [domain, rootValues[domain]])),
          after: Object.fromEntries(touches.map(domain => [domain, h.headValues[domain]])),
          squashed: { cause: 'clear', count: Math.max(1, path.length), by: path.length ? authorsOf(path) : [by], carried: { notes: [], bookmarks: [] } },
        }, {});
      });
      return { branch: { id: made.branch, name: branchOf(history, made.branch).name }, head: history.headId, journal: journalResult(entry) };
    }, { signal }),
    'history.recording.pause': async (params, { meta }) => {
      requireStarted('history.recording.pause');
      const { since, head } = await h.api.setRecording(false, { history: params.history ?? null, meta });
      return { since, head };
    },
    'history.recording.resume': async (params, { meta }) => {
      requireStarted('history.recording.resume');
      const { squashed, head } = await h.api.setRecording(true, { history: params.history ?? null, meta });
      return { squashed, head };
    },
    'history.group.create': (params, { meta, signal }) => exclusive(async () => {
      const history = requireStarted('history.group.create');
      let made;
      const { entry } = await journaled(history, { op: 'group.create', label: `Grouped steps ${idNumber(params.from)} to ${idNumber(params.to)} as "${params.name}"`, meta }, edit => {
        made = createGroupOver(history, edit, { from: params.from, to: params.to, name: params.name, by: byOf(meta), at: now(), asOne: params.as_one === true });
      });
      return { group: { id: made.group.id, name: made.group.name }, steps: made.steps, journal: journalResult(entry) };
    }, { signal }),
    'history.group.rename': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.group.rename');
      const group = groupNamed(history, params.group);
      const was = group.name;
      const { entry } = await journaled(history, { op: 'group.rename', label: `Renamed the group "${was}" to "${params.name}"`, meta }, edit => renameGroup(history, edit, group, params.name));
      return { group: { id: group.id, name: group.name }, journal: journalResult(entry) };
    }, { signal }),
    'history.group.extend': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.group.extend');
      const group = groupNamed(history, params.group);
      let steps;
      const { entry } = await journaled(history, { op: 'group.extend', label: `Extended the group "${group.name}" to step ${idNumber(params.to)}`, meta }, edit => {
        steps = extendGroup(history, edit, group, params.to);
      });
      return { group: { id: group.id, name: group.name }, steps, journal: journalResult(entry) };
    }, { signal }),
    'history.group.remove': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.group.remove');
      const group = groupNamed(history, params.group);
      const { entry } = await journaled(history, { op: 'group.remove', label: `Ungrouped "${group.name}"`, meta }, edit => removeGroup(history, edit, group));
      return { group: { id: group.id, name: group.name }, journal: journalResult(entry) };
    }, { signal }),
    'history.note.add': (params, { meta, signal }) => exclusive(async () => {
      const target = params.target;
      const history = historyOf(target, 'history.note.add');
      const by = byOf(meta);
      if (params.from_reply && by.origin !== 'agent') throw refuse('Only a note written for an agent is taken from its reply.', 'note-not-for-agent', 'history.note.add');
      const id = idOf('note', history.nextNote);
      let where;
      const { entry } = await journaled(history, { op: 'note.add', label: 'Added a note', meta }, edit => {
        const note = createNote({ id, text: params.text, by, at: now(), fromReply: params.from_reply === true });
        edit.field('notes');
        if (target.step !== undefined) {
          const step = stepNamed(history, target.step);
          edit.step(step.id);
          step.notes.push(note);
          where = `step ${idNumber(step.id)}`;
        } else if (target.branch !== undefined) {
          const branch = branchNamed(history, target.branch);
          edit.branch(branch.id);
          branch.notes.push(note);
          where = `branch "${branch.name}"`;
        } else if (target.group !== undefined) {
          const group = groupNamed(history, target.group);
          edit.group(group.id);
          group.notes.push(note);
          where = `group "${group.name}"`;
        } else if (target.turn !== undefined) {
          const turn = history.turns.get(target.turn);
          if (turn === undefined) throw refuse(HISTORY_SENTENCES.noTurn({ turn: target.turn, history: history.name, then: 'no record to hold a note' }), 'no-such-turn', 'history.note.add');
          edit.turn(turn.id);
          turn.notes.push(note);
          where = `the turn "${turn.label}"`;
        } else {
          history.notes.push(note);
          where = `history "${history.name}"`;
        }
        history.nextNote++;
        edit.relabel(`Added a note on ${where}`);
      });
      return { note: id, journal: journalResult(entry) };
    }, { signal }),
    'history.note.edit': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.note.edit');
      const { note, holder } = noteOf(history, params.note);
      requireNoteAuthor(note, meta);
      const { entry } = await journaled(history, { op: 'note.edit', label: `Edited note ${params.note}`, meta }, edit => {
        holder.tell(edit);
        const held = holder.notes().find(each => each.id === params.note);
        held.text = params.text;
        held.editedAt = now();
      });
      return { note: params.note, journal: journalResult(entry) };
    }, { signal }),
    'history.note.remove': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.note.remove');
      const { note, holder } = noteOf(history, params.note);
      requireNoteAuthor(note, meta);
      const { entry } = await journaled(history, { op: 'note.remove', label: `Removed note ${params.note}`, meta }, edit => {
        holder.tell(edit);
        holder.set(holder.notes().filter(each => each.id !== params.note));
      });
      return { note: params.note, journal: journalResult(entry) };
    }, { signal }),
    'history.bookmark.set': (params, { meta, signal }) => exclusive(async () => {
      const history = requireStarted('history.bookmark.set');
      const step = stepNamed(history, params.step);
      let name;
      const label = params.name === null ? `Removed the bookmark of step ${idNumber(step.id)}` : `Bookmarked step ${idNumber(step.id)} "${params.name}"`;
      const { entry } = await journaled(history, { op: 'bookmark.set', label, meta }, edit => { name = setBookmark(history, edit, step, params.name); });
      if (step.id === history.headId) h.coalesceStep = null;
      return { step: step.id, bookmark: name, journal: journalResult(entry) };
    }, { signal }),
    'history.start': async (params, { meta, signal }) => {
      requireStarted('history.start');
      const history = await exclusive(() => startHistory({ start: params.start ?? 'opened', name: params.name ?? null, meta }), { signal });
      return { history: { id: history.id, name: history.name }, head: history.headId };
    },
    'history.use': async (params, { meta, signal }) => {
      requireStarted('history.use');
      await h.api.useHistory(params.history, meta, { signal });
      return { history: { id: h.active.id, name: h.active.name }, head: h.active.headId };
    },
    'history.rename': (params, { meta, signal }) => exclusive(async () => {
      requireStarted('history.rename');
      const history = historyNamed(params.history);
      const name = checkedName('history', params.name);
      const clash = liveHistories().find(other => other !== history && nameKey(other.name) === nameKey(name));
      if (clash) throw refuse(HISTORY_SENTENCES.nameTaken({ kind: 'history', name: clash.name }), 'history-name-taken', 'history.rename');
      const was = history.name;
      const { entry } = await journaled(history, { op: 'rename', label: `Renamed the history "${was}" to "${name}"`, meta }, edit => {
        edit.field('name');
        history.name = name;
      });
      notify('history', { history: history.id });
      return { history: { id: history.id, name: history.name }, journal: journalResult(entry) };
    }, { signal }),
    'history.remove': (params, { meta, signal }) => exclusive(async () => {
      requireStarted('history.remove');
      const history = historyNamed(params.history);
      const entry = await h.removeHistory(history, byOf(meta), 'history.remove');
      return { history: { id: history.id, name: history.name }, shown: { id: h.active.id, name: h.active.name }, journal: entry.id };
    }, { signal }),
    'history.turn.undo': async (params, { meta, signal }) => {
      requireStarted('history.turn.undo');
      const { head, removed, other_branches: otherBranches, journal } = await h.api.undoTurn(params.turn, { onlyOwn: params.only_own === true, meta, signal });
      return { head, removed, other_branches: otherBranches, journal };
    },
    'history.journal.undo': (params, { meta, signal }) => exclusive(async () => {
      const history = historyOf(params, 'history.journal.undo', { removed: true });
      const restored = await restoreEntry(history, params.entry, { meta, signal });
      // A restore as new replays the steps its entry removed.
      const removed = new Map((history.journal.find(entry => entry.id === restored.entry)?.before.steps ?? []).map(step => [step.id, step]));
      return { ...restored, report: readerReport(restored.report, id => removed.get(id), meta) };
    }, { signal }),
    'history.journal.empty': (params, { signal }) => exclusive(async () => {
      requireStarted('history.journal.empty');
      const bytesBefore = pool.byteLength();
      const scope = params.history !== undefined || params.entry !== undefined
        ? [historyOf(params, 'history.journal.empty', { removed: true })] : [...histories.values()];
      let purged = 0;
      for (const history of scope) {
        purged += purgeEntries(history, params.entry ?? null).length;
        // A history whose removal is emptied is gone for good.
        if (history.removed !== null && !history.journal.some(entry => entry.op === 'remove' && !entry.purged)) {
          histories.delete(history.id);
        }
        notify('edited', { history: history.id, op: 'journal.empty', journal: null, label: 'Emptied Recently deleted', steps: [], removed: [] });
      }
      // It ends a gesture, as every other edit does (`journaled`): a value the gesture's step found held
      // by Recently deleted may be its alone now, and the gesture's next change would replace it unseen.
      h.coalesceStep = null;
      prune();
      return { purged, bytes: Math.max(0, bytesBefore - pool.byteLength()) };
    }, { signal }),
    'history.replay': async (params, { meta, signal }) => {
      requireStarted('history.replay');
      if (openSaved === null) throw refuse('Saved states cannot be read on this page.', 'saved-states-not-kept', 'history.replay');
      // Read as Replay… reads it (every record checked); a Stop ends the read at once, wherever it is.
      const source = await awaitWithSignal(openSaved(params.saved), signal);
      const plan = await readReplayPlan(source, { signal, history: params.history ?? null, branch: params.branch ?? null, saved: params.saved });
      const mapping = params.mapping ?? null;
      const result = await h.api.replay({ ...plan, name: params.name ?? plan.name, mapping }, { signal, meta });
      const history = histories.get(result.history);
      const replayed = new Map(plan.steps.map(step => [step.id, step]));
      return { history: { id: history.id, name: history.name }, report: readerReport(result.report, id => replayed.get(id), meta) };
    },
  };

  /** The default name of the next new branch of `history`. */
  function defaultBranchName(history) {
    const taken = [...history.branches.values()].map(branch => branch.name);
    let n = history.nextBranch;
    while (taken.some(name => nameKey(name) === nameKey(`Branch ${n}`))) n++;
    return `Branch ${n}`;
  }

  /** A note by id and what holds it (a step, a branch, a group, a turn or the history). */
  function noteOf(history, noteId) {
    const holders = [
      { notes: () => history.notes, set: list => { history.notes = list; }, tell: edit => edit.field('notes') },
      ...[...history.branches.values()].map(branch => ({ notes: () => branch.notes, set: list => { branch.notes = list; }, tell: edit => edit.branch(branch.id) })),
      ...[...history.groups.values()].map(group => ({ notes: () => group.notes, set: list => { group.notes = list; }, tell: edit => edit.group(group.id) })),
      ...[...history.turns.values()].map(turn => ({ notes: () => turn.notes, set: list => { turn.notes = list; }, tell: edit => edit.turn(turn.id) })),
    ];
    for (const holder of holders) {
      const note = holder.notes().find(each => each.id === noteId);
      if (note) return { note, holder };
    }
    for (const step of history.steps.values()) {
      const note = step.notes.find(each => each.id === noteId);
      if (note) return { note, holder: { notes: () => step.notes, set: list => setStepNotes(step, list), tell: edit => edit.step(step.id) } };
    }
    throw refuse(`There is no note ${quoteName(noteId)} in the history ${quoteName(history.name)}.`, 'no-such-note');
  }

  /** An agent edits and removes only its own notes; the person (and their notebook) any. */
  function requireNoteAuthor(note, meta) {
    if ((meta?.origin ?? 'user') !== 'agent') return;
    if (note.by.origin !== 'agent' || note.by.agent !== meta.agent) throw refuse(HISTORY_SENTENCES.notAuthor(), 'note-not-own');
  }

  // What a delete or a squash would refuse is refused here, before the person is asked about it
  // (`provideEstimate`): an agent never gets a card approved for a change that is then refused.
  const estimators = [
    ['history.squash', (params, { meta }) => {
      if (h.active === null) return null;
      const run = squashableRun(h.active, params.from, params.to, byOf(meta));
      return { ms: null, bytes: null, what: `merges ${formatCountOf(run.length, 'step')} into one` };
    }],
    ['history.branch.delete', params => {
      if (h.active === null) return null;
      const history = params.history === undefined ? h.active : historyOf(params, 'history.branch.delete');
      const plan = planBranchDelete(history, branchNamed(history, params.branch), { withSubBranches: params.with_sub_branches === true });
      return { ms: null, bytes: null, what: `removes ${formatCountOf(plan.removed.length, 'step')}` };
    }],
    ['history.step.delete', params => {
      if (h.active === null || !h.active.steps.has(params.step)) return null;
      const plan = h.api.deletePlan(params.step);
      return { ms: plan.ms, bytes: null, what: `applies ${formatCountOf(plan.reapply.length, 'later step')} again` };
    }],
    ['history.branch.without', params => {
      if (h.active === null || !h.active.steps.has(params.step)) return null;
      const later = isOnPath(h.active, params.step, h.active.headId) ? pathBetween(h.active, params.step, h.active.headId) : [];
      return { ms: later.reduce((sum, step) => sum + (step.ms ?? 0), 0), bytes: null, what: `applies ${formatCountOf(later.length, 'step')} again` };
    }],
    ['history.branch.apply', params => {
      if (h.active === null) return null;
      try {
        const own = branchSteps(h.active, branchNamed(h.active, params.branch).id);
        return { ms: own.reduce((sum, step) => sum + (step.ms ?? 0), 0), bytes: null, what: `applies ${formatCountOf(own.length, 'step')} again` };
      } catch { return null; }
    }],
    ['history.verify', params => {
      if (h.active === null) return null;
      try {
        const path = pathTo(h.active, branchNamed(h.active, params.branch).tip);
        return { ms: path.reduce((sum, step) => sum + (step.ms ?? 0), 0), bytes: null, what: `replays ${formatCountOf(path.length - 1, 'step')}` };
      } catch { return null; }
    }],
    // Priced by the time its steps took when recorded, as an apply and a verify are: a replay
    // of a step that summed the cells' totals is heavy before it starts. Only the saved state's steps
    // are read (its first chunks); a saved state or branch the replay would refuse is its to say.
    ['history.replay', async (params, { signal }) => {
      if (h.active === null || openSaved === null) return null;
      let source = null;
      try {
        source = await awaitWithSignal(openSaved(params.saved), signal);
        const eager = await awaitWithSignal(source.readEager(), signal);
        const { steps } = replayPlanOf(eager.history, { history: params.history ?? null, branch: params.branch ?? null, saved: params.saved });
        return { ms: steps.reduce((sum, step) => sum + (step.ms ?? 0), 0), bytes: null, what: `replays ${formatCountOf(steps.length, 'step')}` };
      } catch (error) {
        if (signal?.aborted) throw error;
        return null;
      } finally {
        await Promise.resolve(source?.cancel?.('Only the steps were needed for the estimate.')).catch(() => {});
      }
    }],
  ];

  return { handlers, estimators, staleness, describeBranchDelete };
}
