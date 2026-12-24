/**
 * @fileoverview The Samples analysis: where the samples of a study lie by
 * the expression of each cell type and by their shares of the types, and
 * which of their fields explain it (`sample-map.js`).
 *
 * One run makes every map: the genes are read once, each sample's cells of a
 * type summed (`sample-units.js`, `summed-genes.js`), and each type's map
 * made on the analysis workers, its numbers those of a run of it alone. A
 * type too few samples have says why, and the others are drawn.
 *
 * @module analysis/stats/samples-run
 */

import { OperationType } from '../operations/operations.js';
import { createTaskLanes } from '../shared/concurrency-utils.js';
import { resolveRequestOwnership } from '../shared/request-ownership.js';
import { geneSampleUse, samplesRead } from '../shared/gene-sample-cells.js';
import { cellsReadFor } from '../shared/run-cells.js';
import { matrixReadOf } from '../shared/result-provenance.js';
import { runRefusal, saidRefusal } from '../shared/run-refusals.js';
import { startMemoryTracking } from '../shared/memory-tracker.js';
import { fieldOfSamples, fieldsToldApart } from './sample-fields.js';
import { LEAST_SAMPLES_OF_A_MAP } from './sample-map.js';
import { sampleUnits, unitLibrarySizes } from './sample-units.js';
import { sumGenesOfUnits } from './summed-genes.js';
import { isNeverFirstColoring } from '../../utils/field-roles.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { cancel } from '../../../utils/abort.js';
import { formatCountOf } from '../../../utils/format-units.js';

/** The columns on the way at once: a link's latency is not waited for one by one, and few whole columns are held. */
const FIELDS_AT_ONCE = 4;

/** What the map of the shares is called, beside those of the cell types. */
export const SHARES = 'Cell type shares';
/** What the one map of a study without a field of cell types is called. */
export const EVERY_CELL = 'All cells';

/**
 * @typedef {{name: string, codes: ArrayLike<number>, missingCode: number, categories: string[], colors: string[]}|{name: string, values: ArrayLike<number>}} ReadField
 */

/**
 * @typedef {Object} SamplesOptions
 * @property {{name: string, codes: ArrayLike<number>, missingCode: number, categories: string[]}} samples
 * @property {Uint32Array} cells - The cells in scope, ascending
 * @property {{field: string, names: string[], codes: ArrayLike<number>}|null} types - Each cell's place among the types' names
 *   (−1: none); null: every cell as one
 * @property {{names: string[], asked: boolean}} fields - The fields looked at: those a person names must each be one of the
 *   samples; of the others, those that are not are left out
 * @property {(name: string) => Promise<ReadField>} readField
 * @property {string|null} matrix - Null: no expression, the shares alone
 * @property {{field: string, totals: ArrayLike<number>}|null} [cellTotals] - Library sizes, as a test across samples takes them
 * @property {number} minCellsPerSample
 * @property {number} genesTaken - The most variable genes a map is made of
 * @property {number} components
 * @property {() => boolean} [isCurrent]
 * @property {(cleanup: () => void) => void} [registerInvalidationCleanup]
 * @property {import('../../jobs/cancellable-job.js').CancellableJob|null} [job]
 */

/**
 * A field of the samples, and those that part them alike.
 *
 * @typedef {Object} SamplesField
 * @property {string} name
 * @property {string[]} same
 * @property {string[]|null} categories - Null: a number
 * @property {string[]|null} colors
 * @property {Int32Array|Float64Array} ofSamples - A code (−1: none) or a number (NaN: none), by sample
 */

/**
 * One map: of a type, or of the shares.
 *
 * @typedef {Object} SamplesMap
 * @property {string} name
 * @property {'expression'|'shares'} of
 * @property {{code: string, facts: Object}|null} refusal - Why there is none
 * @property {Int32Array} samples - Those on it, by their place among the result's
 * @property {Uint32Array} cells - How many each has
 * @property {Float64Array|null} molecules
 * @property {number} smallSamples - Samples with cells of the type, too few or of too few molecules
 * @property {string[]} unread - Samples with enough open cells of the type and too few of them read: in no number of the map
 * @property {Int32Array} rows - What the components are of, by its place among the result's `genes` or `types`
 * @property {number} rowsKept
 * @property {number} count - The components
 * @property {Float64Array} scores - samples × components
 * @property {Float64Array} share
 * @property {Float32Array} weights - rows × components
 * @property {Float64Array} told - (fields, molecules, cells) × components
 * @property {Float64Array} alike
 * @property {Int32Array} far - Places among `samples`
 */

/**
 * @param {{dataLayer: Object, computeManager: Object}} host
 * @param {SamplesOptions} options
 * @returns {Promise<{samples: {field: string, names: string[], cells: Uint32Array}, fields: SamplesField[], leftOut: Array<{name: string, why: import('./sample-fields.js').NotOfSamples}>,
 *   types: string[], genes: string[], maps: SamplesMap[], summary: Object, metadata: Object}|null>} Null when the request is no longer current
 */
export async function mapSamples({ dataLayer, computeManager }, options) {
  const memScope = startMemoryTracking('Samples', 'mapSamples');
  const { samples, cells, types, fields: asked, readField, matrix, cellTotals = null, minCellsPerSample, genesTaken, components, job = null } = options;
  const signal = job?.signal ?? null;
  const { isCurrent, registerInvalidationCleanup } = resolveRequestOwnership(options, 'Samples');
  const pointCount = dataLayer.state.pointCount;
  const startTime = performance.now();
  const stale = () => {
    memScope.end({ stale: true });
    return null;
  };
  // Ends the run's reads at once when the request stops being current.
  const invalidated = new AbortController();
  registerInvalidationCleanup?.(() => cancel(invalidated, 'superseded', 'The analysis request is no longer current.'));
  try {
    const all = sampleUnits({ groups: [cells], samples, pointCount, minCellsPerSample: 1 });
    if (all.unitCount < LEAST_SAMPLES_OF_A_MAP) throw runRefusal('samples-map-few', { samples: all.unitCount, field: samples.name });
    job?.setPlan(`${formatCountOf(all.unitCount, 'sample')} of ${samples.name}${types === null ? '' : `, each of ${formatCountOf(types.names.length, 'type')} of ${types.field}`}`);

    const read = await fieldsRead({ all, samples, asked, readField, isCurrent, job });
    if (read === null) return stale();
    /** Each sample's place among those with cells, by its code. */
    const placeOfSample = new Int32Array(samples.categories.length).fill(-1);
    all.unitSample.forEach((code, place) => { placeOfSample[code] = place; });

    // Where the pool's threads are is known from here on.
    await computeManager.init();
    if (!isCurrent()) return stale();
    const backend = computeManager.selectBackend(OperationType.MAP_SAMPLES);
    const poolSize = backend === 'worker' ? computeManager.getStatus().worker.stats.poolSize : 1;
    const geneSample = matrix === null ? null : await dataLayer.geneCellsOf(matrix);
    const cellsRead = cellsReadFor(cells, geneSample);
    const expression = matrix === null ? null : await expressionSummed({
      dataLayer, computeManager, backend, poolSize, cells: cellsRead, samples, types, matrix, cellTotals, minCellsPerSample, pointCount, job, signal, stop: invalidated.signal, isCurrent
    });
    if ((matrix !== null && expression === null) || !isCurrent()) return stale();

    job?.step('Comparing the samples');
    const inLane = createTaskLanes(poolSize);
    const ofFields = places => read.fields.map(({ ofSamples }) => (ofSamples instanceof Int32Array ? Int32Array.from(places, at => ofSamples[at]) : Float64Array.from(places, at => ofSamples[at])));
    /** One map: its task's answer over the samples handed (`places`), or why there is none. */
    const mapOf = async ({ name, of, places, cellsOf, smallSamples, unread }, rank, payload) => {
      const none = refusal => ({
        name, of, refusal, samples: new Int32Array(0), cells: new Uint32Array(0), molecules: null, smallSamples, unread, rows: new Int32Array(0), rowsKept: 0, count: 0,
        scores: new Float64Array(0), share: new Float64Array(0), weights: new Float32Array(0), told: new Float64Array(0), alike: new Float64Array(0), far: new Int32Array(0)
      });
      // Said of the samples with enough cells, before their sums are laid out.
      if (places.length < LEAST_SAMPLES_OF_A_MAP) return none({ code: 'samples-map-few', facts: { samples: places.length, field: samples.name, unread: unread.length } });
      try {
        const answer = await inLane(rank, () => computeManager.execute(OperationType.MAP_SAMPLES, { of, components, cells: cellsOf.slice(), fields: ofFields(places), ...payload() }, { backend, transfer: true, signal }));
        const { count, scores, share, weights } = answer.components;
        return {
          name, of, refusal: null,
          samples: Int32Array.from(answer.units, unit => places[unit]), cells: Uint32Array.from(answer.units, unit => cellsOf[unit]),
          molecules: answer.molecules === null ? null : Float64Array.from(answer.units, unit => answer.molecules[unit]),
          smallSamples: smallSamples + places.length - answer.units.length, unread,
          rows: answer.rows, rowsKept: answer.rowsKept, count, scores, share, weights: Float32Array.from(weights), told: answer.told, alike: answer.alike, far: answer.far
        };
      } catch (error) {
        if (!(error instanceof KernelRefusal)) throw error;
        return none({ code: error.code, facts: { ...error.facts, field: samples.name, unread: unread.length } });
      }
    };
    const names = types === null ? [EVERY_CELL] : types.names;
    // The samples of every open cell, which those read are told against.
    const open = expression === null || cellsRead === cells ? expression?.units ?? null : unitsOfTypes({ cells, samples, types, pointCount, minCellsPerSample });
    const shares = types === null ? null : cellsOfTypes(types, all, minCellsPerSample);
    const made = await Promise.all([
      ...(expression === null ? [] : names.map((name, type) => {
        const [first, end] = [expression.units.firstUnit[type], expression.units.firstUnit[type + 1]];
        return mapOf({
          name, of: 'expression', places: expression.units.unitSample.slice(first, end).map(code => placeOfSample[code]), cellsOf: expression.units.unitCells.slice(first, end), smallSamples: open.groups[type][0].smallUnits,
          unread: samplesRead({ units: expression.units }, { units: open }, samples.categories, type)[0].unread
        }, type, () => ({
          ...expression.sums.ofUnits(first, end), geneCount: expression.genes.length, counts: expression.counts, minCellsPerSample, genesTaken,
          unitLibraries: expression.libraries === null ? null : expression.libraries.slice(first, end)
        }));
      })),
      ...(shares === null ? [] : [mapOf({
        name: SHARES, of: 'shares', places: shares.places, cellsOf: shares.cells, smallSamples: shares.smallSamples, unread: []
      }, names.length, () => ({ counts: shares.counts, types: names.length, samples: shares.places.length }))]),
    ]);
    if (!isCurrent()) return stale();
    if (made.every(({ refusal }) => refusal !== null)) {
      const { refusal, name } = made[0];
      throw made.length === 1 ? runRefusal(refusal.code, refusal.facts) : runRefusal('samples-no-map', { name, why: refusal });
    }
    // The genes some map is made of, once: each map names them by their place.
    const taken = new Set(made.filter(({ of }) => of === 'expression').flatMap(({ rows }) => [...rows]));
    const kept = [...taken].sort((a, b) => a - b);
    const placeOfGene = new Map(kept.map((gene, place) => [gene, place]));
    const maps = made.map(map => (map.of === 'expression' ? { ...map, rows: map.rows.map(gene => placeOfGene.get(gene)) } : map));
    const duration = performance.now() - startTime;
    memScope.end({ samples: all.unitCount, durationMs: Math.round(duration) });
    return {
      samples: { field: samples.name, names: Array.from(all.unitSample, code => samples.categories[code]), cells: all.unitCells },
      fields: read.fields, leftOut: read.leftOut, types: types === null ? [] : [...types.names], genes: kept.map(gene => expression.genes[gene]), maps,
      summary: {
        types: types?.field ?? null, minCellsPerSample, genesTaken, components, cells: all.groups[0][0].cells, cellsWithoutSample: all.groups[0][0].withoutSample,
        expression: matrix === null ? null : {
          matrix, matrixLabel: dataLayer.resolveExpressionMatrix(matrix).label, matrixRead: matrixReadOf(dataLayer, matrix), counts: expression.counts,
          libraries: !expression.counts ? null : expression.libraries === null ? 'summed counts' : 'stored totals', libraryField: expression.libraries === null ? null : cellTotals?.field ?? null,
          geneSample: geneSampleUse(geneSample, [{ name: EVERY_CELL, used: expression.cells, of: cells.length }])
        },
        duration
      },
      metadata: { tuning: expression?.tuning ?? null }
    };
  } catch (error) {
    if (!isCurrent()) return stale();
    memScope.end({ error: error.message });
    throw saidRefusal(error);
  }
}

/**
 * What each field looked at says of the samples. One a person named that is
 * none of theirs ends the run by its name.
 *
 * @returns {Promise<{fields: SamplesField[], leftOut: Array<{name: string, why: import('./sample-fields.js').NotOfSamples}>}|null>} Null when the request is no longer current
 */
async function fieldsRead({ all, samples, asked, readField, isCurrent, job }) {
  job?.step('Reading the fields of the samples');
  const inLane = createTaskLanes(FIELDS_AT_ONCE);
  let done = 0;
  job?.items(0, asked.names.length, 'fields');
  const told = await Promise.all(asked.names.map((name, rank) => inLane(rank, async () => {
    if (!isCurrent()) return null;
    const field = await readField(name);
    const { ofSamples, ...left } = fieldOfSamples(all, field);
    done += 1;
    job?.items(done, asked.names.length, 'fields');
    return { name, ofSamples, left, categories: 'codes' in field ? field.categories : null, colors: 'codes' in field ? field.colors : null };
  })));
  if (!isCurrent()) return null;
  const refused = asked.asked ? told.find(field => field !== null && field.ofSamples === null) : undefined;
  if (refused !== undefined && refused !== null) {
    const { why, sample, categories } = refused.left;
    throw runRefusal('samples-field-not-theirs', { name: refused.name, why, sample: sample < 0 ? null : samples.categories[all.unitSample[sample]], categories, samples: all.unitCount });
  }
  const held = told.flatMap(field => (field === null || field.ofSamples === null ? [] : [{ name: field.name, categories: field.categories, colors: field.colors, ofSamples: field.ofSamples }]));
  return { fields: fieldsToldApart(held, isNeverFirstColoring), leftOut: told.flatMap(field => (field === null || field.ofSamples !== null ? [] : [{ name: field.name, why: field.left.why }])) };
}

/** Each sample's cells of each type, or of every one together. */
const unitsOfTypes = ({ cells, samples, types, pointCount, minCellsPerSample }) =>
  sampleUnits({ groups: [cells], samples, categories: types === null ? null : { codes: types.codes, count: types.names.length }, pointCount, minCellsPerSample });

/**
 * The samples a run would have of each type, or of every cell together, on
 * the cells genes are read for, against every open cell: what the form says
 * before Run and the result after it.
 *
 * @param {Pick<SamplesOptions, 'cells'|'samples'|'types'|'minCellsPerSample'> & {pointCount: number}} asked - `cells`: every open one
 * @param {{cells: number}} geneSample
 * @returns {import('../shared/gene-sample-cells.js').SamplesRead[]} By type
 */
export function samplesReadOfTypes(asked, geneSample) {
  const open = unitsOfTypes(asked);
  const read = unitsOfTypes({ ...asked, cells: cellsReadFor(asked.cells, geneSample) });
  return open.groups.map((_, type) => samplesRead({ units: read }, { units: open }, asked.samples.categories, type)[0]);
}

/** Each sample's cells of each type summed over every gene, with its library size where the file holds one. */
async function expressionSummed({ dataLayer, computeManager, backend, poolSize, cells, samples, types, matrix, cellTotals, minCellsPerSample, pointCount, job, signal, stop, isCurrent }) {
  const units = unitsOfTypes({ cells, samples, types, pointCount, minCellsPerSample });
  const genes = await dataLayer.getGeneKeys(matrix);
  if (!isCurrent()) return null;
  if (genes.length === 0) throw runRefusal('analysis-no-genes', { matrix: dataLayer.resolveExpressionMatrix(matrix).label });
  const counts = dataLayer.matrixHoldsCounts(matrix);
  const libraries = !counts || cellTotals === null ? null : unitLibrarySizes(units, cellTotals.totals);
  if (units.unitCount === 0) return { units, sums: { ofUnits: () => ({}) }, genes, counts, libraries, tuning: null, cells: cells.length };
  job?.step('Summing the samples');
  let done = 0;
  job?.items(0, genes.length, 'genes');
  const read = await sumGenesOfUnits({
    dataLayer, computeManager, backend, poolSize, genes, matrix, units, job, signal, stop, isCurrent,
    onGenes: count => {
      done += count;
      job?.items(done, genes.length, 'genes');
    }
  });
  return read === null ? null : { units, ...read, genes, counts, libraries, cells: cells.length };
}

/** How many cells of each type the samples with enough cells of any have: types × samples, with those samples' places. */
function cellsOfTypes({ names, codes }, { cellUnit, unitCount }, minCellsPerSample) {
  const every = new Uint32Array(names.length * unitCount);
  const totals = new Uint32Array(unitCount);
  for (let cell = 0; cell < cellUnit.length; cell++) {
    if (cellUnit[cell] < 0 || codes[cell] < 0) continue;
    every[codes[cell] * unitCount + cellUnit[cell]] += 1;
    totals[cellUnit[cell]] += 1;
  }
  const places = Int32Array.from({ length: unitCount }, (_, place) => place).filter(place => totals[place] >= minCellsPerSample);
  const counts = new Uint32Array(names.length * places.length);
  names.forEach((_, type) => places.forEach((place, at) => { counts[type * places.length + at] = every[type * unitCount + place]; }));
  return { places, counts, cells: Uint32Array.from(places, place => totals[place]), smallSamples: unitCount - places.length };
}
