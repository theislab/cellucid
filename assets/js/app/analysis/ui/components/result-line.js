/**
 * @fileoverview The one status line of an analysis's shown result, under its
 * Run: a few words of a known length, so it fits the narrowest panel on one
 * line, in the tone of the most pressing thing it holds; its (i) holds the
 * rest as a table (what the run decided, a group left out and why, the cells
 * it used, how the open cells were chosen) and the buttons that act on it.
 * One line a result, however much the run has to say: the interface's rule
 * of one short status line a control.
 *
 * @module analysis/ui/components/result-line
 */

import { createButton, createInfoTip, createStatusLine, renderFactList } from '../../../ui/components/controls.js';

/**
 * The tones a fact of a result takes, least pressing first. The line takes
 * the most pressing of what it holds; a fact that only informs (`info`)
 * leaves it muted, since the line's color says that something needs a look.
 *
 * @type {ReadonlyArray<'muted'|'info'|'warning'|'danger'>}
 */
const TONES = Object.freeze(['muted', 'info', 'warning', 'danger']);

/**
 * The tone of a line that holds facts of these tones.
 *
 * @param {ReadonlyArray<'muted'|'info'|'warning'|'danger'|null|undefined>} tones
 * @returns {'muted'|'warning'|'danger'}
 */
export function mostPressingTone(tones) {
  let at = 0;
  for (const tone of tones) {
    if (tone === null || tone === undefined) continue;
    const rank = TONES.indexOf(tone);
    if (rank < 0) throw new TypeError(`Unknown result tone "${tone}"`);
    at = Math.max(at, rank);
  }
  const tone = TONES[at];
  return tone === 'info' ? 'muted' : tone;
}

/**
 * @typedef {{label: string, value: string}} ResultFact - One row of the (i)'s table: a word or two, and the sentence
 * @typedef {{label: string, onClick: () => void}} ResultAction - A button under the table
 * @typedef {{text: string, tone?: 'muted'|'info'|'warning'|'danger', facts?: ResultFact[], actions?: ResultAction[]}} ResultSay
 */

/**
 * @returns {{root: HTMLDivElement, line: HTMLParagraphElement, set: (say: ResultSay|null) => void}}
 *   `set(null)` hides the line (no result shown).
 */
export function createResultLine() {
  const status = createStatusLine({ tone: 'muted' });
  status.root.classList.add('analysis-result-line');
  const info = createInfoTip({ tip: 'analysis-result', label: 'About the result shown' });
  // What this result holds, first under the tip's title (`data-info-tip-live`).
  const facts = document.createElement('dl');
  facts.className = 'fact-list analysis-result-facts';
  facts.dataset.infoTipLive = '';
  const actions = document.createElement('div');
  actions.className = 'analysis-result-actions';
  actions.dataset.infoTipLive = '';
  info.popover.querySelector('.info-tip-header')?.after(facts, actions);
  const row = document.createElement('div');
  row.className = 'status-line-row';
  row.append(status.root, info.button);
  const root = document.createElement('div');
  root.className = 'status-line-detailed analysis-result-status';
  root.append(row, info.popover);
  root.hidden = true;
  /**
   * The buttons shown, by their words: the line is said again several times
   * a result (each refining pass), and a button that stays is the same
   * element, so a press on it keeps its click (`ui/core/press-hold.js`); it
   * runs what was said last.
   * @type {Map<string, {button: HTMLButtonElement, run: () => void}>}
   */
  let shownActions = new Map();
  function showActions(list) {
    const next = new Map();
    const buttons = list.map((action) => {
      let entry = shownActions.get(action.label);
      if (entry === undefined) {
        const made = { button: null, run: action.onClick };
        made.button = createButton({ label: action.label, variant: 'quiet', onClick: () => made.run() });
        made.button.dataset.infoTipClose = '';
        entry = made;
      }
      entry.run = action.onClick;
      next.set(action.label, entry);
      return entry.button;
    });
    shownActions = next;
    const current = [...actions.children];
    if (current.length !== buttons.length || current.some((button, at) => button !== buttons[at])) actions.replaceChildren(...buttons);
  }
  return {
    root,
    line: status.root,
    set(say) {
      if (say === null) {
        status.set('', 'muted');
        renderFactList(facts, []);
        showActions([]);
        root.hidden = true;
        return;
      }
      if (typeof say.text !== 'string' || say.text === '') throw new TypeError('A result line says something');
      status.set(say.text, mostPressingTone([say.tone]));
      renderFactList(facts, (say.facts ?? []).map(fact => ({ label: fact.label, value: '', lines: [fact.value] })));
      // A button acts on the result and closes the (i): what it starts is said on the line (`data-info-tip-close`).
      showActions(say.actions ?? []);
      actions.hidden = actions.childElementCount === 0;
      root.hidden = false;
    },
  };
}
