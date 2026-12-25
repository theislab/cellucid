/**
 * @fileoverview The ways to open data, as one block: the person's last
 * datasets, a file, a folder, the samples. The empty viewer shows it
 * (`start.js`), on the canvas itself.
 *
 * `render(view)` draws what changed: a list whose rows are the same keeps
 * them, so a press and the focus are never lost to a redrawing.
 *
 * @module ui/onboarding/start-ways
 */

import { createButton } from '../components/controls.js';
import { formatCompactCount, formatCountOf } from '../../../utils/format-units.js';
import { placeItems, writeText } from '../../utils/dom-utils.js';
import { dimensionsLabel } from '../../../words/dimension-names.js';

/** The rows held for the samples while their list is read, so that nothing under the person's pointer moves once it answered. */
const SAMPLE_ROWS_HELD = 12;
/** The places of a sample's row. */
const SAMPLE_PARTS = ['start-name', 'start-maps', 'start-facts start-size'];

/**
 * @typedef {Object} StartWaysView
 * @property {ReadonlyArray<{id: string, label: string, hint: string, title: string}>} recent - The last datasets
 * @property {ReadonlyArray<{id: string, name: string, cells?: number|null, dimensions?: ReadonlyArray<number>|null}>|null} samples -
 *   Null while their list is read; empty where the page has none
 * @property {string|null} samplesProblem - Why their list could not be read
 */

/**
 * @param {Document} doc
 * @param {{onRecent: (id: string) => void, onAll: () => void,
 *   onPick: (kind: 'file'|'folder') => void, onSample: (id: string) => void, onSamplesAgain: () => void}} on -
 *   Each runs inside the person's press
 * @returns {{root: HTMLElement, render: (view: StartWaysView) => void}}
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
    head.append(element('h2', 'start-heading', heading));
    if (action !== null) head.append(action);
    root.append(head);
    return root;
  }

  /** One of the large buttons: a name, and what belongs to it. */
  function largeButton(title, facts, onClick) {
    const button = element('button', 'brand-btn');
    button.type = 'button';
    const text = element('span', 'brand-btn-text');
    text.append(element('span', 'brand-btn-title', title), element('span', 'brand-btn-desc', facts));
    button.append(text);
    button.addEventListener('click', onClick);
    return button;
  }

  /** A dataset's row, with a place for each of `parts` (their classes). */
  function row(className, parts, onClick) {
    const button = element('button', `start-row ${className}`);
    button.type = 'button';
    button.append(...parts.map(part => element('span', part)));
    button.addEventListener('click', onClick);
    return button;
  }

  /** What a row says now, a text for each of its places. */
  function sayRow(button, title, texts) {
    button.title = title;
    texts.forEach((text, at) => writeText(button.children[at], text));
  }

  const root = element('div', 'start-ways');

  const recent = block('start-recent', 'My datasets', createButton({
    label: 'All…', variant: 'quiet', className: 'start-all', title: 'Every dataset opened in this browser', onClick: () => on.onAll(),
  }));
  const recentRows = element('div', 'start-rows');
  recent.append(recentRows);

  const open = element('div', 'start-open');
  const file = largeButton('Open a file…', 'AnnData, Seurat, 10x, session', () => on.onPick('file'));
  const folder = largeButton('Open a folder…', 'Zarr, 10x outs, Xenium', () => on.onPick('folder'));
  file.classList.add('start-open-file');
  folder.classList.add('start-open-folder', 'brand-btn-link');
  open.append(file, folder);

  const samples = block('start-samples', 'Samples');
  const sampleRows = element('div', 'start-rows start-sample-rows');
  const samplesProblem = element('p', 'start-problem');
  const problemText = element('span', '');
  samplesProblem.append(problemText, createButton({ label: 'Try again', variant: 'quiet', onClick: () => on.onSamplesAgain() }));
  samples.append(sampleRows, samplesProblem);

  root.append(recent, open, samples);

  function render(view) {
    // Who opened a dataset before begins with their list.
    const first = view.recent.length === 0;
    recent.hidden = first;
    // A row says when its dataset was opened last, which moves on by itself.
    placeItems(recentRows, view.recent, {
      idOf: ({ id }) => id,
      draw: ({ id }) => {
        const button = row('start-recent-row', ['start-name', 'start-facts'], () => on.onRecent(id));
        button.dataset.datasetId = id;
        return button;
      },
      write: (button, { label, hint, title }) => sayRow(button, title, [label, hint]),
    });
    // The one filled button is what most will press on their first visit.
    file.classList.toggle('brand-btn-primary', first);
    file.classList.toggle('brand-btn-link', !first);
    samples.hidden = view.samples !== null && view.samples.length === 0 && view.samplesProblem === null;
    samplesProblem.hidden = view.samplesProblem === null;
    problemText.textContent = view.samplesProblem ?? '';
    sampleRows.hidden = view.samplesProblem !== null;
    sampleRows.setAttribute('aria-busy', String(view.samples === null));
    if (view.samples === null) {
      // The room of the list to come: a row's own places, each with a space that no layout drops.
      placeItems(sampleRows, Array.from({ length: SAMPLE_ROWS_HELD }, (_, at) => at), {
        idOf: at => `held ${at}`,
        draw: () => {
          const held = element('div', 'start-row start-sample-row');
          held.append(...SAMPLE_PARTS.map(part => element('span', part, '\u00a0')));
          held.setAttribute('aria-hidden', 'true');
          return held;
        },
      });
    } else {
      placeItems(sampleRows, view.samples, {
        idOf: sample => `sample ${sample.id}`,
        draw: sample => {
          const button = row('start-sample-row', SAMPLE_PARTS, () => on.onSample(sample.id));
          button.dataset.sampleId = sample.id;
          return button;
        },
        write: (button, sample) => {
          const cells = sample.cells ?? null;
          sayRow(button, cells === null ? `Open ${sample.name}` : formatCountOf(cells, 'cell'),
            [sample.name, dimensionsLabel(sample.dimensions), cells === null ? '' : formatCompactCount(cells)]);
        },
      });
    }
  }

  return { root, render };
}
