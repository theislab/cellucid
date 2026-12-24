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
 * before, after, found, arrays, genes, captures}`: the step's action, its parameters
 * and its outcome as recorded, the `views` value it ran with (undefined when
 * not known), this domain's own value before and after the step (each
 * undefined when the step did not change the domain), any domain as the
 * step found it (`found(domain)`: as it read it, else as it was before it
 * changed it; `foundBy`), the stored arrays and the genes it names
 * (`arraysOfStep`, `genesOfStep`, from the action's parameter schema), and
 * the inputs its result holds the value of itself (its action's `captures`).
 * Every value an owner is given here, and the step's parameters, is a shape (`value-pool.js` `shapeOf`): a typed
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
import { arraysNamed, namesMapped } from '../actions/param-names.js';

/**
 * The stored arrays a step names (`actions/param-names.js` `arraysNamed`),
 * resolved in the state as the step found it: each domain as the step read
 * it (`reads`: an input, as its plan read it for an action that prepares),
 * else as it was before the step changed it (`before`). An analysis run
 * finds its settings in the analyses it changes and the highly variable
 * genes it keeps in the data mapping it reads.
 *
 * The one rule of what a step named: the history records a step's inputs by
 * it (`history.js`, every domain whose value holds one of these arrays) and
 * every later comparison asks it again here, from the step's record, so the
 * arrays a record says a step read and the arrays a comparison reads of it
 * are the same. A domain the step neither read nor changed is in neither:
 * an action whose names resolve in a domain declares it among its inputs.
 *
 * @param {{params: object}} definition - The step's action
 * @param {object|null} params
 * @param {{reads: Record<string, unknown>, before: Record<string, string>}} found - domain → value hash, as recorded
 * @param {(hash: string) => unknown} shapeOf - The value under a hash (`value-pool.js` `shape`), or undefined
 * @returns {Array<{slot: string, key: string, modality?: string, among?: string[]}>}
 */
export function arraysOfStep(definition, params, found, shapeOf) {
  return arraysNamed(definition, params, foundBy(found, shapeOf));
}

/**
 * The genes a step's parameters name, by name, each once (`param-names.js`
 * `namesMapped`, the one walk of a parameter schema by what its values
 * name): a gene a highlight of a range or a copy of a field is of.
 *
 * @param {{params: object}} definition - The step's action
 * @param {object|null} params
 * @param {{reads: Record<string, unknown>, before: Record<string, string>}} found - domain → value hash, as recorded
 * @param {(hash: string) => unknown} shapeOf
 * @returns {string[]}
 */
function genesOfStep(definition, params, found, shapeOf) {
  const genes = new Set();
  if (params !== null && params !== undefined) {
    namesMapped(definition, params, {
      mapGene: key => { genes.add(key); return null; }, mapArray: () => null, mapCategory: (field, label) => label, before: foundBy(found, shapeOf),
    });
  }
  return [...genes];
}

/**
 * A domain's value as a step found it: as the step read it (`reads`), else
 * as it was before the step changed it (`before`); undefined when it did
 * neither. The one rule of the state a step ran on, which what it named
 * (`arraysOfStep`) and its owners' parts (`of.found`) are said from.
 *
 * @param {{reads: Record<string, unknown>, before: Record<string, string>}} found - domain → value hash, as recorded
 * @param {(hash: string) => unknown} shapeOf - The value under a hash (`value-pool.js` `shape`), or undefined
 * @returns {(domain: string) => unknown}
 */
function foundBy({ reads, before }, shapeOf) {
  return domain => {
    // A read is a value's hash; `history`'s is a branch tip, which names no value.
    const hash = typeof reads[domain] === 'string' ? reads[domain] : before[domain];
    return hash === undefined ? undefined : shapeOf(hash);
  };
}

/**
 * @param {{
 *   domains: ReturnType<typeof import('../actions/domains.js').createDomainRegistry>,
 *   pool: ReturnType<typeof import('./value-pool.js').createValuePool>,
 *   catalog?: {has: (type: string) => boolean, get: (type: string) => {params: object, captures: ReadonlyArray<string>}}|null,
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
   * undefined when the owner says none (the whole value). `'taken'`: what a
   * step that prepares read and what else of the domain was its own while it
   * ran (`partTaken`), for a change made meanwhile. `'over'`: the place of
   * what it made, whatever holds it (`partOver`).
   *
   * @param {'read'|'made'|'taken'|'over'} kind
   * @param {string} domain
   * @param {{type: string|null, params: object|null, outcome: object|null, reads: Record<string, unknown>, before: Record<string, string>, after: Record<string, string>}} step
   * @param {string|undefined} views - the hash of the `views` value the step ran with
   * @returns {{part: unknown, key: string}|undefined}
   */
  function which(kind, domain, step, views) {
    if (!domains.has(domain)) return undefined;
    const owner = domains.owner(domain);
    const say = kind === 'made' ? owner.partMade : kind === 'over' ? owner.partOver ?? owner.partMade : kind === 'taken' ? owner.partTaken ?? owner.partRead : owner.partRead;
    if (typeof say !== 'function') return undefined;
    const part = say({
      type: step.type, params: step.params, outcome: step.outcome, views: valueAt(views),
      before: valueAt(step.before[domain]), after: valueAt(step.after[domain]),
      found: foundBy(step, valueAt),
      left: other => valueAt(step.after[other]),
      // Read only by an owner whose value holds stored arrays; of an action this catalog lacks, none are known.
      get arrays() {
        return typeof step.type === 'string' && catalog !== null && catalog.has(step.type)
          ? arraysOfStep(catalog.get(step.type), step.params, step, valueAt) : [];
      },
      // The genes its parameters name, by name (read from the parameter schema as the arrays are).
      get genes() {
        return typeof step.type === 'string' && catalog !== null && catalog.has(step.type)
          ? genesOfStep(catalog.get(step.type), step.params, step, valueAt) : [];
      },
      captures: typeof step.type === 'string' && catalog !== null && catalog.has(step.type) ? catalog.get(step.type).captures : [],
    });
    return part === undefined ? undefined : { part, key: JSON.stringify(part) };
  }

  /**
   * Whether `domain`'s owner tells a part in the names of the state its
   * value is in (`named`): its value names categories by the labels they
   * are shown under, which the `field-overlays` value of that state says
   * the identity of. A rename then changes the value and its names
   * together, and the part neither.
   *
   * @param {string} domain
   */
  function named(domain) {
    return domains.has(domain) && domains.owner(domain).named === true;
  }

  /**
   * Whether the part `of` (an answer of `which`; undefined: the whole value)
   * is the same in the values under two hashes, each in the names of its
   * own state (`names`: the `field-overlays` hash beside each, for an owner
   * that is `named`; one value in two sets of names may differ). A value
   * the pool does not hold differs from any other.
   *
   * @param {string} domain
   * @param {string|undefined} a
   * @param {string|undefined} b
   * @param {{part: unknown, key: string}|undefined} of
   * @param {[string|undefined, string|undefined]} [names]
   */
  function same(domain, a, b, of, names = undefined) {
    if (of === undefined) return a === b;
    const inNames = names !== undefined && named(domain);
    if (a === b && (!inNames || names[0] === names[1])) return true;
    if (a === undefined || b === undefined || !pool.has(a) || !pool.has(b)) return false;
    const key = `${domain}\u0000${a}\u0000${b}\u0000${of.key}${inNames ? `\u0000${names[0]}\u0000${names[1]}` : ''}`;
    let answer = sameParts.get(key);
    if (answer === undefined) {
      answer = sameIn(domain, pool.shape(a), pool.shape(b), of, inNames ? [valueAt(names[0]), valueAt(names[1])] : undefined);
      sameParts.set(key, answer);
    }
    return answer;
  }

  /**
   * The part `which` (an answer's `part` of `which`) of a value in hand, in
   * the names of its state for a `named` owner (without them a part is told
   * in the labels its value holds): what `same` compares, for a caller that
   * holds the values another way (a delete compares their canonical forms).
   */
  function partIn(domain, value, which, names = undefined) {
    return domains.owner(domain).part(value, which, names);
  }

  /**
   * The part `which` (an answer's `part` of `which`) in the ids the
   * canonical form of the value under `hash` gives what the part names (its
   * owner's `canonicalPart`): what `partIn` takes of that form. Itself for an
   * owner whose parts name nothing by a generated id of its own value.
   */
  function canonicalPart(domain, which, hash) {
    const owner = domains.owner(domain);
    const value = valueAt(hash);
    return typeof owner.canonicalPart !== 'function' || value === undefined ? which : owner.canonicalPart(which, value);
  }

  /** `same` for two values (shapes) in hand, with the names of each one's state. */
  function sameIn(domain, a, b, of, names = undefined) {
    return sameValue(partIn(domain, a, of.part, names?.[0]), partIn(domain, b, of.part, names?.[1]));
  }

  return Object.freeze({ which, same, partIn, canonicalPart, named });
}
