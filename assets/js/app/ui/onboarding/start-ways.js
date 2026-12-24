/**
 * @fileoverview The ways to open data, as one block: what is open or
 * opening now, the person's last datasets, a file, a folder, the samples.
 * The start's window and the empty viewer both show it
 * (`start-window.js`), each its own.
 *
 * `render(view)` draws what changed: a list whose rows are the same keeps
 * them, so a press and the focus are never lost to a redrawing, and the
 * line of what opens follows its progress in place.
 *
 * @module ui/onboarding/start-ways
 */

import { createButton } from '../components/controls.js';
import { formatCompactCount, formatCountOf } from '../../../utils/format-units.js';
import { dimensionsLabel } from '../../../words/dimension-names.js';

/** The rows held for the samples while their list is read, so that nothing under the person's pointer moves once it answered. */
const SAMPLE_ROWS_HELD = 12;

/**
 * @typedef {Object} StartWaysView
 * @property {{head: string, name: string, facts: string}|null} now - What is open, or opening
 * @property {boolean} startOver - Whether Start over is offered
 * @property {ReadonlyArray<{id: string, label: string, hint: string, title: string}>} recent - The last datasets, without the open one
 * @property {ReadonlyArray<{id: string, name: string, cells?: number|null, dimensions?: ReadonlyArray<number>|null}>|null} samples -
 *   Null while their list is read; empty where the page has none
 * @property {string|null} samplesProblem - Why their list could not be read
 */

/**
 * @param {Document} doc
 * @param {{onCarryOn: () => void, onStartOver: () => void, onRecent: (id: string) => void, onAll: () => void,
 *   onPick: (kind: 'file'|'folder') => void, onSample: (id: string) => void, onSamplesAgain: () => void}} on -
 *   Each runs inside the person's press
 * @returns {{root: HTMLElement, render: (view: StartWaysView) => void, first: () => HTMLElement}} `first`: the
 *   control the keyboard starts on
 */
export function createStartWays(doc, on) {
  function element(tag, className, text = null) {
    const made = doc.createElement(tag);
    made.className = className;
    if (text !== null) made.textContent = text;
    return made;
  }

  /** A block under its heading, with the quiet action beside the heading. */
  function block(className, heading, action = null) {
    const root = element('section', className);
    const head = element('div', 'start-head');
    const title = element('h3', 'start-heading', heading);
    head.append(title);
    if (action !== null) head.append(action);
    root.append(head);
    return { root, title };
  }

  /** One of the large buttons: a name, and what belongs to it. */
  function largeButton(title, facts, onClick) {
    const button = element('button', 'welcome-btn');
    button.type = 'button';
    const text = element('span', 'welcome-btn-text');
    const name = element('span', 'welcome-btn-title', title);
    const desc = element('span', 'welcome-btn-desc', facts);
    text.append(name, desc);
    button.append(text);
    button.addEventListener('click', onClick);
    return { button, name, desc };
  }

  function row(className, parts, { title, onClick }) {
    const button = element('button', `start-row ${className}`);
    button.type = 'button';
    button.title = title;
    button.append(...parts);
    button.addEventListener('click', onClick);
    return button;
  }

  const root = element('div', 'start-ways');

  const startOver = createButton({
    label: 'Start over', variant: 'quiet', className: 'start-over',
    title: 'Close the dataset and go back to the start. The work on it is kept with it.', onClick: () => on.onStartOver(),
  });
  const now = block('start-now', '', startOver);
  const carryOn = largeButton('', '', () => on.onCarryOn());
  carryOn.button.classList.add('welcome-btn-primary', 'start-carry-on');
  now.root.append(carryOn.button);

  const recent = block('start-recent', 'My datasets', createButton({
    label: 'All…', variant: 'quiet', className: 'start-all', title: 'Every dataset opened in this browser', onClick: () => on.onAll(),
  }));
  const recentRows = element('div', 'start-rows');
  recent.root.append(recentRows);

  const open = element('div', 'start-open');
  const file = largeButton('Open a file…', 'AnnData, Seurat, 10x, session', () => on.onPick('file'));
  const folder = largeButton('Open a folder…', 'Zarr, 10x outs, Xenium', () => on.onPick('folder'));
  file.button.classList.add('start-open-file');
  folder.button.classList.add('start-open-folder', 'welcome-btn-link');
  open.append(file.button, folder.button);

  const samples = block('start-samples', 'Samples');
  const sampleRows = element('div', 'start-rows start-sample-rows');
  const samplesProblem = element('p', 'start-problem');
  const problemText = element('span', '');
  samplesProblem.append(problemText, createButton({ label: 'Try again', variant: 'quiet', onClick: () => on.onSamplesAgain() }));
  samples.root.append(sampleRows, samplesProblem);

  root.append(now.root, recent.root, open, samples.root);

  /** What each list was last drawn with. */
  const drawn = new Map();
  function drawRows(list, key, rows) {
    if (drawn.get(list) === key) return;
    drawn.set(list, key);
    list.replaceChildren(...rows());
  }

  function render(view) {
    now.root.hidden = view.now === null;
    if (view.now !== null) {
      now.title.textContent = view.now.head;
      carryOn.name.textContent = view.now.name;
      carryOn.desc.textContent = view.now.facts;
    }
    startOver.hidden = !view.startOver;
    recent.root.hidden = view.recent.length === 0;
    drawRows(recentRows, JSON.stringify(view.recent), () => view.recent.map(({ id, label, hint, title }) => {
      const button = row('start-recent-row', [element('span', 'start-name', label), element('span', 'start-facts', hint)], { title, onClick: () => on.onRecent(id) });
      button.dataset.datasetId = id;
      return button;
    }));
    // The one filled button is what most will press: carry on, else open the first file.
    const first = view.now === null && view.recent.length === 0;
    file.button.classList.toggle('welcome-btn-primary', first);
    file.button.classList.toggle('welcome-btn-link', !first);
    samples.root.hidden = view.samples !== null && view.samples.length === 0 && view.samplesProblem === null;
    samplesProblem.hidden = view.samplesProblem === null;
    problemText.textContent = view.samplesProblem ?? '';
    sampleRows.hidden = view.samplesProblem !== null;
    sampleRows.setAttribute('aria-busy', String(view.samples === null));
    drawRows(sampleRows, JSON.stringify(view.samples), () => (view.samples === null
      ? Array.from({ length: SAMPLE_ROWS_HELD }, () => {
        const held = element('div', 'start-row start-sample-row', ' ');
        held.setAttribute('aria-hidden', 'true');
        return held;
      })
      : view.samples.map(sample => {
        const cells = sample.cells ?? null;
        const button = row('start-sample-row', [
          element('span', 'start-name', sample.name),
          element('span', 'start-maps', dimensionsLabel(sample.dimensions)),
          element('span', 'start-facts start-size', cells === null ? '' : formatCompactCount(cells)),
        ], { title: cells === null ? `Open ${sample.name}` : formatCountOf(cells, 'cell'), onClick: () => on.onSample(sample.id) });
        button.dataset.sampleId = sample.id;
        return button;
      })));
  }

  return {
    root,
    render,
    first: () => (!now.root.hidden ? carryOn.button
      : !recent.root.hidden ? /** @type {HTMLElement} */ (recentRows.firstElementChild)
        : file.button),
  };
}
