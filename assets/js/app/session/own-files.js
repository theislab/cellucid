/**
 * @fileoverview A person's own library files (gene sets, networks, interactions, cell type models; `data/library/`)
 * and the histories that name them.
 *
 * A step names such a file by its name and the digest of its content; the
 * content is kept in this browser. Here is what a history does with it:
 *
 * - **found** (`ownFilesOfStep`, `ownLibraryNamed`) in what each step was asked
 *   and gave, and in the analysis and computed values it touched;
 * - **carried** by a session file (`carriedLibrary`), and kept where one is
 *   opened (`keepCarriedLibrary`), so a result made with it can be made again;
 * - **not removed to make room** while the open history or a saved state of
 *   this browser names it (`createOwnFileRefs`).
 *
 * @module session/own-files
 */

import { everyStep } from '../history/step-records.js';
import { ownLibraryFileContent, takeLibraryFile } from '../../data/library/store.js';
import { ownFilesNamedIn } from '../../data/library/library-value.js';
import { referToLibraryFiles } from '../../data/kept/library-files.js';
import { holdTab, tabLock } from '../../data/kept/locks.js';
import { THIS_TAB } from '../../data/anndata/transcode/space.js';

/** The state domains whose values hold options and recipes, which name library files. */
const NAMING_DOMAINS = Object.freeze(['analysis', 'computed']);

/** What each value names, by its hash: a value never changes under it. @type {Map<string, ReadonlyMap<string, string|null>>} */
const namedByValue = new Map();
/** What most values name. @type {ReadonlyMap<string, string|null>} */
const NONE = new Map();

/** @typedef {(hash: string) => unknown} ValueOf - A state value by its hash, or undefined for one that is not here (its arrays may be named, not given) */

/** Add what `named` names to `found`: each digest under the first name it is met with. */
function add(found, named) {
  for (const [sha256, name] of named) found.set(sha256, found.get(sha256) ?? name);
  return found;
}

/**
 * The library files that can be a person's own and are named by the state
 * values of `side` (domain to hash, a step's `after` or the state shown).
 *
 * @param {Record<string, string>|null|undefined} side
 * @param {ValueOf} valueOf
 * @returns {Map<string, string|null>} digest to name; null: named by its digest alone (`ownFilesNamedIn`)
 */
export function ownFilesOfValues(side, valueOf) {
  const found = new Map();
  for (const domain of NAMING_DOMAINS) {
    const hash = side?.[domain];
    if (typeof hash !== 'string') continue;
    let named = namedByValue.get(hash);
    if (named === undefined) {
      const value = valueOf(hash);
      if (value === undefined) continue;
      named = ownFilesNamedIn(value);
      if (named.size === 0) named = NONE;
      namedByValue.set(hash, named);
    }
    add(found, named);
  }
  return found;
}

/**
 * The same of a step: what it was asked and gave, and the values it touched.
 *
 * @param {{params: unknown, outcome: unknown, before: Record<string, string>, after: Record<string, string>}} step
 * @param {ValueOf} valueOf
 */
export function ownFilesOfStep(step, valueOf) {
  const found = ownFilesNamedIn([step.params, step.outcome]);
  add(found, ownFilesOfValues(step.before, valueOf));
  return add(found, ownFilesOfValues(step.after, valueOf));
}

/**
 * The same of histories, those in Recently deleted included.
 *
 * @param {Iterable<object>} histories - records, or live histories
 * @param {ValueOf} valueOf
 */
export function ownLibraryNamed(histories, valueOf) {
  const found = new Map();
  for (const history of histories) {
    add(found, ownFilesOfValues(history.rootValues, valueOf));
    add(found, ownFilesOfValues(history.paused?.draft, valueOf));
    for (const step of everyStep(history)) add(found, ownFilesOfStep(step, valueOf));
  }
  return found;
}

/** The values of a history's pool, as they are looked at here: their arrays are not read. @returns {ValueOf} */
export const shapesOf = pool => hash => (pool.has(hash) ? pool.shape(hash) : undefined);

/**
 * The person's own files among those named, with their content, as
 * `history-file.js` `writeHistoryFile` takes them. One that is no longer in
 * this browser goes by its name alone, as its step holds it.
 *
 * @param {Map<string, string|null>} named - `ownLibraryNamed`'s
 * @returns {Promise<Array<{sha256: string, kind: string, file: string, content: Uint8Array}>>}
 */
export async function carriedLibrary(named) {
  const files = [];
  for (const [sha256, name] of named) {
    const file = await ownLibraryFileContent(sha256);
    if (file !== null) files.push({ sha256, kind: file.kind, file: name ?? file.name, content: file.content });
  }
  return files;
}

/**
 * Keep the person's own files a session carried: they are theirs here too.
 *
 * @param {Array<{sha256: string, kind: string, file: string, content: Uint8Array}>} files
 */
export async function keepCarriedLibrary(files) {
  for (const { sha256, kind, file, content } of files) await takeLibraryFile({ sha256, kind, name: file, content });
}

/**
 * Who names a person's own files: this tab (every step of its open history,
 * so an undo or a restore finds them) and each saved state of this browser.
 *
 * @param {{refer?: typeof referToLibraryFiles}} [options]
 */
export function createOwnFileRefs({ refer = referToLibraryFiles } = {}) {
  /** What each holder was last told, as text. @type {Map<string, string>} */
  const told = new Map();
  /** One call at a time, so that the last told is the last written. @type {Promise<unknown>} */
  let turn = Promise.resolve();

  function tell(id, named) {
    const digests = [...named.keys()].sort();
    const text = digests.join(' ');
    if ((told.get(id) ?? '') === text) return turn;
    told.set(id, text);
    const holder = id === THIS_TAB ? { id: `tab:${id}`, lock: tabLock(id) } : { id };
    turn = turn.then(async () => {
      if (holder.lock !== undefined) await holdTab(THIS_TAB);
      await refer(holder, digests);
    }).catch(() => told.delete(id));
    return turn;
  }

  return Object.freeze({
    /**
     * Follow the open history: its holders are told now and after every
     * change that can name another file. `savedId()`: the saved state it is
     * written into, once that is listed (`app/compute/refs.js` `follow`).
     *
     * @param {object} history - `createHistoryController`'s
     * @param {{savedId?: () => string|null|Promise<string|null>}} [options]
     * @returns {{sync: () => Promise<unknown>, stop: () => void}}
     */
    follow(history, { savedId = () => null } = {}) {
      told.clear();
      const sync = async () => {
        if (history.destroyed) return;
        const valueOf = shapesOf(history.pool);
        const named = add(ownLibraryNamed(history.allHistories(), valueOf), ownFilesOfValues(history.shownHashes(), valueOf));
        await tell(THIS_TAB, named);
        const id = await savedId();
        if (id !== null && !history.destroyed) await tell(id, named);
      };
      const stop = history.subscribe(event => {
        if (event.kind === 'step') {
          const steps = history.allHistories().find(each => each.id === event.history)?.steps;
          // Most steps name none, and then the holders name what they did.
          if (!(event.steps ?? [event.step]).some(id => steps?.has(id) && ownFilesOfStep(steps.get(id), shapesOf(history.pool)).size > 0)) return;
        } else if (!['edited', 'replayed', 'loaded', 'history'].includes(event.kind)) {
          return;
        }
        void sync();
      });
      void sync();
      return { sync, stop };
    },
    /** The saved state `id` was made of histories that name `named` (`ownLibraryNamed`). */
    keep: (id, named) => tell(id, named),
    /** Saved states are gone, and what they alone named may be removed for room. @param {Iterable<string>} ids */
    drop(ids) {
      for (const id of ids) {
        told.delete(id);
        turn = turn.then(() => refer({ id }, [])).catch(() => {});
      }
      return turn;
    },
  });
}
