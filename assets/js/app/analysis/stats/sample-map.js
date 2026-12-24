/**
 * @fileoverview The samples of a study as points: how alike they are in the
 * expression of one cell type, or in their shares of the cell types.
 *
 * **Of expression.** Each sample's cells of the type are summed
 * (`sample-units.js`, `unit-sums.js`). Counts are normalized as a test
 * across samples normalizes them (`pseudobulk.js` `samplesToFit`: edgeR's
 * `filterByExpr`, for genes a third of the samples express, TMM, log-CPM with a prior count of 2); any
 * other matrix is each sample's mean. Of the genes every sample has a value
 * of, the ones that vary most are kept (500 unless told otherwise, as
 * DESeq2's `plotPCA` takes them), and their principal components are the
 * axes: R's `prcomp` of the samples, centered, not scaled.
 *
 * **Of shares.** The logarithm of each type's cells plus a half, less the
 * mean of them over the types (the centered log-ratio, the one the
 * composition test takes), and the same components over the types.
 *
 * There are far fewer samples than genes, so the components are found from
 * the samples' products with one another (the eigenvectors of XXᵀ), in
 * milliseconds. A component's sign says nothing; it is the one that makes the
 * sample farthest along it positive (`numerics/linalg/sym-eigen.js`).
 *
 * **What explains it.** Of each component, the share every field of the
 * samples tells, and how far those fields say the same of one another
 * (`share-explained.js`), over the samples of the map. Two rows are always
 * among them: how many molecules a sample's cells hold and how many cells it
 * has, as logarithms, since a depth that differs is what most often passes
 * for biology.
 *
 * Pure (importable in Node); what it cannot do it refuses by code.
 *
 * @module analysis/stats/sample-map
 */

import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../../../numerics/linalg/sym-eigen.js';
import { limmaTrendWorkLength } from '../../../numerics/linear-models/limma-trend.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { transformedProportions } from './composition-tests.js';
import { samplesToFit } from './pseudobulk.js';
import { log2 } from '../../../numerics/det-math.js';
import { shareAlike, shareTold } from './share-explained.js';

/** The fewest samples two components are drawn of: two always lie on a line. */
export const LEAST_SAMPLES_OF_A_MAP = 3;
/** The fewest molecules a sample's cells of a type are read from: with fewer its log-CPM is that of its few counts. */
export const LEAST_MOLECULES = 1000;
/** The components a map is drawn on: who is far from the rest, and what explains the samples, is said of these. */
export const MAP_COMPONENTS = 2;

/**
 * @typedef {Object} Components
 * @property {number} count - The components answered
 * @property {Float64Array} scores - samples × components
 * @property {Float64Array} share - Each one's share of the variance
 * @property {Float64Array} weights - rows × components: how much of each a gene (or a type) is
 */

/**
 * The first principal components of samples.
 *
 * @param {Float64Array} values - rows × samples, row-major, all finite; centered in place
 * @param {number} rows - Genes, or cell types
 * @param {number} samples
 * @param {number} most - The components asked for
 * @returns {Components}
 */
export function componentsOf(values, rows, samples, most) {
  for (let row = 0; row < rows; row++) {
    const of = values.subarray(row * samples, (row + 1) * samples);
    let mean = 0;
    for (let k = 0; k < samples; k++) mean += of[k];
    mean /= samples;
    for (let k = 0; k < samples; k++) of[k] -= mean;
  }
  const work = new Float64Array(symmetricEigenWorkLength(samples));
  for (let i = 0; i < samples; i++) {
    for (let j = i; j < samples; j++) {
      let product = 0;
      for (let row = 0; row < rows; row++) product += values[row * samples + i] * values[row * samples + j];
      work[i * samples + j] = product;
      work[j * samples + i] = product;
    }
  }
  symmetricEigen(work, samples, work);
  const eigenvalues = work.slice(symmetricEigenValuesAt(samples), symmetricEigenValuesAt(samples) + samples);
  let total = 0;
  for (const value of eigenvalues) if (value > 0) total += value;
  if (!(total > 0)) throw new KernelRefusal('samples-map-alike');
  // Centered samples span one direction fewer than there are of them, and fewer still where some say the same.
  const floor = eigenvalues[0] * samples * 2 ** -40;
  let count = 0;
  while (count < Math.min(most, samples - 1, rows) && eigenvalues[count] > floor) count += 1;
  const scores = new Float64Array(samples * count);
  const weights = new Float64Array(rows * count);
  for (let c = 0; c < count; c++) {
    const length = Math.sqrt(eigenvalues[c]);
    for (let k = 0; k < samples; k++) scores[k * count + c] = work[c * samples + k] * length;
    for (let row = 0; row < rows; row++) {
      let weight = 0;
      for (let k = 0; k < samples; k++) weight += values[row * samples + k] * work[c * samples + k];
      weights[row * count + c] = weight / length;
    }
  }
  return { count, scores, share: eigenvalues.slice(0, count).map(value => value / total), weights };
}

/** The rows of largest variance, the first among equals: at most `most`, by falling variance. */
function mostVariable(values, rows, samples, most) {
  const variance = new Float64Array(rows.length);
  rows.forEach((row, place) => {
    let mean = 0;
    for (let k = 0; k < samples; k++) mean += values[row * samples + k];
    mean /= samples;
    let sum = 0;
    for (let k = 0; k < samples; k++) sum += (values[row * samples + k] - mean) ** 2;
    variance[place] = sum;
  });
  return Array.from(rows.keys()).sort((a, b) => variance[b] - variance[a] || a - b).slice(0, most).map(place => rows[place]);
}

/**
 * The fewest samples that may be alone in expressing a gene of a map: a third
 * of them. No groups are known here, and what sets samples apart is expressed
 * in a part of them only: asked of every sample, as edgeR asks where it is
 * given no groups, the filter leaves those genes out first.
 */
const smallestPart = samples => Math.max(LEAST_SAMPLES_OF_A_MAP, Math.ceil(samples / 3));

/** What the filter by expression refuses, in a test's words: a map has no filter to turn off. */
const FEW_COUNTS = new Set(['pseudobulk-filter-keeps-none', 'pseudobulk-sample-no-counts-kept']);

/** The samples as a test across samples normalizes them, where some gene has the counts for it. */
function samplesOfAMap(input, work) {
  try {
    return samplesToFit(input, work, { complete: true });
  } catch (error) {
    if (error instanceof KernelRefusal && FEW_COUNTS.has(error.code)) throw new KernelRefusal('samples-map-few-counts');
    throw error;
  }
}

/**
 * @typedef {Object} SampleMap
 * @property {Int32Array} units - The units on it, by their place among those handed
 * @property {Float64Array|null} molecules - Each unit handed: its cells' counts (null: the matrix holds none)
 * @property {Int32Array} genes - The genes the components are of, by falling variance
 * @property {number} genesKept - Those they were chosen among
 * @property {Components} components
 */

/**
 * The samples by the expression of one cell type.
 *
 * @param {Object} input
 * @param {Float64Array} input.sums - genes × units (`unit-sums.js`)
 * @param {ArrayLike<number>} input.measured
 * @param {ArrayLike<number>} input.expressing
 * @param {number} input.geneCount
 * @param {boolean} input.counts - The sums are counts
 * @param {Float64Array|null} input.unitLibraries - Each unit's stored totals; null: its counts summed
 * @param {number} input.minCellsPerSample
 * @param {number} input.genesTaken - The most variable genes the components are of
 * @param {number} input.components
 * @returns {SampleMap}
 */
export function mapOfExpression({ sums, measured, expressing, geneCount, counts, unitLibraries, minCellsPerSample, genesTaken, components }) {
  const unitCount = geneCount === 0 ? 0 : sums.length / geneCount;
  const molecules = counts ? unitLibraries ?? new Float64Array(unitCount) : null;
  if (molecules !== null && unitLibraries === null) {
    for (let gene = 0; gene < geneCount; gene++) for (let k = 0; k < unitCount; k++) molecules[k] += sums[gene * unitCount + k];
  }
  const units = Int32Array.from({ length: unitCount }, (_, unit) => unit).filter(unit => molecules === null || molecules[unit] >= LEAST_MOLECULES);
  if (unitCount < LEAST_SAMPLES_OF_A_MAP) throw new KernelRefusal('samples-map-few', { samples: unitCount });
  if (units.length < LEAST_SAMPLES_OF_A_MAP) throw new KernelRefusal('samples-map-few-molecules', { samples: units.length, least: LEAST_MOLECULES });
  const { values, fitGenes } = samplesOfAMap({
    sums, measured, expressing, geneCount, unitGroup: new Int32Array(unitCount), groupCount: 1, counts, unitLibraries, minCellsPerSample, filterByExpression: counts, smallestGroup: smallestPart(units.length), question: 'any', foldChange: { mode: 'stored', base: null },
    // No groups: one level, which every sample has.
    design: { fitUnits: units, matrix: new Float64Array(units.length).fill(1), columns: 1, tested: 1, blocks: null },
  }, new Float64Array(limmaTrendWorkLength(geneCount, units.length, 1)));
  const genes = mostVariable(values, fitGenes, units.length, genesTaken);
  const taken = new Float64Array(genes.length * units.length);
  genes.forEach((gene, row) => taken.set(values.subarray(gene * units.length, (gene + 1) * units.length), row * units.length));
  return { units, molecules, genes: Int32Array.from(genes), genesKept: fitGenes.length, components: componentsOf(taken, genes.length, units.length, components) };
}

/**
 * The samples by their shares of the cell types.
 *
 * @param {Uint32Array} counts - types × samples: the cells of each
 * @param {number} types
 * @param {number} samples
 * @param {number} components
 * @returns {{types: Int32Array, components: Components}} `types`: those with cells, which the components are of
 */
export function mapOfShares(counts, types, samples, components) {
  if (samples < LEAST_SAMPLES_OF_A_MAP) throw new KernelRefusal('samples-map-few', { samples });
  const totals = new Float64Array(samples);
  const present = new Uint8Array(types);
  for (let type = 0; type < types; type++) {
    for (let k = 0; k < samples; k++) {
      totals[k] += counts[type * samples + k];
      if (counts[type * samples + k] > 0) present[type] = 1;
    }
  }
  const held = Int32Array.from({ length: types }, (_, type) => type).filter(type => present[type] === 1);
  if (held.length < 2) throw new KernelRefusal('samples-map-one-type');
  const ratios = transformedProportions('clr', counts, types, samples, totals, present);
  const taken = new Float64Array(held.length * samples);
  held.forEach((type, row) => taken.set(ratios.subarray(type * samples, (type + 1) * samples), row * samples));
  return { types: held, components: componentsOf(taken, held.length, samples, components) };
}

/** How far from the middle a sample is far from the rest: five standard deviations, by the median distance of them all. */
const FAR = 5;
/** The median distance of a normal sample is this share of its standard deviation. */
const DISTANCE_OF_NORMAL = 1.4826;
/** The fewest samples whose spread says that one of them is far. */
const LEAST_SAMPLES_FOR_FAR = 10;
/** The most of the samples that are far on one side of a component; more are a group of the study, not strays of it. */
const FAR_SHARE = 0.1;

/**
 * The samples far from the rest on one of the first two components: past
 * five standard deviations from the middle, and few there. Where a component
 * parts the samples into two groups the middle is in the larger, and the
 * smaller is as far from it as a stray would be.
 *
 * @param {Components} components
 * @returns {number[]} Their places, ascending
 */
export function samplesFarFromTheRest({ count, scores }) {
  const samples = count === 0 ? 0 : scores.length / count;
  if (samples < LEAST_SAMPLES_FOR_FAR) return [];
  const far = new Set();
  const middleOf = values => {
    const sorted = Float64Array.from(values).sort();
    return (sorted[(samples - 1) >> 1] + sorted[samples >> 1]) / 2;
  };
  for (let c = 0; c < Math.min(MAP_COMPONENTS, count); c++) {
    const of = Float64Array.from({ length: samples }, (_, k) => scores[k * count + c]);
    const middle = middleOf(of);
    const limit = FAR * DISTANCE_OF_NORMAL * middleOf(of.map(value => Math.abs(value - middle)));
    for (const side of [1, -1]) {
      const beyond = [...of.keys()].filter(k => side * (of[k] - middle) > limit);
      if (beyond.length <= samples * FAR_SHARE) beyond.forEach(k => far.add(k));
    }
  }
  return [...far].sort((a, b) => a - b);
}

/**
 * @typedef {Object} ToldMap
 * @property {Int32Array} units - The samples on the map, by their place among those handed
 * @property {Float64Array|null} molecules - By sample handed
 * @property {Int32Array} rows - What the components are of: genes, or cell types
 * @property {number} rowsKept - Those the rows were chosen among
 * @property {Components} components
 * @property {Float64Array} told - (fields, then molecules, then cells) × components: the share each tells (NaN: it can tell nothing)
 * @property {Float64Array} alike - The same rows with one another
 * @property {Int32Array} far - The samples far from the rest, by their place among `units`
 */

/**
 * A map of the samples and what explains it: one task of the workers.
 *
 * @param {{of: 'expression', cells: ArrayLike<number>, fields: import('./share-explained.js').OfSamples[]} & Parameters<typeof mapOfExpression>[0]
 *   | {of: 'shares', cells: ArrayLike<number>, fields: import('./share-explained.js').OfSamples[], counts: Uint32Array, types: number, samples: number, components: number}} input -
 *   `cells`: how many each sample handed has; `fields`: what each field says of each
 * @returns {ToldMap}
 */
export function mapOfSamples(input) {
  let map;
  if (input.of === 'shares') {
    const { types, components } = mapOfShares(input.counts, input.types, input.samples, input.components);
    map = { units: Int32Array.from({ length: input.samples }, (_, sample) => sample), molecules: null, rows: types, rowsKept: types.length, components };
  } else {
    const { units, molecules, genes, genesKept, components } = mapOfExpression(input);
    map = { units, molecules, rows: genes, rowsKept: genesKept, components };
  }
  const { units, molecules, components: { count, scores } } = map;
  const logs = of => Float64Array.from(units, unit => log2(of[unit]));
  const fields = [
    ...input.fields.map(field => (field instanceof Int32Array ? Int32Array.from(units, unit => field[unit]) : Float64Array.from(units, unit => field[unit]))),
    ...(molecules === null ? [] : [logs(molecules)]),
    logs(input.cells),
  ];
  const told = new Float64Array(fields.length * count);
  for (let c = 0; c < count; c++) {
    const along = Float64Array.from(units, (_, k) => scores[k * count + c]);
    fields.forEach((field, row) => { told[row * count + c] = shareTold(along, field); });
  }
  const alike = new Float64Array(fields.length * fields.length);
  fields.forEach((field, row) => {
    alike[row * fields.length + row] = 1;
    for (let other = 0; other < row; other++) {
      alike[row * fields.length + other] = shareAlike(field, fields[other]);
      alike[other * fields.length + row] = alike[row * fields.length + other];
    }
  });
  return { ...map, told, alike, far: Int32Array.from(samplesFarFromTheRest(map.components)) };
}
