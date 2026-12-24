/**
 * @fileoverview Differential expression across samples: the run that sums
 * each sample's cells of a group (`sample-units.js`), makes the design of
 * what is compared (`sample-design.js`), reads every gene once, and fits it
 * by the test asked: limma-trend (`pseudobulk.js`), or of counts edgeR's
 * quasi-likelihood (`quasi-likelihood.js`). It compares two groups, any
 * difference among several, follows a number, over the samples or within
 * each (a unit is then a donor's cells at one value), or compares what two
 * groups differ by (or the change with a number) in one category of a field
 * with that in another; adjusted for fields of the samples; over every cell
 * in scope, or each category of a field by itself, in one pass over the
 * genes. With a reference among several groups, each other one is compared
 * with it too, in the one model of them all, and its p-values are corrected
 * within that comparison: they are what limma or edgeR give for its
 * contrast, whatever other groups there are.
 *
 * Each category is normalized, filtered and fit alone, on the analysis
 * workers: its numbers are those of a run within it. One that cannot be fit
 * says why and the others are tested. p-values are corrected within a
 * category, as such a run corrects them, and once more over the genes of
 * them all (of the one comparison, where there are several).
 *
 * @module analysis/stats/across-samples
 */

import { OperationType } from '../operations/operations.js';
import { createTaskLanes } from '../shared/concurrency-utils.js';
import { resolveRequestOwnership } from '../shared/request-ownership.js';
import { geneSampleUse, samplesRead } from '../shared/gene-sample-cells.js';
import { cellsReadFor } from '../shared/run-cells.js';
import { matrixReadOf } from '../shared/result-provenance.js';
import { runRefusal, saidRefusal } from '../shared/run-refusals.js';
import { startMemoryTracking } from '../shared/memory-tracker.js';
import { DEFAULT_P_CONVENTION } from '../shared/scanpy-names.js';
import {
  createDifferentialProgress, genesReported, requireCorrectionAndMinimum, requireDisjointGroups, UNTESTED_SENTENCES
} from './differential-run.js';
import { UNTESTED_REASONS, correctOverTables, correctedAndRanked, rowOfSamples, tableOfRows } from './differential-rows.js';
import { fitQuasiLikelihood } from './quasi-likelihood.js';
import { donorsOfSamples } from './replicate-checks.js';
import { layOutSamples } from './sample-design.js';
import { differsRefusal, refusalOfRead } from './sample-design-words.js';
import { unitLibrarySizes } from './sample-units.js';
import { sumGenesOfUnits } from './summed-genes.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { cancel, cancelled } from '../../../utils/abort.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';

/** @typedef {import('./sample-design.js').Question} Question */
/** @typedef {import('./sample-design.js').CellField} CellField */

/**
 * @typedef {{visible: boolean, page?: string, field?: string, categories?: string[]}} DifferentialScope - A highlight
 *   page, or categories of a field: every cell of them, or the visible ones alone (`visible`); neither: the visible cells
 */

/** The test of the samples, by its name: how one category's fit runs in the lanes, and what the job says meanwhile. */
const FITS = Object.freeze({
  'limma-trend': {
    saying: 'linear models',
    operation: OperationType.FIT_SAMPLES,
    fit: (run, inputOf, onGenes) => run(inputOf).then(answer => {
      onGenes(answer.genes.mean.length);
      return answer;
    }),
  },
  'quasi-likelihood': { saying: 'models of counts', operation: OperationType.FIT_SAMPLES_AS_COUNTS, fit: fitQuasiLikelihood },
});

/**
 * @typedef {Object} AcrossSamplesOptions
 * @property {Question} question
 * @property {Array<{name: string, cells: Uint32Array}>} groups - Two (A, B), several (`any`), or the cells a number is followed over;
 *   of `responses` those of the first category, then of the second: A and B in each, or of a number the cells of each
 * @property {boolean} [reference] - `any`: the first group is the one each other is compared with too
 * @property {Responses|null} [responses] - Of `responses`: whose responses the groups are
 * @property {string|null} [compared] - The field the groups are categories of (null: pages, or a number's cells)
 * @property {DifferentialScope|null} [within] - The cells the groups were kept to, for the result to say (null: every cell)
 * @property {{name: string, values: ArrayLike<number>}|null} [number] - The number followed: one a cell (NaN: none)
 * @property {CellField[]} [covariates] - The fields adjusted for
 * @property {{field: string, names: string[], codes: ArrayLike<number>}|null} [categories] - Tests each category by itself: each
 *   cell's place among the names (−1: none)
 * @property {{name: string, codes: ArrayLike<number>, categories: string[], missingCode: number, minCellsPerSample: number,
 *   filterByExpression: boolean, mayShare: Array}} replicates - The sample field; `mayShare` the fields that may say several
 *   samples are one donor's, best first (`replicate-checks.js` `sharedDonorsOf`)
 * @property {boolean} [paired] - A sample with cells in several groups, or at several values of the number, is a term of the design (`~ donor + …`)
 * @property {boolean} [keepUnpaired] - Paired, by limma-trend: samples in one group, or with one value, take part too, a donor's samples sharing one correlation
 * @property {keyof typeof FITS} [test] - `limma-trend`, or `quasi-likelihood` (counts)
 * @property {number} [change] - The smallest change tested, in log2 (counts, one coefficient, limma-trend; of several groups, in
 *   the comparisons with the reference)
 * @property {string[]|null} [geneList] - The genes reported (null: every one); the fit takes them all
 * @property {'bh'|'bonferroni'} [correction]
 * @property {import('../operations/gene-statistics.js').FoldChange} [foldChange] - Of the means of values that are not counts
 * @property {string} [matrix]
 * @property {{field: string, totals: ArrayLike<number>}|null} [cellTotals] - Library sizes: each cell's stored total over the
 *   whole transcriptome (NaN: none), summed per sample; null: each sample's counts over the genes fit
 * @property {number} [minCells] - Below it a group is flagged low n
 * @property {Function} [onProgress]
 * @property {() => boolean} [isCurrent]
 * @property {(cleanup: () => void) => void} [registerInvalidationCleanup]
 * @property {import('../../jobs/cancellable-job.js').CancellableJob|null} [job]
 */

/**
 * Two responses compared: the first less the second.
 *
 * @typedef {Object} Responses
 * @property {string} field
 * @property {[string, string]} categories
 * @property {[string, string]|null} between - The names of Group A and Group B, compared in each; null: a number is followed
 * @property {[string[]|null, string[]|null]|null} sides - Which categories each of the two is, whose names its own is made of; null: a page, or the rest
 */

/**
 * One comparison of a run that makes several: a category tested by itself,
 * or a group against the reference.
 *
 * @typedef {Object} PartResult
 * @property {string} name - The category's, or the group's
 * @property {{code: string, facts: Object}|null} refusal - Why it was not tested (`shared/run-refusals.js`)
 * @property {Object} summary - Its groups, and of one tested its replicates and the genes tested, as a run of it alone has them
 * @property {import('./differential-rows.js').DifferentialTable|null} table
 * @property {Uint8Array|null} untested - Why each gene reported is not in the table (`differential-rows.js` `UNTESTED_REASONS`, 0: it is)
 */

/**
 * A category of a run that tests each by itself; with a reference, its test
 * of any difference, and each other group against the reference.
 *
 * @typedef {PartResult & {against?: PartResult[]}} CategoryResult
 */

/**
 * Differential expression across samples. Answers one comparison
 * (`{results, summary, metadata}`), or several (`differential-parts.js`):
 *
 * - with `categories`, `{byCategory: {field}, genes, categories: CategoryResult[], summary, metadata}`;
 * - with a `reference`, `{reference, genes, table, untested, against: PartResult[], summary, metadata}`, the summary,
 *   the table and why a gene is not in it those of any difference;
 * - with both, the first with the `reference`'s name, and each category its own `against`.
 *
 * Null when the request is no longer current.
 *
 * @param {{dataLayer: Object, getComputeManager: () => Promise<Object>}} host
 * @param {AcrossSamplesOptions} options
 */
export async function testAcrossSamples({ dataLayer, getComputeManager }, options) {
  const memScope = startMemoryTracking('DE', 'acrossSamples');
  const {
    question, groups: askedGroups, reference = false, responses = null, compared = null, within = null, number = null, covariates = [], categories = null, replicates, paired = false, keepUnpaired = false, test = 'limma-trend', change = 0,
    geneList = null, correction = 'bh', foldChange = { mode: 'stored', base: null, by: null }, matrix = 'mapped', cellTotals = null, minCells = 10,
    onProgress, job = null
  } = options;
  const signal = job?.signal ?? null;
  const { isCurrent, registerInvalidationCleanup } = resolveRequestOwnership(options, 'Differential expression');
  const pointCount = dataLayer?.state?.pointCount;
  requireDisjointGroups(askedGroups, pointCount);
  requireCorrectionAndMinimum(correction, minCells);
  requireQuestion({ question, groups: askedGroups, reference, responses, categories, number, paired, keepUnpaired, test, change });

  // Genes are read for a sample of the open cells (`genes`): each group is its cells among them, and the result says so.
  const geneSample = await dataLayer.geneCellsOf(matrix);
  const groups = askedGroups.map(group => ({ ...group, cells: cellsReadFor(group.cells, geneSample) }));
  const names = { replicates: replicates.name, minCells: replicates.minCellsPerSample, groups: groups.map(group => group.name), compared: number?.name ?? compared, asked: [...(number === null ? [] : [number]), ...covariates].map(({ name }) => name) };
  const laidOut = of => layOutSamples({
    question, groups: of.map(group => group.cells), samples: replicates,
    categories: categories === null ? null : { codes: categories.codes, count: categories.names.length },
    number, covariates, paired, keepUnpaired, reference, pointCount, minCellsPerSample: replicates.minCellsPerSample
  });
  const read = laidOut(groups);
  const { units, designs, differs } = read;
  if (differs !== null) {
    const { code, facts } = differsRefusal(differs, replicates.categories[differs.sample]);
    throw runRefusal(code, facts);
  }
  // Fewer cells may leave samples out, which are other samples than the groups': what the run has is counted against every open cell of theirs.
  const every = groups.every((group, at) => group.cells.length === askedGroups[at].cells.length) ? read : laidOut(askedGroups);
  const samplesOf = designs.map((_, category) => samplesRead(read, every, replicates.categories, category));
  /** The groups' cells read, of their open ones: of a category, or of all. */
  const cellsRead = (category = null) => groups.map(({ name, cells }, at) => (category === null ? { name, used: cells.length, of: askedGroups[at].cells.length }
    : { name, used: units.groups[category][at].cells, of: every.units.groups[category][at].cells }));
  const refusals = designs.map((_, category) => refusalOfRead({ read, open: every }, names, geneSample, category));
  /** What the run ends with where nothing can be tested: why, of the one comparison, or of the first category. */
  const refusedAll = why => (categories === null ? runRefusal(why.code, why.facts) : runRefusal('samples-no-category', { field: categories.field, name: categories.names[0], why }));
  if (refusals.every(refusal => refusal !== null)) throw refusedAll(refusals[0]);

  const holdsCounts = dataLayer.matrixHoldsCounts(matrix);
  const unitLibraries = !holdsCounts || cellTotals === null ? null : unitLibrarySizes(units, cellTotals.totals);
  const matrixLabel = dataLayer.resolveExpressionMatrix(matrix).label;
  if (change > 0 && !holdsCounts) throw runRefusal('samples-change-counts', { matrix: matrixLabel });
  if (question === 'responses' && !holdsCounts) throw runRefusal('samples-responses-counts', { matrix: matrixLabel });
  if (test === 'quasi-likelihood' && !holdsCounts) throw runRefusal('samples-quasi-likelihood-counts', { matrix: matrixLabel });
  const allGenes = await dataLayer.getGeneKeys(matrix);
  const genes = genesReported(allGenes, geneList, matrixLabel);
  const stale = () => {
    progress?.stop();
    memScope.end({ stale: true });
    return null;
  };
  /** @type {ReturnType<typeof createDifferentialProgress>|null} */
  let progress = null;
  if (!isCurrent()) return stale();

  const startTime = performance.now();
  progress = createDifferentialProgress({ total: allGenes.length, onProgress, isCurrent, job });
  const cellCount = groups.reduce((sum, group) => sum + group.cells.length, 0);
  job?.setPlan(
    `${formatCountOf(allGenes.length, 'gene')} in ${question === 'groups' ? groups.map(group => `${group.name} (${formatCountOf(group.cells.length, 'cell')})`).join(' vs ') : formatCountOf(cellCount, 'cell')}, ` +
    `${formatCountOf(new Set(units.unitSample).size, 'sample')}${categories === null ? '' : `, each of ${formatCountOf(categories.names.length, 'category', 'categories')} of ${categories.field}`}`
  );
  progress.start();
  // Ends the run's reads at once when the request stops being current.
  const invalidated = new AbortController();
  if (registerInvalidationCleanup !== undefined) {
    let claimed = false;
    registerInvalidationCleanup(() => {
      if (claimed) return;
      claimed = true;
      progress?.stop();
      cancel(invalidated, 'superseded', 'The analysis request is no longer current.');
    });
  }

  try {
    const computeManager = await getComputeManager();
    if (!isCurrent()) return stale();
    const backend = computeManager.selectBackend(FITS[test].operation);
    const poolSize = backend === 'worker' ? computeManager.getStatus().worker.stats.poolSize : 1;
    const summed = await sumGenesOfUnits({
      dataLayer, computeManager, backend, poolSize, genes: allGenes, matrix, units, job, signal, stop: invalidated.signal, isCurrent, onGenes: genes => progress?.itemComplete(genes)
    });
    if (summed === null || !isCurrent()) return stale();

    job?.step(categories === null ? `Fitting the samples' ${FITS[test].saying}` : `Fitting each category of ${categories.field}: ${FITS[test].saying}`);
    const fitsInAll = allGenes.length * designs.filter(({ design }) => design !== null).length;
    let fitted = 0;
    const onGenes = genes => {
      fitted += genes;
      job?.items(Math.floor(fitted), fitsInAll, 'fits');
    };
    onGenes(0);
    const fits = await fitEach({
      computeManager, backend, poolSize, signal, units, designs, sums: summed.sums, test, isCurrent, onGenes,
      input: { geneCount: allGenes.length, groupCount: groups.length, question, counts: holdsCounts, minCellsPerSample: replicates.minCellsPerSample, filterByExpression: replicates.filterByExpression, foldChange, change },
      unitLibraries
    });
    if (fits === null || !isCurrent()) return stale();
    progress.nextPhase();

    const run = {
      responses, compared, within, minCells, method: 'pseudobulk', pConvention: DEFAULT_P_CONVENTION, correction, matrix, matrixLabel, matrixRead: matrixReadOf(dataLayer, matrix), counts: holdsCounts,
      number: number?.name ?? null,
      // The matrix's raw counts or stored values, said by the fit's model.
      values: null,
      // The samples are the donors, or say whose they are (`replicates.sharedDonors`).
      donors: null
    };
    const shared = donorsOfSamples({ question, reference, cellsOfGroups: () => groups.map(group => group.cells), replicates, units, number, covariates, pointCount });
    const placeOfGene = new Map(allGenes.map((gene, place) => [gene, place]));
    const placeOf = new Map(genes.map((gene, place) => [gene, place]));
    /** What is said of the groups `of` (their places) compared by `asked`: `held`, the cells of each (`cellsRead`). */
    const comparisonSaid = (asked, of, held) => ({
      question: asked,
      ...run,
      foldChange: holdsCounts ? { mode: 'log2cpm', base: null, by: null } : asked === 'groups' ? foldChange : { mode: 'difference', base: null, by: null },
      ...groupsSaid(asked, of.map(group => ({ name: held[group].name, cells: held[group].used }))),
      // The cells genes are read for, and each group's share of them.
      geneSample: geneSampleUse(geneSample, of.map(group => held[group])),
    });
    /**
     * A category's test, or of a group (`against`) its comparison with the reference in the same fit.
     * @param {number} category
     * @param {number|null} [against]
     * @returns {{refusal: {code: string, facts: Object}|null, summary: Object, ranked: Object[]|null, untested: Uint8Array|null}}
     */
    const testOf = (category, against = null) => {
      const { design } = designs[category];
      const told = units.groups[category];
      const asked = against === null ? question : 'groups';
      const of = against === null ? groups.map((_, group) => group) : [against, 0];
      const samples = {
        ...comparisonSaid(asked, of, cellsRead(category)),
        ...(against === null ? {} : { sides: of.map(group => [groups[group].name]) }),
        lowN: of.flatMap(group => (told[group].cells < minCells ? [groups[group].name] : [])),
      };
      if (design === null) return { refusal: refusals[category], summary: samples, ranked: null, untested: null };
      const fit = fits[category];
      if (fit.refusal !== null) return { refusal: { code: fit.refusal.code, facts: fit.refusal.facts }, summary: samples, ranked: null, untested: null };
      const compared = against === null ? null : fit.against.find(({ group }) => group === against) ?? null;
      if (against !== null && compared === null) return { refusal: refusalOfRead({ read, open: every }, names, geneSample, category, of), summary: samples, ranked: null, untested: null };
      let genesWithUnmeasuredSamples = 0;
      const reasons = new Uint8Array(genes.length);
      const rows = genes.map((gene, place) => {
        const at = placeOfGene.get(gene);
        // A unit with too few cells with a value of this gene (a modality that did not measure them) is missing from its fit.
        if (fit.genes.missingUnits[at] > 0) genesWithUnmeasuredSamples += 1;
        const { untested, ...row } = rowOfSamples(gene, fit.genes, at, asked, compared);
        if (untested === null) return row;
        reasons[place] = UNTESTED_REASONS.indexOf(untested);
        return { ...row, error: UNTESTED_SENTENCES[untested](row) };
      });
      const { results, testedCount, untestableCount } = correctedAndRanked(rows, correction);
      return {
        refusal: null,
        ranked: results,
        untested: reasons,
        summary: {
          ...samples,
          // The multiple-testing family, and the genes that never produced a p-value.
          genesTested: testedCount,
          genesUntestable: untestableCount,
          replicates: {
            field: replicates.name,
            // By group, in the groups' order: the samples tested; of how many with every open cell read, and which were
            // not read; and those too small, however many of their cells are read.
            samples: of.map(group => design.samples[group]),
            samplesOf: of.map(group => samplesOf[category][group].of),
            samplesUnread: of.map(group => samplesOf[category][group].unread),
            ...(units.atValues === undefined ? {} : { unreadAt: of.map(group => samplesOf[category][group].at) }),
            smallSamples: of.map(group => every.units.groups[category][group].smallUnits),
            cellsInSmallSamples: of.reduce((sum, group) => sum + every.units.groups[category][group].cellsInSmallUnits, 0),
            cellsLeftOut: of.reduce((sum, group) => sum + told[group].withoutSample, 0),
            minCellsPerSample: replicates.minCellsPerSample,
            genesWithUnmeasuredSamples,
            // The samples a paired test compares with themselves, counted unpaired too, so the result says that one is possible. A number
            // that differs within a sample is followed by no other.
            samplesInBoth: question === 'number' ? design.pairs : samplesInSeveral(units, category, of),
            paired,
            test,
            change: asked === 'any' ? 0 : change,
            // The design's own: of a comparison with the reference, that of every group in its model.
            pairs: design.pairs,
            kept: design.kept,
            asked: covariates.map(({ name }) => name),
            adjusted: design.adjusted,
            saysNothing: design.saysNothing,
            withoutValue: design.withoutValue,
            unpaired: design.unpaired,
            // Of two responses: the donors compared with themselves, those with a term, and by name those left out.
            donors: design.donors === null ? null : { ...design.donors, leftOut: design.donors.leftOut.map(sample => replicates.categories[sample]) },
            compared: against === null ? design.comparedGroups : [0, 1],
            // The other groups in the model; of two groups there is none to have, and theirs is a comparison of two.
            ...(against === null || groups.length === 2 ? {} : { beside: design.comparedGroups.filter(group => !of.includes(group)).map(group => groups[group].name) }),
            sharedDonors: shared,
            model: {
              ...fit.model,
              ...(against === null || fit.model.medianLibrarySizes === null ? {} : { medianLibrarySizes: of.map(group => fit.model.medianLibrarySizes[group]) }),
              ...(against === null ? {} : { tested: 1, change }),
              libraryField: fit.model.libraries === 'stored totals' ? cellTotals.field : null
            }
          }
        }
      };
    };
    const heldOf = ({ refusal, summary, ranked, untested }, asked) => ({ refusal, summary, table: ranked === null ? null : tableOfRows(ranked, placeOf, asked), untested });
    /** Each group but the reference compared with it, in a category; nothing where there is none. */
    const againstOf = category => (!reference ? {} : {
      against: groups.slice(1).map(({ name }, at) => ({ name, ...heldOf(testOf(category, at + 1), 'groups') }))
    });

    const metadata = { tuning: summed.tuning };
    const finished = (summary, count) => {
      const duration = performance.now() - startTime;
      progress?.stop();
      memScope.end({ genes: count, durationMs: Math.round(duration) });
      return { ...summary, duration };
    };
    if (categories === null) {
      const { refusal, summary, ranked, untested } = testOf(0);
      if (refusal !== null) throw refusedAll(refusal);
      if (summary.genesTested === 0) throw runRefusal('analysis-no-gene-tested', { samples: true });
      const said = finished(summary, ranked.length);
      return reference
        ? { reference: groups[0].name, genes: [...genes], table: tableOfRows(ranked, placeOf, question), untested, ...againstOf(0), summary: said, metadata }
        : { results: ranked, summary: said, metadata };
    }
    const tested = categories.names.map((name, category) => ({ name, ...heldOf(testOf(category), question), ...againstOf(category) }));
    const tablesOf = parts => parts.flatMap(({ table }) => (table === null ? [] : [table]));
    const tables = tablesOf(tested);
    const summary = {
      ...comparisonSaid(question, groups.map((_, group) => group), cellsRead()),
      lowN: [],
      genesTested: tables.reduce((sum, table) => sum + table.gene.length, 0),
      replicates: { field: replicates.name, minCellsPerSample: replicates.minCellsPerSample, paired, keepUnpaired, test, change, asked: covariates.map(({ name }) => name), sharedDonors: shared }
    };
    if (tables.length === 0) throw refusedAll(tested[0].refusal);
    if (summary.genesTested === 0) throw runRefusal('analysis-no-gene-tested', { samples: true });
    correctOverTables(tables, correction);
    if (reference) groups.slice(1).forEach((_, at) => correctOverTables(tablesOf(tested.map(({ against }) => against[at])), correction));
    return {
      byCategory: { field: categories.field },
      ...(reference ? { reference: groups[0].name } : {}),
      genes: [...genes],
      categories: tested,
      summary: finished(summary, summary.genesTested),
      metadata
    };
  } catch (error) {
    if (!isCurrent()) return stale();
    progress?.stop();
    memScope.end({ error: error.message });
    throw saidRefusal(error);
  }
}

/** Throw unless the question has the groups, the number and the options it takes. */
function requireQuestion({ question, groups, reference, responses, categories, number, paired, keepUnpaired, test, change }) {
  const fits = question === 'groups' ? groups.length === 2 && number === null
    : question === 'any' ? groups.length >= 2 && number === null
      : question === 'number' ? groups.length === 1 && number !== null
        : question === 'responses' && responses !== null && categories === null && !paired && groups.length === (number === null ? 4 : 2) && (responses.between === null) === (number !== null) && test === 'quasi-likelihood';
  if (!fits) throw new ContractError('samples-question', 'A test across samples compares two groups, several groups, or two groups or a number in two categories (by the quasi-likelihood), or follows a number in one group');
  if (reference && question !== 'any') throw new ContractError('samples-reference', 'Several groups are compared with a reference; two are each other\'s');
  if (typeof paired !== 'boolean') throw new ContractError('de-paired-flag', 'Differential expression paired must be true or false');
  if (keepUnpaired && !(paired && test === 'limma-trend')) throw new ContractError('samples-keep-unpaired', 'Samples in one group, or with one value of the number, are kept beside pairs, by limma-trend');
  if (!Object.hasOwn(FITS, test)) throw new ContractError('samples-test', `The samples are tested by ${Object.keys(FITS).join(' or ')}`);
  if (!Number.isFinite(change) || change < 0 || (change > 0 && ((question === 'any' && !reference) || test !== 'limma-trend'))) {
    throw new ContractError('samples-change', 'A smallest change is at least 0, and tested by limma-trend of one coefficient (two groups, a group against the reference, or a number)');
  }
}

/** What a comparison says of its groups: two by name, several and those of two responses as a list; of a number, its cells. */
function groupsSaid(question, groups) {
  if (question === 'groups') {
    const [a, b] = groups;
    return { groupAName: a.name, groupBName: b.name, groupASize: a.cells, groupBSize: b.cells };
  }
  return question === 'number' ? { cells: groups[0].cells } : { groups };
}

/** The samples of a category with a unit in more than one of the groups `of`. */
function samplesInSeveral({ unitSample, unitGroup, firstUnit }, category, of) {
  const groupsOf = new Map();
  for (let unit = firstUnit[category]; unit < firstUnit[category + 1]; unit++) {
    if (of.includes(unitGroup[unit])) groupsOf.set(unitSample[unit], (groupsOf.get(unitSample[unit]) ?? 0) + 1);
  }
  return [...groupsOf.values()].filter(count => count >= 2).length;
}

/**
 * Each category's fit, its tasks on as many workers as there are: one's sums
 * are laid out when a worker is free for it. A category whose samples cannot
 * be fit holds the refusal; any other failure is the run's.
 *
 * @returns {Promise<Array<{genes: Object, model: Object, refusal: null}|{refusal: KernelRefusal}|null>|null>} By category
 */
async function fitEach({ computeManager, backend, poolSize, signal, units, designs, sums, test, input, unitLibraries, isCurrent, onGenes }) {
  const inLane = createTaskLanes(poolSize);
  const { operation, fit } = FITS[test];
  let failed = false;
  /** A task of a category, its payload made when a worker is free; none starts once the run failed or is no longer current. */
  const taskOf = category => payload => inLane(category, async () => {
    if (failed || !isCurrent()) throw cancelled('superseded', 'The test across samples has ended.');
    try {
      const { _compute, ...answer } = await computeManager.execute(operation, payload(), { backend, transfer: true, signal });
      return answer;
    } catch (error) {
      // Said before the lane is free: a refusal is its category's alone, any other failure the run's.
      failed ||= !(error instanceof KernelRefusal);
      throw error;
    }
  });
  try {
    return await Promise.all(designs.map(async ({ design }, category) => {
      if (design === null) return null;
      const [first, end] = [units.firstUnit[category], units.firstUnit[category + 1]];
      const { fitUnits, matrix, columns, tested, against, blocks, changes } = design;
      const inputOf = () => ({
        ...input,
        ...sums.ofUnits(first, end),
        unitGroup: units.unitGroup.slice(first, end),
        design: { fitUnits: fitUnits.map(unit => unit - first), matrix: matrix.slice(), columns, tested, against, blocks: blocks === null ? null : blocks.slice(), changes: structuredClone(changes) },
        unitLibraries: unitLibraries === null ? null : unitLibraries.slice(first, end)
      });
      let done = 0;
      const told = genes => {
        done += genes;
        onGenes(genes);
      };
      try {
        return { ...await fit(taskOf(category), inputOf, told), refusal: null };
      } catch (error) {
        if (!(error instanceof KernelRefusal)) throw error;
        // What is left of its genes is not fit.
        onGenes(input.geneCount - done);
        return { refusal: error };
      }
    }));
  } catch (error) {
    failed = true;
    if (!isCurrent()) return null;
    throw error;
  }
}
