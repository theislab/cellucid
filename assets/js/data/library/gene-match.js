/**
 * The genes a library file names, found among a dataset's: the one rule of
 * every method that reads a library file, as the library's own
 * README states it ("Matching genes"). Nothing is guessed: a name that leads
 * to two genes finds none, and so does a name the data's file gives to two
 * genes, which it shows as `IGF2` and `IGF2-1`: the first is often a gene of
 * hardly any counts beside the one meant. Its Ensembl id still finds it,
 * where the data have one of the two under it.
 *
 * A gene is found by, in this order, and each way is counted apart so a
 * result can say how it found its genes:
 *
 * 1. **its name**, exactly as the dataset's file names or identifies the gene;
 * 2. **its Ensembl id**, whatever the version: the name is the id, or else
 *    the table of gene names gives the ids of the gene that has the name, or
 *    had it before; the data must have exactly one of them;
 * 3. **another name** of that gene: the one in use or one it had before; the
 *    data must have exactly one of them;
 * 4. **its name in another case** (`Cd3e`, `CD3E`), which is how the sets of
 *    one organism find the genes of another.
 *
 * Without a table the first (and the id where the name is one) and the last
 * are what there is. Two names that lead to one gene of the data are one gene.
 */

import { ensemblStableId } from '../gene-sets/ensembl-id.js';
import { NO_IDENTITIES } from '../gene-names.js';

/**
 * @typedef {Object} DatasetGenes - How a dataset's genes are named
 * @property {ReadonlyArray<string>} names - The names shown, what everything else calls the genes by
 * @property {import('../gene-names.js').GeneIdentities} [identities] - Their identifiers and the names the file gives them, of the
 *   whole axis they are of; left out: the names shown are both
 */

/**
 * @typedef {Object} GeneMatch
 * @property {Map<string, string>} geneOf - Each library gene found, to the dataset's name of it
 * @property {ReadonlyMap<string, 'byName'|'byId'|'byOtherName'|'byCase'>} wayOf - Each library gene found, to the way it was
 * @property {string[]} missing - The library's genes not found, in their order
 * @property {string[]} shared - Those of them left out because the file gives their name to several genes
 * @property {{genes: number, found: number, byName: number, byId: number, byOtherName: number, byCase: number, shared: number}} counts -
 *   `found`: the dataset's genes found, the sum of the four ways; `genes`: those and the missing; `shared`: how many `shared` names
 */

/** The ways a gene is found, in their order. */
const WAYS = /** @type {const} */ (['byName', 'byId', 'byOtherName', 'byCase']);

/** How many names are gone over between two places where the thread may be handed back: a few milliseconds' work. */
const STEP_NAMES = 4096;

/** Each of `values`, with a place to pause after every `STEP_NAMES` of them. @template T @param {Iterable<T>} values @param {(value: T, at: number) => void} visit */
function* eachOf(values, visit) {
  let at = 0;
  for (const value of values) {
    visit(value, at++);
    if (at % STEP_NAMES === 0) yield;
  }
}

/** The one thing `found` holds, or null when it holds none or several. @param {Iterable<string|undefined>} found */
function onlyOne(found) {
  const distinct = new Set(found);
  distinct.delete(undefined);
  return distinct.size === 1 ? /** @type {string} */ ([...distinct][0]) : null;
}

/**
 * The genes a table of gene names knows some names as: `of` a name (one in
 * use, an Ensembl id, or one a gene had before), every id and every name of
 * that gene; null for a name the table does not know, or several genes had.
 *
 * @param {import('./gene-names.js').GeneNames} table
 * @param {ReadonlySet<string>} wanted - The names asked about: the others of the table are passed over
 * @returns {Generator<void, (name: string) => {ids: Set<string>, names: Set<string>}|null, void>}
 */
function* genesOfTable({ ids, symbols, former }, wanted) {
  const stable = new Map([...wanted].map(name => [name, ensemblStableId(name)]));
  const wantedIds = new Set([...stable.values()].filter(id => id !== null));
  const inUse = new Set();
  /** The name in use of the gene that has a wanted id, and of the one gene that had a wanted name before. */
  const byId = new Map();
  /** @type {Map<string, string|null>} */
  const byFormer = new Map();
  yield* eachOf(symbols, (symbol, row) => {
    if (wanted.has(symbol)) inUse.add(symbol);
    if (wantedIds.size > 0) {
      const id = ensemblStableId(ids[row]);
      if (id !== null && wantedIds.has(id)) byId.set(id, symbol);
    }
    for (const name of former[row]) if (wanted.has(name)) byFormer.set(name, (byFormer.get(name) ?? symbol) === symbol && byFormer.get(name) !== null ? symbol : null);
  });
  const symbolOf = name => (inUse.has(name) ? name : byId.get(stable.get(name)) ?? byFormer.get(name) ?? null);
  /** @type {Map<string, {ids: Set<string>, names: Set<string>}>} */
  const genes = new Map();
  for (const name of wanted) {
    const symbol = symbolOf(name);
    if (symbol !== null) genes.set(symbol, { ids: new Set(), names: new Set([symbol]) });
  }
  yield* eachOf(symbols, (symbol, row) => {
    const gene = genes.get(symbol);
    if (gene === undefined) return;
    gene.ids.add(ensemblStableId(ids[row]) ?? ids[row]);
    for (const name of former[row]) gene.names.add(name);
  });
  return name => genes.get(symbolOf(name)) ?? null;
}

/**
 * @param {Iterable<string>} genes - The library file's genes
 * @param {DatasetGenes} dataset
 * @param {import('./gene-names.js').GeneNames|null} [table] - The organism's gene names, where they were read
 * @returns {GeneMatch}
 */
export function matchGenes(genes, dataset, table = null) {
  const steps = matchSteps(genes, dataset, table);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/**
 * `matchGenes` as steps of a few milliseconds each, for the page's thread:
 * a genome's names take longer than a frame to go over.
 *
 * @param {Iterable<string>} genes
 * @param {DatasetGenes} dataset
 * @param {import('./gene-names.js').GeneNames|null} table
 * @returns {Generator<void, GeneMatch, void>}
 */
export function* matchSteps(genes, { names, identities = NO_IDENTITIES }, table) {
  const { ids, idOf, givenOf, shared } = identities;
  const shown = new Set(names);
  yield;
  /** The gene of each name its file gives and the list does not show: a gene goes by that, whatever a person calls it here. @type {Map<string, string>} */
  const byGiven = new Map();
  /** The gene of each identifier that `ids` gives to none of this list. @type {Map<string, string>} */
  const byOwnId = new Map();
  yield* eachOf(names, name => {
    const given = givenOf(name);
    if (given !== name) byGiven.set(given, name);
    const id = idOf(name);
    if (!shown.has(ids.get(id) ?? '') && !byOwnId.has(id)) byOwnId.set(id, name);
  });
  // A word of several genes names none; an identifier that is another gene's name is that gene.
  /** The gene whose file names it so, undefined for none. @param {string} word */
  const named = word => (shared.has(word) ? undefined : shown.has(word) && givenOf(word) === word ? word : byGiven.get(word));
  /** The gene whose identifier a word is, undefined for none. @param {string} word */
  const identified = word => (shared.has(word) ? undefined : byOwnId.get(word) ?? ids.get(word));
  /** The dataset's gene a word names, undefined for none. @param {string} word */
  const byName = word => named(word) ?? identified(word);

  /** @type {Map<string, string>} */
  const geneOf = new Map();
  /** @type {Map<string, 'byName'|'byId'|'byOtherName'|'byCase'>} */
  const wayOf = new Map();
  /** Each gene of the dataset found, by the first way that found it. @type {Map<string, number>} */
  const firstWay = new Map();
  /** @type {Set<string>} */
  const left = new Set();
  const take = (name, found, way) => {
    geneOf.set(name, found);
    wayOf.set(name, WAYS[way]);
    firstWay.set(found, Math.min(way, firstWay.get(found) ?? WAYS.length));
  };
  yield* eachOf(new Set(genes), name => {
    const found = byName(name);
    if (found === undefined) left.add(name);
    else take(name, found, 0);
  });

  /** @type {string[]} */
  const missing = [];
  /** @type {string[]} */
  const leftOut = [];
  if (left.size > 0) {
    const known = table === null ? () => null : yield* genesOfTable(table, left);
    /**
     * The dataset's genes by the Ensembl ids and by the names in lower case that the genes left are looked for by: a genome
     * has tens of thousands of words, and few are left.
     * @type {Map<string, Set<string>>}
     */
    const byId = new Map();
    /** @type {Map<string, Set<string>>} */
    const byLower = new Map();
    yield* eachOf(left, name => {
      const stable = ensemblStableId(name);
      if (stable !== null) byId.set(stable, new Set());
      for (const id of known(name)?.ids ?? []) byId.set(id, new Set());
      byLower.set(name.toLowerCase(), new Set());
    });
    const index = (word, name) => {
      const lower = word.toLowerCase();
      byLower.get(lower)?.add(name);
      if (byId.size > 0 && lower.trimStart().startsWith('ens')) byId.get(ensemblStableId(word) ?? '')?.add(name);
    };
    yield* eachOf(names, name => {
      if (named(givenOf(name)) === name) index(givenOf(name), name);
      if (identified(idOf(name)) === name) index(idOf(name), name);
    });
    for (const [word, held] of shared) for (const name of held) index(word, name);
    const sharedByLower = new Set([...shared.keys()].map(word => word.toLowerCase()));
    /** Whether the file gives `word` to several genes, or it is what one of those is shown as (`IGF2-1`). */
    const isShared = word => shared.has(word) || (shown.has(word) && shared.has(givenOf(word)));
    yield* eachOf(left, name => {
      const stable = ensemblStableId(name);
      const gene = known(name);
      /** What each way after the first leads to, and which it is. @type {Array<[number, () => Iterable<string|undefined>]>} */
      const ways = [
        [1, () => (stable === null ? [] : byId.get(stable) ?? [])],
        [1, () => [...(gene?.ids ?? [])].flatMap(id => [...(byId.get(id) ?? [])])],
        [2, () => [...(gene?.names ?? [])].flatMap(other => shared.get(other) ?? [byName(other)])],
        [3, () => byLower.get(name.toLowerCase()) ?? []],
      ];
      let found = null;
      for (const [way, leads] of ways) {
        found = onlyOne(leads());
        if (found === null) continue;
        take(name, found, way);
        break;
      }
      if (found !== null) return;
      missing.push(name);
      if ([name, ...(gene?.names ?? [])].some(isShared) || sharedByLower.has(name.toLowerCase())) leftOut.push(name);
    });
  }
  const counts = { genes: firstWay.size + missing.length, found: firstWay.size, byName: 0, byId: 0, byOtherName: 0, byCase: 0, shared: leftOut.length };
  for (const way of firstWay.values()) counts[WAYS[way]]++;
  return { geneOf, wayOf, missing, shared: leftOut, counts };
}

/**
 * The library's genes found, to their places in `genes`: names of the
 * dataset, all of them or those a result has. Two may lead to one place, and
 * one whose gene `genes` lacks has none.
 *
 * @param {ReadonlyMap<string, string>} geneOf - `matchGenes`'
 * @param {ReadonlyArray<string>} genes
 * @returns {Map<string, number>}
 */
export function placesOf(geneOf, genes) {
  const placeOf = new Map(genes.map((gene, place) => [gene, place]));
  return new Map([...geneOf].flatMap(([name, gene]) => {
    const place = placeOf.get(gene);
    return place === undefined ? [] : [[name, place]];
  }));
}
