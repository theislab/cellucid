/**
 * @fileoverview Session files of the open dataset: saving its history as a
 * `.cellucid-session` (format 5, `history-file.js`), loading one back into
 * the history, and putting a dataset's published starting view back.
 *
 * - **Save and Share** write what the person chose of the open dataset's
 *   history (`share-scope.js`: the whole history, the current state only, or
 *   its steps only; which histories and branches; notes, conversations,
 *   Recently deleted, times, the dataset's source, analysis results, the
 *   values of computed results and of their intermediates, a person's own
 *   library files), stamped with what wrote it (`app-stamp.js`). The values of the computed results
 *   the file carries are read from the open dataset's computed store, each
 *   element once (`computedSource`); one this browser does not hold travels
 *   as its recipe, and nothing is computed for a save. Changes made while recording was
 *   paused are made one step first (`history.settlePaused`), and a change
 *   made outside an action one too (`history.reconcile`), so what is shown is
 *   what is written. The dataset part (fingerprint, source, the cells and
 *   genes it was saved on, the fields the shown state uses) is taken with
 *   the open cells in use (`useOpenCells`), so a growth step or Apply waits
 *   until it is written, and a dataset replaced meanwhile is refused.
 * - **Load** verifies the file against the open dataset before anything is
 *   applied (its identity, data mapping and cell order,
 *   `verifySessionFingerprint`; the fields it uses; a key the computed
 *   results its head mounts carry is the session's own and is not asked of
 *   the dataset), then adds its histories
 *   beside the person's own (`history.importHistories`): the
 *   file's active head is shown as soon as the eager chunks are read, the
 *   rest is read behind it, and a failure anywhere puts back what was
 *   shown before. The file's histories, their conversations and the pictures
 *   of their figures (`keepReceivedFigures`) are shown once the rest is read
 *   and checked, before heavy work the head finds starts (a result that
 *   travels as its recipe made again): the cards show the pictures as shared
 *   while the page computes. The computed results a file carries the values of, and the cells
 *   of every scope a file or a saved state names, go to
 *   the open dataset's computed store before a state that mounts them is
 *   shown (`keepCarried`: the cells of each scope named to the reader, then
 *   each result claimed, put and finished), so the restore finds them made;
 *   a result that travels as its recipe is mounted not made, and made when
 *   its values are first needed. A file of steps only opens as a replay plan
 *   (`history.replay`). The autosave's saved states (`app/history/autosave.js`)
 *   replace the history (`loadSavedHistory`, `history.load`): continuing one
 *   is continuing that work. Once either is shown, each analysis result it
 *   left out (Save… › Results: compute again on open) is run again as a step
 *   (`recompute-results.js`).
 * - **A starting view** (`published-default.js`: one history of one root) is
 *   put back without a step, before the dataset's first history starts
 *   (`history.showValues`), and applies to any subsample of its dataset. One
 *   is written of what is shown now (`writeStartingView`), for a person's own
 *   catalog.
 *
 * Every load is one owned operation: a newer one cancels it and waits for it
 * to settle; Cancel on its progress cancels it.
 *
 * @module session/session-serializer
 */

import { COMPUTED, NO_PAGE_CHROME, computedOf, openHistoryFile, readHistoryFileManifest, valuesAtStep } from './history-file.js';
import { HistoryModelError } from '../history/model.js';
import { everyStep } from '../history/step-records.js';
import { recipeId } from '../compute/recipe.js';
import { geneAxisOfElement } from '../../data/anndata/var-axes.js';
import { KEPT_DATABASE } from '../../data/kept/catalog.js';
import { specOfRead, valuesName } from '../../data/kept/computed-format.js';
import { storageSilent } from '../../utils/indexed-db-open.js';
import { keepCarriedLibrary, ownFilesOfValues } from './own-files.js';
import { SAVE_DEFAULTS, writeSharedHistory, writtenDown } from './share-scope.js';
import { figurePicturesOf, keepReceivedFigures } from './session-figures.js';
import { readReplayPlan } from '../history/replay.js';
import { leftOutResultsOf, recomputeLeftOutResults, recomputeSentences } from './recompute-results.js';
import { getActionCatalog } from '../actions/index.js';
import { domainName } from '../actions/domains.js';
import { appStamp, writtenByOtherVersion } from './app-stamp.js';
import { createOpaqueId } from '../../utils/opaque-id.js';
import { pageVersion } from '../utils/page-version.js';
import {
  assertPublishedDefaultProfile, assertPublishedDefaultRoot, keepShownControls, requireStartingViewMapping, startingViewFile,
} from './published-default.js';
import { citationText } from '../../data/anndata-cellucid-metadata.js';
import { captureDatasetSourceRecord } from './dataset-source-record.js';
import {
  captureCellSubsetRecord, captureGeneSampleRecord, decodeCellSubsetRecord, decodeGeneSampleRecord,
} from './cell-subset-record.js';
import {
  collectComparedFields, collectRequiredFields, datasetFingerprintStillCurrent, describeMissingRequiredFields,
  describeOtherGenes, describeOtherValues, fieldValuesOf, fieldsWithOtherValues, fingerprintReadsNames, getDatasetFingerprint, verifySessionFingerprint,
} from './session-context.js';
import { assertNonEmptyString, assertSafeInteger } from './schema-contract.js';
import { sameJson } from '../utils/same-json.js';
import { notices } from '../../utils/notices.js';
import { useOpenCells } from '../../data/open-cells-work.js';
import { requireExactKeys, requireMethod } from '../../utils/exact-record.js';
import { abortReason, awaitWithSignal, cancellationKind, cancelled, isCancellation, onAbort, throwIfAborted, requireSignal } from '../../utils/abort.js';
import { ContractError, failureDetails, failureDetailsText, failureText, isDamagedFile, isInternalFailure, joinFailure, markReported, sayFailure } from '../../utils/errors.js';
import { PORTABLE_DATASET_ID_RULE, isPortableDatasetId } from '../../data/anndata-cellucid-metadata.js';
import { PLACES, placePath } from '../../words/place-names.js';
import { heldCategoriesOf } from '../state/managers/field/pending-categories.js';
import { formatCountOf } from '../../utils/format-units.js';
import { leftOutSentences } from '../state/domains/left-out.js';
import { gatherUnreadSettings, unreadSettingsDetails, unreadSettingsSentence } from '../state/domains/unread-settings.js';

/**
 * @typedef {object} SavedHistorySource
 * What a saved history is read from (a session file, a saved state of the
 * autosave): its dataset part, then its chunks or records in two stages.
 * @property {object} header - createdAt, datasetFingerprint, source, requires, cells?, genes?, fieldValues?, citation?
 * @property {'history'|'state'|'steps'} content - what it holds: a history (or a state) to show, or steps only to replay
 * @property {{pressed: Record<string, string>}} chrome - the page chrome it carries outside its history
 * @property {{results: Array<{elements: Array<{slot: string, key: string}>}>}} [computed] - the computed results
 *   its values name, each with the elements it presents (a session file's `manifest.computed`); a source
 *   without it says them in the values of the step it shows
 * @property {ReadonlyArray<{sha256: string}>} [library] - the person's own library files a session file carries, kept
 *   in this browser once its rest is read
 * @property {{app: {version: string, catalog: string}, actions: Array<object>|null}} stamps - what wrote it:
 *   a file's manifest stamps; a saved state of this browser, its app and null actions (compare by `app.catalog`)
 * @property {(options?: {stored?: boolean}) => Promise<{history: object, values: Map<string, unknown>, computed?: object}>} readEager
 * @property {(options?: {stored?: boolean}) => Promise<{values: Map<string, unknown>, shapes?: Map<string, unknown>,
 *   chats: Array<object>, figures?: Array<import('./session-figures.js').FigurePicture>, journals: Array<object>,
 *   params: Array<object>, computed?: object}>} readRest - `history-file.js`
 *   `openHistoryFile`. `stored`: the history's pool keeps arrays in this browser's store of saved states, so a
 *   saved state of that store gives its other values as `shapes` and its steps' parameters as shapes
 *   (`autosave.js` `openSavedState`); a file reads every value whole. `computed`: the computed results a
 *   session file carries the values of (a saved state of this browser carries none: its results are kept
 *   with its dataset), and the cells of every scope the results it names ran on
 * @property {(reason: unknown) => Promise<void>} cancel
 */

/**
 * A history's load (a session file, a saved state, Continue) that failed, as
 * the person reads it, after the name of what was loaded: what happened, in
 * a first sentence its card has room for (`app/jobs/job-card.js`
 * `failureLines`), then that the history shown is as it was, and the
 * failure's own words (the histories, steps and groups it names) under
 * Details. A refusal or a reader's sentence is said as it is.
 *
 * @param {unknown} error
 * @returns {{message: string, details: string}} `message` follows the name ("name: …")
 */
export function describeLoadFailure(error) {
  const unchanged = 'It was not opened; the history shown is unchanged.';
  const other = error !== null && typeof error === 'object' ? WRITTEN_BY.get(error) : undefined;
  // A history another version wrote that this one cannot read is said as that, never as damaged or a problem inside.
  if (other !== undefined && (isDamagedFile(error) || isInternalFailure(error) || modelFailure(error))) {
    return { message: `${otherVersionWords(other)}, which this version cannot read. ${unchanged}`, details: failureDetailsText(error) };
  }
  if (isDamagedFile(error)) return { message: `the file is damaged. ${unchanged}`, details: failureText(error) };
  if (modelFailure(error)) return { message: `it does not hold together as a history. ${unchanged}`, details: failureText(error) };
  return { message: sayFailure(error), details: failureDetails(error).details ?? '' };
}

/** Whether `error` (or what caused it) is the history model's refusal of a record. */
function modelFailure(error) {
  for (let at = error, depth = 0; at !== null && typeof at === 'object' && depth < 8; at = at.cause, depth++) {
    if (at instanceof HistoryModelError) return true;
  }
  return false;
}

/**
 * The failures of loads of a history another version of Cellucid wrote
 * (`writtenByOtherVersion`: `{when: 'earlier'|'newer', version}`), so
 * `describeLoadFailure` says that instead of a damaged file or a problem
 * inside Cellucid, wherever the error goes next (the session controls, an
 * agent's `history.saved.open`).
 */
const WRITTEN_BY = new WeakMap();

/** "it was saved by an earlier version of Cellucid (0.9.7)" */
function otherVersionWords({ when, version }) {
  return `it was saved by ${when === 'newer' ? 'a newer' : 'an earlier'} version of Cellucid${typeof version === 'string' && version !== '' ? ` (${version})` : ''}`;
}

/**
 * What a load could not restore (`history.load` / `importHistories`
 * `unrestored`), one sentence per part, each saying what that part is
 * and what became of it, and the words of each failure for Details. A part
 * of a history another version wrote (`other`) that this version refused is
 * said as saved by that version, which this one cannot read; any other
 * failure as `sayFailure` says it. `continued`: the saved state of this
 * browser it came from is kept as it was (the history goes on as a new one
 * beside it).
 *
 * A part of the state this version does not have (`unknown-domain`)
 * is said once for all such parts: their changes are left out of every
 * step. The saved settings its steps could not use (`settings`) are one part,
 * counted, each named under Details (`unread-settings.js`), so the notice
 * never also says the restore was full. `subject`: what was restored
 * ("Session", "Starting view"). `leftOut`: what the state names of clusters
 * that came out different here (`left-out.js`), said in its own sentences:
 * every part was read, so it is counted among none that were not.
 *
 * @param {Array<{part: 'domain', domain: string, error: unknown}|{part: 'unknown-domain', domain: string}|{part: 'settings', unread: Array<{label: string, reason: string}>}|{part: 'history', history: {id: string, name: string}, active: boolean, error: unknown}>} unrestored
 * @param {{other?: {when: 'earlier'|'newer', version: string}|null, savedState?: boolean, subject?: string,
 *   leftOut?: ReadonlyArray<import('../state/domains/left-out.js').LeftOut>}} [options]
 * @returns {{message: string, details: string}}
 */
export function describeUnrestored(unrestored, { other = null, savedState = false, subject = 'Session', leftOut = [] } = {}) {
  const partReasonOf = error => {
    if (other !== null && (isInternalFailure(error) || isDamagedFile(error) || modelFailure(error))) {
      return `${otherVersionWords(other)}, and this version cannot read this part.`;
    }
    return sayFailure(error);
  };
  const ended = text => (/[.!?]$/.test(text) ? text : `${text}.`);
  const absent = unrestored.filter(part => part.part === 'unknown-domain').map(part => `"${part.domain}"`);
  const absentSentence = absent.length === 0 ? [] : [
    `${absent.length === 1 ? 'A part of the state' : 'Parts of the state'} this version of Cellucid does not have (${absent.join(', ')}) `
    + `${absent.length === 1 ? 'is' : 'are'} left out${other === null ? '' : `: ${otherVersionWords(other)}`}.`,
  ];
  const sentences = [...absentSentence, ...unrestored.filter(part => part.part !== 'unknown-domain').map(part => {
    if (part.part === 'settings') return `${unreadSettingsSentence(part.unread.length)}.`;
    if (part.part === 'domain') {
      return `${ended(joinFailure(`${domainName(part.domain)} could not be restored`, partReasonOf(part.error)))} It is left as it was shown.`;
    }
    const name = `The history "${part.history.name}"`;
    const then = part.active
      ? 'What it showed is restored, as the start of a new history of that name with its conversations.'
      : 'It is left out; the other histories are restored.';
    return `${ended(joinFailure(`${name} (its steps) could not be read`, partReasonOf(part.error)))} ${then}`;
  })];
  const but = unrestored.length === 0 ? '' : ` but for ${formatCountOf(unrestored.length, 'part')}`;
  const kept = savedState && unrestored.length > 0 ? ' The saved state is kept as it was; this history goes on beside it.' : '';
  const detailOf = part => {
    if (part.part === 'unknown-domain') return `State part "${part.domain}": not a part of the state in this version of Cellucid; its changes are left out of every step.`;
    if (part.part === 'settings') return unreadSettingsDetails(part.unread);
    return `${part.part === 'domain' ? domainName(part.domain) : `History "${part.history.name}"`}: ${failureDetailsText(part.error)}`;
  };
  return {
    message: `${subject} restored${but}. ${[...sentences, ...leftOutSentences(leftOut)].join(' ')}${kept}`,
    details: unrestored.map(detailOf).join('\n'),
  };
}

/** The hashes of the values of the step a saved history shows, by domain. */
function hashesShownBy(eager) {
  const active = eager.history.histories.find(history => history.id === eager.history.activeHistory);
  return active === undefined ? {} : valuesAtStep(active.steps, active.headId);
}

/** The results the step a saved history shows mounts (its head's `computed` value). */
const resultsShownBy = eager => eager.values.get(hashesShownBy(eager)[COMPUTED])?.results ?? [];

/**
 * The elements the step a saved history shows mounts, as
 * `verifySessionFingerprint` reads them: a key found there is the session's
 * own.
 */
function computedShownBy(eager) {
  return { results: resultsShownBy(eager).map(result => ({ elements: result.elements.map(({ slot, key, modality }) => ({ slot, key, modality: modality ?? null })) })) };
}

/**
 * Whether showing the step a session file shows may make a result again
 * from a file of the person's own that the session carries: it mounts one
 * whose values the session leaves out, and names such a file.
 *
 * @param {{library?: ReadonlyArray<{sha256: string}>}} source
 * @param {{history: object, values: Map<string, unknown>, computed?: {results: Array<{id: string}>}}} eager
 */
function shownNeedsLibrary({ library = [] }, eager) {
  if (library.length === 0) return false;
  const carried = new Set((eager.computed?.results ?? []).map(result => result.id));
  if (resultsShownBy(eager).every(result => carried.has(result.id))) return false;
  const named = ownFilesOfValues(hashesShownBy(eager), hash => eager.values.get(hash));
  return library.some(file => named.has(file.sha256));
}

/**
 * What the `computed` values of a saved history say of each result they
 * mount: its method, its recipe and its summary (what the computed
 * store's record of it holds beside its elements), by its values' name
 * (`valuesName`) and by its id, for values of a code none of them names.
 *
 * @param {{histories: object[]}} history
 * @param {Array<Map<string, unknown>>} pools - The values read so far
 * @returns {Map<string, {method: string, recipe: object, summary: object}>}
 */
function resultsSaidBy(history, pools) {
  const said = new Map();
  const seen = new Set();
  for (const tree of history.histories) {
    for (const step of everyStep(tree)) {
      for (const side of [step.before, step.after, step.reads]) {
        const hash = side?.[COMPUTED];
        if (typeof hash !== 'string' || seen.has(hash)) continue;
        const value = pools.map(pool => pool.get(hash)).find(found => found !== undefined);
        if (value === undefined) continue;
        seen.add(hash);
        for (const result of value?.results ?? []) {
          for (const name of [valuesName(result.id, result.code), result.id]) if (!said.has(name)) said.set(name, { method: result.method, recipe: result.recipe, summary: result.summary });
        }
      }
    }
  }
  return said;
}

/**
 * Where a save reads the values of computed results and the cells of their
 * scopes (`share-scope.js` `carriedComputed`): the computed store of the
 * dataset `adapter` reads. A result's values are those of the code named,
 * else those the page shows in their place (`computed-store.js` `open`),
 * held when a claim of them answers their record (a claim that would write
 * them, removed meanwhile, is let go at once: a save computes nothing).
 * While the browser's storage does not say whether they are kept, it fails
 * with that: a file without them would say that they were not here.
 *
 * @param {object} adapter - The open dataset's `BaseAnnDataAdapter`
 */
export function computedSource(adapter) {
  return {
    async record(id, code) {
      const recordOf = async of => {
        const record = await adapter.computedRecord(id, of, { pressed: true });
        if (record === undefined) throw storageSilent(KEPT_DATABASE);
        return record;
      };
      const kept = await recordOf(code) ?? await recordOf(null);
      if (kept === null) return null;
      const claim = await adapter.computedClaim(id, kept.code);
      if (claim.record !== undefined) return claim.record;
      await adapter.computedAbort(claim.write);
      // Removed meanwhile, or no answer again.
      if (await recordOf(kept.code) !== null) throw storageSilent(KEPT_DATABASE);
      return null;
    },
    read: (id, element, code) => adapter.computedRead(id, element, { code }),
    scopeCells: digest => adapter.scopeCells(digest),
    geneOrder: axis => adapter.geneOrder(axis),
  };
}

/**
 * Put what a saved history carries of computed results into the computed
 * store of the dataset `adapter` reads: the cells of each scope are named
 * to the reader, then each result is claimed under the code the file says
 * is behind its values, its elements put and its
 * record finished with what the file's values say of it. Values of a method
 * mended since are kept as such, beside those a run makes by its code now,
 * and answer no run. Values the
 * store holds already are left as they are. A result whose id is not the hash
 * of the recipe its value names is refused: the store keeps a result by
 * its recipe, and the next run of that recipe would find these values.
 * Values stored by gene are put where this dataset lists the genes the file says
 * they are of (`computed.genes`): elsewhere the result is left as its
 * recipe, which computes it again here when its values are needed.
 *
 * @param {object} adapter
 * @param {{scopes?: Map<string, Uint32Array>, results: object[]}} computed - `openHistoryFile`'s, `openSavedState`'s
 * @param {Map<string, {method: string, recipe: object, summary: object}>} said - `resultsSaidBy`
 * @param {AbortSignal|null} signal
 * @returns {Promise<number>} How many results were left as their recipe
 */
export async function keepCarried(adapter, computed, said, signal) {
  const otherGenes = new Set();
  for (const [axis, digest] of Object.entries(computed.genes ?? {})) {
    throwIfAborted(signal);
    if (await adapter.geneOrder(axis) !== digest) otherGenes.add(axis);
  }
  let left = 0;
  for (const [name, cells] of computed.scopes ?? []) {
    throwIfAborted(signal);
    const { digest } = await adapter.defineScope(cells);
    if (digest !== name) throw Object.assign(new RangeError('This session names the cells of a computed result by a digest that is not theirs on this dataset.'), { code: 'session-computed-cells-digest' });
  }
  for (const result of computed.results) {
    throwIfAborted(signal);
    const of = said.get(valuesName(result.id, result.code)) ?? said.get(result.id);
    // A result no state value of the file mounts is nothing a restore asks for.
    if (of === undefined) continue;
    if (await recipeId(of.recipe) !== result.id) throw Object.assign(new RangeError('This session carries a computed result under an id that is not its recipe\'s.'), { code: 'session-computed-recipe-id' });
    if (result.elements.some(element => otherGenes.has(geneAxisOfElement(element)))) {
      left++;
      continue;
    }
    const claim = await adapter.computedClaim(result.id, result.code);
    if (claim.record !== undefined) continue;
    try {
      for (const element of result.elements) {
        await adapter.computedPut(claim.write, specOfRead(element, { parts: element.parts, literals: element.literals }), { signal });
      }
      await adapter.computedFinish(claim.write, { recipe: of.recipe, method: of.method, summary: of.summary });
    } catch (error) {
      await adapter.computedAbort(claim.write).catch(() => {});
      throw error;
    }
  }
  return left;
}

function isDismissal(error, signal) {
  return ['superseded', 'user'].includes(cancellationKind(error))
    || ['superseded', 'user'].includes(cancellationKind(signal.reason));
}

/**
 * The refusal naming every field a saved state uses that the open dataset
 * lacks, or null. Genes are named by the mapping's gene names, so they are
 * compared only when the saved mapping names them the way the open one does
 * (the same modality and gene-name column); otherwise the history names a
 * missing gene itself when its value is put back.
 */
function describeMissingFields(state, header) {
  const saved = header.datasetFingerprint.dataMapping;
  const current = state.getDataMapping();
  const sameGeneNames = current !== null
    && sameJson(current.geneNames ?? null, saved.geneNames ?? null)
    && sameJson(current.modality ?? null, saved.modality ?? null);
  return describeMissingRequiredFields(state, {
    obs: header.requires.obs,
    var: sameGeneNames ? header.requires.var : [],
  });
}

/**
 * What the person is told of a field the loaded state names categories of
 * that no open cell holds (a text or boolean column on a subsample: its
 * categories are those its open cells hold): their filters and colors are
 * held by label and applied when cells holding them open
 * (`state/managers/field/pending-categories.js`).
 *
 * @param {string} fieldKey
 * @param {number} count - How many categories are held
 * @param {string} what - What was loaded ("Session file", "Starting view", "Saved state")
 */
export function heldCategoriesNotice(fieldKey, count, what) {
  return `${formatCountOf(count, 'category', 'categories')} of "${fieldKey}" in this ${what.toLowerCase()} `
    + `${count === 1 ? "isn't" : "aren't"} among the open cells; `
    + `${count === 1 ? 'its settings apply' : 'their settings apply'} when those cells open.`;
}

/** Tell once per field, after a load, which categories it holds for cells not open. */
function tellHeldCategories(state, what, notifications) {
  for (const { key, labels } of heldCategoriesOf(state)) {
    notifications.info(heldCategoriesNotice(key, labels.length, what), { category: 'session' });
  }
}

export class SessionSerializer {
  /**
   * @param {{
   *   state: import('../state/core/data-state.js').DataState,
   *   dataSourceManager: object|null,
   *   getHistory: () => (ReturnType<typeof import('../history/history.js').createHistoryController>|null),
   *   dispatcher: {whenApplied: () => Promise<void>},
   *   onLoaded: () => void,
   *   catalog?: object,
   *   version?: () => string,
   *   chrome?: {capture: () => {pressed: Record<string, string>}, plan: (chrome: {pressed: Record<string, string>}) => {notes: string[], apply: () => void}},
   *   getAdapter?: () => object|null,
   * }} options - `getAdapter`: the adapter of the dataset shown (`BaseAnnDataAdapter`), whose computed
   *   store the values of computed results are read from and put into (none: a page without one
   *   saves and loads recipes only); `getHistory`: the open dataset's history, or null while none is
   *   open; `onLoaded`: a session file, saved state or starting view is shown (the
   *   camera path saved with Autoplay on starts, `cinematic-camera` `startAutoplay`);
   *   `catalog`: the action catalog files are stamped with (the page's);
   *   `version`: the Cellucid version that writes (the page's `<meta name="cellucid-version">`);
   *   `chrome`: the page chrome sessions carry outside the history (the pressed selection tool):
   *   taken at a save, put back once a load shows its head
   */
  constructor(options) {
    const keys = ['state', 'dataSourceManager', 'getHistory', 'dispatcher', 'onLoaded'];
    requireExactKeys(options, [...keys, ...['catalog', 'version', 'chrome', 'getAdapter'].filter(key => Object.hasOwn(options ?? {}, key))], 'SessionSerializer options');
    if (options.state === null || typeof options.state !== 'object') throw new ContractError('session-serializer-state', 'SessionSerializer needs the DataState.');
    if (typeof options.getHistory !== 'function') throw new ContractError('session-serializer-history', 'SessionSerializer needs getHistory().');
    if (typeof options.onLoaded !== 'function') throw new ContractError('session-serializer-on-loaded', 'SessionSerializer needs onLoaded().');
    requireMethod(options.dispatcher, 'whenApplied', 'SessionSerializer dispatcher');
    this._state = options.state;
    this._dataSourceManager = options.dataSourceManager;
    this._getHistory = options.getHistory;
    this._dispatcher = options.dispatcher;
    this._onLoaded = options.onLoaded;
    this._catalog = options.catalog ?? getActionCatalog();
    this._version = options.version ?? writingVersion;
    this._chrome = options.chrome ?? null;
    this._getAdapter = options.getAdapter ?? (() => null);
    /** @type {AbortController|null} */
    this._activeRestoreAbort = null;
    /** @type {Promise<void>|null} */
    this._activeRestoreTask = null;
    /** @type {Promise<void>} */
    this._operationTail = Promise.resolve();
    /** @type {(() => Promise<(() => Promise<void>|void)|void>)|null} */
    this._captureSettlement = null;
    /** @type {(() => Promise<(() => Promise<void>|void)|void>)|null} */
    this._restoreSettlement = null;
    /** The progress of the session file being read, while one is. @type {((loaded: number) => void)|null} */
    this._progress = null;
    /** The card of the last load that failed, while it may stand. */
    this._failedCard = null;
  }

  /**
   * Bind what a save waits for before it reads the open dataset (its genes
   * listed). Installed once.
   * @param {() => Promise<(() => Promise<void>|void)|void>} settle - may return its release
   */
  setCaptureSettlement(settle) {
    if (typeof settle !== 'function') throw new ContractError('session-capture-settlement', 'Session capture settlement must be a function.');
    if (this._captureSettlement !== null && this._captureSettlement !== settle) throw Object.assign(new Error('Session capture settlement is already owned.'), { code: 'session-capture-settlement-owned' });
    this._captureSettlement = settle;
  }

  /**
   * Bind what a load waits for before it puts state back. Installed once.
   * @param {() => Promise<(() => Promise<void>|void)|void>} settle - may return its release
   */
  setRestoreSettlement(settle) {
    if (typeof settle !== 'function') throw new ContractError('session-restore-settlement', 'Session restore settlement must be a function.');
    if (this._restoreSettlement !== null && this._restoreSettlement !== settle) throw Object.assign(new Error('Session restore settlement is already owned.'), { code: 'session-restore-settlement-owned' });
    this._restoreSettlement = settle;
  }

  /**
   * One operation on the session at a time; a failure does not stop the
   * next. `signal`: stopped while it waits for its turn, it never runs and
   * its caller hears so at once (as the history's `exclusive`); once
   * running, the operation watches the signal itself.
   */
  _exclusive(operation, { signal = null } = {}) {
    let started = false;
    const task = this._operationTail.then(() => {
      throwIfAborted(signal);
      started = true;
      return operation();
    });
    this._operationTail = task.then(() => {}, () => {});
    if (signal === null) return task;
    return new Promise((resolve, reject) => {
      const stopWaiting = onAbort(signal, () => {
        if (!started) reject(abortReason(signal));
      });
      task.then(value => { stopWaiting(); resolve(value); }, error => { stopWaiting(); reject(error); });
    });
  }

  /**
   * Run `operation` with what `settle` holds, let go once: by the operation
   * (`letGo`, its argument) when it needs it no more, else as it ends.
   */
  async _withSettlement(settle, operation) {
    let release = settle === null ? undefined : await settle();
    if (release !== undefined && typeof release !== 'function') {
      throw new ContractError('session-settlement-release', 'A session settlement must return its release function or nothing.');
    }
    const letGo = async () => {
      const held = release;
      release = undefined;
      await held?.();
    };
    try {
      return await operation(letGo);
    } finally {
      await letGo();
    }
  }

  _requireHistory() {
    const history = this._getHistory();
    if (history === null || history.active === null) {
      throw Object.assign(new Error('There is no history to save: open a dataset first.'), { code: 'session-no-history' });
    }
    return history;
  }

  /**
   * What a session says about the dataset it is saved on: its fingerprint,
   * where it opens from, the cells and genes it was saved on, and the
   * fields the shown state uses, taken together with the open cells in use.
   * A dataset replaced, remapped or resized while it is taken is refused.
   * A column a computation made is the session's own, as a field the person
   * made is: it is not among the fields asked of the dataset (`requires`).
   * What the open cells carry in the columns the state rests on is kept as a
   * digest of each (`fieldValues`), which a load compares. The dataset's
   * citation goes with it (`citation`), for a methods paragraph written away
   * from the dataset.
   *
   * @param {(() => void)|null} [atOnce] - Called at the moment those fields are read, before anything else can run: what
   *   must agree with them (the history, `history.readWhole()`) is taken in it
   * @param {{readValues?: boolean}} [options] - `readValues`: whether a column whose values are not here is read for its
   *   digest (an autosave reads none)
   * @returns {Promise<{createdAt: string, datasetFingerprint: object, source: object|null,
   *   requires: {obs: string[], var: string[]}, cells?: object, genes?: object,
   *   fieldValues?: import('./session-context.js').FieldValues, citation?: string}>}
   */
  captureSessionHeader(atOnce = null, { readValues = true } = {}) {
    const state = this._state;
    const dataSourceManager = this._dataSourceManager;
    return useOpenCells(async () => {
      const ctx = { state, dataSourceManager };
      const generation = state.getDatasetGeneration();
      const owner = { cellIdentity: state.cellIdentity ?? null, obsData: state.obsData, varData: state.varData, positionsArray: state.positionsArray };
      const datasetFingerprint = await getDatasetFingerprint(ctx);
      if (
        state.getDatasetGeneration() !== generation
        || (state.cellIdentity ?? null) !== owner.cellIdentity
        || state.obsData !== owner.obsData
        || state.varData !== owner.varData
        || state.positionsArray !== owner.positionsArray
        || !datasetFingerprintStillCurrent(ctx, datasetFingerprint)
      ) {
        throw Object.assign(new Error(
          'The dataset changed while the session was being saved (another dataset, '
          + 'its data mapping or the cells shown). Save the session again.'
        ), { code: 'session-dataset-changed-while-saving' });
      }
      const cells = captureCellSubsetRecord(dataSourceManager);
      const genes = captureGeneSampleRecord(dataSourceManager);
      const history = this._getHistory();
      const shownValue = domain => (history === null ? null : history.pool.get(history.shownHashes()[domain]) ?? null);
      const computed = shownValue(COMPUTED);
      const required = collectRequiredFields(state, computed);
      const compared = collectComparedFields(state, {
        requires: required, computed, analysis: shownValue('analysis'), overlays: shownValue('field-overlays'),
      });
      atOnce?.();
      const citation = citationText(dataSourceManager?.getCurrentMetadata()?.citation);
      const fieldValues = await fieldValuesOf(state, compared, { read: readValues });
      return {
        createdAt: new Date().toISOString(),
        datasetFingerprint,
        source: captureDatasetSourceRecord(dataSourceManager),
        requires: required,
        ...(cells === null ? {} : { cells }),
        ...(genes === null ? {} : { genes }),
        ...(fieldValues.length === 0 ? {} : { fieldValues }),
        ...(citation === null ? {} : { citation }),
      };
    });
  }

  /** Whether a header of the dataset shown is taken over the names of its cells, which are read from the file for it. */
  headerReadsNames() {
    return fingerprintReadsNames({ state: this._state, dataSourceManager: this._dataSourceManager });
  }

  /**
   * What the person chose of the open dataset's history as a
   * `.cellucid-session` file (`share-scope.js`). The changes being applied
   * finish first; changes made while recording was paused become one step,
   * and a change made outside an action one too; the history's records and
   * what is shown are then taken at one moment. A change still reading its
   * data is in it only when the caller waited for it, as the actions that
   * save do (`awaitsLoads`) and the viewer's host (`whenLanded`); the graphics
   * reset takes what is shown at once.
   *
   * @param {{choice?: object}} [options] - a `share-scope.js` choice
   *   (`SAVE_DEFAULTS`, `SHARE_DEFAULTS`, `STATE_DEFAULTS` or one made from them)
   * @returns {Promise<Blob>}
   */
  createSessionBundle({ choice = SAVE_DEFAULTS } = {}) {
    return this.writeShare({ choice }).then(({ blob }) => blob);
  }

  /**
   * `createSessionBundle`, with what the file holds (`share-scope.js`
   * `shareHistory`'s answer: its histories and scope) and what it wrote down
   * of the history (`writtenDown`), for `history.share`.
   *
   * `signal` (the `history.share` dispatch's, an agent's Stop): the waits
   * before the file is written (its turn, the actions still running) end at
   * once when it is stopped; they change nothing.
   *
   * @param {{choice?: object, signal?: AbortSignal|null}} [options]
   * @returns {Promise<{blob: Blob, shared: object, written: ReturnType<typeof writtenDown>}>}
   */
  writeShare({ choice = SAVE_DEFAULTS, signal = null } = {}) {
    return this._withHistoryRead(signal, async ({ history, whole, header }) => {
      const adapter = this._getAdapter();
      const { blob, shared } = await writeSharedHistory({
        snapshot: whole.snapshot,
        shown: whole.shown,
        valueOf: whole.valueOf,
        staleAt: whole.staleAt,
        choice,
        computed: adapter === null ? null : computedSource(adapter),
        // The pictures of the figures of the conversations it holds, as the chat gives them.
        figures: figurePicturesOf,
        signal,
        header,
        catalog: this._catalog,
        version: this._version(),
        newHistoryId: () => `t-${createOpaqueId()}`,
        now: Date.now(),
        chrome: this._chrome?.capture() ?? NO_PAGE_CHROME,
      });
      return { blob, shared, written: writtenDown(shared, { history, whole }) };
    });
  }

  /**
   * What is shown now as the starting view of the dataset in a person's own
   * catalog (`published-default.js`): the file and the id it is bound to, for
   * `history.share`. Refused, naming it, for a view a catalog could not open
   * the dataset in: one of some of the cells (its cell-order record is over
   * every cell), under an id no catalog can list, in another data mapping
   * than the file's, or with something a person made.
   *
   * @param {{datasetId?: string|null, signal?: AbortSignal|null}} [options] - `datasetId`: the id the
   *   catalog lists the dataset under; the open dataset's own when null
   * @returns {Promise<{blob: Blob, datasetId: string}>}
   */
  writeStartingView({ datasetId = null, signal = null } = {}) {
    const refuse = (message, code) => Object.assign(new Error(message), { code });
    return this._withHistoryRead(signal, async ({ whole, header }) => {
      const id = datasetId ?? header.datasetFingerprint.datasetId;
      if (!isPortableDatasetId(id)) {
        throw refuse(`A starting view names its dataset as the catalog lists it: give that id, ${PORTABLE_DATASET_ID_RULE}.`, 'starting-view-dataset-id');
      }
      if (Object.hasOwn(header, 'cells')) {
        throw refuse(`A starting view is saved with every cell open: set Cells to open to 100% in ${placePath(PLACES.session, PLACES.subsampling)}, then save it again.`, 'starting-view-some-cells');
      }
      const candidates = this._state.getMappingCandidates();
      requireStartingViewMapping(header.datasetFingerprint.dataMapping, {
        defaults: candidates.defaults,
        // The columns of an array the file stores: one computed here is none of them.
        widthOf: key => (this._state.isComputedArray('obsm', key) ? undefined : candidates.obsm.find(item => item.key === key)?.shape?.[1]),
      });
      const blob = await startingViewFile({
        header,
        app: await appStamp({ catalog: this._catalog, version: this._version() }),
        chrome: this._chrome?.capture() ?? NO_PAGE_CHROME,
        history: whole.snapshot,
        valueOf: whole.valueOf,
      }, { ...header.datasetFingerprint, datasetId: id });
      return { blob, datasetId: id };
    });
  }

  /**
   * Write something of the open dataset's history as it is now: once every
   * change under way is applied, with what is shown as its head, read whole
   * and let go once `write` is done.
   *
   * @template T
   * @param {AbortSignal|null} signal - ends the waits before the history is read
   * @param {(read: {history: object, whole: Awaited<ReturnType<any>>, header: object}) => Promise<T>} write
   * @returns {Promise<T>}
   * @private
   */
  _withHistoryRead(signal, write) {
    return this._exclusive(() => this._withSettlement(this._captureSettlement, async () => {
      await awaitWithSignal(this._dispatcher.whenApplied(), signal);
      const history = this._requireHistory();
      // What is shown is what is saved: a paused period's changes and a change made outside an action become steps.
      await history.settlePaused({ origin: 'session' });
      await history.reconcile();
      /** @type {ReturnType<typeof history.readWhole>} */
      let reading;
      // The history whole, in memory while it is written (an array its pool keeps in storage is read once for it), taken
      // with the fields its state uses: a step landing between the two would be in one of them only.
      const header = await this.captureSessionHeader(() => { reading = history.readWhole(); });
      const whole = await reading;
      try {
        return await write({ history, whole, header });
      } finally {
        whole.release();
      }
    }), { signal });
  }

  /**
   * Read only a session file's manifest and say which dataset it belongs to
   * and where that dataset opens from. Nothing is applied.
   *
   * @param {Blob} blob
   * @returns {Promise<{header: object, name: string|null, source: object|null,
   *   cells: {spec: object, kept: Uint32Array, digest: string}|null,
   *   genes: {cells: number, order: object|null, digest: string}|null}>}
   */
  async readSessionDataset(blob) {
    assertSessionSource(blob, 'Session source');
    return describeSessionDataset(await readHistoryFileManifest(blob));
  }

  /**
   * Load a session file into the history: `file` (dropped on the page,
   * chosen in Open… › File…), or, when null, the one the person chooses in
   * a file picker now. `beforeRestore(file)` runs once there is a file,
   * before anything is read from it; resolving false abandons the load (the
   * session controls open the session's dataset there first).
   *
   * @param {{beforeRestore: (file: File) => Promise<boolean>, file: File|null}} options
   * @returns {Promise<boolean>} whether a file was chosen and loaded
   */
  async loadSessionFromFile(options) {
    requireExactKeys(options, ['beforeRestore', 'file'], 'Session file load options');
    if (typeof options.beforeRestore !== 'function') throw new ContractError('session-before-restore', 'Session file load beforeRestore must be a function.');
    if (options.file !== null && !(options.file instanceof Blob)) throw new ContractError('session-load-file', 'Session file load file must be a File, or null to choose one.');
    // A file given (dropped on the page, chosen in Open… › File…), else the one the person chooses now.
    const file = options.file ?? await this.pickSessionFile();
    if (file === null) return false;
    const proceed = await options.beforeRestore(file);
    if (typeof proceed !== 'boolean') throw new ContractError('session-before-restore-boolean', 'Session file load beforeRestore must resolve a boolean.');
    if (!proceed) return false;
    try {
      await this.restoreFromBlob(file);
      return true;
    } catch (error) {
      if (['user', 'superseded'].includes(cancellationKind(error))) return false;
      throw error;
    }
  }

  /**
   * Load a session file into the open dataset's history: its histories are
   * added beside the person's own (named after the file), and its active
   * head is shown. A file of steps only is replayed on the dataset shown.
   *
   * `askFirst`: for a session somebody else's link opened, which runs
   * nothing long unasked. The estimate of heavy work its first view needs is
   * given to it, and the load goes on once it resolves; the analysis results
   * the file left out are not computed, but named in what this resolves to
   * (`computeLeftOut` computes them).
   *
   * @param {Blob|import('../../data/linked-file.js').StreamedFile} blob - a File keeps its name with the histories it adds
   * @param {{askFirst?: ((estimate: Object) => Promise<void>)|null}} [options]
   * @returns {Promise<{notRestored: string|null, leftOut: ReturnType<typeof leftOutResultsOf>}|undefined>}
   */
  restoreFromBlob(blob, { askFirst = null } = {}) {
    assertSessionSource(blob, 'Session restore source');
    const totalBytes = assertSafeInteger(blob.size, 'Session restore Blob size');
    const file = typeof blob.name === 'string' && blob.name.length > 0 ? blob.name : 'session file';
    return this._runOwnedRestore(async controller => {
      const opened = await openHistoryFile(blob, {
        signal: controller.signal,
        onProgress: loaded => this._progress?.(loaded),
      });
      return sourceOfFile(opened);
    }, {
      label: 'Session file', totalBytes, signal: null, importFile: file, heavy: askFirst, linked: askFirst !== null,
      // What wrote it, for a failure before the file was read whole (`describeLoadFailure`).
      stampOf: async () => (await readHistoryFileManifest(blob)).app,
    });
  }

  /**
   * Compute the analysis results the session shown left out, as steps, and
   * say what was run and what was not (`recompute-results.js`).
   *
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<void>}
   */
  async computeLeftOut({ signal = null } = {}) {
    const recomputed = await recomputeLeftOutResults({ history: this._getHistory(), dispatcher: this._dispatcher, signal });
    for (const { tone, text } of recomputeSentences(recomputed)) notices[tone](text, { category: 'session' });
  }

  /**
   * How long computing the results left out takes on this device, as far as
   * the page knows; null when it does not know of one.
   *
   * @param {ReturnType<typeof leftOutResultsOf>} leftOut
   * @returns {Promise<number|null>} In milliseconds
   */
  async leftOutMs(leftOut) {
    const estimates = await Promise.all(leftOut.map(({ analysis, in: where }) => (
      analysis === null ? null : this._dispatcher.estimate('analysis.run', { analysis, in: where })
    )));
    return estimates.every(estimate => Number.isFinite(estimate?.ms)) ? estimates.reduce((sum, { ms }) => sum + ms, 0) : null;
  }

  /**
   * Load a saved history that is not a file (a saved state of the
   * autosave) into the open dataset's history, verified like a file.
   *
   * @param {() => Promise<SavedHistorySource>} open
   * @param {{label: string, signal?: AbortSignal|null, heavy?: ((estimate: Object) => Promise<void>)|null, saysRestored?: boolean}} options -
   *   `heavy`: an action's `ctx.heavy` (an agent's `history.saved.open`), asked before the values it
   *   restores sum cells' totals (normalized values)
   * @returns {Promise<{notRestored: string|null}|undefined>} `notRestored`: the parts it could not
   *   restore, and the fields whose values are not those it was saved with, as the person was told
   *   (`describeUnrestored`, `describeOtherValues`), or null when every part was, on the values it was saved with
   */
  loadSavedHistory(open, { label, signal = null, heavy = null, saysRestored = true }) {
    assertNonEmptyString(label, 'Saved history label');
    return this._runOwnedRestore(() => open(), { label, totalBytes: null, signal, heavy, saysRestored });
  }

  /**
   * Put a dataset's published starting view back (`published-default.js`):
   * its one root's values, without a step, before the dataset's first
   * history starts. It applies to any subsample of its dataset.
   *
   * @param {Blob} blob
   * @param {{signal: AbortSignal, refreshUi: (options: {phase: 'commit'|'rollback'}) => Promise<void>|void}} options
   * @returns {Promise<void>}
   */
  restorePublishedDefaultState(blob, options) {
    if (!(blob instanceof Blob)) throw new ContractError('session-default-source-blob', 'Published default session restore source must be a Blob.');
    requireExactKeys(options, ['signal', 'refreshUi'], 'Published default session restore options');
    requireSignal(options.signal, 'Published default session restore signal');
    throwIfAborted(options.signal);
    if (typeof options.refreshUi !== 'function') throw new ContractError('session-default-refresh', 'Published default session restore refreshUi must be a function.');
    return this._runOwnedRestore(async controller => {
      const file = await openHistoryFile(blob, { signal: controller.signal, onProgress: null });
      try {
        assertPublishedDefaultProfile(file.manifest);
      } catch (error) {
        await file.cancel(error);
        throw error;
      }
      return sourceOfFile(file);
    }, {
      label: 'Starting view', totalBytes: blob.size, signal: options.signal, startingView: true, refreshUi: options.refreshUi,
    });
  }

  /**
   * Cancel the load under way and resolve once it has settled.
   * @returns {Promise<void>}
   */
  cancelRestore() {
    this._activeRestoreAbort?.abort(cancelled('user', 'Session restore was canceled by the user.'));
    const task = this._activeRestoreTask;
    return task === null ? Promise.resolve() : task.then(() => {}, () => {});
  }

  async cancelRestoreAndWait() {
    await this.cancelRestore();
  }

  /**
   * A file picker for `.cellucid-session` files: one hidden file input, the
   * same in every browser; null when the person cancels it. Call it
   * synchronously from the click that asks for it (a browser opens a picker
   * only then): Load, and Replay a session file in the State panel.
   * @returns {Promise<File|null>}
   */
  pickSessionFile() {
    return pickSessionFile();
  }

  /**
   * A session file as a saved history to replay (`app/history/replay.js`):
   * its manifest, then its chunks, each checked as the file format requires.
   * It is not compared with the dataset shown: a replay applies its steps by
   * name, on this dataset or another, and never its values.
   *
   * @param {Blob} blob
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<SavedHistorySource>}
   */
  async openSessionFile(blob, { signal = null } = {}) {
    assertSessionSource(blob, 'A session file to replay');
    const file = await openHistoryFile(blob, { signal, onProgress: null });
    return sourceOfFile(file);
  }

  /**
   * One load: replaces (cancels and awaits) the one under way, holds the
   * restore settlement while it puts values back, shows its progress,
   * verifies, loads, and reports. The steps it runs then (a file of steps
   * only, results computed on open) are actions like the person's: they run
   * once the settlement is let go, which would refuse their field choices.
   * @private
   */
  _runOwnedRestore(openSource, {
    label, totalBytes, signal, startingView = false, refreshUi = null, importFile = null, heavy = null, stampOf = null, linked = false, saysRestored = true,
  }) {
    const previous = this._activeRestoreTask;
    this._activeRestoreAbort?.abort(cancelled('superseded', 'Session restore was superseded by a newer restore.'));
    const controller = new AbortController();
    const detach = onAbort(signal, () => controller.abort(abortReason(signal)));
    const task = this._exclusive(async () => {
      if (previous !== null) await previous.catch(() => {});
      throwIfAborted(controller.signal);
      return this._withSettlement(this._restoreSettlement, letGo => this._restore(openSource, {
        label, totalBytes, controller, startingView, refreshUi, importFile, heavy, stampOf, letGo, linked, saysRestored,
      }));
    });
    this._activeRestoreAbort = controller;
    this._activeRestoreTask = task;
    const release = () => {
      detach();
      if (this._activeRestoreTask === task) {
        this._activeRestoreTask = null;
        this._activeRestoreAbort = null;
      }
    };
    task.then(release, release);
    return task;
  }

  /**
   * After histories were loaded beside the person's: what the load's notice
   * says of them (its title), and its Undo (`run`), which removes them to Recently deleted (each
   * load is journaled, `load`; undoing it is `history.journal.undo`, so it is
   * undoable and restorable as any edit). Null when there is nothing to undo
   * (no history of the person's beside them: the only histories cannot go).
   * @private
   */
  _undoLoadOf(added) {
    const undoable = added.filter(history => history.journal !== null);
    const own = this._getHistory()?.histories().filter(history => !undoable.some(each => each.id === history.id)).length ?? 0;
    if (undoable.length === 0 || own === 0 || !this._dispatcher) return null;
    const notifications = notices;
    const what = undoable.length === 1 ? `"${undoable[0].name}"` : formatCountOf(undoable.length, 'history', 'histories');
    return {
      title: `Loaded ${what} beside yours`,
      run: () => {
        void (async () => {
          for (const history of undoable) {
            await this._dispatcher.dispatch('history.journal.undo', { history: history.id, entry: history.journal }, { origin: 'user' });
          }
        })().catch(error => notifications.error(`${joinFailure(`The load could not be undone`, sayFailure(error))}`, { ...failureDetails(error), category: 'session' }));
      },
    };
  }

  /**
   * Whether `app` (a history's stamp) names another version than this page
   * (`writtenByOtherVersion`): `{when, version}`, or null.
   * @private
   */
  async _writtenBy(app) {
    let version = null;
    try {
      version = this._version();
    } catch {
      // A page that names no version compares the catalog alone.
    }
    const when = await writtenByOtherVersion(app, { catalog: this._catalog, version });
    return when === null ? null : { when, version: app.version };
  }

  /**
   * Take back the card of a load that failed: another load begins, and what it asked for (the right dataset, another
   * file) is answered or asked again by this one.
   * @private
   */
  _answerFailure() {
    if (this._failedCard !== null) notices.dismiss(this._failedCard);
    this._failedCard = null;
  }

  /** @private */
  async _restore(openSource, { label, totalBytes, controller, startingView, refreshUi, importFile, heavy, stampOf, letGo, linked, saysRestored }) {
    const notifications = notices;
    const line = restoreLine(notifications, {
      label, totalBytes, startingView,
      onCancel: () => controller.abort(cancelled('user', 'Session restore was canceled by the user.')),
    });
    if (!startingView) this._answerFailure();
    this._progress = loaded => line.progress(loaded);
    // Heavy work the load finds once its file is read (the cells' totals a normalized restore or a
    // replayed step sums): an agent's load asks first (`heavy`); every load names it on its
    // own progress line, with its Cancel, in the words the work gives (`estimate.doing`).
    const loadHeavy = async estimate => {
      if (heavy !== null) await awaitWithSignal(heavy(estimate), controller.signal);
      if (typeof estimate?.doing === 'string' && estimate.doing !== '') line.phase(estimate.doing);
    };
    let source = null;
    let applied = false;
    /** Lets go of the pictures a load kept of its file's figures (`keepReceivedFigures`), when it then fails. */
    let releaseFigures = () => {};
    try {
      // The file's header is read before anything else is refused: with no
      // dataset open, the refusal names the dataset it was saved on
      // (`verifySessionFingerprint`), which only the header knows.
      source = await openSource(controller);
      throwIfAborted(controller.signal);
      const ctx = { state: this._state, dataSourceManager: this._dataSourceManager };
      // What its computed results present is the session's own, not asked of the dataset. A file names it in
      // its manifest, so it is refused before a chunk is read; a saved state of this browser names it in the
      // values of the step it shows, which are read now (they are here). A file of steps only shows no step.
      // A saved state of this browser, where the history's pool keeps arrays in the same store: only what the
      // head shows is read with its arrays; the rest stays where it is, held for the pool (`autosave.js`).
      const stored = this._getHistory()?.pool.stores ?? false;
      let eager = null;
      let own = source.computed ?? null;
      if (own === null && (startingView || source.content !== 'steps')) {
        eager = await source.readEager({ stored });
        throwIfAborted(controller.signal);
        own = computedShownBy(eager);
      }
      const mismatch = await verifySessionFingerprint(ctx, source.header.datasetFingerprint, {
        profile: startingView ? 'published-default' : null,
        computed: own,
      });
      throwIfAborted(controller.signal);
      if (mismatch !== null) throw Object.assign(new RangeError(mismatch), { code: 'session-other-dataset' });
      const history = this._getHistory();
      if (history === null) throw Object.assign(new Error('No dataset is open. Open the dataset the session was saved on, then load the session again.'), { code: 'session-no-dataset-open' });
      const missing = await describeMissingFields(this._state, source.header);
      if (missing !== null) throw Object.assign(new RangeError(missing), { code: 'session-missing-fields' });
      // The page chrome it carries (its selection tool): checked against this page
      // before anything is replaced, put back once the head is shown, what this page lacks said.
      const chrome = source.chrome === undefined || this._chrome === null ? null : this._chrome.plan(source.chrome);
      if (!startingView && source.content === 'steps') {
        // Steps only: no values to show, a plan to replay here (its fingerprint matched: the same dataset).
        const plan = await readReplayPlan(source, { signal: controller.signal });
        await history.settlePaused({ origin: 'session' });
        await letGo();
        await history.replay(plan, { signal: controller.signal, heavy: loadHeavy });
        chrome?.apply();
        line.complete('Session steps replayed');
        for (const note of chrome?.notes ?? []) notifications.info(note);
        this._onLoaded();
        return;
      }
      eager ??= await source.readEager({ stored });
      throwIfAborted(controller.signal);
      if (startingView) {
        await source.readRest();
        const [tree] = eager.history.histories;
        const [root] = tree.steps;
        assertPublishedDefaultRoot(root);
        const values = Object.fromEntries(Object.entries(root.after).map(([id, hash]) => [id, eager.values.get(hash)]));
        const { leftOut } = await history.showValues(values, keepShownControls, { heavy: loadHeavy });
        // The starting view's page chrome (its selection tool).
        chrome?.apply();
        applied = true;
        throwIfAborted(controller.signal);
        await refreshUi({ phase: 'commit' });
        line.dismiss();
        if (leftOut.length > 0) {
          // A part another version of Cellucid has and this one does not is left out, the rest shown.
          const partial = describeUnrestored(leftOut.map(domain => ({ part: 'unknown-domain', domain })), {
            other: await this._writtenBy(source.stamps?.app).catch(() => null), subject: 'Starting view',
          });
          console.warn(`[session] ${partial.message}\n${partial.details}`);
          notifications.show({ type: 'warning', category: 'session', message: partial.message, details: partial.details });
        }
        tellHeldCategories(this._state, label, notifications);
        this._onLoaded();
        return;
      }
      // The computed results the file carries the values of go to this dataset's computed store before a
      // state that mounts them is shown: those of the step it shows now, the others with the rest of the file.
      const adapter = this._getAdapter();
      let onOtherGenes = 0;
      if (adapter !== null && eager.computed !== undefined) {
        onOtherGenes += await keepCarried(adapter, eager.computed, resultsSaidBy(eager.history, [eager.values]), controller.signal);
      }
      /** The rest of the file, read once: when the load asks for it, or before what it shows is put back. */
      let reading = null;
      const readOnce = () => (reading ??= source.readRest({ stored }));
      if (shownNeedsLibrary(source, eager)) await readOnce();
      /** The pictures of figures the file carries (a saved state of this browser keeps none). */
      let figures = [];
      const rest = async () => {
        throwIfAborted(controller.signal);
        const more = await readOnce();
        throwIfAborted(controller.signal);
        figures = more.figures ?? [];
        if (adapter !== null && more.computed !== undefined) {
          const journals = new Map(more.journals.map(entry => [entry.history, entry.journal]));
          const whole = { histories: eager.history.histories.map(history => ({ ...history, journal: journals.get(history.id) ?? [] })) };
          onOtherGenes += await keepCarried(adapter, more.computed, resultsSaidBy(whole, [eager.values, more.values]), controller.signal);
        }
        return more;
      };
      // What the author saw of each figure, held in memory for this history (never stored), from the moment the
      // history shows the file's histories and conversations: before heavy work its head finds (a result made
      // again from its recipe), so the cards show these pictures while the page computes.
      const received = () => {
        releaseFigures = keepReceivedFigures(history, figures);
      };
      // Changes made while recording was paused are kept as one step before anything else is shown.
      await history.settlePaused({ origin: 'session' });
      let loaded = null;
      let unrestored;
      let leftOut;
      // The settings its steps could not use are said in its one outcome notice, as a part it could not restore.
      let unread;
      if (importFile === null) {
        ({ result: { unrestored, leftOut }, unread } = await gatherUnreadSettings(
          () => history.load(eager.history, { values: eager.values, signal: controller.signal, rest, heavy: loadHeavy, received }),
        ));
      } else {
        ({ result: loaded, unread } = await gatherUnreadSettings(() => history.importHistories(eager.history, {
          file: importFile, values: eager.values, signal: controller.signal, rest, heavy: loadHeavy, stamps: source.stamps ?? null, received,
        })));
        ({ unrestored, leftOut } = loaded);
      }
      if (unread.length > 0) unrestored = [...unrestored, { part: 'settings', unread }];
      releaseFigures = () => {};
      chrome?.apply();
      // One notice says how the load ended, and, when it added histories beside the person's, which, with
      // Undo: a progress notice keeps the action it was made with (its Cancel), so it gives way to that one.
      // A load that could not restore every part names each part it could not, with its words under Details.
      // A session a link opened has its own card, which says what was loaded.
      const undo = loaded === null || linked ? null : this._undoLoadOf(loaded.histories);
      const partial = unrestored.length === 0 && leftOutSentences(leftOut).length === 0 ? null : describeUnrestored(unrestored, {
        other: await this._writtenBy(source.stamps?.app), savedState: importFile === null, leftOut,
      });
      if (partial !== null) console.warn(`[session] ${partial.message}\n${partial.details}`);
      // The cells are the ones it was saved on; what they carry in the columns it rests on may be other values now.
      const changed = await fieldsWithOtherValues(this._state, source.header.fieldValues ?? [], controller.signal);
      const said = withOtherValues(partial, changed, onOtherGenes);
      if (undo === null && said === null) {
        if (saysRestored) line.complete(RESTORED);
        else line.dismiss();
      } else {
        line.dismiss();
        const shown = notifications.show({
          category: 'session',
          ...(said === null
            ? { type: 'success', title: loadTitle(label), line: RESTORED, message: `${undo.title}. ${RESTORED}.`, duration: 10_000 }
            // What was left out is nowhere else to read, and Undo is only here: it stays until dismissed.
            : { type: 'warning', ...(undo === null ? {} : { title: undo.title }), ...said, duration: 0 }),
          ...(undo === null ? {} : { action: { label: 'Undo', run: () => { notifications.dismiss(shown); undo.run(); } } }),
        });
      }
      for (const note of chrome?.notes ?? []) notifications.info(note);
      // Steps of an action this catalogue cannot replay as recorded: shown, their values restored, never replayed.
      for (const { reason, steps } of loaded?.foreign ?? []) notifications.info(`${formatCountOf(steps, 'step')}: ${reason}`, { category: 'session' });
      // Analysis results the file left out are computed again, as steps (`recompute-results.js`), or named for whoever asks first.
      await letGo();
      const left = linked ? leftOutResultsOf(history.shapeAt(history.active.headId, 'analysis')) : [];
      if (!linked) await this.computeLeftOut({ signal: controller.signal });
      tellHeldCategories(this._state, label, notifications);
      this._onLoaded();
      return { notRestored: said === null ? null : said.message, leftOut: left };
    } catch (err) {
      // The histories there were are back: the pictures their conversations brought go too.
      releaseFigures();
      if (source !== null) await source.cancel(err).catch(() => {});
      if (startingView && applied) {
        // The starting view was put back, then its dataset changed or its
        // interface did not follow: the interface is shown again from what is
        // there (a replaced dataset retires this history anyway).
        try { await refreshUi({ phase: 'rollback' }); } catch { /* the failure above is the one reported */ }
      }
      if (cancellationKind(controller.signal.aborted ? controller.signal.reason : err) === 'user') {
        line.cancel();
      } else if (isDismissal(err, controller.signal) || (startingView && isCancellation(err) && controller.signal.aborted)) {
        line.dismiss();
      } else if (startingView && !isCancellation(err)) {
        // Its caller says that the sample view could not be applied.
        line.dismiss();
      } else if (isCancellation(err)) {
        line.cancel();
        markReported(err);
      } else {
        // Written by another version: said as that (`describeLoadFailure`), wherever the error is said next.
        const app = source?.stamps?.app ?? (stampOf === null ? null : await stampOf().catch(() => null));
        const other = await this._writtenBy(app).catch(() => null);
        if (other !== null && err !== null && typeof err === 'object') WRITTEN_BY.set(err, other);
        const { message, details } = describeLoadFailure(err);
        this._failedCard = line.fail(message, { details });
        markReported(err);
      }
      throw controller.signal.aborted && isDismissal(err, controller.signal) ? controller.signal.reason : err;
    } finally {
      this._progress = null;
    }
  }
}

/**
 * What a load says when it did not put every part back (`partial`,
 * `describeUnrestored`), put them back where the cells carry other values
 * in `changed` fields than when it was saved, or left `onOtherGenes` results
 * to be computed again (`keepCarried`); null when none of them.
 *
 * @param {{message: string, details: string}|null} partial
 * @param {string[]} changed
 * @param {number} onOtherGenes
 * @returns {{message: string, details?: string}|null}
 */
function withOtherValues(partial, changed, onOtherGenes) {
  if (partial === null && changed.length === 0 && onOtherGenes === 0) return null;
  const values = changed.length === 0 ? null : describeOtherValues(changed);
  const details = [partial?.details ?? '', values?.details ?? ''].filter(text => text !== '').join('\n');
  return {
    message: [partial === null ? 'Session restored.' : partial.message, ...(values === null ? [] : [values.message]), ...(onOtherGenes === 0 ? [] : [describeOtherGenes(onOtherGenes)])].join(' '),
    ...(details === '' ? {} : { details }),
  };
}

/** What a load that put back every part says, on its card's line. */
const RESTORED = 'Session fully restored';

/** The title of a load's card: `label` names what it loads (`Session file`). */
function loadTitle(label) {
  return `Load the ${label.toLowerCase()}`;
}

/**
 * The card a load shows while it runs. A session file or a saved state of
 * this browser: a card with its Cancel (how much of it is read, and how fast
 * once measured: `download-tracking.js`). A starting view: none. It is a part
 * of its dataset's opening, whose card says what is happening; a card of its
 * own would show a transfer at every sample's start that is none (its file is
 * in the page). Its failure is said by its caller ("the sample view could not
 * be applied").
 */
function restoreLine(notifications, { label, totalBytes, startingView, onCancel }) {
  if (startingView) {
    return Object.freeze({ progress() {}, phase() {}, complete() {}, dismiss() {}, cancel() {}, fail() {} });
  }
  const id = notifications.startDownload(loadTitle(label), totalBytes, { onCancel });
  return Object.freeze({
    progress: loaded => notifications.updateDownload(id, loaded, totalBytes),
    phase: doing => notifications.phaseDownload(id, doing),
    // What came of it, in a few words: the card's line.
    complete: said => notifications.completeDownload(id, `${said}.`, { line: said }),
    dismiss: () => notifications.dismissDownload(id),
    cancel: () => notifications.cancelDownload(id),
    fail: (message, options = {}) => notifications.failDownload(id, message, options),
  });
}

/**
 * A session file, as a `SavedHistorySource`. The person's own gene-set and
 * network files it carries are kept in this browser as its rest is read:
 * before a step asks for one, and before the step it shows is put back
 * where that one needs them (`shownNeedsLibrary`).
 *
 * @param {Awaited<ReturnType<typeof openHistoryFile>>} file
 */
function sourceOfFile(file) {
  const { manifest } = file;
  return {
    ...file,
    async readRest() {
      const rest = await file.readRest();
      await keepCarriedLibrary(rest.library);
      return rest;
    },
    header: manifest, content: manifest.scope.content, chrome: manifest.chrome, library: manifest.library ?? [],
    stamps: { app: manifest.app, actions: manifest.actions },
    // The computed results its values name, each with the elements it presents (`history-file.js`).
    computed: computedOf(manifest),
  };
}

/** The Cellucid version this page names (`utils/page-version.js`); a session file says what wrote it. */
function writingVersion() {
  const version = pageVersion();
  if (version === null) throw Object.assign(new Error('This page names no Cellucid version, so a session file cannot say what wrote it.'), { code: 'session-no-version' });
  return version;
}

/**
 * Which dataset a session manifest (or a saved state's header) belongs to,
 * and where it opens from. `header` itself is what tells whether that dataset
 * is the one shown (`same-cells.js` `datasetHere`).
 *
 * @param {object} header
 */
export function describeSessionDataset(header) {
  return Object.freeze({
    header,
    name: header.datasetFingerprint.name,
    source: header.source,
    cells: Object.hasOwn(header, 'cells') ? decodeCellSubsetRecord(header.cells, 'Session manifest cells') : null,
    genes: Object.hasOwn(header, 'genes')
      ? decodeGeneSampleRecord(header.genes, header.datasetFingerprint.cellCount, 'Session manifest genes')
      : null,
  });
}

/** @throws {ContractError} Unless `source` is a session file, or reads as one (`data/linked-file.js` `StreamedFile`). */
function assertSessionSource(source, what) {
  const streamed = source !== null && typeof source === 'object' && Number.isSafeInteger(source.size) && typeof source.stream === 'function';
  if (!streamed) throw new ContractError('session-source-blob', `${what} must be a Blob, a File, or a file read as a stream of its bytes.`);
}

/**
 * Open a file picker for `.cellucid-session` files.
 * @returns {Promise<File|null>}
 */
function pickSessionFile() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = false;
    input.accept = '.cellucid-session,application/octet-stream';
    input.style.position = 'fixed';
    input.style.left = '-10000px';
    input.style.top = '0';
    input.style.opacity = '0';
    document.body.appendChild(input);
    let settled = false;
    const settle = (file, error = null) => {
      if (settled) return;
      settled = true;
      input.remove();
      if (error !== null) reject(error);
      else resolve(file);
    };
    input.addEventListener('change', () => {
      if (input.files === null) {
        settle(null, new ContractError('session-file-input', 'Session file input did not publish a FileList.'));
        return;
      }
      settle(input.files.length === 1 ? input.files[0] : null);
    }, { once: true });
    input.addEventListener('cancel', () => settle(null), { once: true });
    input.click();
  });
}
