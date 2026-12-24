/**
 * @fileoverview The steps of an enrichment's computation, each a function of
 * what it is handed: the sets or network and the columns of a run, what a
 * worker's task of a column gets, the table its answer makes, and the second
 * stage of a ranking. `enrichment-run.js` says when each runs and what is said
 * when one cannot.
 *
 * Pure (importable in Node). The code fingerprint of Enrichment covers this
 * module (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/enrichment/enrichment-steps
 */

import { placesOf } from '../../../data/library/gene-match.js';
import { networkOnGenes } from '../../../data/library/network-genes.js';
import { enrichmentColumns, listFiltersOf } from './enrichment-source.js';
import { benjaminiHochbergAdjusted } from '../stats/corrected-p-values.js';

/** @typedef {import('./enrichment-run.js').EnrichmentTable} EnrichmentTable */
/** @typedef {import('../../../data/library/network-genes.js').NetworkOnGenes} NetworkOnGenes */

/**
 * @typedef {Object} SetsOnGenes
 * @property {string[]} names
 * @property {string[]} addresses - Where each set is described ('' where the file has none)
 * @property {Int32Array} setStart - Set s has the genes `setStart[s]` to `setStart[s + 1]` of `setGene`
 * @property {Int32Array} setGene - Places in the result's gene list, each once a set
 * @property {Int32Array} listed - How many genes the file lists of each set, found or not
 */

/**
 * @param {import('../../../data/library/gene-sets.js').GeneSets} data
 * @param {ReadonlyMap<string, number>} placeOf - The file's genes found, to their places in the result's list (`gene-match.js` `placesOf`)
 * @returns {SetsOnGenes}
 */
export function setsOnGenes({ sets }, placeOf) {
  const setStart = new Int32Array(sets.length + 1);
  const places = [];
  sets.forEach((set, s) => {
    const held = new Set(set.genes.map(gene => placeOf.get(gene)));
    held.delete(undefined);
    for (const place of held) places.push(place);
    setStart[s + 1] = places.length;
  });
  return {
    names: sets.map(set => set.name), addresses: sets.map(set => set.address),
    setStart, setGene: Int32Array.from(places), listed: Int32Array.from(sets, set => set.genes.length),
  };
}

/**
 * How a file of each kind is laid over the genes of a result (`enrichment-library.js` says which kind each method reads):
 * a set as places in its gene list, names that lead to one gene of the data counted once; a network's pairs by the rule
 * Compute's activity has too.
 */
const ON_GENES = Object.freeze({ 'gene-sets': setsOnGenes, network: networkOnGenes });

/**
 * The seeds of a run: a person who sets `seed` in R before `fgsea()` gets
 * other random sets, and p-values within the error both state.
 *
 * @param {number} seed
 */
export const enrichmentSeeds = seed => ({ first: seed, second: seed + 1 });

/**
 * A library file laid over the genes of a result, and the columns a run of
 * them computes.
 *
 * @param {{
 *   source: import('./enrichment-source.js').EnrichmentSource,
 *   shown: any,
 *   options: Record<string, any>,
 *   kind: 'gene-sets'|'network',
 *   data: any,
 *   geneOf: ReadonlyMap<string, string>,
 * }} read - `shown`: the options the result is shown with, whose filters a gene list passes; `kind`: the file's; `data`: its
 *   sets or network; `geneOf`: its genes found, to their names in the data
 * @returns {{sets: SetsOnGenes|NetworkOnGenes, filters: import('./enrichment-source.js').ListFilters|import('./enrichment-source.js').ProgramLists|null, columns: import('./enrichment-source.js').EnrichmentColumn[]}}
 */
export function enrichmentReads({ source, shown, options, kind, data, geneOf }) {
  const { method } = options;
  const sets = ON_GENES[kind](data, placesOf(geneOf, source.genes), source.genes);
  const filters = method === 'ora' ? listFiltersOf(source.analysis, shown, /** @type {any} */ (options)) : null;
  const inLibrary = method === 'ora' && options.background === 'library' ? new Set(/** @type {SetsOnGenes} */ (sets).setGene) : null;
  return { sets, filters, columns: enrichmentColumns(source, options, filters, inLibrary) };
}

/** What the task of a column's first step gets, by method. */
export const FIRST_PAYLOAD = Object.freeze({
  gsea: (column, { setStart, setGene }, { minSize, maxSize, weight, draws, sampleSize }, seeds) => (
    { values: column.values, setStart, setGene, minSize, maxSize, weight, draws, sampleSize, seed: seeds.first }
  ),
  ora: (column, { setStart, setGene }, { minSize, maxSize }) => ({ state: column.state, setStart, setGene, minSize, maxSize }),
  ulm: (column, { gene, source, weight, names }, { minTargets }) => ({ values: column.values, gene, source, weight, sourceCount: names.length, minTargets }),
});

/**
 * @typedef {Object} SecondStage - The sets of one size in one column whose p-value the first draws cannot tell
 * @property {number} size
 * @property {number[]} places - Theirs in the column's table
 * @property {any} weights @property {any} sideShare - The column's, as its first step gave them
 */

/**
 * A column's table, from its first step's answer, and what its second stage has to draw.
 *
 * @param {any} answer
 * @returns {{table: EnrichmentTable, second: SecondStage[]}}
 */
export function firstTable({ _compute, refine = null, weights = null, sideShare = null, ...said }) {
  /** @type {EnrichmentTable} */
  const table = { ...said, adjusted: benjaminiHochbergAdjusted(said.p).adjustedPValues };
  if (refine === null) return { table, second: [] };
  table.refined = refine;
  table.pending = refine.includes(1) ? refine.slice() : null;
  /** @type {Map<number, number[]>} */
  const placesOf = new Map();
  refine.forEach((wanted, place) => {
    if (wanted === 1) placesOf.set(table.size[place], [...(placesOf.get(table.size[place]) ?? []), place]);
  });
  return { table, second: [...placesOf].map(([size, places]) => ({ size, places, weights, sideShare })) };
}

/** What the task of a second stage gets. @param {EnrichmentTable} table @param {SecondStage} stage @param {{sampleSize: number}} options @param {{second: number}} seeds */
export const secondPayload = (table, { size, places, weights, sideShare }, { sampleSize }, seeds) => ({
  weights, size, scores: Float64Array.from(places, place => table.es[place]), sideShares: Float64Array.from(places, place => sideShare[place]),
  sampleSize, seed: seeds.second,
});

/** A second stage's answer written into its column's table, whose adjusted p-values are taken again. @param {EnrichmentTable} table @param {number[]} places @param {{p: ArrayLike<number>, log2err: ArrayLike<number>}} answer */
export function takeSecond(table, places, { p, log2err }) {
  places.forEach((place, i) => {
    table.p[place] = p[i];
    table.log2err[place] = log2err[i];
    table.pending[place] = 0;
  });
  if (!table.pending.includes(1)) table.pending = null;
  table.adjusted = benjaminiHochbergAdjusted(table.p).adjustedPValues;
}
