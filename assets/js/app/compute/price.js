/**
 * @fileoverview What a run costs before it starts: one price, read by the
 * form's status line, `compute.price`, the estimate an agent's heavy-work
 * card is judged by, the queue's progress and the job's plan line.
 *
 * A price is made of the run's own plan (`resolve.js` `runPlans`: the
 * method with what it needs first, each resolved against the state shown):
 * the engine prices the chain of their programs (`worker-pool/kernel-run.js`
 * `priceChain`: time from what each phase costs on this machine, the bytes
 * held at the peak, the workers and the transport), and what a method's
 * reads and storing take is added from what its earlier runs on this page
 * took a cell. A
 * method whose result is here already costs nothing.
 *
 * **Never a refusal.** A run that may not finish here (its memory is more
 * than the page may use) is priced all the same, with why (`limit`) and
 * the number of cells it would fit at (`smaller`); Run stays the person's.
 * A price is refused only for what Run itself would refuse (an array that
 * is not there, a name the file stores).
 *
 * **A share never costs more than a larger share:** every part of a price
 * is a count of the cells (or of the graph's entries) times a rate, with
 * the engine's own rule holding where the search changes kind.
 *
 * @module app/compute/price
 */

import { chainTransport, priceChain } from '../worker-pool/kernel-run.js';
import { formatBytes, formatCountOf, formatDuration } from '../../utils/format-units.js';
import { upperFirst } from '../../utils/text-case.js';
import { runChain } from './chain.js';
import { METHODS } from './methods/index.js';

/** The share of what the page may still use from which a price says its memory. */
const MEMORY_SAID_FROM = 0.1;

/**
 * What a method's run took here beside its programs (its arrays handed over by the reader, its result stored), in
 * nanoseconds a cell, by method; none before a run of it.
 * @type {Map<string, number>}
 */
const besideNs = new Map();
/** What landing a result took here, in milliseconds; null before one landed. */
let landedMs = null;

const blend = (before, now) => (before === null || before === undefined ? now : (before + now) / 2);

/**
 * A run of `method` on `cells` took `ms` beside its programs: each earlier
 * measurement counts half as much as the one after it.
 */
export function noteBeside(method, cells, ms) {
  if (cells > 0 && ms >= 0) besideNs.set(method, blend(besideNs.get(method), (ms * 1e6) / cells));
}

/** A result landed in `ms` (its mount and what the page did with it). */
export function noteLanded(ms) {
  if (ms >= 0) landedMs = blend(landedMs, ms);
}

/**
 * What applying a recorded Compute step again in its place costs: its
 * result is found under its recipe or mounted to be made on first need,
 * never computed there, so it is the landing alone, as this page measured
 * one (0 before any).
 *
 * @returns {number} Milliseconds
 */
export function landingMs() {
  return landedMs ?? 0;
}

/** Forget what this page measured (tests). */
export function forgetMeasured() {
  besideNs.clear();
  landedMs = null;
}

/** The engine chain of a run's plans (`chain.js`). */
export function chainOf(plans) {
  return runChain(plans.map(plan => ({ method: plan.method, resolved: plan.resolved, shape: plan.shape, reuse: plan.reuse, feeds: plan.feeds })));
}

/**
 * The price of a run's plans.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans - The run, the method asked for last
 * @returns {{chain: ReturnType<typeof chainOf>, engine: (import('../worker-pool/kernel-run.js').ChainPrice|null),
 *   methodMs: Array<number|null>, ms: number|null}} `methodMs`: by plan, its programs' time with what its reads
 *   and its storing took a cell here (null: a program has no rate yet)
 */
export function pricePlans(plans) {
  const chain = chainOf(plans);
  const engine = chain.steps.length === 0 ? null : priceChain(chain.steps);
  const methodMs = plans.map((plan, at) => {
    // A result the state shows, or one kept in this browser that its turn finds, is not computed.
    if (plan.reuse || plan.kept === true) return 0;
    let ms = 0;
    for (const step of chain.methods[at].steps) {
      const priced = engine.steps[step].ms;
      if (priced === null) return null;
      ms += priced;
    }
    return ms + ((besideNs.get(plan.method.id) ?? 0) * plan.shape.cells) / 1e6;
  });
  return { chain, engine, methodMs, ms: methodMs.some(ms => ms === null) ? null : methodMs.reduce((sum, ms) => sum + ms, 0) };
}

/** `plans` as they would be on `cells` of the scope's cells: every size scaled, every rule asked again. */
function plansAt(plans, cells) {
  const all = plans[plans.length - 1].scope.n;
  return plans.map(plan => {
    const shape = {
      ...plan.shape,
      cells: Math.max(1, Math.round((plan.shape.cells * cells) / all)),
      ...(plan.shape.entriesMost === undefined ? {} : { entriesMost: Math.ceil((plan.shape.entriesMost * cells) / all) }),
    };
    return { ...plan, shape, resolved: plan.params === null ? plan.resolved : plan.method.kernel.resolve(plan.params, shape) };
  });
}

/** The most cells of the scope a run with a limit would fit at, with its price there; null when it fits at none. */
function smallerOf(plans) {
  const fits = cells => {
    try {
      const priced = pricePlans(plansAt(plans, cells));
      return priced.engine === null || priced.engine.limit === null ? priced : null;
    } catch {
      // A size its programs refuse (fewer cells than neighbors) is no size it fits at.
      return null;
    }
  };
  let low = 0;
  let high = plans[plans.length - 1].scope.n;
  let best = null;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const priced = fits(middle);
    if (priced === null) {
      high = middle;
    } else {
      low = middle;
      best = { cells: middle, ms: priced.ms, peakBytes: priced.engine?.peakBytes ?? 0 };
    }
  }
  return best;
}

const about = ms => (ms === null ? 'time not known yet' : `about ${formatDuration(ms)}`);

/** The one line a price is said in (the form's status line). */
function wordsOf(plans, price) {
  const asked = plans[plans.length - 1];
  const first = plans.slice(0, -1).filter(plan => !plan.reuse && plan.kept !== true);
  const parts = [];
  const stale = first.filter(plan => plan.why === 'out of date');
  const needed = first.filter(plan => plan.why === 'needs');
  if (stale.length > 0) parts.push(`${stale.map(plan => plan.method.title).join(' and ')} ${stale.length === 1 ? 'is' : 'are'} out of date`, `${stale.length === 1 ? 'updates it' : 'updates them'} first`);
  if (needed.length > 0) parts.push(`Needs ${needed.map(plan => plan.method.title).join(' and ')}`);
  if (first.length === 0) {
    const read = asked.method.inputs.find(input => input.option !== null);
    if (read !== undefined) parts.push(asked.inputs[read.role].key);
    parts.push(formatCountOf(asked.scope.n, 'cell'));
  }
  parts.push(plans.every(plan => plan.reuse || plan.kept === true) ? 'computed already' : about(price.ms));
  if (price.roomBytes > 0 && price.peakBytes >= price.roomBytes * MEMORY_SAID_FROM) parts.push(formatBytes(price.peakBytes));
  let line = parts.join(' · ');
  line = upperFirst(line);
  if (price.limit !== null) {
    line += ` · ${price.limit.words}`;
    if (price.smaller !== null) line += ` Or ${formatCountOf(price.smaller.cells, 'cell')}: ${about(price.smaller.ms)}.`;
  }
  return line;
}

/**
 * The price of a run, as every reader takes it.
 *
 * @param {import('./resolve.js').MethodPlan[]} plans
 * @returns {{ms: number|null, peakBytes: number, downloadBytes: number, workers: number, transport: 'shared'|'handed',
 *   estimated: boolean, cells: number, steps: Array<{method: string, title: string, ms: number|null, why: string, reuse: boolean}>,
 *   limit: null|{what: string, words: string}, smaller: null|{cells: number, ms: number|null, peakBytes: number}, words: string}}
 */
export function priceOfPlans(plans) {
  const { engine, methodMs, ms } = pricePlans(plans);
  const computing = plans.filter(plan => !plan.reuse && plan.kept !== true);
  const limit = engine?.limit ?? null;
  const price = {
    ms,
    // The engine's peak, and what the reader holds while it hands a graph over.
    peakBytes: (engine?.peakBytes ?? 0) + computing.reduce((most, plan) => Math.max(most, plan.checkBytes), 0),
    // What the run is handed from the dataset: read from the file unless the browser holds it already.
    downloadBytes: computing.reduce((sum, plan) => sum + plan.readBytes, 0),
    workers: engine?.workers ?? 1,
    transport: engine?.transport ?? chainTransport(),
    estimated: engine?.estimated ?? false,
    cells: plans[plans.length - 1].scope.n,
    steps: plans.map((plan, at) => ({ method: plan.method.id, title: plan.method.title, ms: methodMs[at], why: plan.why, reuse: plan.reuse || plan.kept === true })),
    limit: limit === null ? null : { what: limit.what, words: limit.words },
    smaller: limit === null ? null : smallerOf(plans),
    roomBytes: engine?.roomBytes ?? 0,
    words: '',
  };
  price.words = wordsOf(plans, price);
  const { roomBytes: _room, ...said } = price;
  return Object.freeze(said);
}

/**
 * What a run of `compute.<method>` would cost here, before it starts.
 *
 * @param {ReturnType<typeof import('./resolve.js').createResolver>} resolver - What resolves a run against the
 *   state shown (the page's, `actions.js`)
 * @param {string} type - `compute.<method>`
 * @param {Object} [params] - The options that are not at their default
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<ReturnType<typeof priceOfPlans>>} Rejects with the refusal Run itself would give (an array
 *   that is not there, a name the file stores); never for the run's size
 */
export async function priceRun(resolver, type, params = {}, { signal = null } = {}) {
  const method = METHODS.find(each => each.action === type);
  if (method === undefined) throw new RangeError(`"${type}" is no method's action.`);
  return priceOfPlans(await resolver.runPlans(method, { ...method.options.defaults(), ...params }, { signal, pricing: true }));
}
