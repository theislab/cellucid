/**
 * A person's own CellTypist model as a file of the library
 * (`celltypist-model.js`): the `.pkl` CellTypist writes (`Model.write`), or a
 * JSON file of a model's fields. The `.pkl` is read as data and nothing of it
 * is run (`pickle.js`): it may hold numpy's arrays and the records
 * scikit-learn keeps of a classifier and a scaler, of which the model's own
 * fields are read. It is written in the library's form number for number, so
 * a published model a person opens is the library's own file of it, with its
 * licence.
 */

import { base64OfBytes } from '../../utils/byte-text.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { MODEL_ARRAYS, ModelNotWhole, fieldsOfJson, unpackedNumbers, wholeModel } from './celltypist-model.js';
import { unreadableFile } from './library-refused.js';
import { textOfOwnFile } from './own-text.js';
import { PickleRefused, PickledRecord, readPickle } from './pickle.js';
import { bytesOfText } from './table-text.js';

/** @typedef {import('./celltypist-model.js').CelltypistModel} CelltypistModel */

/** Why a model is not whole (`ModelNotWhole`), as the end of a sentence that begins with its file. */
const WHY_NOT_WHOLE = Object.freeze({
  'no-json': () => 'is no whole JSON',
  'no-model': () => 'holds no model',
  'no-classifier': () => 'holds no "Model" and "Scaler_", which a CellTypist model does',
  unnamed: ({ what }) => `holds a ${what} without a name`,
  'named-twice': ({ what, name }) => `names the ${what} "${name}" twice`,
  'too-small': () => 'needs two cell types and a gene at least',
  'no-numbers': ({ name }) => `holds no ${name}${name === 'weights' ? ' of a row a cell type and a column a gene' : ''}`,
  'other-size': ({ name, held, asked, types, genes }) => `holds ${formatCount(held)} ${name}, where its ${formatCountOf(types, 'type')} and ${formatCountOf(genes, 'gene')} ask for ${formatCount(asked)}`,
  'not-finite': ({ name }) => `has one of its ${name} that is no finite number`,
  'scale-not-positive': () => 'has a scale that is not above 0',
  'cells-not-counted': () => 'does not say in a whole number how many cells it was trained on',
});

/** Whether a value is one a model's description holds. */
const isWord = value => value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);

/** A model in the library's form. @param {CelltypistModel} model */
function writtenModel({ description, cells, types, genes, ...held }) {
  const word = JSON.stringify;
  const packed = name => {
    const values = held[name];
    return `{"type":"${values instanceof Float32Array ? 'f32' : 'f64'}","base64":"${base64OfBytes(new Uint8Array(values.buffer, values.byteOffset, values.byteLength))}"}`;
  };
  // Written key by key: an object would move a key that reads as a number to its front.
  const said = [...description].map(([key, value]) => `${word(key)}:${word(value)}`).join(',');
  return bytesOfText(`{"description":{${said}},"cells":${word(cells)},"types":${word(types)},"genes":${word(genes)},${MODEL_ARRAYS.map(name => `"${name}":${packed(name)}`).join(',')}}\n`);
}

/**
 * What a model's `.pkl` names: how numpy, before its version 2 and since,
 * writes an array and a number, and scikit-learn's records, with the loss a
 * classifier trained by gradient descent keeps (compiled, its module calls
 * itself `_loss`) and the random numbers one may be given.
 */
const NUMPY_NAMES = new Set([
  'numpy.ndarray', 'numpy.dtype', 'builtins.str',
  ...['numpy.core', 'numpy._core'].flatMap(core => [`${core}.multiarray._reconstruct`, `${core}.multiarray.scalar`, `${core}.numeric._frombuffer`]),
]);
const RECORD_NAMES = /^(sklearn\.(linear_model|preprocessing|_loss)\.|_loss\.Cy|numpy\.random\.)/;
const expects = name => NUMPY_NAMES.has(name) || RECORD_NAMES.test(name);

/** How a dtype's numbers are read from a DataView, by its code. */
const READ = Object.freeze({
  f4: 'getFloat32', f8: 'getFloat64', i4: 'getInt32', i8: 'getBigInt64', u4: 'getUint32', u8: 'getBigUint64',
});

/** A pickled numpy dtype: its code (`f8`, `O8`, `U12`) and whether its numbers have the highest byte first; null when it is none. */
function dtypeOf(record) {
  if (!(record instanceof PickledRecord) || record.of !== 'numpy.dtype' || typeof record.args[0] !== 'string') return null;
  return { code: record.args[0], bigEndian: Array.isArray(record.state) && record.state[1] === '>' };
}

/** The values `bytes` holds of a dtype, one after another: numbers, or texts of a fixed width; null for another dtype. */
function valuesOf({ code, bigEndian }, bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (/^U\d+$/.test(code)) {
    // UTF-32, padded with zeros.
    const width = 4 * Number(code.slice(1));
    return Array.from({ length: width === 0 ? 0 : bytes.byteLength / width }, (_, at) => {
      let text = '';
      for (let place = at * width; place < (at + 1) * width; place += 4) {
        const point = view.getUint32(place, !bigEndian);
        if (point === 0 || point > 0x10ffff) break;
        text += String.fromCodePoint(point);
      }
      return text;
    });
  }
  if (!Object.hasOwn(READ, code)) return null;
  const size = Number(code[1]);
  const values = new (code === 'f4' ? Float32Array : Float64Array)(Math.floor(bytes.byteLength / size));
  for (let at = 0; at < values.length; at++) values[at] = Number(view[READ[code]](at * size, !bigEndian));
  return values;
}

/** A pickled numpy array: its shape and its values, by rows whatever order it was kept in; null when it is none. */
function arrayOf(record) {
  if (!(record instanceof PickledRecord)) return null;
  let shape;
  let dtype;
  let byColumns;
  let held;
  if (record.of.endsWith('.multiarray._reconstruct') && Array.isArray(record.state)) [, shape, dtype, byColumns, held] = record.state;
  else if (record.of.endsWith('.numeric._frombuffer')) {
    [held, dtype, shape] = record.args;
    byColumns = record.args[3] === 'F';
  }
  const kind = dtypeOf(dtype);
  if (kind === null || !Array.isArray(shape) || !shape.every(size => Number.isSafeInteger(size))) return null;
  const values = Array.isArray(held) ? held.map(wordOf) : held instanceof Uint8Array ? valuesOf(kind, held) : null;
  if (values === null || values.length !== shape.reduce((sum, size) => sum * size, 1)) return null;
  if (!byColumns || shape.length !== 2) return { shape, values };
  const [rows, columns] = shape;
  return { shape, values: values.map((_, at) => values[(at % columns) * rows + Math.floor(at / columns)]) };
}

/** A number or a text numpy holds, as itself; what else there is, unchanged. */
function wordOf(value) {
  if (!(value instanceof PickledRecord) || !value.of.endsWith('.multiarray.scalar')) return value;
  const kind = dtypeOf(value.args[0]);
  return kind === null || !(value.args[1] instanceof Uint8Array) ? value : valuesOf(kind, value.args[1])?.[0] ?? value;
}

/** A name numpy holds, where a number (a cluster's) is one too; null for what is none. */
function nameOf(value) {
  const word = wordOf(value);
  return typeof word === 'string' ? word : typeof word === 'number' ? String(word) : null;
}

/** The fields of the model a `.pkl` holds. */
function fieldsOfPickle(bytes) {
  const held = readPickle(bytes, expects);
  const stateOf = record => (record instanceof PickledRecord && record.state instanceof Map ? record.state : null);
  const fields = held instanceof Map ? held : new Map();
  const [classifier, scaler] = [stateOf(fields.get('Model')), stateOf(fields.get('Scaler_'))];
  if (classifier === null || scaler === null) throw new ModelNotWhole('no-classifier');
  const names = value => { const array = arrayOf(value); return array === null ? undefined : Array.from(array.values, nameOf); };
  const numbers = value => arrayOf(value)?.values;
  const description = fields.get('description');
  const genes = names(classifier.get('features'));
  const weights = arrayOf(classifier.get('coef_'));
  // A scaler that met missing values keeps the count of every gene.
  const seen = wordOf(scaler.get('n_samples_seen_'));
  const cells = typeof seen === 'number' ? seen : Array.from(numbers(seen) ?? []).reduce((most, count) => Math.max(most, count), -1);
  return {
    description: new Map((description instanceof Map ? [...description] : []).map(([key, value]) => [String(key), wordOf(value)])),
    cells: Number.isSafeInteger(cells) && cells >= 0 ? cells : null,
    types: names(classifier.get('classes_')), genes, weights: weights?.shape[1] === genes?.length ? weights?.values : null, intercepts: numbers(classifier.get('intercept_')),
    // A scaler made without the means takes none away, though it may hold them.
    means: scaler.get('with_mean') === false ? allocateTypedArray(Float64Array, genes?.length ?? 0, 'the means of a model') : numbers(scaler.get('mean_')),
    scales: numbers(scaler.get('scale_')),
  };
}

/** The numbers of a person's own JSON: packed as the library's are, a list, or a list of rows of `columns` numbers each. */
function ownNumbers(given, columns) {
  if (!Array.isArray(given)) return unpackedNumbers(given);
  if (given.some(row => Array.isArray(row) && row.length !== columns)) return null;
  const flat = given.flat();
  return flat.every(value => typeof value === 'number') ? Float64Array.from(flat) : null;
}

/** A person's own model in the library's form, from its fields; `others`: what else its file holds, by name. */
function ownModel(fields, others) {
  const said = [...fields.description];
  const model = wholeModel({ ...fields, description: new Map(said.filter(([, value]) => isWord(value))) });
  const left = [...others, ...said.filter(([, value]) => !isWord(value)).map(([key]) => key)];
  return { content: writtenModel(model), notes: left.length === 0 ? [] : [`Left out: ${left.map(key => `"${key}"`).join(', ')}, which says nothing of the model.`] };
}

/**
 * A person's own model in the library's form.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {import('./kinds.js').OwnContent}
 */
export function readOwnCelltypistModel(name, bytes) {
  try {
    if (bytes[0] === 0x80) return ownModel(fieldsOfPickle(bytes), []);
    const { text, note } = textOfOwnFile(name, bytes);
    if (!text.trimStart().startsWith('{')) throw unreadableFile(name, 'is not a CellTypist model: open the .pkl CellTypist\'s Model.write() makes, or a JSON file of one.');
    const { fields, others } = fieldsOfJson(text, ownNumbers);
    const { content, notes } = ownModel(fields, others);
    return { content, notes: note === null ? notes : [note, ...notes] };
  } catch (error) {
    if (error instanceof ModelNotWhole) throw unreadableFile(name, `is not a whole CellTypist model: it ${WHY_NOT_WHOLE[error.code](error.facts)}.`);
    if (!(error instanceof PickleRefused)) throw error;
    throw unreadableFile(name, error.asksFor === null
      ? 'cannot be read: the file is damaged, or not one CellTypist\'s Model.write() made.'
      : `is not a CellTypist model: it asks for ${error.asksFor}. Nothing in it was run.`);
  }
}
