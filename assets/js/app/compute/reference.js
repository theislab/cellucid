/**
 * References: datasets a computation maps onto, read beside the shown
 * dataset by readers of their own.
 *
 * A reference is named as `dataset.open` names a dataset (a sample, a
 * dataset of My datasets, a link, a path the page's host reads:
 * `findDatasetName`), and opened by the
 * same function per kind of name the page's opening uses (`readerSourceOf`,
 * made by `datasetNaming` in `app/ui/modules/dataset-open-action.js`), in a
 * reader of its own (`AnnDataReaderClient.open(…, {reference})`): every
 * format the app reads, refused in the page's words. It is never shown: it
 * touches nothing of the viewer, the state, the URL, the history's dataset
 * or the page's opening progress, and its bytes are listed in Transfers in
 * one entry of its own, "Reference: <title>", a file its host serves only
 * whole included (`TransferCounting`).
 *
 * A **lease** is one holder's hold on an open reference: the compute form
 * while its row names one, a run from its plan to its end. Holders of the
 * same reference (the same name, cells and modality) share one reader; the
 * last release closes it. A holder that stops waiting (its signal) leaves
 * the opening, and the opening stops when no holder waits for it, closing
 * the reader it had begun.
 *
 * **The page keeps the last reference a run mapped onto** (`keepLast`): a
 * holder of its own, one reference at a time, so a later mapping onto it
 * (an agent's next run, which holds no form) reads the same reader and what
 * the first made there, whatever its file's version lets its store keep
 * across openings. It lets go (`letGo`) when the dataset open changes
 * (`forDataset`), when another reference is opened, or when the person lets
 * it go; its reader is counted in the page's memory as every reference's is
 * (`connectMemoryWorker`, `reference`) and its Transfers entry stays open
 * while it is held.
 *
 * The person's part in an opening (the browser's leave to read a file of
 * this computer, the object of a file holding several, a sign-in) is the
 * opening run's: every wait on the person while the reference opens is
 * claimed by the action that asked (`utils/person-wait.js`
 * `claimWaitsOnPerson`), so its dispatch waits on the person, not on work.
 * In Firefox and Safari a file of this computer is read only once the
 * person picks it: the file picked is held for the tab (`hold`). A file its
 * host serves only whole is asked about, with its size, before its download
 * starts, by the asker the opening holder gives (`acquire`'s
 * `confirmWhole`: a run asks its agent's person as it asks about its
 * reads), never by the page's gate; once here whole, the reference reads
 * nothing more over the link (`Lease.whole`).
 *
 * @module compute/reference
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { findDatasetName } from '../actions/targets/datasets.js';
import { cellsToOpenRequestOf } from '../actions/targets/cells-to-open.js';
import { recipeId } from './recipe.js';
import { AnnDataReaderClient, referenceTransferKey } from '../../data/anndata-reader-client.js';
import { BaseAnnDataAdapter } from '../../data/base-anndata-adapter.js';
import { datasetIdOf, datasetNameOf, structureOf } from '../../data/anndata-file-source.js';
import { modalityNames } from '../../data/data-mapping-candidates.js';
import { getTransferLog } from '../../data/transfer-log.js';
import { uncheckedCopyOf } from '../../data/link-copy.js';
import { afterWholeFileOpened } from '../../data/whole-download.js';
import { releaseSourceAccessesOf } from '../../data/sources/access.js';
import { getProviderRegistry } from '../../data/sources/registry.js';
import { fileIdentityOf, persistsAcrossVisits } from '../../formats/io/identity.js';
import { deepFreeze } from '../../formats/zarr/json.js';
import { awaitWithSignal, cancelled, isCancellation, throwIfAborted } from '../../utils/abort.js';
import { claimWaitsOnPerson } from '../../utils/person-wait.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { PLACES } from '../../words/place-names.js';

/** The slots a description lists the stored keys of. */
const DESCRIBED_SLOTS = Object.freeze(['obs', 'var', 'obsm', 'varm', 'obsp', 'uns']);
/** The `uns` records whose parameters a description holds. */
const DESCRIBED_UNS = Object.freeze(['pca', 'neighbors', 'umap']);

/** What refuses the modality asked of a reference: the file has one feature space, or none of that name. */
const MODALITY_REFUSALS = new Set(['launch-default-modality-single', 'launch-default-modality-missing']);

/**
 * The cell subset request of `reference_cells`: every cell (null), a share
 * of them (at most 1), or a count; a uniform subsample, so its cells are a
 * prefix of the reference's priority order.
 *
 * @param {number|null} cells
 * @returns {Readonly<Object>}
 */
export function referenceCellsRequestOf(cells) {
  if (cells === null || cells === undefined) return Object.freeze({ mode: 'all' });
  if (typeof cells !== 'number' || !Number.isFinite(cells) || cells <= 0) {
    throw new ActionRefused('reference_cells is a count of the reference\'s cells, or a share of them above 0 and at most 1.', { code: 'reference-cells-count' });
  }
  const size = cells <= 1 ? { fraction: cells } : { count: Math.round(cells) };
  return cellsToOpenRequestOf({ ...size, method: 'uniform', seed: null, allocation: 'proportional' }, null);
}

/** A value as JSON holds it: typed arrays as arrays, big integers as numbers. */
function plain(value) {
  if (value === null || typeof value !== 'object') return typeof value === 'bigint' ? Number(value) : value;
  if (ArrayBuffer.isView(value)) return Array.from(/** @type {ArrayLike<unknown>} */ (/** @type {unknown} */ (value)), plain);
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plain(each)]));
}


/**
 * What names a reference's bytes: the SHA-256 of its file's identity when
 * that identity names its version (`persistsAcrossVisits`), else null.
 */
async function versionOf(identity) {
  return persistsAcrossVisits(identity) ? recipeId(fileIdentityOf(identity)) : null;
}

/**
 * The description of an open reference, read from its metadata only: what
 * the compute form's choices and refusals of a reference's options read.
 * `notes`: what its source said of a file it downloaded whole.
 */
async function describe({ title, client, adapter, opened, notes, signal }) {
  const mapping = adapter.getMappingCandidates();
  const modality = mapping.defaults?.modality ?? null;
  const keys = {};
  for (const slot of DESCRIBED_SLOTS) {
    keys[slot] = await client.storedKeys(slot, { signal, ...(modality !== null && slot !== 'obsp' ? { modality } : {}) });
  }
  const uns = {};
  for (const name of DESCRIBED_UNS) {
    uns[name] = plain(await client.readUns([name, 'params'], { signal, ...(modality === null ? {} : { modality }) }));
  }
  const subset = client.cellSubset;
  return deepFreeze({
    title,
    format: opened.format,
    layout: opened.layout,
    zarrVersion: opened.zarrVersion,
    nObs: client.nObs,
    nObsTotal: subset?.nObs ?? client.nObs,
    nVars: client.nVars,
    cellSubset: subset?.kept == null ? null : plain({ spec: subset.spec ?? null, nObs: subset.nObs, k: subset.kept.length }),
    cellucid: plain(adapter.getFileMetadata()),
    modality,
    modalities: modalityNames(mapping),
    fields: adapter.getObsFields().fields.map(field => ({
      key: field.key,
      kind: field.kind,
      categoryCount: field.kind === 'category' ? field.categoryCount ?? null : null,
      obsm: field.obsm ?? null,
    })),
    mapping: plain(mapping),
    keys,
    uns,
    notes: [...notes, ...opened.notes, ...client.notices],
  });
}

/**
 * @typedef {Object} Lease
 * @property {string} key - The reference's key (`resolve`)
 * @property {Readonly<{id: string, version: string|null, persists: boolean}>} identity
 * @property {string} digest - `recipeId(identity)`: what a recipe and an outcome name
 * @property {string} title
 * @property {Readonly<Object>} description
 * @property {BaseAnnDataAdapter} adapter
 * @property {AnnDataReaderClient} client
 * @property {() => Object|null} link
 * @property {boolean} whole - Its file is in this browser whole (downloaded, or kept from an earlier download): it
 *   reads nothing over the link
 * @property {boolean} byPath - A file named by its path, which the page's host reads (`kind: 'file'`): nothing of it is downloaded
 * @property {(cells: Uint32Array|null) => Promise<{digest: string|null, n: number}>} scopeOf
 * @property {() => void} release
 * @property {boolean} released
 */

/**
 * The page's references.
 *
 * @param {{
 *   samples: () => Promise<Array<{id: string, name: string}>>,
 *   mine: () => Promise<object[]>,
 *   linkProblem: (text: string) => string|null,
 *   atPath: (text: string) => Promise<import('../actions/targets/datasets.js').HostFile|null>,
 *   readerSourceOf: (resolved: object, options: Object) => Promise<Object>,
 *   makeClient?: () => AnnDataReaderClient,
 *   transfers?: import('../../data/transfer-log.js').TransferLog,
 *   publicFormOf?: (text: string) => string,
 * }} deps - `samples`, `mine`, `linkProblem`, `atPath` and `readerSourceOf` as
 *   `datasetNaming` makes them; `publicFormOf`: a link as it may be shown
 *   (`ProviderRegistry.publicFormOf`)
 */
export function createReferences({
  samples,
  mine,
  linkProblem,
  atPath,
  readerSourceOf,
  makeClient = () => new AnnDataReaderClient(),
  transfers = getTransferLog(),
  publicFormOf = text => getProviderRegistry().publicFormOf(text),
}) {
  /** Each reference open or opening, by key. */
  const references = new Map();
  /** The page's hold on the last reference a run mapped onto (`keepLast`): its lease and the dataset it was kept for. */
  let kept = null;
  /** The files the person picked for a dataset of My datasets, by its id (Firefox, Safari). */
  const picks = new Map();
  const changed = createListenerSet('the references');

  /**
   * The name `params` give, resolved, and the reference's key: where it is
   * (`sample:<id>`, `mine:<entry id>`, `link:<public form>`, `file:<the host's address of it>`) with the cells
   * and modality asked (two shares of one dataset are two readers).
   */
  async function resolve(params) {
    const name = params?.reference;
    if (typeof name !== 'string' || name.trim() === '') {
      throw new ActionRefused('reference names a dataset: a sample, a dataset of My datasets, a link, or, where "cellucid mcp" opened the viewer, a path.', { code: 'reference-unnamed' });
    }
    const { target: resolved } = await findDatasetName(name, { kind: params.reference_kind ?? 'any', samples, mine, linkProblem, atPath });
    const where = resolved.kind === 'sample' ? `sample:${resolved.sample.id}`
      : resolved.kind === 'my-datasets' ? `mine:${resolved.entry.id}`
        : resolved.kind === 'file' ? `file:${resolved.url}`
          : `link:${publicFormOf(resolved.value)}`;
    const cells = params.reference_cells ?? null;
    const modality = params.reference_modality ?? null;
    return { resolved, key: `${where}|cells:${cells ?? 'all'}|modality:${modality ?? 'auto'}` };
  }

  /** One holder of an open reference. */
  function holderOf(reference) {
    reference.holders += 1;
    const scopes = [];
    let released = false;
    const { open } = reference;
    return Object.freeze({
      key: reference.key,
      identity: open.identity,
      digest: open.digest,
      title: open.title,
      description: open.description,
      adapter: open.adapter,
      client: open.client,
      link: () => open.client.linkMeasurement(),
      whole: open.whole,
      byPath: open.byPath,
      async scopeOf(cells) {
        if (released) throw new Error('This hold on the reference was released.');
        const scope = await open.client.defineScope(cells);
        if (scope.digest !== null) scopes.push(scope.digest);
        return scope;
      },
      release() {
        if (released) return;
        released = true;
        if (scopes.length > 0 && !reference.closed) open.client.releaseScopes(scopes.splice(0)).catch(() => {});
        reference.holders -= 1;
        if (reference.holders === 0) close(reference);
      },
      get released() { return released; },
    });
  }

  /** Close a reference no one holds: its scopes, its reader, its Transfers entry, its source's accesses. */
  function close(reference, error = null) {
    if (reference.closed) return;
    reference.closed = true;
    if (references.get(reference.key) === reference) references.delete(reference.key);
    reference.controller.abort(cancelled('closed', 'No one holds the reference any more.'));
    const { adapter, client, source, entry } = reference.parts;
    if (adapter !== null) adapter.close();
    else client?.close();
    if (source !== null) releaseSourceAccessesOf(source);
    if (entry !== null) transfers.finish(entry, { error });
    if (reference.open !== null) changed.notify({ key: reference.key, state: 'closed' });
  }

  /** Open the reference `params` name, for `reference`'s holders. */
  async function opening(reference, resolved, params, { origin, choose, waitOnPerson, confirmWhole }) {
    const { signal } = reference.controller;
    const { parts } = reference;
    // Every wait on the person while it opens is the asking action's.
    const unclaim = claimWaitsOnPerson(() => waitOnPerson);
    try {
      const cellSubset = referenceCellsRequestOf(params.reference_cells ?? null);
      const picked = resolved.kind === 'my-datasets' ? picks.get(resolved.entry.id) ?? null : null;
      // Its Transfers entry is its own, begun before its source downloads a file whole (counted there).
      const begin = (transfer, title) => {
        if (parts.entry === null) parts.entry = transfers.begin({ ...transfer, key: referenceTransferKey(transfer.key), label: `Reference: ${title}` });
      };
      // A whole download's notice is the reference's, never the page's opening's.
      const downloadNotes = [];
      // Its whole download is asked about by its own asker, never by the page's gate (the page's opening's).
      const progress = { step() {}, notice: text => { if (typeof text === 'string' && text !== '') downloadNotes.push(text); }, confirmWhole: confirmWhole ?? (async () => {}) };
      const read = await readerSourceOf(resolved, {
        signal, origin, waitOnPerson, picked, progress, type: params.type ?? 'compute',
        counting: { begin, keyOf: referenceTransferKey },
      });
      // Stopped meanwhile: the reference was closed before it held the source's accesses.
      if (signal.aborted) releaseSourceAccessesOf(read.source);
      throwIfAborted(signal);
      parts.source = read.source;
      const title = read.title;
      if (read.transfer !== null) begin(read.transfer, title);
      const client = makeClient();
      parts.client = client;
      const asked = choose === null ? null : question => (waitOnPerson === null ? choose(question) : waitOnPerson(choose(question)));
      let opened;
      try {
        opened = await client.open(read.source, { expect: read.expect, fromLink: read.fromLink, choose: asked, reference: { cellSubset } });
      } catch (error) {
        throw typeof read.explain === 'function' && !isCancellation(error) ? await read.explain(error, signal) : error;
      }
      throwIfAborted(signal);
      void afterWholeFileOpened(read.resources ?? [], opened.conversion);
      const modality = params.reference_modality ?? null;
      // The launch defaults its server states (a served dataset's) read it as the page would; a modality asked wins.
      const adapter = new BaseAnnDataAdapter(client, { defaults: { ...(read.defaults ?? {}), ...(modality === null ? {} : { modality }) } });
      parts.adapter = adapter;
      try {
        await adapter.initialize({ firstView: false, signal });
      } catch (error) {
        // A modality the file does not have is the caller's to fix.
        if (modality !== null && MODALITY_REFUSALS.has(error?.code)) {
          throw new ActionRefused(`reference_modality: ${error.message}`, { code: 'reference-modality', type: params.type ?? 'compute' });
        }
        throw error;
      }
      throwIfAborted(signal);
      const id = await datasetIdOf(read, opened, { statedId: adapter.getFileMetadata().id, structure: () => structureOf(client) });
      const called = datasetNameOf({ datasetId: read.datasetId, name: title }, opened);
      const identity = Object.freeze({ id, version: await versionOf(client.identity), persists: persistsAcrossVisits(client.identity) });
      const digest = await recipeId(identity);
      const copy = uncheckedCopyOf(read.source);
      if (copy !== null) downloadNotes.push(`This browser's copy, not checked against ${copy.host}.`);
      const description = await describe({ title: called, client, adapter, opened, notes: downloadNotes, signal });
      throwIfAborted(signal);
      reference.open = { identity, digest, title: called, description, adapter, client, whole: read.source.file?.downloaded !== undefined, byPath: resolved.kind === 'file' };
      void read.keep?.({ title: read.title });
      changed.notify({ key: reference.key, state: 'open' });
    } finally {
      unclaim();
    }
  }

  /**
   * A holder of the reference `params` name: opened now, or the one open or
   * opening for the same key joined.
   *
   * @param {Object} params - `{reference, reference_kind?, reference_cells?, reference_modality?, type?}`;
   *   `type`: the action a refusal names
   * @param {{signal?: AbortSignal|null, origin?: string, choose?: Function|null,
   *   waitOnPerson?: (<T>(answer: Promise<T>) => Promise<T>)|null,
   *   confirmWhole?: (download: {name: string, url: string, bytes: number|null, why: string, signal: AbortSignal|null}) => Promise<void>}} [options] -
   *   `confirmWhole`: asked before a file its host serves only whole is downloaded, its size known (an opening this
   *   holder starts; one it joins asked its own); none asks nothing (the person's own)
   * @returns {Promise<Lease>}
   */
  async function acquire(params, { signal = null, origin = 'user', choose = null, waitOnPerson = null, confirmWhole = null } = {}) {
    throwIfAborted(signal);
    const { resolved, key } = await resolve(params);
    throwIfAborted(signal);
    let reference = references.get(key);
    if (reference === undefined) {
      // Another reference opened: the one the page kept is let go, so two are never held for later at once.
      if (kept !== null && kept.lease.key !== key) letGo();
      reference = {
        key, holders: 0, waiting: 0, closed: false, open: null, ready: null,
        controller: new AbortController(),
        parts: { source: null, entry: null, client: null, adapter: null },
      };
      const made = reference;
      references.set(key, made);
      made.ready = opening(made, resolved, params, { origin, choose, waitOnPerson, confirmWhole });
      made.ready.catch(error => close(made, isCancellation(error) ? null : error));
    }
    if (reference.open !== null) return holderOf(reference);
    const joined = reference;
    joined.waiting += 1;
    try {
      await awaitWithSignal(joined.ready, signal);
      return holderOf(joined);
    } finally {
      joined.waiting -= 1;
      // No one waits for it and no one holds it: the opening stops, and its half-open reader closes.
      if (joined.waiting === 0 && joined.holders === 0) close(joined);
    }
  }

  /**
   * A holder of the reference open now for `params`, never opening one (the
   * price, a read); null when none is open. The caller releases it.
   *
   * @param {Object} params
   * @returns {Promise<Lease|null>}
   */
  async function peek(params) {
    const { key } = await resolve(params);
    const reference = references.get(key);
    return reference === undefined || reference.open === null || reference.closed ? null : holderOf(reference);
  }

  /**
   * Hold the files the person picked for the dataset of My datasets `params`
   * name, for the tab's life: Firefox and Safari read a file of this
   * computer only once the person picks it.
   *
   * @param {File|ArrayLike<File>} files - A file, or a folder's files
   * @param {Object} params
   */
  async function hold(files, params) {
    const { resolved } = await resolve(params);
    if (resolved.kind !== 'my-datasets' || resolved.entry.source.kind !== 'file') {
      throw new ActionRefused(`${params.reference} is not a file or folder of this computer in ${PLACES.myDatasets.name}.`, { code: 'reference-not-my-dataset' });
    }
    picks.set(resolved.entry.id, Object.freeze(typeof Blob !== 'undefined' && files instanceof Blob ? [files] : Array.from(/** @type {ArrayLike<File>} */ (files))));
  }

  /** Whether files the person picked are held for the dataset of My datasets `params` name. */
  async function held(params) {
    const { resolved } = await resolve(params);
    return resolved.kind === 'my-datasets' && picks.has(resolved.entry.id);
  }

  /**
   * Keep the reference `lease` holds open for the page, for later mappings of
   * the dataset `dataset` names (a holder of its own; `lease` is its
   * caller's to release): the one kept before, if another, is let go.
   *
   * @param {Lease} lease - A holder of the reference, not yet released
   * @param {{dataset: string}} options - What names the dataset open (`datasetKey()`)
   */
  function keepLast(lease, { dataset }) {
    if (lease.released) return;
    if (kept !== null && kept.lease.key === lease.key && kept.dataset === dataset) return;
    const reference = references.get(lease.key);
    if (reference === undefined || reference.open === null || reference.closed) return;
    const next = { lease: holderOf(reference), dataset };
    const before = kept;
    kept = next;
    before?.lease.release();
    changed.notify({ key: lease.key, state: 'kept' });
  }

  /** Let go of the reference the page keeps (`keepLast`): closed once no other holder holds it. */
  function letGo() {
    if (kept === null) return;
    const { lease } = kept;
    kept = null;
    lease.release();
    changed.notify({ key: lease.key, state: 'let-go' });
  }

  return Object.freeze({
    resolve,
    acquire,
    peek,
    hold,
    held,
    keepLast,
    letGo,
    /**
     * The dataset open is the one `dataset` names now: a reference kept for another is let go.
     * @param {string} dataset
     */
    forDataset(dataset) {
      if (kept !== null && kept.dataset !== dataset) letGo();
    },
    /** The reference the page keeps: its key, title and cells; null for none. */
    kept: () => (kept === null ? null : Object.freeze({ key: kept.lease.key, title: kept.lease.title, cells: kept.lease.description.nObs })),
    /**
     * @param {(change: {key: string, state: 'open'|'closed'|'kept'|'let-go'}) => void} listener
     * @returns {() => void}
     */
    onChanged: listener => changed.add(listener),
    /** The references open now: their keys, titles and holders. */
    open: () => [...references.values()]
      .filter(reference => reference.open !== null && !reference.closed)
      .map(reference => Object.freeze({ key: reference.key, title: reference.open.title, holders: reference.holders })),
  });
}
