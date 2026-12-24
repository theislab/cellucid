/**
 * A Parquet file's description of itself, its footer: how many rows, which
 * columns, and where the bytes of each column lie in each group of rows.
 *
 * @module formats/parquet/metadata
 */

import { formatCountOf } from '../../utils/format-units.js';
import { TYPE } from './encodings.js';
import { ParquetFormatError, ParquetUnsupportedError } from './errors.js';
import { readThrift } from './thrift.js';

/** What closes a file: the footer's length and these four letters. */
const TAIL_BYTES = 8;
const MAGIC = 'PAR1';
const ENCRYPTED = 'PARE';
/** Read at once from a file's end: the footer of a table of a few columns is in it. */
const FIRST_READ_BYTES = 64 * 1024;

const OPTIONAL = 1;
const REPEATED = 2;
/** `ConvertedType` of whole numbers without a sign, and the number of bits. */
const UNSIGNED = new Set([11, 12, 13, 14]);
/** The field of `LogicalType` an integer's is. */
const LOGICAL_INTEGER = 10;

/**
 * @typedef {Object} ParquetColumn
 * @property {string} name - Its path, the parts of a structure joined with a dot
 * @property {number} type - Its physical type (`encodings.js` `TYPE`)
 * @property {number} width - Bytes of a value of a fixed length
 * @property {boolean} unsigned - Whether its whole numbers have no sign
 * @property {number} defined - The definition level of a value that is there
 * @property {boolean} repeated - Whether a row holds a list of them
 * @property {ParquetPart[]} parts - Its bytes, a part for each group of rows
 *
 * @typedef {{rows: number, values: number, codec: number, start: number, length: number}} ParquetPart
 */

/** @param {unknown} value */
const textOf = value => (value instanceof Uint8Array ? new TextDecoder().decode(value) : '');
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/** The columns of a footer's schema, a tree written in order: a node says how many follow below it. */
function columnsOf(schema, label) {
  const columns = [];
  let next = 1;
  const below = (children, path, defined, repeated) => {
    for (let i = 0; i < children; i++) {
      const element = schema[next++];
      if (element === undefined) throw new ParquetFormatError('parquet-schema', `${label} names more columns than it describes.`);
      const own = [...path, textOf(element[4])];
      const level = defined + (element[3] === OPTIONAL || element[3] === REPEATED ? 1 : 0);
      const list = repeated || element[3] === REPEATED;
      if (element[5] > 0) {
        below(element[5], own, level, list);
        continue;
      }
      if (!(element[1] >= TYPE.BOOLEAN && element[1] <= TYPE.FIXED)) throw new ParquetFormatError('parquet-schema', `${label} is damaged: its column ${own.join('.')} is of no type there is.`);
      const integer = element[10]?.[LOGICAL_INTEGER];
      columns.push({
        name: own.join('.'), type: element[1], width: element[2] ?? 0, defined: level, repeated: list, parts: [],
        unsigned: UNSIGNED.has(element[6]) || (integer !== undefined && integer[2] === false),
      });
    }
  };
  below(schema[0]?.[5] ?? 0, [], 0, false);
  return columns;
}

/**
 * Read the footer.
 *
 * @param {{size: number, read: Function}} reader
 * @param {string} label - What messages call the file
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} options
 * @returns {Promise<{rows: number, columns: ParquetColumn[], about: Map<string, string>}>} `about`: what the writer says of the table, by name
 */
export async function readFooter(reader, label, options) {
  const { size } = reader;
  const first = Math.min(size, FIRST_READ_BYTES);
  let tail = await reader.read(size - first, first, options);
  const magic = first < TAIL_BYTES + MAGIC.length ? '' : textOf(tail.subarray(first - MAGIC.length));
  if (magic === ENCRYPTED) throw new ParquetUnsupportedError('Parquet encryption', `${label} is encrypted.`);
  if (magic !== MAGIC) throw new ParquetFormatError('parquet-signature', `${label} is no whole Parquet file: it does not end as one.`);
  const length = new DataView(tail.buffer, tail.byteOffset + first - TAIL_BYTES, 4).getUint32(0, true);
  if (length > size - TAIL_BYTES - MAGIC.length) throw new ParquetFormatError('parquet-footer-length', `${label} is damaged: its footer is longer than the file.`);
  if (length + TAIL_BYTES > first) tail = await reader.read(size - TAIL_BYTES - length, length + TAIL_BYTES, options);
  const { record } = readThrift(tail.subarray(tail.length - TAIL_BYTES - length, tail.length - TAIL_BYTES), 0, `The footer of ${label}`);
  const rows = count(record[3]);
  if (rows === null || !Array.isArray(record[2]) || !Array.isArray(record[4])) {
    throw new ParquetFormatError('parquet-footer', `${label} is damaged: its footer does not say what the file holds.`);
  }
  const columns = columnsOf(record[2], label);
  let total = 0;
  for (const group of record[4]) {
    const groupRows = count(group[3]);
    if (groupRows === null || group[1]?.length !== columns.length) throw new ParquetFormatError('parquet-row-group', `${label} is damaged: a group of its rows does not have every column.`);
    total += groupRows;
    columns.forEach((column, index) => {
      // A group of no rows has no pages, so no place for them.
      if (groupRows === 0) return;
      const chunk = group[1][index][3];
      // A dictionary stands before the pages that name its values.
      const start = Math.min(...[chunk?.[9], chunk?.[11]].filter(offset => offset > 0));
      const [bytes, values] = [count(chunk?.[7]), count(chunk?.[5])];
      if (bytes === null || values === null || !(start + bytes <= size)) {
        throw new ParquetFormatError('parquet-column-place', `${label} is damaged: its column ${column.name} lies outside the file.`);
      }
      if (!column.repeated && values !== groupRows) {
        throw new ParquetFormatError('parquet-rows', `${label} is damaged: its column ${column.name} does not have a value a row.`);
      }
      column.parts.push({ rows: groupRows, values, codec: chunk[4], start, length: bytes });
    });
  }
  if (total !== rows) throw new ParquetFormatError('parquet-rows', `${label} is damaged: it says it has ${formatCountOf(rows, 'row')}, and its groups have ${total}.`);
  const about = new Map((Array.isArray(record[5]) ? record[5] : []).map(entry => [textOf(entry?.[1]), textOf(entry?.[2])]));
  return { rows, columns, about };
}
