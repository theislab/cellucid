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
 * `String(number)`, a non-finite number or a missing value as an empty cell,
 * and text is quoted when it holds a quote, comma or line break.
 *
 * @module compute/csv-export
 */

/**
 * Convert a value to a safe CSV cell.
 * - Numbers: finite numbers only; non-finite -> empty
 * - Strings/others: quoted if needed; quotes are escaped by doubling
 *
 * @param {*} value
 * @returns {string}
 */
export function toCSVCell(value) {
  if (value === null || value === undefined) return '';

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  return csvText(String(value));
}

/**
 * Text as one CSV cell, the one quoting rule of every CSV the app writes:
 * quoted when it holds a quote, a comma or a line break (`\n` or `\r`), each
 * quote doubled.
 *
 * @param {string} text
 * @returns {string}
 */
export function csvText(text) {
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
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
    throw new TypeError('CSV export pages must be an array');
  }
  for (const page of pages) {
    if (
      page === null || typeof page !== 'object' ||
      typeof page.pageName !== 'string' ||
      !page.values || !Number.isSafeInteger(page.values.length)
    ) {
      throw new TypeError('Each CSV export page needs a name and values');
    }
    if (page.categories !== undefined && page.categories !== null && !Array.isArray(page.categories)) {
      throw new TypeError('CSV export page categories must be an array of labels');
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
    throw new TypeError("A per-cell CSV needs the open dataset's cell identity");
  }
  const { cells, values } = identity.originalValues(page.cellIndices ?? null, page.values);
  return { ...page, values, cellIndices: cells };
}

/**
 * The header line of a per-cell CSV layout.
 *
 * @param {'page-data'|'signature-scores'} layout
 * @param {string} [column] - 'page-data': the value column (a variable's
 *   name); 'signature-scores': what the cells are scored per, `page` (the
 *   highlight pages chosen) or `group` (the categories of a Group by field),
 *   as the result's table names its rows
 * @returns {string}
 */
export function perCellCSVHeader(layout, column) {
  if (layout === 'page-data') {
    if (typeof column !== 'string') {
      throw new TypeError('A page-data CSV needs its variable name');
    }
    return `page,cell_index,${toCSVCell(column)}`;
  }
  if (layout === 'signature-scores') {
    if (column !== 'page' && column !== 'group') {
      throw new TypeError('A signature-scores CSV is per page or per group');
    }
    return `${column},set,cell_index,score`;
  }
  throw new RangeError(`Unknown CSV export layout: ${String(layout)}`);
}

/**
 * The data lines of a per-cell CSV, joined by line breaks, without the header
 * and without a trailing break (an empty Blob when there is no line):
 * - 'page-data': `page,cell_index,value`, one line per value; a page without
 *   cell indices numbers its rows from `firstRow` (0 by default);
 * - 'signature-scores': `page|group,set,cell_index,score`, one line per
 *   finite score (`pageName` names the page or group, `setName` the gene set).
 * A file split into row ranges is these Blobs joined by line breaks.
 *
 * @param {'page-data'|'signature-scores'} layout
 * @param {Array<{pageName: string, cellIndices?: ArrayLike<number>|null, values: ArrayLike<unknown>, categories?: string[]|null, missingCode?: number|null, firstRow?: number}>} pages
 * @returns {Blob}
 */
export function perCellCSVRows(layout, pages) {
  requirePages(pages);
  const writer = new CsvBlobWriter();
  if (layout === 'page-data') {
    for (const page of pages) {
      const pageName = toCSVCell(page.pageName);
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
    throw new RangeError(`Unknown CSV export layout: ${String(layout)}`);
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
    throw new RangeError('CSV row range count must be a positive integer');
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
  if (ids.length !== genes.length) throw new RangeError('Every gene of an analysis table needs its identifier');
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
 *   scores: Float32Array[], logfoldchanges: Float32Array[], pvals: Float64Array[],
 *   pvalsAdj: Float64Array[], pctIn: Float32Array[], pctRef: Float32Array[], auroc: Float32Array[]}} markers
 * @returns {Blob} With its header line
 */
export function markerStatisticsCSV(markers) {
  const { genes, ids, groups, scores, logfoldchanges, pvals, pvalsAdj, pctIn, pctRef, auroc } = markers;
  const writer = new CsvBlobWriter();
  const columns = geneNameColumns(genes, ids);
  writer.line(`group,${columns.header},scores,logfoldchanges,pvals,pvals_adj,pct_nz_group,pct_nz_reference,auroc,small_group,tested`);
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
        toCSVCell(logfoldchanges[g][i]),
        toCSVCell(pvals[g][i]),
        toCSVCell(pvalsAdj[g][i]),
        toCSVCell(pctIn[g][i] / 100),
        toCSVCell(pctRef[g][i] / 100),
        toCSVCell(auroc[g][i]),
        small,
        tested
      ].join(','));
    }
  });
  return writer.blob();
}
