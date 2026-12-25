/**
 * The input formats Cellucid opens: the one place that knows what a file or
 * folder is from its name or its first bytes.
 *
 * Every entry point asks this module: the Open… menu (its `accept` list),
 * a drop, the address bar's routing, the link providers and the dataset
 * catalog, the served-store validator, the Dataset box's wording, and the
 * reader worker (`anndata/open.js`), which decides from content. Python
 * (`cellucid serve`) and R read the same rules from
 * `tests/fixtures/input-formats.json`, which is this module's document
 * byte for byte (`inputFormatsJson()`), so the three name the same formats
 * the same way.
 *
 * Words:
 *
 * - A **layout** is how a dataset arrives: `file` (one file that is the
 *   container itself, an `.h5ad`), `zip` (one ZIP archive holding a store
 *   folder, a `.zarr.zip`) or `folder` (a folder: a Zarr store, a Cell Ranger
 *   `outs/` folder, a Xenium output folder, a SpatialData store or a MatrixMarket folder; picked, dropped, or on a web
 *   host).
 * - A **container** is what the reader opens the bytes with: `hdf5`
 *   (`formats/hdf5`), `zarr` (`formats/zarr`, over a folder, a ZIP archive
 *   or a web host), `rds` (`formats/rds`, an R serialization read once from
 *   the start) or `text` (`formats/text`, MatrixMarket and its lists).
 * - A **format** is what the container holds, by its id (`INPUT_FORMATS`:
 *   `h5ad`, `zarr`, `loom`, `tenx-h5`, `xenium-outs`, `tenx-outs`, `h5mu`,
 *   `mudata-zarr`, `spatialdata`, `rds`, `rda`, `h5seurat`, `mtx`). The id is stable: sessions (a dataset
 *   that states no id is `<format>_<name>_<structure>`), a server's `anndata.file.kind`,
 *   its health `format`, and the tests name it. A format other than `h5ad`
 *   and `zarr` is presented as AnnData by a layout view
 *   (`anndata/views/index.js`, read in place) or a transcoder
 *   (`anndata/transcode/`, read once into this browser).
 *
 * The name decides whether an entry point takes a file at all (the same rule
 * everywhere, before anything is read). Content decides what it is once its
 * bytes are at hand: a file whose first bytes carry a container's signature
 * is opened as that container whatever its name says.
 *
 * @module data/input-formats
 */

import { PLACES, placePath } from '../words/place-names.js';
import { ContractError } from '../utils/errors.js';
import { fmix32 } from '../numerics/rng.js';

/**
 * @typedef {'file'|'zip'|'folder'} InputLayout
 * @typedef {'hdf5'|'zarr'|'rds'|'text'} InputContainer
 *
 * @typedef {Object} InputFormat
 * @property {string} id - Stable format id
 * @property {string} label - What the Dataset box and messages call it
 * @property {'python'|'r'|'any'} ecosystem - Which language's tools write
 *   it, for the small tag examples carry; `any` when both do
 * @property {'ranges'|'stream'} access - `ranges`: read in place, only the
 *   parts a view needs; `stream`: read once from the start
 * @property {InputContainer} container
 * @property {Readonly<Partial<Record<InputLayout, ReadonlyArray<string>>>>} names -
 *   The lower-case name endings of each layout the format arrives in,
 *   longest first (a folder's are its own name's endings); a message names
 *   a format by its first ending that is not a compressed copy's
 *   (`standsAlone`)
 * @property {string} writeAgain - What to do with a file the browser cannot
 *   read, in the words of the tools that write the format
 * @property {string} [refusal] - Present on a format Cellucid recognizes but
 *   never opens: the whole message, with the route that converts it. The web
 *   app, `cellucid serve` (Python) and `cellucid_serve()` (R) refuse such a
 *   file with exactly these words, so the three never disagree on it.
 */

/** The document's version: a reader of `input-formats.json` checks it. */
const INPUT_FORMATS_SCHEMA = 1;

/**
 * Container signatures: bytes at the start of one file (at any of
 * `offsets`), and the layout and container they make it. HDF5's signature
 * sits at 0, or after a user block at any power of two from 512 (the HDF5
 * file format specification); the offsets are every such place within the
 * HDF5 reader's first read of a file (`HEAD_BYTES`, 512 KiB), where
 * `formats/hdf5/superblock.js` looks for it by the same rule before it
 * searches further, so a file is told by its content wherever its head can
 * tell it. A user block longer than that is told by the file's name.
 */
const SIGNATURES = Object.freeze([
  Object.freeze({ offsets: Object.freeze([0, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144]), hex: '894844460d0a1a0a', layout: 'file', container: 'hdf5' }),
  Object.freeze({ offsets: Object.freeze([0]), hex: '504b0304', layout: 'zip', container: 'zarr' }),
  // An empty archive is its end record alone.
  Object.freeze({ offsets: Object.freeze([0]), hex: '504b0506', layout: 'zip', container: 'zarr' }),
]);

/**
 * The files that make a folder (or the folder inside a ZIP archive) one
 * format's, by format id: any one of them, at the folder's root or below
 * it. Formats are tried in registry order, so an earlier format's markers
 * win (a Cell Ranger `outs/` folder also holds a MatrixMarket folder). A
 * Xenium folder is told by its experiment file: Cell Ranger names its matrix
 * otherwise, and a folder of the matrix alone holds no places of the cells.
 */
const FOLDER_MARKERS = Object.freeze({
  zarr: Object.freeze(['.zarray', '.zattrs', '.zgroup', '.zmetadata', 'zarr.json']),
  'xenium-outs': Object.freeze(['experiment.xenium']),
  'tenx-outs': Object.freeze(['filtered_feature_bc_matrix.h5', 'sample_filtered_feature_bc_matrix.h5', 'filtered_gene_bc_matrices_h5.h5', 'filtered_feature_cell_matrix.h5']),
});

/** What Cell Ranger names the matrix of every droplet of a capture, preferred first: a sample's own of a pooled capture, then its capture's. */
export const RAW_DROPLETS_FILES = Object.freeze(['sample_raw_feature_bc_matrix.h5', 'raw_feature_bc_matrix.h5', 'raw_gene_bc_matrices_h5.h5']);

/**
 * Whether a file's name says it holds every droplet of a capture: Cell
 * Ranger's name, or a sample's before it (`S1_raw_feature_bc_matrix.h5`).
 *
 * @param {string} name - Its name or path
 */
export function isRawDropletsFile(name) {
  return RAW_DROPLETS_FILES.some(raw => name === raw || (name.endsWith(raw) && '/_.-'.includes(name.at(-raw.length - 1))));
}

/**
 * Folder formats known by the name of a file they hold: regular expressions
 * a file's name matches, compared without case, written in the syntax
 * JavaScript, Python (`re`) and R (PCRE) share. A MatrixMarket matrix is a
 * `.mtx` file whatever its producer named it (`matrix.mtx.gz`, kb-python's
 * `cells_x_genes.mtx`, GEO's `GSM123_matrix.mtx.gz` and
 * `GSE158055_covid19_counts.mtx.gz`), or a sci-RNA-seq3 matrix of the Cao
 * and Shendure labs, MatrixMarket under a `.txt` name
 * (`GSE119945_gene_count.txt.gz`). A folder on this computer and a listing
 * on a host are told by these same names (`isFolderMarkerName`); which lists
 * go with a matrix is the transcoder's to find (`matrix-market-files.js`),
 * and a matrix without them is refused saying which are missing. Tried
 * after the format's markers, in registry order.
 */
const FOLDER_MARKER_PATTERNS = Object.freeze({
  mtx: Object.freeze(['^.+\\.mtx(\\.gz|\\.bz2|\\.xz)?$', '^.*gene_count(\\.[^.]+)?\\.txt(\\.gz|\\.bz2|\\.xz)?$']),
});

/** `FOLDER_MARKER_PATTERNS` compiled, by format id. */
const FOLDER_MARKER_EXPRESSIONS = new Map(Object.entries(FOLDER_MARKER_PATTERNS)
  .map(([id, patterns]) => [id, patterns.map(pattern => new RegExp(pattern, 'i'))]));

/** @type {ReadonlyArray<Readonly<InputFormat>>} */
export const INPUT_FORMATS = Object.freeze([
  Object.freeze({
    id: 'h5ad',
    label: 'AnnData (.h5ad)',
    ecosystem: 'python',
    access: 'ranges',
    container: 'hdf5',
    names: Object.freeze({ file: Object.freeze(['.h5ad']) }),
    writeAgain: "Save it again with anndata (adata.write_h5ad(new_path), or compression='gzip'), or serve it with \"cellucid serve\", then open the new file.",
  }),
  Object.freeze({
    id: 'zarr',
    label: 'AnnData Zarr',
    ecosystem: 'any',
    access: 'ranges',
    container: 'zarr',
    names: Object.freeze({
      zip: Object.freeze(['.zarr.zip', '.zip']),
      folder: Object.freeze(['.zarr']),
    }),
    writeAgain: 'Write it again with anndata (adata.write_zarr(new_path)), or serve it with "cellucid serve", then open the new store.',
  }),
  Object.freeze({
    id: 'loom',
    label: 'Loom (.loom)',
    ecosystem: 'any',
    access: 'ranges',
    container: 'hdf5',
    names: Object.freeze({ file: Object.freeze(['.loom']) }),
    writeAgain: 'Write it again with loompy (loompy.create), or read it with scanpy (sc.read_loom(path)) and save it with adata.write_h5ad(new_path), then open the new file.',
  }),
  Object.freeze({
    id: 'tenx-h5',
    label: '10x Cell Ranger HDF5 (.h5)',
    ecosystem: 'any',
    access: 'ranges',
    container: 'hdf5',
    names: Object.freeze({ file: Object.freeze(['.h5']) }),
    writeAgain: 'Read it with scanpy (sc.read_10x_h5(path)) or Seurat (Read10X_h5(path)) and save it as .h5ad or with cellucid_prepare(), then open the new file.',
  }),
  Object.freeze({
    id: 'xenium-outs',
    label: 'Xenium output folder',
    ecosystem: 'any',
    access: 'ranges',
    container: 'hdf5',
    names: Object.freeze({ folder: Object.freeze([]) }),
    writeAgain: 'Read it with spatialdata-io (spatialdata_io.xenium(folder)) or Seurat (LoadXenium(folder)) and save its table as .h5ad or with cellucid_prepare(), then open the new file.',
  }),
  Object.freeze({
    id: 'tenx-outs',
    label: 'Cell Ranger outs/ folder',
    ecosystem: 'any',
    access: 'ranges',
    container: 'hdf5',
    names: Object.freeze({ folder: Object.freeze([]) }),
    writeAgain: 'Read filtered_feature_bc_matrix.h5 with scanpy (sc.read_10x_h5(path)) or Seurat (Read10X_h5(path)) and save it as .h5ad or with cellucid_prepare(), then open the new file.',
  }),
  Object.freeze({
    id: 'h5mu',
    label: 'MuData (.h5mu)',
    ecosystem: 'python',
    access: 'ranges',
    container: 'hdf5',
    names: Object.freeze({ file: Object.freeze(['.h5mu']) }),
    writeAgain: 'Write it again with mudata (mdata.write(new_path)), or serve it with "cellucid serve", then open the new file.',
  }),
  Object.freeze({
    id: 'mudata-zarr',
    label: 'MuData Zarr',
    ecosystem: 'any',
    access: 'ranges',
    container: 'zarr',
    names: Object.freeze({ zip: Object.freeze([]), folder: Object.freeze([]) }),
    writeAgain: 'Write it again with mudata (mdata.write_zarr(new_path)) or cellucid_prepare(), then open the new store.',
  }),
  Object.freeze({
    id: 'spatialdata',
    label: 'SpatialData Zarr',
    ecosystem: 'python',
    access: 'ranges',
    container: 'zarr',
    names: Object.freeze({ zip: Object.freeze([]), folder: Object.freeze([]) }),
    writeAgain: 'Write it again with spatialdata (sdata.write(new_path)), or its table alone (sdata.tables[name].write_h5ad(new_path)), then open the new one.',
  }),
  Object.freeze({
    id: 'rds',
    label: 'R object (.rds)',
    ecosystem: 'r',
    access: 'stream',
    container: 'rds',
    // GEO gzips supplementary files: an `.rds.gz` is `saveRDS()`'s gzip
    // stream gzipped again (or a plain one gzipped once); the content says
    // which (`formats/rds/stream.js`).
    names: Object.freeze({ file: Object.freeze(['.rds.gz', '.rds']) }),
    writeAgain: 'In R, read it (obj <- readRDS(path)) and save it again with saveRDS(obj, new_path), or write it once with cellucid::cellucid_prepare(new_path, data = obj, dataset_id = "my-data", dataset_name = "My data"), then open the new file.',
  }),
  Object.freeze({
    id: 'rda',
    label: 'R data (.rda, .RData)',
    ecosystem: 'r',
    access: 'stream',
    container: 'rds',
    // `.Robj` is what Seurat's first tutorials called the file `save()` writes (Tabula Muris, the Human Cell Atlas).
    names: Object.freeze({ file: Object.freeze(['.rdata.gz', '.robj.gz', '.rda.gz', '.rdata', '.robj', '.rda']) }),
    writeAgain: 'In R, load it (load(path)) and save the object to open with saveRDS(obj, new_path), then open the new file.',
  }),
  Object.freeze({
    id: 'h5seurat',
    label: 'h5Seurat (.h5Seurat)',
    ecosystem: 'r',
    access: 'ranges',
    container: 'hdf5',
    names: Object.freeze({ file: Object.freeze(['.h5seurat']) }),
    writeAgain: 'In R, read it with SeuratDisk::LoadH5Seurat(path) and save it with saveRDS(obj, new_path), then open the new file.',
    refusal: 'This is an h5Seurat file (SeuratDisk), which Cellucid does not open. In R, read it with ' +
      'seu <- SeuratDisk::LoadH5Seurat(path) and save it with saveRDS(seu, "object.rds"), then open the .rds, ' +
      'or show it with cellucid::cellucid_view(seu).',
  }),
  Object.freeze({
    id: 'mtx',
    label: 'MatrixMarket folder',
    ecosystem: 'any',
    access: 'stream',
    container: 'text',
    names: Object.freeze({ folder: Object.freeze([]) }),
    writeAgain: 'Read it with scanpy (sc.read_10x_mtx(folder)) or Seurat (Read10X(folder)), add an embedding, and save it as .h5ad or with cellucid_prepare(), then open the new file.',
  }),
]);

/** The file that makes a folder a dataset catalog; `sources/anndata-catalog.js` reads it. */
export const CATALOG_FILENAME = 'datasets.json';

/**
 * Cellucid's own files: not datasets, so no entry point opens them as one.
 * Each is named by its endings and says, in one sentence (`said`), what it
 * is and where it goes. The web app takes a library file dropped or chosen
 * in Open… › File… to My datasets' Import (`app/library/library-file.js`)
 * and loads a session file dropped or chosen there as the Session's Open… › Open a
 * session file… does, its dataset opened with it; Python
 * (`cellucid serve`) and R say the sentence when given one to serve.
 *
 * @typedef {Object} CellucidFile
 * @property {'library'|'session'} id
 * @property {string} label
 * @property {ReadonlyArray<string>} names - lower-case name endings
 * @property {string} said
 */

/** @type {ReadonlyArray<Readonly<CellucidFile>>} */
export const CELLUCID_FILES = Object.freeze([
  Object.freeze({
    id: 'library',
    label: 'Cellucid library file',
    names: Object.freeze(['.cellucid-library']),
    said: 'This is a Cellucid library file: datasets of My datasets and their saved states, exported by the Cellucid web app. '
      + `It is not a dataset: import it in the web app with ${placePath(PLACES.session, PLACES.openData, PLACES.myDatasets)} › All… › Import….`,
  }),
  Object.freeze({
    id: 'session',
    label: 'Cellucid session file',
    names: Object.freeze(['.cellucid-session']),
    said: 'This is a Cellucid session file: the history of one dataset, not a dataset. '
      + `Open it in the web app: drop it on the page, choose it with ${placePath(PLACES.state, PLACES.sessionFile)} › Open… › Open a session file…, or name its address in a link (?session=); its dataset opens with it. `
      + 'In Python read it with cellucid.read_session(), in R with cellucid_read_session().',
  }),
]);

/**
 * Which of Cellucid's own files a name is (`CELLUCID_FILES`), or null.
 *
 * @param {string} name
 * @returns {Readonly<CellucidFile>|null}
 */
export function cellucidFileOfName(name) {
  const lower = String(name).toLowerCase();
  return CELLUCID_FILES.find(file => file.names.some(ending => lower.endsWith(ending))) ?? null;
}

const BY_ID = new Map(INPUT_FORMATS.map(format => [format.id, format]));
const LAYOUTS = Object.freeze(['file', 'zip', 'folder']);

/**
 * One format by its id.
 *
 * @param {string} id
 * @returns {Readonly<InputFormat>}
 */
export function inputFormat(id) {
  const format = BY_ID.get(id);
  if (format === undefined) throw new ContractError('input-format-unknown', `Unknown input format '${String(id)}'.`);
  return format;
}

/**
 * Whether `id` is a format id this viewer reads.
 *
 * @param {unknown} id
 * @returns {boolean}
 */
export function isInputFormatId(id) {
  return typeof id === 'string' && BY_ID.has(id);
}

/** The formats a save writes into where they stand, each as a folder of this computer: an AnnData's root is the store's. */
const WRITTEN_IN_PLACE = Object.freeze(['zarr', 'mudata-zarr']);

/** Whether a save may write into a store of format `id` as it stands. */
export const isWrittenInPlace = id => WRITTEN_IN_PLACE.includes(id);

/**
 * The layouts a format arrives in.
 *
 * @param {string} id
 * @returns {InputLayout[]}
 */
export function layoutsOf(id) {
  const { names } = inputFormat(id);
  return LAYOUTS.filter(layout => Object.hasOwn(names, layout));
}

/**
 * The longest name ending of `layouts` that `name` ends with, and its
 * format, or null.
 */
function matchName(name, layouts) {
  const lower = String(name).toLowerCase();
  let best = null;
  for (const format of INPUT_FORMATS) {
    for (const layout of layouts) {
      for (const ending of format.names[layout] ?? []) {
        if (lower.endsWith(ending) && (best === null || ending.length > best.ending.length)) {
          best = { format, layout, ending };
        }
      }
    }
  }
  return best;
}

/**
 * What one file's name says it is: its format and layout (`file` or `zip`),
 * a compressed copy's with its `compression` (`compressedFormatOfName`), or
 * null for a name no format has.
 *
 * @param {string} name
 * @returns {Readonly<{format: string, layout: InputLayout, compression?: 'gzip'}>|null}
 */
export function fileFormatOfName(name) {
  const match = matchName(name, ['file', 'zip']);
  return match === null ? compressedFormatOfName(name) : Object.freeze({ format: match.format.id, layout: match.layout });
}

/** What a session file's name says it is, where a link may name one (`linkedFormatOfName`): no dataset format. */
export const SESSION_FILE_FORMAT = Object.freeze({ format: 'cellucid-session', layout: 'file' });

/**
 * What a file a link names is by its name: a dataset (`fileFormatOfName`), a
 * session file (`SESSION_FILE_FORMAT`), or null. A provider says where the
 * file is and what it is; whether a link of its kind opens it is asked of
 * whoever opens it (`link-source.js`).
 *
 * @param {string} name
 * @returns {ReturnType<typeof fileFormatOfName>}
 */
export function linkedFormatOfName(name) {
  return fileFormatOfName(name) ?? (cellucidFileOfName(name)?.id === 'session' ? SESSION_FILE_FORMAT : null);
}

/**
 * Whether a folder's own name (a link's last path segment, `atlas.zarr`)
 * names a store folder.
 *
 * @param {string} name
 * @returns {Readonly<{format: string, layout: 'folder'}>|null}
 */
export function folderFormatOfName(name) {
  const trimmed = String(name).replace(/\/+$/, '');
  const match = matchName(trimmed, ['folder']);
  return match === null ? null : Object.freeze({ format: match.format.id, layout: 'folder' });
}

/**
 * The store folder a path inside one names (`a/atlas.zarr/obs/.zattrs`,
 * `a/atlas.zarr/.zmetadata` → `a/atlas.zarr`): the path up to its first
 * segment that names a store folder (`folderFormatOfName`), when more
 * follows it; else null. A link copied from a host's file browser while
 * looking inside a store is the store.
 *
 * @param {string} path - Slash-separated, decoded or not
 * @returns {string|null}
 */
export function storeFolderOfPath(path) {
  const segments = String(path).split('/');
  const at = segments.findIndex(segment => segment !== '' && folderFormatOfName(segment) !== null);
  if (at < 0 || segments.slice(at + 1).every(segment => segment === '')) return null;
  return segments.slice(0, at + 1).join('/');
}

/**
 * Whether a file's name is the name of a file read in parts with `.gz`
 * added (an `.h5ad.gz`, as GEO ships many): a compressed copy, its format,
 * layout and `compression`. A gzip stream has no index, so a compressed
 * copy cannot be read in place: it is read once from its start,
 * decompressed as it arrives into this browser's storage, and read in parts
 * from there (`data/whole-download.js`). A format read as one stream names
 * its compressed endings itself (`.rds.gz`: its reader takes the
 * compression off by content).
 *
 * @param {string} name
 * @returns {Readonly<{format: string, layout: InputLayout, compression: 'gzip'}>|null}
 */
export function compressedFormatOfName(name) {
  const text = String(name);
  if (!/\.gz$/i.test(text)) return null;
  const match = matchName(text.slice(0, -3), ['file', 'zip']);
  if (match === null || match.format.access !== 'ranges') return null;
  return Object.freeze({ format: match.format.id, layout: match.layout, compression: 'gzip' });
}

/**
 * A dataset's name when it does not state one: its file or folder name
 * without its format's ending (`atlas.zarr.zip` is "atlas"); the name as it
 * is when nothing would be left.
 *
 * @param {string} name
 * @returns {string}
 */
export function titleOfName(name) {
  const plain = String(name).replace(/\/+$/, '');
  // A compressed copy is named by the file it is a copy of.
  const text = matchName(plain, LAYOUTS) === null && compressedFormatOfName(plain) !== null ? plain.slice(0, -3) : plain;
  const match = matchName(text, LAYOUTS);
  if (match === null) return text;
  const title = text.slice(0, text.length - match.ending.length);
  return title.length > 0 ? title : text;
}

/**
 * Eight hexadecimal digits naming what a dataset holds, from facts every
 * opening reads: its cell and gene counts and its gene names (the var
 * index), each name by its length and UTF-16 code units (FNV-1a, then
 * MurmurHash3's `fmix32`).
 *
 * @param {{nObs: number, nVars: number, varNames: ArrayLike<string>}} structure
 * @returns {string}
 */
function structureDigestOf({ nObs, nVars, varNames }) {
  if (!Number.isSafeInteger(nObs) || nObs < 0 || !Number.isSafeInteger(nVars) || nVars < 0 || varNames?.length !== nVars) {
    throw new ContractError('dataset-structure', 'A dataset structure is its cell and gene counts and one name per gene.');
  }
  let h = 0x811c9dc5;
  const add = word => {
    h = Math.imul(h ^ (word & 0xffff), 0x01000193);
    h = Math.imul(h ^ (word >>> 16), 0x01000193);
  };
  add(nObs % 0x100000000);
  add(Math.floor(nObs / 0x100000000));
  add(nVars % 0x100000000);
  add(Math.floor(nVars / 0x100000000));
  for (let gene = 0; gene < nVars; gene++) {
    const name = String(varNames[gene]);
    add(name.length);
    for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  }
  return fmix32(h).toString(16).padStart(8, '0');
}

/**
 * The id of a dataset that states none (`uns['cellucid']['id']`), as every
 * session and community annotation saved on it records it:
 * `<format>_<name>_<structure>`, its format, its file or folder name and
 * eight hexadecimal digits of its cell and gene counts and gene names. Two
 * files of the same name holding other data are two datasets; the same data
 * written again (an obs column added) keeps its id. The id names the
 * dataset, never its version: what is kept of a file is filed under its size
 * and modification time beside it (`anndata/open.js`).
 *
 * @param {string} format
 * @param {string} name - Its file or folder name
 * @param {{nObs: number, nVars: number, varNames: ArrayLike<string>}} structure -
 *   `nObs`: the cells of the file (every cell, whichever are open)
 * @returns {string}
 */
export function defaultDatasetIdOf(format, name, structure) {
  return `${inputFormat(format).id}_${titleOfName(name)}_${structureDigestOf(structure)}`;
}

/**
 * The name endings of one layout, every format's, longest first within a
 * format (`file`: `.h5ad`).
 *
 * @param {InputLayout} layout
 * @returns {string[]}
 */
function namesOfLayout(layout) {
  return INPUT_FORMATS.flatMap(format => format.names[layout] ?? []);
}

const LAYOUT_NOUNS = Object.freeze({ file: 'file', folder: 'folder', zip: 'archive' });

/**
 * A format's endings in one layout, as a message names them: every ending
 * that stands alone (`standsAlone`: `.rds`, never the compressed copy's
 * `.rds.gz`), shortest first, joined by `/` (`.rda/.robj/.rdata`), leaving out one
 * another ends with (`.zip` of `.zarr.zip`); the first ending when none
 * stands alone. cellucid-python `_anndata_files.openable_files_text` and
 * cellucid-r `.openable_files_text()` apply the same rule.
 *
 * @param {ReadonlyArray<string>} names
 * @returns {string}
 */
function phraseEndings(names) {
  const alone = names.filter(standsAlone);
  if (alone.length === 0) return names[0];
  const kept = alone.filter(ending => !alone.some(other => other !== ending && other.endsWith(ending)));
  return kept.sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)).join('/');
}

/**
 * What can be opened, as a message names it: one phrase per format and
 * layout, by its usual name endings (`.h5ad file`, `.rda/.robj/.rdata file`,
 * `.zarr folder`, `.zarr.zip archive`), or by its label for a folder known by its files
 * (`Cell Ranger outs/ folder`). A format known only by its content (MuData
 * Zarr, in a Zarr store's names) adds none, and a format with a `refusal`
 * (h5Seurat) none either.
 *
 * @returns {string[]}
 */
export function openableNamePhrases() {
  const phrases = [];
  for (const layout of ['file', 'folder', 'zip']) {
    for (const format of INPUT_FORMATS) {
      // Recognized only to be refused (h5Seurat): not something that opens.
      if (format.refusal !== undefined) continue;
      const names = format.names[layout];
      if (names === undefined) continue;
      if (names.length > 0) phrases.push(`${phraseEndings(names)} ${LAYOUT_NOUNS[layout]}`);
      // A folder known by the files it holds, not by its name.
      else if (layout === 'folder' && (FOLDER_MARKERS[format.id] !== undefined || FOLDER_MARKER_PATTERNS[format.id] !== undefined)) phrases.push(format.label);
    }
  }
  return phrases;
}

/**
 * What can be opened in some layouts, as one phrase of a message, each with
 * its article: "an .h5ad file, a .loom file, … or a .zarr.zip archive"
 * (`openableNamePhrases`, so every message names what the registry
 * opens, never a list written by hand).
 *
 * @param {{layouts?: ReadonlyArray<'file'|'folder'|'zip'>, conjunction?: string}} [options]
 * @returns {string}
 */
export function openableNamesText({ layouts = ['file', 'folder', 'zip'], conjunction = 'or' } = {}) {
  const nouns = new Set(layouts.map(layout => LAYOUT_NOUNS[layout]));
  const phrases = openableNamePhrases()
    .filter(phrase => nouns.has(phrase.slice(phrase.lastIndexOf(' ') + 1)))
    // "an" before a name read letter by letter (.h5ad, .rds) or a vowel.
    .map(phrase => `${/^\.(h5|r|[aeiou])/i.test(phrase) ? 'an' : 'a'} ${phrase}`);
  return phrases.length < 2 ? phrases.join('') : `${phrases.slice(0, -1).join(', ')} ${conjunction} ${phrases.at(-1)}`;
}

/**
 * Whether a name says of its archive that it is a format's own (`.zarr.zip`);
 * `.zip` alone says only that it may be one.
 *
 * @param {string} name
 * @returns {boolean}
 */
export function namesFormatArchive(name) {
  const match = matchName(name, ['zip']);
  return match !== null && match.ending !== '.zip';
}

/** How a table of patients or samples is used, which is no dataset. */
const ADD_AS_FACTS = `To add facts about donors or samples, open their dataset and press "Add facts from a table…" in ${placePath(PLACES.analysis)} › Samples`;

/**
 * What makes a table of counts a file that opens, by the function of scanpy
 * that reads one of its name.
 *
 * @param {string} name
 * @param {string} [which] - `one` of several
 * @returns {string}
 */
export function countsAsH5ad(name, which = 'it') {
  const reader = /\.csv(\.gz)?$/i.test(name) ? 'sc.read_csv' : 'sc.read_text';
  return `If ${which} holds counts, ${reader}(path).write_h5ad(new_path) in Python makes the .h5ad to open (${reader}(path).T when its rows are genes).`;
}

/** What to do with a table, and with several, by the name's ending. */
const tableStep = ending => ({
  brief: 'A table, not a dataset',
  one: `It is a table. ${ADD_AS_FACTS}. ${countsAsH5ad(ending)}`,
  several: `They are tables. ${countsAsH5ad(ending, 'one')}`,
});

/**
 * Files people are handed that open once something is done to them: by
 * their names' endings, what to do with one, and with several of a folder
 * or an archive; `brief`: what one is, in the few words of an opening's card
 * (`refusals-in-brief.js`).
 *
 * @type {ReadonlyArray<{ending: RegExp, brief: string, one: string, several: string}>}
 */
const STEPS_BEFORE_OPENING = Object.freeze([
  {
    ending: /\.(tar|tar\.gz|tgz|tar\.bz2|tar\.xz|7z|rar)$/i,
    brief: 'An archive: unpack it first',
    one: 'It is an archive: unpack it, then open the file it holds, or the folder with Folder….',
    several: 'They are archives: unpack one, then open the file it holds, or the folder with Folder….',
  },
  {
    ending: /\.mtx(\.gz)?$/i,
    brief: 'A matrix without its lists',
    one: 'A matrix opens with the lists of its genes and cells: put the three files in one folder and choose Folder….',
    several: 'A matrix opens with the lists of its genes and cells: put the three files in one folder and choose Folder….',
  },
  {
    ending: /\.xls[xmb]?$/i,
    brief: 'A spreadsheet, not a dataset',
    one: `It is a spreadsheet. ${ADD_AS_FACTS}, then copy the rows in Excel and paste them there, or save the sheet as CSV.`,
    several: `They are spreadsheets. ${ADD_AS_FACTS}, then copy the rows of one in Excel and paste them there, or save the sheet as CSV.`,
  },
  { ending: /\.csv(\.gz)?$/i, ...tableStep('.csv') },
  { ending: /\.(tsv(\.gz)?|txt\.gz)$/i, ...tableStep('.tsv') },
  // A text may be anything: a table of counts, or a note.
  { ending: /\.txt$/i, brief: 'A text, not a dataset', one: countsAsH5ad('.txt'), several: countsAsH5ad('.txt', 'one') },
]);

/**
 * What to do first with a file no format's name names, when its own name
 * says: an archive (10x's and GEO's downloads), a matrix without its lists,
 * a table of counts. Null for any other name.
 *
 * @param {string} name
 * @returns {{step: string, brief: string}|null}
 */
export function stepBeforeOpening(name) {
  const found = STEPS_BEFORE_OPENING.find(({ ending }) => ending.test(name));
  return found === undefined ? null : { step: found.one, brief: found.brief };
}

/**
 * What to do first with a folder or an archive that is no dataset, when
 * what it holds says (`stepBeforeOpening`): the files a step is for, and the
 * step. Null when none of its files has one.
 *
 * @param {Iterable<string>} paths
 * @returns {{names: string[], step: string}|null}
 */
export function stepBeforeOpeningAny(paths) {
  const all = [...paths].map(path => path.slice(path.lastIndexOf('/') + 1)).filter(name => !name.startsWith('.'));
  for (const { ending, one, several } of STEPS_BEFORE_OPENING) {
    const names = all.filter(name => ending.test(name));
    if (names.length > 0) return { names, step: names.length === 1 ? one : several };
  }
  return null;
}

/** Whether a file may be a small table a person has beside a dataset, by its name: facts about its donors or samples. */
export function namesTable(name) {
  return /\.(csv|tsv|txt)(\.gz)?$/i.test(name);
}

/** Every single-file name ending (`file` and `zip` layouts). */
function fileEndings() {
  return INPUT_FORMATS.flatMap(format => ['file', 'zip'].flatMap(layout => format.names[layout] ?? []));
}

/**
 * Whether a name ending stands for its format on its own: one part
 * (`.h5ad`), or several whose last part is an ending of its own
 * (`.zarr.zip`, a `.zip`). A compressed copy's ending (`.rds.gz`: `.gz` is
 * no format's) does not.
 *
 * @param {string} ending
 * @returns {boolean}
 */
function standsAlone(ending) {
  const last = ending.slice(ending.lastIndexOf('.'));
  return last === ending || namesOfLayout('file').concat(namesOfLayout('zip')).includes(last);
}

/**
 * The `accept` list of the File… input: every single-file name ending, and
 * those of Cellucid's own files (`CELLUCID_FILES`), each in
 * the shortest form that names only its format. A two-part ending whose
 * last part is an ending of its own is offered by that part (`.zip` covers
 * `.zarr.zip`); one whose last part is not (`.rds.gz`) is offered whole,
 * never as its last part: a bare `.gz` would offer every gzip file. A
 * browser whose file dialog matches only last extensions may gray such a
 * file out; dropping it, or its link, opens it all the same, and a picked
 * file is checked by its whole name (`fileFormatOfName`).
 *
 * @returns {string}
 */
export function filePickerAccept() {
  const all = fileEndings();
  const endings = new Set();
  for (const ending of all) {
    const last = ending.slice(ending.lastIndexOf('.'));
    if (last === ending || all.includes(last)) endings.add(last);
    else endings.add(ending);
  }
  // Open… › File… takes them where they belong: a library file to My datasets' Import, a session file to the Session's.
  for (const { names } of CELLUCID_FILES) for (const ending of names) endings.add(ending);
  // Compressed copies of the files read in parts (`compressedFormatOfName`),
  // offered whole, as `.rds.gz` is: an `.h5ad.gz`, never a bare `.gz`.
  for (const format of INPUT_FORMATS) {
    if (format.access !== 'ranges' || format.refusal !== undefined) continue;
    for (const ending of format.names.file ?? []) endings.add(`${ending}.gz`);
  }
  return [...endings].join(',');
}

/**
 * Whether a list of paths (a picked or dropped folder's files, each
 * `<folder>/<path inside>`) is one format's folder: a folder's name names
 * one (`.zarr`), or it holds one of a format's marker files
 * (`FOLDER_MARKERS`) or a file whose name marks it (`isFolderMarkerName`),
 * formats tried in registry order.
 *
 * @param {Iterable<string>} paths
 * @returns {Readonly<{format: string, layout: 'folder'}>|null}
 */
export function folderFormatOfPaths(paths) {
  const split = [...paths].map(path => String(path).replace(/\\/g, '/').split('/'));
  for (const parts of split) {
    for (let index = 0; index < parts.length - 1; index++) {
      const named = folderFormatOfName(parts[index]);
      if (named !== null) return named;
    }
  }
  const leaves = new Set(split.map(parts => parts.at(-1)));
  for (const format of INPUT_FORMATS) {
    const markers = FOLDER_MARKERS[format.id];
    if (markers !== undefined && markers.some(marker => leaves.has(marker))) {
      return Object.freeze({ format: format.id, layout: 'folder' });
    }
    if ([...leaves].some(leaf => isFolderMarkerName(format.id, leaf))) {
      return Object.freeze({ format: format.id, layout: 'folder' });
    }
  }
  return null;
}

/** The formats of one file whose files side by side in a folder are the samples of a study: a matrix each, stored as arrays. */
const SAMPLE_FILE_FORMATS = Object.freeze(new Set(['h5ad', 'loom', 'tenx-h5']));
/** A file of a run that is not its matrix (`GSM7_molecule_info.h5`). */
const NOT_A_MATRIX = /(^|[^a-z])molecule_info[^a-z]/i;
/** A matrix of every droplet, not of the cells called. */
const RAW_MATRIX = /(^|[^a-z])(raw|unfiltered)[^a-z]/i;

/**
 * The samples of a folder that holds two or more files of one format that
 * opens as a file (`S1.h5ad` beside `S2.h5ad`; a GEO series'
 * `GSM…_filtered_feature_bc_matrix.h5`), or null. A matrix of every droplet
 * is a sample only where no other matrix is there. A folder that is a
 * format of its own (`folderFormatOfPaths`) is that format, whatever files
 * it holds; this is asked of the others.
 *
 * @param {Iterable<string>} paths
 * @returns {{format: string, paths: string[], rawOnly: string[]}|null} In the order of their names; `rawOnly`: the path the
 *   matrix of its cells would have, of each sample that has only one of every droplet
 */
export function sampleFilesOf(paths) {
  const byFormat = new Map();
  for (const path of paths) {
    const leaf = String(path).split('/').at(-1);
    const found = leaf.startsWith('.') || NOT_A_MATRIX.test(leaf) ? null : fileFormatOfName(leaf);
    if (found === null || found.layout !== 'file' || found.compression !== undefined || !SAMPLE_FILE_FORMATS.has(found.format)) continue;
    byFormat.set(found.format, [...(byFormat.get(found.format) ?? []), String(path)]);
  }
  if (byFormat.size !== 1) return null;
  const [[format, all]] = byFormat;
  all.sort((a, b) => (a < b ? -1 : 1));
  const raw = all.filter(path => RAW_MATRIX.test(path.split('/').at(-1)));
  if (raw.length === all.length) return all.length < 2 ? null : { format, paths: all, rawOnly: [] };
  const called = all.filter(path => !raw.includes(path));
  // The matrix of the cells is named `filtered` where the droplets' is `raw`, or says nothing of itself.
  const asCalled = path => [path.replace(/(raw|unfiltered)(?=[^/]*$)/i, 'filtered'), path.replace(/[_.-]?(raw|unfiltered)(?=[^/]*$)/i, '')];
  const saysFiltered = called.some(path => /filtered[^/]*$/i.test(path));
  const rawOnly = raw.map(asCalled).filter(names => !names.some(name => called.includes(name))).map(names => names[saysFiltered ? 0 : 1]);
  return called.length < 2 ? null : { format, paths: called, rawOnly };
}

/**
 * The files of a folder of format `format` that are none of its dataset and
 * open on their own: an `.h5ad` or an `.rds` beside a 10x matrix. A folder
 * that is a store is its own files. What a run writes of the same matrix is
 * no other dataset: Cell Ranger's `filtered_feature_bc_matrix.h5` beside the
 * folder of that name, its droplets' matrix, its molecules.
 *
 * @param {Iterable<string>} paths
 * @param {string|null} format
 * @returns {string[]} In the order of their paths
 */
export function filesBeside(paths, format) {
  if (format === null || inputFormat(format).container === 'zarr') return [];
  const all = [...paths].map(String);
  const own = new Set(folderMarkersOf(format));
  const folders = new Set(all.flatMap(path => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
  return all.filter(path => {
    const leaf = path.split('/').at(-1);
    const found = leaf.startsWith('.') || own.has(leaf) ? null : fileFormatOfName(leaf);
    if (found === null || found.layout !== 'file' || inputFormat(found.format).refusal !== undefined) return false;
    if (found.format !== 'tenx-h5') return true;
    // An `.h5` may be anything a run writes: one named as a matrix is one.
    return format !== 'xenium-outs' && /matrix/i.test(leaf) && !NOT_A_MATRIX.test(leaf) && !RAW_MATRIX.test(leaf) && !folders.has(path.replace(/\.h5$/i, ''));
  }).sort();
}

/**
 * Whether a file's name (or path: its last part is compared) marks a folder
 * of format `format` (`FOLDER_MARKER_PATTERNS`): for `mtx`, whether it is a
 * MatrixMarket matrix.
 *
 * @param {string} format
 * @param {string} name
 * @returns {boolean}
 */
export function isFolderMarkerName(format, name) {
  const leaf = String(name).replace(/\\/g, '/').split('/').at(-1);
  return (FOLDER_MARKER_EXPRESSIONS.get(format) ?? []).some(expression => expression.test(leaf));
}

/** The marker files of one format's folders (`zarr`: `.zgroup`, `zarr.json`, …). */
export function folderMarkersOf(format) {
  return FOLDER_MARKERS[format] ?? Object.freeze([]);
}

/**
 * How many leading bytes `layoutOfHead` needs.
 */
export const SIGNATURE_BYTES = Math.max(...SIGNATURES.map(item => Math.max(...item.offsets) + item.hex.length / 2));

/**
 * What a file's first bytes make it: its layout and container, or null when
 * they carry no signature (or are not at hand).
 *
 * @param {Uint8Array|null} head
 * @returns {Readonly<{layout: InputLayout, container: InputContainer}>|null}
 */
export function layoutOfHead(head) {
  if (!(head instanceof Uint8Array)) return null;
  for (const signature of SIGNATURES) {
    const length = signature.hex.length / 2;
    for (const offset of signature.offsets) {
      if (head.length < offset + length) continue;
      let matches = true;
      for (let index = 0; index < length && matches; index++) {
        matches = head[offset + index] === parseInt(signature.hex.slice(index * 2, index * 2 + 2), 16);
      }
      if (matches) return Object.freeze({ layout: signature.layout, container: signature.container });
    }
  }
  return null;
}

/**
 * Whether a remote file's first read is its head (`HEAD_BYTES`, read beside
 * the probe of its size): a container whose structure starts at byte 0
 * (HDF5) is; a ZIP archive, read from its end, is not, nor a compressed
 * copy (`compressedFormatOfName`), read whole.
 *
 * @param {Readonly<{format: string, layout: InputLayout}>|null} named
 * @returns {boolean}
 */
export function readsFromHead(named) {
  // A session file begins with what it says of itself.
  return named === SESSION_FILE_FORMAT || named !== null && named.layout === 'file' && named.compression === undefined && inputFormat(named.format).container === 'hdf5';
}

/**
 * The registry as plain data: what `tests/fixtures/input-formats.json`
 * holds, and what Python and R read.
 *
 * @returns {Object}
 */
function inputFormatsDocument() {
  return {
    schema: INPUT_FORMATS_SCHEMA,
    signatures: SIGNATURES.map(item => ({ ...item, offsets: [...item.offsets] })),
    folderMarkers: Object.fromEntries(Object.entries(FOLDER_MARKERS).map(([key, value]) => [key, [...value]])),
    folderMarkerPatterns: Object.fromEntries(Object.entries(FOLDER_MARKER_PATTERNS).map(([key, value]) => [key, [...value]])),
    formats: INPUT_FORMATS.map(format => ({
      id: format.id,
      label: format.label,
      ecosystem: format.ecosystem,
      access: format.access,
      container: format.container,
      names: Object.fromEntries(Object.entries(format.names).map(([key, value]) => [key, [...value]])),
      ...(format.refusal === undefined ? {} : { refusal: format.refusal }),
    })),
    cellucidFiles: CELLUCID_FILES.map(file => ({ id: file.id, label: file.label, names: [...file.names], said: file.said })),
  };
}

/**
 * `inputFormatsDocument()` as the exact bytes of `input-formats.json`.
 *
 * @returns {string}
 */
export function inputFormatsJson() {
  return `${JSON.stringify(inputFormatsDocument(), null, 2)}\n`;
}
