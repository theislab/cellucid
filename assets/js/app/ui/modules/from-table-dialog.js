/**
 * @fileoverview Add facts from a table: what a person knows of each donor
 * (or sample, condition, cluster), as new columns of the cells, made by the
 * action `field.from-table` as one step.
 *
 * The table comes from a CSV file, from rows copied in a spreadsheet, from
 * the numbers in the category names, or is typed. The line under it says
 * which of its columns names which field's categories, and how many were
 * found; both can be chosen. Below stands a row a category, with its cells,
 * its name in the table where that is spelled otherwise (a press lets go of
 * it), and what each new column holds, which can be typed over. Each column
 * says what it holds, what it leaves out, and whether Samples will list it.
 * Nothing is added before the person has seen the rows; what of the table
 * is not used is said under it.
 *
 * A table may have a row for each cell instead: then its columns are listed,
 * each with what it holds (`from-table-cells.js`). One of receptors has a
 * row for each chain, and its cells' clones are what is added; several such
 * files are given together.
 *
 * It opens from a categorical field's New field from this one, from Samples and from
 * Differential expression › Compare › A number (`openFactsDialog`), and with
 * a table dropped on an open dataset (`openFactsFiles`).
 *
 * @module ui/modules/from-table-dialog
 */

import { wireAppDialog } from '../components/app-dialog.js';
import { fitNames } from '../components/name-list.js';
import { buttonClassName } from '../components/controls.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { categoryOrderOf } from '../../utils/category-order.js';
import { sampleFieldRank } from '../../../utils/field-names.js';
import { sampleField } from '../../utils/field-roles.js';
import { CELLS_TABLE_OPERATION, TABLE_COLUMN_OPERATION } from '../../utils/field-constants.js';
import { makeUniqueLabel } from '../../utils/label-utils.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { isQuietFailure, reportActionFailure } from '../../actions/control-dispatch.js';
import { categoryDisplayName, categoryLabel, isUnnamedCategory } from '../../actions/targets/names.js';
import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { columnsNaming, factsOfTable, isLikelyOf } from '../../../data/category-table.js';
import { countsAsH5ad } from '../../../data/input-formats.js';
import { numberWordings } from '../../../utils/label-numbers.js';
import { NO_VALUE, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { failureSentence } from '../../../utils/errors.js';
import { writeText } from '../../utils/dom-utils.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import {
  columnOfLabels, factsParamsOf, heldBy, isMade, newColumn, readOf, saidOfSamples, samplesByCategory, textsOf, whyNotMade, whyNotNamed
} from './from-table-columns.js';
import { createCellsPart } from './from-table-cells.js';
import { headOfTable, wholeTable } from './from-table-files.js';
import { isOfReceptors } from './from-table-receptors.js';

const IDS = Object.freeze({
  dialog: 'from-table-dialog',
  form: 'from-table-form',
  ways: 'from-table-ways',
  choose: 'from-table-choose',
  file: 'from-table-file',
  paste: 'from-table-paste',
  labels: 'from-table-labels',
  given: 'from-table-given',
  givenName: 'from-table-given-name',
  drop: 'from-table-drop',
  match: 'from-table-match',
  by: 'from-table-by',
  field: 'from-table-field',
  found: 'from-table-found',
  among: 'from-table-among',
  samples: 'from-table-samples',
  rows: 'from-table-rows',
  notes: 'from-table-notes',
  add: 'from-table-add-column',
  status: 'from-table-status',
  apply: 'from-table-apply',
});

/** How many names a line lists before it counts the rest; all of them stand in its title. */
const NAMED = 5;
const listed = names => (names.length <= NAMED ? names.join(', ') : `${names.slice(0, NAMED).join(', ')} and ${formatCount(names.length - NAMED)} more`);

/** Of the fields the rows may be about, the choice of the cells themselves: no field has this name. */
const CELLS = '';

/** Why several files are not taken at once. */
const ONE_TABLE = 'Several files are read together only where each holds the receptors of cells, as filtered_contig_annotations.csv of Cell Ranger does. Give any other table by itself.';

/** @typedef {{blob: Blob, name: string}} NamedBlob */
/** @param {File} file @returns {NamedBlob} */
const named = file => ({ blob: file, name: file.name });

/** The dialog of the page, for what opens it from elsewhere. */
let current = null;

/**
 * Open the dialog for a categorical field: the one named, else the one named
 * most like a donor or sample.
 *
 * @param {{field?: string|null, readLabels?: boolean, opener?: HTMLElement|(() => HTMLElement|null)|null,
 *   added?: ((columns: Array<{name: string, kind: 'continuous'|'categorical'}>) => void)|null}} [options] - `readLabels`:
 *   begin with the numbers in its category names; `added`: told of the columns made
 */
export function openFactsDialog(options = {}) {
  void current?.open(options);
}

/**
 * Open the dialog with a table dropped on the page, or several of receptors.
 *
 * @param {File[]} files
 * @returns {Promise<string|null>} Null once it is taken; else why not, in words, empty where no dataset with categories is shown or a file is no table
 */
export function openFactsFiles(files) {
  return current === null ? Promise.resolve('') : current.openFiles(files);
}

function requireById(ownerDocument, id) {
  const element = ownerDocument.getElementById(id);
  if (element === null) throw new TypeError(`The Add facts from a table dialog requires #${id}.`);
  return element;
}

/** The letters the box of a new column's name has room for at least; a longer name widens it. */
const NAME_WIDTH = 16;

/**
 * @param {{ownerDocument?: Document, state: object, cellNames: () => Promise<string[]>, actions?: ReturnType<typeof getActions>}} options -
 *   `cellNames`: the open cells' names, in their order
 * @returns {{open: (options?: object) => Promise<void>, openFiles: (files: File[]) => Promise<string|null>, destroy: () => void}}
 */
export function initFromTableDialog({ ownerDocument = document, state, cellNames, actions = getActions() }) {
  const dom = Object.fromEntries(Object.entries(IDS).map(([key, id]) => [key, requireById(ownerDocument, id)]));
  const owner = wireAppDialog(dom.dialog, { ofDataset: true, onClose: reset });
  const controller = new AbortController();
  const { signal } = controller;

  /** The field the facts are about: its key, its categories as text and as shown, their cells and the order listed. */
  let shown = null;
  /** What was given: a file, or text as one, or several files; what they are called together; and the first rows of the first.
   * @type {{files: NamedBlob[], name: string, head: {rows: string[][], separator: string}}|null} */
  let given = null;
  /** The table being read: a field chosen meanwhile is chosen for it. @type {NamedBlob[]|null} */
  let coming = null;
  /** Whether the table has a row for each cell. */
  let ofCells = false;
  /** The table given: its rows, separator and name; which column names the categories; the names let go of. */
  let table = null;
  /** @type {import('./from-table-columns.js').NewColumn[]} */
  let columns = [];
  /** The columns being added: the table they are of (`tables`). @type {{of: number}|null} */
  let adding = null;
  /** The tables given so far: what an earlier one still has under way leaves the window to the last. */
  let tables = 0;
  /** Told of the columns made (`openFactsDialog`). */
  let added = null;
  /** What a later choice of a field or a table makes of one still being read. */
  let turn = 0;

  const el = (tag, props = {}, ...children) => {
    const element = Object.assign(ownerDocument.createElement(tag), props);
    element.append(...children);
    return element;
  };

  const categoryFields = () => state.getFields().filter(field => field && field._isDeleted !== true && field.kind === 'category');
  const fieldNamed = key => state.getFields().findIndex(field => field && field._isDeleted !== true && field.key === key);

  /** A field's categories read, as text. */
  async function read(key) {
    const index = fieldNamed(key);
    const field = await state.ensureFieldLoaded(index, { silent: true, signal });
    return { index, field: state.getFields()[index] ?? field };
  }

  /** The field the facts are about from now on; what was typed of a category both fields have stays. */
  async function show(key) {
    const asked = ++turn;
    const { field } = await read(key);
    const samples = sampleFieldRank(key) === null ? sampleField(categoryFields()) : key;
    const ofSamples = samples === '' ? null : samples === key ? field : (await read(samples)).field;
    if (asked !== turn) return false;
    const before = shown;
    const categories = field.categories.map(categoryLabel);
    shown = {
      key, categories,
      names: field.categories.map(categoryDisplayName),
      unnamed: field.categories.map(isUnnamedCategory),
      cells: state.computeCategoryCountsForField(field).total,
      order: categoryOrderOf(field),
      // The numbers of donors and samples are their names.
      wordings: sampleFieldRank(key) === null ? numberWordings(categories) : [],
      samples: ofSamples === null ? null : samplesByCategory(
        { codes: ofSamples.codes, missingCode: missingCategoryCode(ofSamples.codes) },
        { codes: field.codes, missingCode: missingCategoryCode(field.codes) },
      ),
    };
    if (before !== null && before.key !== key) {
      columns = columns.filter(column => column.origin === 'hand').map(column => {
        const typed = new Map([...column.typed].map(([at, text]) => [categories.indexOf(before.categories[at]), text]));
        typed.delete(-1);
        return newColumn(categories, { name: column.name, kind: column.kind, decimal: column.decimal, typed });
      });
    }
    return true;
  }

  /** The names a new column cannot take: the fields shown, but for those an earlier table made, which it replaces. */
  const replaced = (name, kind, operation = TABLE_COLUMN_OPERATION) => state.getFields().some(field => field && field._isDeleted !== true && field.key === name
    && field._operation?.type === operation && (field.kind === 'continuous') === (kind === 'continuous'));
  const isTaken = (name, kind, operation = TABLE_COLUMN_OPERATION) => fieldNamed(name) >= 0 && !replaced(name, kind, operation);
  const numbered = (name, others) => makeUniqueLabel(name, [...state.getFields().filter(field => field && field._isDeleted !== true).map(field => field.key), ...others]);
  /** A name for a column given as `name`: numbered where another has it. */
  function nameFor(column) {
    if (column.name === '' || !isTaken(column.name, readOf(column).kind)) return column.name;
    return numbered(column.name, columns.map(({ name }) => name));
  }

  const isBlank = column => column.origin === 'hand' && column.name === '' && column.typed.size === 0;

  /** The table's columns as it names the field's categories now, in place of those it gave before. */
  function takeColumns() {
    columns = columns.filter(column => column.origin !== 'table' && !isBlank(column));
    const facts = factsOfTable(table, table.by, shown.categories, { letGo: table.letGo });
    table.facts = facts;
    for (const { name, texts, differ } of facts.columns) {
      const column = newColumn(shown.categories, { name, origin: 'table', texts, differ, separator: table.separator });
      column.name = nameFor(column);
      columns.push(column);
    }
  }

  /**
   * Which column of the table names which field's categories: the field
   * shown while a column names any of its, else the one named most like a
   * donor or sample, else the best of all. `dropped`: only a pair that makes
   * the file a likely table of facts (`isLikelyOf`).
   */
  async function placeOf(given, { keep, dropped = false }) {
    const below = given.rows.slice(1).length === 0 ? given.rows : given.rows.slice(1);
    const samples = sampleField(categoryFields());
    const best = async keys => {
      const fields = [];
      for (const key of keys) fields.push({ key, categories: (await read(key)).field.categories.map(categoryLabel) });
      return columnsNaming(below, fields).find(pair => !dropped || isLikelyOf(pair, { ofDonors: pair.field === samples })) ?? null;
    };
    const keys = categoryFields().map(({ key }) => key);
    const first = keep ? shown.key : samples;
    return (first === '' ? null : await best([first])) ?? await best(keys.filter(key => key !== first));
  }

  /**
   * What the rows of a table are, by its first ones: the categories a column
   * names, or the open cells, by the column that names those (`cells`); null
   * for neither. A row for each category says so by itself; where rows repeat
   * a category (a table of cells that has the clone of each), the cells'
   * names are read and asked first.
   */
  async function rowsAre(head, { dropped = false } = {}) {
    // The barcode of a chain is found among the cells in more ways than a name is.
    if (isOfReceptors(head.rows[0])) return { cells: null };
    const place = await placeOf(head, { keep: !dropped, dropped });
    if (place !== null && (dropped || isLikelyOf(place, { ofDonors: place.field === sampleField(categoryFields()) }))
      && place.names === head.rows.slice(1).filter(row => row[place.column] !== '').length) return place;
    const cells = await cellsPart.columnNaming(head);
    return cells === null ? place : { cells };
  }

  /**
   * Take a table, or several of receptors; says why and changes nothing where it is none. `are`: what its rows are, where that is known.
   * @param {NamedBlob[]} files
   */
  async function take(files, { are = null } = {}) {
    // Counted as it is given, before any of it is read: the end of an earlier one's work then leaves the window open.
    const of = ++tables;
    coming = files;
    try {
      await readGiven(of, files, are);
    } finally {
      if (of === tables) coming = null;
    }
  }

  /** @param {{cells: number|null}|{field: string, column?: number}|null} are - What its rows are, where that is known: whose, and by which column */
  async function readGiven(of, files, are) {
    const heads = [];
    for (const { blob } of files) heads.push(await headOfTable(blob));
    if (of !== tables) return;
    const [head] = heads;
    if (heads.some(({ rows }) => rows.length < 2)) {
      say('That is no table: it needs a row of column names and a row for each category or cell.');
      return;
    }
    if (files.length > 1 && !heads.every(({ rows }) => isOfReceptors(rows[0]))) {
      say(ONE_TABLE);
      return;
    }
    say('Reading the table…');
    const [{ blob }] = files;
    const name = files.length === 1 ? files[0].name : formatCountOf(files.length, 'file');
    const found = are ?? (ofCells && !isOfReceptors(head.rows[0]) ? { cells: await cellsPart.columnNaming(head) } : await rowsAre(head));
    if (of !== tables) return;
    if (found !== null && 'cells' in found) {
      await cellsPart.take(files.map((file, at) => ({ ...file, separator: heads[at].separator, names: heads[at].rows[0] })), { key: found.cells, name });
      if (of !== tables) return;
      table = null;
      ofCells = true;
    } else {
      const whole = await wholeTable(blob);
      if (of !== tables || (found !== null && found.field !== shown?.key && !(await show(found.field))) || of !== tables) return;
      table = { ...whole, name, by: found?.column ?? columnFor(head) ?? 0, letGo: new Set(), facts: null };
      cellsPart.clear();
      ofCells = false;
      takeColumns();
    }
    given = { files, name, head };
    render();
  }

  /** The column of a table that names most categories of the field shown. */
  const columnFor = head => columnsNaming(head.rows.slice(1), [{ key: shown.key, categories: shown.categories }])[0]?.column;

  /** The rows are of the cells from now on, or of the categories of the field named. */
  async function choose(key) {
    const last = coming ?? given?.files ?? null;
    ofCells = key === CELLS;
    if (last !== null && (ofCells || coming !== null || cellsPart.table !== null)) {
      await take(last, { are: ofCells ? null : { field: key } });
      return;
    }
    if (!ofCells) {
      if (!(await show(key))) return;
      if (given !== null) {
        table.letGo.clear();
        table.by = columnFor(given.head) ?? table.by;
        takeColumns();
      }
    }
    render();
  }

  function say(text) {
    dom.status.textContent = text;
  }

  /** The categories without a value in any column to be made, and what of the table is not used. */
  function notesNow() {
    const lines = [];
    const line = (label, names) => {
      if (names.length > 0) lines.push([`${label}: ${listed(names)}`, names.join(', ')]);
    };
    if (table !== null) {
      const { names, unused, unnamed } = table.facts;
      if (names.some(name => name?.used)) {
        line('Spelled otherwise, press one that is wrong', shown.order.filter(at => names[at]?.spelled && names[at].used).map(at => `${names[at].name} for ${shown.names[at]}`));
        line('Not in the table', shown.order.filter(at => !names[at]?.used).map(at => shown.names[at]));
        line('Only in the table, not used', unused);
      }
      if (unnamed > 0) lines.push([`Not used: ${formatCountOf(unnamed, 'row')} with nothing in ${table.facts.by}`, '']);
    }
    return lines;
  }

  const paramsNow = () => (shown === null ? null : factsParamsOf(shown.key, shown.categories, columns, table !== null && columns.some(column => column.origin === 'table' && isMade(column)) ? `${table.name}, ${table.facts.by}` : null));

  /** What a column can hold, in its menu: numbers of which one could be read two ways, once with each mark before the decimals. */
  function fillKinds(pick, { kind, twoWays, decimal, asks }) {
    const numbers = twoWays === null ? [['continuous', 'Number']] : [['continuous .', 'Number, decimal point'], ['continuous ,', 'Number, decimal comma']];
    const kinds = [...(asks ? [['', 'Choose…']] : []), ...numbers, ['categorical', 'Categories']];
    if (kinds.map(([value]) => value).join() !== [...pick.options].map(({ value }) => value).join()) pick.replaceChildren(...kinds.map(([value, textContent]) => el('option', { value, textContent })));
    pick.value = kind === 'categorical' ? kind : asks ? '' : twoWays === null ? kind : `${kind} ${decimal}`;
  }

  /** What the columns hold now said again: the notes under their names, the lines under the table, and Add. */
  function refresh() {
    let wrong = null;
    columns.forEach((column, at) => {
      const read = readOf(column);
      const { kind, canBeNumbers, values } = read;
      const head = dom.rows.querySelector(`th[data-column="${at}"]`);
      const pick = head.querySelector('select.from-table-kind');
      if (pick !== null) {
        fillKinds(pick, read);
        setControlAvailability(pick, canBeNumbers ? null : 'nothing in it is a number');
      }
      const not = whyNotMade(column, shown.names);
      const name = column.on && not === null ? whyNotNamed(column, columns, isTaken) : null;
      if (name !== null) wrong ??= `${column.name.trim() === '' ? 'A new column' : column.name.trim()}: ${name}.`;
      const notes = head.querySelectorAll('.from-table-note');
      const lines = !column.on ? ['left out', '']
        : not !== null ? [not, '']
        : [name ?? (replaced(column.name.trim(), kind) ? `${heldBy(column)}, replaces the one added before` : heldBy(column)), shown.samples === null ? '' : saidOfSamples(shown.samples, column)];
      notes.forEach((note, place) => {
        note.textContent = lines[place];
        note.title = lines[place];
        note.classList.toggle('is-wrong', place === 0 && column.on && (name !== null || (column.differ.size > 0 || read.asks) && not !== null));
      });
      head.classList.toggle('is-off', !column.on);
      const texts = textsOf(column);
      for (const input of dom.rows.querySelectorAll(`input[data-of="${at}"]`)) {
        const category = Number(input.dataset.category);
        const lost = texts[category] !== null && values[category] === null;
        input.classList.toggle('is-lost', lost && column.on);
        input.title = lost ? 'No number: no value' : column.differ.has(category) && !column.typed.has(category) ? `The table's rows differ: ${column.differ.get(category).join(', ')}` : '';
      }
    });
    const params = paramsNow();
    const count = params?.columns.length ?? 0;
    const asked = columns.filter(column => column.on && !isBlank(column)).length;
    const made = columns.filter(isMade).map(column => readOf(column).values);
    const without = shown.categories.filter((_, category) => made.every(values => values[category] === null)).length;
    say(wrong ?? (count === 0
      ? 'Choose a file, paste rows, or type values in the table.'
      : `Adds ${asked > count ? `${formatCount(count)} of ${formatCountOf(asked, 'column')}` : formatCountOf(count, 'column')}${without === 0 ? '' : `. ${formatCount(without)} of ${formatCount(shown.categories.length)} stay without a value`}.`));
    writeText(dom.apply, count > 1 ? `Add ${formatCountOf(count, 'column')}` : 'Add column');
    setControlAvailability(dom.apply, adding !== null ? 'The columns are being added' : wrong ?? (count === 0 ? 'No column has a value yet' : null));
    dom.notes.replaceChildren(...notesNow().map(([text, all]) => el('p', { textContent: text, title: all })));
  }

  /** The head of one new column: whether it is made, its name, what it is read as, what it holds. */
  function headOf(column, at) {
    const on = el('input', { type: 'checkbox', checked: column.on });
    on.setAttribute('aria-label', `Add ${column.name || 'the new column'}`);
    on.addEventListener('change', () => { column.on = on.checked; refresh(); });
    const name = el('input', { type: 'text', className: 'obs-select', value: column.name, placeholder: 'Name' });
    name.setAttribute('aria-label', 'Name of the new column');
    name.dataset.name = String(at);
    const fit = () => { name.size = Math.max(NAME_WIDTH, name.value.length); };
    fit();
    name.addEventListener('input', () => { column.name = name.value; fit(); refresh(); });
    const pick = el('select', { className: 'obs-select' });
    if (column.origin === 'labels' && shown.wordings.length > 1) {
      pick.setAttribute('aria-label', 'Labels to read');
      pick.append(...shown.wordings.map(({ wording, labels }) => el('option', { value: wording, textContent: `${wording} (${formatCount(labels)})` })));
      pick.value = column.labels;
      pick.addEventListener('change', () => {
        Object.assign(column, columnOfLabels(shown.categories, pick.value, column.name), { typed: column.typed });
        render();
      });
    } else {
      pick.classList.add('from-table-kind');
      pick.setAttribute('aria-label', 'What the column holds');
      pick.addEventListener('change', () => {
        const [kind, decimal = null] = pick.value.split(' ');
        Object.assign(column, { kind: kind || null, decimal });
        refresh();
      });
    }
    const head = el('th', { scope: 'col' }, el('div', { className: 'from-table-name' }, on, name), pick, el('p', { className: 'from-table-note' }), el('p', { className: 'from-table-note' }));
    head.dataset.column = String(at);
    return head;
  }

  /** A category's name in the table where it is spelled otherwise: a press lets go of it, and takes it again. */
  function spelledOf(category) {
    const found = table?.facts.names[category] ?? null;
    if (found === null || !found.spelled) return [];
    const button = el('button', { type: 'button', className: buttonClassName('quiet', 'btn-compact from-table-spelled'), textContent: found.name });
    button.setAttribute('aria-pressed', String(found.used));
    button.title = found.used ? `Spelled otherwise in the table: ${found.name}. Press if it is not ${shown.names[category]}` : `${found.name} is not used. Press to take it for ${shown.names[category]}`;
    button.addEventListener('click', () => {
      if (found.used) table.letGo.add(found.name);
      else table.letGo.delete(found.name);
      const kept = columns;
      takeColumns();
      // What the person chose for a column stays: only the values of this category change.
      columns.filter(column => column.origin === 'table').forEach((column, at) => {
        const { name, on, kind, decimal, typed } = kept.filter(each => each.origin === 'table')[at];
        Object.assign(column, { name, on, kind, decimal, typed });
      });
      render();
      dom.rows.querySelector(`[data-row="${category}"] .from-table-spelled`)?.focus();
    });
    return [button];
  }

  /** The lines above the rows: what was given, and what its rows are. */
  function renderGiven(rows, names, by) {
    dom.given.hidden = given === null;
    dom.paste.hidden = given !== null;
    dom.givenName.textContent = given === null ? '' : `${given.name}: ${formatCountOf(rows, 'row')}`;
    dom.labels.hidden = ofCells || shown.wordings.length === 0 || columns.some(column => column.origin === 'labels');
    dom.add.hidden = ofCells;
    dom.by.hidden = given === null;
    dom.by.replaceChildren(...names.map((name, at) => el('option', { value: String(at), textContent: name || `Column ${at + 1}` })));
    dom.by.value = String(by);
    dom.field.replaceChildren(...categoryFields().map(({ key }) => el('option', { value: key, textContent: key })), el('option', { value: CELLS, textContent: 'cell (barcode)' }));
    dom.field.value = ofCells ? CELLS : shown.key;
    dom.match.querySelector('.from-table-is').textContent = given === null ? 'A row for each' : 'is';
  }

  /** What of the table of cells is to be added, and what of it is not used. */
  function sayOfCells() {
    const why = cellsPart.whyNot();
    const count = cellsPart.count();
    const { found, of } = cellsPart.found ?? { found: 0, of: 0 };
    dom.found.textContent = cellsPart.found === null ? '' : `${formatCount(found)} of ${formatCountOf(of, 'cell')} found`;
    dom.found.classList.toggle('is-wrong', cellsPart.found !== null && found === 0);
    if (given === null) say('Choose a file or paste rows: a row for each cell, with its barcode.');
    else say(why === null ? `Adds ${formatCountOf(count, 'column')}${found === of ? '' : `. ${formatCount(of - found)} of ${formatCountOf(of, 'cell')} stay without a value`}.` : `${why}.`);
    writeText(dom.apply, count > 1 ? `Add ${formatCountOf(count, 'column')}` : 'Add column');
    setControlAvailability(dom.apply, adding !== null ? 'The columns are being added' : why);
    dom.notes.replaceChildren(...cellsPart.notes().map(text => el('p', { textContent: text, title: text })));
  }

  function render() {
    if (ofCells) {
      const { table: read } = cellsPart;
      renderGiven(read?.rows ?? 0, read?.names ?? [], read?.key ?? '');
      cellsPart.render();
      return;
    }
    dom.among.hidden = true;
    renderGiven((table?.rows.length ?? 1) - 1, table?.rows[0] ?? [], table?.by ?? '');
    const names = table?.facts.names.filter(name => name?.used).length ?? 0;
    dom.found.textContent = table === null ? formatCountOf(shown.categories.length, 'category', 'categories') : `${formatCount(names)} of ${formatCount(shown.categories.length)} found`;
    dom.found.classList.toggle('is-wrong', table !== null && names === 0);
    if (columns.length === 0) columns = [newColumn(shown.categories)];
    const cells = el('th', { scope: 'col', textContent: 'Cells' });
    cells.dataset.number = '';
    dom.rows.replaceChildren(el('table', { className: 'data-table from-table' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: shown.key }), cells, ...columns.map(headOf))),
      el('tbody', {}, ...shown.order.map(category => {
        const name = el('span', { className: 'from-table-category', textContent: shown.names[category], title: shown.names[category] });
        name.classList.toggle('is-unnamed', shown.unnamed[category]);
        const row = el('tr', {},
          el('th', { scope: 'row' }, name, ...spelledOf(category)),
          el('td', { textContent: formatCount(shown.cells[category]) }),
          ...columns.map((column, at) => {
            const input = el('input', { type: 'text', className: 'obs-select', value: column.typed.get(category) ?? column.texts[category] ?? '', placeholder: column.differ.get(category)?.join(' or ') ?? NO_VALUE });
            input.setAttribute('aria-label', `${column.name || 'New column'} of ${shown.names[category]}`);
            Object.assign(input.dataset, { of: String(at), category: String(category) });
            return el('td', {}, input);
          }));
        row.children[1].dataset.number = '';
        row.dataset.row = String(category);
        return row;
      }))));
    fitNames(dom.rows.querySelectorAll('.from-table-category'));
    refresh();
  }

  async function open({ field = null, readLabels = false, opener = null, added: told = null } = {}) {
    const fields = categoryFields();
    const key = field !== null && fields.some(each => each.key === field) ? field : sampleField(fields) || (fields[0]?.key ?? '');
    reset();
    added = told;
    // Without a categorical field, a table can be of the cells only.
    ofCells = key === '';
    try {
      if (!ofCells && !(await show(key))) return;
    } catch (error) {
      reportActionFailure(error, { failure: `${key} could not be read`, category: 'filter' });
      return;
    }
    if (readLabels) addLabels();
    render();
    owner.open(opener);
  }

  function addLabels() {
    const [most] = shown.wordings;
    if (most === undefined) return;
    columns = columns.filter(column => !isBlank(column));
    const column = columnOfLabels(shown.categories, most.wording, `${shown.key} (number)`);
    column.name = nameFor(column);
    columns.push(column);
  }

  async function openFiles(dropped) {
    if (state.cellIdentity.n === 0) return '';
    try {
      return await takeFiles(dropped.map(named));
    } catch (error) {
      if (dom.dialog.open) say(failureSentence(error));
      else reportActionFailure(error, { failure: `${dropped[0].name} could not be read`, category: 'data' });
      return null;
    }
  }

  /** @param {NamedBlob[]} files */
  async function takeFiles(files) {
    // In the open dialog the person sees what is found and chooses the column; from the page only a likely table opens it.
    if (dom.dialog.open) {
      await take(files);
      return null;
    }
    // A table of expression may be of any size: its first rows say whether any of it names a category, or the cells.
    const head = await headOfTable(files[0].blob);
    if (head.rows.length < 2) return '';
    const are = await rowsAre(head, { dropped: true });
    if (are === null) return whyNone(head, files[0].name);
    await open({ field: are.field ?? null });
    if (dom.dialog.open) await take(files, { are });
    return null;
  }

  /** Why a table dropped on the page is not taken for facts about the dataset shown, and what to do with it. */
  async function whyNone(given, name) {
    const fields = [];
    for (const { key } of categoryFields()) fields.push({ key, categories: (await read(key)).field.categories.map(categoryLabel) });
    const [nearest] = columnsNaming(given.rows.slice(1), fields);
    const near = nearest === undefined ? '' : ` The nearest, ${given.rows[0][nearest.column] || `Column ${nearest.column + 1}`}, shares only ${formatCountOf(nearest.found, 'name')} with ${nearest.field}.`;
    return `None of the columns of "${name}" names the donors or other categories of the open dataset, or its cells (such as ${(await cellNames())[0]}).${near} To choose the column yourself, press "Add facts from a table…" in ${placePath(PLACES.analysis)} › Samples and give it the file there. ${countsAsH5ad(name)}`;
  }

  /** Add the columns of a table of cells, a step each, and show the first. */
  async function addOfCells() {
    const made = [];
    let shownFirst = null;
    for (const { each, params } of await cellsPart.pushes()) {
      await actions.dispatch('field.push', params);
      cellsPart.added(each);
      made.push({ name: params.key, kind: params.kind });
      if (each.column.isShown === true) shownFirst = params.key;
    }
    await actions.dispatch('color.by', { field: { source: 'obs', key: shownFirst ?? made[0].name } });
    return made;
  }

  async function apply() {
    const params = ofCells ? null : paramsNow();
    if (adding !== null || (ofCells ? cellsPart.whyNot() !== null : params === null)) return;
    const work = { of: tables };
    adding = work;
    const told = added;
    const saidAgain = () => (ofCells ? render() : refresh());
    /** Whether the window still holds this table; one closed or given another meanwhile is the person's next work. */
    const end = () => {
      const isOpen = adding === work;
      if (isOpen) adding = null;
      const isShown = isOpen && work.of === tables;
      if (isOpen && !isShown) saidAgain();
      return isShown;
    };
    saidAgain();
    try {
      const made = ofCells ? await addOfCells() : params.columns;
      if (!ofCells) await actions.dispatch('field.from-table', params);
      if (end()) owner.close();
      told?.(made);
    } catch (error) {
      const isShown = end();
      if (isShown) saidAgain();
      if (isShown && error instanceof ActionRefused && !isQuietFailure(error)) say(failureSentence(error));
      else reportActionFailure(error, { failure: 'The columns could not be added', category: 'filter' });
    }
  }

  function reset() {
    turn += 1;
    tables += 1;
    coming = null;
    shown = null;
    given = null;
    ofCells = false;
    table = null;
    cellsPart.clear();
    columns = [];
    adding = null;
    added = null;
    dom.paste.value = '';
    dom.rows.replaceChildren();
  }

  /** Run what a control starts, its failure said on the status line. */
  const started = work => void work().catch(error => { if (!signal.aborted && dom.dialog.open) say(failureSentence(error)); });

  dom.choose.addEventListener('click', () => dom.file.click(), { signal });
  dom.file.addEventListener('change', () => {
    const files = [...dom.file.files].map(named);
    dom.file.value = '';
    if (files.length > 0) started(() => take(files));
  }, { signal });
  dom.dialog.addEventListener('paste', event => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    // A single value pasted in a box is that box's.
    if (event.target !== dom.paste && !/[\t\n]/.test(text.trim())) return;
    event.preventDefault();
    started(() => take([{ blob: new Blob([text]), name: 'Pasted table' }]));
  }, { signal });
  dom.paste.addEventListener('change', () => { if (dom.paste.value.trim() !== '') started(() => take([{ blob: new Blob([dom.paste.value]), name: 'Typed table' }])); }, { signal });
  dom.labels.addEventListener('click', () => { addLabels(); render(); }, { signal });
  dom.drop.addEventListener('click', () => {
    // One still being read is let go of too.
    tables += 1;
    coming = null;
    given = null;
    table = null;
    cellsPart.clear();
    columns = columns.filter(column => column.origin !== 'table');
    dom.paste.value = '';
    render();
    dom.paste.focus();
  }, { signal });
  dom.add.addEventListener('click', () => {
    columns.push(newColumn(shown.categories));
    render();
    dom.rows.querySelector(`input[data-name="${columns.length - 1}"]`)?.focus();
  }, { signal });
  dom.by.addEventListener('change', () => {
    if (ofCells) {
      started(() => take(given.files, { are: { cells: Number(dom.by.value) } }));
      return;
    }
    table.by = Number(dom.by.value);
    table.letGo.clear();
    takeColumns();
    render();
  }, { signal });
  dom.field.addEventListener('change', () => started(() => choose(dom.field.value)), { signal });
  dom.rows.addEventListener('input', event => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    if (input.dataset.of === undefined) return;
    const column = columns[Number(input.dataset.of)];
    const category = Number(input.dataset.category);
    // Put back as it was given, it is what the table says.
    if (input.value === (column.texts[category] ?? '')) column.typed.delete(category);
    else column.typed.set(category, input.value);
    refresh();
  }, { signal });
  // Enter in the table goes to the row below, as in a spreadsheet; it never adds columns half typed.
  dom.rows.addEventListener('keydown', event => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    if (event.key !== 'Enter' || event.isComposing || input.tagName !== 'INPUT' || input.type !== 'text') return;
    event.preventDefault();
    const boxes = [...dom.rows.querySelectorAll(`input[data-of="${input.dataset.of ?? input.dataset.name}"]`)];
    boxes[boxes.indexOf(input) + 1]?.focus();
  }, { signal });
  dom.form.addEventListener('submit', event => {
    event.preventDefault();
    void apply();
  }, { signal });

  const cellsPart = createCellsPart({
    el, dom, state, signal, cellNames, fillKinds,
    freeName: (name, kind, others) => (isTaken(name, kind, CELLS_TABLE_OPERATION) || others.includes(name) ? numbered(name, others) : name),
    isTaken, changed: sayOfCells,
  });

  const api = {
    open, openFiles,
    destroy() {
      controller.abort();
      owner.destroy();
      if (current === api) current = null;
    },
  };
  current = api;
  return api;
}
