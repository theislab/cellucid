/**
 * Pictures (`view.picture`) asked for in the same breath as a change:
 * `setting.set` answers before what it switches on is read, baked or built
 * and drawn, so a picture that does not wait for that is of the plot without
 * it.
 */
import { waitForPageAtRest } from './dataset-ready.mjs';
import { decodePng } from './png-pixels.mjs';

/** How far a channel moves before a pixel counts as changed: past the rounding of one renderer, short of anything drawn. */
const CHANGED = 48;

/** How many pixels two pictures of one plot differ in, by more than `changed` in a channel. */
export function changedPixels(left, right, changed = CHANGED) {
  const [a, b] = [left, right].map(png => decodePng(Buffer.from(png, 'base64')));
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) throw new Error('Two pictures of one plot differ in size.');
  let count = 0;
  for (let at = 0; at < a.pixels.length; at += a.channels) {
    if ([0, 1, 2].some(channel => Math.abs(a.pixels[at + channel] - b.pixels[at + channel]) > changed)) count += 1;
  }
  return count;
}

/**
 * Take these actions one after another, each in the turn the one before it
 * answered, then a picture in the same breath. `['press', id]` presses a
 * control of the page that is no action (Antialiasing: this browser's own).
 *
 * @param {import('@playwright/test').Page} page
 * @param {Array<[type: string, params: object] | ['press', id: string]>} [actions]
 * @param {'screen'|'figure'} [source]
 * @returns {Promise<string>} the picture, a base64 PNG
 */
export function pictureAfter(page, actions = [], source = 'screen') {
  return page.evaluate(async ([asked, from]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { dispatch } = getActions();
    let png = null;
    for (const [type, params] of [...asked, ['view.picture', { source: from, width: 480, height: 360, legend: false }]]) {
      if (type === 'press') {
        document.getElementById(params).click();
        continue;
      }
      const { error, outcome } = await dispatch(type, params);
      if (error) throw new Error(`${type} ${JSON.stringify(params)}: ${error}`);
      png = outcome.png;
    }
    return png;
  }, [actions, source]);
}

/**
 * Wait until nothing that was switched on is still to be drawn, asked of what
 * makes it rather than of what a picture waits for: a look's bakes and its
 * fade, the smoke's cloud, then the frames of the page.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function waitForAllDrawn(page) {
  await page.waitForFunction(() => {
    const viewer = window._cellucidViewer;
    const look = viewer.getBackdropLookDiagnostics();
    return look.jobsQueued === 0 && (look.activeId === null || look.opacity === 1)
      && (document.getElementById('render-mode').value !== 'smoke' || viewer.getPresentedSmoke() !== null);
  });
  await waitForPageAtRest(page);
}
