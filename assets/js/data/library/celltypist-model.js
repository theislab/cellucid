/**
 * The library's kind `celltypist-model`: a CellTypist model, one logistic
 * regression a cell type over genes scaled by their mean and deviation, as
 * JSON on one line (the library's README, "Cell type models"). A person's
 * own is read into that form by `own-celltypist-model.js`.
 */

import { bytesOfBase64 } from '../../utils/byte-text.js';
import { isPlainRecord } from '../../utils/exact-record.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { textOfContent } from './table-text.js';

/**
 * @typedef {Object} CelltypistModel
 * @property {ReadonlyMap<string, string|number|boolean|null>} description - What the model says of itself, in its order: `date`, `details`, `source`, …
 * @property {number|null} cells - How many cells it was trained on; null where it does not say
 * @property {string[]} types - The cell types, in the model's order
 * @property {string[]} genes - The genes, in the model's order
 * @property {Float32Array|Float64Array} weights - A row a type, a column a gene, as precise as the file has them
 * @property {Float32Array|Float64Array} intercepts - One a type
 * @property {Float32Array|Float64Array} means - One a gene
 * @property {Float32Array|Float64Array} scales - One a gene, each above 0
 * @property {{types: number, genes: number, cells?: number}} counts
 */

/** The types an array of numbers is written as. */
const NUMBERS = Object.freeze({ f32: Float32Array, f64: Float64Array });

/** The arrays of a model, by their field. */
export const MODEL_ARRAYS = /** @type {const} */ (['weights', 'intercepts', 'means', 'scales']);

/** Why a file holds no whole model: a rule's code and its facts (`own-celltypist-model.js` words them). */
export class ModelNotWhole extends Error {
  /** @param {string} code @param {Record<string, string|number>} [facts] */
  constructor(code, facts = {}) {
    super(code);
    this.name = 'ModelNotWhole';
    this.code = code;
    this.facts = facts;
  }
}

/**
 * The model of its fields, checked to be whole: as many numbers as its types
 * and genes ask, each finite. A model of two types may hold the second's
 * weights alone, as scikit-learn keeps them: the first's are those negated.
 *
 * @param {{description: Map<string, any>, cells: unknown, types: unknown, genes: unknown, weights: any, intercepts: any, means: any, scales: any}} fields
 * @returns {CelltypistModel} Refused (`ModelNotWhole`) where it is not
 */
export function wholeModel({ description, cells, types, genes, weights, intercepts, means, scales }) {
  for (const what of ['cell type', 'gene']) {
    const names = what === 'gene' ? genes : types;
    if (!Array.isArray(names) || !names.every(name => typeof name === 'string' && name.trim() !== '')) throw new ModelNotWhole('unnamed', { what });
    const seen = new Set();
    for (const name of names) {
      if (seen.has(name)) throw new ModelNotWhole('named-twice', { what, name });
      seen.add(name);
    }
  }
  const [T, G] = [/** @type {string[]} */ (types).length, /** @type {string[]} */ (genes).length];
  if (T < 2 || G === 0) throw new ModelNotWhole('too-small');
  if (T === 2 && weights?.length === G && intercepts?.length === 1) {
    const second = weights;
    weights = allocateTypedArray(second.constructor, 2 * G, 'the weights of a model of two types');
    second.forEach((weight, gene) => {
      weights[gene] = -weight;
      weights[G + gene] = weight;
    });
    intercepts = intercepts.constructor.of(-intercepts[0], intercepts[0]);
  }
  const held = { weights, intercepts, means, scales };
  for (const [name, asked] of /** @type {Array<[keyof typeof held, number]>} */ ([['weights', T * G], ['intercepts', T], ['means', G], ['scales', G]])) {
    const values = held[name];
    if (!(values instanceof Float32Array || values instanceof Float64Array)) throw new ModelNotWhole('no-numbers', { name });
    if (values.length !== asked) throw new ModelNotWhole('other-size', { name, held: values.length, asked, types: T, genes: G });
    if (!values.every(Number.isFinite)) throw new ModelNotWhole('not-finite', { name });
  }
  if (!scales.every(scale => scale > 0)) throw new ModelNotWhole('scale-not-positive');
  const known = Number.isSafeInteger(cells) && /** @type {number} */ (cells) >= 0;
  if (!known && cells !== null) throw new ModelNotWhole('cells-not-counted');
  return {
    description, cells: /** @type {number|null} */ (cells), types: /** @type {string[]} */ (types), genes: /** @type {string[]} */ (genes),
    ...held, counts: { types: T, genes: G, ...(known ? { cells: /** @type {number} */ (cells) } : {}) },
  };
}

/** The fields of a model a JSON text holds, and what else it holds, by its key; `numbers` reads one of its arrays, given how many genes there are. */
export function fieldsOfJson(text, numbers) {
  let given;
  try {
    given = JSON.parse(text);
  } catch {
    throw new ModelNotWhole('no-json');
  }
  if (!isPlainRecord(given)) throw new ModelNotWhole('no-model');
  const { description = {}, cells = null, types, genes, ...others } = given;
  const arrays = /** @type {Record<typeof MODEL_ARRAYS[number], any>} */ ({});
  for (const name of MODEL_ARRAYS) {
    arrays[name] = numbers(others[name], Array.isArray(genes) ? genes.length : 0);
    delete others[name];
  }
  return { fields: { description: new Map(Object.entries(description ?? {})), cells, types, genes, ...arrays }, others: Object.keys(others) };
}

/** The numbers `{type, base64}` holds, or null when it holds none. */
export function unpackedNumbers(packed) {
  if (!isPlainRecord(packed) || typeof packed.base64 !== 'string' || (packed.type !== 'f32' && packed.type !== 'f64')) return null;
  let bytes;
  try {
    bytes = bytesOfBase64(packed.base64);
  } catch {
    return null;
  }
  const numbers = NUMBERS[packed.type];
  return bytes.length % numbers.BYTES_PER_ELEMENT === 0 ? new numbers(bytes.buffer) : null;
}

/**
 * The model of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content
 * @returns {CelltypistModel|null}
 */
export function parseCelltypistModel(content) {
  try {
    return wholeModel(fieldsOfJson(textOfContent(content), unpackedNumbers).fields);
  } catch (error) {
    if (error instanceof ModelNotWhole) return null;
    throw error;
  }
}

/**
 * A model on some of its genes, as the program that predicts reads it
 * (`numerics/programs/linear-model.js`): of each gene in `rows` its weight
 * for every type, its mean and its scale.
 *
 * @param {CelltypistModel} model
 * @param {ArrayLike<number>} rows - Which of the model's genes each gene read is
 * @returns {{weights: Float64Array, mean: Float64Array, scale: Float64Array, intercept: Float64Array}} `weights`: a row of the types a gene
 */
export function modelOnGenes({ types, genes, weights, intercepts, means, scales }, rows) {
  const [T, G] = [types.length, genes.length];
  const placed = allocateTypedArray(Float64Array, rows.length * T, 'the weights of a model on the genes read');
  for (let at = 0; at < rows.length; at++) for (let t = 0; t < T; t++) placed[at * T + t] = weights[t * G + rows[at]];
  return { weights: placed, mean: Float64Array.from(rows, row => means[row]), scale: Float64Array.from(rows, row => scales[row]), intercept: Float64Array.from(intercepts) };
}
