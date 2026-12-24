/**
 * @fileoverview Differential expression across samples by edgeR's
 * quasi-likelihood: each gene's summed counts, a sample an observation, fit
 * as counts by a negative-binomial model on the design `sample-design.js`
 * answers, and what is compared tested by the F of its last columns
 * (`numerics/linear-models/edger-ql.js`: `estimateDisp`, then `glmQLFit` and
 * `glmQLFTest` as edgeR 3 has them, robust; Chen, Lun & Smyth 2016,
 * F1000Research 5:1438).
 *
 * The samples are normalized, the genes filtered and what is shown of them
 * made as before limma-trend (`pseudobulk.js` `samplesToFit`). A gene needs
 * every sample: a sum over too few measured cells is not a count of that
 * sample, and the model takes no missing one.
 *
 * Unlike limma-trend's, whose observations are log-CPM, a sample's few
 * counts weigh as little as they tell, so the groups' samples may be of very
 * different depths. It costs far more: every gene is fit over a grid of
 * dispersions. So a fit is five steps (`QUASI_LIKELIHOOD_STEPS`), two of
 * them over the genes one by one, and `fitQuasiLikelihood` runs those in
 * tasks of `GENES_A_TASK` on as many workers as there are. A task answers
 * the numbers the whole would, whatever its genes and its worker.
 *
 * Of one tested column (two groups, a number, two responses) the statistic
 * is the root of its F with the sign of the change, a t's place in every
 * ranking; of several, the F. With a reference among several groups, each
 * other one is compared with it too: its column tested alone, on the
 * dispersions of the one model (`glmQLFTest` of one coefficient), so its
 * genes are fit once more without that column.
 *
 * Two responses are tested by this alone. A log-CPM holds a prior count, so
 * the same change is a smaller one where a gene is low; two categories of
 * cells express most genes at different levels, and limma-trend finds
 * differences in genes that respond alike (developer doc 37,
 * `analysis-responses-counts`). The change in each category is a coefficient
 * of a fit of counts too (`sample-design.js` `changes`), at the test's
 * dispersion.
 *
 * @module analysis/stats/quasi-likelihood
 */

import { LIMMA_REFUSALS } from '../../../numerics/linear-models/limma.js';
import { limmaTrendWorkLength } from '../../../numerics/linear-models/limma-trend.js';
import {
  QL_ROW, QL_VALUE, qlChanges, qlFits, qlFitsRows, qlMomentLength, qlPrepare, qlProfiles, qlProfilesAt, qlRangeScratchLength, qlRowAt, qlStateLength, qlTest,
  qlTrend, qlValueAt, qlWholeScratchLength
} from '../../../numerics/linear-models/edger-ql.js';
import { columnLast } from '../../../numerics/linear-models/design.js';
import { ascendingOrderScratch } from '../../../numerics/numeric-order.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { comparisonGenes, modelOfFit, samplesToFit, spreadOf, writeTests } from './pseudobulk.js';

/** The genes of a task over genes: tens of milliseconds of fits, many times what sending it takes. */
const GENES_A_TASK = 256;

/**
 * The samples a fit is on, as every step takes them.
 *
 * @typedef {Object} FitOfCounts
 * @property {Float64Array} libraries - Each sample's library size
 * @property {Float64Array} factors - Each sample's TMM factor
 * @property {{matrix: Float64Array, columns: number, tested: number}} design - The run's, or with the column of one group last, tested alone
 * @property {{matrix: Float64Array, columns: number, tested: number}|null} changes - Of the run's: `sample-design.js` `SampleDesign`
 */

/**
 * What a fit takes on one thread: each gene is fit some 25 times, over its
 * samples and the columns' factor. As measured with as many genes as an
 * atlas has (developer doc 40, "A term for each donor").
 *
 * @param {{genes: number, samples: number, columns: number}} fit
 * @returns {number} Milliseconds
 */
export const quasiLikelihoodMs = ({ genes, samples, columns }) => genes * (0.8 + 0.09 * samples + 4.7e-6 * columns ** 3);

/**
 * The state of the numerics for the rows of `counts`, its libraries,
 * designs and the rows its trend is of laid out.
 *
 * @param {Float64Array} counts - genes × samples
 * @param {FitOfCounts} fit
 */
function stateOf(counts, { libraries, factors, design: { matrix, columns, tested } }) {
  const samples = libraries.length;
  const rows = counts.length / samples;
  const state = new Float64Array(qlStateLength(rows, samples, columns, tested));
  const whole = new Float64Array(qlWholeScratchLength(rows, samples, columns));
  const trendRows = qlPrepare(counts, rows, samples, libraries, factors, matrix, columns, tested, state, whole);
  const row = name => state.subarray(qlRowAt(name, rows), qlRowAt(name, rows) + rows);
  return { rows, samples, columns, tested, state, whole, trendRows, row, value: name => state[qlValueAt(name, rows, tested)] };
}

/** The profile likelihoods of a state's trend rows, 21 a row. */
const profilesOf = ({ rows, samples, columns, tested, state, trendRows }) => state.subarray(
  qlProfilesAt(rows, samples, columns, tested, 0), qlProfilesAt(rows, samples, columns, tested, trendRows)
);

/** The state's rows a gene's fits write, one after the other. */
const fittedRows = ({ rows, tested, state }) => qlFitsRows(tested).map(name => state.subarray(qlRowAt(name, rows), qlRowAt(name, rows) + rows));

/** Scratch of the two steps that sort. */
function orderScratch(rows) {
  const { order, keys } = ascendingOrderScratch(rows);
  return [new Uint32Array(order), new Uint32Array(keys)];
}

/** Of two responses, each gene's change in the first category and in the second. */
function changesOf(counts, { changes, ...fit }, dispersion) {
  const held = stateOf(counts, { ...fit, design: changes });
  const { rows, samples, columns, tested, state, row } = held;
  row(QL_ROW.dispersion).set(dispersion);
  qlChanges(counts, rows, samples, columns, tested, 0, rows, state, new Float64Array(qlRangeScratchLength(samples, columns)));
  return Array.from({ length: tested }, (_, category) => row(QL_ROW.logFC + category).slice());
}

/** The five steps of a fit, each a task: what one answers the next take. */
export const QUASI_LIKELIHOOD_STEPS = Object.freeze({
  /** The samples normalized, the genes chosen, and their counts. */
  start({ input }) {
    const { geneCount, sums, unitGroup, design: { fitUnits, columns } } = input;
    const { values: _values, ...samples } = samplesToFit(input, new Float64Array(limmaTrendWorkLength(geneCount, fitUnits.length, columns)), { complete: true });
    const { fitGenes, libraries, factors } = samples;
    const counts = new Float64Array(fitGenes.length * fitUnits.length);
    fitGenes.forEach((gene, row) => fitUnits.forEach((unit, k) => { counts[row * fitUnits.length + k] = sums[gene * unitGroup.length + unit]; }));
    return { samples, counts, libraries: libraries.slice(), factors: factors.slice() };
  },

  /** Over a task's genes: the likelihoods the dispersions are estimated from. */
  profiles({ counts, fit }) {
    const held = stateOf(counts, fit);
    const { rows, samples, columns, tested, state, trendRows } = held;
    qlProfiles(counts, rows, samples, columns, tested, 0, trendRows, state, new Float64Array(qlRangeScratchLength(samples, columns)));
    return { profiles: profilesOf(held).slice() };
  },

  /** Over every gene: the dispersions, along their trend with the mean. */
  trend({ counts, fit, profiles }) {
    const held = stateOf(counts, fit);
    const { rows, samples, columns, tested, state, whole, row, value } = held;
    profilesOf(held).set(profiles);
    qlTrend(counts, rows, samples, columns, tested, state, whole, ...orderScratch(rows));
    return { logCpm: row(QL_ROW.logCPM).slice(), dispersion: row(QL_ROW.dispersion).slice(), commonDispersion: value(QL_VALUE.commonDispersion) };
  },

  /** Over a task's genes: each one's fits at its dispersion. */
  fits({ counts, fit, dispersion }) {
    const held = stateOf(counts, fit);
    const { rows, samples, columns, tested, state, row } = held;
    row(QL_ROW.dispersion).set(dispersion);
    qlFits(counts, rows, samples, columns, tested, 0, rows, state, new Float64Array(qlRangeScratchLength(samples, columns)));
    return { fitted: [...fittedRows(held).map(values => values.slice()), ...(fit.changes === null ? [] : changesOf(counts, fit, dispersion))] };
  },

  /**
   * Over every gene: the quasi-dispersions moderated, each gene tested, and
   * what is said of them all; of one group against the reference (`group`),
   * its numbers alone.
   */
  test({ input, samples, counts, fit, logCpm, dispersion, commonDispersion, fitted, group = null }) {
    const held = stateOf(counts, fit);
    const { rows, columns, tested, state, whole, row, value } = held;
    row(QL_ROW.logCPM).set(logCpm);
    row(QL_ROW.dispersion).set(dispersion);
    fittedRows(held).forEach((values, at) => values.set(fitted[at]));
    qlTest(counts, rows, held.samples, columns, tested, state, whole, new Float64Array(qlMomentLength(rows)), ...orderScratch(rows));
    // Where every gene's samples lie on its fit there is no quasi-dispersion to moderate by, and no gene has a p.
    if (!row(QL_ROW.pValue).some(Number.isFinite)) throw new KernelRefusal(LIMMA_REFUSALS.noPriorVariance);
    const question = group === null ? input.question : 'groups';
    const genes = group === null ? samples.genes : comparisonGenes(group, input.geneCount);
    if (question === 'responses') {
      const changes = fitted.slice(-2);
      genes.changeByCategory = new Float64Array(2 * genes.pValue.length).fill(NaN);
      samples.fitGenes.forEach((gene, at) => changes.forEach((values, category) => { genes.changeByCategory[2 * gene + category] = values[at]; }));
    }
    const [F, pValue, change] = [row(QL_ROW.F), row(QL_ROW.pValue), qlRowAt(QL_ROW.logFC, rows)];
    const coefficient = (gene, column) => state[change + column * rows + gene];
    writeTests(genes, { ...samples, question }, {
      pValue: gene => pValue[gene],
      statistic: gene => (question === 'any' ? F[gene] : Math.sign(coefficient(gene, 0)) * Math.sqrt(F[gene])),
      coefficient
    });
    if (group !== null) return { compared: genes };
    const priorDf = value(QL_VALUE.dfPrior);
    return {
      genes,
      model: {
        ...modelOfFit(input, samples),
        // JSON has no infinity: null is an infinite prior df.
        priorDf: Number.isFinite(priorDf) ? priorDf : null,
        priorVariance: spreadOf(row(QL_ROW.s2Prior).slice()),
        dispersion: { common: commonDispersion, ...spreadOf(dispersion) }
      }
    };
  }
});

/**
 * A fit, its steps run by `run`: those over the genes one by one in tasks of
 * `GENES_A_TASK`, as many at once as `run` takes.
 *
 * @param {(payload: () => Object) => Promise<Object>} run - Runs one step (`{step, …}`, made when it is its turn) where it
 *   finds room; the payload's arrays are the task's to keep
 * @param {() => import('./pseudobulk.js').PseudobulkInput} inputOf - The fit's input, made when its first step's turn comes
 * @param {(genes: number) => void} onGenes - Told of genes done, the matrix's in all
 * @returns {Promise<{genes: import('./pseudobulk.js').PseudobulkGenes, against: import('./pseudobulk.js').ComparisonGenes[]|null, model: Object}>}
 */
export async function fitQuasiLikelihood(run, inputOf, onGenes) {
  let said = null;
  const { samples, counts, libraries, factors } = await run(() => {
    const input = inputOf();
    // What the last step says of the fit, without the sums the first alone reads and keeps.
    const { sums: _sums, measured: _measured, expressing: _expressing, ...rest } = input;
    said = structuredClone(rest);
    return { step: 'start', input };
  });
  const { design: { matrix, columns, tested, against, changes }, geneCount } = said;
  const width = libraries.length;
  const rows = counts.length / width;
  const fitOn = (design, itsChanges = null) => () => ({
    libraries: libraries.slice(), factors: factors.slice(), design: { ...design, matrix: design.matrix.slice() }, changes: structuredClone(itsChanges)
  });
  const every = fitOn({ matrix, columns, tested }, changes);
  const tasks = Array.from({ length: Math.ceil(rows / GENES_A_TASK) }, (_, task) => ({ from: task * GENES_A_TASK, to: Math.min(rows, (task + 1) * GENES_A_TASK) }));
  onGenes(geneCount - rows);
  /** The steps over the genes one by one: the likelihoods, then the fits of every tested column and those of each alone. */
  const passes = 2 + (against?.length ?? 0);
  let steps = 0;
  /** Of the genes a step is done with, each counts once its every pass is. */
  const passed = genes => {
    const before = Math.floor(steps / passes);
    steps += genes;
    onGenes(Math.floor(steps / passes) - before);
  };
  /**
   * A step over the genes one by one.
   * @param {string} step
   * @param {() => FitOfCounts} fit
   * @param {(from: number, to: number) => Object} more - What the step takes beside its genes' counts
   */
  const overGenes = (step, fit, more) => Promise.all(tasks.map(async ({ from, to }) => {
    const answer = await run(() => ({ step, counts: counts.slice(from * width, to * width), fit: fit(), ...more(from, to) }));
    passed(to - from);
    return answer;
  }));

  const profiles = joined((await overGenes('profiles', every, () => ({}))).map(answer => answer.profiles));
  const { logCpm, dispersion, commonDispersion } = await run(() => ({ step: 'trend', counts: counts.slice(), fit: every(), profiles }));
  /** The genes fit with a design's tested columns and without them, then tested. */
  const testOn = async (fit, asked) => {
    const parts = await overGenes('fits', fit, (from, to) => ({ dispersion: dispersion.slice(from, to) }));
    const fitted = parts[0].fitted.map((_, at) => joined(parts.map(part => part.fitted[at])));
    return run(() => ({ step: 'test', counts: counts.slice(), fit: fit(), logCpm: logCpm.slice(), dispersion: dispersion.slice(), commonDispersion, fitted, ...asked }));
  };
  const compared = against === null ? null : await Promise.all(against.map((group, at) => testOn(
    fitOn({ matrix: columnLast(matrix, columns, columns - tested + at), columns, tested: 1 }),
    { input: { geneCount }, samples: { fitGenes: samples.fitGenes.slice(), groupOf: samples.groupOf.slice() }, group }
  )));
  return { ...await testOn(every, { input: said, samples }), against: compared === null ? null : compared.map(answer => answer.compared) };
}

/** The parts of the tasks, one after the other. */
function joined(parts) {
  const out = new Float64Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
