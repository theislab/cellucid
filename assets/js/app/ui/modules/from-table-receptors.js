/**
 * @fileoverview Add facts from a table, for tables of receptors (a row for
 * each chain of a T or B cell: Cell Ranger's
 * `filtered_contig_annotations.csv`, AIRR): the part of the dialog that
 * finds the sample each file is of and makes the cells' clones, their sizes
 * and their chains of them (`data/receptors.js`).
 *
 * Several files are read together (one a sample, T and B cells apart), for
 * a clone is counted over all of them. A file's sample is found by its
 * barcodes (`data/receptor-samples.js`); one that fits several is asked for.
 *
 * @module ui/modules/from-table-receptors
 */

import { categoryLabel } from '../../actions/targets/names.js';
import { sampleFieldRank } from '../../../utils/field-names.js';
import { captureField, fieldsSamplesMayShare } from '../../utils/field-roles.js';
import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { tablesOfSamples } from '../../../data/receptor-samples.js';
import { chainColumnsOf, clonesOf, columnsOfReceptors, receptorsOfCells, receptorsTogether } from '../../../data/receptors.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';

/** Whether a table's columns are those of chains. */
export const isOfReceptors = names => chainColumnsOf(names) !== null;

/**
 * The rows of one file that are of one sample.
 *
 * @typedef {object} Piece
 * @property {string} words - The file's name, and which of its samples
 * @property {object} table
 * @property {number[]|null} rows - Of the table; null: every row
 * @property {import('../../../data/receptor-samples.js').TableOfSample} of
 * @property {number|null|undefined} sample - As found, or chosen; undefined until a person says
 */

/**
 * @param {{el: (tag: string, props?: object, ...children: Array<Node|string>) => HTMLElement, state: object, signal: AbortSignal, changed: () => Promise<void>|void}} options -
 *   `changed`: told once a choice made other columns
 */
export function createReceptorsPart({ el, state, signal, changed }) {
  /** @type {Array<{name: string, table: object}>} */
  let files = [];
  let cellNames = /** @type {string[]} */ ([]);
  /** @type {{sample: string, donor: string}} The fields that say each cell's sample and donor; '' for none. */
  let fields = { sample: '', donor: '' };
  /** @type {{codes: Int32Array, names: string[]}|null} */
  let samples = null;
  let donors = null;
  /** @type {Piece[]} */
  let pieces = [];
  let made = null;

  const categoryFields = () => state.getFields().filter(field => field && field._isDeleted !== true && field.kind === 'category');

  /** Each cell's category of a field, and their names; null for no field, and for one that says the same of every cell. */
  async function groupsOf(key) {
    if (key === '') return null;
    const at = state.getFields().findIndex(field => field && field._isDeleted !== true && field.key === key);
    const { codes, categories } = await state.ensureFieldLoaded(at, { silent: true, signal }) ?? state.getFields()[at];
    const missing = missingCategoryCode(codes);
    const held = Int32Array.from(codes, code => (code === missing || code >= categories.length ? -1 : code));
    return new Set(held).size < 2 ? null : { codes: held, names: categories.map(categoryLabel) };
  }

  /** The files' rows by the sample they are of: a file's as one, or where that is of several, by its own column of samples. */
  function settlePieces() {
    const find = tablesOfSamples(cellNames, samples?.codes ?? null);
    pieces = files.flatMap(({ name, table }) => {
      const whole = { words: name, table, rows: null, of: find(table.cellNames) };
      if (whole.of.sample !== undefined) return [{ ...whole, sample: whole.of.sample }];
      const told = table.names.findIndex((column, at) => sampleFieldRank(column) !== null && (table.text[at]?.labels.length ?? 0) > 1);
      if (told < 0) return [{ ...whole, sample: undefined }];
      const { codes, labels } = table.text[told];
      const rowsOf = labels.map(() => /** @type {number[]} */ ([]));
      codes.forEach((code, row) => { if (code >= 0) rowsOf[code].push(row); });
      return labels.map((label, code) => {
        const of = find(rowsOf[code].map(row => table.cellNames[row]));
        return { words: `${name}, ${label}`, table, rows: rowsOf[code], of, sample: of.sample };
      });
    });
  }

  function make() {
    const nCells = cellNames.length;
    let unknown = 0;
    const each = [];
    for (const piece of pieces) {
      if (piece.sample === undefined) continue;
      const { cellOf } = piece.of.rowsOf(piece.sample);
      let ofRow = cellOf;
      if (piece.rows !== null) {
        ofRow = new Int32Array(piece.table.cellNames.length).fill(-1);
        piece.rows.forEach((row, at) => { ofRow[row] = cellOf[at]; });
      }
      for (const cell of cellOf) if (cell < 0) unknown += 1;
      each.push(receptorsOfCells(piece.table, chainColumnsOf(piece.table.names), ofRow, nCells));
    }
    const receptors = each.length === 0 ? { ofCell: new Array(nCells).fill(null), own: new Array(nCells).fill(null), cells: 0 } : receptorsTogether(each);
    const clones = clonesOf(receptors, { sampleOf: samples?.codes ?? null, sampleNames: samples?.names ?? null, donorOf: donors?.codes ?? null, donorNames: donors?.names ?? null });
    made = { receptors, clones, unknown, columns: columnsOfReceptors(receptors, clones) };
  }

  async function settle() {
    [samples, donors] = [await groupsOf(fields.sample), await groupsOf(fields.donor)];
    settlePieces();
    make();
  }

  /** One of the two fields a clone is counted by, to be changed. */
  function fieldPick(label, of, none) {
    const pick = el('select', { className: 'obs-select', id: `from-table-clone-${of}` }, el('option', { value: '', textContent: none }), ...categoryFields().map(({ key }) => el('option', { value: key, textContent: key })));
    pick.value = fields[of];
    pick.addEventListener('change', async () => {
      fields = { ...fields, [of]: pick.value };
      await settle();
      await changed();
    }, { signal });
    return [el('label', { className: 'from-table-is', htmlFor: pick.id, textContent: label }), pick];
  }

  function samplePick(piece) {
    if (samples === null) return el('span', { textContent: 'the open cells' });
    const pick = el('select', { className: 'obs-select' },
      ...(piece.sample === undefined ? [el('option', { value: '', textContent: 'Choose…' })] : []),
      ...(piece.sample === null ? [el('option', { value: 'all', textContent: 'as its names say' })] : []),
      ...samples.names.map((name, code) => el('option', { value: String(code), textContent: name })));
    pick.setAttribute('aria-label', `Sample of ${piece.words}`);
    pick.value = piece.sample === undefined ? '' : piece.sample === null ? 'all' : String(piece.sample);
    pick.addEventListener('change', async () => {
      piece.sample = pick.value === 'all' ? null : Number(pick.value);
      make();
      await changed();
    }, { signal });
    return pick;
  }

  return {
    get isShown() { return files.length > 0; },
    get columns() { return made.columns; },
    get found() { return made.receptors.cells; },
    get rows() { return files.reduce((sum, { table }) => sum + table.rows, 0); },

    /** @param {Array<{name: string, table: object}>} given @param {string[]} names - The open cells' */
    async take(given, names) {
      cellNames = names;
      files = given;
      const offered = categoryFields().map(({ key, categories }) => ({ key, categoryCount: categories?.length ?? null }));
      const sample = captureField(offered);
      const donor = sample === '' ? '' : fieldsSamplesMayShare(offered, sample).find(({ of }) => of === 'donor')?.field.key ?? '';
      fields = { sample, donor };
      await settle();
    },

    /** The cells' names are others now: whose rows are read is found again. */
    async takeNames(names) {
      cellNames = names;
      await settle();
    },

    /** What says whose a row and a clone are, to be seen and changed; nothing where the cells are of one sample. */
    controls() {
      if (samples === null && categoryFields().every(({ key }) => sampleFieldRank(key) === null)) return [];
      const picks = el('div', { className: 'from-table-match' }, ...fieldPick('Clones within', 'donor', 'each sample'), ...fieldPick('Sizes within', 'sample', 'all open cells'));
      if (pieces.length < 2 && pieces[0]?.sample !== undefined && samples === null) return [picks];
      const cells = el('th', { scope: 'col', textContent: 'Cells' });
      cells.dataset.number = '';
      return [picks, el('table', { className: 'data-table from-table is-of-files' },
        el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'File' }), el('th', { scope: 'col', textContent: 'Sample' }), cells)),
        el('tbody', {}, ...pieces.map(piece => {
          const count = el('td', { textContent: piece.sample === undefined ? '' : `${formatCount(piece.of.rowsOf(piece.sample).found)} of ${formatCount(piece.of.named)}` });
          count.dataset.number = '';
          return el('tr', {}, el('th', { scope: 'row', textContent: piece.words, title: piece.words }), el('td', {}, samplePick(piece)), count);
        })))];
    },

    whyNot() {
      const [first] = pieces.filter(({ sample }) => sample === undefined);
      return first === undefined ? null : `The barcodes of ${first.words} are of several samples: choose the sample it is of`;
    },

    /** What has no clone and why, and what of the files is not used. */
    notes() {
      const { clones: { twoCells, oneChain, joined }, unknown } = made;
      const without = [
        ...(twoCells > 0 ? [`${formatCountOf(twoCells, 'cell')} with the receptors of two cells in one droplet`] : []),
        ...(oneChain > 0 ? [`${formatCountOf(oneChain, 'cell')} without a beta, delta or heavy chain`] : []),
      ];
      return [
        ...(without.length > 0 ? [`No clone: ${without.join('; ')}`] : []),
        ...(samples === null ? [] : [donors === null ? 'No clone is joined between samples, as no field says their donor' : `${formatCountOf(joined, 'clone')} in several samples of one ${fields.donor}`]),
        ...(unknown > 0 ? [`Not used: ${formatCountOf(unknown, 'row')} of no open cell`] : []),
      ];
    },

    clear() {
      [files, pieces, made, samples, donors] = [[], [], null, null, null];
    },
  };
}
