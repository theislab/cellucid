/**
 * @fileoverview The one guard before the dataset shown is replaced, and
 * before the page is left, while work on it is not kept (with Autosave off,
 * opening another dataset would drop every step without a word).
 *
 * The work is not kept when the history shown holds steps (notes,
 * conversations, changes while paused) made since it was last saved and this
 * browser is not keeping them: Autosave switched off, no storage, no room, a
 * write that failed, or none possible yet (`dataset-history.js` `unkept`).
 * A storage that gives no answer yet is none of these: the work of a dataset
 * replaced is written once it answers, so nobody is asked, and only leaving
 * the page would lose it (`unkeptIfLeft`). A computed result that waits for
 * such a storage is lost either way (`computed-data.js` `waiting`): the store
 * that writes it closes with its dataset. Then:
 *
 * - **Opening another dataset** (the sample list, My datasets, a file, a
 *   link, a server, a catalog, a saved state or session file of another
 *   dataset, None, the benchmark, an agent's `dataset.open`) asks first, from
 *   the one place every replacement passes (`app/dataset/reload.js`, the
 *   benchmark's `benchmark-controls.js`): **Save…** (the
 *   history's Save file dialog; the opening waits for you to open it again),
 *   **Open anyway** or **Cancel**. Declined, the opening ends as cancelled and
 *   the dataset shown stays. Once a write keeps the work after all, the
 *   question is taken back and the opening goes on.
 * - **An agent's opening** is asked about through the app's one consent path
 *   (the dispatcher's confirmer, `ctx.confirm`: the person's card), not a
 *   dialog of its own (`app/ui/modules/dataset-open-action.js` sets
 *   `setAgentReplacementAsk`).
 * - **Reloading or closing the tab** gets the browser's leave-page question
 *   (`beforeunload`), in the same condition or while the storage gives no
 *   answer yet, or for the moment in which a computed result is made and only
 *   this page names it (`unnamed`): it would be removed as nobody's. Opening
 *   another dataset waits for that moment instead (`app/main.js`).
 *
 * Reading the same dataset again on other cells (Cells to open) keeps its
 * history and asks nothing.
 *
 * @module app/unkept-work-guard
 */

import { cancel, cancelled } from '../utils/abort.js';
import { formatCountOf } from '../utils/format-units.js';
import { listNames, plainSentence, quoteName } from './actions/targets/names.js';
import { ContractError } from '../utils/errors.js';

/**
 * Who asks for the agent's opening under way, or null when no agent is
 * opening a dataset: resolves to ask through the agent's consent path
 * (`text` → resolves to go on, throws when declined; `signal` takes the
 * question back).
 *
 * @type {(() => ((text: string, signal: AbortSignal) => Promise<void>)|null)|null}
 */
let agentAsk = null;

/**
 * Set who asks when the opening is an agent's (one at a time); returns the
 * remover, which removes only this one.
 *
 * @param {() => ((text: string, signal: AbortSignal) => Promise<void>)|null} ask
 * @returns {() => void}
 */
export function setAgentReplacementAsk(ask) {
  if (typeof ask !== 'function') throw new ContractError('replacement-ask-function', 'An agent replacement ask is a function.');
  if (agentAsk !== null) throw Object.assign(new Error('An agent replacement ask is set already.'), { code: 'replacement-ask-twice' });
  agentAsk = ask;
  return () => {
    if (agentAsk === ask) agentAsk = null;
  };
}

/** @type {Readonly<Record<Exclude<import('./history/autosave.js').NotKeeping, 'silent'>, string>>} */
const WHY = Object.freeze({
  off: 'Autosave in this browser is off',
  unavailable: 'this browser keeps nothing for this site',
  room: 'this browser has no room left to keep it',
  failed: 'the last write to this browser\'s storage failed',
  starting: 'this browser has not begun to keep the history yet',
  frame: 'inside another site\'s page, Cellucid keeps nothing of a linked session (Save… writes it to a file)',
});

/** @typedef {import('./history/dataset-history.js').UnkeptWork} UnkeptWork */

/**
 * The sentence that says what would be lost, its names marked as data
 * (`quoteName`): "The 4 steps on "Pancreas" are not kept: Autosave in this
 * browser is off." After a save that left some of them out, with what it
 * left out: "…is off, and your last save left out "Branch 2"." Where no step
 * was made since the last save, but a note or a conversation: "The last
 * changes on "Pancreas" are not kept: …"
 *
 * @param {UnkeptWork} unkept
 */
export function unkeptWorkSentence(unkept) {
  const on = unkept.dataset === null ? '' : ` on ${quoteName(unkept.dataset)}`;
  const steps = unkept.steps === 0 ? 'The last changes' : unkept.steps === 1 ? 'The step' : `The ${formatCountOf(unkept.steps, 'step')}`;
  const leftOut = unkept.leftOut.length === 0 ? '' : `, and your last save left out ${listNames(unkept.leftOut)}`;
  return `${steps}${on} ${unkept.steps === 1 ? 'is' : 'are'} not kept: ${WHY[unkept.why]}${leftOut}.`;
}

/**
 * The same of computed results that wait for this browser's storage: ""umap"
 * is not kept: this browser's storage has not answered yet."
 *
 * @param {ReadonlyArray<string>} results - Their names, one at least
 */
const waitingSentence = results => `${listNames(results)} ${results.length === 1 ? 'is' : 'are'} not kept: this browser's storage has not answered yet.`;

/**
 * The guard, for `app/main.js`.
 *
 * @param {{
 *   unkept: () => (UnkeptWork|null),
 *   unkeptIfLeft: () => (UnkeptWork|null),
 *   waiting: () => ReadonlyArray<string>,
 *   unnamed: () => boolean,
 *   onKept: (listener: () => void) => () => void,
 *   pressEnded: () => Promise<void>,
 *   ask: (question: {title: string, message: string, signal: AbortSignal}) => Promise<'save'|'open'|'cancel'>,
 *   save: () => void,
 * }} options - `unkept`, `unkeptIfLeft`: the work that replacing the dataset,
 *   or leaving the page, would lose now (`DatasetHistories`); `waiting`: the
 *   names of the computed results either would lose; `unnamed`: whether
 *   leaving the page would lose one whose step is kept
 *   (`DatasetHistories.resultsUnnamed`); `onKept`, told when a
 *   write may have changed one of them; `pressEnded`: settles once no press in
 *   the page is under way, its click handled; `ask`: the person's question
 *   (Save…, Open anyway, Cancel), closed when `signal` takes it back; `save`:
 *   open the history's Save file dialog
 */
export function createUnkeptWorkGuard({ unkept, unkeptIfLeft, waiting, unnamed, onKept, pressEnded, ask, save }) {
  /** What replacing the dataset would lose now, said; null for nothing. */
  const lostNow = () => {
    const work = unkept();
    const results = waiting();
    const said = [...(work === null ? [] : [unkeptWorkSentence(work)]), ...(results.length === 0 ? [] : [waitingSentence(results)])];
    return said.length === 0 ? null : said.join(' ');
  };

  /**
   * What `question` answers, or `kept` where the work was kept before it was answered: the question is taken back then,
   * never under a press: a Cancel the person has begun is their answer.
   *
   * @template T, K
   * @param {(signal: AbortSignal) => Promise<T>} question
   * @param {K} kept
   * @returns {Promise<T|K>}
   */
  async function unlessKept(question, kept) {
    const takeBack = new AbortController();
    const stop = onKept(async () => {
      if (lostNow() !== null) return;
      await pressEnded();
      if (lostNow() === null) cancel(takeBack, 'superseded', 'This browser keeps the work after all: nobody needs to be asked.');
    });
    try {
      const answer = await question(takeBack.signal);
      return takeBack.signal.aborted ? kept : answer;
    } catch (error) {
      if (takeBack.signal.aborted) return kept;
      throw error;
    } finally {
      stop();
    }
  }

  return Object.freeze({
    /**
     * Before the dataset shown is replaced by `to` (its name, null when no
     * listing named it yet) or closed (`closing`, None): resolves when it
     * may be, and throws a cancellation when the person keeps it (Save… or
     * Cancel, or an agent's opening declined).
     *
     * @param {{to?: string|null, closing?: boolean}} change
     */
    async confirmReplacement({ to = null, closing = false }) {
      const lost = lostNow();
      if (lost === null) return;
      const what = closing ? 'Closing the dataset' : to === null ? 'Opening another dataset' : `Opening ${quoteName(to)}`;
      const agent = agentAsk?.() ?? null;
      if (agent !== null) {
        try {
          await unlessKept(signal => agent(`${what} replaces the dataset shown. ${lost}`, signal), undefined);
        } catch (error) {
          throw cancelled('user', 'The person kept the dataset shown: its work is not kept.', error);
        }
        return;
      }
      const answer = await unlessKept(signal => ask({
        title: 'Your work is not kept',
        message: plainSentence(`${lost} ${what} replaces it.`),
        signal,
      }), 'open');
      if (answer === 'open') return;
      if (answer === 'save') save();
      throw cancelled('user', answer === 'save'
        ? 'The person is saving the work first; the dataset shown stays.'
        : 'The person kept the dataset shown.');
    },
    /** The page is being left (`beforeunload`): ask the browser's question when work would be lost. */
    onBeforeUnload(event) {
      if (unkeptIfLeft() === null && waiting().length === 0 && !unnamed()) return;
      event.preventDefault();
      // Older engines show their question only when this is set.
      event.returnValue = '';
    },
  });
}
