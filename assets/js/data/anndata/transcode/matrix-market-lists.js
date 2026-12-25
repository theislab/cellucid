/**
 * What the files of a MatrixMarket dataset say of it before its matrix is
 * read: which of a folder's matrices are datasets and with which lists
 * (`data/matrix-market-files.js`), what the lists name, and what a matrix's
 * first lines say of its size and values. Read by what opens such a folder
 * (`matrix-market.js`, whose overview says what each producer writes) and by
 * what reads its droplets alone (`matrix-market-droplets.js`).
 *
 * @module data/anndata/transcode/matrix-market-lists
 */

import { forEachLine, forEachLines, lineText, splitFields, textPieces } from '../../../formats/text/lines.js';
import { parseBanner } from '../../../formats/text/matrix-market.js';
import { MatrixMarketError } from '../../../formats/text/matrix-market-entries.js';
import { RObjectRefusal } from './refusals.js';
import { datasetsOf, matrixMarketFileSets, standingOf } from '../../matrix-market-files.js';
import { isFolderMarkerName } from '../../input-formats.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';

const COMPRESSION = '(\\.gz|\\.bz2|\\.xz)?';

/** The folder and file name of one path. */
function split(path) {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? { folder: '', name: path } : { folder: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

/**
 * Whether a path is a matrix: the registry's one rule (any `.mtx`, or a
 * sci-RNA-seq3 `gene_count` matrix under a `.txt` name), the rule that makes
 * a folder on this computer or a listing on a host a MatrixMarket folder.
 */
function isMatrixPath(path) {
  return isFolderMarkerName('mtx', path);
}

/**
 * The matrices of a folder, each with its feature and cell lists, the most
 * likely first (filtered over raw; Gene over GeneFull and Velocyto).
 *
 * A `<prefix>matrix.mtx` takes the lists its name pairs it with
 * (`data/matrix-market-files.js`: its own prefix, or a shorter one); one
 * that has none, or two, carries why as `problem`, `{message, reason}`, and
 * the matrix whose lists it may share (`beside`). kb-python's list
 * of genes holds their ids; their names (`names`) are a list beside it.
 *
 * @param {Map<string, File>} files
 * @returns {Array<{matrix: string, features: string|null, names: string|null, cells: string|null, cellsByFeatures: boolean|null, problem: {message: string, reason: string}|null, beside?: string}>}
 */
export function matrixMarketSets(files) {
  const paths = [...files.keys()];
  const has = new Set(paths);
  const find = (folder, stems) => {
    for (const stem of stems) {
      for (const suffix of ['', '.gz', '.bz2', '.xz']) {
        if (has.has(`${folder}${stem}${suffix}`)) return `${folder}${stem}${suffix}`;
      }
    }
    return null;
  };
  const named = matrixMarketFileSets(paths);
  const setOf = new Map(named.sets.map(set => [set.matrix, set]));
  const problemOf = new Map(named.problems.map(problem => [problem.matrix, problem]));
  const sets = [];
  for (const path of paths) {
    if (!isMatrixPath(path)) continue;
    const { folder, name } = split(path);
    const stem = name.replace(new RegExp(`\\.mtx${COMPRESSION}$`, 'i'), '');
    let features = null;
    let names = null;
    let cells = null;
    let cellsByFeatures = null;
    let problem = null;
    let beside;
    if (/cells_x_genes$/i.test(stem)) {
      const [ids, own] = [find(folder, [`${stem}.genes.txt`]), find(folder, [`${stem}.genes.names.txt`])];
      features = ids ?? own;
      names = ids === null ? null : own;
      cells = find(folder, [`${stem}.barcodes.txt`]);
      cellsByFeatures = true;
    } else if (/quants_mat$/i.test(stem)) {
      features = find(folder, [`${stem}_cols.txt`]);
      cells = find(folder, [`${stem}_rows.txt`]);
      cellsByFeatures = true;
    } else {
      // `<prefix>matrix`: the lists its name pairs it with (GEO's GSM…_).
      features = setOf.get(path)?.features ?? null;
      cells = setOf.get(path)?.cells ?? null;
      const found = problemOf.get(path);
      problem = found === undefined ? null : { message: found.message, reason: found.reason };
      beside = found?.beside;
    }
    sets.push({ matrix: path, features, names, cells, cellsByFeatures, problem, ...(beside === undefined ? {} : { beside }) });
  }
  return sets.sort((a, b) => standingOf(a) - standingOf(b) || a.matrix.localeCompare(b.matrix, 'en'));
}

/** The datasets of a folder's sets (`datasetsOf`), the most likely first. */
export function datasetsOfFolder(sets) {
  const complete = item => item.features !== null && item.cells !== null;
  return datasetsOf(sets.filter(complete), sets.filter(item => !complete(item)));
}

/** The datasets as likely as the first (`standingOf`): the samples of one folder, side by side or each in its own subfolder. */
export function samplesOf(datasets) {
  return datasets.filter(item => standingOf(item) === standingOf(datasets[0]));
}

/** A list's delimiter, as its first line has one; null for a list of one name a line. */
const listDelimiter = line => (line.includes('\t') ? '\t' : line.includes(',') ? ',' : null);
/** A list's line as its fields: its whole text where a line is a name, out of the quotes R's `write.table` puts around it. */
const listFields = (line, delimiter) => (delimiter === null ? splitFields(line.trim(), '\n') : splitFields(line, delimiter));

/** The lines of a small text file, split into fields. */
async function readList(reader, { signal, activity }) {
  const rows = [];
  const pieces = await textPieces(reader, { signal, activity });
  let delimiter;
  await forEachLine(pieces, (bytes, start, end) => {
    if (end === start) return;
    const text = lineText(bytes, start, end);
    if (delimiter === undefined) delimiter = listDelimiter(text);
    rows.push(listFields(text, delimiter));
  });
  return rows;
}

/** A list of one name a line, an empty line a name that is missing. */
export async function readNames(reader, { signal, activity }) {
  const names = [];
  await forEachLine(await textPieces(reader, { signal, activity }), (bytes, start, end) => {
    names.push(lineText(bytes, start, end).trim());
  });
  while (names.at(-1) === '') names.pop();
  return names;
}

/** The first `most` lines of a text file (read from its head only), split into fields. */
export async function headRows(reader, { signal = null, activity = null, most = 20 } = {}) {
  const lines = [];
  await forEachLine(await textPieces(reader, { signal, activity, head: true }), (bytes, start, end) => {
    if (end > start) lines.push(lineText(bytes, start, end));
    return lines.length < most;
  });
  if (lines.length > 0 && lines[0].charCodeAt(0) === 0xfeff) lines[0] = lines[0].slice(1);
  const delimiter = listDelimiter(lines[0] ?? '');
  return lines.map(line => listFields(line, delimiter));
}

/**
 * Whether a list's first column is the row numbers R's `write.csv` puts
 * before a vector's values: it has no name and counts the rows.
 */
function isNumbered(rows) {
  return rows.length > 1 && rows[0].length > 1 && rows[0][0].trim() === '' &&
    rows.every((row, index) => index === 0 || row[0] === String(index));
}

export const BARCODE = /^[ACGTN]{8,}([-_.]\d+)?$/i;
/** A cell list's name that may be a table of the cells: a `.csv`, a list of `cells`, or an annotation or metadata table. */
export const MAYBE_CELL_TABLE = /(\.csv(\.gz|\.bz2|\.xz)?$|(^|[^a-z])cells?[^a-z]|annotat|metadata)/i;
const FEATURE_HEADER = /^(genes?|gene[_ .-]?(ids?|names?|symbols?)|features?|feature[_ .-]?(ids?|names?)|ids?)$/i;
const CELL_HEADER = /^(barcodes?|cells?|cell[_ .-]?(ids?|names?|barcodes?)|bc_wells)$/i;

/**
 * Whether a list's first row is its header: it has one row more than the
 * matrix's size line says it names (`dimensions`, the size line's two), or,
 * when its count tells nothing, its first field names a column (`named`). A
 * numbered list (`isNumbered`) has one always.
 */
function hasHeader({ rows, first }, dimensions, named) {
  if (rows < 2) return false;
  if (dimensions.includes(rows - 1) && !dimensions.includes(rows)) return true;
  if (dimensions.includes(rows)) return false;
  return named.test((first ?? '').trim());
}

/**
 * The feature types 10x's software writes: Cell Ranger's, with those of its
 * ATAC and Multiome pipelines, and Xenium's. A third column with none of
 * them (a biotype, a chromosome) says something else of the genes.
 */
const FEATURE_TYPES = new Set([
  'Gene Expression', 'Antibody Capture', 'Antigen Capture', 'CRISPR Guide Capture', 'Multiplexing Capture', 'Custom',
  'VDJ', 'VDJ-T', 'VDJ-T-GD', 'VDJ-B', 'Peaks', 'Motifs', 'Protein Expression',
  'Negative Control Probe', 'Negative Control Codeword', 'Genomic Control', 'Blank Codeword', 'Unassigned Codeword', 'Deprecated Codeword',
]);

/**
 * A feature list: `{ids, names, types, columns}`. With a header, the columns
 * are found by name: the ids (`gene_id`, `id`, else the first), the names
 * (`gene_short_name`, `gene_name`, `symbol`, `name`, else the second) and the
 * feature types (`feature_type`). Without one, Cell Ranger's columns: id,
 * name and, where it holds a feature type (`FEATURE_TYPES`), type. `columns`:
 * what else a list says of its genes, by name (a biotype such as
 * `gene_type`; `column_3` without a header).
 */
export function featuresOf(listed, dimensions) {
  const numbered = isNumbered(listed);
  const headed = numbered || hasHeader({ rows: listed.length, first: listed[0]?.[0] }, dimensions, FEATURE_HEADER);
  const rows = numbered ? listed.map(row => row.slice(1)) : listed;
  if (!headed) {
    const third = rows.some(row => row.length > 2) ? rows.map(row => row[2] ?? '') : null;
    const typed = third?.some(value => FEATURE_TYPES.has(value.trim())) === true;
    return {
      ids: rows.map(row => row[0] ?? ''),
      names: rows.map(row => row[1] ?? row[0] ?? ''),
      types: typed ? third : null,
      columns: typed || third === null ? [] : [{ name: 'column_3', values: third }],
    };
  }
  const header = rows[0].map(name => name.trim());
  const body = rows.slice(1);
  const column = (pattern, otherwise) => {
    const at = header.findIndex(name => pattern.test(name));
    return at >= 0 ? at : otherwise;
  };
  const id = column(/^(gene[_ .-]?ids?|feature[_ .-]?ids?|ids?|ensembl([_ .-]?ids?)?)$/i, 0);
  const name = column(/^(gene[_ .-]?short[_ .-]?names?|gene[_ .-]?names?|gene[_ .-]?symbols?|symbols?|feature[_ .-]?names?|names?)$/i,
    header.length > 1 && id === 0 ? 1 : id);
  const type = column(/^feature[_ .-]?types?$/i, -1);
  return {
    ids: body.map(row => row[id] ?? ''),
    names: body.map(row => row[name] ?? row[id] ?? ''),
    types: type < 0 ? null : body.map(row => row[type] ?? ''),
    columns: header.map((label, at) => ({ name: label, at }))
      .filter(({ name: label, at }, k, all) => label !== '' && ![id, name, type].includes(at) && all.findIndex(other => other.name === label) === k)
      .map(({ name: label, at }) => ({ name: label, values: body.map(row => row[at] ?? '') })),
  };
}

/** The text of one field of a list's line: of a list of one name a line without quotes, the line. */
function fieldOf(line, delimiter, column) {
  if (delimiter === null && !line.includes('"')) return line.trim();
  return listFields(line, delimiter)[column] ?? '';
}

/** A cell list's names: its first column (the second of a numbered list), a header row dropped (`hasHeader`). */
export async function readCellNames(reader, dimensions, { signal, activity }) {
  const names = [];
  // Of a list that may be numbered, its second column too, while its first counts the rows.
  let second = null;
  let delimiter;
  await forEachLines(await textPieces(reader, { signal, activity }), lines => {
    for (const line of lines) {
      if (line === '') continue;
      if (delimiter === undefined) {
        delimiter = listDelimiter(line);
        const [name, other] = listFields(line, delimiter);
        if (other !== undefined && name.trim() === '') second = [];
      }
      const name = fieldOf(line, delimiter, 0);
      if (second !== null) {
        if (names.length === 0 || name === String(names.length)) second.push(fieldOf(line, delimiter, 1));
        else second = null;
      }
      names.push(name);
    }
  });
  if (second !== null && names.length > 1) return second.slice(1);
  return hasHeader({ rows: names.length, first: names[0] }, dimensions, CELL_HEADER) ? names.slice(1) : names;
}

/**
 * One column of a list, some of its rows at a time and in their order.
 *
 * @param {Object} reader - A byte reader
 * @param {{skip: number, column: number}} at - The lines before its first row
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} options
 * @param {(names: string[], from: number) => void} onNames - `from`: the row of the first
 * @returns {Promise<number>} The rows it has
 */
export async function readListColumn(reader, { skip, column }, { signal = null, activity = null }, onNames) {
  let delimiter;
  let rows = -skip;
  await forEachLines(await textPieces(reader, { signal, activity }), lines => {
    const names = [];
    const from = Math.max(0, rows);
    for (const line of lines) {
      if (line === '') continue;
      if (delimiter === undefined) delimiter = listDelimiter(line);
      if (rows++ >= 0) names.push(fieldOf(line, delimiter, column));
    }
    if (names.length > 0) onNames(names, from);
  });
  return Math.max(0, rows);
}

/**
 * Whether a cell list is a table of the cells (a header, then each cell's
 * name and more columns: a sci-RNA-seq3 `cell_annotate.csv`, Parse's
 * `cell_metadata.csv`), read as one (`readTable`), its columns `obs`, its
 * embedding columns `obsm`; from its first two lines.
 */
export function isCellTable(head) {
  if (head.length < 2 || head[0].length < (isNumbered(head) ? 3 : 2)) return false;
  // A header: a field after the first that is no number, where the next
  // row's is one or another word (`sample,id,sex,day,…`).
  return head[0].slice(1).some(field => !Number.isFinite(Number(field.trim())) || field.trim() === '');
}

/**
 * The features of each type (`features.tsv` column 3: Gene Expression,
 * Peaks, Antibody Capture, …), in order of first appearance: one group per
 * type, each feature's group and its position in it. One type (or none
 * named) is one group.
 *
 * @param {string[]|null} types
 * @param {number} nFeatures
 */
export function featureGroups(types, nFeatures) {
  const named = types === null ? [] : [...new Set(types)];
  if (named.length <= 1) return { groups: [{ type: named[0] ?? null, members: null, count: nFeatures }], groupOf: null, local: null };
  const index = new Map(named.map((type, g) => [type, g]));
  const groupOf = allocateTypedArray(Int32Array, nFeatures, 'Feature groups');
  const local = allocateTypedArray(Int32Array, nFeatures, 'Feature groups');
  const counts = new Array(named.length).fill(0);
  const members = named.map(() => []);
  for (let feature = 0; feature < nFeatures; feature++) {
    const g = index.get(types[feature]);
    groupOf[feature] = g;
    local[feature] = counts[g]++;
    members[g].push(feature);
  }
  return { groups: named.map((type, g) => ({ type, members: members[g], count: counts[g] })), groupOf, local };
}

/** What was thrown while `matrix` was read: a MatrixMarket file Cellucid does not read is said in its own words, by its name. */
export function matrixFailure(matrix, error) {
  return error instanceof MatrixMarketError ? new RObjectRefusal(`${matrix}: ${error.message}`, { reason: error.unsupported ? 'unsupported' : 'damaged' }) : error;
}

/** How many of a matrix's first entries say what its values are (about 60 KB of text: what is read for its size line holds them). */
const HEAD_ENTRIES = 4096;

/**
 * The start of a MatrixMarket file (read from its head only): its banner's
 * field, its size line, and its first entries, zero-based.
 */
async function headOf(reader, { signal = null } = {}) {
  const pieces = await textPieces(reader, { signal, head: true });
  let found = null;
  let banner = null;
  const rowsOf = [];
  const columnsOf = [];
  const values = [];
  await forEachLine(pieces, (bytes, start, end) => {
    if (banner === null) {
      banner = parseBanner(lineText(bytes, start, end));
      return true;
    }
    if (end === start || bytes[start] === 0x25) return true;
    const parts = lineText(bytes, start, end).trim().split(/\s+/).map(Number);
    if (found === null) {
      found = { rows: parts[0], columns: parts[1], entries: parts[2], field: banner.field };
      return true;
    }
    rowsOf.push(parts[0] - 1);
    columnsOf.push(parts[1] - 1);
    values.push(parts.length > 2 ? parts[2] : 1);
    return values.length < HEAD_ENTRIES;
  });
  if (found === null) throw new MatrixMarketError('matrix-market-no-size-line', 'The MatrixMarket file has no size line.');
  return { ...found, rowsOf, columnsOf, values: Float32Array.from(values) };
}

/**
 * What every use of a set's files reads first, each read once: a matrix's
 * start (`headOf`) and a list of names (`readList`). Whether a matrix is of
 * every droplet is told by the same two its opening begins with.
 *
 * @param {(path: string) => Object} readerOf
 * @param {{signal?: AbortSignal|null}} options
 */
export function startsOf(readerOf, { signal = null }) {
  const reads = new Map();
  const once = (path, read) => {
    if (!reads.has(path)) reads.set(path, read(readerOf(path)));
    return reads.get(path);
  };
  return {
    headOf: path => /** @type {ReturnType<typeof headOf>} */ (once(path, reader => headOf(reader, { signal }))),
    listOf: (path, activity = null) => /** @type {ReturnType<typeof readList>} */ (once(path, reader => readList(reader, { signal, activity }))),
    /** Whether a file's start was read, or is being read. */
    has: path => reads.has(path),
    letGo: () => reads.clear(),
  };
}
