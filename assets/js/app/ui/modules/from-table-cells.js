/**
 * @fileoverview Add facts from a table, for a table with a row for each cell
 * (clonotypes, doublet scores, clusters of one's own): the part of the
 * dialog (`from-table-dialog.js`) that finds the open cells its rows are of
 * and lists its columns, each with what it holds, to be added as columns of
 * the cells (`field.push`, a step a column).
 *
 * Samples have barcodes in common. Where that leaves a doubt, *Rows of*
 * says whose rows are read: each cell's own sample, where a column of the
 * table names the samples of a field of the dataset (`columnsOfSamples`),
 * or the one sample the open cells are of, which only the person knows.
 *
 * A table with a row for each chain of a receptor gives other columns than
 * its own: the cells' clones and what they are made of
 * (`from-table-receptors.js`).
 *
 * @module ui/modules/from-table-cells
 */

import { setControlAvailability } from '../../utils/control-availability.js';
import { CELLS_TABLE_OPERATION } from '../../utils/field-constants.js';
import { sampleFieldRank } from '../../../utils/field-names.js';
import { categoryLabel } from '../../actions/targets/names.js';
import { categoriesOfCells, columnsOfCells, namesItsCells, placeRows, readCellColumn, valuesOfCells, withoutEnding } from '../../../data/cells-table.js';
import { columnsOfSamples, readTable } from '../../../data/anndata/transcode/tables.js';
import { blobReader } from '../../../formats/zarr/stores/mapped.js';
import { formatCount, formatCountOf, formatOpenCells, formatSignificant } from '../../../utils/format-units.js';
import { numberOfText } from '../../../utils/label-numbers.js';
import { chainColumnsOf } from '../../../data/receptors.js';
import { StringIndex } from '../../../utils/string-index.js';
import { plainTable } from './from-table-files.js';
import { createReceptorsPart } from './from-table-receptors.js';

/** Labels said by name; more of them are counted. */
const FEW = 3;

/** The rows of a table numbered by the program that wrote it: nothing of the cells. */
const ROW_NUMBERS = /^unnamed: \d+$/i;

const isOfSamples = name => sampleFieldRank(name) !== null;
const sameRows = (left, right) => left.every((cell, row) => cell === right[row]);

/**
 * @typedef {object} ListedColumn
 * @property {import('../../../data/cells-table.js').CellColumn} column
 * @property {string} name - Of the new field
 * @property {boolean} on
 * @property {'continuous'|'categorical'|null} kind - What a person said it holds; null: what it reads as
 * @property {'.'|','|null} decimal - The mark before the decimals a person said
 * @property {boolean} touched - Whether a person said anything of it
 */

/**
 * @param {{
 *   el: (tag: string, props?: object, ...children: Array<Node|string>) => HTMLElement,
 *   dom: Record<string, any>, state: object, signal: AbortSignal,
 *   cellNames: () => Promise<string[]>,
 *   fillKinds: (pick: HTMLSelectElement, read: object) => void,
 *   freeName: (name: string, kind: string, others: string[]) => string,
 *   isTaken: (name: string, kind: string, operation: string) => boolean,
 *   changed: () => void,
 * }} options - `freeName`: a name numbered where a field has it; `isTaken`: whether a field has it that is not replaced;
 *   `changed`: told when what is to be added may be another
 */
export function createCellsPart({ el, dom, state, signal, cellNames, fillKinds, freeName, isTaken, changed }) {
  /** The open cells' names, and whose they are. */
  let names = { of: null, list: /** @type {string[]} */ ([]), index: /** @type {StringIndex|null} */ (null), bare: /** @type {StringIndex|null} */ (null) };
  /** The table read: its name, its separator, as `readTable` gives it. */
  let table = null;
  /** The tables given so far: one still being read when another is given is let go of. */
  let taken = 0;
  /** Whose rows can be read, the first every sample's; and the one chosen, null while the person must. */
  let ways = [];
  let way = null;
  /** @type {import('../../../data/cells-table.js').PlacedRows|null} */
  let placed = null;
  /** @type {ListedColumn[]} */
  let listed = [];
  /** @type {WeakMap<object, Map<string, object>>} What each column was read as. */
  const readings = new WeakMap();
  const receptors = createReceptorsPart({ el, state, signal, changed: () => { list(); render(); } });

  async function readNames() {
    const of = state.cellIdentity;
    if (names.of === of) return names;
    const list = await cellNames();
    names = { of, list, index: StringIndex.of(list), bare: null };
    return names;
  }

  /**
   * The column of a table's first rows that names open cells: the one of
   * most, null where none does.
   * @param {{rows: string[][]}} head
   * @returns {Promise<number|null>}
   */
  async function columnNaming(head) {
    const { list, index } = await readNames();
    const below = head.rows.slice(1);
    const best = nameIsHeld => {
      const found = head.rows[0].map((_, at) => below.filter(row => row[at] !== '' && nameIsHeld(row[at])).length);
      const most = Math.max(...found);
      return most > 0 ? found.indexOf(most) : null;
    };
    const written = best(name => index.find(name) >= 0);
    if (written !== null) return written;
    names.bare ??= StringIndex.of(list.map(withoutEnding));
    return best(name => names.bare.find(withoutEnding(name)) >= 0);
  }

  /** Each open cell's own sample, where a column of the table names the samples of a field; every column of samples with one label for all. */
  async function waysToTell(every) {
    const ofSamples = { names: table.names, numbers: table.numbers, text: table.text.map((text, at) => (text !== null && isOfSamples(table.names[at]) ? text : null)) };
    const own = [];
    const fields = state.getFields();
    for (let at = 0; at < fields.length; at++) {
      const field = fields[at];
      if (!field || field._isDeleted === true || field.kind !== 'category' || !isOfSamples(field.key)) continue;
      const { codes, categories } = await state.ensureFieldLoaded(at, { silent: true, signal }) ?? state.getFields()[at];
      const used = [...new Set(codes)].filter(code => code < categories.length);
      for (const column of columnsOfSamples(ofSamples, used.map(code => categoryLabel(categories[code])))) {
        const labelOf = new Array(categories.length).fill(null);
        used.forEach((code, place) => { labelOf[code] = column.labelOf[place]; });
        const rows = placeRows(table.cellNames, names.list, { codes: column.codes, label: null, cellCodes: codes, labelOf });
        if (rows.found > 0) own.push({ words: `each cell's own ${field.key}`, placed: rows });
      }
    }
    const one = ofSamples.text.flatMap((text, at) => (text === null || text.labels.length < 2 ? [] : text.labels.map((label, code) => ({
      words: `${table.names[at]} ${label}`,
      get placed() { return placeRows(table.cellNames, names.list, { codes: text.codes, label: code, cellCodes: null, labelOf: null }); },
    }))));
    const left = ({ several, untold }) => several + untold;
    const least = Math.min(...own.map(({ placed: rows }) => left(rows)));
    const best = own.filter(({ placed: rows }) => left(rows) === least);
    const told = best.length > 0 && best.every(({ placed: rows }) => sameRows(rows.cellOf, best[0].placed.cellOf));
    // Rows of one name and of several samples: which sample the open cells are of is not in the table.
    const mixed = columnsOfCells({ ...table, numbers: table.numbers.map(() => null), text: ofSamples.text }, every.cellOf, names.list.length).some(({ differ }) => differ !== null);
    return { ways: [{ words: 'every sample', placed: every }, ...own, ...one], way: told ? best[0] : mixed ? null : undefined };
  }

  /** Whose rows are read, and what the columns say of the open cells then; what a person said of a column stays. */
  function list() {
    placed = receptors.isShown ? null : way?.placed ?? ways[0].placed;
    const before = new Map(listed.filter(each => each.touched).map(each => [each.column.at, each]));
    const taken = [];
    listed = (receptors.isShown ? receptors.columns : columnsOfCells(table, placed.cellOf, names.list.length)).map(column => {
      const said = before.get(column.at);
      // Clones are names, whatever a program calls them ("12").
      const each = said === undefined ? { column, name: column.name, on: true, kind: column.inOrder === true ? 'categorical' : null, decimal: null, touched: false } : { ...said, column };
      if (said === undefined) {
        const { kind } = readOf(each);
        each.name = freeName(column.name, kind, taken);
        each.on = receptors.isShown || !ROW_NUMBERS.test(column.name) && (column.differ === null || column.differ.cells <= column.held)
          && !(kind === 'categorical' && namesItsCells(column));
      }
      taken.push(each.name);
      return each;
    });
    // One value for every cell says little beside columns that tell them apart; alone, it marks the cells the table lists.
    const isNew = each => each.on && !each.touched;
    const same = listed.filter(each => isNew(each) && readOf(each).said.isSame);
    if (listed.some(each => isNew(each) && !same.includes(each))) for (const each of same) each.on = false;
  }

  async function settle() {
    await readNames();
    const settled = table;
    if (receptors.isShown) {
      await receptors.takeNames(names.list);
      if (settled === table) list();
      return;
    }
    const every = placeRows(table.cellNames, names.list);
    const found = every.several + every.untold + every.unknown === 0 ? { ways: [{ words: 'every sample', placed: every }], way: undefined } : await waysToTell(every);
    if (settled !== table) return;
    ways = found.ways;
    // A way that reads the same rows as every sample leaves nothing to say.
    if (found.way?.placed.cellOf.length === every.cellOf.length && sameRows(found.way.placed.cellOf, every.cellOf)) found.way = undefined;
    way = found.way === undefined ? ways[0] : found.way;
    list();
  }

  /**
   * @param {Array<{blob: Blob, name: string, separator: string, names: string[]}>} files - One table; or several, of receptors; `names`: its columns'
   * @param {{key: number|null, name: string}} given - The column that names the cells, null to find it, and what the files are called together
   */
  async function take(files, { key, name }) {
    const asked = ++taken;
    const read = [];
    for (const { blob, name: file, separator, names: columns } of files) {
      const named = key ?? chainColumnsOf(columns)?.cell ?? null;
      read.push({ name: file, table: await readTable(blobReader(await plainTable(blob)), { cells: null, key: named, delimiter: separator, signal }) });
      // Another table was given meanwhile.
      if (asked !== taken) return;
    }
    const [{ table: first }] = read;
    const { list: cells } = await readNames();
    if (chainColumnsOf(first.names) !== null) await receptors.take(read, cells);
    else receptors.clear();
    if (asked !== taken) return;
    table = { ...first, rows: read.reduce((sum, { table: each }) => sum + each.rows, 0), name, separator: files[0].separator };
    listed = [];
    if (receptors.isShown) list();
    else await settle();
  }

  /**
   * What a column is now, by what a person said of it or what its values
   * are, and `said`: what it holds in words. Worked out once for each thing
   * a person may say, not at every letter typed: it looks at every cell.
   */
  function readOf({ column, kind, decimal }) {
    if (!readings.has(column)) readings.set(column, new Map());
    const known = readings.get(column);
    const asked = `${kind} ${decimal}`;
    if (!known.has(asked)) {
      const read = readCellColumn(column, { separator: table.separator, decimal });
      const now = kind !== null && (kind === 'categorical' || read.canBeNumbers) ? kind : read.kind;
      const reading = { ...read, kind: now, asks: now === 'continuous' && read.twoWays !== null && read.decimal === null };
      known.set(asked, { ...reading, said: saidOf(column, reading) });
    }
    return known.get(asked);
  }

  /**
   * What a column holds, and what it leaves out, in a few words; `not`: why
   * it is not added, where it is not; `more`: an example of what is left
   * out; `isSame`: whether it says the same of every cell.
   */
  function saidOf(column, read) {
    const { kind, twoWays, decimal, asks } = read;
    if (asks) return { not: `does ${twoWays} mean ${numberOfText(twoWays, { decimal: '.' })} or ${numberOfText(twoWays, { decimal: ',' })}?`, held: '', more: '', isSame: false };
    const parts = [];
    let isSame = false;
    if (kind === 'categorical') {
      const labels = categoriesOfCells(column);
      isSame = labels.length < 2;
      parts.push(labels.length <= FEW ? labels.join(', ') : formatCountOf(labels.length, 'category', 'categories'));
      if (column.differ === null && namesItsCells(column)) parts.push('most of one cell only');
    } else {
      let [low, high] = [Infinity, -Infinity];
      for (const value of valuesOfCells(column, kind, read).values) {
        if (value < low) low = value;
        if (value > high) high = value;
      }
      isSame = low >= high;
      parts.push(low > high ? 'no number' : low === high ? formatSignificant(low) : `${formatSignificant(low)} to ${formatSignificant(high)}`);
      if (twoWays !== null) {
        const taken = String(numberOfText(twoWays, { decimal }));
        if (taken !== twoWays) parts.push(`${twoWays} is ${taken}`);
      }
    }
    const { differ, held } = column;
    const more = differ === null ? '' : ` (${names.list[differ.cell]}: ${differ.said.join(', ')})`;
    if (held === 0) return { not: 'the rows of every cell differ', held: '', more, isSame: false };
    if (differ !== null) parts.push(`the rows of ${formatCountOf(differ.cells, 'cell')} differ`);
    return { not: null, held: parts.join('; '), more, isSame };
  }

  /** Why a name cannot be taken; null where it can. */
  function whyNotNamed(each, read) {
    const name = each.name.trim();
    if (name === '') return 'needs a name';
    if (listed.some(other => other !== each && other.on && other.name.trim() === name)) return 'two columns of this name';
    return isTaken(name, read.kind, CELLS_TABLE_OPERATION) ? 'a field has this name' : null;
  }

  const wellSaid = () => listed.filter(each => each.on).map(each => ({ each, read: readOf(each) })).filter(({ each, read }) => each.column.held > 0 && !read.asks);

  function refresh() {
    listed.forEach((each, at) => {
      const row = dom.rows.querySelector(`tr[data-column="${at}"]`);
      const read = readOf(each);
      const pick = row.querySelector('select');
      fillKinds(pick, read);
      setControlAvailability(pick, read.canBeNumbers ? null : 'nothing in it is a number');
      const { not, held, more } = read.said;
      const wrong = each.on ? not ?? whyNotNamed(each, read) : null;
      const note = row.querySelector('.from-table-note');
      note.textContent = wrong ?? (held || not);
      note.title = `${note.textContent}${more}`;
      note.classList.toggle('is-wrong', wrong !== null);
      row.querySelector('[data-number]').textContent = formatCount(each.column.held);
      row.classList.toggle('is-off', !each.on);
    });
    changed();
  }

  function rowOf(each, at) {
    const on = el('input', { type: 'checkbox', checked: each.on });
    on.setAttribute('aria-label', `Add ${each.column.name}`);
    on.addEventListener('change', () => { Object.assign(each, { on: on.checked, touched: true }); refresh(); });
    const name = el('input', { type: 'text', className: 'obs-select', value: each.name });
    name.setAttribute('aria-label', `Name of the new column, ${each.column.name} in the table`);
    name.addEventListener('input', () => { Object.assign(each, { name: name.value, touched: true }); refresh(); });
    const pick = el('select', { className: 'obs-select from-table-kind' });
    pick.setAttribute('aria-label', `What ${each.column.name} holds`);
    pick.addEventListener('change', () => {
      const [kind, decimal = null] = pick.value.split(' ');
      Object.assign(each, { kind: kind || null, decimal, touched: true });
      refresh();
    });
    const count = el('td');
    count.dataset.number = '';
    const row = el('tr', {}, el('th', { scope: 'row' }, el('div', { className: 'from-table-name' }, on, name)), el('td', {}, pick), count, el('td', {}, el('p', { className: 'from-table-note' })));
    row.dataset.column = String(at);
    return row;
  }

  function render() {
    dom.among.hidden = table === null || receptors.isShown || ways.length < 2;
    dom.samples.replaceChildren(...(way === null && ways.length > 1 ? [el('option', { value: '', textContent: 'Choose…' })] : []), ...ways.map(({ words }, at) => el('option', { value: String(at), textContent: words })));
    dom.samples.value = way === null ? '' : String(ways.indexOf(way));
    if (table === null) {
      dom.rows.replaceChildren();
      changed();
      return;
    }
    const cells = el('th', { scope: 'col', textContent: 'Cells' });
    cells.dataset.number = '';
    dom.rows.replaceChildren(...(receptors.isShown ? receptors.controls() : []), el('table', { className: 'data-table from-table is-of-cells' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'New column' }), el('th', { scope: 'col', textContent: 'Holds' }), cells, el('th', { scope: 'col', textContent: 'Values' }))),
      el('tbody', {}, ...listed.map(rowOf))));
    refresh();
  }

  dom.samples.addEventListener('change', () => {
    way = dom.samples.value === '' ? null : ways[Number(dom.samples.value)];
    list();
    render();
  }, { signal });

  return {
    columnNaming, take, render,
    get table() { return table; },
    /** Of the open cells, those with a row; null while no table is read. */
    get found() { return table === null ? null : { found: receptors.isShown ? receptors.found : placed.found, of: names.list.length }; },

    /** Why nothing can be added now, in words; null where something can. */
    whyNot() {
      if (table === null) return 'No table is given yet';
      const unsaid = receptors.isShown ? receptors.whyNot() : null;
      if (unsaid !== null) return unsaid;
      if ((receptors.isShown ? receptors.found : placed.found) === 0) return `No row of the table is of an open cell. The table's first is ${table.cellNames[0]}, the dataset's ${names.list[0]}`;
      if (!receptors.isShown && way === null) return 'The table has rows of several samples with the same barcodes: choose whose rows these cells are';
      for (const { each, read } of wellSaid()) {
        const not = whyNotNamed(each, read);
        if (not !== null) return `${each.name.trim() || each.column.name}: ${not}`;
      }
      return wellSaid().length === 0 ? 'No column is chosen' : null;
    },

    /** How many columns are to be added. */
    count: () => (table === null || (receptors.isShown ? receptors.whyNot() !== null : way === null) ? 0 : wellSaid().length),

    /** What of the table is not used, and what is not certain. */
    notes() {
      if (receptors.isShown) return receptors.found === 0 ? [] : receptors.notes();
      if (table === null || placed.found === 0) return [];
      const lines = [];
      const { unknown, others, untold, several, spelled } = placed;
      if (unknown > 0) lines.push(`Not used: ${formatCountOf(unknown, 'row')} of no open cell${names.of.isSubset ? ` (${formatOpenCells(names.of.n, names.of.nOriginal)} are open)` : ''}`);
      if (others > 0) lines.push(`Not used: ${formatCountOf(others, 'row')} of other samples`);
      if (untold > 0) lines.push(`No value: the cells of ${formatCountOf(untold, 'name')} that several cells have, as nothing in the table tells which row is whose`);
      if (several > 0) {
        lines.push(`Several rows: ${formatCountOf(several, 'cell')}; a column holds what the rows of a cell agree on`);
        if (ways.length < 2) lines.push('If the table is of several samples, some rows may be of another sample\'s cell of the same name');
      }
      if (spelled) lines.push('The names were matched without the number they end in (AAACCTGA for AAACCTGA-1)');
      if (table.ragged !== null) lines.push(`Line ${formatCount(table.ragged.line)} of the table has ${formatCountOf(table.ragged.fields, 'field')}, its first line ${formatCount(table.names.length)}`);
      return lines;
    },

    /** The steps that add the columns, for the cells open now. */
    async pushes() {
      if (state.cellIdentity !== names.of) {
        await settle();
        render();
      }
      return wellSaid().map(({ each, read }) => {
        const { kind, categories, values } = valuesOfCells(each.column, read.kind, read);
        return { each, params: { key: each.name.trim(), kind, categories, n_obs: names.of.nOriginal, ...names.of.originalValues(null, values), from: table.name, ...(each.column.note ? { note: each.column.note } : {}) } };
      });
    },

    /** A column added: it is not added again. */
    added(each) {
      each.on = false;
    },

    clear() {
      taken += 1;
      receptors.clear();
      table = null;
      placed = null;
      ways = [];
      way = null;
      listed = [];
    },
  };
}
