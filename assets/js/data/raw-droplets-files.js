/**
 * Which files hold every droplet of a capture, by their names: one file
 * (Cell Ranger's `raw_feature_bc_matrix.h5`, an `.h5ad` or a `.loom`), or a
 * MatrixMarket matrix with its two lists (`raw_feature_bc_matrix/`, the
 * `…_raw_…` triple of a GEO sample, STARsolo's `raw/`, kb-python's
 * `counts_unfiltered/`). A name only finds them: whether they are what it
 * says is told by their values where they are read (`anndata/droplets.js`).
 *
 * @module data/raw-droplets-files
 */

import { RAW_DROPLETS_FILES, fileFormatOfName, isFolderMarkerName, isRawDropletsFile, titleOfName } from './input-formats.js';
import { datasetsOf, matrixMarketFileSets, standingOf } from './matrix-market-files.js';

/**
 * The files of one capture's droplets on this computer.
 *
 * @typedef {Object} RawDroplets
 * @property {string} name - What they are called: the file's path, or its folder's where the matrix has no name of its own
 * @property {number} size - Their bytes
 * @property {boolean} ofSlide - Whether places of spots on a slide lie beside them (`spatial/tissue_positions.csv`)
 * @property {{file: File}|{files: Map<string, File>, rootName: string}} source - As a dataset is opened (`anndata/open.js`)
 */

/** A word of a path that says a matrix is not filtered to cells, and one that says it is, with what stands before and after it. */
const RAW_WORD = /(^|[/_.-])(?:raw|unfiltered)(?:[/_.-]|$)/i;
const FILTERED_WORD = /(^|[/_.-])filtered(?:[/_.-]|$)/i;
/** What Space Ranger names the places of a slide's spots, below the folder of its matrices. */
const SPOT_PLACES = /^(.*\/)?spatial\/tissue_positions(_list)?\.(csv|parquet)$/i;
/** A matrix its folder names, and where a folder of one genome lies in it (Cell Ranger 2). */
const UNNAMED_MATRIX = /^(.*\/)?(matrix|cells_x_genes|quants_mat|DGE|count_matrix)\.mtx(\.gz|\.bz2|\.xz)?$/i;
/** A matrix whose lists are named after it (kb-python, alevin-fry). */
const NAMES_ITS_LISTS = /(cells_x_genes|quants_mat)\.mtx(\.gz|\.bz2|\.xz)?$/i;
/** What STARsolo counts one capture by, each in a folder of its own. */
const COUNTED_BY = /(^|\/)(Gene|GeneFull[^/]*|SJ|Velocyto)\/(?=raw\/)/;
/** The text files of a matrix: what is no matrix by itself. */
const TEXT_FILE = /\.(tsv|csv|txt|mtx)(\.gz|\.bz2|\.xz)?$/i;

const folderOf = path => path.slice(0, path.lastIndexOf('/') + 1);
const without = (path, word) => path.replace(/(\.gz|\.bz2|\.xz)$/i, '').replace(word, '$1').toLowerCase();

/** The folder Cell Ranger writes the matrix of one of its files as three in, beside that file; the path of any other file as it is. */
const asFolder = path => (fileFormatOfName(path)?.format === 'tenx-h5' ? `${titleOfName(path).replace(/_h5$/i, '')}/` : path);

/** The folder of a capture's files: the one that holds `raw_feature_bc_matrix/`, or the matrix itself. */
export function captureFolder(path) {
  const folder = folderOf(path);
  const word = RAW_WORD.exec(folder) ?? FILTERED_WORD.exec(folder);
  return word === null ? folder : folderOf(folder.slice(0, word.index + word[1].length));
}

/** Whether the folder a capture's files lie in holds the places of a slide's spots. */
export function isSlideFolder(paths, base) {
  for (const path of paths) if (SPOT_PLACES.test(path) && (SPOT_PLACES.exec(path)?.[1] ?? '') === base) return true;
  return false;
}

/** The text matrices among some paths, each with the files that are read with it. */
function textMatrices(paths) {
  const { sets, problems } = matrixMarketFileSets(paths);
  const named = datasetsOf(sets, problems).map(({ matrix, matrices, features, cells }) => ({ matrix, paths: [...matrices.map(each => each.matrix), features, cells] }));
  const known = new Set(named.flatMap(each => each.paths));
  const others = paths.filter(path => isFolderMarkerName('mtx', path) && !known.has(path)).map(matrix => {
    // One without its lists is given alone, and refused where it is read.
    const stem = matrix.replace(/\.mtx(\.gz|\.bz2|\.xz)?$/i, '.');
    return { matrix, paths: NAMES_ITS_LISTS.test(matrix) ? paths.filter(path => path.startsWith(stem)) : [matrix] };
  });
  return [...named, ...others];
}

/** Of the text matrices of one capture counted several ways, the one its folder means. */
function onceEach(texts) {
  const byCapture = new Map();
  for (const each of texts) {
    const capture = each.matrix.replace(COUNTED_BY, '$1');
    const other = byCapture.get(capture);
    const standing = standingOf({ matrix: each.matrix, features: null, cells: null });
    if (other === undefined || standing < other.standing) byCapture.set(capture, { each, standing });
  }
  return [...byCapture.values()].map(({ each }) => each);
}

/** What a person calls a text matrix: its folder where it has no name of its own. */
const calledOf = matrix => (UNNAMED_MATRIX.test(matrix) && folderOf(matrix) !== '' ? folderOf(matrix).slice(0, -1) : matrix);

/**
 * The files of every droplet of the capture a filtered matrix is of, in the
 * folder opened; null where none lies there, or several may be it. Cell
 * Ranger writes both forms: its one file is taken before its three.
 *
 * @param {Iterable<string>} paths - Every file, by its path below the folder
 * @param {string} matrix - The path of the matrix opened
 * @returns {{name: string, paths: string[]}|null}
 */
export function rawDropletsBeside(paths, matrix) {
  const all = [...paths];
  const base = captureFolder(matrix);
  if (isSlideFolder(all, base)) return null;
  // A sample of a pooled capture (`cellranger multi`) is of the droplets of its run.
  const multi = /^(.*\/)?per_sample_outs\/[^/]+\/count\/$/.exec(base);
  const bases = [base, ...(multi === null ? [] : [`${multi[1] ?? ''}multi/count/`])];
  const has = new Set(all);
  const file = bases.flatMap(folder => RAW_DROPLETS_FILES.map(name => `${folder}${name}`)).find(path => path !== matrix && has.has(path));
  if (file !== undefined) return { name: file, paths: [file] };
  const filtered = without(asFolder(matrix), FILTERED_WORD);
  const texts = textMatrices(all).filter(each => each.matrix !== matrix && RAW_WORD.test(each.matrix) && each.paths.length > 1);
  const alike = each => {
    const raw = without(each.matrix, RAW_WORD);
    return filtered.endsWith('/') ? raw.startsWith(filtered) : raw === filtered;
  };
  const found = texts.filter(alike);
  const pooled = found.length > 0 || multi === null ? found : texts.filter(({ matrix: raw }) => raw.startsWith(`${bases[1]}raw_`));
  return pooled.length === 1 ? { name: calledOf(pooled[0].matrix), paths: pooled[0].paths } : null;
}

/**
 * The captures' droplets among some files a person picked: each file that is
 * a dataset by itself, and each text matrix with its lists. Of a folder,
 * only what its names say is raw, one form of each capture; where no name
 * says so, each text matrix that is not named as filtered.
 *
 * @param {Map<string, File>} files - By path
 * @param {{folder: boolean}} ask
 * @returns {RawDroplets[]}
 */
export function rawDropletsAmong(files, { folder }) {
  const paths = [...files.keys()];
  const texts = textMatrices(paths);
  const single = path => ({ matrix: path, paths: [path] });
  const alone = folder ? paths.filter(isRawDropletsFile).map(single) : paths.filter(path => !TEXT_FILE.test(path)).map(single);
  let taken = [...alone, ...texts];
  if (folder) {
    const raw = onceEach(texts.filter(({ matrix }) => RAW_WORD.test(matrix) && !alone.some(({ matrix: file }) => matrix.startsWith(asFolder(file)))));
    taken = alone.length + raw.length > 0 ? [...alone, ...raw] : texts.filter(({ matrix }) => !FILTERED_WORD.test(matrix));
  } else if (taken.length === 0) {
    // Lists without their matrix: refused where they are read.
    taken = [{ matrix: paths[0], paths }];
  }
  return taken.map(({ matrix, paths: own }) => {
    const held = new Map(own.map(path => [path, /** @type {File} */ (files.get(path))]));
    const text = TEXT_FILE.test(matrix);
    return {
      name: text ? calledOf(matrix) : matrix,
      size: [...held.values()].reduce((sum, file) => sum + file.size, 0),
      ofSlide: isSlideFolder(paths, captureFolder(matrix)),
      source: text ? { files: held, rootName: calledOf(matrix) } : { file: held.get(matrix) },
    };
  });
}

/**
 * The files an opening names as every droplet of its capture
 * (`anndata/open.js` `OpenedStore.rawDroplets`), of the source it opened;
 * null where they are no files of this computer.
 *
 * @param {{name: string, paths: string[]|null}} named
 * @param {{file?: Object, files?: Map<string, Object>}|null} source
 * @returns {RawDroplets|null}
 */
export function rawDropletsNamed({ name, paths }, source) {
  const files = source?.files instanceof Map ? new Map((paths ?? [...source.files.keys()]).map(path => [path, source.files.get(path)])) : null;
  const held = files === null ? [source?.file] : [...files.values()];
  if (typeof File === 'undefined' || !held.every(file => file instanceof File)) return null;
  const size = held.reduce((sum, file) => sum + /** @type {File} */ (file).size, 0);
  const [only] = /** @type {File[]} */ (held);
  return Object.freeze({
    name, size, ofSlide: false,
    source: files === null || (paths !== null && files.size === 1) ? { file: only } : { files: /** @type {Map<string, File>} */ (files), rootName: name },
  });
}
