/**
 * The library's kind `gene-sets`: named sets of genes, a GMT file (a set a
 * line: its name, an address, its genes).
 * A person's own are read into that form by `own-gene-sets.js`.
 */

import { parseGmt } from '../gene-sets/gmt.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { LIBRARY_REFUSALS, LibraryRefused } from './library-refused.js';
import { textOfContent } from './table-text.js';

/**
 * @typedef {Object} GeneSets
 * @property {Array<{name: string, address: string, genes: string[]}>} sets - In the file's order, each gene of a set once
 * @property {{sets: number, genes: number}} counts - The sets, and the distinct genes among them
 */

/**
 * The gene sets of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content
 * @returns {GeneSets|null}
 */
export function parseGeneSets(content) {
  const sets = parseGmt(textOfContent(content)).map(({ name, description, genes }) => ({ name, address: description, genes }));
  if (sets.length === 0) return null;
  const genes = new Set();
  for (const set of sets) for (const gene of set.genes) genes.add(gene);
  return { sets, counts: { sets: sets.length, genes: genes.size } };
}

/** The words of a set's name, whatever stands between them ("HALLMARK_G2M_CHECKPOINT": hallmark, g2m, checkpoint). */
const wordsOf = name => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word !== '');

/**
 * The sets whose names hold every word of `query`, in any order and case, by
 * their places in `sets`: first those that hold the words as they are asked,
 * from the start of a word ("t cell" is no part of "fat cell").
 *
 * @param {ReadonlyArray<{name: string}>} sets
 * @param {string} query - Nothing in it finds every set
 * @returns {number[]}
 */
export function geneSetsFound(sets, query) {
  const words = wordsOf(query);
  const phrase = words.join(' ');
  const together = [];
  const apart = [];
  sets.forEach(({ name }, place) => {
    const spoken = ` ${wordsOf(name).join(' ')}`;
    if (spoken.includes(` ${phrase}`)) together.push(place);
    else if (words.every(word => spoken.includes(word))) apart.push(place);
  });
  return [...together, ...apart];
}

/** How many names a refusal gives: enough to find one's own among, short enough to read. */
const NAMES_SAID = 10;

/**
 * The set of a file by its name: as the file writes it, else the one whose
 * name has the same words, whatever their case and what stands between them.
 * None is refused, with the names of the sets that hold every word asked
 * for, so a caller who knows a part of a name finds the whole of it.
 *
 * @param {{name: string, data: GeneSets}} file - `store.js` `getLibraryFile`
 * @param {string} asked
 * @returns {GeneSets['sets'][number]}
 */
export function geneSetNamed({ name, data }, asked) {
  const exact = data.sets.find(set => set.name === asked);
  if (exact !== undefined) return exact;
  const words = wordsOf(asked);
  const same = data.sets.filter(set => wordsOf(set.name).join(' ') === words.join(' '));
  if (same.length === 1) return same[0];
  const near = same.length > 0 ? same : words.length === 0 ? [] : geneSetsFound(data.sets, asked).map(place => data.sets[place]);
  const said = near.slice(0, NAMES_SAID).map(set => set.name).join(', ');
  const more = near.length > NAMES_SAID ? ` and ${formatCount(near.length - NAMES_SAID)} more: name more of its words` : '';
  throw new LibraryRefused(LIBRARY_REFUSALS.noSuchSet, `${name} has no gene set "${asked}". ${near.length === 0
    ? `None of its ${formatCountOf(data.sets.length, 'set')} has ${words.length > 1 ? 'those words' : 'that word'} in its name: ask with fewer or other words.`
    : `Sets with ${words.length > 1 ? 'those words' : 'that word'} in their name: ${said}${more}.`}`);
}
