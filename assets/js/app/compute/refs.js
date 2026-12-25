/**
 * @fileoverview Which computed results this tab and this browser's saved
 * states refer to: what keeps a result's bytes in the dataset's computed
 * store (`data/kept/computed-store.js`, kept by reference: what no holder
 * refers to goes at once).
 *
 * Two kinds of holder, both said through the reader (`computedRefer`):
 *
 * - **the tab**: every result a step of the open history names, in any
 *   branch and in what was recently deleted, mounted or not. So an undo, a
 *   redo and a restore from Recently deleted find the bytes while the
 *   dataset is open. It goes with the tab.
 * - **a saved state**: what its history keeps for a later visit. The
 *   results a person asked for are kept wherever a kept step names them
 *   (a result with a final element); what was computed on the way to them
 *   (a result of intermediates alone: a neighbor graph, a PCA) is kept where
 *   work goes on from, each branch's tip and the head.
 *
 * Both are worked out from the `computed` values the steps name, each read
 * once (a value never changes under its hash), and said again only when the
 * set of results differs. With the results a holder names go the scopes
 * they are computed on (their digests): the store keeps a scope's cells
 * for as long as a holder names it, so a result that is named and not made
 * (one of a session opened as recipes, one removed for room) can be made
 * for as long as its history is there.
 *
 * The steps that made a result (`stepsThatMade`) are also where what it was
 * computed from is found again: the labels of a field of the person's own as
 * a step read them (`labelsKeptOf`), an array a step pushed (`pushes.js`).
 *
 * @module app/compute/refs
 */

import { everyStep } from '../history/step-records.js';
import { valuesAt } from '../history/tree.js';
import { resultsMadeBy } from './computed-value.js';
import { ownLabelsIn } from './own-fields.js';

const COMPUTED = 'computed';

/**
 * The steps of the open history whose outcome names the result `id`, in any
 * branch and in what was recently deleted.
 *
 * @param {{allHistories: () => object[]}|null|undefined} history
 * @param {string} id
 * @returns {Generator<any, void>}
 */
export function* stepsThatMade(history, id) {
  for (const tree of history?.allHistories() ?? []) {
    for (const step of everyStep(tree)) if (resultsMadeBy(step.outcome).includes(id)) yield step;
  }
}

/**
 * What the field of the person's own shown under `name` said of the cells
 * for each step that made the result `id`, as the History keeps it: the
 * `field-overlays` value the step read (`own-fields.js` `ownLabelsIn`), its
 * arrays brought back from storage where they are out of memory. A step
 * whose value holds no such field is passed over.
 *
 * @param {{pool: object, allHistories: () => object[]}|null|undefined} history
 * @param {string} id
 * @param {string} name
 * @returns {AsyncGenerator<import('./own-fields.js').OwnLabels, void>}
 */
export async function* labelsKeptOf(history, id, name) {
  const seen = new Set();
  for (const step of stepsThatMade(history, id)) {
    const hash = step.reads['field-overlays'];
    if (typeof hash !== 'string' || seen.has(hash) || !history.pool.has(hash)) continue;
    seen.add(hash);
    const labels = ownLabelsIn(await history.pool.read(hash), name);
    if (labels !== null) yield labels;
  }
}

/**
 * The results of other datasets the recipes of `history` read (a basis made
 * on a reference, `MethodPlan.inner`): every result a recipe of a `computed`
 * value of the history names as an input, but those the values hold
 * themselves, sorted. A reference's store keeps those it holds for the
 * dataset open (`reference-source.js` `referenceHolder`).
 *
 * @param {{pool: object, allHistories: () => object[], shownHashes: () => Record<string, string>}|null} history
 * @returns {string[]}
 */
export function referenceResultsOf(history) {
  if (history === null || history === undefined) return [];
  const own = new Set();
  const read = new Set();
  const look = hash => {
    if (hash === undefined || !history.pool.has(hash)) return;
    for (const result of history.pool.get(hash)?.results ?? []) {
      own.add(result.id);
      for (const input of result.recipe?.inputs ?? []) if ('result' in (input.from ?? {})) read.add(input.from.result);
    }
  };
  look(history.shownHashes()[COMPUTED]);
  for (const tree of history.allHistories()) {
    look(tree.rootValues?.[COMPUTED]);
    for (const step of tree.steps.values()) {
      look(step.before[COMPUTED]);
      look(step.after[COMPUTED]);
    }
  }
  return [...read].filter(id => !own.has(id)).sort();
}

/** A result a person asked for: one of its elements is final. */
const isFinal = result => result.elements.some(element => element.role === 'final');

/**
 * @param {{
 *   refer: (holder: {kind: 'tab'}|{kind: 'history', id: string}, ids: string[], scopes: string[]) => Promise<unknown>,
 *   forget: (id: string) => Promise<unknown>,
 *   onError?: (error: unknown) => void,
 * }} options - `refer`: the reader's `computedRefer` of the dataset shown; `forget(id)`: the saved state `id`
 *   is gone, with what only it referred to
 */
export function createComputedRefs({ refer, forget, onError = () => {} }) {
  if (typeof refer !== 'function' || typeof forget !== 'function') throw new TypeError('The references of computed results need refer() and forget().');
  /** What each `computed` value names: every result, the final ones, and the scope each is computed on (null: every cell). @type {Map<string, {all: string[], finals: string[], scopes: Map<string, string|null>}>} */
  const named = new Map();
  /** What each holder was last told, as text. @type {Map<string, string>} */
  const told = new Map();
  /** One call a holder at a time, each telling what holds when it runs. @type {Promise<unknown>} */
  let turn = Promise.resolve();

  function namedBy(pool, hash) {
    let ids = named.get(hash);
    if (ids === undefined) {
      const value = pool.has(hash) ? pool.get(hash) : null;
      const results = value?.results ?? [];
      ids = Object.freeze({
        all: results.map(result => result.id), finals: results.filter(isFinal).map(result => result.id),
        scopes: new Map(results.map(result => [result.id, result.recipe?.scope?.cells ?? null])),
      });
      // A value the pool does not hold yet (a saved history still being read) is asked again.
      if (value !== null) named.set(hash, ids);
    }
    return ids;
  }

  /**
   * The results the histories of `history` name: `tab`, every one a step of
   * any history names (what was recently deleted and a paused draft
   * included); `kept`, what a saved state of it keeps.
   *
   * @param {{pool: object, allHistories: () => object[], shownHashes: () => Record<string, string>}} history
   * @returns {{tab: string[], kept: string[], scopes: Map<string, string|null>}} `scopes`: the scope of each result named
   */
  function resultsOf(history) {
    const pool = history.pool;
    const tab = new Set();
    const kept = new Set();
    const scopes = new Map();
    const whole = hash => {
      if (hash === undefined) return;
      const ids = namedBy(pool, hash);
      for (const id of ids.all) tab.add(id);
      for (const [id, scope] of ids.scopes) scopes.set(id, scope);
    };
    const keep = (hash, everything) => {
      if (hash === undefined) return;
      const ids = namedBy(pool, hash);
      for (const id of everything ? ids.all : ids.finals) kept.add(id);
      for (const [id, scope] of ids.scopes) scopes.set(id, scope);
    };
    whole(history.shownHashes()[COMPUTED]);
    for (const tree of history.allHistories()) {
      whole(tree.rootValues?.[COMPUTED]);
      whole(tree.paused?.draft?.[COMPUTED]);
      for (const step of tree.steps.values()) {
        whole(step.before[COMPUTED]);
        whole(step.after[COMPUTED]);
      }
      for (const entry of tree.journal) {
        if (entry.purged) continue;
        for (const step of [...entry.before.steps, ...entry.after.steps]) {
          whole(step.before[COMPUTED]);
          whole(step.after[COMPUTED]);
        }
      }
      if (tree.removed !== null) continue;
      keep(tree.rootValues?.[COMPUTED], false);
      for (const step of tree.steps.values()) {
        keep(step.before[COMPUTED], false);
        keep(step.after[COMPUTED], false);
        // Where work goes on from: a branch's tip, and the head, with everything the state there names.
        if (step.children.length === 0 || step.id === tree.headId) keep(valuesAt(tree, step.id)[COMPUTED], true);
      }
    }
    return { tab: [...tab].sort(), kept: [...kept].sort(), scopes };
  }

  /** The scopes the results `ids` are computed on (`scopes`: each result's), without every cell. */
  const scopesOf = (ids, scopes) => [...new Set(ids.map(id => scopes.get(id) ?? null).filter(digest => digest !== null))].sort();

  function tell(holder, ids, scopes) {
    const name = holder.kind === 'tab' ? 'tab' : `history:${holder.id}`;
    const digests = scopesOf(ids, scopes);
    const text = `${ids.join(' ')}|${digests.join(' ')}`;
    if (told.get(name) === text) return turn;
    told.set(name, text);
    turn = turn.then(() => refer(holder, ids, digests)).catch(error => {
      // Told again at the next change.
      if (told.get(name) === text) told.delete(name);
      onError(error);
    });
    return turn;
  }

  return Object.freeze({
    resultsOf,
    /**
     * Follow the open history: its holders are told now and after every
     * change that can name another result. `savedId()`: the saved state the
     * history is written into once it is listed among the saved states, or
     * null while there is none.
     *
     * @param {object} history - `createHistoryController`'s
     * @param {{savedId?: () => string|null|Promise<string|null>}} [options]
     * @returns {{sync: () => Promise<unknown>, namedBy: (id: string|null) => boolean, stop: () => void}} `sync`: tell now
     *   (the saved state was first written); `namedBy(id)`: whether the saved state `id` names all it keeps, or keeps
     *   nothing: what only the tab names is removed once the tab is gone (`data/kept/room.js` `collectKept`)
     */
    follow(history, { savedId = () => null } = {}) {
      told.clear();
      let telling = 0;
      let namedIn = null;
      const sync = async () => {
        if (history.destroyed) return;
        telling++;
        try {
          const { tab, kept, scopes } = resultsOf(history);
          const tabTold = tell({ kind: 'tab' }, tab, scopes);
          const id = await savedId();
          if (id === null || history.destroyed) return await tabTold;
          await tell({ kind: 'history', id }, kept, scopes);
          namedIn = id;
        } finally {
          telling--;
        }
      };
      const touches = (history, ids) => (ids ?? []).some(id => {
        const step = history?.steps.get(id);
        return step !== undefined && (step.before[COMPUTED] !== undefined || step.after[COMPUTED] !== undefined);
      });
      const stop = history.subscribe(event => {
        if (event.kind === 'step') {
          // A step that did not touch the domain names what its parent names.
          const tree = history.allHistories().find(each => each.id === event.history);
          if (!touches(tree, event.steps ?? [event.step])) return;
        } else if (!['edited', 'replayed', 'loaded', 'history'].includes(event.kind)) {
          return;
        }
        void sync().catch(onError);
      });
      void sync().catch(onError);
      return {
        sync,
        namedBy: id => (id !== null && namedIn === id && telling === 0) || history.destroyed || resultsOf(history).kept.length === 0,
        stop,
      };
    },
    /**
     * A saved state was made of `history` as it is now (a named save): it
     * refers to what it keeps of it. `content`: what it holds
     * (`session/share-scope.js`): the whole history; the state shown alone
     * (every result that state names: work goes on from it); or the steps
     * alone, which name no value.
     *
     * @param {string} id
     * @param {object} history
     * @param {{content?: 'history'|'state'|'steps'}} [options]
     */
    keep(id, history, { content = 'history' } = {}) {
      if (content === 'steps') return turn;
      const shown = history.shownHashes()[COMPUTED];
      const whole = resultsOf(history);
      const ids = content === 'history' ? whole.kept : shown === undefined ? [] : [...namedBy(history.pool, shown).all].sort();
      return tell({ kind: 'history', id }, ids, whole.scopes);
    },
    /**
     * Saved states are gone: so are what only they referred to.
     * @param {Iterable<string>} ids
     */
    drop(ids) {
      for (const id of ids) {
        told.delete(`history:${id}`);
        turn = turn.then(() => forget(id)).catch(onError);
      }
      return turn;
    },
  });
}
