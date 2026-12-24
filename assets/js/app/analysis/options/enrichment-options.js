/**
 * @fileoverview The options of Enrichment: which gene sets, or which pathways
 * and regulators, a Marker genes or a Differential expression result, or the
 * gene programs of Compute, point to.
 *
 * Context (`EnrichmentUI._getOptionsContext`):
 *   sourceWithResult  'markers' | 'differential' | 'programs' | null: the analysis
 *                     whose result came last, else the gene programs where
 *                     any are computed (what "Of" opens on)
 *   resultChoices(entry, record)  the gene programs computed, and what null
 *                     reads now
 *   resultRefusal(name)  why a name is none of them, or null
 *   groupsFor(entry, record)  the groups of the result read:
 *                     [{id, name, count, color}]
 *   geneOrganism()    what the dataset's genes look like (the library's lists)
 *
 * The numbers are read from that result (an analysis's: `takes`), never from
 * the cells: the genes it tested, their scores, fold changes and p-values. The
 * genes of a list are those the result shows as passing its own filters; a
 * cutoff given here takes the place of the result's. A program has a score a
 * gene and no test, so its list is its genes of the highest scores.
 *
 * Display options (re-drawn without testing again): sense, topSets.
 *
 * @module analysis/options/enrichment-options
 */

import { METHOD_READS } from '../enrichment/enrichment-library.js';
import { defineOptions } from './option-schema.js';

/** The largest seed: the generator takes 32 bits, and the second stage takes the seed after it. */
const MAX_SEED = 2 ** 32 - 2;

const isRanked = record => record.method === 'gsea';
const isList = record => record.method === 'ora';
/** Whether it reads the gene programs of Compute, not an analysis of the panel. */
export const enrichmentReadsPrograms = record => record.source === 'programs';
/** Whether the result read tested its genes: it has p-values, fold changes and how many cells express each. */
const isTested = record => !enrichmentReadsPrograms(record);
/** Whether the method reads a file of this kind. */
const reads = kind => record => METHOD_READS[record.method]?.kind === kind;
const readsSets = reads('gene-sets');
const readsNetwork = reads('network');

export const ENRICHMENT_OPTIONS = defineOptions({
  id: 'enrichment',
  groups: [
    { id: 'groups', title: 'Groups', tip: 'enrichment-of' },
    { id: 'genes', title: 'Genes', tip: 'enrichment-genes' },
    { id: 'test', title: 'Test', tip: 'enrichment-test' },
    { id: 'display', title: 'Display', tip: 'enrichment-plot' },
  ],
  options: [
    {
      key: 'source', kind: 'select', label: 'Of', tip: 'enrichment-of', group: 'essentials',
      means: 'the result read: Marker genes (every group a column) or Differential expression (one contrast), as the panel holds it; a run makes it first when it has none that is up to date; programs: the gene programs compute_gene_programs found (every program a column, its genes by their score in it), which are computed first by themselves',
      default: context => context?.sourceWithResult ?? 'markers',
      defaultText: 'The analysis that ran last; gene programs where neither has a result',
      choices: [
        { value: 'markers', label: 'Marker genes', stepLabel: 'Markers' },
        { value: 'differential', label: 'Differential expression', stepLabel: 'DE' },
        { value: 'programs', label: 'Gene programs', stepLabel: 'Programs' },
      ],
    },
    {
      key: 'programs', kind: 'result', label: 'Programs', tip: 'enrichment-of', group: 'essentials',
      means: 'the gene programs read, as compute_list names them (obsm/X_cnmf); null: those computed last',
      default: null, defaultText: 'The gene programs computed last',
      when: enrichmentReadsPrograms,
    },
    {
      key: 'method', kind: 'segmented', label: 'Method', tip: 'enrichment-method', group: 'essentials',
      means: 'gsea: every gene ranked, fgsea\'s multilevel test (preranked GSEA); ora: every gene passing the filters, not the top ones alone, against the background, hypergeometric (over-representation); ulm: activity of pathways or regulators from a network, decoupler\'s univariate linear model',
      default: 'gsea',
      choices: [
        { value: 'gsea', label: 'Ranked', stepLabel: 'GSEA' },
        { value: 'ora', label: 'Gene list', stepLabel: 'ORA' },
        { value: 'ulm', label: 'Activity', stepLabel: 'ULM' },
      ],
    },
    {
      key: 'geneSets', kind: 'library', accepts: 'gene-sets', label: 'Gene sets', tip: 'enrichment-sets', group: 'essentials',
      means: 'an entry of the library by its id (library_list), or your own {name, sets} (null: Hallmark of the organism the genes look to be of)',
      automatic: { human: 'hallmark-human', mouse: 'hallmark-mouse' },
      default: null,
      when: readsSets,
    },
    {
      key: 'network', kind: 'library', accepts: 'network', label: 'Network', tip: 'enrichment-sets', group: 'essentials',
      means: 'for ulm: an entry of the library by its id (library_list), or your own {name, edges} (null: PROGENy of the organism the genes look to be of)',
      automatic: { human: 'progeny-human', mouse: 'progeny-mouse' },
      default: null,
      when: readsNetwork,
    },
    {
      key: 'groups', kind: 'groups', label: 'Groups to test', stepLabel: 'Tested', tip: 'enrichment-of', group: 'groups',
      default: { mode: 'all' },
      when: record => record.source !== 'differential',
    },
    {
      key: 'rankBy', kind: 'select', label: 'Rank by', tip: 'enrichment-genes', group: 'genes',
      default: 'score',
      when: record => isRanked(record) && isTested(record),
      choices: [
        { value: 'score', label: 'Score (z or t)', stepLabel: 'Score' },
        { value: 'log2fc', label: 'log2 fold change', stepLabel: 'Log2FC' },
      ],
    },
    {
      // A contrast lists both directions, a column each.
      key: 'direction', kind: 'segmented', label: 'Genes that are', stepLabel: 'Genes', tip: 'enrichment-genes', group: 'genes',
      default: 'up',
      when: record => isList(record) && record.source !== 'differential',
      choices: [
        { value: 'up', label: 'Higher' },
        { value: 'down', label: 'Lower' },
      ],
    },
    {
      key: 'topGenes', kind: 'number', label: 'Genes of a program', stepLabel: 'Top genes', tip: 'enrichment-genes', group: 'genes',
      means: 'a program\'s list: this many of its genes, of the highest scores (direction down: of the lowest)',
      default: 100, min: 1, integer: true,
      when: record => isList(record) && enrichmentReadsPrograms(record),
    },
    {
      key: 'maxAdjP', kind: 'number', nullable: true, label: 'Max adjusted p', stepLabel: 'Max adj. p', tip: 'enrichment-genes', group: 'genes',
      means: 'null: the result\'s own filter',
      default: null, min: 0, max: 1, defaultText: 'The result\'s',
      when: record => isList(record) && isTested(record),
    },
    {
      key: 'minLog2FC', kind: 'number', nullable: true, label: 'Min |log2FC|', tip: 'enrichment-genes', group: 'genes',
      means: 'null: the result\'s own filter',
      default: null, min: 0, defaultText: 'The result\'s',
      when: record => isList(record) && isTested(record),
    },
    {
      key: 'background', kind: 'select', label: 'Background', tip: 'enrichment-genes', group: 'genes',
      default: 'tested',
      when: isList,
      choices: [
        { value: 'tested', label: 'Tested genes', stepLabel: 'Tested' },
        { value: 'library', label: 'Tested genes in a set', stepLabel: 'In a set' },
      ],
    },
    {
      key: 'minCells', kind: 'number', label: 'Min cells expressing', stepLabel: 'Min cells', tip: 'enrichment-genes', group: 'genes',
      means: 'a gene expressed in fewer of the cells compared is left out of the ranking and the background',
      default: 3, min: 0, integer: true,
      when: isTested,
    },
    {
      key: 'minSize', kind: 'number', label: 'Min genes in a set', stepLabel: 'Min size', tip: 'enrichment-test', group: 'test',
      default: 15, min: 1, integer: true,
      when: readsSets,
    },
    {
      key: 'maxSize', kind: 'number', label: 'Max genes in a set', stepLabel: 'Max size', tip: 'enrichment-test', group: 'test',
      default: 500, min: 1, integer: true,
      when: readsSets,
      check: (value, record) => (value < record.minSize ? 'Max genes in a set must not be under Min genes in a set' : null),
    },
    {
      key: 'minTargets', kind: 'number', label: 'Min target genes', stepLabel: 'Min targets', tip: 'enrichment-test', group: 'test',
      default: 5, min: 1, integer: true,
      when: readsNetwork,
    },
    {
      key: 'weight', kind: 'number', label: 'Score weight', stepLabel: 'Weight', tip: 'enrichment-test', group: 'test',
      means: 'the power a gene\'s score counts with (0: every gene the same)',
      default: 1, min: 0,
      when: isRanked,
    },
    {
      key: 'draws', kind: 'number', label: 'First draws', stepLabel: 'Draws', tip: 'enrichment-test', group: 'test',
      means: 'random gene sets a set size (fgsea nPermSimple)',
      default: 1000, min: 1, integer: true,
      when: isRanked,
    },
    {
      key: 'sampleSize', kind: 'number', label: 'Draws a level', stepLabel: 'Level draws', tip: 'enrichment-test', group: 'test',
      means: 'random sets kept a level of the second stage, an odd number (fgsea sampleSize)',
      default: 101, min: 3, integer: true,
      when: isRanked,
      check: value => (value % 2 === 1 ? null : 'Draws a level must be an odd number'),
    },
    {
      key: 'seed', kind: 'number', label: 'Random seed', stepLabel: 'Seed', tip: 'enrichment-test', group: 'test',
      default: 0, min: 0, max: MAX_SEED, integer: true,
      when: isRanked,
    },
    {
      key: 'sense', kind: 'segmented', label: 'Sets shown', tip: 'enrichment-plot', group: 'display',
      default: 'both',
      when: record => !isList(record),
      choices: [
        { value: 'both', label: 'Both' },
        { value: 'up', label: 'Higher' },
        { value: 'down', label: 'Lower' },
      ],
    },
    {
      key: 'topSets', kind: 'number', nullable: true, label: 'Sets per group', stepLabel: 'Sets shown', tip: 'enrichment-plot', group: 'display',
      default: null, min: 1, integer: true, defaultText: '3, or 10 of one group',
    },
  ],
});

/** Options that re-draw a result without testing again. */
export const ENRICHMENT_DISPLAY_KEYS = Object.freeze(['sense', 'topSets']);

/**
 * The analysis whose result a run reads (`analysis-modes.js` `takes`); null
 * for gene programs, a result of Compute.
 *
 * @param {{source: 'markers'|'differential'|'programs'}} options
 * @returns {'markers'|'differential'|null}
 */
export const enrichmentTakes = ({ source }) => (source === 'programs' ? null : source);

/** Whether a run takes the genes that result lists under its filters, not every gene it tested. */
export const enrichmentReadsLists = isList;
