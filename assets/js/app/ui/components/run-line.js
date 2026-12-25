/**
 * @fileoverview The line at a Run, one for every form that runs something: a
 * Compute row's (`compute/ui/family-row.js`) and an analysis's
 * (`analysis/ui/analysis-types/base/form-based-analysis.js`).
 *
 * At rest the line says what its form has to say of the run to come (`say`).
 * While a run goes it says that instead (`show`): what it does, how far it is
 * and the time left; its (i) holds the rest as a table. The room of the line
 * is held while it is empty, Run keeps its place, its width and its word, and
 * Cancel lies on its right end while a run goes: nothing beside or below them
 * moves.
 *
 * What moves several times a second is seen, not read out: a screen reader is
 * told each step and each quarter of the way.
 *
 * @module ui/components/run-line
 */

import { formatPercent, formatRemaining } from '../../../utils/format-units.js';
import { writeText } from '../../utils/dom-utils.js';
import { createButton, createInfoTip, createStatusLine, renderFactList } from './controls.js';
import { createFittedWords } from './fitted-words.js';

/** A run under way is read out at each of these shares of its way, in percent. */
const QUARTER = 25;

/**
 * The time a run has left, as its line and its (i) say it: on the line in one
 * unit, its largest ("~45 s", "~12 min", "~1.3 h"), off by at most half that
 * unit, so that the longest line fits the narrowest sidebar; in the (i) in
 * full ("~99 h 24 min"). Null where it is not known yet.
 *
 * @param {number|null} ms
 * @returns {{line: string, words: string}|null}
 */
export const timeLeft = ms => (ms === null ? null : { line: formatRemaining(ms, { compact: true }), words: formatRemaining(ms) });

/**
 * The line of a run under way: what it is doing (`steady`, in fewer words
 * `short`), what moves with its progress (`moving`, none while nothing is
 * known of it), the line as it is read out (`announced`), and what it is
 * doing in full where the line has room for less (`full`, else '').
 *
 * @typedef {{steady: string, short: string, moving: string[], announced: string, full: string}} RunParts
 */

/**
 * @param {{doing: string, short?: string, spoken?: string, percent: number|null, remainingMs: number|null}} run - `short`: the
 *   run in a few words, where what it does names something of the person's; `spoken`: what it does in full, where the line
 *   never has the room for it
 * @returns {RunParts}
 */
export function runLineParts({ doing, short = doing, spoken = doing, percent, remainingMs }) {
  const full = spoken === doing ? '' : spoken;
  if (percent === null) return { steady: doing, short, moving: [], announced: spoken, full };
  const passed = Math.floor(percent);
  const left = timeLeft(remainingMs);
  const quarters = Math.floor(passed / QUARTER) * QUARTER;
  return {
    steady: doing,
    short,
    moving: [formatPercent(passed), ...(left === null ? [] : [left.line])],
    announced: quarters === 0 ? spoken : `${spoken} · ${formatPercent(quarters)}`,
    full,
  };
}

/** A run under way in the words of its line, the fullest first: the time left goes before the share, and what it does is said short last. */
export function runLineWords({ steady, short, moving }) {
  const lines = [steady, short].flatMap(doing => [[doing, ...moving], [doing, ...moving.slice(0, 1)]]);
  return [...new Set(lines.map(line => line.join(' · ')))];
}

/**
 * What the line of a run says.
 *
 * @typedef {Object} RunShown
 * @property {string} title - What runs, for Cancel's name ("Cancel Leiden")
 * @property {RunParts} parts - `runLineParts`
 * @property {Array<{label: string, value: string}>} rows - The table behind the (i)
 */

/**
 * @param {Object} options
 * @param {string} options.tip - The line's (i), a key of the tip registry
 * @param {string} options.label - The (i)'s accessible name
 * @param {boolean} [options.tipStands=false] - The (i) says something of its own while the line has nothing behind it
 * @param {HTMLButtonElement|null} [options.run=null] - Run, which its owner makes and listens to; null where nothing is run
 * @param {() => void} options.onCancel - Cancel was pressed, of the run shown
 */
export function createRunLine({ tip, label, tipStands = false, run = null, onCancel }) {
  const status = createStatusLine();
  const info = createInfoTip({ tip, label });
  // First under the tip's title: what the line has no room for.
  const why = document.createElement('p');
  why.className = 'info-tip-now run-line-why';
  why.dataset.infoTipLive = '';
  const rows = document.createElement('dl');
  rows.className = 'fact-list run-line-rows';
  rows.dataset.infoTipLive = '';
  info.popover.querySelector('.info-tip-header')?.after(why, rows);
  const line = document.createElement('div');
  line.className = 'run-line';
  line.append(status.root, info.button);

  const cancel = createButton({ label: 'Cancel', variant: 'secondary', className: 'run-cancel', onClick: () => onCancel() });
  // A double click on it is one press: the second click never lands on the Run it uncovers.
  cancel.dataset.singlePress = '';
  cancel.hidden = true;
  const actions = document.createElement('div');
  actions.className = 'run-actions';
  if (run !== null) actions.append(run, cancel);

  /** What the form says while no run goes. */
  let standing = { words: '', tone: 'muted', sentence: '', rows: [] };
  /** The run under way, or null. @type {RunShown|null} */
  let shown = null;
  let write = status.set;
  const words = createFittedWords(status.root, text => write(text));

  function detail(sentence, facts, title = sentence) {
    status.root.title = title;
    writeText(why, sentence);
    renderFactList(rows, facts);
    info.button.hidden = !tipStands && sentence === '' && facts.length === 0;
  }

  function draw() {
    if (shown !== null) {
      const { parts } = shown;
      write = text => status.move(text, parts.announced, 'info');
      words.say(runLineWords(parts));
      detail('', shown.rows, parts.full);
      return;
    }
    const { tone } = standing;
    write = text => status.set(text, tone);
    words.say(standing.words);
    detail(standing.sentence, standing.rows);
  }

  return {
    /** The line with its (i). */
    line,
    /** The line's words, a polite live region. */
    said: status.root,
    /** What the (i) opens: the sentence and the table it holds. */
    popover: info.popover,
    why,
    rows,
    /** Run with Cancel on its right end; empty where nothing is run. */
    actions,
    run,
    cancel,

    /**
     * What the form says of a run to come, shown while none goes.
     *
     * @param {string|readonly string[]} text - In few words; of several, the fullest first
     * @param {'muted'|'info'|'success'|'warning'|'danger'} tone
     * @param {{sentence?: string|null, rows?: Array<{label: string, value: string}>}} [behind] - What the (i) holds
     */
    say(text, tone, { sentence = null, rows: facts = [] } = {}) {
      standing = { words: text, tone, sentence: sentence ?? '', rows: facts };
      if (shown === null) draw();
    },

    /**
     * The run under way, as it is now; null once none goes, and the line is
     * the form's again.
     *
     * @param {RunShown|null} next
     */
    show(next) {
      const ends = shown !== null && next === null;
      shown = next;
      if (next !== null) {
        const name = `Cancel ${next.title}`;
        if (cancel.title !== name) cancel.title = name;
        if (cancel.getAttribute('aria-label') !== name) cancel.setAttribute('aria-label', name);
      }
      // A Cancel that goes while the keyboard is on it hands the keyboard to Run.
      if (ends && cancel.ownerDocument.activeElement === cancel) run?.focus({ preventScroll: true });
      cancel.hidden = next === null;
      if (ends || next !== null) draw();
    },

    /** The panel is gone. */
    destroy() {
      words.stop();
    },
  };
}
