/**
 * LocalUserDirDataSource - one dataset the user chose on their own
 * computer: a file (an `.h5ad`, a `.zarr.zip`, a `.loom`, an `.rds`, …) or a
 * folder (a `.zarr` store, a Cell Ranger `outs/` folder, a Xenium output folder, a SpatialData store, a MatrixMarket
 * folder), picked or dropped, in any input format of
 * `data/input-formats.js`. It is read in the browser by the AnnData reader, which
 * decides what it is from its content (`data/input-formats.js`); nothing is
 * uploaded anywhere.
 */

import {
  DataSourceError,
} from './data-source.js';
import { createAnnDataFileSource } from './anndata-file-source.js';
import { fileFormatOfName, filePickerAccept, folderFormatOfPaths, openableNamesText, sampleFilesOf, stepBeforeOpeningAny } from './input-formats.js';
import { cancelled, cancel } from '../utils/abort.js';
import { formatCountOf, formatNames } from '../utils/format-units.js';
import { byName } from '../utils/name-order.js';

/** The folders Cellucid opens, as a message names them: "a .zarr folder, a Cell Ranger outs/ folder or …". */
function folderKinds() {
  return openableNamesText({ layouts: ['folder'] });
}

/**
 * @typedef {import('./data-source.js').DatasetMetadata} DatasetMetadata
 */

/**
 * What to do with a folder that is no dataset, from what it holds: files
 * Cellucid opens on their own (a folder of `.h5ad` or `.loom` files), named,
 * the first three; files that open once something is done to them (tables,
 * archives); else what a folder or a file has to be. `brief`: the same in
 * the few words of the opening's card.
 *
 * @param {string[]} paths - As `pathsOf()` gives them
 * @returns {{next: string, brief: string}}
 */
function wayOnFrom(paths) {
  const names = paths
    .map(path => path.split('/').at(-1))
    .filter(name => !name.startsWith('.') && fileFormatOfName(name) !== null);
  if (names.length === 1) {
    return {
      next: `It holds one file Cellucid opens on its own (${names[0]}): open it with Open… › File…, or drop it on the page.`,
      brief: 'Open its file, not the folder',
    };
  }
  if (names.length > 1) {
    return {
      next: `It holds ${formatCountOf(names.length, 'file')} Cellucid opens one by one (${formatNames(names)}): open one with Open… › File…, or drop it on the page.`,
      brief: 'Open its files one by one',
    };
  }
  const first = stepBeforeOpeningAny(paths);
  return {
    next: first === null
      ? `Choose the folder that holds them, or one file with Open… › File…: ${openableNamesText({ layouts: ['file', 'zip'] })}.`
      : `It holds ${formatNames(first.names)}. ${first.step}`,
    brief: 'No dataset in the folder',
  };
}

/** Each file's path below the chosen folder's parent, in the order of their names: a folder input lists them as the disk holds them. */
function pathsOf(files) {
  return Array.from(files, file => (
    typeof file?.webkitRelativePath === 'string' && file.webkitRelativePath !== ''
      ? file.webkitRelativePath
      : String(file?.name ?? '')
  )).sort(byName.compare);
}

export class LocalUserDirDataSource {
  constructor() {
    /** @type {string|null} */
    this.datasetId = null;

    /** @type {string|null} The file's name, for display */
    this.directoryPath = null;

    /** @type {DatasetMetadata|null} */
    this._metadata = null;

    /**
     * The handle of the file or folder this dataset was read from, where the
     * browser gave one: a save into the folder writes through it, never
     * through a handle kept for the dataset's id, which a copy of the
     * dataset shares.
     * @type {FileSystemHandle|null}
     */
    this._openedHandle = null;

    /** @type {import('./anndata-file-source.js').AnnDataFileSource|null} */
    this._annDataSource = null;

    /**
     * Monotonic identity for user selections. Async work may publish state only
     * while the epoch it captured is still current.
     * @type {number}
     */
    this._selectionEpoch = 0;

    /**
     * Monotonic identity of committed working source state. Unlike the
     * selection epoch, rejected candidates do not advance this identity.
     * @type {number}
     */
    this._adoptionEpoch = 0;

    /**
     * Stops the file still being read for the newest selection.
     * @type {AbortController|null}
     */
    this._reading = null;

    this.type = 'local-user';
  }

  /** @private */
  _createSupersededSelectionError() {
    return cancelled('superseded',
      'This local data selection was superseded by a newer selection.'
    );
  }

  getType() {
    return this.type;
  }

  /**
   * An isolated local-file selection candidate: reading a file never mutates
   * the registered generation.
   *
   * @returns {LocalUserDirDataSource}
   */
  createSelectionCandidate() {
    return new LocalUserDirDataSource();
  }

  /**
   * The monotonic identity of the current local selection, so async work
   * that spans a replacement can be refused.
   * @returns {number}
   */
  getSelectionIdentity() {
    return this._selectionEpoch;
  }

  /**
   * The identity of the currently adopted working source.
   * @returns {number}
   */
  getAdoptionIdentity() {
    return this._adoptionEpoch;
  }

  /** @returns {Promise<boolean>} */
  async isAvailable() {
    return this._annDataSource === null ? false : this._annDataSource.isAvailable();
  }

  /**
   * The chosen file's name (for display).
   * @returns {string|null}
   */
  getPath() {
    return this.directoryPath;
  }

  /**
   * Read one chosen file as a candidate and adopt it only when it opened
   * completely; a superseded selection never publishes.
   * @private
   */
  async _adopt(candidateSource, load, describe, openedHandle) {
    const selectionEpoch = ++this._selectionEpoch;
    cancel(this._reading, 'superseded', 'A newer local selection replaced this one.');
    const reading = new AbortController();
    this._reading = reading;
    let adopted = false;
    try {
      await load(candidateSource, reading.signal);
      if (selectionEpoch !== this._selectionEpoch) throw this._createSupersededSelectionError();
      const metadata = await candidateSource.getMetadata(candidateSource.datasetId);
      if (selectionEpoch !== this._selectionEpoch) throw this._createSupersededSelectionError();

      // Commit only after the candidate is completely usable.
      this._cleanup();
      this._annDataSource = candidateSource;
      this.datasetId = candidateSource.datasetId;
      this.directoryPath = describe(candidateSource);
      this._metadata = metadata;
      this._openedHandle = openedHandle;
      this._adoptionEpoch += 1;
      adopted = true;
      return metadata;
    } catch (error) {
      if (selectionEpoch !== this._selectionEpoch) {
        throw this._createSupersededSelectionError();
      }
      throw error;
    } finally {
      if (this._reading === reading) this._reading = null;
      if (!adopted) candidateSource.clear();
    }
  }

  /**
   * Open one file: an `.h5ad` or a `.zarr.zip`, as its name says and its
   * content confirms. Its dataset id is the one it states
   * (`uns['cellucid']['id']`), else `<format>_<file name>_<structure>`
   * (`defaultDatasetIdOf`: two files of one name holding other data are
   * two datasets).
   * @param {File} file
   * @param {{handle?: FileSystemHandle|null}} [options] - `handle`: the file's, where the browser gave it
   * @returns {Promise<DatasetMetadata>}
   */
  async loadFromFile(file, { handle = null } = {}) {
    if (!file || typeof file.name !== 'string' || fileFormatOfName(file.name) === null) {
      throw new DataSourceError(
        `Not a file Cellucid opens. Expected a name ending in ${filePickerAccept().split(',').join(' or ')}.`,
        'local-file-not-openable',
        this.type
      );
    }
    return this._adopt(
      createAnnDataFileSource(),
      (source, signal) => source.loadFile(file, {
        signal,
        preferFileName: true,
      }),
      source => source.filename,
      handle
    );
  }

  /**
   * Open one store folder, chosen with a folder picker or dropped: every
   * file below it, each with its path inside the folder
   * (`webkitRelativePath`). Its dataset id is the one it states
   * (`uns['cellucid']['id']`), else `<format>_<folder name>_<structure>`
   * (`defaultDatasetIdOf`).
   * @param {FileList|File[]} files
   * @param {{handle?: FileSystemHandle|null}} [options] - `handle`: the folder's, where the browser gave it
   * @returns {Promise<DatasetMetadata>}
   */
  async loadFromFolder(files, { handle = null } = {}) {
    const paths = files ? pathsOf(files) : [];
    if (paths.length === 0 || (folderFormatOfPaths(paths) === null && sampleFilesOf(paths) === null)) {
      const { next, brief } = wayOnFrom(paths);
      throw new DataSourceError(
        `The chosen folder is not a folder Cellucid opens: it holds none of the files that make ${folderKinds()}. ${next}`,
        'local-folder-not-openable',
        this.type,
        { explained: true, brief }
      );
    }
    return this._adopt(
      createAnnDataFileSource(),
      (source, signal) => source.loadFolder(files, {
        signal,
        preferFileName: true,
      }),
      source => source.filename,
      handle
    );
  }

  /** @returns {Promise<DatasetMetadata[]>} */
  async listDatasets() {
    return this._metadata === null ? [] : [this._metadata];
  }

  /**
   * @param {string} datasetId
   * @returns {Promise<DatasetMetadata>}
   */
  async getMetadata(datasetId) {
    if (this._metadata === null) {
      throw new DataSourceError(
        'No file selected',
        'local-no-file',
        this.type
      );
    }
    if (datasetId !== this.datasetId) {
      throw new DataSourceError(
        `Dataset '${datasetId}' not found. Current dataset is '${this.datasetId}'.`,
        'local-no-such-dataset',
        this.type,
        { requestedId: datasetId, currentId: this.datasetId }
      );
    }
    return this._metadata;
  }

  /**
   * @param {string} datasetId
   * @returns {Promise<boolean>}
   */
  async hasDataset(datasetId) {
    return this.datasetId !== null && this.datasetId === datasetId;
  }

  /**
   * The anndata:// base URL of the adopted file.
   * @param {string} datasetId
   * @returns {string}
   */
  getBaseUrl(datasetId) {
    if (this._annDataSource === null || datasetId !== this.datasetId) {
      throw new DataSourceError(
        `Dataset '${String(datasetId)}' not found. Current dataset is '${this.datasetId}'.`,
        'local-no-such-dataset',
        this.type,
        { requestedId: datasetId, currentId: this.datasetId }
      );
    }
    return this._annDataSource.getBaseUrl(this.datasetId);
  }

  /**
   * The AnnData file source the adopted file is read from.
   * @returns {Object|null}
   */
  getAnnDataSource() {
    return this._annDataSource;
  }

  /**
   * The handle of the file or folder the adopted dataset was read from, or
   * null where the browser gave none (a file input).
   * @returns {FileSystemHandle|null}
   */
  getOpenedHandle() {
    return this._openedHandle;
  }

  /** @private */
  _cleanup() {
    this._annDataSource?.clear();
    this._annDataSource = null;
    this.datasetId = null;
    this.directoryPath = null;
    this._metadata = null;
    this._openedHandle = null;
  }

  /**
   * Clear the current selection, superseding any candidate still loading:
   * its read stops where it is.
   */
  clear() {
    this._selectionEpoch += 1;
    cancel(this._reading, 'closed', 'The local selection was cleared.');
    this._reading = null;
    this._cleanup();
    this._adoptionEpoch += 1;
  }

  /**
   * Retire a displaced registered local source through the same lifecycle
   * method used by connected transports.
   */
  disconnect() {
    this.clear();
  }

  /** A chosen file is immutable once read: there is nothing to refresh. */
  async refresh() {}
}

/**
 * Create a LocalUserDirDataSource instance
 * @returns {LocalUserDirDataSource}
 */
export function createLocalUserDirDataSource() {
  return new LocalUserDirDataSource();
}
