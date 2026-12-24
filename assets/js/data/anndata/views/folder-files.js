/**
 * The files of a folder format beside its matrix: which matrix each sample
 * of the folder has, a table of its cells, a JSON file of a few facts.
 *
 * @module data/anndata/views/folder-files
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { isParquetName, readParquetTable } from '../transcode/parquet-table.js';
import { readTable } from '../transcode/tables.js';
import { LayoutRefusal } from './refusal.js';

/**
 * The matrix files of a picked folder, one for each sample it holds, by
 * path: the first of `names` in each folder that has one. A folder with a
 * matrix is one sample whatever lies below it; `S1/outs/` beside `S2/outs/`,
 * or `cellranger multi`'s `per_sample_outs/<sample>/count/`, are several.
 *
 * @param {Map<string, File>} files - Every file by its path below the folder
 * @param {ReadonlyArray<string>} names - What a matrix is called, preferred first
 * @returns {Array<{path: string, file: File, base: string}>} `base`: the folder the file is in, `''` or ending in `/`
 */
export function matrixFilesOf(files, names) {
  const byFolder = new Map();
  for (const wanted of names) {
    for (const [path, file] of files) {
      if (path !== wanted && !path.endsWith(`/${wanted}`)) continue;
      const base = path.slice(0, path.length - wanted.length);
      if (!byFolder.has(base)) byFolder.set(base, { path, file, base });
    }
  }
  const within = base => [...byFolder.keys()].some(other => other !== base && base.startsWith(other));
  return [...byFolder.values()].filter(({ base }) => !within(base)).sort((left, right) => (left.path < right.path ? -1 : 1));
}

/**
 * One table of the cells, its rows matched to them: comma-separated text
 * (`readTable`), or Parquet by its name (`readParquetTable`). An empty or
 * ragged one is refused.
 *
 * @param {{size: number, read: Function}} reader
 * @param {string} label - What messages call the file
 * @param {{cells: import('../../../utils/string-index.js').StringIndex, header?: boolean, asText?: (name: string, index: number) => boolean,
 *   signal?: AbortSignal|null, activity?: Object|null}} options - `cells`: the cells' names; `header`: whether the first line
 *   names the columns; `asText`: the columns read as labels
 */
export async function readCellTable(reader, label, { cells, header = true, asText = () => false, signal = null, activity = null }) {
  const table = isParquetName(label)
    ? await readParquetTable(reader, { cells, label, asText, signal, activity })
    : await readTable(reader, { cells, header, asText, signal, activity });
  if (table.names.length === 0) throw new LayoutRefusal(`${label} is empty.`, { reason: 'outs-csv' });
  if (table.ragged !== null) {
    throw new LayoutRefusal(`${label} line ${table.ragged.line} has ${formatCountOf(table.ragged.fields, 'field')} where its header has ${table.names.length}.`, { reason: 'outs-csv' });
  }
  return table;
}

/**
 * The record a JSON file holds.
 *
 * @param {{size: number, read: Function}} reader
 * @param {string} label - What messages call the file
 * @param {string} what - What it should hold (`scale factors`)
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} options
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readJsonRecord(reader, label, what, options) {
  let read;
  try {
    read = JSON.parse(new TextDecoder().decode(await reader.read(0, reader.size, options)));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (!isObjectRecord(read)) throw new LayoutRefusal(`${label} holds no ${what}: it is no JSON object.`, { reason: 'outs-json' });
  return read;
}
