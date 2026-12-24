/**
 * @fileoverview The start: the window an ordinary visit begins with, which
 * the logo in the sidebar's head calls up again at any time, and the
 * beginning, the empty viewer's same ways to open data
 * (`opening-progress-view.js` shows it).
 *
 * Both draw one view of the page (`start-ways.js`): what is open, or opening
 * and how far; the person's last datasets (`app/library/my-datasets.js`); a
 * file, a folder; the samples as their catalog lists them, no file of a
 * sample read for it.
 *
 * - The window is an app dialog (`components/app-dialog.js`): Escape, the
 *   backdrop and the filled button of what is open close it, and closing it
 *   changes nothing. It opens with the first control focused, without its
 *   ring until a key is pressed.
 * - A choice closes it once nothing more is asked before the dataset opens:
 *   the browser's file dialog closed without a file leaves the window.
 * - A press before the page's data controls exist (`connect`) waits for
 *   them, shown as the opening it will be; a newer press replaces it.
 * - **Start over** stops what is opening, closes the dataset and ends the
 *   connection it came from; the work on it stays with it, first in the
 *   list. The window then stands as on a first visit. Work this browser
 *   does not keep is asked about first (`unkept-work-guard.js`). A viewer a
 *   notebook opened has none: its dataset is the notebook's.
 *
 * @module ui/onboarding/start-window
 */

import { wireAppDialog } from '../components/app-dialog.js';
import { createStartWays } from './start-ways.js';
import { startQuotes } from './quotes.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { describeMenuItem, reopenWay } from '../modules/my-datasets/model.js';
import { localHandlesAvailable } from '../../library/local-file-handles.js';
import { opensAs } from '../../library/my-datasets.js';
import { beginOpening, getOpeningProgress } from '../../../data/opening-progress.js';
import { explainedSentence, isExplainedFailure } from '../../../data/data-source.js';
import { holdStartupFor } from '../../../utils/startup-sequence.js';
import { formatAgo, formatPercent } from '../../../utils/format-units.js';
import { isCancellation } from '../../../utils/abort.js';
import { sayFailure } from '../../../utils/errors.js';
import { notices } from '../../../utils/notices.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';
import { webStorage } from '../../../utils/web-storage.js';

/** The last datasets the window lists; one fewer beside what is open, so it stays whole on a laptop's screen. */
const RECENT_ROWS = 4;
/** The progress of what opens is drawn at most this often. */
const PROGRESS_EVERY_MS = 200;
const QUOTE_KEY = 'cellucid:start-quote';

/**
 * What the window asks of the page once its data controls exist.
 *
 * @typedef {Object} StartParts
 * @property {() => {id: string|null, name: string, facts: string}|null} shown - The dataset open now
 * @property {(entry: Object, options: {goesOn: true, chosen: () => void}) => Promise<boolean>} openRecent - `initMyDatasets().open`
 * @property {(listener: (view: Object) => void) => (() => void)} followRecent - `initMyDatasets().follow`
 * @property {() => void} openAllRecent
 * @property {(id: string, name: string) => Promise<boolean>} openSample
 * @property {(kind: 'file'|'folder') => Promise<Object|null>} pickLocal
 * @property {(pick: Object) => Promise<boolean>} openLocalPick
 * @property {() => Promise<boolean>} closeDataset - Closes it and ends its connection; whether nothing is open now
 */

/** The quotation after the one of the last visit. */
function nextQuote() {
  const storage = webStorage('localStorage');
  let last = -1;
  try {
    last = Number.parseInt(storage?.getItem(QUOTE_KEY) ?? '-1', 10);
  } catch {
    // None is remembered: the first.
  }
  const at = Number.isInteger(last) ? (last + 1) % startQuotes.length : 0;
  try {
    storage?.setItem(QUOTE_KEY, String(at));
  } catch {
    // The next visit shows this one again.
  }
  return startQuotes[at];
}

/** How far an opening is, in a word. */
function progressWords(snapshot) {
  if (snapshot.retrying) return 'Retrying…';
  if (snapshot.percent !== null) return formatPercent(snapshot.percent);
  return snapshot.amount ?? 'Opening…';
}

/**
 * @param {{
 *   dialog: HTMLDialogElement, logo: HTMLButtonElement, offersStartOver: boolean,
 *   progress?: ReturnType<typeof getOpeningProgress>, now?: () => number,
 *   chosen?: () => void,
 * }} options - `offersStartOver`: not in a viewer a notebook opened. `chosen`: a dataset was chosen here
 */
export function createStart({ dialog, logo, offersStartOver, chosen = () => {}, progress = getOpeningProgress(), now = Date.now }) {
  const doc = dialog.ownerDocument;
  const window = /** @type {Window & typeof globalThis} */ (doc.defaultView);
  const wired = wireAppDialog(dialog);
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
  /** The dataset the start opened by itself, and when it was last open before that. @type {{id: string, when: string}|null} */
  let resumed = null;
  /** The dataset that did not open by itself. @type {string|null} */
  let unopened = null;
  /** @type {ReadonlyArray<Object>|null} */
  let samples = [];
  let samplesProblem = /** @type {string|null} */ (null);
  let sampleSource = /** @type {{list: () => Promise<ReadonlyArray<Object>>, again: () => void}|null} */ (null);
  let closing = false;
  /** Whether no key and no pointer was used in the open window yet. */
  let untouched = false;

  const choose = () => {
    wired.close();
    chosen();
  };
  const on = {
    onCarryOn: () => wired.close(),
    onStartOver: () => void startOver(),
    onRecent: id => {
      const entry = recent.entries.find(each => each.id === id);
      if (entry !== undefined) void press(entry.name, own => own.openRecent(entry, { goesOn: true, chosen: choose }));
    },
    onAll: () => void press(null, own => {
      wired.close();
      own.openAllRecent();
    }),
    onPick: kind => void press(null, async own => {
      const pick = await own.pickLocal(kind);
      if (pick === null) return;
      choose();
      await own.openLocalPick(pick);
    }),
    onSample: id => {
      const sample = samples?.find(each => each.id === id);
      if (sample === undefined) return;
      choose();
      void press(sample.name, own => own.openSample(id, sample.name));
    },
    onSamplesAgain: () => {
      sampleSource?.again();
      void readSamples();
    },
  };
  const inWindow = createStartWays(doc, on);
  const beginning = createStartWays(doc, on);
  /** @type {HTMLElement} */ (dialog.querySelector('.welcome-body')).prepend(inWindow.root);

  const quote = nextQuote();
  /** @type {HTMLElement} */ (dialog.querySelector('.start-quote')).textContent = quote.text;
  const author = /** @type {HTMLElement} */ (dialog.querySelector('.start-quote-author'));
  author.textContent = quote.author;
  author.title = quote.source;
  // The wordmark leads to the site from a page served elsewhere; there it would only load the page anew.
  if (window.location.hostname === 'www.cellucid.com') dialog.querySelector('.start-site')?.removeAttribute('href');

  /** The dataset open now, or the opening under way over the empty viewer or the open one. */
  function describeNow() {
    const snapshot = progress.snapshot();
    if (snapshot !== null && snapshot.state === 'running') return { head: 'Opening', name: snapshot.title, facts: progressWords(snapshot) };
    const open = parts?.shown() ?? null;
    if (open === null) return null;
    return { head: 'Open now', name: open.name, facts: [open.facts, resumed?.id === open.id ? resumed.when : null].filter(Boolean).join(' · ') };
  }

  function render() {
    clearTimeout(drawTimer);
    drawTimer = null;
    const nowOpen = describeNow();
    const openId = parts?.shown()?.id ?? null;
    if (openId === unopened) unopened = null;
    const openIds = [openId, nowOpen === null ? null : resumed?.id];
    const at = now();
    const view = {
      now: nowOpen,
      startOver: offersStartOver && nowOpen !== null && !closing,
      recent: recent.entries.filter(entry => !openIds.some(id => opensAs(entry, id))).slice(0, nowOpen === null ? RECENT_ROWS : RECENT_ROWS - 1).map(entry => {
        const words = describeMenuItem(entry, { now: at, current: false, way: recent.way(entry) });
        return { id: entry.id, ...words, ...(unopened === entry.id ? { hint: 'Did not open' } : {}) };
      }),
      samples,
      samplesProblem,
    };
    inWindow.render(view);
    beginning.render({ ...view, now: null, startOver: false });
    if (untouched && dialog.open) focusFirst();
  }

  /** The first choice takes the focus: the filled button, whose fill says by itself that Enter presses it. */
  function focusFirst() {
    const first = inWindow.first();
    dialog.toggleAttribute('data-quiet-focus', first.classList.contains('welcome-btn-primary'));
    if (doc.activeElement !== first) first.focus({ preventScroll: true });
  }

  /**
   * Do what was pressed, once the page can: at once when its controls exist
   * (inside the press, where a browser opens its file dialog). `title`: what
   * opens, shown as opening while it waits; null when that is not known yet.
   *
   * @param {string|null} title
   * @param {(own: StartParts) => unknown} act
   */
  async function press(title, act) {
    const mine = ++presses;
    waiting?.dismiss();
    waiting = null;
    try {
      if (parts === null) {
        const shownAs = title === null ? null : beginOpening({ title, step: 'Starting Cellucid', saysOutcome: false });
        waiting = shownAs;
        await live;
        if (mine !== presses || shownAs?.cancelled) return;
        // What it opens has joined by the next task: the opening is its own from then on.
        void yieldToMacrotask().then(() => shownAs?.dismiss());
      }
      await act(/** @type {StartParts} */ (parts));
    } catch (error) {
      if (isCancellation(error)) return;
      console.error('[Start] What was pressed failed:', error);
      notices.error(sayFailure(error), { category: 'data' });
    }
  }

  async function startOver() {
    if (closing) return;
    closing = true;
    render();
    try {
      progress.cancel();
      await press(null, own => own.closeDataset());
      resumed = null;
    } finally {
      closing = false;
      render();
      if (dialog.open) inWindow.first().focus();
    }
  }

  async function readSamples() {
    if (sampleSource === null) return;
    samples = null;
    samplesProblem = null;
    render();
    try {
      samples = (await sampleSource.list()).map(({ id, name, stats, dimensions }) => ({ id, name, cells: stats.n_cells, dimensions: dimensions ?? null }));
    } catch (error) {
      if (isCancellation(error)) return;
      samples = [];
      samplesProblem = isExplainedFailure(error) ? explainedSentence(error) : 'The samples could not be listed.';
    }
    render();
  }

  /** A drawing of the progress under way; the end of an opening is drawn at once. @type {ReturnType<typeof setTimeout>|null} */
  let drawTimer = null;
  const stops = [
    progress.subscribe(snapshot => {
      if (snapshot === null) return;
      if (snapshot.state === 'running') {
        drawTimer ??= setTimeout(render, PROGRESS_EVERY_MS);
        return;
      }
      render();
    }),
  ];

  /**
   * Show the window; what else the start shows waits until it is closed
   * (`utils/startup-sequence.js`).
   *
   * @returns {Promise<void>} Resolves once it is closed
   */
  function show() {
    if (dialog.open) return Promise.resolve();
    // Asked for anew elsewhere meanwhile (the panel's Try again), they are here now.
    if (samplesProblem !== null) void readSamples();
    render();
    /** @type {Promise<void>} */
    const closed = new Promise(resolve => { dialog.addEventListener('close', () => resolve(), { once: true }); });
    holdStartupFor(closed, { close: () => wired.close() });
    wired.open(null, { focus: inWindow.first() });
    untouched = true;
    focusFirst();
    return closed;
  }
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  for (const used of ['keydown', 'pointerdown']) {
    dialog.addEventListener(used, () => {
      untouched = false;
      dialog.removeAttribute('data-quiet-focus');
    }, { signal });
  }
  logo.addEventListener('click', () => void show(), { signal });
  setControlAvailability(logo, null);
  render();

  return Object.freeze({
    /** The empty viewer's ways to open data. @type {HTMLElement} */
    beginning: beginning.root,
    show,
    close: () => wired.close(),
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
    /** List the samples with `list`; `again` has them asked for anew after a failure. */
    setSamples(source) {
      sampleSource = source;
      void readSamples();
    },
    /** The start opens `entry` by itself. */
    resumes(entry) {
      resumed = { id: entry.id, when: formatAgo(entry.lastOpenedAt, now()).long };
    },
    /**
     * `entry` is not open after the start opened it: its row says so, and its
     * press tries again. Canceled, or replaced by a newer choice, it did not fail.
     */
    didNotOpen(entry) {
      resumed = null;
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
        recent = { entries: view.entries, way: view.way };
        render();
      }));
      connected();
    },
    /** What is open changed: draw it. */
    refresh: render,
    destroy() {
      lifecycle.abort();
      clearTimeout(drawTimer);
      for (const stop of stops) stop();
      wired.destroy();
      beginning.root.remove();
      inWindow.root.remove();
    },
  });
}
