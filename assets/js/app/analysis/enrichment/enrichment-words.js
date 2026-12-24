/**
 * @fileoverview What an enrichment says of itself in words: its one line and
 * the facts a person weighs it by, how it was tested, whose gene sets they
 * are and what to cite. The panel, a file's header, a figure's credit, an
 * agent's read and the history's methods text all say it from here.
 *
 * Pure (importable in Node).
 *
 * @module analysis/enrichment/enrichment-words
 */

import { fewGenesHeld } from '../../../data/gene-overlap.js';
import { fileRecord, fileWords, libraryCredit } from '../../../data/library/library-words.js';
import { formatBound, formatCount, formatCountOf, formatPercent, formatShare } from '../../../utils/format-units.js';
import { changeCaution, changeNames } from '../stats/differential-words.js';
import { testedAgainst } from './enrichment-library.js';
import { partName } from './source-words.js';

/** @typedef {import('./enrichment-table.js').Enrichment} Enrichment */

/**
 * @typedef {Object} EnrichmentLibrary - The library file a result was made with, as it keeps it
 * @property {import('../../../data/library/library-words.js').LibraryFileRecord} record - What it is, its terms, and which of its genes the data have
 * @property {string[]} credit - What travels with everything made with it, a line each (`library-words.js` `libraryCredit`)
 */

/**
 * @param {import('../../../data/library/store.js').LibraryFile} file
 * @param {import('../../../data/library/library-genes.js').LibraryGenesFound} found
 * @returns {EnrichmentLibrary}
 */
export const libraryOf = (file, found) => ({ record: fileRecord(file, found), credit: libraryCredit(file) });

/** What a column of a result is: a program where it was read from gene programs, else a group. @param {Pick<Enrichment, 'source'>} enrichment */
export const columnNoun = ({ source }) => (source.analysis === 'programs' ? 'program' : 'group');

/** How many of the library's sets some column tested. */
export const testedSets = ({ columns }) => new Set(columns.flatMap(column => Array.from(column.set))).size;

/** What was tested: "50 sets · 8 groups". */
export const testedWords = enrichment => [
  formatCountOf(testedSets(enrichment), testedAgainst(enrichment).noun), ...(enrichment.columns.length === 1 ? [] : [formatCountOf(enrichment.columns.length, columnNoun(enrichment))]),
].join(' · ');

/** The genes ranked that share a score, of all ranked: past this share the order among them is worth saying. */
const MANY_TIED = 0.01;

/** The least and the most of some counts with their noun: "120 genes" or "120 to 340 genes". */
function spanOf(counts, noun) {
  const least = counts.reduce((a, b) => Math.min(a, b));
  const most = counts.reduce((a, b) => Math.max(a, b));
  return least === most ? formatCountOf(most, noun) : `${formatCount(least)} to ${formatCountOf(most, noun)}`;
}

/** Whether the genes were ranked by the change of the result it read, or listed by it: past a cutoff of it, or by the side it says. Gene programs have none. */
const readsChange = ({ method, parameters, filters, source }) => source.analysis !== 'programs' && (method === 'gsea' ? parameters.rankBy !== 'score'
  : method === 'ora' && (filters.minLog2FC > 0 || source.analysis === 'differential'));

/**
 * What a result says of itself: its one line, and behind the line's (i) the
 * facts a person weighs it by.
 *
 * @param {Enrichment} enrichment
 * @returns {import('../shared/result-facts.js').ResultSay}
 */
export function wordsOf(enrichment) {
  const { method, columns, found, source, sets, parameters } = enrichment;
  const tested = testedSets(enrichment);
  const against = testedAgainst(enrichment);
  const { record } = enrichment.library;
  // Most of its genes missing, a library file speaks of other data than these: said on the line, not behind it.
  const few = fewGenesHeld(record.genes_found, record.genes);
  /** @type {import('../shared/result-facts.js').ResultFact[]} */
  const facts = [{ label: 'Genes found', value: `${found.text}.${found.note === null ? '' : ` ${found.note}`}`, tone: few ? 'warning' : null }];
  /** @type {(label: string, value: string, tone?: 'info'|'warning'|null) => void} */
  const add = (label, value, tone = null) => { facts.push({ label, value, tone }); };
  if (tested < sets.names.length) add('Left out', `${formatCountOf(sets.names.length - tested, against.noun)}: ${against.leftOut(parameters)} here.`);
  const each = columns.length === 1 ? '' : ' a column';
  add(method === 'ora' ? 'Background' : 'Ranked', `${spanOf(columns.map(column => column.genes), 'gene')}${each}${
    parameters.minCells > 0 && columns.some(column => column.leftOut > 0)
      ? `; ${spanOf(columns.map(column => column.leftOut), 'gene')} left out, expressed in fewer than ${formatCountOf(parameters.minCells, 'cell')}` : ''}.`);
  if (method === 'gsea') {
    const share = columns.reduce((most, column) => Math.max(most, column.tied / column.genes), 0);
    if (share >= MANY_TIED) add('Ties', `${columns.length === 1 ? '' : 'Up to '}${formatShare(share, 1)} of the genes have the score of another: their order is the dataset's.`);
    const oneSided = columns.filter(column => column.values.every(value => !(value < 0)));
    if (oneSided.length > 0) add('One side only', `No gene ranks below 0${columns.length === 1 ? '' : ` in ${oneSided.map(column => column.name).join(', ')}`}: a set can only score higher.`);
    const unknown = columns.reduce((sum, column) => sum + column.nes.reduce((count, nes) => count + (Number.isNaN(nes) ? 1 : 0), 0), 0);
    if (unknown > 0) add('No p-value', `${formatCountOf(unknown, 'score')} had too few random sets on ${unknown === 1 ? 'its' : 'their'} side: more First draws may give one.`);
  }
  const empty = method === 'ora' ? columns.filter(column => column.list === 0) : [];
  if (method === 'ora') add('Lists', `${spanOf(columns.map(column => column.list), 'gene')}${each}${source.analysis === 'programs' ? '' : ', all that pass the filters'}${empty.length === 0 ? '' : `; no gene passes in ${empty.map(column => column.name).join(', ')}`}.`);
  if (source.notTested.length > 0) add('Not tested', `${source.notTested.map(partName).join(', ')}: ${source.analysis === 'markers' ? 'too few cells in the result' : 'the result did not test them'}.`);
  if (source.notes !== null) add('The result', source.notes);
  const caution = readsChange(enrichment) ? changeCaution({ foldChange: source.foldChange, values: source.read.values }) : null;
  if (caution !== null) add(caution.label, caution.value, caution.tone);
  if (source.cells) add('Evidence', 'The result tested cells, not samples: its p-values say these genes move together, not that another donor would show it. For that, run Differential expression with replicates.', 'info');
  add(against.title, fileWords(record));
  return { text: few ? `Only ${formatShare(record.genes_found, record.genes)} of genes found` : testedWords(enrichment), facts };
}

/** What each method's paper is, by method; an over-representation is a hypergeometric test, which cites nothing. */
const METHOD_PAPERS = Object.freeze({
  gsea: [
    'Subramanian A, et al. Gene set enrichment analysis. PNAS 102, 15545-15550 (2005). https://doi.org/10.1073/pnas.0506580102',
    'Korotkevich G, et al. Fast gene set enrichment analysis. bioRxiv 060012 (2021). https://doi.org/10.1101/060012',
  ],
  ora: [],
  ulm: ['Badia-i-Mompel P, et al. decoupleR: ensemble of computational methods to infer biological activities from omics data. Bioinformatics Advances 2, vbac016 (2022). https://doi.org/10.1093/bioadv/vbac016'],
});

/** A share a person typed, written as typed. */
const AS_TYPED = Object.freeze({ figures: 6 });

/** The filters a list's genes passed, in words, a cutoff of the result's change by its name. */
function filterWords({ maxAdjP, minLog2FC, minPct, maxPctRef }, foldChange) {
  return `(${[
    `adjusted p ≤ ${formatBound(maxAdjP)}`,
    ...(minLog2FC > 0 ? [`${changeNames(foldChange).cutoff} ≥ ${formatBound(minLog2FC)}`] : []),
    ...(minPct > 0 ? [`expressed in at least ${formatPercent(minPct, AS_TYPED)}`] : []),
    ...(maxPctRef < 100 ? [`in at most ${formatPercent(maxPctRef, AS_TYPED)} of the reference`] : []),
  ].join(', ')})`;
}

/** What the lists are of: the genes that pass the filters on a side, or those of a program's highest or lowest scores. @param {Enrichment} enrichment */
function listWords({ parameters: { direction }, filters, source }) {
  if (source.analysis === 'programs') return `the ${formatCountOf(filters.topGenes, 'gene')} of the ${direction === 'up' ? 'highest' : 'lowest'} scores in each program`;
  return `${source.lists ?? `the genes ${direction === 'up' ? 'higher' : 'lower'} in each group`} ${filterWords(filters, source.foldChange)}`;
}

/** What a ranking is by. @param {Enrichment} enrichment */
const rankWords = ({ parameters: { rankBy }, source }) => (source.analysis === 'programs' ? 'score in the program' : rankBy === 'score' ? 'score' : changeNames(source.foldChange).axis);

/** Each method's test in words, with the sets it took. @type {Readonly<Record<string, (enrichment: Enrichment, taken: string) => string>>} */
const TEST_WORDS = Object.freeze({
  gsea: (enrichment, taken) => {
    const { parameters: said } = enrichment;
    return `Preranked GSEA, p-values by fgsea's multilevel test: genes ranked by ${rankWords(enrichment)}, score weight ${
      formatBound(said.weight)}, ${taken}, ${formatCount(said.draws)} first draws, ${formatCount(said.sampleSize)} draws a level, seed ${said.seed}`;
  },
  ora: (enrichment, taken) => `Over-representation of ${listWords(enrichment)} among the ${enrichment.source.analysis === 'programs' ? 'scored' : 'tested'} genes${
    enrichment.parameters.background === 'library' ? ' that some set has' : ''}, one-sided hypergeometric test, ${taken}`,
  ulm: (_, taken) => `Activity of each source by a univariate linear model of the genes' scores on its target weights (decoupler's ulm), ${taken}`,
});

/**
 * How it was tested, in one sentence or two: the test, what the genes are
 * ranked or listed by, the sets taken, the correction.
 *
 * @param {Enrichment} enrichment
 * @returns {string}
 */
export function methodWords(enrichment) {
  const { noun, taken } = testedAgainst(enrichment);
  return `${TEST_WORDS[enrichment.method](enrichment, taken(enrichment.parameters))}. Adjusted p: Benjamini-Hochberg over the ${noun}s of each ${columnNoun(enrichment)}.`;
}

/** What each source is called before what it is of. */
const READ_FROM = Object.freeze({ markers: 'Marker genes of', differential: 'Differential expression,', programs: 'Gene programs,' });

/** The result it was read from, as a person finds it: "Marker genes of leiden". */
export const readFromWords = ({ source }) => `${READ_FROM[source.analysis]} ${source.of}`;

/** What to cite for it: its method's papers and its library file's, "; " apart; null when there is nothing. */
export function citeWords({ method, library: { record: { name, version, license, citation } } }) {
  const cites = [
    ...METHOD_PAPERS[method],
    ...(citation === undefined ? [] : [`${citation} (${name}, version ${version}, ${license})`]),
  ];
  return cites.length === 0 ? null : cites.join('; ');
}

/** What a file of it says first, a line each: what it is, how it was tested, and the library's credit. */
export const fileCredit = enrichment => [`Enrichment, read from ${readFromWords(enrichment)}. ${methodWords(enrichment)}`, ...enrichment.library.credit];

/** What a figure of it says at its foot: the library file, its version and its license. */
export const figureCredit = ({ method, library: { record: { name, version, license } } }) => [
  `${testedAgainst({ method }).title}: ${name}`, ...(version === undefined ? [] : [version, license]),
].join(' · ');
