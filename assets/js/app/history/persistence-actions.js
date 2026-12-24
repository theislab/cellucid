/**
 * @fileoverview The history's actions that write it down or read it out:
 * one path for the State panel, agents, Python and R.
 *
 * - `history.methods`, `history.pseudocode`: what is shown (the branch shown
 *   up to the step shown), or a branch named, to its tip, in words
 *   (`exports/methods.js`, `exports/pseudocode.js`), the methods with
 *   the dataset's facts and Cellucid's citation; for an agent while the
 *   dataset is set to names and summaries only, both said of each step as
 *   the data guard lets it out (`describe.js` `historyAsSent`).
 * - `history.saved.list`, `history.saved.delete`: the saved states of this
 *   browser, listed and one removed (`autosave.js` `removeSavedStates`, the
 *   one way they are removed, which has an autosave out of room write again).
 * - `history.share`: a session file of what the parameters chose
 *   (`share-scope.js`: the histories and branches included, with their values, the
 *   current state only or the steps only, notes, conversations, Recently
 *   deleted, times, the dataset's source, results), downloaded; or the
 *   starting view of the dataset in a person's own catalog
 *   (`session/published-default.js`), with the entry its `datasets.json` takes.
 * - `history.save`: the same choice kept as a named saved state of this
 *   browser (`dataset-history.js` `saveAs`).
 *
 * Each reads the history shown when it runs (`histories.current()`), so it is
 * provided once for the page.
 *
 * @module app/history/persistence-actions
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { SAVE_DEFAULTS, SHARE_DEFAULTS } from '../session/share-scope.js';
import { shareScopeOf } from '../actions/definitions/history.js';
import { HISTORY_SENTENCES, STARTING_VIEW, nameKey } from './model.js';
import { methodsParagraph } from './exports/methods.js';
import { historyAsSent } from './describe.js';
import { libraryAddress } from '../../data/library/library-address.js';
import { historyPseudocode } from './exports/pseudocode.js';
import { historyScript } from './exports/script/index.js';
import { branchPath } from './exports/step-text.js';
import { fileNameEnding } from '../utils/download.js';
import { pageVersion } from '../utils/page-version.js';
import { quoteName } from '../actions/targets/names.js';
import { sha256Hex } from '../../utils/sha256.js';
import { joinFailure, sayFailure } from '../../utils/errors.js';
import { HISTORY_WAITS_FOR_DATASET } from '../../words/no-dataset.js';

/** How the name of a session file ends. */
export const SESSION_FILE_ENDING = '.cellucid-session';

/** Why what is shown is no starting view (`session-serializer.js` `writeStartingView`), each in words for the person. */
const STARTING_VIEW_REFUSALS = new Set([
  'starting-view-computed-shown', 'starting-view-dataset-id', 'starting-view-made-content', 'starting-view-mapping', 'starting-view-some-cells',
]);

/**
 * The saved states of this browser for the action `type`, refused where they
 * cannot be read: an agent is never told there are none.
 *
 * @param {import('./current.js').SavedHistories} savedStates
 * @param {string} type
 */
export async function savedStatesFor(savedStates, type) {
  try {
    return await savedStates.list({ pressed: true });
  } catch (error) {
    throw new ActionRefused(joinFailure('The saved states could not be read', sayFailure(error)), { code: 'saved-states-unread', type });
  }
}

/**
 * The refusal of an id no saved state here has. One asked for by its name is
 * answered with its id; else every id is said, each with its name.
 *
 * @param {string} id
 * @param {ReadonlyArray<{id: string, name: string|null}>} states
 * @param {string} type - The action asked
 */
export function noSuchSavedState(id, states, type) {
  const named = states.filter(state => state.name !== null && nameKey(state.name) === nameKey(id));
  const listed = named.length > 0
    ? `a saved state is given by its id, and ${quoteName(id)} is ${named.map(state => quoteName(state.id)).join(' or ')}`
    : states.length === 0 ? 'none is saved'
      : `the saved states are ${states.map(state => `${quoteName(state.id)}${state.name === null ? '' : ` (${quoteName(state.name)})`}`).join(', ')}`;
  return new ActionRefused(`No saved state of this browser has the id ${quoteName(id)}; ${listed} (history_saved_list).`, { code: 'no-such-saved-state', type });
}

/**
 * Provide the history's persistence actions on `dispatcher`. Returns what
 * stops providing them.
 *
 * @param {{
 *   dispatcher: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   histories: ReturnType<typeof import('./dataset-history.js').createDatasetHistories>,
 *   serializer: import('../session/session-serializer.js').SessionSerializer,
 *   datasetFacts: () => object,
 *   citation: () => Promise<string|null>,
 *   download: (blob: Blob, filename: string) => void,
 *   source?: () => object|null,
 *   version?: () => string|null,
 * }} options - `datasetFacts`: the facts the methods name (`ui/modules/state/dataset-facts.js`);
 *   `citation`: Cellucid's citation (APA), or null when it cannot be read; `source`: where the dataset was opened
 *   from (`session/dataset-source-record.js`), by which a script names its file
 */
export function providePersistenceActions({ dispatcher, histories, serializer, datasetFacts, citation, download, source = () => null, version = () => pageVersion() }) {
  function shown(type) {
    const history = histories.current();
    if (history === null || history.active === null) {
      throw new ActionRefused(HISTORY_WAITS_FOR_DATASET, { code: 'history-not-started', type });
    }
    return history;
  }

  /** One of a history's branches, by its id or name. */
  function branchNamed(record, branch) {
    const found = record.branches.find(candidate => candidate.id === branch)
      ?? record.branches.find(candidate => nameKey(candidate.name) === nameKey(branch));
    if (found === undefined) {
      throw new ActionRefused(HISTORY_SENTENCES.noBranch({ ref: branch, names: record.branches.map(candidate => candidate.name) }), { code: 'no-such-branch' });
    }
    return found;
  }

  const idName = record => ({ id: record.id, name: record.name });

  /**
   * What a text covers: a history's record (its name or id; the one in use when left out), the branch named (null:
   * what is shown) and what the answer says of it: both by name, and the last step told.
   */
  function covered(history, { history: tree = null, branch: ref = null }) {
    const record = history.historyRecord(tree ?? history.active.id);
    const branch = ref === null ? null : branchNamed(record, ref).id;
    const told = branchPath(record, { branch });
    return { record, branch, names: { history: idName(record), branch: idName(told.branch), to: told.steps.at(-1).id } };
  }

  /** The starting view of the open dataset, downloaded, and what the catalog's entry of it is given. */
  async function shareStartingView({ dataset_id: asked = null, file: name = null }, { signal, saveFile }) {
    const { blob, datasetId } = await serializer.writeStartingView({ datasetId: asked, signal }).catch(error => {
      throw STARTING_VIEW_REFUSALS.has(error?.code) ? new ActionRefused(error.message, { code: error.code, type: 'history.share', cause: error }) : error;
    });
    const file = fileNameEnding(name ?? datasetId, SESSION_FILE_ENDING);
    const session = { path: encodeURIComponent(file), bytes: blob.size, sha256: await sha256Hex(new Uint8Array(await blob.arrayBuffer())) };
    (saveFile ?? download)(blob, file);
    return { file, bytes: blob.size, content: STARTING_VIEW, histories: [], steps: 0, catalog_entry: { id: datasetId, session } };
  }

  const stops = [
    dispatcher.provide('history.methods', async (params, { meta }) => {
      const history = shown('history.methods');
      const { record, branch, names } = covered(history, params);
      const text = methodsParagraph({
        history: meta?.summariesOnly === true ? historyAsSent(record, history.catalog) : record, branch, dataset: datasetFacts(), version: version(), cellucidCitation: await citation(), catalog: history.catalog,
      });
      return { ...names, text };
    }),
    dispatcher.provide('history.pseudocode', async (params, { meta }) => {
      const history = shown('history.pseudocode');
      const { record, branch, names } = covered(history, params);
      const text = historyPseudocode({ history: meta?.summariesOnly === true ? historyAsSent(record, history.catalog) : record, branch, dataset: datasetFacts(), version: version() });
      return { ...names, text };
    }),
    dispatcher.provide('history.script', async (params, { meta }) => {
      const history = shown('history.script');
      const { record, branch, names } = covered(history, params);
      const withheld = meta?.summariesOnly === true;
      const { text, packages, left } = historyScript({
        history: withheld ? historyAsSent(record, history.catalog) : record, branch, catalog: history.catalog, withheld,
        stateAt: (step, domain) => history.shapeAt(step, domain, record.id),
        dataset: datasetFacts(), source: params.file === undefined ? source() : { kind: 'file', name: params.file }, library: libraryAddress(), version: version(),
        inFile: record.id === history.active.id ? null : record.id,
      });
      return { ...names, text, packages, left_out: left };
    }),
    dispatcher.provide('history.saved.list', async () => {
      const saved = await savedStatesFor(histories.savedStates, 'history.saved.list');
      const ofShown = await Promise.all(saved.map(state => histories.savedStates.isOfShown(state)));
      return {
        saved: saved.map((state, index) => ({
          id: state.id, kind: state.kind, name: state.name, dataset: { id: state.dataset.id, name: state.dataset.name },
          this_dataset: ofShown[index],
          created_at: state.createdAt, updated_at: state.updatedAt, steps: state.steps,
          histories: state.histories, bytes: state.bytes, openable: state.openable, in_file: state.inFile,
        })),
      };
    }),
    dispatcher.provide('history.saved.delete', async ({ saved: id }) => {
      const refuse = (code, message) => new ActionRefused(message, { code, type: 'history.saved.delete' });
      const inUse = held => refuse('saved-state-in-use',
        `The saved state ${quoteName(id)} is in use by ${held === 'this-tab' ? 'this tab' : 'another open tab'}, which keeps writing it; it can be removed once that tab closes.`);
      const states = await savedStatesFor(histories.savedStates, 'history.saved.delete');
      const state = states.find(entry => entry.id === id);
      if (state === undefined) throw noSuchSavedState(id, states, 'history.saved.delete');
      // An open tab writes it (`removeSavedStates`): removed now, its next step would write it again, or it is lost once that tab closes.
      if (state.held !== 'none') throw inUse(state.held);
      if ((await histories.savedStates.remove(id)).removed !== 1) {
        // Free when it was listed: another tab has taken it since, or removed it itself (then it is gone, as asked), or
        // the browser's storage failed.
        const left = (await savedStatesFor(histories.savedStates, 'history.saved.delete')).find(entry => entry.id === id);
        if (left !== undefined && left.held !== 'none') throw inUse(left.held);
        if (left !== undefined) throw refuse('saved-state-not-removed', `This browser did not remove the saved state ${quoteName(id)}, which is still listed; try again.`);
      }
      return { saved: id, name: state.name, dataset: state.dataset?.name ?? null, steps: state.steps };
    }),
    dispatcher.provide('history.share', async (params, { signal, saveFile }) => {
      const history = shown('history.share');
      if (params.content === STARTING_VIEW) return shareStartingView(params, { signal, saveFile });
      const scope = shareScopeOf(params);
      let { histories: trees, branches } = SHARE_DEFAULTS;
      if (params.include !== undefined) {
        trees = [];
        branches = [];
        for (const entry of params.include) {
          const record = history.historyRecord(entry.history);
          trees.push(record.id);
          if (entry.branches !== undefined) {
            branches.push({ history: record.id, branches: entry.branches.map(ref => branchNamed(record, ref).id) });
          }
        }
        if (branches.length === 0) branches = 'main-and-shown';
      }
      const { blob, shared, written } = await serializer.writeShare({ choice: { ...scope, histories: trees, branches }, signal });
      const facts = datasetFacts();
      const file = fileNameEnding(params.file ?? facts.name ?? 'Cellucid history', SESSION_FILE_ENDING);
      (saveFile ?? download)(blob, file);
      // What the file holds of the history is no longer lost by leaving it (`dataset-history.js` `unkept`).
      histories.markSaved(written, { file: true });
      return {
        file, bytes: blob.size, content: shared.scope.content,
        histories: shared.history.histories.map(idName),
        steps: shared.history.histories.reduce((sum, history) => sum + history.steps.length - 1, 0),
      };
    }),
    dispatcher.provide('history.save', async (params, { signal }) => {
      shown('history.save');
      const { content, results } = shareScopeOf({ ...SAVE_DEFAULTS, ...params });
      const saved = await histories.savedStates.saveAs(params.name ?? null, { content, results, signal });
      return { saved: saved.id, name: saved.name, content: saved.content, bytes: saved.bytes, steps: saved.steps };
    }),
  ];
  return () => { for (const stop of stops) stop(); };
}
