/**
 * The sheet of a study's samples: a table beside their folders or files with
 * a row a sample (`sample_id, condition, donor, batch`; the CSV `cellranger
 * aggr` is given), whose columns are facts of every cell of the sample.
 *
 * It is told by what it says and not by its name: one of its columns names
 * the samples (`data/category-table.js` `columnsNaming`), as they are called
 * here, or by words of their paths (`T1` for `GSM111_T1_d0/`,
 * `/data/S1/outs/molecule_info.h5` for `S1/`), and most of the samples or
 * most of its rows are found by it. A table whose rows are cells repeats
 * each sample, names none by it, and is read as one of cells.
 *
 * What a person says when they add such a table by hand (which column, what
 * is a number, `app/ui/modules/from-table-dialog.js`) is settled here only
 * where nothing else can be meant, and said with the dataset: a name spelled
 * otherwise, a number that may be two and stays a word, a column that says
 * two things of one sample and is not read of it.
 *
 * @module data/anndata/transcode/sample-sheet
 */

import { categoriesOfNames, columnsNaming, factsOfTable, isLikelyOf, readColumn } from '../../category-table.js';
import { matrixNaming } from '../../matrix-market-files.js';
import { sampleFieldRank } from '../../../utils/field-names.js';
import { isClusteringColumn } from './tables.js';
import { textPieces } from '../../../formats/text/lines.js';
import { tableOfText, textOfBytes } from '../../../formats/text/table-text.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { countNoun, formatCountOf, formatNamesTogether } from '../../../utils/format-units.js';
import { PLACES, placePath } from '../../../words/place-names.js';

/** A table of text, as it is or compressed. */
const TABLE_FILE = /\.(csv|tsv|txt)(\.gz|\.bz2|\.xz)?$/i;
const SLASH = /[\\/]/;
/** Where a file or a folder lies: a path from a root, or one that ends as a file's name does. */
const LOCATION = /^(\/|~\/|\.{1,2}\/|[a-z]:\\|[a-z0-9]+:\/\/)|[\\/].*\.[a-z0-9]+$/i;

const folderOf = path => path.slice(0, path.lastIndexOf('/') + 1);

/**
 * The files of a folder that may be the sheet of its samples: tables that
 * lie beside or above every one of them.
 *
 * @param {Iterable<string>} paths
 * @param {ReadonlyArray<string>} samples - Their matrices' paths
 * @returns {string[]}
 */
export function sheetsBeside(paths, samples) {
  return [...paths].filter(path => TABLE_FILE.test(path) && samples.every(sample => sample !== path && sample.startsWith(folderOf(path)))).sort();
}

/**
 * The table a text file holds, or null as soon as its first piece shows that
 * `may` answers false: a table of cells may be of any size, and is not read
 * for this.
 *
 * @param {{size: number, read: Function}} reader
 * @param {(rows: string[][]) => boolean} may
 * @param {{signal: AbortSignal|null}} options
 */
async function tableIf(reader, may, options) {
  const pieces = [];
  let size = 0;
  for await (const piece of await textPieces(reader, options)) {
    if (pieces.length === 0 && !may(tableOfText(textOfBytes(piece)).rows)) return null;
    pieces.push(piece.slice());
    size += piece.length;
  }
  const bytes = allocateTypedArray(Uint8Array, size, 'A table of samples');
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return tableOfText(textOfBytes(bytes));
}

/**
 * Which sample each of `names` is: called so, spelled so (`categoriesOfNames`),
 * or the one sample whose path has its words. A sample two names would
 * mean is found by neither.
 *
 * @returns {Map<string, {at: number, spelled: boolean}>}
 */
function samplesNamed(names, samples) {
  const found = new Map([...categoriesOfNames(names, samples.map(({ name }) => name))].map(([name, { category, spelled }]) => [name, { at: category, spelled }]));
  const taken = new Set([...found.values()].map(({ at }) => at));
  const { named } = matrixNaming(samples.map(({ path }) => path));
  const byWords = new Map();
  for (const name of names) {
    if (found.has(name)) continue;
    const at = new Set(name.split(SLASH).flatMap(part => named(part)?.at ?? []));
    if (at.size !== 1) continue;
    const [sample] = at;
    if (!taken.has(sample)) byWords.set(sample, [...(byWords.get(sample) ?? []), name]);
  }
  for (const [at, those] of byWords) if (those.length === 1) found.set(those[0], { at, spelled: true });
  return found;
}

/**
 * A table's rows with the column that names the samples in their own names;
 * null for a table in which none does.
 *
 * @returns {{rows: string[][], by: number, said: Map<string, string>}|null} `said`: how the table writes a sample that it
 *   writes otherwise, by the sample
 */
function namedBySamples(rows, samples) {
  const [header = []] = rows;
  let best = null;
  header.forEach((_, column) => {
    const found = samplesNamed([...new Set(rows.map(row => row[column]).filter(name => name !== ''))], samples);
    if (found.size === 0) return;
    // Samples called by numbers alone are named by a column that says it is one of samples: clusters are numbered as well.
    if ([...found.keys()].every(name => /^\d+$/.test(name)) && sampleFieldRank(header[column]) === null) return;
    const nameOf = text => (found.has(text) ? samples[found.get(text).at].name : text);
    const own = rows.map(row => row.map((text, at) => (at === column ? nameOf(text) : text)));
    const pair = columnsNaming(own.slice(found.has(header[column]) ? 0 : 1), [{ key: 'sample', categories: samples.map(({ name }) => name) }])
      .find(each => each.column === column);
    if (pair === undefined || pair.found < 2 || !isLikelyOf(pair, { ofDonors: true })) return;
    const exact = [...found.values()].filter(({ spelled }) => !spelled).length;
    if (best !== null && (pair.shared < best.shared || (pair.shared === best.shared && exact <= best.exact))) return;
    const said = new Map([...found].filter(([, { spelled }]) => spelled).map(([name, { at }]) => [samples[at].name, name]));
    best = { rows: own, by: column, said, shared: pair.shared, exact };
  });
  return best;
}

/**
 * What a fact is: a number of each sample, or a word. A name of a donor, a
 * library or a batch says which one, however much it looks like a number.
 */
function valuesOf({ name, texts }, separator) {
  const read = readColumn(texts, separator);
  const twoWays = read.twoWays !== null && read.decimal === null ? read.twoWays : null;
  const names = sampleFieldRank(name) !== null || isClusteringColumn(name);
  return read.kind === 'continuous' && twoWays === null && !names ? { numbers: read.numbers, twoWays: null } : { numbers: null, twoWays: names ? null : twoWays };
}

/**
 * The sheet a file is, or null where it is none.
 *
 * @param {string} path
 * @param {{size: number, read: Function, identity: Object}} reader
 * @param {ReadonlyArray<{name: string, path: string}>} samples
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<SampleSheet|null>}
 *
 * @typedef {Object} SampleSheet
 * @property {string} path
 * @property {Object} identity - The file's
 * @property {string} by - The column that names the samples
 * @property {ReadonlyArray<{name: string, texts: Array<string|null>, numbers: number[]|null}>} facts - One value a sample
 * @property {string[]} notes - What of it is not read
 * @property {string[]} asides - How it was read, where another reading was possible
 */
async function readSheet(path, reader, samples, { signal = null } = {}) {
  const read = await tableIf(reader, rows => namedBySamples(rows, samples) !== null, { signal });
  const named = read === null ? null : namedBySamples(read.rows, samples);
  if (named === null) return null;
  const { separator } = read;
  const names = samples.map(({ name }) => name);
  const table = factsOfTable({ rows: named.rows, separator }, named.by, names);
  const notes = [];
  const asides = [];
  const facts = [];
  const files = [];
  const words = [];
  for (const { name, texts, differ } of table.columns) {
    const said = texts.filter(text => text !== null);
    if (differ.size > 0) notes.push(`${path} says several things of ${formatNamesTogether([...differ.keys()].map(at => names[at]))} in its column ${name}, which ${differ.size === 1 ? 'has' : 'have'} no value of it.`);
    if (said.length === 0) continue;
    // Where a sample's file lies is no fact about it.
    if (said.every(text => LOCATION.test(text))) {
      files.push(name);
      continue;
    }
    const { numbers, twoWays } = valuesOf({ name, texts }, separator);
    if (twoWays !== null) words.push(`${name} ("${twoWays}")`);
    facts.push({ name, texts, numbers });
  }
  if (named.said.size > 0) asides.push(`which calls ${formatNamesTogether([...named.said].map(([sample, text]) => `${sample} "${text}"`))}`);
  if (words.length > 0) asides.push(`the numbers of ${words.join(', ')} can be read in two ways and are kept as words`);
  if (files.length > 0) asides.push(`without ${files.join(', ')}, where files lie`);
  const without = names.filter((_, at) => table.names[at] === null);
  if (without.length > 0) notes.push(`${path} says nothing of ${formatNamesTogether(without)}, whose cells have no value in its fields.`);
  if (table.unused.length > 0) notes.push(`${path} names ${formatCountOf(table.unused.length, 'sample')} that ${table.unused.length === 1 ? 'is' : 'are'} not here: ${formatNamesTogether(table.unused)}.`);
  return facts.length === 0 ? null : { path, identity: reader.identity, by: table.by, facts, notes, asides };
}

/**
 * The sheets among `paths`.
 *
 * @param {ReadonlyArray<string>} paths - `sheetsBeside`'s
 * @param {(path: string) => Object} readerOf
 * @param {ReadonlyArray<{name: string, path: string}>} samples - Those that open together, in their order
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<SampleSheet[]>}
 */
export async function sheetsOf(paths, readerOf, samples, options) {
  const sheets = [];
  for (const path of paths) {
    const sheet = await readSheet(path, readerOf(path), samples, options);
    if (sheet !== null) sheets.push(sheet);
  }
  return sheets;
}

/** A fact as a column of `count` cells, each with what is said of its sample, `sampleOf`: no value where nothing is. */
function columnOfFact({ texts, numbers }, count, sampleOf) {
  const categories = [...new Set(texts.filter(text => text !== null))];
  if (numbers !== null) {
    const values = allocateTypedArray(Float64Array, count, 'Cell column');
    for (let cell = 0; cell < count; cell++) values[cell] = numbers[sampleOf(cell)];
    return { kind: 'numbers', values };
  }
  const codeOf = texts.map(text => (text === null ? -1 : categories.indexOf(text)));
  const codes = allocateTypedArray(Int32Array, count, 'Category codes');
  for (let cell = 0; cell < count; cell++) codes[cell] = codeOf[sampleOf(cell)];
  return { kind: 'categorical', codes, categories, ordered: false };
}

/**
 * What of the sheets is read beside the columns `taken`: a fact of a name
 * the cells have already is not.
 */
function factsBeside(sheets, taken) {
  const names = new Set(taken);
  const facts = [];
  const notes = [];
  const readAs = [];
  for (const { path, by, facts: own, notes: said, asides } of sheets) {
    const read = own.filter(({ name }) => !names.has(name));
    const left = own.filter(({ name }) => names.has(name)).map(({ name }) => name);
    for (const fact of read) names.add(fact.name);
    facts.push(...read);
    if (read.length > 0) readAs.push(`${path}: ${read.map(({ name }) => name).join(', ')} of each sample, by its column ${by}${asides.length === 0 ? '' : ` (${asides.join('; ')})`}`);
    if (left.length > 0) notes.push(`${path}: ${countNoun(left.length, 'the column', 'the columns')} ${left.join(', ')} ${left.length === 1 ? 'was' : 'were'} not read: the cells have ${left.length === 1 ? 'one' : 'some'} of that name.`);
    notes.push(...said);
  }
  return { facts, notes, readAs };
}

/**
 * The facts of the sheets as columns of each sample's cells, beside the
 * columns it has.
 *
 * @param {ReadonlyArray<SampleSheet>} sheets
 * @param {ReadonlyArray<{cells: ReadonlyArray<string>, columns: ReadonlyArray<{name: string, column: Object}>}>} samples
 * @returns {{columns: Array<Array<{name: string, column: Object}>>, notes: string[], readAs: string[]}} `columns`: each sample's, its own first
 */
export function columnsWithFacts(sheets, samples) {
  const { facts, notes, readAs } = factsBeside(sheets, samples.flatMap(({ columns }) => columns.map(({ name }) => name)));
  const columns = samples.map(({ cells, columns: own }, sample) => [...own, ...facts.map(({ name, texts, numbers }) => ({
    name, column: columnOfFact({ texts: [texts[sample]], numbers: numbers === null ? null : [numbers[sample]] }, cells.length, () => 0),
  }))]);
  return { columns, notes, readAs };
}

/**
 * The facts of the sheets as columns of cells that lie in one matrix.
 *
 * @param {ReadonlyArray<SampleSheet>} sheets
 * @param {{codes: ArrayLike<number>, taken: Iterable<string>}} cells - The sample of each, and the names of their columns
 * @returns {{columns: Array<{name: string, column: Object}>, notes: string[]}}
 */
export function factsOfCells(sheets, { codes, taken }) {
  const { facts, notes } = factsBeside(sheets, taken);
  return { columns: facts.map(fact => ({ name: fact.name, column: columnOfFact(fact, codes.length, cell => codes[cell]) })), notes };
}

/** Where a person says of each sample what no table beside them did. */
export const FACTS_LATER = `what is known of each, such as its condition or donor, is added with "Add facts from a table…" in ${placePath(PLACES.analysis)} › Samples`;
