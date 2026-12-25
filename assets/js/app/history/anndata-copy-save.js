/**
 * @fileoverview "Save AnnData with this state…": the action `history.anndata.save`, one path for the History ⋯
 * menu and for agents. It writes the state shown applied to the open
 * dataset, as cellucid-python and cellucid-r apply a session: as a **new**
 * Cellucid-ready AnnData `.zarr.zip` (a copy, never over the dataset's own
 * file), or **into the Zarr folder** the dataset was opened from (`in_place`;
 * adding only, `data/anndata/write/in-place.js`).
 *
 * 1. **Where it goes.** A person's save asks where (`ask.where`, the State
 *    panel's Save dialog): into the folder where that is offered
 *    (`folderOffer`: a browser that writes into a folder of this computer, an
 *    AnnData Zarr folder opened from this computer, its handle held), else one line
 *    says why and the copy is saved. An agent's or a host's says it
 *    (`in_place`, false when left out); `in_place` where it is not offered is
 *    refused with that line.
 *    - **A copy**: a file the person names in the browser's save dialog
 *      (`showSaveFilePicker`, a new file; the dataset's own file, when it was
 *      opened from this computer, is refused), when the page may open one (the
 *      person's own click, in a browser that has it); else a spool in this
 *      browser's private storage (`app/exports/cell-exports.js` `createSpool`),
 *      downloaded once whole. Either way each batch is written exactly
 *      (`utils/file-writable.js`). On a failure or a cancel the file's writable
 *      is aborted (never closed: a closed one would leave a partial file under
 *      the chosen name) and the spool's files are removed.
 *    - **Into the folder**: what the save adds, replaces and removes is asked
 *      first, listed (`ask.intoFolder` for the person; the permission card,
 *      kind `writes-dataset`, for an agent), then the browser's leave to write
 *      (`local-file-handles.js` `writePermission`, inside the click that said
 *      yes), then the reader worker writes it (`BaseAnnDataAdapter.writeInPlace`),
 *      and the page follows the file as the save left it (`computed-data.js`
 *      `fileChanged`: what was written is the file's own), or as its undoing
 *      left it, before a save that failed says so. Once written, the
 *      folder's handle is kept again with what it holds now. Where the
 *      question lists what only a copy saves, the person may take the copy
 *      instead, saved inside that click. A cancel is the writer's to answer:
 *      one that comes past the save's commit is not taken, and the save is
 *      done.
 *    - **Waiting on the person.** Every answer it awaits of the person (the
 *      Save dialog's two questions, the browser's file dialog, its leave to
 *      write) is its dispatch's wait on the person (`ctx.waitOnPerson`): the
 *      page is not busy meanwhile (`actions/dispatcher.js` `idle`).
 * 2. **What it writes.** What is shown is what is saved: the history's
 *    paused changes become a step first, as Share writes them
 *    (`session-serializer.js` `writeShare`, whose "Current state" file
 *    names the provenance by its SHA-256). The head's state is planned
 *    against the dataset as stored (`exports/anndata-copy.js`, reading through
 *    `BaseAnnDataAdapter.readCopyTarget`: the obs columns, those the plan
 *    reads whole, the `uns` keys and the colors of the columns it renames,
 *    relabels or recolors, `uns['cellucid']`, the marks of what earlier saves
 *    into the folder wrote), with the open cells as the cells the
 *    state is known on; then copied (`BaseAnnDataAdapter.writeAnnDataCopy`).
 *    The computed results the state mounts are written with it, each element
 *    from the dataset's computed store onto the file's rows by the reader
 *    (`AnnDataReader.storedRoot`: never held whole in the page), and recorded
 *    in `uns['cellucid']['computed']`. One whose values are not in this
 *    browser is left out and said so (its row tells how to get them): a copy
 *    computes nothing. What an earlier apply or copy wrote with other values
 *    (a computed element of another result, a field, a gene set, a Marker
 *    genes result) a copy replaces with `overwrite`, as Python's and R's apply
 *    do: a person's own Save takes it (what is shown is what is saved), an
 *    agent or a host says it (false when left out). A save into the folder
 *    writes what the copy writes but a change to an element the folder holds
 *    of its own (renamed, relabeled, recolored): listed in its question, a
 *    copy makes those.
 * 3. **How far it is.** One cancellable job (`app/jobs/cancellable-job.js`):
 *    its notification shows the copy's reads (kind `cells`, owned by the
 *    job) with Cancel; the outcome is told once, with what was left out in
 *    its details (the plan's rows not applied, the copy's own notes).
 *
 * Refused in one sentence, before anything is written: no dataset open, a
 * name a file cannot hold (a gene set or a field with `/` in its name, until
 * the three packages agree on a path-safe form), the dataset's matrix still
 * being read (`AnnDataReader.storedRoot`: a MatrixMarket folder streaming in),
 * a save into a folder where it is not offered, or that the browser was not
 * allowed to write.
 *
 * @module app/history/anndata-copy-save
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { STATE_DEFAULTS } from '../session/share-scope.js';
import { CancellableJob } from '../jobs/cancellable-job.js';
import { analysesApplied, chooseStep, geneSetFrame, inPlaceSummary, planAnnDataCopy, unwritableName } from './exports/anndata-copy.js';
import { pathTo, valuesAt } from './tree.js';
import { requireElementKey } from '../../data/anndata/write/names.js';
import { elementPath } from '../../data/anndata/element-slots.js';
import { elementNameAt } from '../../data/anndata/missing-parts.js';
import { findField, loadField } from '../state/domains/fields.js';
import { geneIdentities } from '../analysis/shared/gene-sets.js';
import { keepWrittenFolder, localHandlesAvailable, writePermission } from '../library/local-file-handles.js';
import { cancelled, isCancellation, onAbort, throwIfAborted } from '../../utils/abort.js';
import { formatBytes, formatCount, formatCountOf, formatDuration } from '../../utils/format-units.js';
import { pageVersion } from '../utils/page-version.js';
import { failureSentence, joinFailure, sayFailure } from '../../utils/errors.js';
import { folderChangesOf } from '../../utils/error-wire.js';
import { fileFormatOfName, isWrittenInPlace } from '../../data/input-formats.js';
import { sha256Hex } from '../../utils/sha256.js';
import { safeFileName } from '../utils/download.js';
import { openFileWritable } from '../../utils/file-writable.js';
import { PLACES, placePath } from '../../words/place-names.js';

/** The ending every copy's file has (`.zarr.zip` only: a Zarr writer is small, an HDF5 one is not; 33_decisions_actions_domains_and_history.md). */
const ANNDATA_COPY_SUFFIX = '.zarr.zip';
const TITLE = 'Save AnnData with this state';
/** What a save into the folder answers when the person took the copy instead. */
const COPY_INSTEAD = Symbol('copy instead');

/**
 * Why a save into the folder is not offered, a case each: the Save
 * dialog's short line under the choice (its (i) says the rest), and the
 * sentence an agent's `in_place` is refused with.
 */
export const IN_PLACE_REASONS = Object.freeze({
  // No folder handle can be written through: a platform limit of Firefox and Safari.
  browser: Object.freeze({
    line: 'Needs Chrome or Edge.',
    sentence: 'Saving into the folder needs Chrome or Edge, which can write to a folder on this computer.',
  }),
  kind: Object.freeze({
    line: 'Only an AnnData Zarr folder opened from this computer.',
    sentence: 'Only an AnnData Zarr folder opened from this computer can be added to.',
  }),
  // An AnnData has one feature axis: what a save adds to the proteins has a place only in a file of modalities, which the copy is.
  tables: Object.freeze({
    line: 'Its proteins are a table: save a copy.',
    sentence: 'The proteins or hashtags of this AnnData are a table beside its genes, with no place of their own to add to. Leave in_place out: the copy keeps them as a modality (MuData).',
  }),
  part: Object.freeze({
    line: 'Only some droplets of the folder are open.',
    sentence: 'Only some droplets of the folder are open, and a save into it writes a row for each: save a copy.',
  }),
  // Named by its place: the State section's Session has an Open… too.
  handle: Object.freeze({
    line: `Open the folder with ${PLACES.openData.name} › Open… first.`,
    sentence: `Open the folder with ${placePath(PLACES.session, PLACES.openData)} › Open… to save into it.`,
  }),
});
/** Why a save into the folder stops before it writes: the browser did not allow writing. */
const refusedWriteLine = folder => `The browser did not allow writing to ${folder}.`;

/** The one line of a save that is done: how long it took, how much it wrote and how many items it left out. */
function savedLine(job, bytes, leftOut) {
  return [
    `Saved in ${formatDuration(performance.now() - job.startedAt)}`,
    bytes === null ? null : formatBytes(bytes),
    leftOut.length === 0 ? null : `${formatCount(leftOut.length)} left out`,
  ].filter(Boolean).join(' · ');
}

/** A file name for the copy of a dataset named `name`. */
export function copyFileName(name) {
  return `${safeFileName(name, 'Cellucid dataset')} with this state${ANNDATA_COPY_SUFFIX}`;
}

/**
 * A name the caller gave, as the copy's file is named: as given when the
 * input-format registry reads it as an AnnData Zarr in one ZIP, else with
 * the copy's ending added.
 */
export function copyFileNamed(file) {
  const safe = safeFileName(file);
  const format = fileFormatOfName(safe);
  return isWrittenInPlace(format?.format) && format.layout === 'zip' ? safe : `${safe}${ANNDATA_COPY_SUFFIX}`;
}

/**
 * Whether a save into the folder the dataset was opened from is offered:
 * the browser writes into a folder of this computer (folder handles, and a
 * file's `move()`, which the save's commit is: a platform limit of the
 * others), the dataset is an AnnData or MuData Zarr folder (a format whose
 * container is Zarr, `data/input-formats.js`, opened as a folder) opened
 * from this computer (a served store is no folder of the person's) that
 * keeps no proteins or hashtags as a table (`data/anndata/views/feature-tables.js`),
 * and the page holds that folder's handle, with every row of it open. Else
 * why not (`IN_PLACE_REASONS`).
 *
 * @param {{openedStore?: () => {format: string|null, layout: string|null, featureTables: boolean, interruptedSave: boolean, someDroplets?: boolean}}} source - The adapter
 * @param {FileSystemHandle|null} handle - The dataset's own file or folder, when the page holds it
 * @param {{here: boolean, view?: Window|typeof globalThis}} where - `here`: the dataset was opened from this computer
 * @returns {{reason: {line: string, sentence: string}|null, folder: FileSystemDirectoryHandle|null, name: string|null,
 *   interrupted: boolean}} `reason`: why it is not offered, null when it is
 */
export function folderOffer(source, handle, { here, view = globalThis }) {
  const none = reason => ({ reason, folder: null, name: null, interrupted: false });
  if (!localHandlesAvailable(view) || typeof view.FileSystemFileHandle?.prototype?.move !== 'function') return none(IN_PLACE_REASONS.browser);
  const opened = typeof source?.openedStore === 'function' ? source.openedStore() : null;
  if (!here || opened === null || opened.layout !== 'folder' || !isWrittenInPlace(opened.format)) return none(IN_PLACE_REASONS.kind);
  if (opened.featureTables === true) return none(IN_PLACE_REASONS.tables);
  if (opened.someDroplets) return none(IN_PLACE_REASONS.part);
  if (handle?.kind !== 'directory') return none(IN_PLACE_REASONS.handle);
  return { reason: null, folder: /** @type {FileSystemDirectoryHandle} */ (handle), name: handle.name, interrupted: opened.interruptedSave === true };
}

/**
 * Where the copy's bytes go: a new file the person names, or a spool then a download.
 *
 * @returns {Promise<{name: string, sink: {write: (part: Blob) => Promise<void>}, finish: (signal: AbortSignal) => Promise<void>,
 *   discard: () => Promise<void>, to: 'file'|'download'}>}
 */
async function openDestination({ name, useDialog, own, createSpool, saveFile, waitOnPerson }) {
  const view = globalThis;
  if (useDialog && typeof view.showSaveFilePicker === 'function') {
    let handle = null;
    try {
      handle = await waitOnPerson(view.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'Cellucid-ready AnnData (.zarr.zip)', accept: { 'application/zip': ['.zip'] } }],
      }));
    } catch (error) {
      // The dialog closed without a name: nothing to save.
      if (isCancellation(error)) throw cancelled('user', 'No file was chosen, so no copy was saved.', error);
      // No dialog for this page now (no click of the person's to open it): saved as a download.
      if (error?.name !== 'SecurityError' && error?.name !== 'NotAllowedError') throw error;
    }
    if (handle !== null) {
      if (own !== null && typeof handle.isSameEntry === 'function' && await handle.isSameEntry(own)) {
        throw new ActionRefused('That is the file this dataset is open from; a copy is always saved as a new file, so choose another name.', { code: 'copy-onto-source' });
      }
      const writable = await openFileWritable(handle);
      return {
        name: handle.name,
        to: 'file',
        sink: { write: part => writable.write(part) },
        finish: () => writable.close(),
        discard: () => writable.abort().catch(() => {}),
      };
    }
  }
  const spool = await createSpool('anndata-copy');
  return {
    name,
    to: 'download',
    sink: spool,
    finish: async signal => {
      const file = await spool.finish();
      throwIfAborted(signal);
      saveFile(file, name);
    },
    discard: () => spool.discard(),
  };
}

/**
 * The genes of the gene axis the data mapping reads (`geneSetFrame`: `var`,
 * or `raw.var` for `raw.X`), one per row of that frame, as the viewer names
 * them: the gene list the page opened for the mapping, whose gene `g` is at
 * `<list>/<g>` and is row `g` of the axis (`getGeneList`); null for a row it
 * does not list. Null when the mapping reads no expression matrix.
 */
function geneNamesOf(state, mapping) {
  if (geneSetFrame(mapping) === null) return null;
  const names = [];
  for (const field of state.varData?.fields ?? []) {
    if (field?._isUserDefined === true || typeof field?.path !== 'string') continue;
    const match = /\/(0|[1-9][0-9]*)$/.exec(field.path);
    if (match !== null) names[Number(match[1])] = field.key;
  }
  for (let row = 0; row < names.length; row++) names[row] ??= null;
  return names;
}

/** What was left out of a copy, in lines: the plan's rows not applied, then the copy's own notes. */
function leftOutLines(plan, notes) {
  return [
    ...plan.rows.filter(row => row.status === 'not-applied').map(row => `${row.name}: ${row.note}`),
    ...notes,
  ];
}

/** The parts the dataset lacks, as the copy's reads met them, in lines: the copy holds what they were read as. */
function missingLines(source) {
  return (source.missingParts?.()?.elements ?? []).map(({ element, parts }) =>
    `${elementNameAt(element)}: ${formatCountOf(parts, 'part')} missing where the dataset is read from, written as zero.`);
}

/**
 * What a save into the folder does, in one sentence: what an agent's
 * permission card says it asks about (`writes-dataset`), the same groups the
 * person's question lists.
 *
 * @param {string} folder
 * @param {ReturnType<typeof inPlaceSummary>} summary
 */
function inPlaceSentence(folder, summary) {
  const parts = [];
  if (summary.adds.length > 0) parts.push(`adds ${summary.adds.length} (${summary.adds.join(', ')})`);
  if (summary.replaces.length > 0) parts.push(`replaces ${summary.replaces.length} an earlier save into it wrote (${summary.replaces.join(', ')})`);
  if (summary.removes.length > 0) parts.push(`removes ${summary.removes.length} an earlier save into it wrote, removed since (${summary.removes.join(', ')})`);
  const what = parts.length === 0 ? 'changes none of its elements' : parts.join('; ');
  const copyOnly = summary.copyOnly.length === 0 ? '' : ` Not saved into it (a copy can): ${summary.copyOnly.join(', ')}.`;
  return `It writes into the folder ${folder}: it ${what}, and updates the folder's lists of its contents and uns['cellucid'].${copyOnly}`;
}

/**
 * Provide `history.anndata.save` on `dispatcher`. Returns what stops providing it.
 *
 * @param {{
 *   dispatcher: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   histories: ReturnType<typeof import('./dataset-history.js').createDatasetHistories>,
 *   serializer: import('../session/session-serializer.js').SessionSerializer,
 *   state: Object,
 *   adapter: () => Object|null,
 *   datasetFacts: () => {name?: string|null, id?: string|null},
 *   sourceHandle?: () => Promise<FileSystemHandle|null>,
 *   createSpool: typeof import('../exports/cell-exports.js').createSpool,
 *   notifications: import('../../utils/notices.js').NoticeCards,
 *   version?: () => string|null,
 *   computed?: {statusOf: (id: string) => {made: boolean}|null,
 *     fileChanged: (snapshot: Object, options?: {signal?: AbortSignal|null}) => Promise<void>}|null,
 *   ask?: {
 *     where: (offer: {folder: string|null, line: string|null, interrupted: boolean}) => Promise<'folder'|'file'>,
 *     intoFolder: (question: {folder: string, summary: ReturnType<typeof inPlaceSummary>}) => Promise<void>,
 *   }|null,
 *   keepFolder?: (datasetId: string, folder: FileSystemDirectoryHandle) => Promise<unknown>,
 *   openedHere?: () => boolean,
 * }} options - `adapter`: the open dataset's `BaseAnnDataAdapter`; `sourceHandle`: the
 *   open dataset's own file or folder when it was opened from this computer (a copy never goes over it;
 *   a save into the folder writes through it); `computed`: the page's computed data
 *   (`app/compute/computed-data.js`), which says whether the values of a mounted result are in this
 *   browser, and follows the file once a save into its folder changed it; `ask`: the person's questions (the State panel's Save dialog: where to save, a cancel
 *   rejecting; then what a save into the folder does, a cancel rejecting), null where the page has none
 *   (a person's save is then the copy); `keepFolder`: keeps the folder's handle again once written into;
 *   `openedHere`: whether the open dataset was opened from this computer (not by a link or from a server)
 */
export function provideAnnDataCopyAction({
  dispatcher, histories, serializer, state, adapter, datasetFacts, sourceHandle = async () => null, createSpool,
  notifications, version = () => pageVersion(), computed = null, ask = null, keepFolder = keepWrittenFolder,
  openedHere = () => false,
}) {
  let running = null;
  return dispatcher.provide('history.anndata.save', async (params, context) => {
    try {
      return await save(params, context);
    } catch (error) {
      // Refused in one sentence, told once (a failure is told by its job).
      if (error instanceof ActionRefused) notifications.warning(failureSentence(error), { category: 'download' });
      throw error;
    }
  });

  async function save(params, context) {
    const { meta, waitOnPerson } = context;
    const history = histories.current();
    if (history === null || history.active === null) {
      throw new ActionRefused('A copy with this state is saved once a dataset is open.', { code: 'no-dataset-open', type: 'history.anndata.save' });
    }
    const source = adapter();
    if (source === null || typeof source.writeAnnDataCopy !== 'function') {
      throw new ActionRefused('This dataset cannot be saved as an AnnData copy.', { code: 'copy-not-offered', type: 'history.anndata.save' });
    }
    if (running !== null) {
      throw new ActionRefused('A copy is being saved: wait for it, or cancel it on its card.', { code: 'copy-running', type: 'history.anndata.save' });
    }
    const own = await sourceHandle().catch(() => null);
    const offer = folderOffer(source, own, { here: openedHere() });
    // A person's own Save writes what is shown, over what an earlier apply or copy wrote; an agent or a host says it,
    // as Python's and R's apply take `overwrite`.
    const overwrite = params.overwrite ?? meta.origin === 'user';
    let intoFolder = params.in_place === true;
    // A person's save asks where, the folder first where it is offered; its Save is the click the dialogs below need.
    if (params.in_place === undefined && meta.origin === 'user' && ask !== null) {
      intoFolder = await waitOnPerson(ask.where({ folder: offer.name, line: offer.reason?.line ?? null, interrupted: offer.interrupted })) === 'folder';
    }
    if (intoFolder && offer.reason !== null) throw new ActionRefused(offer.reason.sentence, { code: 'copy-folder-not-offered', type: 'history.anndata.save' });
    if (!intoFolder) return saveCopy(params, context, { history, source, own, overwrite });
    // The person may take the copy instead once told what the folder cannot hold: it is saved inside that click.
    const saved = await saveIntoFolder(params, context, { history, source, offer });
    return saved === COPY_INSTEAD ? saveCopy(params, context, { history, source, own, overwrite }) : saved;
  }

  /**
   * The state at the head planned against the dataset as stored (`planAnnDataCopy`), in `job`: what the
   * copy or the save into the folder writes; a copy replaces what an earlier apply or copy wrote with `overwrite`
   * (a save into the folder replaces what earlier saves into it wrote, and nothing else, whatever it says).
   */
  async function planHead(history, source, job, { inPlace, overwrite = false }) {
    job.step(inPlace ? 'Planning the save' : 'Planning the copy');
    // What is shown is what is saved; the "Current state" file names it.
    const { blob: stateFile } = await serializer.writeShare({ choice: STATE_DEFAULTS, signal: job.signal });
    const sessionSha256 = await sha256Hex(new Uint8Array(await stateFile.arrayBuffer()));
    if (histories.current() !== history) throw new ActionRefused('Another dataset was opened while the copy was being planned; nothing was saved.', { code: 'copy-dataset-changed' });
    const unhold = history.pool.hold();
    let loaded = () => {};
    try {
      const snapshot = history.snapshot();
      const choice = chooseStep(snapshot.histories, { activeHistory: snapshot.activeHistory });
      const hashes = valuesAt(choice.live, choice.step);
      // In place, what every step from the opening mounted: an element of a result the state removed since goes.
      const path = inPlace ? [...new Set(pathTo(choice.live, choice.step).map(step => step.after?.computed).filter(hash => typeof hash === 'string'))] : [];
      // The state the copy applies, whole in memory while it is planned (`value-pool.js` `load`).
      loaded = await history.pool.load([...new Set([...Object.values(hashes), ...path])]);
      const valueOf = domain => history.pool.get(hashes[domain]);
      const mountedOnPath = new Set(path.flatMap(hash => (history.pool.get(hash)?.results ?? []).map(result => result.id)));
      const mapping = valueOf('mapping');
      // The dataset as stored is read without the computed elements the state mounts: they are what the
      // plan writes. One whose values are not in this browser is never read (a read of it would have it made).
      const mounted = (valueOf('computed')?.results ?? []).flatMap(result => result.elements.map(element => ({
        result: result.id, slot: element.slot, key: element.key, modality: element.modality ?? null,
      })));
      const refOf = ({ slot, key, modality }) => ({ slot, key, modality });
      const here = id => computed?.statusOf(id)?.made === true;
      const stored = await source.readCopyTarget([], { signal: job.signal, owner: job.id, without: mounted.map(refOf) });
      const notMade = mounted.filter(element => !here(element.result)).map(refOf);
      const columns = new Map();
      const identity = state.cellIdentity;
      const listed = new Set(analysesApplied(stored.cellucid).map(entry => entry.key));
      const records = new Map();
      const readColumn = async (column, without) => {
        const at = `${without === notMade ? 'computed' : 'stored'}\u0000${column}`;
        if (!columns.has(at)) {
          const read = await source.readCopyTarget([column], { signal: job.signal, owner: job.id, without });
          columns.set(at, read.columns[column] ?? null);
        }
        return columns.get(at);
      };
      const target = {
        nObs: stored.nObs,
        modalities: stored.modalities,
        obsColumns: stored.obsColumns,
        keysOf: ({ slot, modality }) => stored.elements[slot]?.[modality ?? ''] ?? [],
        columnsOf: element => stored.tables[elementPath(element)] ?? null,
        // What the copy writes is what the page shows of a result, by the code behind it.
        carried: ({ id }) => (here(id) ? computed.statusOf(id).code : null),
        scopeCells: digest => source.scopeCells(digest),
        computedColumn: element => readColumn(element.key, notMade),
        colors: async column => {
          const read = await source.readCopyTarget([], { signal: job.signal, owner: job.id, colors: [column], without: mounted.map(refOf) });
          return read.colors[column] ?? null;
        },
        cellucid: stored.cellucid,
        inPlace: stored.inPlace ?? [],
        // Read once each, and only a record the object lists as Cellucid's.
        analysisRecord: async key => {
          if (!listed.has(key)) return null;
          if (!records.has(key)) {
            const read = await source.readCopyTarget([], { signal: job.signal, owner: job.id, analyses: [key], without: mounted.map(refOf) });
            records.set(key, read.analyses[key] ?? null);
          }
          return records.get(key);
        },
        // The mapped matrix's genes are named as the data mapping names them; another matrix's by its var names.
        geneIdOf: mapped => (mapped ? geneIdentities(state.varData).idOf : name => name),
        known: identity?.kept ?? null,
        column: column => readColumn(column, mounted.map(refOf)),
        copiedValues: async field => {
          const ref = { source: field.source, user: field.id };
          const found = findField(state, ref);
          if (found === null) throw Object.assign(new Error(`The field "${field.key}" is not open, so its values cannot be copied.`), { code: 'copy-field-not-open' });
          await loadField(state, ref, found, job.signal);
          const values = found.field.values;
          const cells = new Uint32Array(values.length);
          for (let i = 0; i < cells.length; i++) cells[i] = identity.originalAt(i);
          return { cells, values };
        },
        geneNames: geneNamesOf(state, mapping),
      };
      if (identity !== null && identity !== undefined && identity.nOriginal !== stored.nObs) {
        throw new ActionRefused(`The dataset's file holds ${formatCountOf(stored.nObs, 'cell')} and the open dataset ${formatCountOf(identity.nOriginal, 'cell')}; open it again to save a copy.`, { code: 'copy-file-other-cells' });
      }
      const made = await planAnnDataCopy({ choice, valueOf, target, sessionSha256, version: version() ?? 'unknown', inPlace, mountedOnPath, overwrite });
      const refusal = unwritableName(made.plan, requireElementKey);
      if (refusal !== null) throw new ActionRefused(refusal, { code: 'copy-name-unwritable' });
      return { ...made, nObs: stored.nObs };
    } finally {
      loaded();
      unhold();
    }
  }

  /** The result every save answers: the step applied, and the plan's rows. */
  function outcome(history, made, leftOut) {
    const idName = record => ({ id: record.id, name: record.name });
    const tree = history.historyRecord(made.plan.history);
    return {
      history: idName(tree),
      branch: idName(tree.branches.find(branch => branch.id === made.plan.branch)),
      step: made.plan.step,
      applied: made.provenance !== null,
      rows: made.plan.rows.map(({ kind, name: rowName, status, cells, note }) => ({ kind, name: rowName, status, cells, note })),
      left_out: leftOut,
    };
  }

  /**
   * A failure or a cancel of `job`, told once; rethrown as the action's. Past the save's commit (`committed`) a
   * cancel no longer stops it: what fails then is a failure.
   */
  function failed(error, job, signal, { committed = false, action = null } = {}) {
    if (isCancellation(error) || (!committed && (signal?.aborted || job.signal.aborted))) {
      const reason = isCancellation(error) ? error : cancelled('user', `${TITLE} was canceled.`, error);
      job.fail(reason);
      return reason;
    }
    // A refusal is told once, by the action: its job ends without a word of its own.
    job.fail(error instanceof ActionRefused ? cancelled('user', error.message, error) : error, undefined, { action });
    return error;
  }

  /**
   * What the person can do about a save into the folder that failed: where the save an earlier one left cannot be
   * finished (the folder changed since), remove its record, so the next save writes into the folder as it is now.
   */
  function remedyOf(error, source, { folder, name }) {
    if (error?.code !== 'folder-changed-since-interrupted') return null;
    return {
      label: 'Remove the record',
      run: async () => {
        try {
          await source.removeInterruptedRecord(folder);
          notifications.success(`The record is removed from ${name}: Save writes into it as it is now.`, { category: 'download', reason: 'record-removed' });
        } catch (failure) {
          notifications.error(joinFailure(`The record could not be removed from ${name}`, sayFailure(failure)), { category: 'download' });
        }
      },
    };
  }

  async function saveCopy(params, { signal, meta, confirm, waitOnPerson, saveFile }, { history, source, own, overwrite }) {
    // An agent is asked first (`writes-file`); a person's own click needs no question.
    await confirm(null);
    // The dialog first, while the person's click still lets the page open it.
    const name = params.file === undefined ? copyFileName(datasetFacts()?.name ?? null) : copyFileNamed(params.file);
    const userActivated = globalThis.navigator?.userActivation?.isActive ?? true;
    const destination = await openDestination({
      name, useDialog: meta.origin === 'user' && userActivated, own, createSpool, saveFile, waitOnPerson,
    });
    const job = newJob();
    running = job;
    const stop = onAbort(signal, () => job.cancel());
    let written = false;
    try {
      const made = await planHead(history, source, job, { inPlace: false, overwrite });
      job.step('Writing the copy');
      const result = await source.writeAnnDataCopy(made.changes, {
        sink: destination.sink, signal: job.signal, owner: job.id,
        // What the plan does not write of the computed elements the reader presents (their values are not here).
        without: made.computed.left,
      });
      // The copy's commit: a cancel before it discards the file, one while the spool ends the spool; one while it
      // closes the file the person named is not taken.
      throwIfAborted(job.signal);
      await destination.finish(job.signal);
      written = true;
      const leftOut = leftOutLines(made.plan, [...made.leftOut, ...result.notes, ...missingLines(source)]);
      // A change is a row written, replaced or taken off the copy (an element by groups the save changed).
      const wrote = made.plan.rows.filter(row => row.status === 'write' || row.status === 'replace' || row.status === 'remove').length;
      const summary = `Saved ${destination.name} (${formatBytes(result.bytes)}): ${wrote === 0 ? 'nothing new applied' : `${formatCountOf(wrote, 'change')} applied`}`
        + `${leftOut.length === 0 ? '' : `, ${formatCountOf(leftOut.length, 'item')} left out`}.`;
      job.succeed(summary, { line: savedLine(job, result.bytes, leftOut), details: leftOut.length === 0 ? '' : `Left out:\n${leftOut.map(line => `• ${line}`).join('\n')}` });
      return {
        file: destination.name,
        to: destination.to,
        bytes: result.bytes,
        layout: result.layout,
        cells: result.nObs,
        ...outcome(history, made, leftOut),
      };
    } catch (error) {
      if (!written) await destination.discard();
      throw failed(error, job, signal, { committed: written });
    } finally {
      stop();
      running = null;
    }
  }

  async function saveIntoFolder(params, { signal, meta, confirmDatasetWrite, waitOnPerson }, { history, source, offer }) {
    const { folder, name } = offer;
    const job = newJob();
    running = job;
    const stop = onAbort(signal, () => job.cancel());
    let committed = false;
    try {
      const made = await planHead(history, source, job, { inPlace: true });
      const summary = inPlaceSummary(made);
      // Asked with what it does, then leave to write inside the click that said yes.
      if (meta.origin === 'user' && ask !== null) {
        if (await waitOnPerson(ask.intoFolder({ folder: name, summary })) === 'copy') {
          job.fail(cancelled('user', 'A copy is saved instead.'));
          return COPY_INSTEAD;
        }
      } else {
        await confirmDatasetWrite(inPlaceSentence(name, summary));
      }
      if (!await writePermission(folder, { waitOnPerson })) throw new ActionRefused(refusedWriteLine(name), { code: 'copy-folder-not-writable', type: 'history.anndata.save' });
      job.step('Writing into the folder');
      // A cancel is the writer's to answer: past its commit it finishes, and resolves.
      let result;
      try {
        result = await source.writeInPlace(folder, made.save, {
          signal: job.signal, owner: job.id,
          // What the plan does not write of the computed elements the reader presents (their values are not here).
          without: made.computed.left,
        });
      } catch (error) {
        // Undone, the save changed the folder all the same (what it was removing is gone): the page follows the
        // reader, which took that in, before the failure is said.
        const undone = folderChangesOf(error);
        if (undone !== null) await computed?.fileChanged(undone.mount, { signal: null });
        throw error;
      }
      committed = true;
      // What was written is the file's own now: the page follows the reader, which took it in with the save, whatever
      // a cancel asked since.
      await computed?.fileChanged(result.mount, { signal: null });
      const leftOut = leftOutLines(made.plan, [...made.leftOut, ...result.notes]);
      const datasetId = datasetFacts()?.id ?? null;
      // The folder changed: its kept handle is kept with what it holds now before the save is said done, so a reopen
      // right after (a reload once "Saved" shows) finds it as kept.
      if (datasetId !== null) await keepFolder(datasetId, folder);
      const counted = [
        result.written.length - result.replaced.length > 0 ? `${result.written.length - result.replaced.length} added` : null,
        result.replaced.length > 0 ? `${result.replaced.length} replaced` : null,
        result.removed.length > 0 ? `${result.removed.length} removed` : null,
      ].filter(part => part !== null);
      job.succeed(`Saved into ${name}: ${counted.length === 0 ? 'nothing new applied' : counted.join(', ')}`
        + `${leftOut.length === 0 ? '' : `, ${formatCountOf(leftOut.length, 'item')} left out`}.`,
      { line: savedLine(job, null, leftOut), details: leftOut.length === 0 ? '' : `Left out:\n${leftOut.map(line => `• ${line}`).join('\n')}` });
      return {
        file: name,
        to: 'folder',
        bytes: null,
        layout: source.openedStore().format === 'mudata-zarr' ? 'mudata' : 'anndata',
        cells: made.nObs,
        ...outcome(history, made, leftOut),
      };
    } catch (error) {
      throw failed(error, job, signal, { committed, action: remedyOf(error, source, offer) });
    } finally {
      stop();
      running = null;
    }
  }

  /** A save's job: its work answers a cancel (a save past its commit is done, and said so). */
  function newJob() {
    return new CancellableJob({ title: TITLE, category: 'download', readKind: 'cells', successNotice: true, answersCancel: true, notifications });
  }
}
