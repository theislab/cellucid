/**
 * @fileoverview Which gene a name chooses, or why it chooses none.
 *
 * Every way a gene is chosen goes through here: the sidebar's Gene expression
 * search (typing, a pasted name, then Enter), and the exact name an analysis
 * result colors by. A choice that finds no gene is never dropped in silence:
 * `describeUnavailableGene` says why in words the person can act on.
 *
 * Matching (`rankGenesNamed`) ignores letter case and ranks the gene named
 * exactly first, then names whose first word is the query (the antibody
 * `CD3_TotalSeqB` for `cd3`), then names that start with it, then names that
 * contain it, the shorter first (`text-match.js`), so Enter with no option
 * highlighted takes the gene the person most likely meant. A name is compared
 * as it is: a dot in it (`AC058791.1`, `RP11-34P13.7`) is a character like
 * any other. An Ensembl accession typed with its version
 * (`ENSG00000141510.17`) also finds the same accession listed without one or
 * with another version: the version numbers a release of the annotation, not
 * another gene.
 *
 * With the common names of the dataset's genes
 * (`data/library/common-names.js`), a gene that goes by the name typed
 * (`CD20`, of MS4A1) stands after what is named so itself, a gene or a
 * protein, and before the genes whose name starts with it (`CD207`). One
 * that is it only by its letters and digits (`CD8a_`, of CD8A) stands after
 * the names that start with what is typed, its sign and all
 * (`CD8a_TotalSeqB`): the rest of that name is what is still to be typed.
 * Enter takes it only where the name is one gene's alone: a name of several
 * is theirs to choose from.
 *
 * A gene a person renamed is found by the name it had too (`otherNamesOf`).
 * What is typed is looked for among names, never identifiers; a name exactly
 * given (a result's, an agent's) may be the gene's identifier.
 *
 * @module utils/gene-lookup
 */

import { geneNamed } from '../../data/gene-names.js';
import { ensemblAccession } from '../../data/gene-sets/ensembl-id.js';
import { rankedMatchIndices } from './text-match.js';

/**
 * What the genes of a list are known by beside the names it shows.
 *
 * @typedef {Object} OtherNames
 * @property {string[]} words - The names genes had before a person renamed them, lower-cased
 * @property {number[]} at - The position of the gene of each
 * @property {(word: string) => number} named - The position of the gene an identifier or an earlier name is of, exactly; -1 for none
 */

/**
 * @param {string[]} names - The names shown, in list order
 * @param {import('../../data/gene-names.js').GeneIdentities} identities
 * @returns {OtherNames}
 */
export function otherNamesOf(names, identities) {
  const renamed = [...identities.aliases].map(([word, name]) => ({ word: word.toLowerCase(), at: names.indexOf(name) })).filter(({ at }) => at >= 0);
  return {
    words: renamed.map(({ word }) => word),
    at: renamed.map(({ at }) => at),
    named: word => names.indexOf(geneNamed(word, name => names.includes(name), identities) ?? ''),
  };
}

/**
 * The positions of `loweredKeys` a query finds, best match first.
 *
 * @param {string[]} loweredKeys - The gene names, lower-cased, in list order
 * @param {string} query - What was typed (any case, may be padded)
 * @param {OtherNames|null} [others] - Left out: the names alone
 * @returns {number[]}
 */
function rankGeneMatches(loweredKeys, query, others = null) {
  if (!Array.isArray(loweredKeys)) throw new TypeError('Gene names to match must be an array.');
  if (typeof query !== 'string') throw new TypeError('A gene query must be a string.');
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return [];
  const words = others === null || others.words.length === 0 ? loweredKeys : loweredKeys.concat(others.words);
  const accession = ensemblAccession(normalized);
  const found = rankedMatchIndices(words, normalized);
  // The accession without its version, after every match of the name as
  // typed: listed bare it is equal, listed with another version a prefix.
  if (accession !== null && accession.versioned) found.push(...rankedMatchIndices(words, accession.stable));
  const matches = new Set();
  for (const index of found) matches.add(index < loweredKeys.length ? index : /** @type {OtherNames} */ (others).at[index - loweredKeys.length]);
  return [...matches];
}

/**
 * The features of other modalities a query finds beside the mapped genes
 * (`state/managers/modality-features.js` `otherFeatures`), best first: by
 * their own names, as `rankGeneMatches` ranks genes; a query that begins
 * with a modality's name (`prot:cd3`) looks through that modality alone.
 * One order for both, the mapped genes first among equals: positions below
 * `loweredKeys.length` are genes, the rest `features`.
 *
 * @param {string[]} loweredKeys - The mapped genes' names, lower-cased
 * @param {ReadonlyArray<{name: string, feature: string, modality: string}>} features
 * @param {string} query
 * @param {OtherNames|null} [others] - What the mapped genes are known by beside their names
 * @returns {number[]}
 */
function rankFeatureMatches(loweredKeys, features, query, others = null) {
  if (features.length === 0) return rankGeneMatches(loweredKeys, query, others);
  const typed = query.trim().toLowerCase();
  const modality = modalityTyped(features, typed);
  if (modality === null) return rankGeneMatches([...loweredKeys, ...loweredFeatures(features)], query, others);
  const rest = typed.slice(modality.length + 1);
  const own = [];
  features.forEach((feature, index) => { if (feature.modality === modality) own.push(index); });
  const ranked = rest === '' ? own.map((_, at) => at) : rankGeneMatches(own.map(index => loweredFeatures(features)[index]), rest);
  return ranked.map(at => loweredKeys.length + own[at]);
}

/** The modality of `features` a query begins with (`prot:cd3`); null for none. @param {string} typed - Lower-cased */
const modalityTyped = (features, typed) => features.find(feature => typed.startsWith(`${feature.modality.toLowerCase()}:`))?.modality ?? null;

/** Each feature's own name, lower-cased, made once for one list of features. @type {WeakMap<object, string[]>} */
const featureKeys = new WeakMap();
function loweredFeatures(features) {
  if (!featureKeys.has(features)) featureKeys.set(features, features.map(({ feature }) => feature.toLowerCase()));
  return featureKeys.get(features);
}

/** Where each name of a list is, made once a list. @type {WeakMap<ReadonlyArray<string>, Map<string, number>>} */
const placesOf = new WeakMap();

function placeIn(keys, key) {
  let places = placesOf.get(keys);
  if (places === undefined) {
    places = new Map(keys.map((name, position) => [name, position]));
    placesOf.set(keys, places);
  }
  return places.get(key);
}

/** A character that is neither letter nor digit: what a name found by its letters and digits leaves out. */
const A_SIGN = /[^\p{L}\p{N}]/u;

/** @typedef {import('../../data/library/common-names.js').CommonName} CommonName */

/**
 * @typedef {Object} GeneList - A list of genes to choose from
 * @property {string[]} keys - Their names as shown
 * @property {string[]} loweredKeys - Those, lower-cased
 * @property {ReadonlyArray<{name: string, feature: string, modality: string}>} [features] - Other modalities' features, looked through too:
 *   the positions after those of `keys`
 * @property {OtherNames|null} [others] - What the genes are known by beside their names
 * @property {import('../../data/library/common-names.js').DatasetCommonNames|null} [commonNames] - Null while they are not read
 */

/**
 * Whether a list has what a query names, by a name of its own: a gene, by its
 * Ensembl accession of any version too, a protein, a gene's earlier name, or a
 * modality looked through alone. No common name is looked up then.
 *
 * @param {GeneList} list
 * @param {string} query
 */
export function isListed({ loweredKeys, features = [], others = null }, query) {
  const typed = query.trim().toLowerCase();
  return loweredKeys.includes(typed) || others?.words.includes(typed) === true || loweredFeatures(features).includes(typed) || modalityTyped(features, typed) !== null
    || (ensemblAccession(typed) !== null && loweredKeys.some(key => isNamed(key, typed)));
}

/**
 * The genes a query finds, by their own names and by the common names they
 * go by, best match first: what is named so, the genes that go by it (one
 * that does by its letters and digits alone after the names that start with
 * it as it is typed, sign and all), those whose own name starts with it or
 * contains it, then those a common name of which starts with it.
 *
 * @param {GeneList} list
 * @param {string} query
 * @returns {{matches: Array<{position: number, called: CommonName|null}>, chosen: number|null, meant: CommonName[]}}
 *   `called`: the common name a gene was found by; `chosen`: which match Enter takes, null where the query says no one
 *   gene of the list; `meant`: the genes the query is a common name of where Enter takes none, those the data lack among them
 */
export function rankGenesNamed({ keys, loweredKeys, features = [], others = null, commonNames = null }, query) {
  const own = rankFeatureMatches(loweredKeys, features, query, others);
  const matches = position => ({ position, called: null });
  if (commonNames === null || modalityTyped(features, query.trim().toLowerCase()) !== null) return { matches: own.map(matches), chosen: own.length === 0 ? null : 0, meant: [] };
  const list = { loweredKeys, features, others };
  const exact = own.length > 0 && isNamedAt(own[0], list, query);
  const typed = query.trim().toLowerCase();
  const asTyped = A_SIGN.test(typed) ? own.filter(position => namesAt(position, list).some(name => name.startsWith(typed))) : [];
  const seen = new Set();
  const first = [];
  const loosely = [];
  const last = [];
  for (const called of commonNames.near(query)) {
    const position = placeIn(keys, called.gene);
    // Its own name says as much already.
    if (position === undefined || (exact && position === own[0])) continue;
    // Listed by its own name, which starts so.
    if (called.loosely && asTyped.includes(position)) continue;
    (called.begins ? last : called.loosely ? loosely : first).push({ position, called });
    if (!called.begins) seen.add(position);
  }
  const named = own.filter(position => !seen.has(position)).map(matches);
  for (const position of own) seen.add(position);
  const itself = named.splice(0, exact ? 1 : 0);
  const begun = named.filter(({ position }) => asTyped.includes(position));
  const rest = named.filter(({ position }) => !asTyped.includes(position));
  const ranked = [...itself, ...first, ...begun, ...loosely, ...rest, ...last.filter(({ position }) => !seen.has(position))];
  // A name of several genes is none's, and one whose gene these data lack is not that of a gene named a little like it.
  const meant = exact ? [] : commonNames.called(query).filter(called => !called.loosely || begun.length === 0);
  const chosen = ranked.length > 0 && (meant.length === 0 || (meant.length === 1 && placeIn(keys, meant[0].gene) === ranked[0].position));
  return { matches: ranked, chosen: chosen ? 0 : null, meant: chosen ? [] : meant };
}

/**
 * What a common name says that a list of genes does not show: that it is
 * several genes', or whose it is where the data do not have that gene.
 *
 * @param {string} name - As it is written
 * @param {CommonName[]} meant - `rankGenesNamed`
 * @returns {string|null} Null where there is nothing to say
 */
export function describeCommonName(name, meant) {
  if (meant.length === 0) return null;
  const symbols = listOf(meant.map(({ symbol }) => symbol));
  const here = meant.filter(({ gene }) => gene !== null).length;
  if (meant.length > 1) return `${name} is a name of ${symbols}${here === 0 ? ': none is in this dataset.' : '. Choose one.'}`;
  return here === 0 ? `${name} is ${symbols}, which is not in this dataset.` : null;
}

const listOf = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/**
 * Whether what stands at `position` of a list is named as the query says, by its own name or an earlier one.
 * @param {number} position
 * @param {{loweredKeys: string[], features: ReadonlyArray<{feature: string}>, others: OtherNames|null}} list
 * @param {string} query
 */
function isNamedAt(position, list, query) {
  const [own, ...earlier] = namesAt(position, list);
  return isNamed(own, query) || earlier.includes(query.trim().toLowerCase());
}

/**
 * The names of what stands at `position` of a list, lower-cased: its own, then those it had.
 * @param {number} position
 * @param {{loweredKeys: string[], features: ReadonlyArray<{feature: string}>, others: OtherNames|null}} list
 */
function namesAt(position, { loweredKeys, features, others }) {
  if (position >= loweredKeys.length) return [loweredFeatures(features)[position - loweredKeys.length]];
  return [loweredKeys[position], ...(others?.words.filter((_, at) => others.at[at] === position) ?? [])];
}

/** Whether a gene is named as the query says: the name itself, or its Ensembl accession whatever the version. */
function isNamed(loweredKey, query) {
  const lowered = query.trim().toLowerCase();
  if (loweredKey === lowered) return true;
  const accession = ensemblAccession(lowered);
  return accession !== null && ensemblAccession(loweredKey)?.stable === accession.stable;
}

/**
 * Why no gene was chosen, as a typed name or an exact one meets the gene
 * list: `null` when the list can choose one.
 *
 * @param {{pending: boolean, failure: Error|null, geneCount: number}} list
 *   `pending`: the gene names are still being read; `failure`: why they could
 *   not be; `geneCount`: the genes listed
 * @returns {'pending'|'failed'|'no-genes'|null}
 */
function geneListRefusal({ pending, failure, geneCount }) {
  if (typeof pending !== 'boolean') throw new TypeError('Gene list pending must be a boolean.');
  if (failure !== null && !(failure instanceof Error)) throw new TypeError('Gene list failure must be an Error or null.');
  if (!Number.isSafeInteger(geneCount) || geneCount < 0) throw new TypeError('Gene count must be a non-negative safe integer.');
  if (pending) return 'pending';
  if (failure !== null) return 'failed';
  if (geneCount === 0) return 'no-genes';
  return null;
}

/**
 * The gene a typed query chooses: the best match (`rankGenesNamed`), or why
 * there is none.
 *
 * @param {string} query
 * @param {GeneList & {pending: boolean, failure: Error|null}} list
 * @returns {{kind: 'match', position: number}|{kind: 'empty'}|{kind: 'pending'|'failed'|'no-genes'}|{kind: 'absent'|'several', meant: CommonName[]}}
 *   `position`: the index in `keys`, then in `features`; `several`: genes are listed for it, none of them its one meaning; `meant`:
 *   those it is a common name of
 */
export function resolveTypedGene(query, { pending, failure, ...list }) {
  if (typeof query !== 'string') throw new TypeError('A gene query must be a string.');
  const refusal = geneListRefusal({ pending, failure, geneCount: list.keys.length });
  if (refusal !== null) return { kind: refusal };
  if (query.trim().length === 0) return { kind: 'empty' };
  const { matches, chosen, meant } = rankGenesNamed(list, query);
  if (chosen !== null) return { kind: 'match', position: matches[chosen].position };
  return { kind: matches.length === 0 || (meant.length > 0 && meant.every(({ gene }) => gene === null)) ? 'absent' : 'several', meant };
}

/**
 * The gene named exactly `key` (an analysis result's gene, a session's), or
 * why there is none. Exact: a result names the gene of the list it was
 * computed from, so a near name is another gene; one renamed since is found by
 * the name it had.
 *
 * @param {string} key
 * @param {{keys: string[], pending: boolean, failure: Error|null, others?: OtherNames|null}} list
 * @returns {{kind: 'match', position: number}|{kind: 'pending'|'failed'|'no-genes'|'absent'}}
 */
export function resolveExactGene(key, { keys, pending, failure, others = null }) {
  if (typeof key !== 'string' || key.length === 0) throw new TypeError('A gene to choose must be its exact non-empty name.');
  const refusal = geneListRefusal({ pending, failure, geneCount: keys.length });
  if (refusal !== null) return { kind: refusal };
  const listed = keys.indexOf(key);
  const position = listed < 0 && others !== null ? others.named(key) : listed;
  return position < 0 ? { kind: 'absent' } : { kind: 'match', position };
}

/**
 * What to say when `name` chooses no gene, for an outcome of
 * `resolveTypedGene` or `resolveExactGene` other than a match.
 *
 * @param {string} name - The name as the person typed it or the result gave it
 * @param {{kind: string, meant?: CommonName[]}} outcome
 * @param {Error|null} [failure] - Why the gene names could not be read
 * @returns {string}
 */
export function describeUnavailableGene(name, outcome, failure = null, quote = text => text) {
  // `quote`: how the sentence writes the name (an agent's refusal marks it as data, `targets/names.js` `quoteName`).
  const shown = quote(String(name).trim());
  switch (outcome?.kind) {
    case 'pending':
      return `Gene names are still being read: ${shown} can be chosen once they are listed.`;
    case 'failed':
      return `${shown} cannot be shown: the gene names of this dataset could not be read${failure instanceof Error ? ` (${failure.message})` : ''}.`;
    case 'no-genes':
      return `${shown} cannot be shown: this dataset has no gene expression.`;
    case 'absent':
      return describeCommonName(shown, outcome.meant ?? []) ?? `${shown} is not a gene in this dataset.`;
    case 'several':
      return describeCommonName(shown, outcome.meant ?? []) ?? `${shown} begins the names of several genes: choose one.`;
    default:
      throw new TypeError(`No gene-choice refusal is described for "${outcome?.kind}".`);
  }
}

/**
 * A gene that cannot be chosen, and why (`describeUnavailableGene`): a
 * refusal the caller says as information, not a failure of the app.
 */
export class GeneUnavailableError extends Error {
  /**
   * @param {string} name
   * @param {{kind: string}} outcome
   * @param {Error|null} [failure]
   */
  constructor(name, outcome, failure = null) {
    super(describeUnavailableGene(name, outcome, failure));
    this.name = 'GeneUnavailableError';
    this.gene = name;
    this.reason = outcome.kind;
    this.failure = failure;
  }
}
