/**
 * @fileoverview What the kernel `../ulm.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/ulm
 */

/**
 * The library's networks whose pairs are in the order of their evidence, the
 * strongest first, by their entries' ids without the organism: their files
 * give each pair's adjusted p-value.
 */
const RANKED = new Set(['progeny']);

/**
 * What an entry of the library's networks is and the organism it is of, by
 * its id (`progeny-human`: `{base: 'progeny', organism: 'human'}`), of an
 * option's value (null: the automatic one, PROGENy, of the data's organism).
 * Null for a person's own file.
 *
 * @param {string|{entry?: string}|null|undefined} network
 * @returns {{base: string, organism: string|null}|null}
 */
export function networkEntry(network) {
  const id = network === null || network === undefined ? 'progeny' : typeof network === 'string' ? network : network.entry;
  if (typeof id !== 'string') return null;
  const [, base, organism = null] = /** @type {RegExpExecArray} */ (/^(.*?)(?:-(human|mouse))?$/.exec(id));
  return { base, organism };
}

/** Whether a network (an option's value) is one that the first genes of each source may be taken of. */
export const readsTop = network => RANKED.has(networkEntry(network)?.base ?? '');
