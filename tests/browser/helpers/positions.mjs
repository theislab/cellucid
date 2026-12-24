/**
 * What needs the live view's positions, as a person and an agent meet it,
 * for the walks of the two states without them (no dataset open:
 * `empty-dataset-state.spec.mjs`; a dataset with no embedding:
 * `layout-view-formats.spec.mjs`). One list, so both walks check every part:
 * a new part that needs positions is one more row here.
 */
import { expect } from './test.mjs';
import { noDatasetOpenTo, openADatasetTo } from '../../../assets/js/words/no-dataset.js';
import { noEmbeddingTo } from '../../../assets/js/app/compute/no-embedding.js';

/** Every control that needs positions, with what it does (the purpose its reason names). */
export const POSITION_CONTROLS = Object.freeze([
  { selector: '#split-keep-view-btn', purpose: 'keep views' },
  { selector: '#figure-export-btn', purpose: 'export a figure' },
  { selector: '#highlight-select-mode', purpose: 'select cells on the plot' },
  { selector: '#select-bar-mode', purpose: 'select cells on the plot' },
  { selector: '#cinematic-save-btn', purpose: 'save a camera position' },
]);

/** Every action that needs positions: its type, its parameters and the purpose its refusal names. */
export const POSITION_ACTIONS = Object.freeze([
  ['view.picture', {}, 'take a picture'],
  ['camera.reset', { view: 'View 1' }, 'reset the camera'],
  ['camera.framing', {}, 'frame cells'],
  ['view.keep', {}, 'keep a view'],
  ['view.embedding.default', { view: 'View 1', dimension: 2 }, 'switch dimensions'],
  ['figure.export', {}, 'export a figure'],
  ['camera-path.keyframe.add', {}, 'save a camera position'],
  ['camera-path.play', {}, 'play a camera path'],
]);

/** The words of each state without positions: a control's title, and an action's refusal. */
const WORDS = Object.freeze({
  'no-dataset': { title: openADatasetTo, refusal: noDatasetOpenTo },
  'no-embedding': { title: noEmbeddingTo, refusal: noEmbeddingTo },
});

/**
 * Every control that needs positions is off and says why, and every action
 * that needs them is refused (`unavailable`) with the fact and the way on, in
 * the words of `positions` ('no-dataset' or 'no-embedding'). Nothing is
 * changed: each action is refused before it acts.
 *
 * @param {import('@playwright/test').Page} page
 * @param {'no-dataset'|'no-embedding'} positions
 */
export async function expectPositionsOff(page, positions) {
  const words = WORDS[positions];
  for (const { selector, purpose } of POSITION_CONTROLS) {
    await expect(page.locator(selector), selector).toBeDisabled();
    await expect(page.locator(selector), selector).toHaveAttribute('title', words.title(purpose));
  }
  const refused = await page.evaluate(async actions => {
    const out = {};
    for (const [type, params] of actions) {
      try {
        await window._cellucidActions.dispatch(type, params);
        out[type] = 'done';
      } catch (error) {
        out[type] = { code: error.code ?? null, message: error.message };
      }
    }
    return out;
  }, POSITION_ACTIONS.map(([type, params]) => [type, params]));
  expect(refused).toEqual(Object.fromEntries(POSITION_ACTIONS.map(([type, , purpose]) => (
    [type, { code: 'no-positions', message: words.refusal(purpose) }]
  ))));
}

/** Every control that needs positions is on again (the positions are shown). */
export async function expectPositionsOn(page) {
  for (const { selector } of POSITION_CONTROLS) await expect(page.locator(selector), selector).toBeEnabled();
}
