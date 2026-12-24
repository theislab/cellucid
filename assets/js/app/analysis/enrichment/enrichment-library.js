/**
 * @fileoverview What Enrichment tests a result's genes against: the sets of a
 * file of gene sets, or the sources (pathways, regulators) of a network. Each
 * kind of file is declared once here, with the option that names it and its
 * words, and so is which of them each method reads; the form, the run, the
 * tables, the words and the record ask `testedAgainst`. How a file of each
 * kind is laid over the genes of a result decides its numbers:
 * `enrichment-steps.js`.
 *
 * Pure (importable in Node).
 *
 * @module analysis/enrichment/enrichment-library
 */

import { formatCount, formatCountOf } from '../../../utils/format-units.js';

/**
 * @typedef {Object} TestedKind - A kind of library file as Enrichment reads it
 * @property {'gene-sets'|'network'} kind - `data/library/kinds.js` `LIBRARY_KINDS`
 * @property {string} option - The option that names the file (`options/enrichment-options.js`)
 * @property {string} recordKey - What `uns['enrichment']` holds the file under
 * @property {string} title - What stands before the file's name
 * @property {string} noun - What one thing it holds is called: "50 sets"
 * @property {string} heading - The same over the column of their names
 * @property {string} genesHeading - What stands over how many of its genes the data have
 * @property {(data: any) => string[]} genesOf - Every gene the file names, to be found among the data's
 * @property {(parameters: Record<string, any>) => string} taken - Those the size options take, in words
 * @property {(parameters: Record<string, any>) => string} leftOut - The size of those they leave out
 * @property {(parameters: Record<string, any>, largest: number) => [string, string]} none - That there is none of that
 *   size, and what to change; `largest`: the size of the largest there is
 */

/** @type {TestedKind} */
const GENE_SETS = Object.freeze({
  kind: 'gene-sets', option: 'geneSets', recordKey: 'gene_sets', title: 'Gene sets', noun: 'set', heading: 'Set', genesHeading: 'Genes',
  genesOf: ({ sets }) => sets.flatMap(set => set.genes),
  taken: parameters => `sets of ${sizeRange(parameters)}`,
  leftOut: parameters => `not ${sizeRange(parameters)}`,
  none: (parameters, largest) => [`No set has ${sizeRange(parameters)} here`, largest < parameters.minSize ? 'lower Min genes in a set' : 'change Min and Max genes in a set'],
});

/** @type {TestedKind} */
const NETWORK = Object.freeze({
  kind: 'network', option: 'network', recordKey: 'network', title: 'Network', noun: 'source', heading: 'Source', genesHeading: 'Targets',
  genesOf: ({ target }) => target,
  taken: ({ minTargets }) => `at least ${formatCountOf(minTargets, 'target gene')}`,
  leftOut: ({ minTargets }) => `under ${formatCountOf(minTargets, 'target gene')}`,
  none: ({ minTargets }) => [`No pathway or regulator has ${formatCountOf(minTargets, 'target gene')} here`, 'lower Min target genes'],
});

/** The kind of file each method reads. @type {Readonly<Record<string, TestedKind>>} */
export const METHOD_READS = Object.freeze({ gsea: GENE_SETS, ora: GENE_SETS, ulm: NETWORK });

/** What a method, or a result of one, tests the genes against. @param {Record<string, any>} of - Its `method` */
export const testedAgainst = ({ method }) => METHOD_READS[method];

/** The sizes of set that are tested: "15 to 500 genes". @param {Record<string, any>} parameters */
function sizeRange({ minSize, maxSize }) {
  return `${formatCount(minSize)} to ${formatCountOf(maxSize, 'gene')}`;
}
