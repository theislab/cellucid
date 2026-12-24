/**
 * The transcoder of MatrixMarket folders: a count matrix (`matrix.mtx` or
 * `.mtx.gz`) with its feature and barcode lists, as Cell Ranger, STARsolo,
 * kb-python, alevin-fry, Parse and sci-RNA-seq3 write them, read into a
 * store of the cells × features matrix, with the cell tables found beside
 * it as `obs` and `obsm`.
 *
 * | Producer | matrix | features | cells | orientation |
 * | --- | --- | --- | --- | --- |
 * | Cell Ranger 3+ | `matrix.mtx.gz` | `features.tsv.gz` (id, name, type) | `barcodes.tsv.gz` | features × cells |
 * | Cell Ranger 2, STARsolo | `matrix.mtx` | `genes.tsv` / `features.tsv` | `barcodes.tsv` | features × cells |
 * | kb-python | `cells_x_genes.mtx` | `cells_x_genes.genes.txt` | `cells_x_genes.barcodes.txt` | cells × features |
 * | alevin-fry | `quants_mat.mtx` | `quants_mat_cols.txt` | `quants_mat_rows.txt` | cells × features |
 * | GEO uploads | `<prefix>matrix.mtx.gz` | `<prefix>features`/`genes` | `<prefix>barcodes` | as the producer |
 * | sci-RNA-seq3 (GEO GSE119945) | `<prefix>gene_count.mtx.gz` (or `.txt.gz`) | `<prefix>gene_annotate.csv.gz` (gene_id, gene_type, gene_short_name) | `<prefix>cell_annotate.csv.gz` (a table) | features × cells |
 *
 * A list with a header line (`gene_id,…`, `sample,…`) has one row more than
 * the matrix's size line says it names: its first row is then the header,
 * whatever it says; the column of feature names and of feature types are
 * found by the header's names (`featuresOf`).
 *
 * The orientation is decided by the matrix's size against the two lists'
 * lengths; when both fit (as many cells as features), by the file name
 * (`cells_x_*`), else the person is asked, at every opening: the store is
 * filed under the answer, so another one reads the matrix the other way.
 *
 * A folder's matrices that take the same two lists hold the same cells and
 * genes, and are one dataset (`data/matrix-market-files.js` `datasetsOf`):
 * it opens on one of them, and each of the others is a layer, named after
 * its file. A layer no larger than what the map reads is read with it; a
 * larger one is a file that is read whole or not at all, so it is read when
 * one of its values is first asked for (`later-matrix.js`). What each holds
 * -- counts or not -- is told from its file's first lines, which its size
 * line is read with.
 *
 * A matrix has no cell embedding. The folder's own cell tables give one:
 * Cell Ranger's `analysis/{umap,tsne,pca}/*\/projection.csv` and
 * `analysis/clustering/*\/clusters.csv`, any `*.csv`/`*.tsv` table of the
 * cells (`UMAP_1`/`UMAP_2`-style columns become `obsm`), and a cell list
 * that is itself a table (a sci-RNA-seq3 `cell_annotate.csv`, Parse's
 * `cell_metadata.csv`). Without one the folder opens with an empty `obsm`,
 * mapped and shared as any other (GEO GSE158055: 5.8 MB of barcodes, a
 * 9 MB table of cell types only, an 8.2 GB matrix, of which opening reads
 * the map and the share).
 *
 * **A matrix of every droplet of a capture** (`raw_feature_bc_matrix/`),
 * told by its values, asks first which of them open (`droplet-choice.js`),
 * after one pass that adds up their molecules. The store is then of the
 * chosen ones alone, its matrix read with its map: they are few.
 *
 * ## Map first, then the matrix share
 *
 * The lists and tables are small; the matrix is nearly all of the bytes
 * (GEO GSE119945: 106 MB of cell table, a 3.95 GB matrix) and one gzip
 * stream, read only from its start. So a folder is read in two parts, each
 * kept on its own (`space.js`, the version rule):
 *
 * 1. **The map** (`transcodeOnce`, under the folder's identity): obs (the
 *    cells, every table column), obsm (the embeddings), var, in priority
 *    order as every transcoded store is (`anndata-model.js`), and an X with
 *    no entry yet (`emptySparse`). The page draws it at once; its gene
 *    sample is no cell (`subsample-plan.js`, `held`). A matrix no larger
 *    than what the map reads is read with it, into the same store (it costs
 *    no more than the map), so a small folder opens whole, with its genes;
 *    so is one of several modalities (a modality's genes are read for every
 *    open cell, with no gene sample to stop at the rows held).
 * 2. **The matrix share** (`matrixStream.ensure`, under `{matrixShare}`):
 *    the matrix streams in the reader worker, its entries parsed on decode
 *    workers as they arrive, and only the rows of the first `G` cells in
 *    priority order -- the cells genes are read for -- are kept
 *    (`EntryCollector`), so its memory and storage follow the share, never
 *    the file. Its X is a `csr_matrix` in priority order whose rows from
 *    `G` on hold nothing (the reader never reads past its `held` rows), or,
 *    for every cell, the gene-major X with prefix counts every transcoded
 *    store has. The store opened is then the map with this X
 *    (`composite`); the reader worker swaps its reader onto it and the
 *    page reads its genes (`anndata-reader-worker.js`). A gene read before
 *    any open cell's rows are held waits for that swap (`awaitHeldGenes`)
 *    rather than answer every cell "not read".
 *
 * `G` is the cells whose gene index fits this device (`shareFit`, the
 * `columnIndex` share of memory: what a gene sample of a matrix stored by
 * cell is sized by), every cell when they all fit, of the cells a
 * progressive opening grows to (one pass serves its every step); a
 * person's Genes read for asks for more, and a pass keeps those, the share
 * it makes replacing the one kept (`createMatrixStream`). What a pass costs
 * is the stream, whatever `G` is: a uniform sample's cells lie throughout the file,
 * so the pass reads to the last cell of the share (entries sorted by cell:
 * Cell Ranger, STARsolo, GEO's) and stops there, or to the end (sorted by
 * gene: kb-python, alevin-fry; or unsorted). One gzip member is inflated
 * from its start: DEFLATE keeps no index, and a block found in the middle
 * cannot know the bytes its matches copy from before it.
 *
 * The entries are written as they stream (`entries.js`): sorted by cell
 * they are the `csr_matrix` as they arrive; in any other order they are
 * sorted by cell in bounded blocks after the pass. Counts are kept as
 * float32, as scanpy reads them.
 *
 * @module data/anndata/transcode/matrix-market
 */

import { ownText, textPieces } from '../../../formats/text/lines.js';
import { readMatrixMarket } from '../../../formats/text/matrix-market.js';
import { writeModel } from './anndata-model.js';
import { RObjectRefusal } from './refusals.js';
import { passKept, transcodeOnce } from './session.js';
import { THIS_TAB, findKeptStore, keptStoresInTime, transcodeSpaceInTime } from './space.js';
import { keptAbout } from './kept-format.js';
import { keptArrays, laterArrays, laterMatrix } from './later-matrix.js';
import { entriesFromJson, entriesToJson, keptStore } from './kept-store.js';
import { cellPriority, matrixInOrder } from './priority.js';
import { AnnDataStoreWriter } from './zarr-writer.js';
import { BARCODE, MAYBE_CELL_TABLE, datasetsOfFolder, featureGroups, featuresOf, headRows, isCellTable, matrixFailure, matrixMarketSets, readCellNames, readListColumn, readNames, samplesOf, startsOf } from './matrix-market-lists.js';
import { listsOfAnotherMatrix, matrixMarketDroplets } from './matrix-market-droplets.js';
import { FACTS_LATER, columnsWithFacts, sheetsBeside, sheetsOf } from './sample-sheet.js';
import { columnOfTexts, joinTable, readCommonTable, readTable, rowsOfSample } from './tables.js';
import { BY_CELL_PASSES, BY_GENE_PASSES, EntryCollector, LAYS_BY_GENE, SORTS_BY_CELL, entriesIn } from './entries.js';
import { SAMPLE_COLUMN, geneRuns, genesOfRuns, joinedCells } from './joined-samples.js';
import { joinedOf, listsOf, lookAtSamples } from './samples-look.js';
import { COUNTS } from './samples-values.js';
import { fieldRole, sampleFieldRank } from '../../../utils/field-names.js';
import { PREFIX_COUNTS_KEY } from '../reserved-names.js';
import { columnIndexResidentBytes } from '../matrix-access.js';
import { residencyBudgetBytes } from '../../memory-budget.js';
import { firstValuesAttribute, mixedValuesAttribute } from '../probe.js';
import { defaultModality, layerMatrix } from '../../data-mapping.js';
import { cellTablesByMatrix, matrixMarketFileSets, matrixNaming } from '../../matrix-market-files.js';
import { captureFolder, isSlideFolder, rawDropletsBeside } from '../../raw-droplets-files.js';
import { openedDroplets } from '../droplet-choice.js';
import { storesFewOnAverage } from '../droplets.js';
import { areHere, chooseSample } from '../folder-samples.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { StringIndex } from '../../../utils/string-index.js';
import { abortReason, cancel, isCancellation, onAbort, throwIfAborted } from '../../../utils/abort.js';

/**
 * A cell list that is a table (`isCellTable`), read as one: its rows the
 * cells. Its first line is its header unless the rows then fall one short
 * of the matrix's cells, which the line is one of.
 */
async function readCellList(reader, dimensions, { signal, activity }) {
  // Its rows are one of the matrix's sides (the cells), so its columns are
  // sized for them at once.
  const rowsHint = Math.max(...dimensions) + 1;
  let table = await readTable(reader, { cells: null, signal, activity, rowsHint });
  if (!dimensions.includes(table.rows) && dimensions.includes(table.rows + 1)) {
    // Its first line was a cell, not a header: read again, the first read
    // let go first (one table held at a time).
    table = null;
    return readTable(reader, { cells: null, signal, activity, header: false, rowsHint });
  }
  return table;
}

/**
 * The cell tables of one set (`cellTablesByMatrix`), apart from every
 * matrix's lists, each with the samples it is of: those of the folder
 * (`samples`, the set among them) and those a listing keeps beside these
 * files (`beside`), whose barcodes may be the set's too.
 *
 * @param {{files: Map<string, Object>, rootName?: string, beside?: ReadonlyArray<string>}} source
 * @param {ReadonlyArray<{matrix: string}>} samples
 * @param {{matrix: string, features: string, cells: string}} set
 * @returns {Map<string, string[]>} By the table's path, the samples' matrices (`matrixFrom`)
 */
function tablesOf({ files, rootName, beside = [] }, samples, set) {
  const paths = [...files.keys(), ...beside];
  const lists = matrixMarketFileSets(paths).sets.flatMap(item => [item.features, item.cells]);
  const found = cellTablesByMatrix(paths, new Set([set.features, set.cells, ...lists]));
  const matrices = [...samples.map(({ matrix }) => matrix), ...beside];
  return new Map(found.get(set.matrix).map(table => [table, matrices.filter(matrix => found.get(matrix).includes(table)).map(matrix => matrixFrom(rootName, matrix))]));
}

/** A matrix's path from the folder's own name on, which may be the sample's (`S1`, picked alone). */
const matrixFrom = (rootName, path) => `${rootName ?? ''}/${path}`;

/** A name for a table's columns: Cell Ranger's analysis folders by what they are. */
function tablePrefix(path) {
  const clusters = /analysis\/clustering\/([^/]+)\/clusters\.csv/i.exec(path);
  if (clusters) return { prefix: '', rename: { Cluster: clusters[1] } };
  return { prefix: '', rename: {} };
}

/** Cell Ranger projection columns (`UMAP-1`, `TSNE-1`, `PC-1`) name their embedding. */
function projectionName(path) {
  const match = /analysis\/(umap|tsne|pca)\/[^/]+\/projection\.csv/i.exec(path);
  return match ? `X_${match[1].toLowerCase()}` : null;
}

/** Each feature's group as runs `[group, length]` (kept with the map: the pass deals entries by them). */
function groupRuns(groupOf, nFeatures) {
  if (groupOf === null) return null;
  const runs = [];
  for (let feature = 0; feature < nFeatures; feature++) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === groupOf[feature]) last[1]++;
    else runs.push([groupOf[feature], 1]);
  }
  return runs;
}

/** The grouping of `featureGroups` again, from its runs and the groups' sizes. */
function groupingOfRuns(runs, counts) {
  if (runs === null) return { groupOf: null, local: null };
  const nFeatures = counts.reduce((sum, count) => sum + count, 0);
  const groupOf = allocateTypedArray(Int32Array, nFeatures, 'Feature groups');
  const local = allocateTypedArray(Int32Array, nFeatures, 'Feature groups');
  const next = new Array(counts.length).fill(0);
  let feature = 0;
  for (const [group, length] of runs) {
    for (let i = 0; i < length; i++, feature++) {
      groupOf[feature] = group;
      local[feature] = next[group]++;
    }
  }
  return { groupOf, local };
}

/** Whether the cells' names say which of several matrices they are of (`S1_AAAC-1`), so that no other's cell has one of them. */
function nameTheirMatrix(cells, matrices, matrix) {
  const { namedWithin } = matrixNaming(matrices);
  const at = matrices.indexOf(matrix);
  return cells.every(cell => namedWithin(cell) === at);
}

/**
 * That a table of other samples' cells too does not say which rows are whose: no column names them, or the `contrary` ones
 * do not agree. It is one of several matrices, or of one, most of whose rows name none of its cells (`strangers`).
 */
function rowsOfAnySample(path, matrices, { rows, strangers, sample: { contrary } }) {
  const [of, them] = matrices.length > 1
    ? [`is of ${formatCountOf(matrices.length, 'matrix', 'matrices')}`, 'them']
    : [`lists other cells too${contrary.length === 0 ? ` (${formatCountOf(strangers, 'row')} of ${formatCount(rows)})` : ''}`, 'this matrix'];
  const why = contrary.length === 0
    ? `and no column of it names ${them}`
    : `and its columns ${contrary.slice(0, -1).join(', ')} and ${contrary.at(-1)} do not name the same rows for ${them}`;
  return `${path} ${of}, ${why}: if they are ${matrices.length > 1 ? '' : 'of '}different samples, a cell may have the values of another sample's cell of the same name.`;
}

/**
 * Whether the rows of a table, none of whose columns says whose they are, may be other samples' cells of the same names:
 * where it is of several matrices, whose cells do not carry their matrix's name; where it is of one, whose cells are bare
 * barcodes, when most of its rows are of other cells, or its columns do not agree.
 */
function mayBeOthers(cells, matrices, matrix, { rows, strangers, sample }) {
  if (matrices.length > 1) return !nameTheirMatrix(cells, matrices, matrix);
  return sample !== null && cells.every(cell => BARCODE.test(cell)) && (sample.contrary.length > 0 || strangers > rows / 2);
}

/** Why the rows of some of the cells' names are no cell's (`StringIndex.placeRepeated`): how many names, and the reason in words. */
function untoldRows({ uneven, unordered }) {
  const so = 'so which row is which cell\'s cannot be told.';
  return [
    { names: uneven, why: held => `it holds ${held} another number of times than the matrix does, ${so}` },
    { names: unordered, why: held => `the matrix holds ${held} more than once, and the table's rows are in another order than its cells, ${so}` },
  ].filter(({ names }) => names > 0);
}

/**
 * The folder's cell tables joined to the cells, into `model`: their columns
 * as `obs`, their coordinates as `obsm`, and which rows were read of a table
 * of several samples as `readAs`. A table that cannot be read is a
 * note. `tables`: each with the samples it is of (`tablesOf`), `matrix` the
 * one that opens, as there; `read`: tables read already (the cell list, when it is a table);
 * `common`: the tables of samples read together (`commonTables`), null for one;
 * `sheets`: those that may say what each sample is (`sample-sheet.js`), of which nothing is said here where they name no cell.
 * Each column and embedding says which `table` it is of.
 */
async function readCellTables(tables, cells, model, readerOf, { matrix, signal, activity, read = new Map(), common = null, sheets = [] }) {
  const cellIndex = tables.size > 0 ? StringIndex.of(cells) : null;
  const ofSamples = new Set(sheets.map(({ path }) => path));
  /** @type {string[]} */
  const readAs = [];
  /** The column that says whose the rows of a table of several samples are, by the table. */
  const sampleColumns = new Map();
  for (const [path, matrices] of tables) {
    let table = read.get(path) ?? null;
    // The table is let go once joined: its columns live on in the model.
    read.delete(path);
    if (table === null) {
      try {
        const among = { matrices, at: matrices.indexOf(matrix) };
        table = common !== null
          ? rowsOfSample(await common.read(path), { all: common.cells, cells: cellIndex, among })
          : await readTable(readerOf(path), { cells: cellIndex, among, signal, activity, rowsHint: cells.length });
      } catch (error) {
        if (signal?.aborted) throw error;
        if (!ofSamples.has(path)) model.notes.push(`${path} was not read: ${error.message}`);
        continue;
      }
    }
    const { rename } = tablePrefix(path);
    const joined = joinTable(table, cells.length);
    const untold = untoldRows(table.unplaced);
    const { column: sampleColumn = null, value: sample = null } = table.sample ?? {};
    if (joined.matched === 0) {
      if (ofSamples.has(path)) continue;
      const none = sampleColumn === null ? 'none of its rows names a cell of the matrix.' : `none of the rows of ${sample} in its column ${sampleColumn} names a cell of the matrix.`;
      model.notes.push(`${path} was not read: ${untold.length > 0 ? untold.map(({ why }) => why('the cells\' names')).join(' ') : none}`);
      continue;
    }
    if (sampleColumn === null) {
      if (mayBeOthers(cells, matrices, matrix, table)) model.notes.push(rowsOfAnySample(path, matrices, table));
    } else if (table.sample.left > 0) {
      readAs.push(`${path}: the rows of ${sample} in its column ${sampleColumn}`);
      sampleColumns.set(path, sampleColumn);
    }
    for (const { names, why } of untold) {
      model.notes.push(`${path} gives ${formatCountOf(names, 'cell name')} no value: ${why(names === 1 ? 'it' : 'each')}`);
    }
    // A name an earlier table gave a column keeps that table's; one this
    // table repeats is kept, under its portable name (`anndata-model.js`).
    const earlier = new Set(model.obs.columns.map(existing => existing.name));
    for (const column of joined.columns) {
      const name = rename[column.name] ?? column.name;
      if (earlier.has(name)) model.notes.push(`${path} column '${name}' was not read: an earlier table has a column of that name.`);
      else model.obs.columns.push({ name, column: column.column, table: path });
    }
    const projection = projectionName(path);
    for (const embedding of joined.obsm) {
      const name = projection ?? embedding.name;
      if (!model.obsm.some(existing => existing.name === name)) model.obsm.push({ ...embedding, name, table: path });
    }
  }
  if (readAs.length > 0) model.readAs = readAs.join('; ');
  model.sampleColumns = sampleColumns;
}

/**
 * The tables that samples read together have in common (one `metadata.csv`
 * above them all): each read once, for every sample's cells.
 *
 * @param {(path: string) => Object} readerOf
 * @param {{signal: AbortSignal|null, activity: Object|null}} options
 */
function commonTables(readerOf, { signal, activity }) {
  /** @type {string[][]} Each sample's cells, once its lists are read */
  const lists = [];
  /** @type {StringIndex|null} */
  let index = null;
  const tables = new Map();
  return {
    add: cells => { lists.push(cells); },
    get cells() {
      index ??= StringIndex.of(lists.flat());
      return index;
    },
    read(path) {
      if (!tables.has(path)) tables.set(path, readCommonTable(readerOf(path), { cells: this.cells, signal, activity, rowsHint: this.cells.count }));
      return tables.get(path);
    },
  };
}

/**
 * The cells whose gene index fits this device: the `columnIndex` share of
 * memory (`memory-budget.js`), as a gene sample of a matrix stored by cell
 * is sized (`subsample-plan.js` `geneIndexFit`), at the matrix's entries a
 * cell; every cell when they all fit.
 *
 * @param {{nCells: number, nFeatures: number, entries: number}} facts
 * @param {number} [budgetBytes]
 * @returns {number}
 */
export function shareFit({ nCells, nFeatures, entries }, budgetBytes = residencyBudgetBytes('columnIndex')) {
  const perCell = nCells === 0 ? 0 : entries / nCells;
  const bytesOf = cells => columnIndexResidentBytes({ layout: 'sparse', nnz: Math.round(cells * perCell), nObs: cells, nVars: nFeatures });
  if (bytesOf(nCells) <= budgetBytes) return nCells;
  let low = 1;
  let high = nCells;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (bytesOf(middle) <= budgetBytes) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The store of a map and a matrix share: the map's every entry but its
 * matrices (and their prefix counts), the share's in their place, one
 * consolidated metadata of both. Blobs keep their names under `m/` and `s/`.
 *
 * @param {{entries: Map<string, Object>, blobs: Map<string, Object>}} map
 * @param {{entries: Map<string, Object>, blobs: Map<string, Object>}} share
 * @param {string[]} roots - The paths the share replaces (`X`, `mod/<name>/X`, their prefix counts)
 * @param {string} name
 */
function composite(map, share, roots, name) {
  const replaced = key => roots.some(root => key === root || key.startsWith(`${root}/`));
  const tagged = (entry, tag) => (entry.blob === undefined ? entry : { ...entry, blob: `${tag}${entry.blob}` });
  const entries = new Map();
  for (const [key, entry] of map.entries) if (key !== '.zmetadata' && !replaced(key)) entries.set(key, tagged(entry, 'm/'));
  for (const [key, entry] of share.entries) if (key !== '.zmetadata') entries.set(key, tagged(entry, 's/'));
  const metadataOf = store => JSON.parse(new TextDecoder().decode(store.entries.get('.zmetadata').bytes)).metadata;
  const metadata = {};
  for (const [key, value] of Object.entries(metadataOf(map))) if (!replaced(key)) metadata[key] = value;
  Object.assign(metadata, metadataOf(share));
  const sorted = {};
  for (const key of Object.keys(metadata).sort()) sorted[key] = metadata[key];
  entries.set('.zmetadata', { bytes: new TextEncoder().encode(JSON.stringify({ metadata: sorted, zarr_consolidated_format: 1 })) });
  const blobs = new Map();
  for (const [blob, reader] of map.blobs) blobs.set(`m/${blob}`, reader);
  for (const [blob, reader] of share.blobs) blobs.set(`s/${blob}`, reader);
  return keptStore(entries, blobs, name);
}

/** The paths a share writes: each modality's X and its prefix counts. */
function shareRoots(facts) {
  return facts.modalities.flatMap(({ path }) => {
    const group = path.slice(0, -'X'.length);
    return [path, `${group}varm/${PREFIX_COUNTS_KEY}`];
  });
}

/**
 * Transcode one MatrixMarket folder: its map first (or as kept), and the
 * matrix share kept before, if any; `matrixStream` reads more of the
 * matrix (`createMatrixStream`), and `laterMatrices` are the layers read
 * when they are first asked for, by where the store holds them.
 *
 * @param {{files: Map<string, File>, rootName: string, beside?: ReadonlyArray<string>}} source - `beside`: the matrices a
 *   host's listing keeps beside these files, which a table among them is of too
 * @param {Object} context - The transcoder context
 */
export async function transcodeMatrixMarketFolder(source, context) {
  const { signal = null, byteReaderOf } = context;
  if (!(source.files instanceof Map)) {
    throw new RObjectRefusal('A MatrixMarket matrix opens as its folder (Open… › Folder…): the matrix needs its feature and barcode files beside it.', { reason: 'not-a-folder' });
  }
  const folderName = source.rootName ?? 'the folder';
  const sets = matrixMarketSets(source.files);
  const datasets = datasetsOfFolder(sets);
  if (datasets.length === 0) {
    const { message, reason } = sets.length === 0
      ? { message: `${folderName} holds no MatrixMarket matrix (.mtx or .mtx.gz).`, reason: 'no-matrix' }
      : sets[0].problem ?? {
        message: `${folderName} holds ${sets[0].matrix}, but not the files its writer puts beside it, which name its rows and columns. ` +
          'Download or copy them from where the matrix came from, beside the matrix, then open the folder with Open… › Folder….',
        reason: 'no-lists',
      };
    throw new RObjectRefusal(message, { reason });
  }
  // Several as likely: the person says which, or that all of them are one dataset, and the dataset is called after it.
  const samples = samplesOf(datasets);
  const paths = samples.map(item => item.matrix);
  const readers = new Map();
  const readerOf = path => {
    if (!readers.has(path)) readers.set(path, byteReaderOf(source.files.get(path)));
    return readers.get(path);
  };
  const sizeOfFile = path => source.files.get(path).size;
  /** What is read first of a sample's files, once for whatever asks (`startsOf`), by its place among the samples. */
  const startsRead = samples.map(() => startsOf(readerOf, { signal }));
  const sampleAt = ({ index, name: sample }, opened = null) => sampleOfSet({ name: sample, set: samples[index], matrix: matrixFrom(source.rootName, samples[index].matrix), tables: tablesOf(source, samples, samples[index]), opened }, { readerOf, starts: startsRead[index], sizeOfFile, context, signal });
  const { chosen, names, name, read, other } = await chooseSample(paths, {
    folderName,
    what: 'sample',
    choose: context.choose,
    others: context.beside ?? [],
    join: areHere(source.files) && areApart(samples) ? {
      look: async named => {
        const looking = context.createActivity?.({ kind: 'transcode', label: `the cells and genes of ${folderName}` }) ?? null;
        try {
          return await lookAtSamples(named.map(each => sampleAt(each)), { activity: looking ?? context.activity ?? null });
        } finally {
          looking?.finish();
        }
      },
      // A sample whose droplets alone are here is laid out as the others, but for the word that says so.
      rawOnly: rawAlone(datasets, samples),
    } : null,
  });
  if (other !== null) return { instead: other };
  // Of a matrix of every droplet of a capture, the ones a person opens; several samples together are of their cells.
  const [at] = chosen;
  const { rows = null, droplets = null, ...listed } = (chosen.length > 1 ? null : await dropletsOf(samples[at], name, { files: source.files, readerOf, starts: startsRead[at], context, signal })) ?? {};
  const rawDroplets = chosen.length > 1 || (rows === null && droplets !== null) ? null
    : rows === null ? await dropletsBeside(samples[at], { files: source.files, starts: startsRead[at] })
      : { name, paths: [...samples[at].matrices.map(({ matrix }) => matrix), samples[at].features, samples[at].cells] };
  const opens = chosen.map((index, i) => ({
    name: names[index], set: samples[index], tables: tablesOf(source, samples, samples[index]),
    sample: rows === null ? read?.[i] ?? sampleAt({ index, name: names[index] }) : sampleAt({ index, name: names[index] }, { rows, of: /** @type {import('../droplet-choice.js').OpenedDroplets} */ (droplets).of, ...listed }),
  }));
  // Of several samples, the sheet that says what each one is, unless its rows turn out to name their cells.
  const lists = new Set(sets.flatMap(({ features, names: called, cells }) => [features, called, cells]));
  const sheets = opens.length === 1 ? [] : await sheetsOf(
    sheetsBeside(source.files.keys(), opens.map(({ set }) => set.matrix)).filter(path => !lists.has(path)),
    readerOf, opens.map(({ name: sample, set }) => ({ name: sample, path: set.matrix })), { signal });
  // The map: the lists, the tables and the matrix's first lines; of some droplets, the matrices too.
  const own = context.createActivity?.({ kind: 'transcode', label: rows === null ? `the cells and genes of ${name}` : name }) ?? null;
  const activity = own ?? context.activity ?? null;
  const bytesOfAll = paths => [...new Set(paths)].reduce((sum, path) => sum + sizeOfFile(path), 0);
  // The map reads the lists and the tables (and the matrices' first lines).
  const used = opens.map(({ set, tables }) => usedPathsOf(set, tables));
  const mapBytes = bytesOfAll(used.flatMap(({ lists, tables }) => [...lists, ...tables]));
  // The lists the question was asked with are read, and the genes where the droplets were looked at.
  const lookedAt = bytesOfAll(opens.flatMap(({ set }, i) => (read !== null && rows === null ? [set.features, ...(set.names === null ? [] : [set.names]), set.cells] : startsRead[chosen[i]].has(set.features) ? [set.features] : [])));
  activity?.expect?.(mapBytes - lookedAt);
  const identity = identityOfSets(opens, path => readerOf(path).identity);
  const [first] = opens;
  try {
    const opened = await transcodeSamples({
      samples: opens.map(({ sample }) => sample),
      sheets,
      common: opens.length === 1 ? null : commonTables(readerOf, { signal, activity }),
      name,
      kind: 'MatrixMarket',
      identity: rows === null ? identity : { ...identity, dropletsOf: /** @type {import('../droplet-choice.js').OpenedDroplets} */ (droplets).atLeast },
      url: opens.length === 1 ? source.files.get(first.set.matrix)?.url ?? null : null,
      mapBytes: rows === null ? mapBytes : mapBytes + bytesOfAll(used.flatMap(({ matrices }) => matrices)),
      link: readerOf(first.set.matrix).link,
      layerNames: first.set.matrices.map(({ name: layer }) => layer),
      entriesOf: entriesOfText(readerOf),
      activity,
    }, context);
    own?.finish();
    // Where a matrix lies says where its embeddings are; several samples' are none of the whole.
    return { ...opened, droplets, rawDroplets, matrixPath: opens.length === 1 ? first.set.matrix : null };
  } catch (error) {
    own?.finish(error);
    throw error;
  }
}

/** Whether each sample has a list of cells of its own: matrices of other genes that share one (`RNA` and `ADT`) are of the same cells. */
const areApart = samples => new Set(samples.map(({ cells }) => cells)).size === samples.length;

/**
 * Where the filtered matrix would be of each raw one (every droplet, not the
 * cells called) that has none beside it.
 */
function rawAlone(datasets, samples) {
  const all = new Set(datasets.map(({ matrix }) => matrix));
  return datasets.filter(set => !samples.includes(set)).flatMap(({ matrix }) => {
    const filtered = matrix.replace(/(?<![a-z])raw(?![a-z])/i, 'filtered');
    return all.has(filtered) ? [] : [filtered];
  });
}

/**
 * One sample to be read into a dataset, alone or with others
 * (`transcodeSamples`), in the order the pieces are needed: what places the
 * matrix's entries, then what is said of its cells.
 *
 * @typedef {Object} SampleSource
 * @property {string} name - What tells it from the others
 * @property {string} path - The file its matrix is in
 * @property {(options?: {activity?: Object|null}) => Promise<boolean|null>} [asked] - Whether its rows are the cells, where its files do not tell and the
 *   person does; null where they do. A store is kept under it (`transcodeOnce`, `decide`)
 * @property {(notes: string[], options?: {activity?: Object|null}) => Promise<SampleMatrices>} lists
 * @property {(cells: string[], notes: string[], options: {activity: Object|null, common: ReturnType<typeof commonTables>|null,
 *   sheets: ReadonlyArray<import('./sample-sheet.js').SampleSheet>}) => Promise<{columns: Array<{name: string, column: Object, table?: string}>, obsm: Array<Object>, readAs?: string, sampleColumns?: Map<string, string>}>} tables
 *
 * @typedef {Object} SampleMatrices
 * @property {string[]} cells
 * @property {import('./joined-samples.js').SampleFeatures} features
 * @property {Array<Object>} matrices - The first is `X`, the others are layers. Each a part's own facts (`MatrixPart`),
 *   `name`, and its first values, `values`, with the cell of each, `cellAt`; `features`: its own, where they are not the sample's
 * @property {string[]} [columnNames] - The columns of its cells, where they are known before its tables are read
 * @property {string[]} [embeddingNames] - Its embeddings, likewise
 * @property {string} [readAs] - How the matrix was read, where its files do not tell
 */

/**
 * One dataset of the samples given: the map of all their cells and the genes
 * they share, and the matrix behind it, read in the same shares whether it
 * is one file or many.
 *
 * @param {{samples: SampleSource[], sheets?: ReadonlyArray<import('./sample-sheet.js').SampleSheet>, common?: ReturnType<typeof commonTables>|null, notes?: string[], name: string, kind: string, identity: Object, url: string|null, mapBytes: number, link: Object|null,
 *   layerNames: string[], entriesOf: EntriesOfPart, activity: Object|null}} dataset - `common`: the tables the samples have together;
 *   `notes`: what of the samples is not in the dataset, known already; `layerNames`: what its layers may be called in the files
 * @param {Object} context - The transcoder context
 */
export async function transcodeSamples({ samples, sheets = [], common = null, notes = [], name, kind, identity: ofSamples, url, mapBytes, link, layerNames, entriesOf, activity }, context) {
  const { signal = null } = context;
  let identity = sheets.length === 0 ? ofSamples : { ...ofSamples, sheets: sheets.map(sheet => ({ path: sheet.path, ...sheet.identity })) };
  const about = keptAbout({ name, url, ...context.said });
  // Every matrix as the layer it may be: which are, and what each is, the map says.
  const layerFacts = new Map();
  const layers = new Map([...new Set([...layerNames, ...(samples.length > 1 ? [COUNTS] : [])])].map(layer => {
    const path = `layers/${layer}`;
    const factsOf = () => layerFacts.get(path);
    return [path, laterMatrix(path, ({ signal: asked }) => keepLayer(factsOf(), { identity, about, entriesOf, link, context: { ...context, signal: asked } }), {
      isKept: () => layerIsKept(factsOf(), { identity, context }),
      facts: () => ({ nObs: factsOf().nCells, entries: factsOf().entries, bytes: factsOf().matrixBytes }),
    })];
  }));
  const map = await transcodeOnce({
    identity,
    decide: async () => {
      const answers = [];
      for (const sample of samples) {
        const cellsByFeatures = await sample.asked?.({ activity }) ?? null;
        if (cellsByFeatures !== null) answers.push([sample.path, cellsByFeatures]);
      }
      if (answers.length > 0) identity = { ...identity, cellsByFeatures: Object.fromEntries(answers) };
      return identity;
    },
    fileName: name,
    about,
    bytes: mapBytes,
    link,
    sourceBlobs: new Map([...layers.values()].flatMap(layer => [...layer.blobs])),
    context,
    build: space => buildMap(space, { samples, sheets, common, notes, entriesOf, folderName: name, kind, mapBytes, signal, activity }),
  });
  // What of the dataset is read after its map (none: a small one is whole).
  const { matrix: facts = null, layers: later = [] } = map.object.stream ?? {};
  for (const layer of later) layerFacts.set(layer.modalities[0].path, layer);
  const opened = { ...map, samples: samples.length, laterMatrices: new Map([...layers].filter(([path]) => layerFacts.has(path))) };
  if (facts === null) return opened;
  // Read after the map, in the reader worker (`anndata-reader-worker.js`).
  const matrixStream = await createMatrixStream(map, facts, { identity, about, folderName: name, entriesOf, context });
  return { ...opened, store: matrixStream.store(), matrixStream };
}

/**
 * A sample of a MatrixMarket folder: a matrix's lists, and the tables of its
 * cells (`tablesOf`).
 *
 * `opened`: of a matrix of every droplet, the ones that open (`dropletsOf`);
 * null for every row of the matrix. They alone are the sample's cells, and
 * each of its matrices is read with the map.
 *
 * @returns {SampleSource}
 */
function sampleOfSet({ name, set, matrix, tables, opened = null }, { readerOf, starts, sizeOfFile, context, signal }) {
  /** Tables read already: the cell list, when it is one of the tables too. */
  const tablesRead = new Map();
  /** @type {ReturnType<typeof readHeads>|null} */
  let heads = null;
  /** @type {ReturnType<typeof readLists>|null} */
  let read = null;
  /** @type {boolean|null|undefined} What `asked` answers, once the lists are read. */
  let answer;
  const sizeOf = matrices => matrices[set.matrices.findIndex(({ matrix: path }) => path === set.matrix)];
  const kept = opened === null ? null : keptRows(opened);
  const readHeads = () => Promise.all(set.matrices.map(({ matrix: path }) => starts.headOf(path).catch(thrown => {
    const error = matrixFailure(path, thrown);
    // A layer that is no matrix is said (`matricesThatFit`); without the matrix the lists are of, nothing opens.
    if (path === set.matrix || !(error instanceof RObjectRefusal)) throw error;
    return { error };
  })));
  /** What names the matrix's rows and columns, and which of them are the cells (`told`: whether the files say it). */
  const readLists = async activity => {
    const [matrices, cellHead] = await Promise.all([
      heads ??= readHeads(),
      // A cell list named as a table (`.csv`, an annotation or metadata
      // table) may be one: its first lines say.
      opened === null && MAYBE_CELL_TABLE.test(set.cells.slice(set.cells.lastIndexOf('/') + 1)) ? headRows(readerOf(set.cells), { signal, activity }) : [],
    ]);
    const size = sizeOf(matrices);
    const dimensions = [size.rows, size.columns];
    const [featureRows, geneNames, cells] = await Promise.all([
      starts.listOf(set.features, activity),
      set.names === null ? null : readNames(readerOf(set.names), { signal, activity }),
      opened !== null ? namesOfOpened(set, readerOf(set.cells), opened, size, { signal, activity })
        : isCellTable(cellHead) ? readCellList(readerOf(set.cells), dimensions, { signal, activity }).then(table => {
          tablesRead.set(set.cells, table);
          return table.cellNames;
        }) : readCellNames(readerOf(set.cells), dimensions, { signal, activity }),
    ]);
    const features = featuresOf(featureRows, dimensions);
    const said = [];
    if (geneNames !== null && geneNames.length > features.ids.length) {
      said.push(`${set.names} was not read: it holds ${formatCountOf(geneNames.length, 'name')}, and ${set.features} ${formatCountOf(features.ids.length, 'gene')}.`);
    } else if (geneNames !== null) features.names = features.ids.map((id, at) => geneNames[at] || id);
    const { told, cellsByFeatures } = opened !== null ? { told: true, cellsByFeatures: opened.cellsByFeatures } : await orientationOf(set, features.ids.length, cells, size, context);
    answer = told ? null : cellsByFeatures;
    return { heads: matrices, size, cells, features, said, told, cellsByFeatures };
  };
  return {
    name,
    path: set.matrix,
    async asked({ activity = null } = {}) {
      if (answer !== undefined || set.cellsByFeatures !== null || opened !== null) return answer ?? null;
      const { rows, columns } = sizeOf(await (heads ??= readHeads()));
      if (rows === columns) await (read ??= readLists(activity));
      return answer ?? null;
    },
    async lists(notes, { activity = null } = {}) {
      const { heads: matrices, size, cells, features, said, told, cellsByFeatures } = await (read ??= readLists(activity));
      // Handed over: the dataset holds them from here on.
      read = null;
      starts.letGo();
      notes.push(...said);
      const [rows, columns] = cellsByFeatures ? ['cells', 'genes'] : ['genes', 'cells'];
      return {
        cells,
        features,
        ...(told ? {} : { readAs: `${set.matrix}: its rows as ${rows}, its columns as ${columns} (it has as many of both: open it again to say otherwise)` }),
        matrices: matricesThatFit(set, matrices, { cellsByFeatures, size, notes }).map(({ name: layer, matrix: path, head, cellsByFeatures: byCell }) => ({
          name: layer,
          matrix: path,
          matrixBytes: sizeOfFile(path),
          entries: head.entries,
          cellsByFeatures: byCell,
          ...(kept === null ? {} : { kept }),
          values: head.values,
          cellAt: k => (byCell ? head.rowsOf : head.columnsOf)[k],
        })),
      };
    },
    async tables(cells, notes, { activity, common, sheets }) {
      const found = { obs: { columns: [] }, obsm: [], notes };
      const all = tablesRead.has(set.cells) ? new Map([[set.cells, [matrix]], ...tables]) : tables;
      await readCellTables(all, cells, found, readerOf, { matrix, signal, activity, read: tablesRead, common, sheets });
      return { columns: found.obs.columns, obsm: found.obsm, sampleColumns: found.sampleColumns, ...(found.readAs === undefined ? {} : { readAs: found.readAs }) };
    },
  };
}

/** Of a matrix of every droplet, the place among the opened ones of each row, the first `count` of them; more for a row that is not one. */
function keptRows({ rows, of }) {
  const rowOf = allocateTypedArray(Uint32Array, of, 'The droplets opened').fill(0xffffffff);
  rows.forEach((row, at) => { rowOf[row] = at; });
  return { rowOf, of };
}

/** The names of the droplets that open. */
async function namesOfOpened(set, reader, { rows, of, barcodes }, size, options) {
  const names = new Array(rows.length);
  let at = 0;
  const found = await readListColumn(reader, barcodes, options, (listed, from) => {
    for (; at < rows.length && rows[at] < from + listed.length; at++) names[at] = ownText(listed[rows[at] - from]);
  });
  if (found !== of) throw listsOfAnotherMatrix(set, size, Math.min(size.rows, size.columns), found);
  return names;
}

/**
 * The droplets a person opens of a dataset whose matrix is of every droplet
 * of a capture (`droplet-choice.js` `openedDroplets`), and where its cell
 * list says their barcodes; null for any other dataset. One whose cell list
 * is a table of the cells is not asked about: it says what each of them is.
 */
async function dropletsOf(set, name, { files, readerOf, starts, context, signal }) {
  const { droplets: choice = null, choose = null, createActivity = null } = context;
  // A file its host serves only whole is not here where the set's own store is (`link-source.js`).
  const here = path => files.get(path)?.contentCoded !== true || files.get(path).downloaded !== undefined;
  if (choice === 'every' || (choice === null && choose === null) || ![set.matrix, set.features, set.cells].every(here)) return null;
  const matrix = await matrixMarketDroplets(set, { name, ofSlide: isSlideFolder(files.keys(), captureFolder(set.matrix)), readerOf, starts, signal }).catch(error => {
    // What is wrong with its files is said where they are read to be opened.
    if (error instanceof RObjectRefusal) return null;
    throw error;
  });
  if (matrix === null || matrix.isTable) return null;
  const opened = await openedDroplets(matrix, { choice, choose, createActivity });
  return opened === null ? null : { ...opened, barcodes: matrix.barcodes, cellsByFeatures: matrix.cellsByFeatures };
}

/**
 * The files of every droplet of the capture a dataset is of, beside it in
 * its folder: those of its own names (`raw-droplets-files.js`), where a text
 * matrix's size says so too -- as many features, more cells, few values a
 * cell. `_raw_` in a name may also mean the counts before they were
 * normalized.
 */
async function dropletsBeside(set, { files, starts }) {
  const found = rawDropletsBeside(files.keys(), set.matrix);
  if (found === null || found.paths.length === 1) return found;
  // Of a host's files nothing is read for what may never be asked (`AnnDataReaderClient.rawDroplets`).
  if (!found.paths.every(path => typeof Blob !== 'undefined' && files.get(path) instanceof Blob)) return null;
  const [own, raw] = await Promise.all([set.matrix, found.paths[0]].map(path => starts.headOf(path).catch(() => null)));
  if (own === null || raw === null) return null;
  const alike = [[raw.columns, raw.rows === own.rows && raw.columns > own.columns], [raw.rows, raw.columns === own.columns && raw.rows > own.rows]];
  return alike.some(([cells, more]) => more && storesFewOnAverage(raw.entries, cells)) ? found : null;
}

/**
 * The matrices of the dataset, each with its part in every sample: one
 * sample's own, or those of several that are joined (`samples-values.js`).
 *
 * @param {ReadonlyArray<import('./samples-look.js').SampleMap>} maps
 * @param {Awaited<ReturnType<typeof joinedOf>>|null} joined - Null for one sample
 * @returns {Array<{name: string, matrix: string, parts: Array<Object>, mixed: import('../probe.js').MixedValues|null, attrs: Object}>} The first is `X`.
 *   `matrix`: what the pass over it is called; `mixed`: what the samples hold in it, where that is not of one kind; `attrs`: what its store says of its values
 */
function matricesOf(maps, joined) {
  const chosen = joined === null ? maps : joined.matrices.chosen;
  const names = joined === null ? maps[0].matrices.map(({ name }) => name) : [maps[0].matrices[0].name, ...joined.matrices.layers];
  const all = maps.length === 1 ? '' : formatCountOf(maps.length, 'sample');
  return names.map((name, at) => {
    let offset = 0;
    const values = [];
    const cells = [];
    const parts = chosen.map(({ features, matrices }, i) => {
      const { values: head, cellAt, name: _, features: ofRaw, ...part } = matrices[at];
      const { length } = maps[i].cells;
      head.forEach((value, k) => {
        values.push(value);
        cells.push(offset + cellAt(k));
      });
      const placed = { genes: geneRuns(joined?.genesOf[i] ?? null), ...part, nCells: length, nFeatures: features.ids.length, offset };
      offset += length;
      return placed;
    });
    const mixed = joined?.matrices.mixed[at] ?? null;
    return {
      name,
      matrix: maps.length === 1 ? parts[0].matrix : at === 0 ? all : `${name} of ${all}`,
      parts,
      mixed,
      attrs: { ...firstValuesAttribute(Float32Array.from(values), k => cells[k]), ...mixedValuesAttribute(mixed) },
    };
  });
}

/**
 * Write the map: the lists, the cell tables (an embedding among them, or
 * none), an X with no entry yet, and the layers.
 */
async function buildMap(space, { samples, sheets, common, notes, entriesOf, folderName, kind, mapBytes, signal, activity }) {
  const maps = await listsOf(samples, { activity });
  for (const { cells } of maps) common?.add(cells);
  const joined = maps.length > 1 ? await joinedOf(maps) : null;
  const { features } = joined ?? maps[0];
  const nCells = maps.reduce((sum, { cells }) => sum + cells.length, 0);
  const model = {
    kind,
    version: null,
    obs: { names: maps[0].cells, columns: [] },
    obsm: [],
    obsp: [],
    uns: {},
    notes: [...notes, ...(joined?.notes ?? [])],
    modalities: [],
  };
  // One modality per feature type, as a 10x matrix of several types
  // (`views/tenx-h5.js`): named by the type, the default chosen as for
  // every multimodal store (`defaultModality`).
  const grouping = featureGroups(features.types, features.ids.length);
  const single = grouping.groups.length === 1;
  const shared = {
    nCells,
    nFeatures: features.ids.length,
    counts: grouping.groups.map(group => group.count),
    runs: groupRuns(grouping.groupOf, features.ids.length),
  };
  // A matrix no larger than what the map reads costs no more to read than
  // the map does: it is read now, as the tables are, and so are the layers
  // that fit beside it. So is every matrix of several modalities: a
  // modality's genes are read for every open cell, with no gene sample to
  // stop at the rows held. And so is one of some droplets of a capture.
  // Any other is read after the map is drawn (`createMatrixStream`), or when
  // it is first asked for (`keepLayer`): a layer whose entries are counted
  // before it is read, which its store must say.
  let room = single && maps.every(map => map.matrices.every(({ kept }) => kept === undefined)) ? mapBytes : Infinity;
  let matrices = matricesOf(maps, joined).map(({ name, matrix, parts, mixed, attrs }, at) => {
    const matrixBytes = parts.reduce((sum, part) => sum + part.matrixBytes, 0);
    const inline = matrixBytes <= room || (at > 0 && !parts.every(countsItsEntries));
    if (matrixBytes <= room) room -= matrixBytes;
    return {
      name,
      inline,
      facts: { ...shared, matrix, matrixBytes, mixed, entries: parts.reduce((sum, part) => sum + part.entries, 0), parts, modalities: at === 0 ? [] : [{ path: `layers/${name}`, group: 0 }] },
      // Said of a matrix still to be read, which is of one modality: a modality of several has its own values read.
      attrs,
    };
  });
  const [{ facts, inline }] = matrices;
  throwIfAborted(signal);
  const bytesNow = matrices.reduce((sum, matrix) => sum + (matrix.inline ? matrix.facts.matrixBytes : 0), 0);
  const laying = bytesNow > 0 ? activity?.follow?.(bytesNow, BY_GENE_PASSES, LAYS_BY_GENE) ?? null : null;
  const streaming = new AbortController();
  const stopStreaming = onAbort(signal, () => streaming.abort(signal.reason));
  const reading = (async () => {
    const read = new Map();
    for (const { inline: now, facts: each } of matrices) {
      if (!now) continue;
      try {
        read.set(each.matrix, await collectMatrix(space, nCells, { facts: each, entriesOf, signal: streaming.signal, activity }));
      } catch (error) {
        // A layer that is damaged is said, and the rest opens.
        if (each === facts || !(error instanceof RObjectRefusal)) throw error;
        model.notes.push(`${error.message} It was not read.`);
      }
    }
    return read;
  })();
  reading.catch(() => {});
  let entriesHere;
  try {
    const said = [];
    for (const [i, sample] of samples.entries()) said.push(await sample.tables(maps[i].cells, maps[i].notes, { activity, common, sheets }));
    // What a table of several samples leaves out is said once.
    model.notes.push(...new Set(maps.flatMap(map => map.notes)));
    if (joined !== null) {
      // A table that named cells is one of cells.
      const ofCells = new Set(said.flatMap(({ columns, obsm }) => [...columns, ...obsm].map(({ table }) => table)));
      const facts = columnsWithFacts(sheets.filter(({ path }) => !ofCells.has(path)), maps.map(({ cells: own }, i) => ({ cells: own, columns: said[i].columns })));
      const { cells, columns, embeddings, notes } = joinedCells(maps.map(({ name, cells: own }, i) => ({ name, cells: own, columns: facts.columns[i], embeddings: said[i].obsm })));
      model.obs = { names: cells, columns };
      model.obsm = embeddings;
      model.notes.push(...facts.notes, ...notes);
      const byColumn = new Map(said.flatMap(({ sampleColumns = new Map() }) => [...sampleColumns]));
      // Whether anything tells what the samples are: a sheet, or a column of a condition, a donor or a batch.
      const told = facts.readAs.length > 0 || facts.columns.flat().some(({ name }) => fieldRole(name)?.role === 'condition' || (name !== SAMPLE_COLUMN && sampleFieldRank(name) !== null));
      model.readAs = [joined.readAs, ...[...byColumn].map(([path, column]) => `${path} by its column ${column}`), ...facts.readAs, ...(told ? [] : [FACTS_LATER])].join('; ');
    } else {
      [{ columns: model.obs.columns, obsm: model.obsm, readAs: model.readAs }] = said;
    }
    entriesHere = await reading;
    matrices = matrices.filter(matrix => !matrix.inline || entriesHere.has(matrix.facts.matrix));
  } catch (error) {
    // The matrix read stops (and is waited for: nothing of it is left running).
    streaming.abort(error);
    await reading.catch(() => {});
    throw error;
  } finally {
    stopStreaming();
  }
  // How a matrix as wide as it is long was read is said first.
  const asRead = maps.flatMap(({ readAs }) => (readAs === undefined ? [] : [readAs]));
  if (asRead.length > 0) model.readAs = [...asRead, ...(model.readAs === undefined ? [] : [model.readAs])].join('; ');
  const modalities = grouping.groups.map((group, g) => {
    const pick = values => (group.members === null ? values : group.members.map(feature => values[feature]));
    const names = pick(features.names);
    const varColumns = features.named === true ? [] : [{ name: 'gene_ids', column: textColumn(pick(features.ids)) }];
    if (features.types !== null) varColumns.push({ name: 'feature_types', column: textColumn(pick(features.types)) });
    for (const { name, values } of features.columns) {
      if (!varColumns.some(column => column.name === name)) varColumns.push({ name, column: columnOfTexts(pick(values)) });
    }
    return {
      name: single ? 'RNA' : group.type,
      features: names,
      var: { rows: names.length, columns: varColumns },
      variable: new Set(),
      cells: null,
      group: g,
      // Read now (`inline`), or X's entries arrive with the matrix share and a layer's when they are asked for.
      layers: matrices.map(({ name, inline: now, facts: { matrix, entries }, attrs }, at) => ({
        name,
        byFeature: true,
        entries: now ? entriesIn(entriesHere.get(matrix)[g]) : 0,
        build: async () => {
          const shape = [nCells, group.count];
          if (now) return entriesHere.get(matrix)[g];
          return at === 0 ? { format: 'csr', shape, empty: true, attrs } : { ...laterArrays(`layers/${name}`, { shape, entries, attrs }), placed: true };
        },
      })),
    };
  });
  const first = defaultModality(modalities.map(modality => modality.name));
  model.modalities.push(...modalities.sort((a, b) => (a.name === first ? -1 : b.name === first ? 1 : 0)));
  facts.modalities = model.modalities.map(modality => ({ path: single ? 'X' : `mod/${modality.name}/X`, group: modality.group }));
  const written = await writeModel(model, space, { readRegion: region => space.read(region), signal, laying });
  laying?.end();
  return [{
    name: '',
    label: `${folderName} (${kind}, ${formatCountOf(written.nObs, 'cell')})`,
    kind,
    version: null,
    notes: model.notes,
    ...(model.readAs === undefined ? {} : { readAs: model.readAs }),
    written,
    // Which file is which matrix: one sample's, each one file.
    ...(matrices.length === 1 || joined !== null ? {} : { matrices: matrices.map(({ name, facts: { matrix } }, at) => ({ matrix: at === 0 ? 'X' : layerMatrix(name), file: matrix })) }),
    // What is read after the map: what its passes need.
    ...(matrices.every(matrix => matrix.inline) ? {} : {
      stream: { ...(inline ? {} : { matrix: facts }), layers: matrices.slice(1).filter(layer => !layer.inline).map(layer => layer.facts) },
    }),
  }];
}

/**
 * The matrices of a dataset that hold its cells and genes, in the order it
 * has them: the one its lists are named after, whose `size` they were found
 * to fit, and each other of the same size, either way round. One of another
 * size, or that is no matrix, is noted.
 */
function matricesThatFit(set, heads, { cellsByFeatures, size, notes }) {
  return set.matrices.flatMap(({ name, matrix }, i) => {
    const head = heads[i];
    if (matrix === set.matrix) return [{ name, matrix, head, cellsByFeatures }];
    if (head.error !== undefined) {
      notes.push(`${head.error.message} It was not read.`);
      return [];
    }
    if (head.rows === size.rows && head.columns === size.columns) return [{ name, matrix, head, cellsByFeatures }];
    if (head.rows === size.columns && head.columns === size.rows) return [{ name, matrix, head, cellsByFeatures: !cellsByFeatures }];
    notes.push(`${matrix} was not read: it is ${head.rows} × ${head.columns}, and ${set.matrix}, whose lists are the only ones beside it, is ${size.rows} × ${size.columns}.`);
    return [];
  });
}

/** What a layer read on its own is filed under: the folder's version, and its file. */
const layerIdentity = (identity, { matrix }) => ({ matrixShare: identity, matrix });

/** Whether an earlier visit kept a layer. */
async function layerIsKept(facts, { identity, context }) {
  if (context.memory === true) return false;
  const kept = await findKeptStore(layerIdentity(identity, facts), context.environment ?? globalThis, { tab: context.tab ?? THIS_TAB });
  kept?.release();
  return kept !== null;
}

/**
 * A layer read whole and kept, or found kept: every cell in the store's
 * order, gene by gene, as the map says it is (`laterArrays`).
 *
 * @param {Object} facts - Of the layer, as the map keeps them
 * @param {{identity: Object, about: Object, entriesOf: EntriesOfPart, link: Object|null, context: Object}} options
 */
async function keepLayer(facts, { identity, about, entriesOf, link, context }) {
  const { matrix, matrixBytes, nCells } = facts;
  const { signal } = context;
  const activity = context.createActivity?.({ kind: 'transcode', label: matrix }) ?? null;
  try {
    const kept = await transcodeOnce({
      identity: layerIdentity(identity, facts),
      fileName: matrix,
      about,
      bytes: matrixBytes,
      link,
      // Its card says that it is read once (`app/read-progress-notifications.js`): no opening is under way to say it.
      context: { ...context, onWholeRead: null },
      build: async space => {
        const laying = activity?.follow?.(matrixBytes, BY_GENE_PASSES, LAYS_BY_GENE) ?? null;
        const [entries] = await collectMatrix(space, nCells, { facts, entriesOf, signal, activity });
        const passed = laying === null ? null : more => laying.passed(more / entriesIn(entries));
        const placed = await matrixInOrder(entries, cellPriority(nCells), { space, readRegion: region => space.read(region), signal, passed }, { expression: true });
        return [{ name: '', label: matrix, kind: 'MatrixMarket', version: null, notes: [], written: await keptArrays(space, placed) }];
      },
    });
    activity?.finish();
    return kept;
  } catch (error) {
    activity?.finish(error);
    throw error;
  }
}

/**
 * The matrix of a map, read in shares (`matrix-market.js` overview).
 *
 * @typedef {Object} MatrixStream
 * @property {number} nObs - The cells (the store's rows)
 * @property {number} held - Rows `[0, held)` of the store hold their matrix rows
 * @property {number} reading - The rows the pass under way keeps (0: none runs)
 * @property {number} fitCells - The share sized to this device (`shareFit`)
 * @property {number} bytes - The matrix file's size, as stored
 * @property {() => Object} store - The store now: the map, with the share kept
 * @property {(target: number, options?: {signal?: AbortSignal|null, onProgress?: Function|null}) => Promise<{store: Object, held: number}>} ensure -
 *   A share of at least `target` rows: kept already, or one pass over the
 *   matrix, shared with every caller (`createMatrixStream`)
 * @property {() => void} letGo - Let go of the shares a larger one replaced,
 *   once no reader reads their store: removed when nobody else holds them
 *   (a share a pass holds goes once its last hold is released)
 * @property {number} entries - The matrix's stored entries
 * @property {() => {store: Object, held: number, key: string, release: () => void}} hold - The share kept now,
 *   held for a reader of its store that is not the page's (a matrix pass): `letGo` leaves it until `release`.
 *   `key` names the share: another one replacing it has another key
 */

/**
 * The passes over the matrix are what a matrix read after its map costs: a
 * pass reads the stream to the last cell of its share -- nearly all of it,
 * whatever the share's size, for cells spread over the file in priority
 * order -- and keeps the share's rows only. So whoever asks for rows does so
 * through one pass:
 *
 * - a share the store holds is answered at once;
 * - a pass under way for as many rows or more serves every caller waiting,
 *   and stops only once none waits any more (one caller stopping, a gene
 *   read canceled, leaves it to the others);
 * - more rows asked for while a smaller pass runs stop it: the larger pass
 *   serves its callers too (its rows begin with theirs), after one reading
 *   from now instead of the rest of one and a whole other;
 * - a pass reads the most rows any caller waiting asks for;
 * - a completed share replaces the one before it, whose directory is let go
 *   once no reader reads it (`letGo`): one share kept for a folder's
 *   version, the largest (`keptShare` keeps it so across visits too);
 * - a share is held while a reader other than the page's reads its store
 *   (`hold`: a matrix pass reads the rows of a computation's cells, and
 *   never swaps the page's reader); a larger share made for the page
 *   meanwhile replaces it for the page, and the held one goes once its
 *   last hold is released.
 *
 * A progressive opening asks once, for the cells it grows to, not for each
 * step's (`AnnDataReader.shareRows`).
 *
 * @returns {Promise<MatrixStream>}
 */
async function createMatrixStream(map, facts, { identity, about, folderName, entriesOf, context }) {
  const environment = context.environment ?? globalThis;
  const memory = context.memory === true;
  const tab = context.tab ?? THIS_TAB;
  const onStore = context.onStore ?? null;
  const shareIdentity = { matrixShare: identity };
  const roots = shareRoots(facts);
  /** The share the store holds: `{entries, blobs, held, directory, release, key, holds, going}`, or null. */
  let share = memory ? null : asShare(await keptShare(shareIdentity, environment, tab, onStore));
  let store = share === null ? map.store : composite(map, share, roots, folderName);
  /** Shares a larger one replaced, let go once no reader reads them (`letGo`). */
  const replaced = [];
  /** The pass under way: `{rows, stop, waiters, replaced, done}`, or null. */
  let running = null;
  /** The rows each call of `ensure` waiting asks for: a pass reads the most of them. */
  const asked = new Map();
  let nextCall = 0;
  const start = (rows, onProgress) => {
    const pass = { rows, stop: new AbortController(), waiters: 0, replaced: false, done: null };
    pass.done = readShare(rows, { facts, shareIdentity, about, entriesOf, context, environment, memory, tab, signal: pass.stop.signal, onProgress })
      .then(made => {
        if (share !== null) replaced.push(share);
        share = asShare(made);
        store = composite(map, made, roots, folderName);
      })
      .finally(() => {
        if (running === pass) running = null;
      });
    pass.done.catch(() => {});
    running = pass;
    return pass;
  };
  /** Wait for `pass` while `signal` lets this caller wait; the pass stops once no caller waits for it. */
  const waitFor = (pass, signal) => new Promise((resolve, reject) => {
    let waiting = true;
    let stopListening = () => {};
    const leave = () => {
      if (!waiting) return false;
      waiting = false;
      stopListening();
      pass.waiters--;
      return true;
    };
    pass.waiters++;
    stopListening = onAbort(signal, () => {
      if (!leave()) return;
      if (pass.waiters === 0) cancel(pass.stop, 'superseded', 'No one waits for this share of the matrix any more.');
      reject(abortReason(signal));
    });
    pass.done.then(() => leave() && resolve(), error => leave() && reject(error));
  });
  const stream = {
    nObs: facts.nCells,
    get held() {
      return share?.held ?? 0;
    },
    get reading() {
      return running?.rows ?? 0;
    },
    fitCells: shareFit(facts),
    bytes: facts.matrixBytes,
    store: () => store,
    async ensure(target, { signal = null, onProgress = null } = {}) {
      const rows = Math.min(facts.nCells, Math.max(1, Math.ceil(target)));
      const call = nextCall++;
      asked.set(call, rows);
      try {
        while ((share?.held ?? 0) < rows) {
          if (signal?.aborted) throw abortReason(signal);
          if (running !== null && running.rows < rows) {
            // More rows than the pass under way reads: it stops, and the
            // larger pass serves its callers too.
            const smaller = running;
            smaller.replaced = true;
            cancel(smaller.stop, 'superseded', 'A larger share of the matrix is read instead.');
            await smaller.done.catch(() => {});
            continue;
          }
          const pass = running ?? start(Math.max(...asked.values()), onProgress);
          try {
            await waitFor(pass, signal);
          } catch (error) {
            // Replaced by a larger pass, which serves this call too.
            if (pass.replaced && !signal?.aborted) continue;
            throw error;
          }
        }
      } finally {
        asked.delete(call);
      }
      return { store, held: share.held };
    },
    letGo() {
      for (const old of replaced.splice(0)) {
        if (old.holds > 0) old.going = true;
        else goes(old);
      }
    },
    entries: facts.entries,
    hold() {
      const held = share;
      if (held === null) throw new Error('The matrix holds no rows yet: a pass holds a share once one is read (ensure).');
      const heldStore = store;
      held.holds++;
      let released = false;
      return {
        store: heldStore,
        held: held.held,
        key: held.key,
        release() {
          if (released) return;
          released = true;
          held.holds--;
          if (held.holds === 0 && held.going) goes(held);
        },
      };
    },
  };
  /** A replaced share, read by nobody now, removed. */
  const goes = old => {
    old.going = false;
    old.release?.();
    if (old.directory != null) onStore?.({ directory: old.directory, state: 'replaced' });
  };
  return stream;
}

/** Shares made in this thread, naming each (`MatrixStream.hold`). */
let sharesMade = 0;

/** A share as the stream keeps it: named, with the holds of the readers of its store. */
function asShare(made) {
  return made === null ? null : Object.assign(made, { key: `share-${++sharesMade}`, holds: 0, going: false });
}

/** The largest matrix share kept for the folder's version, held; the others removed once nobody uses them. */
async function keptShare(shareIdentity, environment, tab, onStore) {
  const found = await keptStoresInTime(shareIdentity, environment, { tab });
  if (found.length === 0) return null;
  const heldOf = item => Number(item.manifest.objects?.[0]?.stream?.held ?? 0);
  found.sort((a, b) => heldOf(b) - heldOf(a));
  for (const other of found.slice(1)) void other.discard();
  const [best] = found;
  onStore?.({ directory: best.directory, state: 'complete' });
  return { entries: entriesFromJson(best.manifest.objects[0].entries), blobs: best.blobs, held: heldOf(best), directory: best.directory, release: best.release };
}

/** One pass over the matrix, keeping rows `[0, rows)` (priority order), as a share of its own (`passKept`). */
const readShare = (rows, options) => passKept(memory => readShareOnce(rows, { ...options, memory }), options);

async function readShareOnce(rows, { facts, shareIdentity, about, entriesOf, context, environment, memory, tab, signal, onProgress }) {
  const onStore = context.onStore ?? null;
  const space = await transcodeSpaceInTime(shareIdentity, {
    memory,
    environment,
    tab,
    onDirectory: directory => onStore?.({ directory, state: 'writing' }),
  });
  try {
    const activity = context.createActivity?.({ kind: 'matrix-share', label: `${facts.matrix}: genes of ${formatCountOf(rows, 'cell')}` }) ?? null;
    let written;
    try {
      written = await streamShare(space, rows, { facts, entriesOf, signal, activity, onProgress });
      activity?.finish();
    } catch (error) {
      activity?.finish(error);
      throw error;
    }
    const manifest = {
      whole: true,
      about,
      objects: [{
        name: '',
        label: `${facts.matrix} (genes of ${formatCountOf(rows, 'cell')})`,
        kind: 'MatrixMarket',
        version: null,
        notes: [],
        entries: entriesToJson(written.entries),
        stream: { held: rows },
      }],
    };
    const blobs = await space.finish(manifest, written.used);
    if (space.directory !== null) onStore?.({ directory: space.directory, state: 'complete' });
    return { entries: written.entries, blobs, held: rows, directory: space.directory, release: () => space.release() };
  } catch (error) {
    await space.discard();
    throw error;
  }
}

/**
 * One sample's piece of a matrix: a file of its own, whose cells are rows
 * `[offset, offset + nCells)` of the dataset. A matrix of one sample is one
 * part.
 *
 * @typedef {Object} MatrixPart
 * @property {string} matrix - The file, as the folder names it
 * @property {number} matrixBytes
 * @property {number} entries
 * @property {number} nCells
 * @property {number} nFeatures
 * @property {number} offset
 * @property {Array<[number, number]>|null} genes - The dataset's row of each of its features (`joined-samples.js`
 *   `geneRuns`); null where they are the dataset's
 * @property {boolean} [cellsByFeatures] - Which way round a MatrixMarket file is
 * @property {ReturnType<typeof keptRows>} [kept] - Of a file of every droplet, those that are the part's cells
 * @property {string} [at] - Which matrix of a stored sample it is (`store-samples.js`)
 * @property {boolean} [exact] - False: `entries` is the most there may be (a dense matrix, whose zeros are not kept)
 *
 * How the entries of a part are read: `onEntries(cells, features, values, count)` takes them a block at a time, in the
 * part's own positions, in arrays it may not keep; reading stops when `signal` says so.
 * @typedef {(part: MatrixPart, options: {signal: AbortSignal, activity: Object|null,
 *   onEntries: (cells: Int32Array, features: Int32Array, values: Float32Array, count: number) => void}) => Promise<void>} EntriesOfPart
 */

/** Whether a part's `entries` are how many of them the dataset has: none is of a gene or a droplet left out, and none a zero. */
const countsItsEntries = part => part.genes === null && part.exact !== false && part.kept === undefined;

/** The entries of a MatrixMarket file. @returns {EntriesOfPart} */
const entriesOfText = readerOf => async (part, { signal, activity, onEntries }) => {
  const { matrix, nFeatures, entries, cellsByFeatures } = part;
  const nCells = part.kept?.of ?? part.nCells;
  try {
    await readMatrixMarket(await textPieces(readerOf(matrix), { signal, activity }), {
      signal,
      valueType: 'float32',
      onSize(found) {
        const expected = cellsByFeatures ? [nCells, nFeatures] : [nFeatures, nCells];
        if (found.rows !== expected[0] || found.columns !== expected[1] || found.entries !== entries) {
          throw new RObjectRefusal(`${matrix} changed since its map was read: it is ${found.rows} × ${found.columns} now. Open the folder again.`, { reason: 'mismatched-lists' });
        }
      },
      onEntries: (rows, columns, values, count) => (cellsByFeatures ? onEntries(rows, columns, values, count) : onEntries(columns, rows, values, count)),
    });
  } catch (error) {
    throw matrixFailure(matrix, error);
  }
};

/**
 * Stream the matrix once, part after part, keeping the entries of the cells
 * in store rows `[0, rows)` (`cellPriority`: the cells of the lowest ranks)
 * and of the genes the dataset has: one matrix per feature group, in file
 * order of the cells when every one is kept, else by store row (rows
 * `[0, rows)`); a part is left at its last cell of the share when its
 * entries come sorted by cell. Of a file of every droplet, the droplets that
 * open are its cells (`MatrixPart.kept`).
 *
 * @returns {Promise<Object[]>} Each group's matrix (`EntryCollector.finish`)
 */
async function collectMatrix(space, rows, { facts, entriesOf, signal, activity, onProgress = null, priority = cellPriority(facts.nCells) }) {
  // A pass stopped before it began opens and reads nothing.
  throwIfAborted(signal);
  const { nCells, parts } = facts;
  const { position } = priority;
  const every = rows >= nCells;
  const { groupOf, local } = groupingOfRuns(facts.runs, facts.counts);
  const allArrive = every && groupOf === null && parts.every(countsItsEntries);
  let kept = 0;
  let scratch = null;
  activity?.expect?.(facts.matrixBytes);
  const sorting = activity?.follow?.(facts.matrixBytes, BY_CELL_PASSES, SORTS_BY_CELL) ?? null;
  const collectors = [];
  for (const count of facts.counts) {
    collectors.push(await EntryCollector.open(space, {
      nCells: every ? nCells : rows,
      nFeatures: count,
      entries: allArrive ? facts.entries : null,
      Values: Float32Array,
      signal,
      passed: sorting === null ? null : entries => sorting.passed(entries / kept),
    }));
  }
  for (const part of parts) {
    const { offset } = part;
    const genes = genesOfRuns(part.genes);
    // The part's last cell of the share: past it, a stream sorted by cell
    // holds no more of it; a part with none is not read.
    const { kept: opened = null, nCells: partCells } = part;
    // Where each cell of the file is among the part's own: some droplets of every one.
    const ownOf = opened?.rowOf ?? null;
    const keeps = cell => {
      const own = ownOf === null ? cell : ownOf[cell];
      return own < partCells && (every || position[offset + own] < rows);
    };
    const all = every && ownOf === null;
    let lastKept = (opened?.of ?? partCells) - 1;
    if (!all) while (lastKept >= 0 && !keeps(lastKept)) lastKept--;
    if (lastKept < 0) continue;
    const reading = new AbortController();
    const stopReading = onAbort(signal, () => reading.abort(signal.reason));
    // Sorted by cell, then feature: cells never go back, and within a cell
    // features go up. A stream sorted by gene looks so too while its first
    // gene lasts (cells rising, one entry each), so the stream is taken as
    // sorted by cell only once a new cell has been seen to start its
    // features again from a lower one (`byCellSeen`).
    let sortedByCell = true;
    let byCellSeen = false;
    let lastCell = -1;
    let lastFeature = -1;
    let ended = false;
    try {
      await entriesOf(part, {
        signal: reading.signal,
        activity,
        onEntries(cells, features, values, count) {
          if (scratch === null || scratch.cells.length < count) {
            scratch = {
              cells: allocateTypedArray(Int32Array, count, 'Matrix entries'),
              features: allocateTypedArray(Int32Array, count, 'Matrix entries'),
              values: allocateTypedArray(Float32Array, count, 'Matrix entries'),
            };
          }
          let at = 0;
          for (let k = 0; k < count; k++) {
            const cell = cells[k];
            const listed = features[k];
            if (cell < lastCell || (cell === lastCell && listed <= lastFeature)) sortedByCell = false;
            else if (cell > lastCell && listed < lastFeature) byCellSeen = true;
            lastCell = cell;
            lastFeature = listed;
            const feature = genes === null ? listed : genes[listed];
            const own = ownOf === null ? cell : ownOf[cell];
            if (own >= partCells) continue;
            const row = every ? offset + own : position[offset + own];
            if (row >= rows || feature < 0) continue;
            if (groupOf !== null) {
              collectors[groupOf[feature]].add(row, local[feature], values[k]);
              kept++;
              continue;
            }
            scratch.cells[at] = row;
            scratch.features[at] = feature;
            scratch.values[at++] = values[k];
          }
          if (at > 0) collectors[0].addBatch(scratch.cells, scratch.features, scratch.values, at);
          kept += at;
          onProgress?.({ cells: offset + lastCell + 1, kept });
          if (!all && sortedByCell && byCellSeen && lastCell > lastKept) {
            // Sorted by cell, and past the share's last cell: the rest is not read.
            ended = true;
            cancel(reading, 'closed', 'The rest of the matrix holds no cell of the share.');
          }
        },
      });
    } catch (error) {
      if (!(ended && isCancellation(error) && !signal?.aborted)) throw error;
    } finally {
      stopReading();
    }
  }
  activity?.arrived?.();
  const matrices = [];
  for (const collector of collectors) matrices.push({ ...await collector.finish({ byCell: !every }), attrs: mixedValuesAttribute(facts.mixed ?? null) });
  sorting?.end();
  return matrices;
}

/**
 * One pass over the matrix keeping store rows `[0, rows)` (`collectMatrix`),
 * written as each modality's X: by cell, its rows from `rows` on holding
 * nothing, or for every row by feature with its prefix counts.
 */
async function streamShare(space, rows, { facts, entriesOf, signal, activity, onProgress }) {
  const { nCells } = facts;
  const priority = cellPriority(nCells);
  const every = rows >= nCells;
  const laying = every ? activity?.follow?.(facts.matrixBytes, BY_GENE_PASSES, LAYS_BY_GENE) ?? null : null;
  const matrices = await collectMatrix(space, rows, { facts, entriesOf, signal, activity, onProgress, priority });
  const writer = new AnnDataStoreWriter(space);
  const entries = matrices.reduce((sum, matrix) => sum + entriesIn(matrix), 0);
  const context = {
    space,
    readRegion: region => space.read(region),
    signal,
    passed: laying === null ? null : more => laying.passed(more / entries),
  };
  for (const { path, group } of facts.modalities) {
    const matrix = matrices[group];
    if (every) {
      // Every cell: by feature in priority order, with its prefix counts,
      // as every transcoded store's X (`anndata-model.js`).
      const ordered = await matrixInOrder(matrix, priority, context, { expression: true, levels: priority.levels });
      await writer.sparse(path, ordered);
      if (ordered.prefixCounts !== undefined) {
        await writer.array(`${path.slice(0, -'X'.length)}varm/${PREFIX_COUNTS_KEY}`, {
          values: ordered.prefixCounts,
          shape: [ordered.shape[1], priority.levels.length],
          order: 'F',
        });
      }
      continue;
    }
    // The share's rows, by cell, then rows holding nothing up to every cell.
    const shareRows = matrix.indptr.values;
    const indptr = allocateTypedArray(shareRows.constructor, nCells + 1, 'Matrix pointers');
    indptr.set(shareRows);
    indptr.fill(shareRows[rows], rows + 1);
    await writer.sparse(path, { ...matrix, shape: [nCells, matrix.shape[1]], indptr: { values: indptr } });
  }
  return writer.finish();
}

/** The files one dataset's store is read from: its matrices, its lists, and its cell tables. */
function usedPathsOf(set, tables) {
  return { matrices: set.matrices.map(({ matrix }) => matrix), lists: [set.features, ...(set.names === null ? [] : [set.names]), set.cells], tables: [...tables.keys()] };
}

/**
 * What a MatrixMarket folder's store is filed under: every file it is read from, by its path and identity, and the samples a
 * table is of, whose names say what is read of it; of several samples as one dataset, their names too, which name its cells.
 *
 * @param {ReadonlyArray<{name: string, set: Object, tables: Map<string, string[]>}>} sets
 * @param {(path: string) => Object|null} identityOf
 */
function identityOfSets(sets, identityOf) {
  return {
    kind: 'matrix-market',
    ...(sets.length === 1 ? {} : { samples: sets.map(({ name }) => name) }),
    files: sets.flatMap(({ set, tables }) => {
      const { matrices, lists, tables: read } = usedPathsOf(set, tables);
      return [...matrices, ...lists, ...read].map(path => ({ path, ...identityOf(path), ...(tables.has(path) ? { of: tables.get(path).toSorted() } : {}) }));
    }),
  };
}

/**
 * What the store of a set of remote MatrixMarket files would be filed
 * under, as a page asks before it downloads any of them (a member its host
 * serves only whole): null when opening it may ask which sample to open.
 *
 * @param {{files: Map<string, {identity?: Object}>, rootName?: string, beside?: ReadonlyArray<string>}} source - As it is opened (`transcodeMatrixMarketFolder`)
 * @returns {Object|null}
 */
export function matrixMarketSetIdentity(source) {
  const { files } = source;
  const datasets = datasetsOfFolder(matrixMarketSets(files));
  if (datasets.length === 0) return null;
  const samples = samplesOf(datasets);
  if (samples.length > 1) return null;
  return identityOfSets([{ name: '', set: datasets[0], tables: tablesOf(source, samples, datasets[0]) }], path => files.get(path).identity ?? null);
}

/** A text list as a categorical column. */
function textColumn(values) {
  const categories = [...new Set(values)].sort();
  const code = new Map(categories.map((value, index) => [value, index]));
  const codes = allocateTypedArray(categories.length < 128 ? Int8Array : categories.length < 32768 ? Int16Array : Int32Array, values.length, 'Category codes');
  values.forEach((value, index) => { codes[index] = code.get(value); });
  return { kind: 'categorical', codes, categories, ordered: false };
}

/**
 * Whether the matrix is cells × features (`cellsByFeatures`): from its size
 * line against the lists, the producer's name or the barcodes' look, which
 * tell it (`told`), or else from the person.
 */
async function orientationOf(set, nFeatures, cells, { rows, columns }, context) {
  const featuresByCells = rows === nFeatures && columns === cells.length;
  const cellsByFeatures = rows === cells.length && columns === nFeatures;
  if (featuresByCells !== cellsByFeatures) return { cellsByFeatures, told: true };
  if (!featuresByCells) {
    throw listsOfAnotherMatrix(set, { rows, columns }, nFeatures, cells.length);
  }
  if (set.cellsByFeatures !== null) return { cellsByFeatures: set.cellsByFeatures, told: true };
  if (cells.length > 0 && cells.every(cell => BARCODE.test(cell))) return { cellsByFeatures: false, told: true };
  if (typeof context.choose === 'function') {
    const index = await context.choose({
      question: `${set.matrix} has as many rows as columns. Which are the cells?`,
      options: ['Columns are cells (Cell Ranger, STARsolo)', 'Rows are cells (kb-python, alevin-fry)'],
    });
    return { cellsByFeatures: index === 1, told: false };
  }
  return { cellsByFeatures: false, told: false };
}
