/**
 * @fileoverview Provenance and staleness for any step.
 *
 * An action declares the inputs its result is computed from (`reads`, the
 * catalog's result inputs): state domains, and `history` (another branch's
 * tip, which a kept view of a branch shows). A step records the value hash
 * of each as it was when it ran (`Step.reads`). A step R of any action is
 * **stale** at the head H when all three hold:
 * - what R made is still what H shows (a result replaced since is not stale,
 *   it is gone);
 * - an input it read differs now (or the branch it showed has moved on);
 * - each input that changed has its own **cause**: the step after R on the
 *   path since which the input is not what R read ("Filters changed at step
 *   23": the first change after the last value that still was), or none
 *   when the values differ with no step between (the cause was deleted);
 *   R's cause is the earliest of them (the step a timeline marks it stale from).
 *   Each reason names its own input's cause, never one cause for all.
 *
 * **Parts.** A domain's value often holds more than R is about: an entry
 * for each view, every result of a kind under its key. Its owner may say
 * which part R read and which part R made, and give that part of any value
 * (`parts.js`; the owner contract, `app/actions/domains.js`). Every
 * comparison here is then of that part:
 * - what R made is still shown while the part it made is the same in the
 *   head's value, whatever else was added to the domain since. The domains
 *   whose owner names a part R made decide alone: what R changed beside it
 *   (the view it was shown in, the coloring) follows a result, and changing
 *   it again leaves the result where it is. With no such part, every domain
 *   R changed must hold the value R left;
 * - an input differs when the part R read does: keeping another view or
 *   changing its filters, or one more result in a domain R read another
 *   result of, makes nothing stale;
 * - the cause is the step that changed that part, not the next step that
 *   changed the domain.
 * An owner that names no part is compared whole.
 *
 * A step of an action that prepares records its inputs as they were when it
 * was planned, and lands after its long work (`history.js`, the reading). An
 * input changed in between differed from what R read already when R landed,
 * so its cause is looked for **before** R first: the step that first moved
 * the input away from what R read ("Filters changed at step 23 while this
 * was computed"), or, when the path no longer shows the value R read (the
 * person moved to another branch meanwhile), the last step before R that
 * changed it. Any other action reads its inputs as it is recorded, so its
 * cause is only ever after it.
 *
 * An input R itself changed has two values of its own: the one R landed on
 * (its before-value) and the one R left (its after-value). It is a reason
 * when it changed between R's plan and its landing (what R read against what
 * it landed on), or since R (what R left against the head): compared whole,
 * the head shows R's own change and the second never holds; by part, R added
 * a result and the result it was computed from was replaced later.
 *
 * An input the action **captures** (`captures`: a keyframe holds the camera
 * it was saved at) is read, for replay, but its result never follows it: a
 * later change of it makes no step stale.
 *
 * Stale is derived and never stored. The state a parameter's name resolves
 * in (the field names, the view in focus) is the action's name context
 * (`context`), never recorded: a rename or a focus change makes no result
 * less current. Result inputs and name context together make deleting a step
 * re-apply only the steps that depend on it (`history.js`).
 *
 * @module app/history/provenance
 */

import { pathTo } from './tree.js';
import { domainName } from '../actions/domains.js';
import { idNumber } from './model.js';

/**
 * The inputs a step records (`Step.reads`): each declared domain's hash as
 * shown before the action ran, and for `history` the branch tip it shows.
 *
 * @param {readonly string[]|null} declared - the definition's `reads`
 * @param {Record<string, string>} shown - domain → hash before the action
 * @param {{tracker: string, branch: string, tip: string}|null} branchTip - for a `history` input
 */
export function readsOf(declared, shown, branchTip = null) {
  const out = {};
  for (const input of declared ?? []) {
    if (input === 'history') {
      if (branchTip !== null) out.history = { ...branchTip };
    } else if (shown[input] !== undefined) {
      out[input] = shown[input];
    }
  }
  return out;
}

/**
 * Every stale step on the path from the root to `headId`, each with its
 * cause and the inputs that changed. One walk of the path: each step's
 * inputs are compared with the values at the head, and the cause found by
 * the last change of each input before the head.
 *
 * @param {object} tracker - live
 * @param {string} headId
 * @param {{branchMoved?: (branchTip: {tracker: string, branch: string, tip: string}) => boolean,
 *   capturedOf?: (type: string) => readonly string[],
 *   prepares?: (type: string) => boolean,
 *   partOf?: (kind: 'read'|'made', domain: string, step: object, views: string|undefined) => (object|undefined),
 *   samePart?: (domain: string, a: string|undefined, b: string|undefined, of: object|undefined) => boolean}} [options] -
 *   `branchMoved`: whether a `history` input's branch has moved on (or gone); `capturedOf`: the
 *   inputs an action captures (its definition's `captures`); `prepares`: whether an action's result
 *   is prepared from inputs read before its step lands (its definition's `prepares`); `partOf`: which
 *   part of a domain's value a step read or made (`views`: the `views` hash when it ran), undefined for
 *   the whole value; `samePart`: whether that part is the same under two hashes (`parts.js`). By
 *   default every value is compared whole, by its hash
 * @returns {Array<{step: object, cause: object|null, inputs: string[], causes: Record<string, object|null>, during: string[]}>}
 *   `causes`: each changed input's own cause (null for `history` and for a cause deleted); `during`: the
 *   inputs whose cause comes before the step (changed while its result was prepared)
 */
export function staleOnPath(tracker, headId, { branchMoved = () => false, capturedOf = () => [], prepares = () => false, partOf = () => undefined, samePart = (domain, a, b) => a === b } = {}) {
  const path = pathTo(tracker, headId);
  const values = {};
  for (const step of path) Object.assign(values, step.after);
  // For each domain, the steps on the path that changed it, in order.
  const changes = new Map();
  path.forEach((step, index) => {
    for (const domain of step.touches) {
      let list = changes.get(domain);
      if (list === undefined) changes.set(domain, list = []);
      list.push(index);
    }
  });
  /** How many of a domain's changes come at or before `index` (`strict`: before it). */
  const changesUpTo = (list, index, strict) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (strict ? list[mid] < index : list[mid] <= index) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  /**
   * The step after `index` since which `input`'s part `of` is other than it
   * is under `kept`: the first change after the last value on the path that
   * still held it (a part that left and came back made nothing stale
   * meanwhile). Null when no step after `index` changed the domain.
   */
  const changeAfter = (input, index, kept, of) => {
    const list = changes.get(input);
    if (list === undefined) return null;
    const first = changesUpTo(list, index, false);
    for (let i = list.length - 1; i >= first; i--) {
      if (samePart(input, kept, path[list[i]].after[input], of)) return i === list.length - 1 ? null : list[i + 1];
    }
    return first < list.length ? list[first] : null;
  };
  /**
   * The step before `index` that made `input`'s part `of` differ from what
   * the step at `index` read: the first change after the last value on the
   * path that still held what it read; else (the path never shows it) the
   * last step before it that changed the part. Null when the part was what
   * it read as the step landed, or no step before it changed it.
   */
  const changeBefore = (input, index, recorded, of) => {
    const list = changes.get(input);
    if (list === undefined) return null;
    const count = changesUpTo(list, index, true);
    if (count === 0) return null;
    const left = i => (i < 0 ? path[0].after[input] : path[list[i]].after[input]);
    for (let i = count - 1; i >= -1; i--) {
      if (samePart(input, recorded, left(i), of)) return i === count - 1 ? null : list[i + 1];
    }
    for (let i = count - 1; i >= 0; i--) {
      if (!samePart(input, left(i - 1), left(i), of)) return list[i];
    }
    return null;
  };
  const out = [];
  // The `views` value each step ran with (before it): the view it acted in.
  let viewsBefore;
  path.forEach((step, index) => {
    const views = viewsBefore;
    if (Object.hasOwn(step.after, 'views')) viewsBefore = step.after.views;
    const captured = step.kind === 'action' ? capturedOf(step.type) : [];
    const prepared = step.kind === 'action' && prepares(step.type);
    const inputs = Object.keys(step.reads).filter(input => !captured.includes(input));
    if (inputs.length === 0 || step.status !== 'applied') return;
    // What it made is still shown: every domain it changed holds the value it left, or, where
    // owners name the part it made, those parts are the same at the head.
    if (step.touches.some(domain => values[domain] !== step.after[domain])) {
      let parts = null;
      for (const domain of step.touches) {
        const made = partOf('made', domain, step, views);
        if (made !== undefined) parts = (parts ?? true) && samePart(domain, step.after[domain], values[domain], made);
      }
      if (parts !== true) return;
    }
    const changed = [];
    const causes = {};
    const during = [];
    let cause = null;
    for (const input of inputs) {
      if (input === 'history') {
        if (!branchMoved(step.reads.history)) continue;
        changed.push(input);
        causes.history = null;
        continue;
      }
      const read = step.reads[input];
      // An input the step itself changed is compared with the value it landed on, then, from the
      // value it left, with the head; any other with the head.
      const own = step.touches.includes(input);
      const kept = own ? step.after[input] : read;
      // Which part it read is asked only once a hash differs.
      if (kept === values[input] && (!own || read === step.before[input])) continue;
      const of = partOf('read', input, step, views);
      const before = own && !samePart(input, read, step.before[input], of);
      const since = !samePart(input, kept, values[input], of);
      if (!before && !since) continue;
      changed.push(input);
      // Read at its plan, it may have differed already when the step landed (changed while its result was prepared).
      let at = prepared && (before || !own) ? changeBefore(input, index, read, of) : null;
      if (at !== null) during.push(input);
      else if (since) at = changeAfter(input, index, kept, of);
      causes[input] = at === null ? null : path[at];
      if (at !== null && (cause === null || at < cause)) cause = at;
    }
    if (changed.length > 0) out.push({ step, cause: cause === null ? null : path[cause], inputs: changed, causes, during });
  });
  return out;
}

/**
 * Why a stale step is stale, one sentence per input that changed, each with
 * its own cause: "Filters changed at step 23 ("Hid Alpha in View 2")."; for
 * a cause before the step itself, "… while this was computed."
 * The one wording `history.stale`, `history.step` and the State panel give.
 *
 * @param {{inputs: string[], causes?: Record<string, object|null>, during?: string[]}} entry - a `staleOnPath` entry
 * @param {{quote?: (text: string) => string}} [options] - how a step's label is quoted
 * @returns {string[]}
 */
export function staleReasons(entry, { quote = text => `"${text}"` } = {}) {
  return entry.inputs.map(input => {
    if (input === 'history') return 'The branch it shows has changed since.';
    const cause = entry.causes?.[input] ?? null;
    if (cause === null) return `${domainName(input)} changed since (the step that changed it is no longer in the history).`;
    const when = entry.during?.includes(input) ? ' while this was computed' : '';
    return `${domainName(input)} changed at step ${idNumber(cause.id)} (${quote(cause.label)})${when}.`;
  });
}
