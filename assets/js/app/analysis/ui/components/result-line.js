/**
 * @fileoverview The one status line of an analysis's shown result, under its
 * Run: a few words of a known length, so it fits the narrowest panel on one
 * line, in the tone of the most pressing thing it holds; its (i) holds the
 * rest as a table (what the run decided, a group left out and why, the cells
 * it used, how the open cells were chosen) and the buttons that act on it.
 * One line a result, however much the run has to say: the interface's rule
 * of one short status line a control. The one press the line itself asks for
 * (`press`) stands on it, after the (i). An analysis that draws by itself has
 * no Run, so its line says its run too, with Cancel as that press.
 *
 * @module analysis/ui/components/result-line
 */

import { createButton, createInfoTip, createStatusLine, renderFactList } from '../../../ui/components/controls.js';
import { createFittedWords } from '../../../ui/components/fitted-words.js';
import { writeText } from '../../../utils/dom-utils.js';

/**
 * The tones a fact of a result takes, least pressing first. The line takes
 * the most pressing of what it holds; a fact to weigh the numbers by that
 * nothing went wrong in (`info`) leaves it muted, since the line's color says
 * that something needs a look. A fact without a tone is no caution: it says
 * what was done.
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
 * @typedef {import('../../shared/result-facts.js').ResultFact} ResultFact
 * @typedef {import('../../shared/result-facts.js').ResultAction} ResultAction
 * @typedef {import('../../shared/result-facts.js').ResultSay} ResultSay
 * @typedef {ResultSay & {announced?: string|null, tone?: 'muted'|'info'|'warning'|'danger', press?: ResultAction|null}} LineSay -
 *   What the line says. `announced`: what is read out in its place, where the words move with a run
 */

/**
 * @param {{tip: string}} about - What the (i) says under the table (`ui/components/info-tips.js`)
 * @returns {{root: HTMLDivElement, line: HTMLParagraphElement, set: (say: LineSay|null) => void}}
 *   `set(null)` hides the line (no result shown).
 */
export function createResultLine({ tip }) {
  const status = createStatusLine({ tone: 'muted' });
  status.root.classList.add('analysis-result-line');
  const info = createInfoTip({ tip, label: 'About the result shown' });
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
  let write = status.set;
  const words = createFittedWords(status.root, text => write(text));
  /**
   * The buttons shown, by their words: the line is said again several times
   * a result (each refining pass), and a button that stays is the same
   * element, so a press on it keeps its click (`ui/core/press-hold.js`); it
   * runs what was said last.
   * @type {Map<string, {button: HTMLButtonElement, run: () => void}>}
   */
  let shownActions = new Map();
  /** The button on the line, made when first asked for and kept, and what it runs. @type {{button: HTMLButtonElement, run: () => void}|null} */
  let press = null;
  function showPress(action) {
    if (action === null) {
      if (press === null || press.button.hidden) return;
      // The keyboard stays on the line whose button it pressed.
      if (document.activeElement === press.button) info.button.focus({ preventScroll: true });
      press.button.hidden = true;
      return;
    }
    if (press === null) {
      const made = { button: null, run: action.onClick };
      made.button = createButton({ label: action.label, variant: 'quiet-primary', className: 'btn-compact', onClick: () => made.run() });
      // Its words change under the pointer (Cancel, Draw again): a double click is one press (`ui/core/press-guard.js`).
      made.button.dataset.singlePress = '';
      row.append(made.button);
      press = made;
    }
    press.run = action.onClick;
    // Said again at each step of a run: a press under way keeps its click.
    writeText(press.button, action.label);
    press.button.hidden = false;
  }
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
        write = text => status.set(text, 'muted');
        words.say('');
        renderFactList(facts, []);
        showActions([]);
        showPress(null);
        root.hidden = true;
        return;
      }
      if (say.text.length === 0) throw new TypeError('A result line says something');
      const { announced = null, tone } = say;
      write = announced === null ? text => status.set(text, mostPressingTone([tone])) : text => status.move(text, announced, tone);
      // Shown first: a line that is hidden has no width to fit its words to.
      root.hidden = false;
      renderFactList(facts, (say.facts ?? []).map(fact => ({ label: fact.label, value: '', lines: [fact.value] })));
      // A button acts on the result and closes the (i): what it starts is said on the line (`data-info-tip-close`).
      showActions(say.actions ?? []);
      actions.hidden = actions.childElementCount === 0;
      showPress(say.press ?? null);
      words.say(say.text);
    },
  };
}
