/**
 * @fileoverview What Enrichment reads of a result of genes: the genes it is
 * of, and for each group what it says of each gene. Never the cells: the
 * numbers here are the result's own.
 *
 * Marker genes gives a group a column, Differential expression one contrast,
 * whose groups are its two sides, or one a comparison of a run of several (a
 * category each, a group each over the reference). Which of a group's genes are "the genes the
 * result shows" is the result's own rule (its filters and its sense of
 * higher), so a gene list is the one a person sees there. Gene programs, a
 * result of Compute (`compute/program-reads.js`), gives each program a
 * column: every gene by its score in it, no gene tested, so a program's list
 * is the genes of its highest scores.
 *
 * Pure (importable in Node). The code fingerprint of Enrichment covers this
 * module (`scripts/kept-code-fingerprints.mjs`); its words are `source-words.js`.
 *
 * @module analysis/enrichment/enrichment-source
 */

import { markersComputedOn } from '../shared/run-cells.js';
import { ContractError } from '../../../utils/errors.js';
import { markerGroupName } from '../genes-panel/expression-matrix-builder.js';
import { commonOfParts, isDirected, partsOf } from '../stats/differential-parts.js';
import { percentExpressing, rowsOfTable, sideShown } from '../stats/differential-rows.js';
import { LISTED_GENES, comparedBy, contrastWords, differentialNotes, markersNotes, partWords, programsNotes, sidesOfGroup, sidesOfProgram } from './source-words.js';

/**
 * @typedef {Object} SourceGroup - One group of a result against what it was compared with
 * @property {string} id - Of a category, the category as the data has it
 * @property {string} name - What it is called, as the result it is of shows it
 * @property {number|null} category - Its place among the categories of `EnrichmentSource.grouping`; −1 for small groups pooled, null where there is no grouping
 * @property {{category: string|null, group: string|null}|null} part - Of a run of several comparisons, the one it is
 *   (`differential-parts.js`), by its names; null for a group of marker genes and for a contrast alone
 * @property {string|null} color
 * @property {number} cells
 * @property {string} up - Where a gene of a positive score is higher ("Higher in B cells")
 * @property {string} down
 * @property {Float32Array|Float64Array} score - One a gene, NaN where it was not tested; so the others
 * @property {Float32Array|Float64Array} log2FoldChange
 * @property {ArrayLike<number>} pValue
 * @property {ArrayLike<number>} adjustedP
 * @property {(gene: number) => number} expressing - Of the cells compared, how many express the gene
 * @property {(gene: number, filters: any) => 'up'|'down'|null} listed - On which side the result shows the gene, null: filtered
 *   out; by its `ListFilters`, a program's by its `ProgramLists`
 */

/**
 * @typedef {{maxAdjP: number, minLog2FC: number, minPct: number, maxPctRef: number}} ListFilters - `minPct`: of the
 *   group (Marker genes) or of either side (Differential expression); `maxPctRef`: of the reference, 100 where the
 *   result has no such filter
 */

/** @typedef {{topGenes: number}} ProgramLists - How many genes a program's list has: those of its highest scores, or of its lowest */

/**
 * @typedef {Object} SourceRead - What a result was computed on, which an enrichment of it stands on too
 * @property {number} cells
 * @property {boolean} geneSample - On the cells genes were read for
 * @property {string} matrix - `X`, `raw` or `layer:<name>`, whatever the mapping shows by now
 * @property {string|null} modality - The MuData modality whose matrix that was
 * @property {import('../../../data/expression-transform.js').ValuesRecord|null} values - What was made of its values, null: as stored
 */

/**
 * @typedef {Object} EnrichmentSource
 * @property {'markers'|'differential'|'programs'} analysis
 * @property {string} of - What was compared, as a title says it: "leiden", "T cells vs rest"; the table of the cells the programs are the columns of
 * @property {import('../shared/dendrogram-order.js').Grouping|null} grouping - The column its groups are of, with its categories at the
 *   run; null for a contrast, whose sides are any cells, and for programs
 * @property {string|null} field - The field whose categories its groups are, or are each tested within; null for one contrast, and for programs
 * @property {string} [result] - Of programs: the id of the computed result they are, whose names now they are shown by
 * @property {string[]} genes - The genes tested, by the names shown, in the dataset's order
 * @property {SourceGroup[]} groups - Those tested
 * @property {Array<{category: string|null, group: string|null}>} notTested - The result's groups that were not, by their names (`part`)
 * @property {boolean} cells - The test took each cell as an observation, not each sample
 * @property {string|null} lists - The genes its lists are of, in words; null: of the side asked for
 * @property {boolean} directed - Its genes are higher on one side or the other; false: they differ among several groups, and no ranking has two ends
 * @property {import('../operations/gene-statistics.js').FoldChange|null} foldChange - What its change is (`stats/differential-words.js` `changeNames`); null of programs, whose genes have scores
 * @property {SourceRead} read
 * @property {string|null} notes - What the result says of its cells and genes that holds for these numbers too
 */

/** Cells with a value above 0, from a percentage of them. */
const cellsOf = (percent, cells) => (Number.isFinite(percent) ? Math.round((percent * cells) / 100) : 0);

/**
 * A Marker genes result (`genes-panel/constants.js` `MarkerStatistics` with
 * its groups): each tested group against the reference group, or the rest.
 *
 * @param {{stats: Object, metadata: Object}} result
 * @returns {EnrichmentSource}
 */
function markersSource({ stats, metadata }) {
  const all = stats.groups.reduce((sum, group) => sum + group.cellCount, 0);
  const reference = stats.groups.find(group => group.reference === true) ?? null;
  const groups = [];
  stats.groups.forEach((group, g) => {
    if (!group.tested) return;
    const others = reference === null ? all - group.cellCount : reference.cellCount;
    const score = stats.scoresByGroup[g];
    const fold = stats.log2FoldChangeByGroup[g];
    const adjustedP = stats.adjustedPValuesByGroup[g];
    const pctIn = stats.pctInByGroup[g];
    const pctRef = stats.pctRefByGroup[g];
    const name = markerGroupName(group);
    groups.push({
      id: String(group.groupName), name, category: metadata.groupCategories[g], part: null, color: group.color ?? null, cells: group.cellCount,
      ...sidesOfGroup(name),
      score, log2FoldChange: fold, pValue: stats.pValuesByGroup[g], adjustedP,
      expressing: gene => cellsOf(pctIn[gene], group.cellCount) + cellsOf(pctRef[gene], others),
      // As the marker list has it (`genes-panel/marker-selection.js` `passingGenes`): the side is the score's.
      listed: (gene, { maxAdjP, minLog2FC, minPct, maxPctRef }) => (
        adjustedP[gene] <= maxAdjP && Math.abs(fold[gene]) >= minLog2FC && pctIn[gene] >= minPct && pctRef[gene] <= maxPctRef
          ? score[gene] > 0 ? 'up' : score[gene] < 0 ? 'down' : null
          : null
      ),
    });
  });
  return {
    analysis: 'markers', of: metadata.groupBy, grouping: metadata.grouping, field: metadata.groupBy, genes: stats.genes, groups, cells: true, directed: true, lists: null,
    notTested: stats.groups.filter(group => !group.tested && group !== reference).map(group => ({ category: markerGroupName(group), group: null })),
    foldChange: metadata.foldChange,
    read: { ...markersComputedOn({ stats, metadata }), ...metadata.matrixRead, values: metadata.values },
    notes: markersNotes(comparedBy('markers', { stats, metadata }, [])),
  };
}

/**
 * A Differential expression result: one group, or one a comparison of a run
 * of several. A gene's side is its fold change's, as the volcano counts it
 * (`stats/differential-rows.js` `sideShown`). The result lists its genes best
 * first; genes of one score are ranked in the dataset's order, so they are
 * put back in it.
 *
 * @param {any} full - As it is saved (`stats/across-samples.js`)
 * @param {(gene: string) => number|undefined} placeOf - Where a gene is in the matrix tested (`DataLayer.getGenePlaces`)
 * @returns {EnrichmentSource}
 */
function differentialSource(full, placeOf) {
  const { summary, reference, byCategory = null } = full;
  const parts = partsOf(full);
  const names = full.results === undefined ? full.genes : full.results.map(row => row.gene);
  const genes = [...names].sort((a, b) => (placeOf(a) ?? Infinity) - (placeOf(b) ?? Infinity));
  const place = new Map(genes.map((gene, at) => [gene, at]));
  const comparisons = full.results !== undefined ? [{ part: null, results: full.results, summary }]
    : parts.flatMap(({ category, group, table, summary: held }) => (table === null ? [] : [{ part: { category, group }, results: rowsOfTable(table, full.genes), summary: held }]));
  const cellsCompared = ({ question, ...said }) => (question === 'groups' ? said.groupASize + said.groupBSize
    : question === 'number' ? said.cells : said.groups.reduce((sum, { cells }) => sum + cells, 0));
  return {
    analysis: 'differential', of: contrastWords({ ...summary, reference }, byCategory?.field ?? null).name, grouping: null, field: byCategory?.field ?? null, genes,
    groups: comparisons.map(({ part, results, summary: held }) => {
      const column = valueOf => {
        const values = new Float64Array(genes.length).fill(NaN);
        for (const row of results) values[place.get(row.gene)] = valueOf(row) ?? NaN;
        return values;
      };
      const [fold, adjustedP, percent] = [column(row => row.log2FoldChange), column(row => row.adjustedPValue), column(percentExpressing)];
      // A test between cells says each side's percent of its cells with a value; one of samples counts the cells of those it fit.
      const expressing = column(row => (held.replicates === null ? cellsOf(row.pctA, row.nA) + cellsOf(row.pctB, row.nB) : row.expressing));
      const contrast = contrastWords(held, null);
      const { name, up, down } = part === null ? contrast : partWords(part, contrast);
      return {
        id: name, name, category: null, part, color: null, cells: cellsCompared(held), up, down,
        score: column(row => row.score), log2FoldChange: fold, pValue: column(row => row.pValue), adjustedP,
        expressing: gene => expressing[gene] || 0,
        listed: (gene, filters) => sideShown({ adjustedP: adjustedP[gene], change: fold[gene], percent: percent[gene] || 0 }, held, filters),
      };
    }),
    notTested: parts.filter(({ table }) => table === null).map(({ category, group }) => ({ category, group })),
    cells: summary.replicates === null, directed: isDirected(full), lists: LISTED_GENES[reference === undefined ? summary.question : 'groups'],
    foldChange: summary.question === 'responses' ? { mode: 'difference', base: null, by: null } : commonOfParts(full).foldChange,
    read: { cells: cellsCompared(summary), geneSample: summary.geneSample !== null, ...summary.matrixRead, values: summary.values },
    notes: differentialNotes(comparedBy('differential', full, [])),
  };
}

/**
 * A gene's place among a program's genes by score: from the highest (0
 * first), and from the lowest; genes of one score in the dataset's order. A
 * gene of no score has the last places.
 *
 * @param {Float32Array} score
 * @returns {{fromHighest: Uint32Array, fromLowest: Uint32Array}}
 */
function placesByScore(score) {
  const scored = Uint32Array.from(score.keys()).filter(gene => Number.isFinite(score[gene]));
  const placesOf = order => {
    const places = new Uint32Array(score.length).fill(score.length);
    order.forEach((gene, place) => { places[gene] = place; });
    return places;
  };
  return {
    fromHighest: placesOf(scored.slice().sort((a, b) => score[b] - score[a] || a - b)),
    fromLowest: placesOf(scored.sort((a, b) => score[a] - score[b] || a - b)),
  };
}

/**
 * Gene programs: each a group, of which every gene has a score, above 0
 * where the gene is higher in the cells that use the program.
 *
 * @param {import('../../compute/program-reads.js').ProgramScores} result
 * @returns {EnrichmentSource}
 */
function programsSource({ id: result, of, programs, genes, scores, cells, matrix, modality, stability }) {
  // A score is no test: it has no p-value to leave a gene out by.
  const untested = new Uint8Array(genes.length);
  return {
    analysis: 'programs', result, of, grouping: null, field: null, genes,
    groups: programs.map(({ id, name }, program) => {
      const score = scores[program];
      let places = null;
      return {
        id, name, category: null, part: null, color: null, cells, ...sidesOfProgram(name),
        score, log2FoldChange: score, pValue: untested, adjustedP: untested,
        // How many cells express a gene is not known of a program: none is left out for it.
        expressing: () => Infinity,
        listed: (gene, { topGenes }) => {
          places ??= placesByScore(score);
          return score[gene] > 0 && places.fromHighest[gene] < topGenes ? 'up' : score[gene] < 0 && places.fromLowest[gene] < topGenes ? 'down' : null;
        },
      };
    }),
    notTested: [], cells: false, directed: true, lists: null, foldChange: null,
    read: { cells, geneSample: false, matrix, modality, values: null },
    notes: programsNotes(programs.length, cells, stability),
  };
}

/** The sources made, by the result they are made of: a result is never changed, and is asked of on every redraw. @type {WeakMap<Object, EnrichmentSource>} */
const sources = new WeakMap();

/** What a result is known by: the object that is the same for as long as the result is, which what an analysis hands over (`testedGenes`) is not. Programs are. */
export const resultKey = (analysis, result) => (analysis === 'markers' ? result.stats : result);

/**
 * What a result says, as Enrichment reads it.
 *
 * @param {'markers'|'differential'|'programs'} analysis
 * @param {any} result - Marker genes' `{stats, metadata}`, Differential expression's `{results, summary}`: what each saves; the
 *   programs with their scores (`ProgramScores`)
 * @param {((gene: string) => number|undefined)|null} placeOf - Where a gene is in the matrix it tested (`DataLayer.getGenePlaces`); null of programs, which hold their own order
 * @returns {EnrichmentSource}
 */
export function enrichmentSourceOf(analysis, result, placeOf) {
  const key = resultKey(analysis, result);
  let source = sources.get(key);
  if (source === undefined) {
    if (analysis === 'markers') source = markersSource(result);
    else if (analysis === 'differential') source = differentialSource(result, placeOf);
    else if (analysis === 'programs') source = programsSource(result);
    else throw new ContractError('enrichment-source-unknown', `Enrichment reads no result of "${analysis}"`);
    sources.set(key, source);
  }
  return source;
}

/**
 * The filters a gene list is made with: the result's own, with a cutoff of
 * Enrichment's in the place of its where one is given. A program's list has
 * none but its length, which Enrichment says.
 *
 * @param {'markers'|'differential'|'programs'} analysis
 * @param {any} shown - The options the result is shown with
 * @param {{maxAdjP: number|null, minLog2FC: number|null, topGenes: number}} given - Enrichment's options
 * @returns {ListFilters|ProgramLists}
 */
export function listFiltersOf(analysis, shown, given) {
  if (analysis === 'programs') return { topGenes: given.topGenes };
  return {
    maxAdjP: given.maxAdjP ?? shown.maxAdjP,
    // A change with a number is as small as the number's unit: no cutoff of its size.
    minLog2FC: shown.compare === 'number' ? 0 : given.minLog2FC ?? shown.minLog2FC,
    minPct: analysis === 'markers' ? shown.minPctIn : shown.minPct,
    maxPctRef: analysis === 'markers' ? shown.maxPctRef : 100,
  };
}

/**
 * @typedef {Object} EnrichmentColumn - One column of an enrichment: a group's ranking, or one of its gene lists
 * @property {string} id
 * @property {string} name
 * @property {number|null} category - Its group's (`SourceGroup`)
 * @property {{category: string|null, group: string|null}|null} part - Its group's
 * @property {string|null} color
 * @property {string} up - What a positive effect means in words ("Higher in B cells")
 * @property {string} down
 * @property {number} leftOut - Genes tested, but expressed in fewer cells than asked for
 * @property {Float32Array|Float64Array} values - What each gene of the result is ranked by (its score, for a list), NaN where
 *   it is in no ranking and no background
 * @property {Uint8Array|null} state - A list: 0 a gene outside the background, 1 in it, 2 in the list (null: a ranking)
 */

/**
 * The columns a run computes, from what the result says of each gene.
 *
 * A gene is ranked, or in the background, when it was tested (its score and
 * its p-value are numbers) and at least `minCells` of the cells compared
 * express it; a ranking has no place for an endless score, which a list takes.
 *
 * @param {EnrichmentSource} source
 * @param {Object} options - Enrichment's options
 * @param {ListFilters|ProgramLists|null} filters - Of a gene list
 * @param {ReadonlySet<number>|null} [inLibrary] - The genes some set has, for a background of them; null: every tested gene
 * @returns {EnrichmentColumn[]}
 */
export function enrichmentColumns(source, options, filters, inLibrary = null) {
  const { method, minCells, rankBy, direction, groups } = options;
  // A contrast has two sides, no groups to choose of.
  const contrast = source.analysis === 'differential';
  const wanted = !contrast && groups.mode === 'subset' ? new Set(groups.ids) : null;
  const columns = [];
  for (const group of source.groups) {
    if (wanted !== null && !wanted.has(group.id)) continue;
    const by = method === 'gsea' && rankBy === 'log2fc' ? group.log2FoldChange : group.score;
    let leftOut = 0;
    const used = gene => {
      if (Number.isNaN(group.score[gene]) || !Number.isFinite(group.pValue[gene])) return false;
      // An endless score (a t of cells that do not vary) has no place among a ranking's weights; a list takes its gene.
      if (method !== 'ora' && !Number.isFinite(by[gene])) return false;
      if (minCells > 0 && group.expressing(gene) < minCells) {
        leftOut++;
        return false;
      }
      return true;
    };
    const { id, name, category, part, color, up, down } = group;
    const values = by.map((value, gene) => (used(gene) && (inLibrary === null || inLibrary.has(gene)) ? value : NaN));
    if (method !== 'ora') {
      columns.push({ id, name, category, part, color, up, down, leftOut, values, state: null });
      continue;
    }
    // A contrast has a list a side, or one where no gene has a side; a group the one asked for.
    const sides = !contrast ? [direction] : source.directed ? ['up', 'down'] : ['up'];
    for (const side of sides) {
      const state = Uint8Array.from(values, (value, gene) => (Number.isNaN(value) ? 0 : group.listed(gene, filters) === side ? 2 : 1));
      const words = side === 'up' ? up : down;
      columns.push({
        id: sides.length === 1 ? id : `${id}/${side}`, name: sides.length === 1 ? name : words, category, part, color, up: words, down: words, leftOut, values, state,
      });
    }
  }
  return columns;
}

/**
 * A column of a program by what the program is called now. A name is no
 * number of it, so one given after a run is shown without another run.
 *
 * @template {EnrichmentColumn} T
 * @param {T} column
 * @param {string} name
 * @param {'up'|'down'|null} side - The side its list is of; null: a ranking
 * @returns {T}
 */
export function programColumnNamed(column, name, side) {
  const { up, down } = sidesOfProgram(name);
  return { ...column, name, up: side === 'down' ? down : up, down: side === 'up' ? up : down };
}
