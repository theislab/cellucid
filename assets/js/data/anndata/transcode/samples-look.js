/**
 * Several samples looked at before they are joined: their lists, and the
 * first values of their matrices, say how many cells the dataset would have
 * and what differs between them, which the question of a folder of samples
 * says before one is chosen (`folder-samples.js`). What was read for it is
 * not read again, and the store is made by the same rules (`joinedOf`), so
 * the question and the dataset cannot say two things.
 *
 * @module data/anndata/transcode/samples-look
 */

import { LAYOUT_REASONS } from '../../layout-reasons.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { columnsApart, joinedGenes, sameFeatures } from './joined-samples.js';
import { joinedMatrices } from './samples-values.js';
import { RObjectRefusal } from './refusals.js';

/** @typedef {import('./matrix-market.js').SampleSource} SampleSource */
/** @typedef {import('./samples-values.js').Said} Said */
/** @typedef {import('./matrix-market.js').SampleMatrices & {name: string, path: string, notes: string[], entries: number}} SampleMap - What a sample's lists say */

/**
 * Each sample's lists, one sample after another. A feature list is held
 * once, however many samples have it.
 *
 * @param {ReadonlyArray<SampleSource>} samples
 * @param {{activity?: Object|null}} [options]
 * @returns {Promise<SampleMap[]>}
 */
export async function listsOf(samples, { activity = null } = {}) {
  const maps = [];
  const held = [];
  const once = features => {
    const found = held.find(own => own === features || sameFeatures(own, features));
    if (found === undefined) held.push(features);
    return found ?? features;
  };
  for (const sample of samples) {
    const notes = [];
    const { cells, features, matrices, ...said } = await sample.lists(notes, { activity });
    const own = once(features);
    maps.push({
      ...said, name: sample.name, path: sample.path, cells, notes, entries: matrices[0].entries, features: own,
      matrices: matrices.map(matrix => (matrix.features === undefined ? matrix : { ...matrix, features: once(matrix.features) })),
    });
  }
  return maps;
}

/**
 * What two or more samples are together: their genes (`joinedGenes`) and
 * their matrices (`joinedMatrices`). Refuses samples that are not of one kind.
 *
 * @param {ReadonlyArray<SampleMap>} maps
 * @returns {Promise<{features: import('./joined-samples.js').SampleFeatures, genesOf: Array<Int32Array|null>,
 *   matrices: Awaited<ReturnType<typeof joinedMatrices>>, differ: Said[], notes: string[], readAs: string}>}
 */
export async function joinedOf(maps) {
  const matrices = await joinedMatrices(maps);
  const genes = joinedGenes(maps.map((map, i) => ({ ...map, features: matrices.chosen[i].features })));
  return {
    features: genes.features,
    genesOf: genes.genesOf,
    matrices,
    differ: [...matrices.differ, ...(genes.differ === null ? [] : [genes.differ])],
    notes: [...matrices.notes, ...genes.notes],
    readAs: [genes.readAs, ...(matrices.readAs === null ? [] : [matrices.readAs])].join('; '),
  };
}

/** A sample whose lists were read, so that they are not read again. */
const alreadyRead = (sample, { notes: said, ...map }) => ({
  ...sample,
  async lists(notes) {
    notes.push(...said);
    return map;
  },
});

/**
 * @typedef {Object} SamplesLook
 * @property {number} cells - All of them together
 * @property {Said[]} differ - What a person should know before they are joined, the most telling first
 * @property {boolean} comparable - Whether their values are of one kind: a gene of one can be held against the same gene of another
 * @property {boolean} refused - Whether they can be no dataset together; `differ` says why
 * @property {SampleSource[]} samples - The samples, with what was read of them
 */

/**
 * Look at samples before they are joined.
 *
 * @param {ReadonlyArray<SampleSource>} samples - Two or more, in the order the dataset has them
 * @param {{activity?: Object|null}} [options]
 * @returns {Promise<SamplesLook>}
 */
export async function lookAtSamples(samples, options = {}) {
  const maps = await listsOf(samples, options);
  const read = samples.map((sample, i) => alreadyRead(sample, maps[i]));
  const cells = maps.reduce((sum, map) => sum + map.cells.length, 0);
  try {
    const { differ, matrices } = await joinedOf(maps);
    return { cells, differ: [...differ, ...columnsApart(maps)], comparable: matrices.mixed[0] === null, refused: false, samples: read };
  } catch (error) {
    if (!(error instanceof RObjectRefusal)) throw error;
    return { cells, differ: [{ text: `Not one dataset: ${lowerFirst(LAYOUT_REASONS[error.reason] ?? 'the samples do not fit')}`, detail: error.message, tone: 'warning' }], comparable: false, refused: true, samples: read };
  }
}
