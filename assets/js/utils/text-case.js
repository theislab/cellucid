/**
 * @fileoverview The case of a sentence's first letter, written one way: a
 * phrase that starts a sentence (`upperFirst`), and one that continues it
 * (`lowerFirst`, which leaves a name alone: "PCA", "CD3E", "HTTP"); a name
 * whose first letter is lower case ("t-SNE") starts a sentence as it is. A copy of
 * `text.charAt(0).toUpperCase() + text.slice(1)` or its lower-case twin would
 * lower an acronym's first letter ("pCA computed on …");
 * `tests/one-implementation-contract.test.mjs` refuses a new copy.
 *
 * @module utils/text-case
 */

/** A word that is an address with its scheme ("https://host/a.h5ad"). */
const ADDRESS = /^[a-z][a-z\d+.-]*:\/\//i;

/**
 * `text` with its first letter upper case: "colored by x" → "Colored by x";
 * unless its first word holds a capital after its first letter, a name
 * written as its field writes it ("t-SNE", "scVelo", "mRNA", "obsm/X_umap"),
 * or is an address ("https://host/a.h5ad: …"), which no sentence changes.
 *
 * @param {string} text
 * @returns {string}
 */
export function upperFirst(text) {
  if (text.length === 0) return text;
  const first = text.split(/\s/, 1)[0];
  if (first.slice(1) !== first.slice(1).toLowerCase() || ADDRESS.test(first)) return text;
  return capitalOf(text);
}

/**
 * An identifier in camel case: `head` then `tail` with its first letter
 * upper case, whatever `tail` holds after it ("conv", "kernelRows" →
 * "convKernelRows"). A name made of parts, not a sentence.
 *
 * @param {string} head
 * @param {string} tail
 * @returns {string}
 */
export function camelJoined(head, tail) {
  return head + capitalOf(tail);
}

/** `text` with its first letter upper case, the rest as it is. */
function capitalOf(text) {
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

/**
 * `text` with its first letter lower case, to go on inside a sentence
 * ("Colored by x" → "colored by x"), unless its first word is a name: written
 * in capitals ("PCA computed on 2,000 genes") or with a capital after its
 * first letter ("AnnData", "Barnes-Hut"), which stays.
 *
 * @param {string} text
 * @returns {string}
 */
export function lowerFirst(text) {
  if (text.length === 0) return text;
  const first = text.split(/\s/, 1)[0];
  if (first.slice(1) !== first.slice(1).toLowerCase()) return text;
  return text[0].toLowerCase() + text.slice(1);
}
