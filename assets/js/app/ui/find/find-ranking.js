/**
 * @fileoverview The order in which the find field lists what a query finds.
 *
 * Genes, fields, analyses, methods, places and datasets are one list, the
 * nearest name first, whatever it names: the name itself; a name whose first
 * word it is, or a thing people call so (`words/also-called.js`); a name that
 * starts with it; one with a later word that does; one that has each word
 * typed at the start of one of its own ("gene marker" finds Marker genes);
 * one that only contains it. Among equal ones the shorter name comes first.
 * Only of names equal to the query does the kind decide: a column `leiden` is
 * looked for more often than the method that made it.
 *
 * The genes come ranked by their own search (`utils/gene-lookup.js`), and
 * keep that order here: the two boxes choose the same gene. One found by a
 * common name (`CD20` of MS4A1) stands after what else is called so.
 *
 * @module app/ui/find/find-ranking
 */

/**
 * What the gene search finds, best first (`ui/modules/field-selector-gene-expression.js` `featuresFound`).
 * @typedef {object} GenesFound
 * @property {number} count
 * @property {(at: number) => string} name - Lower-cased
 * @property {(at: number) => {begins: boolean}|null} called - The common name it was found by; `begins`: one that starts with the query
 * @property {(at: number) => HTMLElement} option
 * @property {(at: number) => void} choose
 * @property {boolean} sure - Enter takes the first
 * @property {string|null} said - A line about the names
 * @property {() => void} leave - What is typed needs no gene's common name
 * @property {() => void} closed - The list that shows them closed
 * @property {boolean} awaited - Names it could be are still read: which gene Enter takes is not known yet
 * @property {() => Promise<void>} namesRead - Once they are
 * @property {() => void} enter - Enter on it in the gene search, which waits for them
 */

/** @type {GenesFound} */
export const NO_GENES = Object.freeze({
  count: 0, name: () => '', called: () => null, option: () => { throw new RangeError('No gene is found.'); }, choose: () => {}, sure: true, said: null, leave: () => {}, closed: () => {},
  awaited: false, namesRead: async () => {}, enter: () => {},
});

const WORD_GOES_ON = /[\p{L}\p{N}]/u;
const NOT_A_WORD = /[^\p{L}\p{N}]+/u;

/** A name as it is compared: lower case, and a column's `cell_type` as "cell type". */
export const comparable = name => name.toLowerCase().replace(/[_\-.\s]+/g, ' ').trim();

/** Whether a word of `name` after its first starts with `query`. */
function laterWordStarts(name, query) {
  for (let at = name.indexOf(query, 1); at > 0; at = name.indexOf(query, at + 1)) {
    if (!WORD_GOES_ON.test(name[at - 1])) return true;
  }
  return false;
}

/** How near a gene's name is, as the gene search ranks it; one it knows otherwise (an accession) is 4. */
function geneNearness(name, query) {
  const at = name.indexOf(query);
  if (at < 0) return 4;
  if (at > 0) return 5;
  if (name.length === query.length) return 0;
  return WORD_GOES_ON.test(name[query.length]) ? 2 : 1;
}

/**
 * How near an entry is to the query; null when it is not found by it.
 *
 * @param {string} name - `comparable`
 * @param {readonly string[]} also - What it is also called, `comparable`
 * @param {string} query - `comparable`, not empty
 * @returns {number|null} 0, the name itself, to 5
 */
function nearness(name, also, query) {
  const at = name.indexOf(query);
  if (at === 0 && name.length === query.length) return 0;
  if (at === 0 && !WORD_GOES_ON.test(name[query.length])) return 1;
  if (also.includes(query)) return 1;
  if (at === 0) return 2;
  if (at > 0 && laterWordStarts(name, query)) return 3;
  if (also.some(word => word.startsWith(query))) return 3;
  const typed = query.split(NOT_A_WORD).filter(Boolean);
  if (typed.length > 1) {
    const own = [name, ...also].flatMap(words => words.split(NOT_A_WORD));
    if (typed.every(word => own.some(each => each.startsWith(word)))) return 4;
  }
  return at > 0 ? 5 : null;
}

/**
 * @template T
 * @param {ReadonlyArray<{name: string, also: readonly string[], of: T}>} entries - In the order of their kinds; `name` and `also` comparable
 * @param {Pick<GenesFound, 'count'|'name'|'called'> & {of: (at: number) => T}} genes
 * @param {string} query - As typed, not blank
 * @returns {T[]} Nearest first
 */
export function rankFound(entries, genes, query) {
  const words = comparable(query);
  const typed = query.trim().toLowerCase();
  /** @type {Array<{near: number, length: number, of: T}>} */
  const found = [];
  if (words !== '') {
    for (const { name, also, of } of entries) {
      const near = nearness(name, also, words);
      // Of names equal to the query the kind decides, which is the order they come in.
      if (near !== null) found.push({ near, length: near === 0 ? 0 : name.length, of });
    }
  }
  const order = (one, other) => one.near - other.near || one.length - other.length;
  let above = { near: 0, length: 0 };
  for (let at = 0; at < genes.count; at++) {
    const name = genes.name(at);
    const called = genes.called(at);
    const near = called === null ? geneNearness(name, typed) : called.begins ? 5 : 1;
    const own = { near, length: near === 0 ? 0 : called === null ? name.length : Number.MAX_SAFE_INTEGER };
    // Never before the gene its own search has above it.
    if (order(own, above) > 0) above = own;
    found.push({ ...above, of: genes.of(at) });
  }
  return found.sort(order).map(({ of }) => of);
}
