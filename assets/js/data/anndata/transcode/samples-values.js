/**
 * Which matrix of each of several samples the joined dataset reads
 * (`joined-samples.js`), and what their values are. Values of two kinds have
 * no unit in common: a gene of 3 in one sample and of 1.4 in another says
 * nothing where the one counts molecules and the other is a log1p.
 *
 * - The matrix of a sample is its `X`; or its `raw`, where every sample keeps
 *   one with more genes than an `X` that holds only those that vary in it.
 * - Where some of these hold counts and others do not, and every sample holds
 *   counts somewhere (`X`, a layer, `raw`), the counts are joined.
 * - Where one has none, the matrices are joined as they are and the dataset
 *   says so of itself (`MIXED_VALUES_ATTRIBUTE`): nothing takes it for counts
 *   or for a log1p, and what computes from it says what its values are.
 * - Every sample's counts beside another `X` are the layer `counts`, wherever
 *   each file keeps them. A layer every sample has is a layer.
 *
 * @module data/anndata/transcode/samples-values
 */

import { countsLayerRank } from '../../../utils/field-names.js';
import { formatCountOf, formatNamesTogether } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { firstValuesKind } from '../probe.js';
import { valuesHeldInBrief, valuesHeldWords } from '../../expression-words.js';

/** What the `raw` of an AnnData is called among a sample's matrices. */
export const RAW = 'raw';
/** The layer of every sample's counts. */
export const COUNTS = 'counts';
/** So many samples are named; of more, how many they are. */
const NAMED = 3;

/**
 * A matrix of a sample, by its first values (`values`, `cellAt`); the first of a sample's is its `X`.
 *
 * @typedef {Object} SampleMatrix
 * @property {string} name - Of the layer it is, `RAW` for the `raw` of an AnnData
 * @property {ArrayLike<number>} values
 * @property {(at: number) => number} cellAt
 * @property {import('./joined-samples.js').SampleFeatures} [features] - Its own, where they are not the sample's (a `raw` of more genes)
 *
 * @typedef {{name: string, features: import('./joined-samples.js').SampleFeatures, matrices: SampleMatrix[]}} SampleValues
 * @typedef {{text: string, detail: string, tone?: 'warning'}} Said - A line, and what its (i) says
 */

/** Two kinds of values that cannot be told apart by looking at a few are one: a log1p, and other values that are no counts. */
const classOf = kind => (kind === 'log1p' ? 'other' : kind);

const samplesNamed = names => (names.length > NAMED ? formatCountOf(names.length, 'sample') : formatNamesTogether(names));

/** What the samples hold, those of one kind together, counts first; null where they are of one kind. */
function mixedOf(maps, matrices, kinds) {
  const classes = new Map();
  maps.forEach((map, i) => {
    const kind = kinds.get(matrices[i]);
    if (kind === null) return;
    const own = classes.get(classOf(kind)) ?? { samples: [], kinds: new Set() };
    own.samples.push(map.name);
    own.kinds.add(kind);
    classes.set(classOf(kind), own);
  });
  if (classes.size < 2) return null;
  return [...classes].sort(([a], [b]) => Number(b === 'counts') - Number(a === 'counts'))
    .map(([kind, { samples, kinds: held }]) => ({ samples, holds: kind === 'other' && held.size === 1 ? [...held][0] : kind }));
}

/** Where each sample's matrix is, those at one place together: `X of treated, layer counts of control`. */
function placesOf(maps, matrices) {
  const places = new Map();
  maps.forEach((map, i) => {
    const at = map.matrices.indexOf(matrices[i]);
    const place = at === 0 ? 'X' : matrices[i].name === RAW ? RAW : `layer ${matrices[i].name}`;
    places.set(place, [...(places.get(place) ?? []), map.name]);
  });
  return { several: places.size > 1, words: [...places].map(([place, names]) => `${place} of ${samplesNamed(names)}`).join(', ') };
}

/**
 * The matrices joined, and what is said of them.
 *
 * @param {ReadonlyArray<SampleValues>} maps - Two or more
 * @returns {Promise<{chosen: Array<{features: import('./joined-samples.js').SampleFeatures, matrices: SampleMatrix[]}>,
 *   layers: string[], mixed: Array<import('../probe.js').MixedValues|null>, differ: Said[], notes: string[], readAs: string|null}>}
 *   `chosen`: for each sample its matrix, then its part of each of `layers`; `mixed`: of the matrix and of each layer, what the samples
 *   hold where it is not of one kind; `differ`: what a person should know before the samples are joined; `notes`: what was left out;
 *   `readAs`: where the counts are
 */
export async function joinedMatrices(maps) {
  const kinds = new Map();
  for (const { matrices } of maps) for (const matrix of matrices) kinds.set(matrix, await firstValuesKind(Float32Array.from(matrix.values), matrix.cellAt));
  const rawOf = ({ matrices }) => matrices.find(({ name }, i) => i > 0 && name === RAW) ?? null;
  const featuresOf = (map, matrix) => matrix.features ?? map.features;
  const raws = maps.map(rawOf);
  const fewer = maps.filter((map, i) => raws[i] !== null && featuresOf(map, raws[i]).ids.length > map.features.ids.length);
  const wider = raws.every(raw => raw !== null) && fewer.length > 0;
  const first = maps.map((map, i) => (wider ? /** @type {SampleMatrix} */ (raws[i]) : map.matrices[0]));
  const counts = maps.map((map, i) => {
    // As the counts of one file are found (`app/utils/field-roles.js` `countsMatrix`): a layer named as counts, `raw`, then `X`.
    const layers = map.matrices.slice(1).filter(matrix => matrix !== raws[i] && countsLayerRank(matrix.name) !== -1).sort((a, b) => countsLayerRank(a.name) - countsLayerRank(b.name));
    return [first[i], ...layers, raws[i], map.matrices[0]].find(matrix => matrix !== null && kinds.get(matrix) === 'counts') ?? null;
  });
  const everyCounts = counts.every(matrix => matrix !== null);
  const apart = mixedOf(maps, first, kinds);
  const main = apart !== null && everyCounts ? counts : first;
  const mixed = main === first ? apart : null;
  // A layer has the genes of the matrix it lies beside.
  const beside = maps.map((map, i) => new Map(map.matrices
    .flatMap((matrix, at) => (at > 0 && matrix !== main[i] && featuresOf(map, matrix) === featuresOf(map, main[i]) ? [[matrix.name, matrix]] : []))));
  const layers = [...new Set(maps.flatMap(map => map.matrices.slice(1).map(({ name }) => name)))].filter(name => beside.every(own => own.has(name)));
  const partsOf = new Map(layers.map(name => [name, beside.map(own => own.get(name))]));
  const besideMain = everyCounts && counts.every((matrix, i) => matrix !== main[i] && featuresOf(maps[i], matrix) === featuresOf(maps[i], main[i]));
  const inOneLayer = layers.some(name => partsOf.get(name).every((matrix, i) => matrix === counts[i]));
  if (besideMain && !inOneLayer && !partsOf.has(COUNTS)) {
    layers.push(COUNTS);
    partsOf.set(COUNTS, counts);
  }
  const chosen = maps.map((map, i) => ({ features: featuresOf(map, main[i]), matrices: [main[i], ...layers.map(name => partsOf.get(name)[i])] }));
  const notes = [];
  /** @type {Said[]} */
  const differ = [];
  /** What of the samples has no place in the dataset, and why. */
  const countsAt = main === counts || layers.includes(COUNTS) ? placesOf(maps, main === counts ? counts : partsOf.get(COUNTS)) : null;
  if (main === counts) {
    const others = maps.filter((_, i) => first[i] !== counts[i]).map(({ name }) => name);
    differ.push({
      text: `Counts: ${countsAt.words}`,
      detail: `${valuesHeldWords(apart)}, which cannot be compared. Every file has its counts, so these are read, and what else ${samplesNamed(others)} ${others.length === 1 ? 'has' : 'have'} is left out.`,
    });
  } else if (mixed !== null) {
    const said = valuesHeldWords(mixed);
    differ.push({ text: `Not comparable: ${valuesHeldInBrief(mixed)}`, detail: `${said}. A gene's values in these samples have no unit in common, so a difference between them says nothing. As one dataset they can be looked at, not tested against each other. If each file had its counts (in X, a layer or raw), those would be read.`, tone: 'warning' });
    notes.push(`${said}: their genes cannot be compared.`);
  }
  if (wider && main === first) notes.push(`The matrix is each sample's raw, of all its genes: X holds only some of them in ${samplesNamed(fewer.map(({ name }) => name))}. X and the layers were left out.`);
  else {
    const left = maps.flatMap((map, i) => map.matrices.filter((matrix, at) => at > 0 && !chosen[i].matrices.includes(matrix)).map(({ name }) => ({ name, sample: map.name })));
    const names = [...new Set(left.map(({ name }) => name))];
    if (names.length > 0) {
      const each = names.map(name => ({ name: name === RAW ? RAW : `the layer ${name}`, of: left.filter(item => item.name === name).map(({ sample }) => sample) }));
      const words = formatNamesTogether(each.map(({ name, of }) => (of.length === maps.length ? name : `${name} of ${samplesNamed(of)}`)));
      const sentence = `${upperFirst(words)} ${left.length === 1 || (each.length === 1 && each[0].of.length === maps.length) ? 'was' : 'were'} left out: ${each.every(({ of }) => of.length === maps.length) ? 'the genes are not those of the matrix' : 'not every sample has it for the same genes'}.`;
      notes.push(sentence);
      differ.push({ text: `Left out: ${words}`, detail: sentence });
    }
  }
  layers.forEach(name => {
    const own = mixedOf(maps, partsOf.get(name), kinds);
    if (own !== null) notes.push(`In the layer ${name}, ${valuesHeldWords(own)}: their genes cannot be compared.`);
  });
  return {
    chosen, layers, differ, notes,
    mixed: [mixed, ...layers.map(name => mixedOf(maps, partsOf.get(name), kinds))],
    readAs: countsAt !== null && countsAt.several ? `the counts are ${countsAt.words}` : null,
  };
}
