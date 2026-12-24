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
 * it was saved at, a computation the cells the view showed as it ran) is
 * read, for replay, but its result never follows it: a later change of it
 * makes no step stale. That a result is of other cells than are shown now is
 * said beside its state, never as staleness (`app/compute/results.js`,
 * `app/analysis/shared/cells-taken.js`).
 *
 * Stale is derived: the history never keeps it beside its steps. A session
 * file carries the reading the history made when it wrote the file
 * (`staleSteps`, the model's `StaleStep`), for a reader that cannot compare
 * values by part (Python and R take it as it is); this app derives it again
 * from the steps it loads. The state a parameter's name resolves
 * in (the field names, the view in focus) is the action's name context
 * (`context`), never recorded: a rename or a focus change makes no result
 * less current. Result inputs and name context together make deleting a step
 * re-apply only the steps that depend on it (`history.js`).
 *
 * @module app/history/provenance
 */

import { pathTo, stepOf, valuesAt } from './tree.js';
import { domainName } from '../actions/domains.js';
import { ACTION_READ_INPUTS } from '../actions/catalog.js';
import { idNumber, stepSentence } from './model.js';
import { createParts } from './parts.js';
import { shapeOf } from './value-pool.js';

/** The domain whose value names the fields and categories every other value names by label. */
const NAMES = 'field-overlays';

/**
 * The inputs a step records (`Step.reads`): each declared domain's hash as
 * shown before the action ran, and for `history` the branch tip it shows.
 *
 * @param {readonly string[]|null} declared - the definition's `reads`
 * @param {Record<string, string>} shown - domain → hash before the action
 * @param {{history: string, branch: string, tip: string}|null} branchTip - for a `history` input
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
 * @param {object} history - live
 * @param {string} headId
 * @param {{branchMoved?: (branchTip: {history: string, branch: string, tip: string}) => boolean,
 *   capturedOf?: (type: string) => readonly string[],
 *   prepares?: (type: string) => boolean,
 *   partOf?: (kind: 'read'|'made'|'taken', domain: string, step: object, views: string|undefined) => (object|undefined),
 *   samePart?: (domain: string, a: string|undefined, b: string|undefined, of: object|undefined, names: [string|undefined, string|undefined]) => boolean,
 *   settled?: (hash: string|undefined) => string|undefined,
 *   named?: (domain: string) => boolean}} [options] -
 *   `branchMoved`: whether a `history` input's branch has moved on (or gone); `capturedOf`: the
 *   inputs an action captures (its definition's `captures`); `prepares`: whether an action's result
 *   is prepared from inputs read before its step lands (its definition's `prepares`); `partOf`: which
 *   part of a domain's value a step read or made (`views`: the `views` hash when it ran), undefined for
 *   the whole value; `samePart`: whether that part is the same under two hashes (`parts.js`), each
 *   value with the `field-overlays` hash of the state it is in (`names`); `named`: whether a domain's
 *   part is told in those names (`parts.js` `named`), so a change of the names alone can change it;
 *   `settled`: what the page made of a value at the head by itself (`history.js` `settledAs`: more cells of
 *   a gene read since), which what a step read is compared with. By
 *   default every value is compared whole, by its hash
 * @returns {Array<{step: object, cause: object|null, inputs: string[], causes: Record<string, object|null>, during: string[], followed: string[]}>}
 *   `causes`: each changed input's own cause (null for `history` and for a cause deleted); `during`: the
 *   inputs whose cause comes before the step (changed while its result was prepared); `followed`: those no
 *   step changed, a gene read for more cells since
 */
export function staleOnPath(history, headId, {
  branchMoved = () => false, capturedOf = () => [], prepares = () => false, partOf = () => undefined,
  samePart = (domain, a, b) => a === b, named = () => false, settled = hash => hash,
} = {}) {
  const path = pathTo(history, headId);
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
  /** A domain's hash after the step at `index` of the path: as the last step up to it that changed it left it, else as the root holds it. */
  const valueAt = (domain, index) => {
    const list = changes.get(domain);
    const count = list === undefined ? 0 : changesUpTo(list, index, false);
    return (count === 0 ? path[0] : path[list[count - 1]]).after[domain];
  };
  /** The names (`field-overlays`) of the state after the step at `index`. */
  const namesAt = index => valueAt(NAMES, index);
  /**
   * The steps that can change the part of `input` a step read: those that
   * changed the domain, and for a part told in the names of its state, those
   * that changed the names too (a category renamed in the filters' field).
   */
  const changing = new Map();
  const changesOf = input => {
    let list = changing.get(input);
    if (list === undefined) {
      const own = changes.get(input) ?? [];
      list = named(input) && input !== NAMES ? [...new Set([...own, ...(changes.get(NAMES) ?? [])])].sort((a, b) => a - b) : own;
      changing.set(input, list);
    }
    return list;
  };
  /**
   * The step after `index` since which `input`'s part `of` is other than it
   * is under `kept` (in the names `keptNames`): the first change after the
   * last value on the path that still held it (a part that left and came
   * back made nothing stale meanwhile). Null when no step after `index`
   * changed it.
   */
  const changeAfter = (input, index, kept, keptNames, of) => {
    const list = changesOf(input);
    const first = changesUpTo(list, index, false);
    for (let i = list.length - 1; i >= first; i--) {
      if (samePart(input, kept, valueAt(input, list[i]), of, [keptNames, namesAt(list[i])])) return i === list.length - 1 ? null : list[i + 1];
    }
    return first < list.length ? list[first] : null;
  };
  /**
   * The step before `index` that made `input`'s part `of` differ from what
   * the step at `index` read (in the names `recordedNames`): the first
   * change after the last value on the path that still held what it read;
   * else (the path never shows it) the last step before it that changed the
   * part. Null when the part was what it read as the step landed, or no
   * step before it changed it.
   */
  const changeBefore = (input, index, recorded, recordedNames, of) => {
    const list = changesOf(input);
    const count = changesUpTo(list, index, true);
    if (count === 0) return null;
    const at = i => (i < 0 ? 0 : list[i]);
    const same = (a, b) => samePart(input, valueAt(input, at(a)), valueAt(input, at(b)), of, [namesAt(at(a)), namesAt(at(b))]);
    for (let i = count - 1; i >= -1; i--) {
      if (samePart(input, recorded, valueAt(input, at(i)), of, [recordedNames, namesAt(at(i))])) return i === count - 1 ? null : list[i + 1];
    }
    for (let i = count - 1; i >= 0; i--) {
      if (!same(i - 1, i)) return list[i];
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
        if (made !== undefined) parts = (parts ?? true) && samePart(domain, step.after[domain], values[domain], made, [namesAt(index), values[NAMES]]);
      }
      if (parts !== true) return;
    }
    const changed = [];
    const causes = {};
    const during = [];
    const followed = [];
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
      // value it left, with the head; any other with the head. Each value is in the names of its
      // own state: what the step read in those it read, or found as it ran.
      const own = step.touches.includes(input);
      const readNames = typeof step.reads[NAMES] === 'string' ? step.reads[NAMES] : namesAt(index - 1);
      const landedNames = namesAt(index - 1);
      const kept = own ? step.after[input] : read;
      const now = own ? values[input] : settled(values[input]);
      const keptNames = own ? namesAt(index) : readNames;
      const inNames = named(input);
      // Which part it read is asked only once a hash differs (or, for a part told in names, the names).
      if (kept === now && (!own || read === step.before[input])
        && (!inNames || (keptNames === values[NAMES] && (!own || readNames === landedNames)))) continue;
      const of = partOf('read', input, step, views);
      // What it took of a domain it changes itself: an analysis's settings as its run began, too. As they are again now, nothing is other.
      const taken = own && prepared ? partOf('taken', input, step, views) : of;
      const before = own && !samePart(input, read, step.before[input], taken, [readNames, landedNames]) && !samePart(input, read, values[input], taken, [readNames, values[NAMES]]);
      const since = !samePart(input, kept, now, of, [keptNames, values[NAMES]]);
      if (!before && !since) continue;
      changed.push(input);
      // Read at its plan, it may have differed already when the step landed (changed while its result was prepared).
      let at = prepared && (before || !own) ? changeBefore(input, index, read, readNames, taken) : null;
      if (at !== null) during.push(input);
      else if (since) at = changeAfter(input, index, kept, keptNames, of);
      if (at === null && now !== values[input]) followed.push(input);
      causes[input] = at === null ? null : path[at];
      if (at !== null && (cause === null || at < cause)) cause = at;
    }
    if (changed.length > 0) out.push({ step, cause: cause === null ? null : path[cause], inputs: changed, causes, during, followed });
  });
  return out;
}

/**
 * The step at which `step` read its inputs (`Step.readAt`), for one whose
 * result was prepared before it lands: the last step from its parent back to
 * the root whose state held everything it read, what it captured too (a
 * computation does it again on the cells it took), each input by the part
 * its owner names. Null when the state of no step did (it was prepared on
 * another branch, or two inputs changed at two steps and none held both),
 * and when a step since wrote what this one wrote over (`partOver`): done
 * again before that one, its result would be replaced.
 *
 * @param {object} history - live
 * @param {{parent: string, type: string, params: object, outcome: object|null, reads: object, touches: string[], before: object, after: object}} step
 * @param {ReturnType<typeof createParts>} parts
 * @returns {string|null}
 */
export function stepRead(history, step, parts) {
  const values = valuesAt(history, step.parent);
  const { views } = values;
  const names = step.reads[NAMES] ?? values[NAMES];
  const inputs = Object.keys(step.reads).filter(input => input !== 'history')
    .map(input => ({ input, of: parts.which(step.touches.includes(input) ? 'taken' : 'read', input, step, views) }));
  const held = ({ input, of }) => parts.same(input, step.reads[input], values[input], of, [names, values[NAMES]]);
  const wrote = step.touches.map(domain => ({ domain, of: parts.which('over', domain, step, views) }));
  const places = wrote.some(each => each.of !== undefined) ? wrote.filter(each => each.of !== undefined) : wrote;
  const differing = new Set(inputs.filter(each => !held(each)));
  for (let at = stepOf(history, step.parent); differing.size > 0; at = stepOf(history, at.parent)) {
    if (at.parent === null) return null;
    if (places.some(({ domain, of }) => at.touches.includes(domain) && !parts.same(domain, at.before[domain], at.after[domain], of))) return null;
    Object.assign(values, at.before);
    for (const each of inputs) {
      if (!at.touches.includes(each.input) && !(at.touches.includes(NAMES) && parts.named(each.input))) continue;
      if (held(each)) differing.delete(each); else differing.add(each);
    }
    if (differing.size === 0) return at.parent;
  }
  return step.parent;
}

/**
 * Why a stale step is stale, one sentence per input that changed, each with
 * its own cause: "Filters changed at step 23 ("Hid Alpha in View 2")."; for
 * a cause before the step itself, "… while this was computed."; for none but
 * a gene read for more cells, that.
 * The one wording `history.stale`, `history.step` and the State panel give.
 *
 * @param {{inputs: string[], causes?: Record<string, object|null>, during?: string[], followed?: string[]}} entry - a `staleOnPath` entry
 * @param {{quote?: (text: string) => string}} [options] - how a step's label (with the views it changed) is quoted
 * @returns {string[]}
 */
export function staleReasons(entry, { quote = text => `"${text}"` } = {}) {
  return entry.inputs.map(input => {
    if (input === 'history') return 'The branch it shows has changed since.';
    if (entry.followed?.includes(input)) return `${domainName(input)} hold more cells since: a gene was read for more.`;
    const cause = entry.causes?.[input] ?? null;
    if (cause === null) return `${domainName(input)} changed since (the step that changed it is no longer in the history).`;
    const when = entry.during?.includes(input) ? ' while this was computed' : '';
    // The step by its label and the views it changed (a per-view input changes in one view).
    return `${domainName(input)} changed at step ${idNumber(cause.id)} (${quote(stepSentence(cause.label, cause.views ?? [], null))})${when}.`;
  });
}

/**
 * What `staleOnPath` asks, from the history's catalog and parts: the inputs
 * an action captures, whether it prepares, the part of a value a step made or
 * read and whether that part is told in the names of its state
 * (`parts.js`), and whether a kept view's branch has moved on. The one set of
 * options every reading of staleness takes (the history's own actions, and a
 * session file's `stale`).
 *
 * @param {{
 *   catalog: {has: (type: string) => boolean, get: (type: string) => {captures: readonly string[], prepares: boolean}},
 *   parts: ReturnType<typeof createParts>,
 *   branchMoved: (branchTip: {history: string, branch: string, tip: string}) => boolean,
 *   settled?: (hash: string|undefined) => string|undefined,
 * }} options
 */
export function stalenessOptions({ catalog, parts, branchMoved, settled = hash => hash }) {
  return {
    settled,
    branchMoved,
    capturedOf: type => (catalog.has(type) ? catalog.get(type).captures : []),
    prepares: type => catalog.has(type) && catalog.get(type).prepares,
    partOf: parts.which,
    samePart: parts.same,
    named: parts.named,
  };
}

/**
 * Every step of `history` stale at `headId`, as a session file records them
 * (the model's `StaleStep`): its cause, and each input that changed with its
 * own cause, whether it changed while the step was computed, and the
 * sentence `staleReasons` says, in the order of `ACTION_READ_INPUTS`.
 *
 * @param {{id: string, rootId: string, steps: Map<string, object>}} history
 * @param {string} headId - the step the file shows of it
 * @param {ReturnType<typeof stalenessOptions>} options
 * @returns {Array<{history: string, step: string, cause: string|null,
 *   inputs: Array<{input: string, cause: string|null, during: boolean, reason: string}>}>}
 */
function staleSteps(history, headId, options) {
  return staleOnPath(history, headId, options).map(entry => {
    const said = staleReasons(entry);
    const reasons = new Map(entry.inputs.map((input, index) => [input, said[index]]));
    const inputs = ACTION_READ_INPUTS.filter(input => reasons.has(input)).map(input => ({
      input, cause: entry.causes[input]?.id ?? null, during: entry.during.includes(input), reason: reasons.get(input),
    }));
    return { history: history.id, step: entry.step.id, cause: entry.cause?.id ?? null, inputs };
  });
}

/**
 * The stale steps of histories as their records hold them (a snapshot's, a
 * manifest's), by the history's own rule: a kept view's branch is as these
 * records hold it, whatever the history they were taken of does since.
 *
 * @param {{
 *   histories: object[],
 *   parts: ReturnType<typeof createParts>,
 *   catalog: Parameters<typeof stalenessOptions>[0]['catalog'],
 * }} options - the model's `History` records; `parts`: of a pool that holds their values
 * @returns {(historyId: string, headId: string) => ReturnType<typeof staleSteps>}
 */
export function staleAmong({ histories, parts, catalog }) {
  // Only what the walk reads: a history's steps and branches, by id.
  const byId = list => new Map(list.map(item => [item.id, item]));
  const held = new Map(histories.map(({ id, rootId, steps, branches }) => [id, { id, rootId, steps: byId(steps), branches: byId(branches) }]));
  const branchMoved = read => {
    const branch = held.get(read.history)?.branches.get(read.branch);
    return branch === undefined || branch.tip !== read.tip;
  };
  const options = stalenessOptions({ catalog, parts, branchMoved });
  return (historyId, headId) => {
    const history = held.get(historyId);
    if (history === undefined) throw Object.assign(new RangeError(`There is no history "${historyId}"`), { code: 'history-unknown' });
    return staleSteps(history, headId, options);
  };
}

/**
 * `staleAmong` of histories held as records with their values (what a
 * writer has where no history holds them: a saved state of this browser
 * written as a file, a fixture): their steps' parts as `domains`' owners
 * name them, over `valueOf`'s values (each read as its shape,
 * `value-pool.js` `shapeOf`).
 *
 * @param {{
 *   histories: object[],
 *   valueOf: (hash: string) => unknown,
 *   domains: ReturnType<typeof import('../actions/domains.js').createDomainRegistry>,
 *   catalog: Parameters<typeof stalenessOptions>[0]['catalog'] & Parameters<typeof createParts>[0]['catalog'],
 * }} options - the model's `History` records (a manifest's, a snapshot's)
 * @returns {(historyId: string, headId: string) => ReturnType<typeof staleSteps>}
 */
export function staleOfRecords({ histories, valueOf, domains, catalog }) {
  const shapes = new Map();
  const pool = {
    has: hash => valueOf(hash) !== undefined,
    shape: hash => {
      if (!shapes.has(hash)) shapes.set(hash, shapeOf(valueOf(hash)));
      return shapes.get(hash);
    },
  };
  return staleAmong({ histories, parts: createParts({ domains, pool, catalog }), catalog });
}
