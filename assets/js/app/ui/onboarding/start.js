/**
 * @fileoverview The start: the ways to open data in the empty viewer, which
 * an ordinary visit begins with (`opening-progress-view.js` shows them), and
 * **Start over**, which comes back to them from anywhere.
 *
 * The ways (`start-ways.js`) are part of the page, never a dialog over it:
 * the person's last datasets (`app/library/my-datasets.js`); a file, a
 * folder; the samples as their catalog lists them, no file of a sample read
 * for it.
 *
 * - A press before the page's data controls exist (`connect`) waits for
 *   them, shown as the opening it will be; a newer press replaces it. What
 *   the browser asks the person (which file, leave to read one) it asks only
 *   shortly after the press, so that is asked at once, and only the opening
 *   waits.
 * - **Start over**, where the Session panel opens data, stops what is
 *   opening, closes the dataset and ends the connection it came from; the
 *   work on it stays with it, first in the list. Work this browser does not
 *   keep is asked about first (`unkept-work-guard.js`). It is there while
 *   something is open or opening, and never in a page of someone else's: a
 *   notebook's viewer and an embed show the dataset their page chose.
 *
 * @module ui/onboarding/start
 */

import { createStartWays } from './start-ways.js';
import { datasetKind, describeMenuItem, reopenWay, standingView } from '../modules/my-datasets/model.js';
import { askToReadKept, localHandlesAvailable } from '../../library/local-file-handles.js';
import { beginOpening, getOpeningProgress } from '../../../data/opening-progress.js';
import { explainedSentence, isExplainedFailure } from '../../../data/data-source.js';
import { isCancellation } from '../../../utils/abort.js';
import { sayFailure } from '../../../utils/errors.js';
import { notices } from '../../../utils/notices.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';

/** The last datasets listed: with a file, a folder and the samples they stay whole on a laptop's screen. */
const RECENT_ROWS = 4;

/**
 * What the start asks of the page once its data controls exist.
 *
 * @typedef {Object} StartParts
 * @property {() => {id: string|null}|null} shown - The dataset open now
 * @property {(entry: Object, options: {goesOn: true, chosen: () => void}) => Promise<boolean>} openRecent - `initMyDatasets().open`
 * @property {(listener: (view: Object) => void) => (() => void)} followRecent - `initMyDatasets().follow`
 * @property {() => void} openAllRecent
 * @property {(id: string, name: string) => Promise<boolean>} openSample
 * @property {(pick: Object) => Promise<boolean>} openLocalPick
 * @property {() => Promise<boolean>} closeDataset - Closes it and ends its connection; whether nothing is open now
 */

/**
 * @param {{
 *   doc?: Document, startOver?: {button: HTMLButtonElement, next: HTMLElement}|null,
 *   progress?: ReturnType<typeof getOpeningProgress>, now?: () => number,
 *   chosen?: () => void, pickLocal: import('../modules/local-picks.js').LocalPicks['pick'],
 * }} options - `startOver`: its button in the Session panel, and the control the keyboard goes on with once it is gone;
 *   null in a page of someone else's. `chosen`: a dataset was chosen here. `pickLocal`: the browser's dialog for a file
 *   or a folder, which the page has from its first moment
 */
export function createStart({ doc = document, startOver = null, pickLocal, chosen = () => {}, progress = getOpeningProgress(), now = Date.now }) {
  const window = /** @type {Window & typeof globalThis} */ (doc.defaultView);
  const handlesAvailable = localHandlesAvailable(window);
  /** The page's parts, once its controls exist. @type {StartParts|null} */
  let parts = null;
  let connected = () => {};
  const live = new Promise(resolve => { connected = () => resolve(undefined); });
  /** Which press is the newest: an earlier one that waits gives way to it. */
  let presses = 0;
  /** The opening shown for a press that waits. @type {ReturnType<typeof beginOpening>|null} */
  let waiting = null;
  /** My datasets as last read (`initMyDatasets().follow`); before its first read, what the start read itself. */
  let recent = { entries: /** @type {ReadonlyArray<Object>} */ ([]), way: entry => reopenWay(entry, { handlesAvailable, handles: null }) };
  /** The dataset that did not open by itself. @type {string|null} */
  let unopened = null;
  /** Null until their list is read, so its room is there from the first frame. @type {ReadonlyArray<Object>|null} */
  let samples = null;
  let samplesProblem = /** @type {string|null} */ (null);
  let sampleSource = /** @type {{list: () => Promise<ReadonlyArray<Object>>, again: () => void}|null} */ (null);
  let closing = false;
  const on = {
    onRecent: id => {
      const entry = recent.entries.find(each => each.id === id);
      if (entry === undefined) return;
      const asked = parts === null ? askFor(entry) : undefined;
      void press(entry.name, (own, picked) => own.openRecent(entry, { goesOn: true, chosen, picked }), asked);
    },
    onAll: () => void press(null, own => own.openAllRecent()),
    onPick: kind => {
      void press(null, async (own, pick) => {
        if (pick === null) return;
        chosen();
        await own.openLocalPick(pick);
      }, pickLocal(kind));
    },
    onSample: id => {
      const sample = samples?.find(each => each.id === id);
      if (sample === undefined) return;
      chosen();
      void press(sample.name, own => own.openSample(id, sample.name));
    },
    onSamplesAgain: () => {
      sampleSource?.again();
      void readSamples();
    },
  };
  const beginning = createStartWays(doc, on);

  function render() {
    const openId = parts?.shown()?.id ?? null;
    if (openId === unopened) unopened = null;
    const at = now();
    beginning.render({
      recent: recent.entries.slice(0, RECENT_ROWS).map(entry => {
        const words = describeMenuItem(entry, { now: at, current: false, way: recent.way(entry) });
        return { id: entry.id, ...words, ...(unopened === entry.id ? { hint: 'Did not open' } : {}) };
      }),
      samples,
      samplesProblem,
    });
    drawStartOver();
  }

  /** Start over is there while something is open or opening. */
  function drawStartOver() {
    if (startOver === null) return;
    startOver.button.hidden = (parts?.shown() ?? null) === null && progress.snapshot()?.state !== 'running';
  }

  /**
   * Ask the person now what the browser needs of them to open `entry`: leave
   * to read its file, or the file again where none is kept.
   *
   * @returns {Promise<import('../modules/local-picks.js').LocalPick|null|undefined>} What was chosen again, null for
   *   nothing; undefined where it need not be chosen
   */
  async function askFor(entry) {
    if (entry.source.kind !== 'file') return undefined;
    if (recent.way(entry) !== 'choose' && await askToReadKept(entry.source.dataset)) return undefined;
    return pickLocal(datasetKind(entry) === 'folder' ? 'folder' : 'file');
  }

  /**
   * Do what was pressed, once the page can: at once when its controls exist.
   * `title`: what opens, shown as opening while it waits; null when that is
   * not known yet.
   *
   * @param {string|null} title
   * @param {(own: StartParts, answer: any) => unknown} act - Hears what the person answered to `asked`
   * @param {Promise<unknown>} [asked] - What the browser asks the person, asked for in the press itself
   */
  async function press(title, act, asked) {
    const mine = ++presses;
    waiting?.dismiss();
    waiting = null;
    // Read below, once the page can act; a refusal is told there, and is nobody's where a newer press took this one's place.
    asked?.catch(() => {});
    try {
      if (parts === null) {
        const shownAs = title === null ? null : beginOpening({ title, step: 'Starting Cellucid', saysOutcome: false });
        waiting = shownAs;
        await live;
        if (mine !== presses || shownAs?.cancelled) return;
        // What it opens has joined by the next task: the opening is its own from then on.
        void yieldToMacrotask().then(() => shownAs?.dismiss());
      }
      const answer = asked === undefined ? undefined : await asked;
      if (mine !== presses) return;
      await act(/** @type {StartParts} */ (parts), answer);
    } catch (error) {
      if (isCancellation(error)) return;
      console.error('[Start] What was pressed failed:', error);
      notices.error(sayFailure(error), { category: 'data' });
    }
  }

  async function closeWhatIsOpen() {
    if (startOver === null || closing) return;
    closing = true;
    try {
      progress.cancel();
      await press(null, own => own.closeDataset());
    } finally {
      closing = false;
      drawStartOver();
      // The button went with what was open: the keyboard goes on in the list, where that is first.
      if (startOver.button.hidden && [null, doc.body, startOver.button].includes(doc.activeElement)) startOver.next.focus();
    }
  }

  async function readSamples() {
    samples = sampleSource === null ? [] : null;
    samplesProblem = null;
    render();
    if (sampleSource === null) return;
    try {
      samples = (await sampleSource.list()).map(({ id, name, stats, dimensions }) => ({ id, name, cells: stats.n_cells, dimensions: dimensions ?? null }));
    } catch (error) {
      if (isCancellation(error)) return;
      samples = [];
      samplesProblem = isExplainedFailure(error) ? explainedSentence(error) : 'The samples could not be listed.';
    }
    render();
  }

  const lifecycle = new AbortController();
  startOver?.button.addEventListener('click', () => void closeWhatIsOpen(), { signal: lifecycle.signal });
  const stops = [progress.subscribe(drawStartOver)];
  render();

  return Object.freeze({
    /** The empty viewer's ways to open data. @type {HTMLElement} */
    beginning: beginning.root,
    /** Whether something was pressed: the start then opens nothing by itself. */
    get pressed() {
      return presses > 0;
    },
    /** The person's last datasets, as the start read them before the page's controls exist. */
    setRecent(entries) {
      if (parts !== null) return;
      recent = { ...recent, entries };
      render();
    },
    /** List the samples with `list`; `again` has them asked for anew after a failure. Null: this page has none. */
    setSamples(source) {
      sampleSource = source;
      void readSamples();
    },
    /**
     * `entry` is not open after the start opened it: its row says so, and its
     * press tries again. Canceled, or replaced by a newer choice, it did not fail.
     */
    didNotOpen(entry) {
      const state = progress.snapshot()?.state;
      if ((parts?.shown() ?? null) === null && state !== 'running' && state !== 'cancelled') unopened = entry.id;
      render();
    },
    /** The datasets it lists, for the find field: opened as a press here opens them. @returns {Array<{name: string, note: string, choose: () => void}>} */
    datasets() {
      const openId = parts?.shown()?.id ?? null;
      return [
        ...recent.entries.filter(entry => entry.id !== openId).map(({ id, name }) => ({ name, note: 'My datasets', choose: () => on.onRecent(id) })),
        ...(samples ?? []).filter(sample => sample.id !== openId).map(({ id, name }) => ({ name, note: 'Sample', choose: () => on.onSample(id) })),
      ];
    },
    /** The page's data controls exist: what was pressed meanwhile goes on. */
    connect(own) {
      parts = own;
      stops.push(own.followRecent(view => {
        recent = { entries: standingView(view, recent).entries, way: view.way };
        render();
      }));
      connected();
    },
    /** What is open changed. */
    refresh() {
      // Asked for anew elsewhere meanwhile (the panel's Try again), the samples are here now.
      if (samplesProblem !== null && (parts?.shown() ?? null) === null) void readSamples();
      else render();
    },
    destroy() {
      lifecycle.abort();
      for (const stop of stops) stop();
      beginning.root.remove();
    },
  });
}
