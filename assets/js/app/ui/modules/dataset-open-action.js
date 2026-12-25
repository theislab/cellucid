/**
 * @fileoverview The Open data controls as actions: the datasets an agent can
 * open by name (`datasets.list`) and opening one (`dataset.open`), defined
 * in `app/actions/definitions/datasets.js`; and opening a saved state of
 * this browser to continue it (`history.saved.open`, defined in
 * `definitions/history.js`), which is the Session's Open… › Open (`SavedHistories.open`:
 * its dataset first, then its history) run as an agent's opening, so a
 * whole-file download of its dataset is asked about as `dataset.open`'s is.
 *
 * Opening takes the paths the person's own choices take, so it behaves as
 * theirs does (the opening on screen with Cancel, failures said where theirs
 * are, My datasets recording it, the starting view and the offer to
 * continue a saved history):
 *
 * - a sample: the sample list's opening (`openDatasetSource`);
 * - a dataset of My datasets: as its menu opens it, with the cells it was
 *   last open with (`openWithLastCells`); a file or folder of this computer
 *   only where the browser already lets the page read it again (it asks
 *   the person for leave only inside their own click), else refused with
 *   what the person does instead;
 * - a link, an accession or a server: as the address bar opens it
 *   (`openTypedAddress`), showing its default dataset, else its first;
 * - a file or folder of the computer the viewer is served from, by its path
 *   (`cellucid mcp`): the server the host answers it with, opened as a
 *   Cellucid server is.
 *
 * A count or fraction of the cells (`CELLS_TO_OPEN`, checked as `cells.open`
 * checks it: `targets/cells-to-open.js`) is the next opening's request
 * (`setNextCellSubsetRequest`), as a link's subsample is: the dataset is read
 * once with those cells, in place of the cells the tab opens datasets with
 * or a dataset of My datasets was last open with. A dataset open already is
 * not opened again; asked for other cells, it is refused naming `cells.open`.
 *
 * A link, an accession or a server the person has not seen in this tab
 * (`seen-addresses.js`: typed or pasted in the address bar or the chat,
 * opened here, or one of My datasets) is asked about before anything is requested
 * (`ctx.confirmLink`): the request alone could carry to any host what
 * an agent misled by text it read put in the address. Declined, nothing is
 * opened or fetched.
 *
 * A whole-file download (a host that serves no parts of a file, nothing of
 * it kept here) is asked about first when an agent opens the dataset: the
 * page's download gate (`data/whole-download.js`) asks through the
 * dispatcher's confirmer (`ctx.confirm`) for the opening this action
 * started, never for an opening someone else started meanwhile. A refusal
 * ends that opening as cancelled, so the dataset shown stays.
 *
 * What else the opening asks the person (which object of an R file to open,
 * a sign-in window, the browser's leave to read a file) is the action's own
 * wait on them (`ctx.waitOnPerson`, claimed through `utils/person-wait.js`
 * while the opening runs, until another opening than the one it started is
 * under way), so its dispatch waits on the person meanwhile, not on work.
 *
 * A notebook (a viewer host) does not open datasets this way: its viewer
 * shows what it serves (`app/viewer-host/command-handler.js`).
 *
 * How a name becomes a dataset has one home, for every opening by name
 * (`datasetNaming`): the samples and My datasets a name is looked for in,
 * the host that reads paths, the addresses the person has seen, why a file of this computer cannot be
 * opened for an agent, and what the reader opens for each kind of name
 * (`readerSourceOf`). `dataset.open` and a reference a computation maps onto
 * (`app/compute/reference.js`, read by a reader of its own beside the shown
 * dataset's) both use it.
 *
 * @module ui/modules/dataset-open-action
 */

import { quoteName } from '../../actions/targets/names.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { findDatasetName } from '../../actions/targets/datasets.js';
import { opensAs, readMyDatasets } from '../../library/my-datasets.js';
import { readSavedStates } from '../../history/autosave.js';
import { getSavedHistories } from '../../history/current.js';
import { noSuchSavedState, savedStatesFor } from '../../history/persistence-actions.js';
import { routeAddress, SESSION_ADDRESS } from './address-routing.js';
import { openWithLastCells } from './my-datasets/index.js';
import { datasetKind, keptOf, savedStatesOf } from './my-datasets/model.js';
import { listKeptStores } from '../../../data/anndata/transcode/space.js';
import { getProviderRegistry } from '../../../data/sources/registry.js';
import { getOpeningProgress } from '../../../data/opening-progress.js';
import { openingOf } from '../../../data/opening-rest.js';
import { setWholeDownloadGate, wholeDownloadWhat } from '../../../data/whole-download.js';
import { setAgentReplacementAsk } from '../../unkept-work-guard.js';
import { setNextCellSubsetRequest, withdrawNextCellSubsetRequest } from '../../../data/cell-subset-policy.js';
import { openingCellsRequestOf } from '../../actions/targets/cells-to-open.js';
import { cancelled, onAbort, throwIfAborted } from '../../../utils/abort.js';
import { awaitPerson, claimWaitsOnPerson } from '../../../utils/person-wait.js';
import { joinFailure, sayFailure } from '../../../utils/errors.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { isSeenAddress, noteSeenAddress } from './seen-addresses.js';
import { askStorage } from '../../../utils/storage-wait.js';
import { STORAGE_SILENT } from '../../../utils/indexed-db-open.js';
import { upperFirst } from '../../../utils/text-case.js';
import { keptLocalFileInTime, localHandlesAvailable, readKeptLocalFile } from '../../library/local-file-handles.js';
import { readerSourceOfLink } from '../../../data/link-source.js';
import { probeRemoteServer, readerSourceOfServer } from '../../../data/remote-source.js';
import { folderSourceFromFileList } from '../../../data/anndata-file-source.js';

/** What each data source type is as `datasets.list` and `dataset.open` name it. */
const KIND_OF_SOURCE = Object.freeze({
  'local-demo': 'sample',
  link: 'link',
  remote: 'server',
  'local-user': 'file',
  jupyter: 'notebook',
});

/** Why the link box would not take `text`, or null (`address-routing.js`, the provider registry). */
export function linkProblemOf(text, { registry = getProviderRegistry() } = {}) {
  const route = routeAddress(text, { registry });
  if (route.kind === 'invalid') return route.message;
  if (route.kind === 'session') return SESSION_ADDRESS;
  if (route.kind !== 'link') return null;
  try {
    registry.resolve(route.value);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The refusal of a question about a list this browser cannot give now: `what` could not be read, and why. */
const unreadList = (what, code, error) => new ActionRefused(joinFailure(`${what} could not be read`, sayFailure(error)), { code });

/**
 * How a name the person or an agent gives becomes a dataset, for every
 * opening by name: `dataset.open`'s and a reference's.
 *
 * @param {{
 *   dataSourceManager: object,
 *   datasetControls: {keptLocalFile: (datasetId: string) => Promise<{name: string, kind: string, granted: boolean}|null>},
 *   listMine?: () => Promise<object[]>,
 *   view?: Window|typeof globalThis,
 *   handleStore?: import('../../../utils/indexed-db-store.js').KeyValueStore|null,
 * }} options - `view`: the page's window, which says whether the browser keeps handles of files
 *   (`localHandlesAvailable`); `handleStore`: where they are kept (the page's by default); `listMine` rejects while the
 *   browser's storage gives no answer, and `mine` is refused then (`my-datasets-unread`)
 * @returns {{
 *   samples: () => Promise<Array<{id: string, name: string, cells: number|null, dimensions: ReadonlyArray<number>|null}>>,
 *   mine: () => Promise<object[]>,
 *   linkProblem: (text: string) => string|null,
 *   atPath: (text: string) => Promise<import('../../actions/targets/datasets.js').HostFile|null>,
 *   seenAddresses: (mine: object[]) => string[],
 *   localFileRefusal: (entry: object, type: string) => Promise<ActionRefused|null>,
 *   readerSourceOf: (resolved: object, options?: Object) => Promise<import('../../../data/anndata-reader-client.js').ReaderSource>,
 * }}
 */
export function datasetNaming({ dataSourceManager, datasetControls, listMine = readMyDatasets, view = globalThis, handleStore = undefined }) {
  /** Whether the list of samples could not be read when it was asked for last: asked for again, so is its host. */
  let samplesFailed = false;

  /**
   * The page's samples as `datasets.list` names them, in the catalog's order; the cells null where the catalog does
   * not say. Refused where the catalog cannot be read (`samples-unread`).
   */
  async function samples() {
    const source = dataSourceManager.sampleSource();
    if (typeof source?.listDatasets !== 'function') return [];
    if (samplesFailed) source.refresh();
    samplesFailed = false;
    const available = await source.isAvailable().catch(error => {
      samplesFailed = true;
      throw unreadList('The samples', 'samples-unread', error);
    });
    if (!available) return [];
    return (await source.listDatasets()).map(({ id, name, stats, dimensions }) => ({ id, name, cells: stats.n_cells, dimensions }));
  }

  /**
   * The addresses the person sees in this tab now: the dataset open (its
   * link or server) and My datasets' links and servers (`mine`).
   */
  function seenAddresses(mine) {
    const sourceType = dataSourceManager.getCurrentSourceType?.() ?? null;
    const info = sourceType === null ? null : dataSourceManager.getSource?.(sourceType)?.getConnectionInfo?.() ?? null;
    const shown = [info?.locator, info?.url].filter(each => typeof each === 'string');
    for (const { source } of mine.flatMap(entry => entry.ways)) {
      if (source?.kind === 'link') shown.push(source.locator);
      else if (source?.kind === 'remote') shown.push(source.url);
    }
    return shown;
  }

  /** A file or folder of the person's computer that this browser no longer holds. */
  const noLongerHeld = (entry, type) => new ActionRefused(`${entry.name} is a ${datasetKind(entry)} of the person's computer that this browser no longer holds: ask them to open it with ${placePath(PLACES.session, PLACES.openData)} › Open….`, {
    code: 'dataset-file-not-held', type,
  });
  /** A file or folder of the person's computer the browser lets only the person read again. */
  const onlyThePerson = (entry, type) => new ActionRefused(`${entry.name} is a ${datasetKind(entry)} of the person's computer, which the browser lets only the person open again: ask them to choose it in ${PLACES.myDatasets.name}.`, {
    code: 'dataset-file-person-only', type,
  });

  /** What `question` answers of a file this browser keeps; refused (`dataset-file-unread`) where its storage gives no answer in time. */
  async function keptFileOf(question, type) {
    try {
      return await question();
    } catch (error) {
      if (error?.details?.reopen !== 'unread') throw error;
      throw new ActionRefused(error.message, { code: 'dataset-file-unread', type });
    }
  }

  /**
   * Why a file or folder of the person's computer (a dataset of My datasets)
   * cannot be opened for an agent now, or null: the browser no longer holds
   * it, lets only the person open it again, or has no answer from its storage
   * (`dataset-file-unread`).
   */
  async function localFileRefusal(entry, type) {
    if (entry.source.kind !== 'file') return null;
    let kept;
    try {
      kept = await keptFileOf(() => datasetControls.keptLocalFile(entry.source.dataset), type);
    } catch (error) {
      if (error instanceof ActionRefused) return error;
      throw error;
    }
    if (kept === null) return noLongerHeld(entry, type);
    return kept.granted ? null : onlyThePerson(entry, type);
  }

  /**
   * The files of a dataset of My datasets on this computer, as the reader
   * opens them: the files the person picked for it in this tab (`picked`:
   * Firefox and Safari give no handle to keep), checked to be what My
   * datasets lists; else read again through the handle this browser kept
   * (Chromium), asking the browser for leave only when `ask` (the person's
   * own run: the browser asks only inside their click).
   */
  async function localFilesOf(entry, { signal, ask, waitOnPerson, picked, type }) {
    const folder = entry.storage?.layout === 'folder';
    if (picked !== null) {
      const files = Array.from(picked);
      const pickedName = folder ? String(files[0]?.webkitRelativePath ?? '').split('/')[0] : files[0]?.name;
      const bytes = folder ? null : entry.storage?.bytes ?? null;
      if (files.length === 0 || pickedName !== entry.source.name || (bytes !== null && files[0].size !== bytes)) {
        throw new ActionRefused(`The ${datasetKind(entry)} picked is not ${quoteName(entry.source.name)} as ${PLACES.myDatasets.name} lists it: pick that ${datasetKind(entry)}.`, {
          code: 'dataset-file-other-picked', type,
        });
      }
      return files;
    }
    if (!localHandlesAvailable(view)) {
      throw new ActionRefused(`${entry.name} is a ${datasetKind(entry)} of the person's computer, which this browser lets the page read only once the person picks it: ask them to pick it in the form.`, {
        code: 'dataset-file-permission', type,
      });
    }
    const record = await keptFileOf(() => keptLocalFileInTime(entry.source.dataset, handleStore), type);
    if (record === null) throw noLongerHeld(entry, type);
    try {
      return await readKeptLocalFile(entry.source.dataset, record, { signal, ask, waitOnPerson, store: handleStore });
    } catch (error) {
      // Not asked (an agent's run), leave not given is the person's to give.
      if (!ask && error?.details?.reopen === 'refused') throw onlyThePerson(entry, type);
      throw error;
    }
  }

  /**
   * What the reader opens for a name `findDatasetName` found, as each
   * kind opens on the page: a sample from the page's sample catalog
   * (`LocalDemoDataSource.readerSourceOf`), a link and My datasets' link
   * through its provider (`readerSourceOfLink`; My datasets' dataset of a
   * catalog link), a Cellucid server's dataset as the server serves it now
   * (`readerSourceOfServer`: a dataset of My datasets a server served, or a
   * typed address the address bar opens as a server, `address-routing.js`),
   * a file or folder of this computer read again (`localFilesOf`), one the
   * host reads by its path from the server it answers with. Nothing
   * is said in the page's opening progress: `progress` hears the steps and
   * notices, and its `confirmWhole` is asked before a file is downloaded
   * whole (`whole-download.js`), in place of the page's gate.
   *
   * @param {{kind: 'sample', sample: object}|{kind: 'my-datasets', entry: object}|{kind: 'link', value: string}|{kind: 'file', name: string, url: string}} resolved
   * @param {{signal?: AbortSignal|null, origin?: string, waitOnPerson?: (<T>(answer: Promise<T>) => Promise<T>)|null,
   *   picked?: ArrayLike<File>|null, progress?: Object|null, type?: string,
   *   counting?: import('../../../data/anndata-reader-client.js').TransferCounting|null}} [options] - `signal`: stops
   *   the opening (a server's dataset is asked only under one); `origin`: who asks (`meta.origin`): only the
   *   person (`user`) is asked for the browser's leave to read a file of this computer; `waitOnPerson`: the
   *   action's wait on the person; `picked`: the files the person picked for a dataset of My datasets in this tab;
   *   `type`: the action a refusal names; `counting`: the reader's Transfers entry of its own (a reference's), which
   *   counts what is downloaded whole
   * @returns {Promise<import('../../../data/anndata-reader-client.js').ReaderSource>}
   */
  async function readerSourceOf(resolved, { signal = null, origin = 'user', waitOnPerson = null, picked = null, progress = null, type = 'dataset.open', counting = null } = {}) {
    const said = Object.freeze({ step: text => progress?.step?.(text), notice: text => progress?.notice?.(text), confirmWhole: progress?.confirmWhole ?? null });
    const sample = id => {
      const source = dataSourceManager.sampleSource();
      if (typeof source?.readerSourceOf !== 'function') throw new ActionRefused('This page lists no samples.', { code: 'dataset-no-samples', type });
      return source.readerSourceOf(id, { signal, opening: said, counting });
    };
    const link = (value, datasetId = null) => readerSourceOfLink(value, { signal, progress, datasetId, counting });
    // A server is asked under the opening's signal, which stops it (`readerSourceOfServer` requires one).
    const server = (url, datasetId = null, key = null) => readerSourceOfServer(url, { signal, datasetId, key });
    if (resolved.kind === 'sample') return sample(resolved.sample.id);
    // Known by its path and version, not by the address its host serves it at now: a session reads it as the same file.
    if (resolved.kind === 'file') return server(resolved.url, null, `path:${resolved.name}`);
    if (resolved.kind === 'link') {
      // An address opens as the address bar opens it: a server, else linked data.
      const route = routeAddress(resolved.value);
      if (route.kind === 'server') return server(route.url);
      if (route.kind === 'ask' && await probeRemoteServer(route.url, { signal })) return server(route.url);
      return link(resolved.value);
    }
    const { entry } = resolved;
    if (entry.source.kind === 'sample') return sample(entry.source.dataset);
    if (entry.source.kind === 'link') return link(entry.source.locator, entry.source.dataset);
    if (entry.source.kind === 'remote') return server(entry.source.url, entry.source.dataset);
    const files = await localFilesOf(entry, { signal, ask: origin === 'user', waitOnPerson: waitOnPerson ?? awaitPerson, picked, type });
    return Object.freeze({
      source: entry.storage?.layout === 'folder' ? folderSourceFromFileList(files) : Object.freeze({ file: files[0] }),
      expect: null,
      fromLink: false,
      // The id My datasets keeps it under: the one its opening here gave it.
      datasetId: entry.source.dataset,
      defaultDatasetId: null,
      title: entry.name,
      attribution: Object.freeze({ name: 'This computer', filename: entry.source.name }),
      transfer: null,
      resources: Object.freeze([]),
    });
  }

  const mine = () => listMine().catch(error => { throw unreadList('My datasets', 'my-datasets-unread', error); });
  /** What the page's host reads at the path `text`; null on a page of no host, and of one that reads no paths. */
  const atPath = text => dataSourceManager.getSource('jupyter')?.datasetAt?.(text) ?? Promise.resolve(null);
  return { samples, mine, linkProblem: text => linkProblemOf(text), atPath, seenAddresses, localFileRefusal, readerSourceOf };
}

/**
 * @param {{
 *   actions: ReturnType<typeof import('../../actions/dispatcher.js').createActionDispatcher>,
 *   dataSourceManager: object,
 *   state: {pointCount: number, cellIdentity?: {nOriginal: number}|null},
 *   datasetControls: {
 *     openDatasetSource: (record: object, options?: {name?: string|null}) => Promise<boolean>,
 *     openTypedAddress: (text: string, options?: {signal?: AbortSignal|null}) => Promise<{shown: boolean, problem: string|null}>,
 *     keptLocalFile: (datasetId: string) => Promise<{name: string, kind: string, granted: boolean}|null>,
 *     reopenLocalFile: (datasetId: string) => Promise<boolean>,
 *   },
 *   listMine?: () => Promise<object[]>,
 *   listSaved?: () => Promise<Array<{dataset: {ids: string[]}, current?: boolean, bytes: number}>>,
 *   listOfShown?: () => Promise<Array<{current?: boolean}>>,
 *   listKept?: () => Promise<Array<{name: string|null, host: string|null, bytes: number, kind: string}>|null>,
 *   opening?: ReturnType<typeof getOpeningProgress>,
 *   savedHistories?: () => import('../../history/current.js').SavedHistories|null,
 *   openSessionAddress?: ReturnType<typeof import('./session-controls.js').initSessionControls>['openSessionAddress']|null,
 * }} options - `listMine`, `listSaved`: reject while the browser's storage gives no answer (`STORAGE_SILENT`), so that
 *   an agent is refused with that, never told that there are none; `listOfShown`: those of the dataset shown; `listKept`: what the Stored machinery keeps (`listKeptStores`), whose part of each
 *   dataset My datasets' facts name (`keptOf`), null while the storage gives no answer; `savedHistories`: this browser's saved states
 *   (`history.saved.open` opens one as the Session's Open… does);
 *   `openSessionAddress`: opens the session file at an address (`session.open`); null: this page opens none
 * @returns {() => void} removes the four implementations and the download gate
 */
export function installDatasetOpenActions({
  actions, dataSourceManager, state, datasetControls,
  listMine = readMyDatasets,
  // The State section's list marks the history shown now (`current`): not a state kept from before.
  listSaved = () => getSavedHistories()?.list({ pressed: true }) ?? readSavedStates(undefined, { pressed: true }),
  listOfShown = () => getSavedHistories()?.ofShown() ?? Promise.resolve([]),
  listKept = () => askStorage(globalThis, listKeptStores, null).catch(() => []),
  opening = getOpeningProgress(),
  savedHistories = () => getSavedHistories(),
  openSessionAddress = null,
}) {
  const naming = datasetNaming({ dataSourceManager, datasetControls, listMine });
  // A dataset opened here was seen here, whatever takes its place in My datasets after it.
  const noteShownAddress = () => {
    for (const address of naming.seenAddresses([])) noteSeenAddress(address);
  };
  noteShownAddress();
  dataSourceManager.onDatasetChange(noteShownAddress);
  const samples = naming.samples;
  /**
   * The agent's opening under way: the opening it started (its id, once one
   * begins after it), how to ask the person, and their refusal once given.
   * @type {{before: string|null, ours: string|null, confirm: Function, confirmReplacing: Function, declined: Error|null, kept: Error|null}|null}
   */
  let agentOpening = null;

  const stopFollowing = opening.subscribe(snapshot => {
    if (agentOpening === null || agentOpening.ours !== null || snapshot === null) return;
    if (snapshot.id !== agentOpening.before) agentOpening.ours = snapshot.id;
  });

  const removeGate = setWholeDownloadGate(async download => {
    const owner = agentOpening;
    if (owner === null || owner.ours === null || opening.snapshot()?.id !== owner.ours) return;
    try {
      await owner.confirm(`It ${wholeDownloadWhat(download)}.`);
    } catch (error) {
      owner.declined = error;
      throw cancelled('user', 'The download was declined.', error);
    }
  });

  // The dataset shown holds work this browser is not keeping: the agent's
  // opening asks its person through the consent path (`ctx.confirmReplacing`,
  // `app/unkept-work-guard.js`), never a page dialog of its own.
  const removeReplacementAsk = setAgentReplacementAsk(() => {
    const owner = agentOpening;
    if (owner === null || owner.ours === null || opening.snapshot()?.id !== owner.ours) return null;
    return async (text, takeBack) => {
      try {
        await owner.confirmReplacing(text, takeBack);
      } catch (error) {
        if (!takeBack.aborted) owner.kept = error;
        throw error;
      }
    };
  });

  function openNow() {
    const sourceType = dataSourceManager.getCurrentSourceType();
    const metadata = dataSourceManager.getCurrentMetadata?.() ?? null;
    if (typeof sourceType !== 'string' || metadata === null) return null;
    return { sourceType, metadata };
  }

  /** Whether a refused place of a dataset may open once this browser's storage answers. */
  const unread = why => why.code === 'dataset-file-unread';

  /**
   * Whether an agent can open a dataset from one of the places it opens from, as `wayForAgent` finds one: a file is
   * read again without the person's click where the browser lets the page. Null while the storage gives no answer of
   * a file and no other place can be opened.
   */
  async function agentCanOpen({ ways }) {
    if (ways.some(way => way.source.kind !== 'file')) return true;
    const refusals = await Promise.all(ways.map(way => naming.localFileRefusal(way, 'datasets.list').catch(error => error)));
    if (refusals.includes(null)) return true;
    return refusals.some(unread) ? null : false;
  }

  /**
   * The first place an agent can open `entry` from; where there is none, refused as a place the storage gives no
   * answer of is (it may open in a moment), else as the place last opened.
   */
  async function wayForAgent(entry) {
    const refusals = [];
    for (const way of entry.ways) {
      const why = await naming.localFileRefusal(way, 'dataset.open');
      if (why === null) return way;
      refusals.push(why);
    }
    throw refusals.find(unread) ?? refusals[0];
  }

  /** The saved states: none where the browser refuses them (a private window), its silence passed on. */
  const savedOrNone = () => Promise.resolve(listSaved()).catch(error => {
    if (error?.code === STORAGE_SILENT) throw unreadList('The saved states', 'saved-states-unread', error);
    return [];
  });

  async function list() {
    let samplesUnread = null;
    const [listedSamples, mine, saved, kept] = await Promise.all([
      samples().catch(error => { samplesUnread = error.message; return []; }), naming.mine(), savedOrNone(), listKept(),
    ]);
    const shown = openNow();
    return {
      open: shown === null ? null : { name: shown.metadata.name, kind: KIND_OF_SOURCE[shown.sourceType] ?? 'file' },
      samples: listedSamples,
      ...(samplesUnread === null ? {} : { samples_unread: samplesUnread }),
      // Each with the facts My datasets › All… shows of its size: its file, its saved states, what Stored keeps of it.
      my_datasets: await Promise.all(mine.map(async entry => {
        const states = savedStatesOf(entry, saved, mine);
        return {
          name: entry.name,
          kind: datasetKind(entry),
          cells: entry.cells ?? null,
          genes: entry.genes ?? null,
          last_opened: new Date(entry.lastOpenedAt).toISOString(),
          saved_states: states.filter(each => each.current !== true).length,
          size: entry.storage?.bytes ?? null,
          saved_states_bytes: states.reduce((sum, each) => sum + each.bytes, 0),
          kept_bytes: kept === null ? null : keptOf(entry, kept)?.bytes ?? 0,
          agent_can_open: await agentCanOpen(entry),
        };
      })),
    };
  }

  /** The dataset open now, as `dataset.open` answers. */
  async function outcomeOf(kind, alreadyOpen) {
    const shown = openNow();
    // The dataset is open, whatever the storage says of its histories: null where it gives no answer.
    const saved = await listOfShown().then(states => states.filter(each => each.current !== true).length)
      .catch(error => (error?.code === STORAGE_SILENT ? null : 0));
    const cells = Number.isSafeInteger(state.pointCount) ? state.pointCount : 0;
    return {
      name: shown?.metadata.name ?? '',
      kind,
      cells,
      // A large dataset is on screen while the rest of the cells asked for are read.
      opening: openingOf(),
      // The dataset's cells, whatever share is open (its metadata counts the cells open).
      total_cells: state.cellIdentity?.nOriginal ?? cells,
      genes: shown?.metadata.stats?.n_genes ?? null,
      saved_states: saved,
      already_open: alreadyOpen,
    };
  }

  /**
   * Why the opening an action started did not show its dataset, as one
   * sentence. `name`: the dataset's, or (`history.saved.open`) the saved
   * state's as spoken, quoted already.
   */
  function notOpened(owner, name, type) {
    const spoken = type === 'dataset.open' ? quoteName(name) : name;
    const Spoken = upperFirst(spoken);
    if (owner.declined !== null) {
      return new ActionRefused(`The person declined the download, so ${spoken} was not opened.`, { code: 'dataset-download-declined', type });
    }
    if (owner.kept !== null) {
      return new ActionRefused(`The person kept the dataset shown, whose steps this browser is not keeping, so ${spoken} was not opened.`, { code: 'dataset-unkept-declined', type });
    }
    const snapshot = owner.ours === null ? null : opening.snapshot();
    if (snapshot !== null && snapshot.id === owner.ours) {
      if (snapshot.state === 'cancelled') {
        return new ActionRefused(`The person canceled opening ${spoken}; the dataset shown stays.`, { code: 'dataset-open-canceled', type });
      }
      if (snapshot.state === 'failed') {
        const why = snapshot.summary ?? snapshot.message ?? 'it could not be read';
        // The opening's summary says its own lead ("The linked data could not be opened: …"): said once.
        return new ActionRefused(joinFailure(`${Spoken} could not be opened`, why), { code: 'dataset-open-failed', type });
      }
      // Its failure is on the dataset's own card, and on the opening for this answer.
      if (snapshot.state === 'dismissed' && snapshot.error !== null) {
        return new ActionRefused(joinFailure(`${Spoken} could not be opened`, sayFailure(snapshot.error)), { code: 'dataset-open-failed', type });
      }
    }
    return new ActionRefused(`${Spoken} was not opened: another dataset or session was chosen meanwhile, or its opening was stopped.`, {
      code: 'dataset-open-replaced', type,
    });
  }

  /** A dataset already open is not opened again: asked for other cells, it says which action reads them. */
  function alreadyOpen(kind, cells, name) {
    if (cells !== null) {
      throw new ActionRefused(`${quoteName(name)} is open already: cells_open reads it again with other cells.`, {
        code: 'dataset-already-open', type: 'dataset.open',
      });
    }
    return outcomeOf(kind, true);
  }

  async function open(params, { signal, confirm, confirmLink, confirmReplacing, waitOnPerson }) {
    throwIfAborted(signal);
    // The cells asked for, checked before anything is read (`cells-to-open.js`, as `cells.open` checks them).
    const cells = openingCellsRequestOf(params);
    const { target, mine } = await findDatasetName(params.name, { kind: params.kind, samples, mine: naming.mine, linkProblem: naming.linkProblem, atPath: naming.atPath });
    const shown = openNow();
    const currentId = dataSourceManager.getCurrentDatasetId?.() ?? null;
    const currentIdentity = dataSourceManager.getCurrentIdentityId?.() ?? null;
    if (target.kind === 'sample' && shown?.sourceType === 'local-demo' && currentId === target.sample.id) {
      return alreadyOpen('sample', cells, target.sample.name);
    }
    if (target.kind === 'my-datasets' && opensAs(target.entry, currentIdentity)) {
      return alreadyOpen(datasetKind(target.entry), cells, target.entry.name);
    }
    const mineFrom = target.kind === 'my-datasets' ? await wayForAgent(target.entry) : null;
    // An address the person has not seen here is asked about before anything of it is requested.
    if (target.kind === 'link' && !isSeenAddress(target.value, naming.seenAddresses(mine))) {
      await confirmLink(target.value);
      throwIfAborted(signal);
    }
    const name = target.kind === 'sample' ? target.sample.name : target.kind === 'my-datasets' ? target.entry.name
      : target.kind === 'file' ? target.name : target.value;
    let shownNow = false;
    let kind;
    // The cells asked for are the next opening's (`cell-subset-policy.js`), as a link's subsample is:
    // the dataset is read once with them; the tab's choice for later openings stays the person's.
    let held = null;
    const owner = await asAgentOpening('dataset.open', { signal, confirm, confirmReplacing, waitOnPerson }, async () => {
      held = cells === null ? null : setNextCellSubsetRequest(cells);
      if (target.kind === 'sample') {
        kind = 'sample';
        shownNow = await datasetControls.openDatasetSource({ kind: 'sample', dataset: target.sample.id });
      } else if (target.kind === 'my-datasets') {
        const entry = /** @type {object} */ (mineFrom);
        kind = datasetKind(entry);
        const reopen = () => (entry.source.kind === 'file'
          ? datasetControls.reopenLocalFile(entry.source.dataset)
          : datasetControls.openDatasetSource(entry.source, { name: entry.name }));
        // Without cells named, the cells it was last open with.
        shownNow = await (cells === null ? openWithLastCells(entry, true, reopen) : reopen());
      } else {
        const opened = await datasetControls.openTypedAddress(target.kind === 'file' ? target.url : target.value, { signal });
        if (opened.problem !== null) throw new ActionRefused(opened.problem, { code: 'dataset-address-unknown', type: 'dataset.open' });
        shownNow = opened.shown;
        kind = KIND_OF_SOURCE[dataSourceManager.getCurrentSourceType()] ?? 'link';
      }
    }).finally(() => {
      if (held !== null) withdrawNextCellSubsetRequest(held);
    });
    throwIfAborted(signal);
    if (!shownNow) throw notOpened(owner, name, 'dataset.open');
    return outcomeOf(kind, false);
  }

  /**
   * Run `opens` as the agent's opening: the opening it starts is the one
   * the download gate asks the agent's person about, the one whose other
   * questions to the person are the action's waits on them (`waitOnPerson`,
   * from its start until an opening other than its own is under way), and
   * the one stopped when the agent stops; one at a time. Resolves the
   * opening's owner (its opening's id, the person's refusal) for `notOpened`.
   */
  async function asAgentOpening(type, { signal, confirm, confirmReplacing, waitOnPerson }, opens) {
    if (agentOpening !== null) {
      throw new ActionRefused('Another dataset is being opened for an agent; wait for it to finish.', { code: 'dataset-opening', type });
    }
    const owner = { before: opening.snapshot()?.id ?? null, ours: null, confirm, confirmReplacing, declined: null, kept: null };
    agentOpening = owner;
    // Stopped by the agent (or its tab closing): the opening it started stops too.
    const removeAbort = onAbort(signal, () => {
      const snapshot = opening.snapshot();
      if (owner.ours !== null && snapshot?.id === owner.ours && snapshot.state === 'running') opening.cancel();
    });
    // Before its opening begins (a link resolved) and while it runs, what asks the person asks for this action.
    const unclaim = claimWaitsOnPerson(() => (owner.ours === null || opening.snapshot()?.id === owner.ours ? waitOnPerson : null));
    try {
      await opens();
    } finally {
      unclaim();
      removeAbort();
      agentOpening = null;
    }
    return owner;
  }

  /** How `history.saved.open` names a saved state, as the Open dialog does: its name, else its autosave's latest step. */
  function savedName(entry) {
    if (entry.name !== null) return quoteName(entry.name);
    return entry.lastStep != null ? `the autosave at ${quoteName(entry.lastStep)}` : `the autosave ${quoteName(entry.id)}`;
  }


  /**
   * Open a saved state of this browser to continue it (`history.saved.open`):
   * the Session's Open… (`SavedHistories.open`, the session controls' path: its
   * dataset first, with its cells, then its history), as the agent's
   * opening. Refused before anything opens when it cannot be: no such
   * state, one this version cannot open. The history shown already goes on.
   */
  async function openSaved({ saved: id }, { signal, confirm, confirmReplacing, waitOnPerson, heavy = null }) {
    throwIfAborted(signal);
    const type = 'history.saved.open';
    const store = savedHistories();
    if (store === null) {
      throw new ActionRefused('This browser keeps no saved states on this page (it gives the site no IndexedDB).', { code: 'saved-states-not-kept', type });
    }
    const states = await savedStatesFor(store, type);
    const entry = states.find(state => state.id === id);
    if (entry === undefined) throw noSuchSavedState(id, states, type);
    const result = ({ datasetOpened = false, alreadyShown = false, notRestored = null }) => ({
      saved: entry.id, name: entry.name, dataset: entry.dataset?.name ?? null, steps: entry.steps,
      dataset_opened: datasetOpened, already_shown: alreadyShown, not_restored: notRestored,
    });
    if (entry.current === true) return result({ alreadyShown: true });
    if (entry.openable === false) {
      throw new ActionRefused(`${upperFirst(savedName(entry))} was kept by another version of Cellucid, which this version cannot open or replay.`, { code: 'saved-state-other-version', type });
    }
    const before = dataSourceManager.getCurrentIdentityId?.() ?? null;
    let outcome = null;
    const owner = await asAgentOpening(type, { signal, confirm, confirmReplacing, waitOnPerson }, async () => {
      // The values it shows may sum cells' totals (normalized values): asked as heavy work.
      // Its Stop cancels the opening (above) and the history's restore after it.
      outcome = await store.open(id, { heavy, signal });
    });
    throwIfAborted(signal);
    if (!outcome.opened) {
      if (owner.declined !== null || owner.kept !== null || outcome.problem === null) throw notOpened(owner, savedName(entry), type);
      throw new ActionRefused(`${upperFirst(savedName(entry))} was not opened. ${outcome.problem}`, {
        code: outcome.code === 'needs-person' ? 'saved-state-needs-person' : outcome.code === 'canceled' ? 'saved-state-open-canceled' : 'saved-state-open-failed', type,
      });
    }
    return result({ datasetOpened: (dataSourceManager.getCurrentIdentityId?.() ?? null) !== before, notRestored: outcome.notRestored ?? null });
  }

  /**
   * Open the session file at an address (`session.open`): the page's own path of a linked session
   * (`session-controls.js` `openSessionAddress`), as the agent's opening.
   */
  async function openSession({ session: address }, { signal, confirm, confirmLink, confirmReplacing, waitOnPerson }) {
    throwIfAborted(signal);
    const type = 'session.open';
    const refuse = (message, code) => new ActionRefused(message, { code, type });
    if (openSessionAddress === null) throw refuse('This page opens no session by its address.', 'session-address-not-here');
    const { kind } = routeAddress(address);
    if (kind === 'server' || kind === 'invalid') throw refuse(`${quoteName(address)} is not the address of a session file (.cellucid-session).`, 'session-address-unknown');
    if (!isSeenAddress(address, naming.seenAddresses([]))) {
      await confirmLink(address);
      throwIfAborted(signal);
    }
    let opened = null;
    const owner = await asAgentOpening(type, { signal, confirm, confirmReplacing, waitOnPerson }, async () => {
      opened = await openSessionAddress(address, { signal });
    });
    throwIfAborted(signal);
    if (opened.problem !== null) throw refuse(opened.problem, 'session-address-unread');
    if (opened.outcome === 'none') throw notOpened(owner, `the session ${quoteName(opened.name ?? address)}`, type);
    return { session: opened.name, dataset: opened.dataset, shown: opened.outcome === 'shown', waits_for: opened.waits, not_restored: opened.notRestored };
  }

  const removers = [
    actions.provide('session.open', openSession),
    actions.provide('datasets.list', () => list()),
    actions.provide('dataset.open', open),
    actions.provide('history.saved.open', openSaved),
  ];
  return () => {
    for (const remove of removers) remove();
    removeGate();
    removeReplacementAsk();
    stopFollowing();
    dataSourceManager.offDatasetChange(noteShownAddress);
  };
}
