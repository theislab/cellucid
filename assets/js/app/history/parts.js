/**
 * @fileoverview The part of a domain's value a step made, and the part it
 * read, as the domain's owner says them.
 *
 * A step records whole values: the hash of each domain it changed, before and
 * after, and of each input it read. Many domains hold more than one thing in
 * one value (a filter per view, every result of a kind under its key), and a
 * step makes or reads one of them. Compared whole, a later change of any
 * other part would read as a change of the step's own.
 *
 * An owner may therefore say, from a step's own facts, **which** part of its
 * value the step read (`partRead(of)`) and which it made (`partMade(of)`),
 * each as a small plain value, and give **that part of any value**
 * (`part(value, which)`) (`app/actions/domains.js`, the owner contract).
 * Staleness (`provenance.js`), the steps a delete applies again
 * (`delete-restore.js`) and the count of results a branch delete removes
 * (`actions.js`) compare parts through here; an owner that says none is
 * compared whole.
 *
 * `of` is what an owner may answer from: `{type, params, outcome, views,
 * before, after, arrays}`: the step's action, its parameters and its outcome
 * as recorded, the `views` value it ran with (undefined when not known),
 * this domain's own value before and after the step (each undefined when the
 * step did not change the domain), and the stored arrays its parameters name
 * (`actions/param-names.js` `arraysNamed`, from the action's parameter schema). Every value an owner is given here, and
 * the step's parameters, is a shape (`value-pool.js` `shapeOf`): a typed
 * array is named by its digest, `{"$array": "<digest>"}`, so a part is said
 * and compared from structure and digests, never from an array's elements.
 *
 * Which part is said first and taken second so that a comparison is a pure
 * function of two values and a small key: it is kept by that key, shared by
 * every step that names the same part (every step that acted in view 2),
 * and never goes wrong when a step's record is written again.
 *
 * @module app/history/parts
 */

import { sameValue } from '../state/domains/same-value.js';
import { arraysNamed } from '../actions/param-names.js';

/**
 * @param {{
 *   domains: ReturnType<typeof import('../actions/domains.js').createDomainRegistry>,
 *   pool: ReturnType<typeof import('./value-pool.js').createValuePool>,
 *   catalog?: {has: (type: string) => boolean, get: (type: string) => {params: object}}|null,
 * }} options - `catalog`: the action catalog, for the arrays a step's parameters name
 */
export function createParts({ domains, pool, catalog = null }) {
  /** `${domain}\0${a}\0${b}\0${which.key}` → whether that part of the two values is the same (a value never changes under its hash). */
  const sameParts = new Map();
  // Shapes (`value-pool.js`): a part is told and compared from a value's structure, an array by its
  // digest, so a comparison never waits for an array the pool keeps in storage.
  const valueAt = hash => (hash !== undefined && pool.has(hash) ? pool.shape(hash) : undefined);

  /**
   * Which part of `domain`'s value `step` read (`kind` `'read'`) or made
   * (`'made'`), as its owner says: `{part, key}`, `key` its canonical text;
   * undefined when the owner says none (the whole value).
   *
   * @param {'read'|'made'} kind
   * @param {string} domain
   * @param {{type: string|null, params: object|null, outcome: object|null, before: Record<string, string>, after: Record<string, string>}} step
   * @param {string|undefined} views - the hash of the `views` value the step ran with
   * @returns {{part: unknown, key: string}|undefined}
   */
  function which(kind, domain, step, views) {
    if (!domains.has(domain)) return undefined;
    const owner = domains.owner(domain);
    const say = kind === 'made' ? owner.partMade : owner.partRead;
    if (typeof say !== 'function') return undefined;
    const part = say({
      type: step.type, params: step.params, outcome: step.outcome, views: valueAt(views),
      before: valueAt(step.before[domain]), after: valueAt(step.after[domain]),
      // Read only by an owner whose value holds stored arrays; of an action this catalog lacks, none are known.
      get arrays() {
        // What the step ran on is its own value before it, for a domain it changed (an analysis run changes the analyses).
        return typeof step.type === 'string' && catalog !== null && catalog.has(step.type)
          ? arraysNamed(catalog.get(step.type), step.params, id => valueAt(step.before[id])) : [];
      },
    });
    return part === undefined ? undefined : { part, key: JSON.stringify(part) };
  }

  /**
   * Whether the part `of` (an answer of `which`; undefined: the whole value)
   * is the same in the values under two hashes. A value the pool does not
   * hold differs from any other.
   *
   * @param {string} domain
   * @param {string|undefined} a
   * @param {string|undefined} b
   * @param {{part: unknown, key: string}|undefined} of
   */
  function same(domain, a, b, of) {
    if (a === b) return true;
    if (of === undefined || a === undefined || b === undefined || !pool.has(a) || !pool.has(b)) return false;
    const key = `${domain}\u0000${a}\u0000${b}\u0000${of.key}`;
    let answer = sameParts.get(key);
    if (answer === undefined) {
      answer = sameIn(domain, pool.shape(a), pool.shape(b), of);
      sameParts.set(key, answer);
    }
    return answer;
  }

  /** `same` for two values in hand (a delete compares values in their canonical form). */
  function sameIn(domain, a, b, of) {
    const owner = domains.owner(domain);
    return sameValue(owner.part(a, of.part), owner.part(b, of.part));
  }

  return Object.freeze({ which, same, sameIn });
}
