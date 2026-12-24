/**
 * @fileoverview What a result is computed for, offered once it is there: the
 * runs that usually come next, each an ordinary action with its options at
 * their defaults, reading what the one before it made.
 *
 * One method has one, by its id (`FOLLOW_UPS`): copy number, whose latent
 * space is there to part a tumor's clones. Its neighbors, clusters and
 * layout are named after the result they are of (`leiden_cnv`), numbered past
 * what is held, so the clusters of the expression stay as they are.
 *
 * A run that is there already stands for its own: a person who computed the
 * neighbors is offered the rest, on those. Nothing here writes: the plan
 * is priced and said first (`ui/follow-up.js`), and `run` dispatches it as
 * one group of the history.
 *
 * @module app/compute/follow-ups
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { presentedRef } from '../../data/anndata/element-slots.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { upperFirst } from '../../utils/text-case.js';
import { askedNow } from './candidates.js';
import { indexOf } from './computed-value.js';
import { dispatchAsOne } from './landing.js';
import { keysAt, outputsOf } from './methods/define-method.js';
import { methodOf } from './methods/index.js';

/**
 * One of the runs: a method that reads an output of one before it.
 *
 * @typedef {Object} Link
 * @property {string} method
 * @property {string} option - Its option that names what it reads
 * @property {{of: string|null, output: string}} reads - An output of a link before it, by its method; null: of the result
 * @property {(base: string) => string} name - What its result is called, of the result's own name
 */

/** @type {Readonly<Record<string, {title: string, source: string, named: string, links: ReadonlyArray<Link>}>>} */
const FOLLOW_UPS = Object.freeze({
  'copy-number': Object.freeze({
    title: 'Cluster by copy number',
    source: 'components',
    // The result's own name is its table's (`uns['cnv']`).
    named: 'windows',
    links: Object.freeze([
      { method: 'neighbors', option: 'use_rep', reads: { of: null, output: 'components' }, name: base => `neighbors_${base}` },
      { method: 'leiden', option: 'graph', reads: { of: 'neighbors', output: 'connectivities' }, name: base => `leiden_${base}` },
      { method: 'umap', option: 'graph', reads: { of: 'neighbors', output: 'connectivities' }, name: base => `X_umap_${base}` },
    ]),
  }),
});

/** @typedef {import('./computed-value.js').MountedResult} MountedResult */
/** @typedef {{type: string, params: Record<string, any>, what: string, name: string, like: Record<string, any>}} FollowRequest */
/**
 * @typedef {Object} FollowPlan
 * @property {string} title
 * @property {string} of - What the first run reads, as the page names it (`X_cnv_pca`)
 * @property {FollowRequest[]} requests - What is left to compute, in order
 * @property {'under way'|'removed'|'there'|null} nothing - Why there are none
 * @property {{ms: number|null, upTo: boolean, atLeast: boolean}} time - Of all of them (`price-said.js` `timeSaid`)
 */

/**
 * @param {{state: any, computed: {value: () => import('./computed-value.js').ComputedValue},
 *   resolver: Pick<ReturnType<typeof import('./resolve.js').createResolver>, 'keysFree'>,
 *   priceRun: (type: string, params: object, options: {signal?: AbortSignal|null, asIs: boolean}) => Promise<import('./price.js').RunPrice>,
 *   getHistory: () => (object|null)}} owners
 */
export function createFollowUps({ state, computed, resolver, priceRun, getHistory }) {
  const listeners = createListenerSet('what comes after a result');
  let underWay = false;

  /** The result `id` and what follows it; null where it is gone, wrote nothing to go on with, or nothing follows its method. */
  function followed(id) {
    const result = indexOf(computed.value()).byId.get(id);
    const follow = result === undefined ? undefined : FOLLOW_UPS[result.method];
    return follow === undefined || result.recipe.keys[follow.source] === undefined ? null : { result, follow };
  }

  /** The results that stand for each link already, by method: the newest that reads what the link would. */
  function standing({ result, follow }) {
    /** @type {Map<string|null, MountedResult>} */
    const there = new Map([[null, result]]);
    for (const { method, reads } of follow.links) {
      const from = there.get(reads.of);
      const found = from === undefined ? undefined : computed.value().results.findLast(each => each.method === method
        && each.recipe.inputs.some(input => input.from?.result === from.id && input.key === from.recipe.keys[reads.output]));
      if (found !== undefined) there.set(method, found);
    }
    return there;
  }

  /** What the first run reads of the result. */
  const sourceOf = ({ result, follow }) => {
    const { slot } = outputsOf(methodOf(result.method), result.recipe.params).find(output => output.role === follow.source);
    return result.elements.find(element => element.slot === slot && element.key === result.recipe.keys[follow.source]);
  };

  const leftOf = held => held.follow.links.filter(link => !standing(held).has(link.method));

  /** The requests of what is left, each under a name nothing has. */
  async function requestsOf(held, signal) {
    const { result, follow } = held;
    const there = standing(held);
    const { cells } = askedNow(state, result);
    const modality = sourceOf(held).modality ?? null;
    const base = result.recipe.keys[follow.named];
    /** What each link's result is written under. @type {Map<string|null, Record<string, string>>} */
    const keys = new Map([...there].map(([method, { recipe }]) => [method, recipe.keys]));
    const planned = [];
    const requests = [];
    for (const { method: id, option, reads, name } of leftOf(held)) {
      const method = methodOf(id);
      const { slot } = outputsOf(reads.of === null ? methodOf(result.method) : methodOf(reads.of), reads.of === null ? result.recipe.params : methodOf(reads.of).options.defaults()).find(output => output.role === reads.output);
      const key = keys.get(reads.of)[reads.output];
      /** @type {Record<string, any>} */
      const params = { ...method.options.defaults(), cells, [option]: presentedRef({ slot, key, modality }).key };
      let decided = null;
      for (let number = 1; decided === null; number++) {
        params.key_added = number === 1 ? name(base) : `${name(base)}_${number}`;
        const answer = await resolver.keysFree(method, params, { modality, planned, signal });
        if ('name' in answer) decided = answer.beside === null && answer.replaces.length === 0 ? answer : null;
        else if (answer.reason !== 'held') throw new ActionRefused(answer.refusal, { code: 'compute-key-taken' });
      }
      keys.set(id, decided.keys);
      planned.push({ id: `follows ${planned.length}`, method, outputs: outputsOf(method, params), keys: decided.keys, modality });
      requests.push({
        type: method.action, params, what: upperFirst(method.title), name: keysAt(method, { params }).name,
        // Priced on what is there now: what one before it will make is not, and any graph of these cells is as large.
        like: there.has(reads.of) ? params : { ...params, [option]: null },
      });
    }
    return requests;
  }

  return Object.freeze({
    /**
     * What follows the result `id`, or null: for nothing left to compute, and while it is computed.
     *
     * @param {string} id
     * @returns {{title: string}|null}
     */
    offered(id) {
      const held = underWay ? null : followed(id);
      return held === null || leftOf(held).length === 0 ? null : { title: held.follow.title };
    },
    /**
     * The runs, named, with one price.
     *
     * @param {string} id
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<FollowPlan>}
     */
    async plan(id, { signal = null } = {}) {
      const busy = underWay;
      const held = followed(id);
      const requests = held === null || busy ? [] : await requestsOf(held, signal);
      const time = { ms: /** @type {number|null} */ (0), upTo: false, atLeast: false };
      for (const { type, like } of requests) {
        const steps = await priceRun(type, like, { signal, asIs: true }).then(price => price.steps.filter(({ why }) => why === 'asked'), error => {
          if (error instanceof ActionRefused) return [{ ms: null, upTo: false, atLeast: false }];
          throw error;
        });
        for (const step of steps) {
          time.ms = time.ms === null || step.ms === null ? null : time.ms + step.ms;
          time.upTo ||= step.upTo;
          time.atLeast ||= step.atLeast;
        }
      }
      return {
        title: held?.follow.title ?? '', of: held === null ? '' : presentedRef(sourceOf(held)).key, requests,
        nothing: requests.length > 0 ? null : busy ? 'under way' : held === null ? 'removed' : 'there', time,
      };
    },
    /**
     * Compute a plan's runs one after another, as one group of the history
     * (`landing.js` `dispatchAsOne`): one refused, failed or canceled stops
     * the rest, as another dataset opened does. What landed stays, and what
     * is left is offered again.
     *
     * @param {FollowPlan} plan
     * @param {(type: string, params: object) => Promise<{outcome?: any, step: {id: string}|null}|null>} dispatch - Null for a refusal the caller has said
     * @returns {Promise<boolean>} Whether every one is there now
     */
    async run(plan, dispatch) {
      const history = getHistory();
      underWay = true;
      listeners.notify();
      try {
        const done = await dispatchAsOne(plan.requests, { name: plan.title, history, dispatch: async (type, params) => (getHistory() === history ? dispatch(type, params) : null) });
        return done.length === plan.requests.length;
      } finally {
        underWay = false;
        listeners.notify();
      }
    },
    /** The result that stands for each run after `id`, by method, and the result itself. @param {string} id */
    madeOf(id) {
      const held = followed(id);
      return held === null ? new Map() : standing(held);
    },
    /** Be told when one starts and ends. */
    subscribe(listener) {
      return listeners.add(listener);
    },
  });
}
