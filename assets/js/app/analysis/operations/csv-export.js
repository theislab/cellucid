/**
 * CSV text of per-cell analysis data, written in chunks.
 *
 * A page-data export is one row per cell: half a million cells is a 15 MB
 * text. Joining one string per row on the main thread holds it for tens of
 * milliseconds and builds the whole text twice (rows, then the join; measured:
 * 37_decisions_analysis.md). This writer runs in an
 * analysis worker (operations/operation-handlers.js): rows are encoded as UTF-8 a
 * batch at a time into `Blob` parts, and the `Blob` is handed back, so the main
 * thread never sees the text.
 *
 * The bytes are exactly those of joining the rows with "\n": a header, then
 * one row per value, no trailing line break; numbers are written with
 * `String(number)` (an endless one as `Inf`: `endlessWord`), a missing value
 * (NaN) as an empty cell, and text is quoted when it holds a quote, comma or
 * line break.
 *
 * @module compute/csv-export
 */

import { ContractError } from '../../../utils/errors.js';
import { endlessWord } from '../../../utils/format-units.js';

/**
 * Convert a value to a safe CSV cell.
 * - Numbers: `String(number)`; an endless one -> `Inf` or `-Inf`; NaN -> empty
 * - Strings/others: quoted if needed; quotes are escaped by doubling
 *
 * @param {*} value
 * @returns {string}
 */
export function toCSVCell(value) {
  if (value === null || value === undefined) return '';

  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '';
    return Number.isFinite(value) ? String(value) : endlessWord(value);
  }

  return csvText(String(value));
}

/**
 * A text a spreadsheet would run as a formula that reaches beyond its cell:
 * it begins as one, and holds a call, a program's name or another sheet's.
 * One that has the apostrophe of `csvText` already is one too, so that
 * taking an apostrophe away gives back every text as it was.
 */
const FORMULA = /^'*\s*[=+\-@][^]*[(|!]/;

/**
 * Text as one CSV cell, the one rule of every CSV the app writes: quoted
 * when it holds a quote, a comma or a line break (`\n` or `\r`), each quote
 * doubled. A name may come from somebody else's file, and a spreadsheet runs
 * a cell that is written as a formula: such a text gets an apostrophe before
 * it, which makes it text there. The packages take it away again
 * (`_results.py` `_csv_text`, `round-trip.R` `.csv_text`).
 *
 * @param {string} text
 * @returns {string}
 */
export function csvText(text) {
  const plain = FORMULA.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(plain) ? `"${plain.replace(/"/g, '""')}"` : plain;
}

/** The lines a Blob part of `creditedCsvSteps` holds. */
const LINES_A_PART = 1000;

/**
 * Lines as CSV, in steps: first whose data it is, a line each behind a `#`
 * (pandas `comment='#'`, R `comment.char="#"`), then the header, then the
 * lines.
 *
 * @param {ReadonlyArray<string>} credit
 * @param {ReadonlyArray<string>} header
 * @param {Iterable<ReadonlyArray<string|number>>} lines - Each its cells, as they stand in the file
 * @returns {Generator<void, Blob, void>}
 */
export function* creditedCsvSteps(credit, header, lines) {
  const parts = [`${credit.map(line => `# ${line.replace(/[\n\r]+/g, ' ')}\n`).join('')}${header.map(csvText).join(',')}\n`];
  let held = [];
  for (const line of lines) {
    held.push(`${line.join(',')}\n`);
    if (held.length === LINES_A_PART) {
      parts.push(held.join(''));
      held = [];
    }
    yield;
  }
  parts.push(held.join(''));
  return new Blob(parts, { type: 'text/csv' });
}

/** Characters gathered before a batch is encoded into a Blob part. */
const BATCH_CHARACTERS = 1 << 20;

/**
 * Collects CSV lines, joined by line breaks, as UTF-8 Blob parts.
 */
class CsvBlobWriter {
  constructor() {
    this._encoder = new TextEncoder();
    this._parts = [];
    this._pending = [];
    this._pendingCharacters = 0;
  }

  line(text) {
    this._pending.push(text);
    this._pendingCharacters += text.length + 1;
    if (this._pendingCharacters >= BATCH_CHARACTERS) this._flush();
  }

  _flush() {
    if (this._pending.length === 0) return;
    // Every batch after the first starts with the line break that separates
    // it from the previous one.
    const text = (this._parts.length === 0 ? '' : '\n') + this._pending.join('\n');
    this._parts.push(this._encoder.encode(text));
    this._pending = [];
    this._pendingCharacters = 0;
  }

  blob() {
    this._flush();
    return new Blob(this._parts, { type: 'text/csv' });
  }
}

/**
 * The value of row `i` of a page: its number, its label, or null.
 * @param {{values: ArrayLike<unknown>, categories?: string[]|null, missingCode?: number|null}} page
 */
function pageValueReader(page) {
  const { values, categories = null, missingCode = null } = page;
  if (categories === null) return i => values[i];
  return i => {
    const code = values[i];
    return code === missingCode ? null : categories[code];
  };
}

function requirePages(pages) {
  if (!Array.isArray(pages)) {
    throw new ContractError('csv-pages-list', 'CSV export pages must be an array');
  }
  for (const page of pages) {
    if (
      page === null || typeof page !== 'object' ||
      typeof page.pageName !== 'string' ||
      !page.values || !Number.isSafeInteger(page.values.length)
    ) {
      throw new ContractError('csv-page', 'Each CSV export page needs a name and values');
    }
    if (page.categories !== undefined && page.categories !== null && !Array.isArray(page.categories)) {
      throw new ContractError('csv-page-categories', 'CSV export page categories must be an array of labels');
    }
  }
}

/**
 * A page of a per-cell CSV as it is written: its cells named by original
 * position, the cell's row in the dataset in its original order, as every
 * export and the notebook name a cell, and its rows ascending by it (the
 * dataset's own row order), each value with its cell. Inside the app a cell
 * is its open position; a subsample, or a file stored in priority order,
 * opens cells at other positions and in another order, translated by the
 * open dataset's cell identity (`CellIdentity.originalValues`). A page
 * without indices holds every open cell, in open order; written, its
 * `cellIndices` are null when that is every cell of the dataset (the rows
 * are numbered as they are).
 *
 * @template {{values: ArrayLike<unknown>, cellIndices?: ArrayLike<number>|null}} P
 * @param {P} page
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity
 * @returns {P & {values: ArrayLike<unknown>, cellIndices: ArrayLike<number>|null}}
 */
export function pageInOriginalOrder(page, identity) {
  if (typeof identity?.originalValues !== 'function') {
    throw new ContractError('csv-cell-identity', "A per-cell CSV needs the open dataset's cell identity");
  }
  const { cells, values } = identity.originalValues(page.cellIndices ?? null, page.values);
  return { ...page, values, cellIndices: cells };
}

/** The layouts of one value a cell, with the columns that say which cells: a page, a field's group, or a group and its part of a split. */
const VALUE_LAYOUTS = Object.freeze({ 'page-data': 'page', 'group-data': 'group', 'split-data': 'group,split' });

/**
 * The header line of a per-cell CSV layout.
 *
 * @param {'page-data'|'group-data'|'split-data'|'signature-scores'} layout
 * @param {string} [column] - 'page-data', 'group-data' and 'split-data': the
 *   value column (a variable's name); 'signature-scores': what the cells are scored per, `page` (the
 *   highlight pages chosen) or `group` (the categories of a Group by field),
 *   as the result's table names its rows
 * @returns {string}
 */
export function perCellCSVHeader(layout, column) {
  const [names, value] = columnsAroundCell(layout, column);
  return `${names},cell_index,${value}`;
}

/** The columns before the one that says whose value a row is, and the value's. */
function columnsAroundCell(layout, column) {
  if (Object.hasOwn(VALUE_LAYOUTS, layout)) {
    if (typeof column !== 'string') {
      throw new ContractError('csv-variable-name', 'A page-data CSV needs its variable name');
    }
    return [VALUE_LAYOUTS[layout], toCSVCell(column)];
  }
  if (layout === 'signature-scores') {
    if (column !== 'page' && column !== 'group') {
      throw new ContractError('csv-signature-layout', 'A signature-scores CSV is per page or per group');
    }
    return [`${column},set`, 'score'];
  }
  throw Object.assign(new RangeError(`Unknown CSV export layout: ${String(layout)}`), { code: 'csv-layout' });
}

/**
 * The CSV of one value a sample (`stats/sample-means.js`), a row a sample of
 * a page or a group: the per-cell file's names, whose value it is in place of
 * the cell, and how many cells it is the mean of.
 *
 * @param {'page-data'|'group-data'|'split-data'|'signature-scores'} layout
 * @param {Array<{pageName: string, series?: string, setName?: string, values: ArrayLike<number>, samples: import('../stats/sample-means.js').PageSamples}>} pages
 * @param {string} column - As `perCellCSVHeader` takes it
 * @returns {string}
 */
export function sampleMeansCSV(layout, pages, column) {
  const [names, value] = columnsAroundCell(layout, column);
  // The field that names the samples may be called as another of the columns.
  const { field } = pages[0].samples;
  const sample = [...names.split(','), 'cells', value].includes(toCSVCell(field)) ? `${field}_sample` : field;
  return [
    `${names},${toCSVCell(sample)},cells,${layout === 'signature-scores' ? 'mean_score' : value}`,
    ...pages.flatMap(({ pageName, series, setName, values, samples }) => (
      // As their field lists them, so that two groups' rows can be laid side by side.
      [...samples.names.keys()].sort((a, b) => samples.codes[a] - samples.codes[b]).map(i => (
        [pageName, ...(layout === 'split-data' ? [series] : layout === 'signature-scores' ? [setName] : []), samples.names[i], samples.cells[i], values[i]].map(toCSVCell).join(',')
      ))
    )),
  ].join('\n');
}

/**
 * The data lines of a per-cell CSV, joined by line breaks, without the header
 * and without a trailing break (an empty Blob when there is no line):
 * - 'page-data': `page,cell_index,value`, one line per value; a page without
 *   cell indices numbers its rows from `firstRow` (0 by default); 'group-data'
 *   as it, `group` for `page`; 'split-data' `group,split,cell_index,value`,
 *   the split's part the page's `series`;
 * - 'signature-scores': `page|group,set,cell_index,score`, one line per
 *   finite score (`pageName` names the page or group, `setName` the gene set).
 * A file split into row ranges is these Blobs joined by line breaks.
 *
 * @param {'page-data'|'group-data'|'split-data'|'signature-scores'} layout
 * @param {Array<{pageName: string, series?: string|null, cellIndices?: ArrayLike<number>|null, values: ArrayLike<unknown>, categories?: string[]|null, missingCode?: number|null, firstRow?: number}>} pages
 * @returns {Blob}
 */
export function perCellCSVRows(layout, pages) {
  requirePages(pages);
  const writer = new CsvBlobWriter();
  if (Object.hasOwn(VALUE_LAYOUTS, layout)) {
    for (const page of pages) {
      const pageName = layout === 'split-data' ? `${toCSVCell(page.pageName)},${toCSVCell(page.series)}` : toCSVCell(page.pageName);
      const valueAt = pageValueReader(page);
      const cells = page.cellIndices ?? null;
      const firstRow = page.firstRow ?? 0;
      for (let i = 0; i < page.values.length; i++) {
        const cell = cells?.[i] ?? firstRow + i;
        writer.line(`${pageName},${toCSVCell(cell)},${toCSVCell(valueAt(i))}`);
      }
    }
  } else if (layout === 'signature-scores') {
    for (const page of pages) {
      const prefix = `${toCSVCell(page.pageName)},${toCSVCell(page.setName ?? '')}`;
      const { values } = page;
      const cells = page.cellIndices ?? null;
      const firstRow = page.firstRow ?? 0;
      for (let i = 0; i < values.length; i++) {
        const value = values[i];
        if (!Number.isFinite(value)) continue;
        const cell = cells?.[i] ?? firstRow + i;
        writer.line(`${prefix},${toCSVCell(cell)},${String(value)}`);
      }
    }
  } else {
    throw Object.assign(new RangeError(`Unknown CSV export layout: ${String(layout)}`), { code: 'csv-layout' });
  }
  return writer.blob();
}

/**
 * A whole per-cell CSV file from its header and the row Blobs of consecutive
 * row ranges.
 *
 * @param {string} header
 * @param {Blob[]} rowParts
 * @returns {Blob}
 */
export function joinPerCellCSV(header, rowParts) {
  const parts = [header];
  for (const part of rowParts) {
    if (part.size === 0) continue;
    parts.push('\n', part);
  }
  return new Blob(parts, { type: 'text/csv' });
}

/**
 * Split pages into at most `parts` consecutive row ranges of about equal size,
 * each a list of page slices (`values`, `cellIndices` copied for the range,
 * `firstRow` the slice's first row in its page).
 *
 * @param {Array<{pageName: string, values: ArrayLike<unknown>, cellIndices?: ArrayLike<number>|null, categories?: string[]|null, missingCode?: number|null}>} pages
 * @param {number} parts
 * @returns {Array<Object[]>}
 */
export function splitPerCellRows(pages, parts) {
  requirePages(pages);
  if (!Number.isSafeInteger(parts) || parts < 1) {
    throw Object.assign(new RangeError('CSV row range count must be a positive integer'), { code: 'csv-row-range' });
  }
  const total = pages.reduce((sum, page) => sum + page.values.length, 0);
  const size = Math.max(1, Math.ceil(total / parts));
  const ranges = [];
  let current = [];
  let filled = 0;
  for (const page of pages) {
    let from = 0;
    while (from < page.values.length) {
      const to = Math.min(page.values.length, from + (size - filled));
      current.push({
        pageName: page.pageName,
        series: page.series ?? null,
        values: page.values.slice(from, to),
        cellIndices: page.cellIndices ? page.cellIndices.slice(from, to) : null,
        setName: page.setName ?? null,
        categories: page.categories ?? null,
        missingCode: page.missingCode ?? null,
        firstRow: from
      });
      filled += to - from;
      from = to;
      if (filled === size) {
        ranges.push(current);
        current = [];
        filled = 0;
      }
    }
  }
  if (current.length > 0) ranges.push(current);
  return ranges;
}

/**
 * The gene columns of an analysis table (DE, markers): `names`, each gene's
 * identifier -- the var index, `adata.var_names`, as every boundary names a
 * gene (`geneIdentities`) and as scanpy's `rank_genes_groups_df` writes it --
 * then `symbols`, the name the viewer shows, when any of them differs (a
 * var column names the genes in Data mapping).
 *
 * @param {string[]} genes - The names the viewer shows
 * @param {string[]} ids - Each gene's identifier
 * @returns {{header: string, cells: (index: number) => string}}
 */
export function geneNameColumns(genes, ids) {
  if (ids.length !== genes.length) throw Object.assign(new RangeError('Every gene of an analysis table needs its identifier'), { code: 'csv-gene-identifier' });
  const symbols = ids.some((id, i) => String(id) !== String(genes[i]));
  return {
    header: symbols ? 'names,symbols' : 'names',
    cells: index => (symbols ? `${toCSVCell(ids[index])},${toCSVCell(genes[index])}` : toCSVCell(ids[index])),
  };
}

/**
 * Every gene of every group of a marker run, one line each (long format),
 * with scanpy's `rank_genes_groups_df` column names plus `auroc`,
 * `small_group` and `tested`; fractions are 0–1 as scanpy writes them. Each
 * group's genes are in the run's gene order, named by `geneNameColumns`.
 *
 * @param {{genes: string[], ids: string[], groups: Array<{name: string, tested: boolean, small: boolean}>,
 *   scores: Float32Array[], change: {name: string, values: Float32Array[]}, pvals: Float64Array[],
 *   pvalsAdj: Float64Array[], pctIn: Float32Array[], pctRef: Float32Array[], auroc: Float32Array[], groupsTested: string|null}} markers -
 *   `change`: `logfoldchanges`, or what else the run's change is (`stats/differential-words.js` `changeNames`); `groupsTested`: of how many
 *   groups the run is, last in every line, where it is without some (null: of every one)
 * @returns {Blob} With its header line
 */
export function markerStatisticsCSV(markers) {
  const { genes, ids, groups, scores, change, pvals, pvalsAdj, pctIn, pctRef, auroc, groupsTested } = markers;
  const last = groupsTested === null ? '' : `,${toCSVCell(groupsTested)}`;
  const writer = new CsvBlobWriter();
  const columns = geneNameColumns(genes, ids);
  writer.line(`group,${columns.header},scores,${change.name},pvals,pvals_adj,pct_nz_group,pct_nz_reference,auroc,small_group,tested${groupsTested === null ? '' : ',groups_tested'}`);
  const names = genes.map((_, i) => columns.cells(i));
  groups.forEach((group, g) => {
    const groupCell = toCSVCell(group.name);
    const small = group.small ? 'true' : 'false';
    const tested = group.tested ? 'true' : 'false';
    for (let i = 0; i < genes.length; i++) {
      writer.line([
        groupCell,
        names[i],
        toCSVCell(scores[g][i]),
        toCSVCell(change.values[g][i]),
        toCSVCell(pvals[g][i]),
        toCSVCell(pvalsAdj[g][i]),
        toCSVCell(pctIn[g][i] / 100),
        toCSVCell(pctRef[g][i] / 100),
        toCSVCell(auroc[g][i]),
        small,
        tested
      ].join(',') + last);
    }
  });
  return writer.blob();
}
