/**
 * @fileoverview The one table of results: the genes, sets, cell types or
 * pages an analysis or a computation answers with, sorted by any heading.
 *
 * A column holds words or a number. A number that is not there is written
 * `NO_VALUE` (or why there is none, where the column says so) and stands
 * last, whichever way the table is sorted; an endless one (the ratio to a
 * share of nothing, a t of cells that do not vary) is a number, written ∞ or
 * -∞ in every column; equal values keep the order the rows were given in,
 * which is the order shown first.
 *
 * Only the rows a person scrolls to are made: a table of forty thousand
 * genes costs what one of two hundred does, and a screen reader is told how
 * many rows there are and which one it reads. Numbers are sorted at once,
 * names in slices that let the page go on, the old order standing meanwhile.
 *
 * A table by category (a row a cell type, a sample, a set) is made of the
 * places of the categories, each column reading what it shows by the place;
 * where one was not tested, the column says why in place of its number, and
 * what a category holds stands under its row:
 *
 *     const table = createResultTable({
 *       label: 'Differential expression by cell type',
 *       columns: [
 *         { key: 'type', title: 'Cell type', words: at => names[at], cell: at => buttonOf(at) },
 *         { key: 'genes', title: 'Genes', number: at => counts[at] ?? NaN, text: formatCount, missing: at => reasons[at] },
 *       ],
 *       rows: names.map((_, at) => at),
 *     });
 *     table.open(at, genesOf(at));
 *
 * After what names the row stand the columns that answer (an effect, its
 * adjusted p), then those that explain them (the means, the statistic, how
 * many were tested): a narrow pane shows the answer first.
 *
 * Its look is `assets/css/components/_tables.css` (`.data-table`); facts of a
 * label and a value are a fact list (`renderFactList`, `controls.js`).
 *
 * @module ui/components/result-table
 */

import { NO_VALUE, endlessText, formatSignificant } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';
import { writeText } from '../../utils/dom-utils.js';
import { createShape } from './shape.js';

/** Rows made at a time: a screenful many times over, and a few milliseconds of work. */
const ROWS_A_PART = 200;
/** How many rows before the last one made the next part is asked for. */
const ROWS_AHEAD = 40;
/** Names sorted, or merged, before the page has its turn: about ten milliseconds of comparing. */
const NAMES_A_SLICE = 2000;

/** Names as a person orders them: "Cluster 2" before "Cluster 10". Made at the first table sorted by name. */
let names = null;
const compareNames = (a, b) => (names ??= new Intl.Collator('en', { numeric: true })).compare(a, b);

/**
 * @template Row
 * @typedef {Object} ResultColumn
 * @property {string} key
 * @property {string} title - The heading, a word or two
 * @property {string} [hint] - What the heading means (its tooltip)
 * @property {(row: Row) => string} [words] - A column of words: the row's
 * @property {(row: Row) => HTMLElement} [cell] - What stands in the cell of a
 *   column of words instead of its text (a gene to color by)
 * @property {(row: Row) => number} [number] - A column of numbers: the row's; NaN where there is none
 * @property {(value: number, row: Row) => string} [text] - How a finite number is written (three significant figures when omitted)
 * @property {(row: Row) => string} [missing] - What is written where there is no number (`NO_VALUE` when omitted)
 * @property {boolean} [ascending] - Whether the first click on the heading
 *   sorts smallest first (a p-value, a rank); words do, numbers do not
 */

/**
 * The rows in the order of one column. Equal rows, and those without a value
 * (last either way), keep their order.
 *
 * @template Row
 * @param {ReadonlyArray<Row>} rows
 * @param {ResultColumn<Row>} column
 * @param {boolean} ascending
 * @param {() => Promise<boolean>} goOn - Gives the page its turn between two slices; false: another order was asked, stop
 * @returns {Row[]|Promise<Row[]|null>} At once for numbers and for few names
 */
export function rowsInOrder(rows, column, ascending, goOn) {
  const sign = ascending ? 1 : -1;
  if (column.number !== undefined) {
    const values = Float64Array.from(rows, row => /** @type {(row: Row) => number} */ (column.number)(row));
    const [held, none] = [[], []];
    values.forEach((value, place) => (value === value ? held : none).push(place));
    held.sort((a, b) => (values[a] === values[b] ? 0 : values[a] < values[b] ? -sign : sign));
    return [...held, ...none].map(place => rows[place]);
  }
  const values = rows.map(row => /** @type {(row: Row) => string} */ (column.words)(row));
  const compare = (a, b) => sign * compareNames(values[a], values[b]);
  return rows.length <= NAMES_A_SLICE ? values.map((_, place) => place).sort(compare).map(place => rows[place]) : inOrderBySlices(rows, compare, goOn);
}

/** The rows ordered by `compare` of two places (0 keeps their order), sorted and merged a slice at a time. */
async function inOrderBySlices(rows, compare, goOn) {
  let runs = [];
  for (let from = 0; from < rows.length; from += NAMES_A_SLICE) {
    const run = [];
    for (let place = from; place < Math.min(rows.length, from + NAMES_A_SLICE); place++) run.push(place);
    runs.push(run.sort(compare));
    if (!await goOn()) return null;
  }
  let since = 0;
  while (runs.length > 1) {
    const merged = [];
    for (let at = 0; at < runs.length; at += 2) {
      const [left, right] = [runs[at], runs[at + 1] ?? []];
      const both = [];
      let [i, j] = [0, 0];
      while (i < left.length || j < right.length) {
        const fromLeft = j === right.length || (i < left.length && compare(left[i], right[j]) <= 0);
        both.push(fromLeft ? left[i++] : right[j++]);
        since += 1;
        if (since === NAMES_A_SLICE * 4) {
          since = 0;
          if (!await goOn()) return null;
        }
      }
      merged.push(both);
    }
    runs = merged;
  }
  return runs[0].map(place => rows[place]);
}

/** A heading's words: a last one of one letter ("Adj. p", "Component 1") stays on the line of the word before it. */
function headingWords(title) {
  const [end] = /\S+ \S$/.exec(title) ?? [''];
  const together = document.createElement('span');
  together.className = 'data-table-one-line';
  together.textContent = end;
  return [title.slice(0, title.length - end.length), ...(end === '' ? [] : [together])];
}

/**
 * @template Row
 * @param {object} options
 * @param {string} options.label - What the table lists, for a screen reader ("Genes of B cells")
 * @param {ReadonlyArray<ResultColumn<Row>>} options.columns - The first names the row
 * @param {ReadonlyArray<Row>} options.rows - In the order shown first
 * @param {boolean} [options.sortable] - False where the order is the meaning (Count, Mean, Median)
 * @param {(row: Row) => 'up'|'down'|null} [options.tone] - Higher or lower than what the row is compared with
 * @param {(row: Row, key: string) => boolean} [options.muted] - A number a run still refines: as it is now, not yet to be quoted
 * @param {string} [options.empty] - What is said of no rows, a sentence
 * @returns {{element: HTMLElement, show: (rows: ReadonlyArray<Row>) => void, rewrite: () => void,
 *   open: (row: Row|null, content?: Node|null) => void, reveal: (row: Row) => Promise<void>}}
 */
export function createResultTable({ label, columns, rows, sortable = true, tone, muted, empty = 'Nothing to list.' }) {
  for (const { key, words, number } of columns) {
    if ((words === undefined) === (number === undefined)) throw new ContractError('result-column-kind', `The column "${key}" holds words or a number, one of them`);
  }
  const element = document.createElement('div');
  element.className = 'data-table-box';
  const table = document.createElement('table');
  table.className = 'data-table';
  table.setAttribute('aria-label', label);
  const headings = document.createElement('tr');
  headings.setAttribute('aria-rowindex', '1');
  const head = document.createElement('thead');
  head.append(headings);
  const body = document.createElement('tbody');
  table.append(head, body);
  const none = document.createElement('p');
  none.className = 'empty-state';
  none.textContent = empty;

  /** The rows as given, and in the order shown. */
  let given = rows;
  let shown = rows;
  /** @type {{column: ResultColumn<Row>, ascending: boolean}|null} */
  let sorted = null;
  /** Each row made, with its element. @type {Map<Row, HTMLTableRowElement>} */
  let made = new Map();
  /** What stands under one row. @type {{row: Row, line: HTMLTableRowElement}|null} */
  let opened = null;
  /** Counts the orders asked for: a slower one that lands after a newer is dropped. */
  let asked = 0;

  // The next rows are made as the last ones come into sight. Two rows are watched: one a little before the end, so that
  // the next are there in time, and the last itself, which a scrollbar dragged to the end arrives at.
  const sight = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) makeUpTo(made.size + ROWS_A_PART);
  });

  /** Write a row's words and numbers as they are now. */
  function write(line, row) {
    columns.forEach((column, at) => {
      const cell = line.children[at];
      if (column.cell !== undefined) return;
      let said;
      if (column.number === undefined) said = column.words(row);
      else {
        const value = column.number(row);
        // Why there is no number is words, which may take more than a line.
        if (value !== value) cell.dataset.none = '';
        else delete cell.dataset.none;
        if (value !== value) said = column.missing?.(row) ?? NO_VALUE;
        else if (!Number.isFinite(value)) said = endlessText(value);
        else said = column.text === undefined ? formatSignificant(value) : column.text(value, row);
        if (muted?.(row, column.key) === true) cell.dataset.settling = '';
        else delete cell.dataset.settling;
      }
      writeText(cell, said);
    });
  }

  function lineOf(row, place) {
    const line = document.createElement('tr');
    line.setAttribute('aria-rowindex', String(place + 2));
    const said = tone?.(row) ?? null;
    if (said !== null) line.dataset.tone = said;
    columns.forEach((column, at) => {
      const cell = document.createElement(at === 0 ? 'th' : 'td');
      if (at === 0) cell.setAttribute('scope', 'row');
      if (column.number !== undefined) cell.dataset.number = '';
      if (column.cell !== undefined) cell.append(column.cell(row));
      line.append(cell);
    });
    write(line, row);
    return line;
  }

  function makeUpTo(count) {
    const end = Math.min(shown.length, count);
    if (made.size < end) {
      const part = document.createDocumentFragment();
      for (let place = made.size; place < end; place++) {
        const line = lineOf(shown[place], place);
        made.set(shown[place], line);
        part.append(line);
        if (opened !== null && opened.row === shown[place]) part.append(opened.line);
      }
      body.append(part);
    }
    sight?.disconnect();
    if (end < shown.length) {
      sight?.observe(made.get(shown[Math.max(0, end - 1 - ROWS_AHEAD)]));
      sight?.observe(made.get(shown[end - 1]));
    }
  }

  function draw(order) {
    shown = order;
    made = new Map();
    body.replaceChildren();
    table.setAttribute('aria-rowcount', String(shown.length + 1));
    const stands = shown.length === 0 ? none : table;
    if (element.firstChild !== stands) element.replaceChildren(stands);
    makeUpTo(ROWS_A_PART);
  }

  /** The rows given, in the order asked for; the order that stands stays until the new one is ready. */
  function arrange() {
    const turn = ++asked;
    const order = sorted === null ? given : rowsInOrder(given, sorted.column, sorted.ascending, async () => {
      await yieldToMacrotask();
      return turn === asked;
    });
    if (order instanceof Promise) void order.then(ready => { if (ready !== null && turn === asked) draw(ready); });
    else draw(order);
  }

  for (const column of columns) {
    const heading = document.createElement('th');
    heading.setAttribute('scope', 'col');
    if (column.number !== undefined) heading.dataset.number = '';
    if (column.hint !== undefined) heading.title = column.hint;
    if (!sortable) heading.append(...headingWords(column.title));
    else {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'data-table-sort';
      const arrow = createShape('down');
      button.append(...headingWords(column.title), arrow);
      button.addEventListener('click', () => {
        sorted = { column, ascending: sorted?.column === column ? !sorted.ascending : column.ascending ?? column.number === undefined };
        for (const other of headings.children) other.removeAttribute('aria-sort');
        heading.setAttribute('aria-sort', sorted.ascending ? 'ascending' : 'descending');
        arrow.dataset.shape = sorted.ascending ? 'up' : 'down';
        arrange();
      });
      heading.append(button);
    }
    headings.append(heading);
  }
  arrange();

  return {
    element,
    /** Other rows, sorted as the table is now. */
    show(next) {
      given = next;
      arrange();
    },
    /** The numbers as they are now, in the rows as they stand: no row moves until the person sorts again. */
    rewrite() {
      for (const [row, line] of made) write(line, row);
    },
    /** Stand something under a row (null: under none); it stays under it however the table is sorted. */
    open(row, content = null) {
      opened?.line.remove();
      opened = null;
      if (row === null || content === null) return;
      const line = document.createElement('tr');
      line.className = 'data-table-under';
      const cell = document.createElement('td');
      cell.colSpan = columns.length;
      cell.append(content);
      line.append(cell);
      opened = { row, line };
      made.get(row)?.after(line);
    },
    /**
     * Bring a row into sight, with what stands under it as far as there is room; the rows before it are made on the
     * way, the page given its turn between two parts.
     */
    async reveal(row) {
      const turn = asked;
      const place = shown.indexOf(row);
      while (made.size <= place) {
        makeUpTo(made.size + ROWS_A_PART);
        await yieldToMacrotask();
        if (turn !== asked) return;
      }
      if (opened?.row === row) opened.line.scrollIntoView({ block: 'nearest' });
      made.get(row)?.scrollIntoView({ block: 'nearest' });
    },
  };
}

/**
 * The line over a table that lists more than it shows: "1,402 of 33,538 tested genes pass the filters".
 * @param {string} text
 * @returns {HTMLParagraphElement}
 */
export function createTableNote(text) {
  const note = document.createElement('p');
  note.className = 'data-table-note';
  note.textContent = text;
  return note;
}
