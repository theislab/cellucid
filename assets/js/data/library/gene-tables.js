/**
 * Which of the library's own tables a file's genes are found by, and what
 * they lead to: whether a file of one organism's genes is read by the
 * orthologs of the data's, and whether the genes left over are looked up in
 * a table of gene names; and, of a file that tells something of every gene
 * (where it lies), which of its rows is about each gene of the data. With
 * `gene-match.js`, everything that decides which gene of the data a gene of a
 * file is; the tables are read, and what was found is said, in
 * `library-genes.js`.
 */

import { NO_IDENTITIES } from '../gene-names.js';
import { ensemblStableId } from '../gene-sets/ensembl-id.js';

/** The organism of an Ensembl gene id's species code. */
const SPECIES = Object.freeze({ ensg: 'human', ensmusg: 'mouse' });

/** The organism whose genes the library's orthologs give for each. @type {Readonly<Record<string, 'human'|'mouse'>>} */
const ACROSS = Object.freeze({ human: 'mouse', mouse: 'human' });

/**
 * What organism a dataset's gene names say it is of: `known` by an Ensembl
 * id of its genes, else as its symbols are mostly written (`CD3E` for a human
 * gene, `Cd3e` for a mouse one), which only words may rest on.
 *
 * @param {import('./gene-match.js').DatasetGenes} dataset
 * @returns {{known: 'human'|'mouse'|null, looks: 'human'|'mouse'|null}}
 */
export function organismOfGenes({ names, identities = NO_IDENTITIES }) {
  for (const name of [...identities.ids.keys(), ...names]) {
    const code = ensemblStableId(name)?.replace(/\d+$/, '') ?? '';
    if (Object.hasOwn(SPECIES, code)) return { known: SPECIES[code], looks: SPECIES[code] };
  }
  let upper = 0;
  let title = 0;
  for (const name of names) {
    if (/^[A-Z][A-Z0-9-]*[A-Z][A-Z0-9-]*$/.test(name)) upper++;
    else if (/^[A-Z][a-z0-9-]*[a-z][a-z0-9-]*$/.test(name)) title++;
  }
  return { known: null, looks: upper === title ? null : upper > title ? 'human' : 'mouse' };
}

/**
 * The organism whose genes a file's are found among by their orthologs: the
 * data's, where the file is of human genes and the data's look like a
 * mouse's, or the reverse; null where no table of orthologs is needed.
 *
 * @param {string|null} fileOrganism
 * @param {{looks: 'human'|'mouse'|null}} data - `organismOfGenes`
 * @returns {'human'|'mouse'|null}
 */
export function acrossTo(fileOrganism, { looks }) {
  const other = otherOrganism(fileOrganism);
  return other !== null && looks === other ? other : null;
}

/** The organism the library's orthologs lead to from `organism`; null of one it has none of. @param {string|null} organism */
export const otherOrganism = organism => (Object.hasOwn(ACROSS, organism ?? '') ? ACROSS[/** @type {'human'|'mouse'} */ (organism)] : null);

/**
 * The organism whose table of gene names finds genes a first match left
 * over: the one looked for, where it is the data's; the data's where the
 * file says none; null where none is left over, or the table would be of
 * another organism than the data (most were found only in another case).
 *
 * @param {import('./gene-match.js').GeneMatch} match
 * @param {string|null} organism - Of the genes looked for
 * @param {{known: 'human'|'mouse'|null}} data - `organismOfGenes`
 * @returns {string|null}
 */
export function namesTableOf({ missing, counts }, organism, { known }) {
  if (missing.length === 0) return null;
  if (organism === null) return known;
  const byAnother = counts.byCase * 2 > counts.found;
  return organism !== 'human-mouse' && (known ?? organism) === organism && !byAnother ? organism : null;
}

/**
 * By gene of `organism`: its one ortholog in the other, where it is that gene's only one.
 *
 * @param {import('./gene-names.js').Orthologs} table
 * @param {string|null} organism - `human` or `mouse`
 * @returns {Map<string, string>}
 */
export function onlyOrthologs({ human, mouse }, organism) {
  const [own, other] = organism === 'human' ? [human, mouse] : [mouse, human];
  /** Every partner of each name. */
  const partners = (names, partnerNames) => {
    /** @type {Map<string, Set<string>>} */
    const of = new Map();
    names.forEach((name, row) => {
      const held = of.get(name);
      if (held === undefined) of.set(name, new Set([partnerNames[row]]));
      else held.add(partnerNames[row]);
    });
    return of;
  };
  const back = partners(other, own);
  /** @type {Map<string, string>} */
  const only = new Map();
  for (const [name, [partner, ...more]] of partners(own, other)) if (more.length === 0 && back.get(partner)?.size === 1) only.set(name, partner);
  return only;
}

/**
 * What a match of the orthologs `partnerOf` leads to says of the file's own
 * genes: the ones with no ortholog among those not found.
 *
 * @param {string[]} wanted - The file's genes
 * @param {ReadonlyMap<string, string>} partnerOf - `onlyOrthologs`
 * @param {import('./gene-match.js').GeneMatch} match - Of their orthologs
 * @returns {import('./gene-match.js').GeneMatch}
 */
export function matchOfFile(wanted, partnerOf, { geneOf, wayOf, shared, counts }) {
  const own = new Map(wanted.flatMap(name => {
    const found = geneOf.get(partnerOf.get(name));
    return found === undefined ? [] : [[name, found]];
  }));
  const missing = wanted.filter(name => !own.has(name));
  const ofSeveral = new Set(shared);
  const leftOut = missing.filter(name => ofSeveral.has(partnerOf.get(name)));
  const ways = new Map([...own.keys()].map(name => [name, /** @type {'byName'} */ (wayOf.get(partnerOf.get(name)))]));
  return { geneOf: own, wayOf: ways, missing, shared: leftOut, counts: { ...counts, genes: counts.found + missing.length, shared: leftOut.length } };
}

/**
 * What each gene of a dataset is looked up by in a file that tells of every
 * gene, in this order: its Ensembl id, and the name its file gives it.
 *
 * @param {import('./gene-match.js').DatasetGenes} dataset
 * @returns {string[][]} In the order of `dataset.names`
 */
export function wordsOfGenes({ names, identities = NO_IDENTITIES }) {
  /** @type {Map<string, string>} */
  const idOf = new Map();
  for (const [id, name] of identities.ids) if (!idOf.has(name) && ensemblStableId(id) !== null) idOf.set(name, id);
  return names.map(name => [...new Set([idOf.get(name) ?? identities.givenOf(name), identities.givenOf(name)])]);
}

/**
 * What a match of the words of a dataset's genes says of those genes: each
 * by the first of its words that found a row.
 *
 * @param {ReadonlyArray<string>} names - The dataset's genes, by the names shown
 * @param {ReadonlyArray<ReadonlyArray<string>>} words - `wordsOfGenes`
 * @param {import('./gene-match.js').GeneMatch} match - Of all the words, among the file's genes
 * @returns {import('./gene-match.js').GeneMatch} `geneOf`: by the name shown, what the file's gene is called there
 */
export function matchOfWords(names, words, match) {
  const counts = { genes: names.length, found: 0, byName: 0, byId: 0, byOtherName: 0, byCase: 0, shared: 0 };
  const geneOf = new Map();
  const wayOf = new Map();
  /** @type {string[]} */
  const missing = [];
  const ofSeveral = new Set(match.shared);
  /** @type {string[]} */
  const shared = [];
  names.forEach((name, place) => {
    const word = words[place].find(each => match.geneOf.has(each));
    if (word === undefined) {
      missing.push(name);
      if (words[place].some(each => ofSeveral.has(each))) shared.push(name);
      return;
    }
    const way = /** @type {'byName'} */ (match.wayOf.get(word));
    geneOf.set(name, match.geneOf.get(word));
    wayOf.set(name, way);
    counts.found++;
    counts[way]++;
  });
  counts.shared = shared.length;
  return { geneOf, wayOf, missing, shared, counts };
}
