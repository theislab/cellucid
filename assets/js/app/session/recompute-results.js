/**
 * @fileoverview The analysis results a shared session left out, computed
 * again once it is open (Save… › Results "compute again
 * on open").
 *
 * A share that leaves results out writes each as the record of a result
 * left out (`analysis/shared/analysis-result-session.js` `leftOutResultOf`:
 * its kind and what it was computed on, no payload), and an analysis
 * restored with one shows its settings and no result. Once a session file or
 * a saved state is shown, each analysis at the head whose result was left
 * out is run again through the catalog's `analysis.run`: an ordinary step
 * (by "Session"), so undo takes it back and the history says it. A jump
 * later never runs one again: only opening does. A run that is refused or
 * fails is said, and its record stays, so the next opening tries again.
 *
 * Compare results names the results it reads by the steps that made them.
 * Those steps hold no result in such a file, so its options are first set to
 * the steps that computed them again here. One it names that was no longer
 * shown is not computed again, and the refused run says so.
 *
 * What the result computed here was computed on, and by which code, is
 * compared with what the shared one was (`result-provenance.js`
 * `staleReasons` and `compute/other-version.js`, the rules a stale result is
 * told by), and the visible cells each is of: where they differ, the person
 * is told why.
 *
 * @module session/recompute-results
 */

import { isLeftOutResult } from '../analysis/shared/analysis-result-session.js';
import { analysisModeOfId } from '../analysis/options/analysis-modes.js';
import { requireProvenance, staleReasons } from '../analysis/shared/result-provenance.js';
import { resultsHeld } from '../state/domains/analysis.js';
import { otherVersionOf } from '../compute/other-version.js';
import { pathTo } from '../history/tree.js';
import { heldRecord } from '../state/domains/analysis.js';
import { sameValue } from '../state/domains/same-value.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { lowerFirst } from '../../utils/text-case.js';

/** The options of an analysis that name results by the steps that made them (`compare-options.js`): the results, and comparisons of them. */
const namingSteps = mode => (mode?.options?.entries ?? []).filter(({ kind }) => kind === 'held-results' || kind === 'held-comparison');

/**
 * Each result an `analysis` value holds as left out, with where it is
 * (`app/state/domains/analysis.js` `resultsHeld`).
 * One that reads another's result (`analysis-modes.js` `takes`) comes after
 * the others, and one that reads any result of the history after those, so
 * what it reads is computed once, before it.
 *
 * @param {{windows: object[], docked: {modes: Object<string, {result: unknown}>}|null}|null|undefined} value
 * @returns {Array<{modeId: string, analysis: string|null, title: string, in: number|'panel', provenance: object|null}>}
 */
export function leftOutResultsOf(value) {
  const [out, reading, comparing] = [[], [], []];
  for (const { modeId, in: where, result } of resultsHeld(value)) {
    if (!isLeftOutResult(result)) continue;
    const mode = analysisModeOfId(modeId);
    const entry = { modeId, analysis: mode?.name ?? null, title: mode?.title ?? modeId, in: where, provenance: result.provenance };
    (namingSteps(mode).length > 0 ? comparing : mode?.takes === undefined ? out : reading).push(entry);
  }
  return [...out, ...reading, ...comparing];
}

/** Why the result computed here may differ from the shared one, from their provenances; empty when it does not (or cannot be told). */
function differences(recorded, current) {
  try {
    requireProvenance(recorded);
    requireProvenance(current);
  } catch {
    return [];
  }
  const other = recorded.code === current.code ? null : otherVersionOf(recorded.code, []);
  const [was, is] = [recorded.visible, current.visible];
  const cells = was === null || is === null || (was.cells === is.cells && was.digest === is.digest) ? [] : [`The shared one is of ${formatCountOf(was.cells, 'visible cell')}, this one of ${formatCount(is.cells)}${was.cells === is.cells ? ', not the same ones' : ''}.`];
  return [...(other === null ? [] : [`The shared one was ${lowerFirst(other.words)}.`]), ...cells, ...staleReasons(recorded, current)];
}

/** Where an analysis is, as a sentence names it. */
function placeOf(entry) {
  return entry.in === 'panel' ? entry.title : `${entry.title} (window ${entry.in})`;
}

/** The run that made a result left out: the last one before the head whose record is this one. Null: no step of the path is it. */
function stepThatMade(history, { analysis, provenance }) {
  const made = pathTo(history.active, history.active.headId).reverse().find(step => step.type === 'analysis.run' && step.params.analysis === analysis
    && sameValue(heldRecord(history.shapeAt(step.id, 'analysis'), { analysis, in: step.params.in ?? 'panel' })?.result?.provenance, provenance));
  return made?.id ?? null;
}

/** The options of `entry` that name a step run again here, each naming the new step (`again`: step → the step that ran it again); null where none does. */
function optionsNamingAgain(history, entry, again) {
  const options = heldRecord(history.shapeAt(history.active.headId, 'analysis'), entry)?.settings?.options ?? {};
  const now = name => (again.has(name.step) ? { ...name, step: again.get(name.step) } : name);
  const changed = namingSteps(analysisModeOfId(entry.modeId)).flatMap(({ key }) => {
    const named = [options[key] ?? []].flat();
    return named.some(({ step }) => again.has(step)) ? [[key, Array.isArray(options[key]) ? named.map(now) : now(named[0])]] : [];
  });
  return changed.length === 0 ? null : Object.fromEntries(changed);
}

/**
 * Run again each analysis at the head of the history shown whose result a
 * shared session left out, as steps of `analysis.run` (origin `session`).
 * Resolves to what was run (`differs`: why its inputs or its code are not
 * the shared result's, one sentence each) and what was not (`reason`); never rejects
 * for a run, which the history shown already holds the file without.
 *
 * @param {{history: {active: {headId: string}|null, valueAt: (step: string, domain: string) => unknown, idle?: () => Promise<void>},
 *   dispatcher: {dispatch: (type: string, params: object, meta: object) => Promise<{step: object|null}>},
 *   signal?: AbortSignal|null}} options
 * @returns {Promise<{ran: Array<{what: string, differs: string[]}>, notRun: Array<{what: string, reason: string}>}>}
 */
export async function recomputeLeftOutResults({ history, dispatcher, signal = null }) {
  const ran = [];
  const notRun = [];
  if (history?.active == null) return { ran, notRun };
  const leftOut = leftOutResultsOf(history.shapeAt(history.active.headId, 'analysis')).map(entry => ({ ...entry, madeBy: stepThatMade(history, entry) }));
  const again = new Map();
  for (const entry of leftOut) {
    if (signal?.aborted) break;
    const what = placeOf(entry);
    if (entry.analysis === null) {
      notRun.push({ what, reason: 'This version of Cellucid has no such analysis.' });
      continue;
    }
    try {
      const options = optionsNamingAgain(history, entry, again);
      if (options !== null) await dispatcher.dispatch(`analysis.${entry.analysis}.set`, { in: entry.in, options }, { origin: 'session', signal });
      const { step } = await dispatcher.dispatch('analysis.run', { analysis: entry.analysis, in: entry.in }, { origin: 'session', signal });
      if (step !== null && entry.madeBy !== null) again.set(entry.madeBy, step.id);
      // The result computed here, as the history keeps it at its step.
      const value = step === null ? null : history.shapeAt(step.id, 'analysis');
      const now = entry.in === 'panel' ? value?.docked?.modes?.[entry.modeId]?.result : value?.windows?.[entry.in - 1]?.result;
      ran.push({ what, differs: now?.provenance === undefined ? [] : differences(entry.provenance, now.provenance) });
    } catch (error) {
      if (signal?.aborted) break;
      notRun.push({ what, reason: error?.message || String(error) });
    }
  }
  return { ran, notRun };
}

/**
 * The sentences that tell the person what `recomputeLeftOutResults` did:
 * `{tone, text}` each, none when nothing was left out.
 *
 * @param {{ran: Array<{what: string, differs: string[]}>, notRun: Array<{what: string, reason: string}>}} outcome
 * @returns {Array<{tone: 'info'|'warning', text: string}>}
 */
export function recomputeSentences({ ran, notRun }) {
  const out = [];
  const same = ran.filter(entry => entry.differs.length === 0).map(entry => entry.what);
  if (same.length > 0) out.push({ tone: 'info', text: `Computed again on open (left out of the file): ${same.join(', ')}.` });
  for (const entry of ran.filter(each => each.differs.length > 0)) {
    out.push({ tone: 'warning', text: `${entry.what} was computed again on open and may differ from the shared result. ${entry.differs.join(' ')}` });
  }
  for (const entry of notRun) {
    out.push({ tone: 'warning', text: `${entry.what} was left out of the file and not computed again: ${entry.reason} Run it to see its result.` });
  }
  return out;
}
