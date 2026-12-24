/**
 * @fileoverview What a table of ligand-receptor interactions says
 * (`methods/liana.js`, its output `pairs`), read once for everyone who asks:
 * the page that draws it (`analysis/ui/analysis-types/communication-ui.js`)
 * and the read an agent lists it by (`compute.interactions`).
 *
 * A row is an interaction (a ligand and a receptor, each one gene or a
 * complex) from one cell type to another. The numbers kept are LIANA's, under
 * its names; a **rank** is one of its two combined ranks, small where a row
 * is strong (magnitude) or particular to its two types (specificity), and
 * neither is a p-value of anything between samples.
 *
 * - **Its order.** The rows are kept from the strongest magnitude on, so that
 *   order is read as it is; the two others are worked out once a table, by
 *   counting (`placesByValue`), never by a comparison a row: a table of forty
 *   types holds half a million rows, on the page's own thread.
 * - **A gene in a complex.** A complex is written as its genes joined by `_`,
 *   and a gene's own name may hold one, so a complex is never split: it holds
 *   a gene when its name stands between two joins (`holdsGene`).
 *
 * Pure (importable in Node).
 *
 * @module app/compute/interactions
 */

/** The method whose table this is. */
export const INTERACTIONS_METHOD = 'liana';

/** The columns read of the table; CellPhoneDB's p is there only where the run shuffled the cells. */
const COLUMNS = Object.freeze([
  'source', 'target', 'ligand_complex', 'receptor_complex', 'ligand', 'receptor',
  'ligand_props', 'receptor_props', 'lr_means', 'specificity_rank', 'magnitude_rank',
]);
const SHUFFLED_P = 'cellphone_pvals';

/** What the rows can be put in the order of: the column, and whether a small value is a strong one. */
export const RANKINGS = Object.freeze({
  magnitude: Object.freeze({ column: 'magnitude_rank', small: true }),
  specificity: Object.freeze({ column: 'specificity_rank', small: true }),
  cellphonedb: Object.freeze({ column: 'lr_means', small: false }),
});

/** The largest specificity rank listed unless another is asked for. */
export const USUAL_SPECIFICITY = 0.05;

/**
 * @typedef {Object} InteractionTable
 * @property {number} rows
 * @property {string[]} types - The cell types with a row, as they are called now, in their field's order
 * @property {Uint32Array} source - A row's sender, as its place among `types`
 * @property {Uint32Array} target - Its receiver
 * @property {{codes: ArrayLike<number>, texts: string[]}} ligand - The ligand, a complex as its genes joined by `_`
 * @property {{codes: ArrayLike<number>, texts: string[]}} receptor
 * @property {{codes: ArrayLike<number>, texts: string[]}} ligandGene - The one gene that stands for it in that row
 * @property {{codes: ArrayLike<number>, texts: string[]}} receptorGene
 * @property {Record<string, ArrayLike<number>>} numbers - By LIANA's column names
 * @property {boolean} shuffled - Whether it holds CellPhoneDB's p
 * @property {Map<string, Uint32Array>} orders - The rows by each ranking asked for so far
 */

/**
 * The columns to read of a kept table, by what the reader said it holds.
 *
 * @param {{about: {columns: ReadonlyArray<string>}}} element
 * @returns {string[]}
 */
export function columnsRead({ about }) {
  return about.columns.includes(SHUFFLED_P) ? [...COLUMNS, SHUFFLED_P] : [...COLUMNS];
}

/**
 * The table as it is asked, from the columns read of it (`computed-format.js` `specOfRead`).
 *
 * @param {{table: {columns: Array<Object>}}} spec
 * @param {ReadonlyArray<string>} names - What the categories its types are codes of are called now
 * @returns {InteractionTable}
 */
export function interactionTable({ table }, names) {
  const at = new Map(table.columns.map(column => [column.name, column]));
  const text = name => ({ codes: at.get(name).codes, texts: at.get(name).texts });
  const [from, to] = [at.get('source').codes, at.get('target').codes];
  const rows = from.length;
  // A type with too few cells has no row: the types are those that do.
  const place = new Int32Array(names.length).fill(-1);
  for (const codes of [from, to]) for (let row = 0; row < rows; row++) place[codes[row]] = 0;
  const types = [];
  place.forEach((has, code) => {
    if (has === 0) place[code] = types.push(String(names[code])) - 1;
  });
  return {
    rows, types,
    source: Uint32Array.from(from, code => place[code]), target: Uint32Array.from(to, code => place[code]),
    ligand: text('ligand_complex'), receptor: text('receptor_complex'), ligandGene: text('ligand'), receptorGene: text('receptor'),
    numbers: Object.fromEntries(table.columns.filter(column => column.kind === 'numbers').map(column => [column.name, column.values])),
    shuffled: at.has(SHUFFLED_P), orders: new Map(),
  };
}

/**
 * The rows from the strongest value on, equal ones in the order they have,
 * a value that is no number last: each value's place is counted from the
 * values sorted, so the rows themselves are never compared.
 */
function placesByValue(values, small) {
  const count = values.length;
  const keys = Float64Array.from(values, value => (small ? value : -value));
  const sorted = keys.slice().sort();
  const taken = new Uint32Array(count);
  const order = new Uint32Array(count);
  let numbers = count;
  while (numbers > 0 && Number.isNaN(sorted[numbers - 1])) numbers--;
  let last = numbers;
  for (let row = 0; row < count; row++) {
    const key = keys[row];
    if (Number.isNaN(key)) {
      order[last++] = row;
      continue;
    }
    let low = 0;
    let high = numbers;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sorted[middle] < key) low = middle + 1;
      else high = middle;
    }
    order[low + taken[low]++] = row;
  }
  return order;
}

/**
 * Every row of the table from the strongest on.
 *
 * @param {InteractionTable} table
 * @param {keyof typeof RANKINGS} rankBy
 * @returns {Uint32Array}
 */
export function orderOf(table, rankBy) {
  const held = table.orders.get(rankBy);
  if (held !== undefined) return held;
  const { column, small } = RANKINGS[rankBy];
  // The table is kept in the order of its magnitude.
  const order = rankBy === 'magnitude' ? Uint32Array.from({ length: table.rows }, (_, row) => row) : placesByValue(table.numbers[column], small);
  table.orders.set(rankBy, order);
  return order;
}

/** Whether a complex holds one of `genes` (lower case): its name is one of its parts, whatever the parts are called. */
function holdsGene(complex, genes) {
  const joined = `_${complex.toLowerCase()}_`;
  return genes.some(gene => joined.includes(`_${gene}_`));
}

/** By its code, whether each text holds one of `genes`; null where none is asked for. */
const holdersOf = ({ texts }, genes) => (genes === null ? null : Uint8Array.from(texts, text => (holdsGene(text, genes) ? 1 : 0)));

const lowered = genes => (genes === null || genes === undefined || genes.length === 0 ? null : genes.map(gene => gene.toLowerCase()));

/** By its place, whether each cell type is one of `named`; null for every one. */
const typesNamed = (types, named) => (named === null || named === undefined ? null : Uint8Array.from(types, type => (named.includes(type) ? 1 : 0)));

/**
 * What is asked of the rows. A name given is held to the table by the
 * caller, who says what it holds.
 *
 * @typedef {Object} InteractionFilter
 * @property {ReadonlyArray<string>|null} [from] - The senders, by name; null: every one
 * @property {ReadonlyArray<string>|null} [to] - The receivers
 * @property {ReadonlyArray<string>|null} [genes] - Genes of which the ligand or the receptor holds one
 * @property {ReadonlyArray<string>|null} [ligands] - Genes of which the ligand holds one
 * @property {ReadonlyArray<string>|null} [receptors] - Genes of which the receptor holds one
 * @property {number|null} [maxSpecificity] - The largest specificity rank
 * @property {number|null} [maxMagnitude] - The largest magnitude rank
 */

/**
 * The rows that pass, from the strongest on.
 *
 * @param {InteractionTable} table
 * @param {keyof typeof RANKINGS} rankBy
 * @param {InteractionFilter} filter
 * @returns {Uint32Array}
 */
export function rowsPassing(table, rankBy, { from = null, to = null, genes = null, ligands = null, receptors = null, maxSpecificity = null, maxMagnitude = null }) {
  const { source, target, ligand, receptor, numbers: { specificity_rank: specificity, magnitude_rank: magnitude } } = table;
  const [senders, receivers] = [typesNamed(table.types, from), typesNamed(table.types, to)];
  const either = lowered(genes);
  const [eitherLigand, eitherReceptor] = [holdersOf(ligand, either), holdersOf(receptor, either)];
  const [ligandHolds, receptorHolds] = [holdersOf(ligand, lowered(ligands)), holdersOf(receptor, lowered(receptors))];
  const order = orderOf(table, rankBy);
  const out = new Uint32Array(order.length);
  let kept = 0;
  for (const row of order) {
    if (senders !== null && senders[source[row]] === 0) continue;
    if (receivers !== null && receivers[target[row]] === 0) continue;
    if (maxSpecificity !== null && !(specificity[row] <= maxSpecificity)) continue;
    if (maxMagnitude !== null && !(magnitude[row] <= maxMagnitude)) continue;
    if (eitherLigand !== null && eitherLigand[ligand.codes[row]] === 0 && eitherReceptor[receptor.codes[row]] === 0) continue;
    if (ligandHolds !== null && ligandHolds[ligand.codes[row]] === 0) continue;
    if (receptorHolds !== null && receptorHolds[receptor.codes[row]] === 0) continue;
    out[kept++] = row;
  }
  return out.subarray(0, kept);
}

/**
 * How many of `rows` each two cell types have: `counts[sender * types + receiver]`.
 *
 * @param {InteractionTable} table
 * @param {Uint32Array} rows
 * @returns {Uint32Array}
 */
export function countsByTypes({ types, source, target }, rows) {
  const counts = new Uint32Array(types.length * types.length);
  for (const row of rows) counts[source[row] * types.length + target[row]]++;
  return counts;
}

/** The numbers a listed row says, by LIANA's names. */
const NUMBERS_LISTED = Object.freeze(['magnitude_rank', 'specificity_rank', 'lr_means', SHUFFLED_P, 'ligand_props', 'receptor_props']);

/**
 * The columns of the rows as they are listed (an agent's read, a table of
 * the page), by LIANA's names.
 *
 * @param {InteractionTable} table
 * @returns {string[]}
 */
export const listedColumns = ({ shuffled }) => ['source', 'target', 'ligand_complex', 'receptor_complex', ...NUMBERS_LISTED.filter(name => name !== SHUFFLED_P || shuffled)];

/**
 * One row as it is listed; a number that is none, or that the table does not
 * hold (`columns` of another table beside it), is null.
 *
 * @param {InteractionTable} table
 * @param {number} row
 * @param {string[]} [columns] - `listedColumns`, of this table unless said
 * @returns {Array<string|number|null>}
 */
export function listedRow(table, row, columns = listedColumns(table)) {
  const { types, source, target, ligand, receptor, numbers } = table;
  const names = [types[source[row]], types[target[row]], ligand.texts[ligand.codes[row]], receptor.texts[receptor.codes[row]]];
  return [...names, ...columns.slice(names.length).map(name => numbers[name]?.[row] ?? NaN).map(value => (Number.isNaN(value) ? null : value))];
}

/**
 * Every two cell types with how many of `rows` they have, the most first
 * (equal ones in the types' order); two types with none are left out.
 *
 * @param {InteractionTable} table
 * @param {Uint32Array} rows
 * @returns {Array<{source: string, target: string, interactions: number}>}
 */
export function pairsListed(table, rows) {
  const { types } = table;
  const out = [];
  countsByTypes(table, rows).forEach((interactions, at) => {
    if (interactions > 0) out.push({ source: types[Math.floor(at / types.length)], target: types[at % types.length], interactions });
  });
  return out.sort((a, b) => b.interactions - a.interactions);
}
