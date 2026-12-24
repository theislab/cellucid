/**
 * @fileoverview A table of facts about the categories of a field: a row a
 * donor (or a sample, a condition, a cluster), a column a fact. Which column
 * of the table names the categories, which row is of which category, and
 * what each other column says of them.
 *
 * **A name is found** as it is written, or spelled otherwise ("C1 A" for
 * "c1_A", "1" for "001"): in another case, with other separators, with zeros
 * before a number. Spelled otherwise it is taken only where nothing else
 * could be meant: exactly one name of the table and exactly one category are
 * written so, those found as written counted too. So no category is ever
 * given two names of the table, nor a name two categories.
 *
 * **Several rows of one category** are one when they say the same. A column
 * in which they differ says nothing certain of that category, and is not
 * read at all: neither the first row nor the last is the right one.
 *
 * **A column is numbers** when most of what it says are numbers; what is no
 * number there is told, and has no value. Numbers that name (a whole number
 * with zeros before it, or longer than the cells' numbers hold) are kept as
 * words.
 *
 * Pure: names and texts, no field and no sentence.
 *
 * @module data/category-table
 */

import { NUMBER_PLACE, decimalMarkOf, numberOfText, numberWordings, numbersInWording } from '../utils/label-numbers.js';
import { isMissingText } from './anndata/transcode/tables.js';

/** What a spreadsheet leaves in a cell whose formula failed. */
const FORMULA_ERROR = /^#(?:N\/A|VALUE!|REF!|DIV\/0!|NAME\?|NUM!|NULL!)$/;
const isMissing = text => isMissingText(text) || FORMULA_ERROR.test(text) || text === 'n/a';

/**
 * How a name reads whatever its case, its separators and the zeros before
 * its numbers: names of one reading are one name spelled otherwise. A name
 * that is a number is that number ("001", "1", "1.0"), and no other name
 * reads as one. A sign that says something (`+`, `>`, a minus at either end)
 * is kept.
 *
 * @param {string} name
 * @returns {string}
 */
function readingOfName(name) {
  const text = name.normalize('NFKC').trim().toLowerCase();
  // By its digits, never as a double: two long numbers may be one double.
  const number = /^(\d+)(?:[.,](\d+))?$/.exec(text);
  if (number !== null && !(number[2]?.length === 3 && text.includes(','))) {
    const decimals = (number[2] ?? '').replace(/0+$/, '');
    return `number ${number[1].replace(/^0+(?=\d)/, '')}${decimals === '' ? '' : `.${decimals}`}`;
  }
  const parts = text.replace(/(?<=[\p{L}\p{N}])[\s_.,:;/\\|#-]+(?=[\p{L}\p{N}])/gu, ' ').match(/\p{L}+|\d+|[^\s\p{L}\d]/gu) ?? [];
  return parts.map(part => part.replace(/^0+(?=\d)/, '')).join(' ');
}

/** Each distinct reading with how many of the names read so. */
function readingsOf(names) {
  const count = new Map();
  const readings = names.map(readingOfName);
  for (const reading of readings) count.set(reading, (count.get(reading) ?? 0) + 1);
  return { readings, count };
}

/**
 * Which category each name of a table is, as written or spelled otherwise.
 *
 * @param {ReadonlyArray<string>} names - Distinct names
 * @param {ReadonlyArray<string>} categories - Distinct labels
 * @returns {Map<string, {category: number, spelled: boolean}>} The names found
 */
export function categoriesOfNames(names, categories) {
  const place = new Map(categories.map((category, at) => [category, at]));
  const found = new Map();
  for (const name of names) if (place.has(name)) found.set(name, { category: place.get(name), spelled: false });
  if (found.size === names.length || found.size === categories.length) return found;
  const theirs = readingsOf(names);
  const ours = readingsOf(categories);
  const placeOfReading = new Map(ours.readings.map((reading, at) => [reading, at]));
  names.forEach((name, at) => {
    const reading = theirs.readings[at];
    if (found.has(name) || reading === '' || theirs.count.get(reading) !== 1 || ours.count.get(reading) !== 1) return;
    found.set(name, { category: placeOfReading.get(reading), spelled: true });
  });
  return found;
}

/** The distinct names a column of the table holds. */
const namesIn = (rows, column) => [...new Set(rows.map(row => row[column]).filter(name => name !== ''))];

/**
 * How well each column of the table names the categories of each field: the
 * pairs that find any, the best first. Best is the pair whose names and
 * categories are most nearly the same ones, not the one of most found:
 * patients 1 to 14 are found among 40 clusters as well. Of equals, the first
 * field. A column most of whose rows repeat a name (a sex, a site) says
 * something of its rows and names none of them.
 *
 * @param {ReadonlyArray<ReadonlyArray<string>>} rows - Without the header
 * @param {ReadonlyArray<{key: string, categories: ReadonlyArray<string>}>} fields
 * @returns {Array<{column: number, field: string, found: number, names: number, categories: number, shared: number}>} `names`:
 *   how many the column holds; `categories`: how many the field has
 */
export function columnsNaming(rows, fields) {
  const pairs = [];
  const width = rows[0]?.length ?? 0;
  for (const { key, categories } of fields) {
    for (let column = 0; column < width; column++) {
      const names = namesIn(rows, column);
      if (2 * names.length < rows.filter(row => row[column] !== '').length) continue;
      const found = categoriesOfNames(names, categories).size;
      if (found > 0) pairs.push({ column, field: key, found, names: names.length, categories: categories.length, shared: found / (names.length + categories.length - found) });
    }
  }
  return pairs.sort((left, right) => right.shared - left.shared);
}

/**
 * Whether a table nobody said is one of facts is likely to be: most of its
 * rows are named as categories of the field. Of donors a list may hold many
 * more than the dataset has, so most of the donors found is enough. A table
 * of counts whose rows happen to share a name or two with a field is none.
 *
 * @param {ReturnType<typeof columnsNaming>[number]} pair
 * @param {{ofDonors: boolean}} field
 * @returns {boolean}
 */
export function isLikelyOf({ found, names, categories }, { ofDonors }) {
  return 2 * found >= (ofDonors ? Math.min(names, categories) : names);
}

/**
 * How a column writes its numbers: the mark before the decimals, null while
 * nothing settles it, and a number that could be read with either
 * ("1,250"), null where none could.
 *
 * The other numbers of the column settle it, where they all show one mark.
 * Else the table's separator does: semicolons part the fields where a comma
 * stands before decimals, and a point does in a table parted by commas and in
 * what is typed. A table pasted from a spreadsheet (tabs) shows nothing.
 *
 * @param {ReadonlyArray<string>} texts
 * @param {string} separator
 * @returns {{decimal: '.'|','|null, twoWays: string|null}}
 */
function writingOf(texts, separator) {
  const marks = texts.map(decimalMarkOf);
  const own = ['.', ','].filter(mark => marks.includes(mark));
  const open = texts.filter((_, at) => marks[at] === 'either');
  const [comma, point] = [',', '.'].map(mark => open.some(text => text.includes(mark)));
  if (own.length === 1) return { decimal: own[0], twoWays: open.find(text => own[0] === ',' || text.includes(',')) ?? null };
  const bySeparator = comma === point ? null : comma ? (separator === ';' ? ',' : null) : separator === ',' || separator === '' ? '.' : null;
  return { decimal: own.length === 0 ? bySeparator : null, twoWays: open[0] ?? null };
}

/** Whether a whole number is longer than a value of the cells holds (24 bits). */
export const isTooLong = number => Number.isInteger(number) && Math.fround(number) !== number;

/**
 * What a column can be read as.
 *
 * @param {ReadonlyArray<string|null>} texts - Null: none
 * @param {string} [separator] - The table's
 * @param {'.'|','|null} [chosen] - The mark before the decimals, where a person said it
 * @returns {{kind: 'continuous'|'categorical', numbers: number[]|null, decimal: '.'|','|null, twoWays: string|null}} `numbers`: one a text,
 *   NaN where it says none; null when the column cannot be numbers. `kind`: what it is until a person says otherwise. `twoWays`: a text that is
 *   one number or another by the mark before its decimals, `decimal`; while that is null, `numbers` are no more than one of the two
 */
export function readColumn(texts, separator = '', chosen = null) {
  const said = texts.filter(text => text !== null);
  const distinct = [...new Set(said)];
  const writing = writingOf(distinct, separator);
  const { twoWays } = writing;
  const decimal = chosen ?? writing.decimal;
  let of = new Map(distinct.map(text => [text, numberOfText(text, { decimal: decimal ?? '.' })]));
  const read = () => distinct.filter(text => !Number.isNaN(of.get(text))).length;
  let first = 2 * read() > distinct.length && !distinct.some(text => /^0\d+$/.test(text));
  if (read() === 0) {
    const [most] = numberWordings(distinct);
    if (most !== undefined) {
      const numbers = numbersInWording(distinct, most.wording);
      of = new Map(distinct.map((text, at) => [text, numbers[at]]));
      // "63 y" is a number with its unit; "P1" is a name.
      first = most.wording.startsWith(NUMBER_PLACE) && read() === distinct.length;
    }
  }
  if (read() === 0 || [...of.values()].some(isTooLong)) return { kind: 'categorical', numbers: null, decimal, twoWays: null };
  return { kind: first ? 'continuous' : 'categorical', decimal, twoWays, numbers: texts.map(text => (text === null ? NaN : of.get(text))) };
}

/** The columns' names, each its own: one without a name is called by its place. */
function namesOfColumns(header) {
  const taken = new Set();
  return header.map((name, at) => {
    const base = name === '' ? `Column ${at + 1}` : name;
    let own = base;
    for (let n = 2; taken.has(own); n++) own = `${base} (${n})`;
    taken.add(own);
    return own;
  });
}

/**
 * The table as facts about `categories`, named by the table's column `by`.
 *
 * @param {{rows: ReadonlyArray<ReadonlyArray<string>>, separator?: string}} table - The header first
 * @param {number} by
 * @param {ReadonlyArray<string>} categories
 * @param {{letGo?: ReadonlySet<string>}} [options] - `letGo`: names spelled otherwise that a person said are not that category
 * @returns {{
 *   by: string,
 *   names: Array<{name: string, spelled: boolean, used: boolean}|null>,
 *   columns: Array<{name: string, texts: Array<string|null>, differ: Map<number, string[]>}>,
 *   unused: string[], unnamed: number,
 * }} `names`: each category's name in the table, `used` unless let go; `texts`: what a column says of each category, null where it says
 *   nothing or several things; `differ`: the categories of which it says several, with them; `unused`: the table's names of no category; `unnamed`: its rows
 *   without a name
 */
export function factsOfTable(table, by, categories, { letGo = new Set() } = {}) {
  const [header, ...below] = table.rows;
  // A table without a header: its first row names a category.
  const headed = !categories.includes(header[by]);
  const rows = headed ? below : table.rows;
  const columnNames = namesOfColumns(headed ? header : header.map(() => ''));
  const found = categoriesOfNames(namesIn(rows, by), categories);
  const names = categories.map(() => null);
  for (const [name, { category, spelled }] of found) names[category] = { name, spelled, used: !(spelled && letGo.has(name)) };
  const categoryOf = new Map(names.flatMap((entry, category) => (entry?.used ? [[entry.name, category]] : [])));
  const columns = columnNames.flatMap((name, column) => {
    if (column === by) return [];
    /** @type {string[][]} */
    const said = categories.map(() => []);
    for (const row of rows) {
      const category = categoryOf.get(row[by]);
      if (category === undefined || isMissing(row[column]) || said[category].some(text => sayTheSame(text, row[column]))) continue;
      said[category].push(row[column]);
    }
    return [{
      name,
      texts: said.map(texts => (texts.length === 1 ? texts[0] : null)),
      differ: new Map(said.flatMap((texts, category) => (texts.length > 1 ? [[category, texts]] : []))),
    }];
  });
  return {
    by: columnNames[by], names, columns,
    unused: namesIn(rows, by).filter(name => !categoryOf.has(name)),
    unnamed: rows.filter(row => row[by] === '').length,
  };
}

/** Whether two texts say one thing: the same text, or the same number ("63", "63.0"). */
function sayTheSame(left, right) {
  return left === right || numberOfText(left) === numberOfText(right);
}
