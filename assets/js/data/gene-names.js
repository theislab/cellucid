/**
 * Gene names read from a `var` column, in the words `cellucid serve` uses,
 * and the names a file gives to more than one gene.
 *
 * The data-mapping gene-name rule: a column of strings,
 * categories or integers names the genes; an empty or missing value takes the
 * gene's var-index name, and the list is then made unique with
 * `makeUniqueNames` (`data-mapping.js`). A value is turned into text exactly
 * as `cellucid.data_mapping` (`gene_name_text`) does with Python's
 * `str()`, so a file read in the browser and the same file served list the
 * same names.
 *
 * A name two genes of a file have is shown once as it is and once made
 * unique (`IGF2`, `IGF2-1`), and which of the two a name from elsewhere
 * means is not known: the first is often a gene of few counts beside the one
 * meant. `renamed` (`makeUniqueNames`, or the names a writer that made the
 * var index unique kept beside it) is where that is known, and every
 * matcher of names reads it here (`identitiesOf`), never by the look of a
 * name: `SNORD116-1` is a gene's own.
 *
 * A gene a person renames keeps every name it had: what the dataset lists it
 * by, what its file calls it and its identifier still find it, and what
 * leaves the app names it by the identifier (`identitiesOf` `called`).
 *
 * @module data/gene-names
 */

import { formatCount, formatCountOf } from '../utils/format-units.js';

/**
 * How the genes of one axis are named (`geneNamesOf` of the adapter).
 *
 * @typedef {Object} AxisGeneNames
 * @property {string[]} names - As the dataset lists them, unique
 * @property {string[]} given - As the file gives them, gene by gene: `names` itself where no two genes have one name
 * @property {ReadonlyArray<ReadonlyArray<string>>} renamed - `[from, to]` of each gene whose two names differ
 * @property {ReadonlyArray<string>|null} ids - The var index names, where they are not the names given: a var column names the
 *   genes, or a writer made the index unique (`var['cellucid_original_name']`); null otherwise
 */

/**
 * What the genes of one axis are called by, beside the names shown.
 *
 * @typedef {Object} GeneIdentities
 * @property {(name: string) => string} idOf - The identifier of the gene shown as `name`: its var index name. A name of no gene
 *   stays as it is
 * @property {(name: string) => string} givenOf - The name the file gives the gene shown as `name`: `RGS5` of `RGS5-1`
 * @property {(listed: string) => string} shownAs - The name the gene the dataset lists as `listed` is shown under: another only
 *   where a person renamed it
 * @property {ReadonlyMap<string, string>} ids - Each identifier, to the name its gene is shown under; the first of them where
 *   several have it
 * @property {ReadonlyMap<string, ReadonlyArray<string>>} shared - Each name, and each identifier no gene is named by, that
 *   several genes have, to the names those are shown under, in the file's order: the first of a name under the name itself
 * @property {ReadonlyMap<string, string>} aliases - Of each gene a person renamed, its name that this list does not show, to
 *   the one it does: the dataset's, to the person's, in the gene list; the other way round among the genes of another matrix
 * @property {ReadonlyMap<string, ReadonlyArray<string>>} clashes - The aliases another gene of the list is shown under (a person
 *   gave a gene the name of another), each to the names of the two
 */

const NO_NAMES = Object.freeze(new Map());

/** The identities of no gene. @type {GeneIdentities} */
export const NO_IDENTITIES = Object.freeze({ idOf: name => name, givenOf: name => name, shownAs: name => name, ids: NO_NAMES, shared: NO_NAMES, aliases: NO_NAMES, clashes: NO_NAMES });

/**
 * The identities of the genes the dataset lists as `names`.
 *
 * @param {ReadonlyArray<string>} names - Unique
 * @param {{renamed: ReadonlyArray<ReadonlyArray<string>>, ids: ReadonlyArray<string>|null, called?: ReadonlyMap<string, string>, shows?: 'dataset'|'person'}} of -
 *   `renamed`: `[from, to]` of each gene listed under another name than the file's; `ids`: the var index name of each, place by
 *   place, where it is not the name the file gives (`AxisGeneNames`); `called`: the names a person gave genes, by the dataset's;
 *   `shows`: which of the two the list these identities are for shows
 * @returns {GeneIdentities}
 */
export function identitiesOf(names, { renamed, ids: indexNames, called = NO_NAMES, shows = 'dataset' }) {
  const given = new Map(renamed.map(([from, to]) => [to, from]));
  const repeated = new Set(given.values());
  const shownAs = name => (shows === 'person' ? called.get(name) ?? name : name);
  const shown = new Set(called.size === 0 ? names : names.map(shownAs));
  const ids = new Map();
  const byName = new Map();
  /** @type {Map<string, Set<string>>} */
  const holders = new Map();
  const hold = (word, name) => {
    const held = holders.get(word);
    if (held === undefined) holders.set(word, new Set([name]));
    else held.add(name);
  };
  /** The file's name of each gene whose name here is another. @type {Map<string, string>} */
  const ownOf = new Map();
  names.forEach((listed, place) => {
    const name = shownAs(listed);
    const own = given.get(listed) ?? listed;
    const id = indexNames === null ? own : indexNames[place];
    byName.set(name, id);
    if (own !== name) ownOf.set(name, own);
    if (repeated.has(own)) hold(own, name);
    if (!ids.has(id)) {
      ids.set(id, name);
      return;
    }
    // An identifier that is a gene's name means that gene.
    if (id === own || shown.has(id)) return;
    hold(id, ids.get(id));
    hold(id, name);
  });
  /** @type {Map<string, string[]>} */
  const shared = new Map();
  for (const [word, held] of holders) {
    const genes = [...held];
    if (genes.length > 1) shared.set(word, genes);
    // Its first gene is not among these where a program took some of the genes: the word still finds the one that is.
    if (!shown.has(word) && !ids.has(word)) ids.set(word, genes[0]);
  }
  /** @type {Map<string, string>} */
  const aliases = new Map();
  /** @type {Map<string, string[]>} */
  const clashes = new Map();
  for (const [listed, person] of called) {
    const [name, other] = shows === 'person' ? [person, listed] : [listed, person];
    if (!byName.has(name)) continue;
    aliases.set(other, name);
    if (shown.has(other)) clashes.set(other, [name, other]);
  }
  // A result made before a gene was renamed, or of another matrix, holds the other of its names.
  const here = name => (shown.has(name) ? name : aliases.get(name) ?? name);
  return Object.freeze({
    idOf: name => byName.get(here(name)) ?? name, givenOf: name => ownOf.get(here(name)) ?? here(name), shownAs, ids, shared, aliases, clashes,
  });
}

/**
 * The gene a word names exactly, by the name it is shown under: that name,
 * its identifier, or the name it had before a person gave it this one. Null
 * for a word of no gene, and for one of several that is the name of none.
 *
 * @param {string} word
 * @param {(name: string) => boolean} isShown - Whether a gene is shown under a name
 * @param {GeneIdentities} identities
 * @returns {string|null}
 */
export function geneNamed(word, isShown, { ids, shared, aliases }) {
  if (isShown(word)) return word;
  const gene = shared.has(word) ? undefined : aliases.get(word) ?? ids.get(word);
  return gene !== undefined && isShown(gene) ? gene : null;
}

/**
 * Whether `given` says what the genes of a var index were called before a
 * writer made the index unique (`var['cellucid_original_name']`): each its
 * index name, or that name before the number after it. A program that named
 * the genes anew since left the column behind, and it says nothing of them.
 *
 * @param {ReadonlyArray<string>} index
 * @param {ReadonlyArray<string|null>} given
 * @returns {given is string[]}
 */
export const areOriginalNames = (index, given) => index.every((name, gene) => {
  const own = given[gene];
  return own === name || (own !== null && own !== '' && name.startsWith(own) && /^(?:-[1-9][0-9]*)+$/.test(name.slice(own.length)));
});

/**
 * A name several genes have, as every place that takes one of them says it.
 *
 * @typedef {Object} SharedName
 * @property {string} requested - The name, as it was asked for
 * @property {ReadonlyArray<string>} genes - The names its genes are shown under, the first of them the one the name stands for
 * @property {ReadonlyArray<number|null>|null} [entries] - The values each holds, where that is known without a read
 */

/**
 * The genes the file gives the same name as the gene shown as `name`, that
 * one among them; null for a gene alone in its name.
 *
 * @param {GeneIdentities} identities
 * @param {string} name
 * @returns {SharedName|null}
 */
export function namesakesOf({ givenOf, shared }, name) {
  const requested = givenOf(name);
  const genes = shared.get(requested);
  return genes?.includes(name) === true ? { requested, genes } : null;
}

/**
 * `names`, each with the values its genes hold, as far as those are known
 * without a read: nothing is read to say them.
 *
 * @param {ReadonlyArray<SharedName>} names
 * @param {{fields: ReadonlyArray<{key: string}>, loader: {countedEntries: (fields: Object[]) => Promise<Array<number|null>>}}} matrix -
 *   The gene list and gene loader of the matrix they are of (the state's `varData.fields` and `varFieldLoader`, or an
 *   `openExpressionMatrix` handle)
 * @returns {Promise<SharedName[]>}
 */
export async function countedSharedNames(names, { fields, loader }) {
  if (names.length === 0) return [];
  const wanted = new Set(names.flatMap(({ genes }) => genes));
  const byName = new Map(fields.filter(field => wanted.has(field.key)).map(field => [field.key, field]));
  return Promise.all(names.map(async name => ({ ...name, entries: await loader.countedEntries(name.genes.map(gene => byName.get(gene))) })));
}

/**
 * That a name is of several genes, in one or two sentences: how they are
 * shown, which one stands for the name where one was taken by it, and how
 * many values each holds where that is known (the one meant is mostly the
 * one that holds them).
 *
 * @param {SharedName} name
 * @param {{taken?: boolean}} [options] - `taken`: the name was asked for, and the first gene was taken
 * @returns {string}
 */
export function sharedNameText({ requested, genes, entries = null }, { taken = false } = {}) {
  const shown = `${genes.slice(0, -1).join(', ')} and ${genes[genes.length - 1]}`;
  const counted = entries === null || entries.includes(null) ? '' : ` Values stored: ${genes.map((gene, at) => `${gene} ${formatCount(entries[at])}`).join(', ')}.`;
  return `${requested} names ${formatCountOf(genes.length, 'gene')} of this file, shown as ${shown}${taken ? ': the first is taken' : ''}.${counted}`;
}

/**
 * The text of one gene-name value, or null when it is missing.
 *
 * - a string is itself (an empty string is "missing" for `makeUniqueNames`);
 * - null, undefined and NaN are missing;
 * - an integer (number or bigint) is its decimal digits, as `str(5)`;
 * - a boolean is `True` or `False`, as `str(True)`;
 * - a value stored as a float (`isFloat`, e.g. float categories) keeps
 *   Python's `.0` on whole numbers (`str(5.0)` is `5.0`);
 * - any other number is its shortest round-trip text.
 *
 * @param {unknown} value
 * @param {{isFloat?: boolean}} [options]
 * @returns {string|null}
 */
export function geneNameText(value, { isFloat = false } = {}) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return null;
    if (isFloat && Number.isInteger(value)) return `${value}.0`;
    return String(value);
  }
  throw new TypeError(`A gene name must be text, a number or missing; got ${typeof value}.`);
}
