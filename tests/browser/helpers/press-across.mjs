/**
 * A press held while the page redraws under it, then released: what a person
 * does when a list or a dialog is redrawn by something else (data landing, an
 * agent, a timer, a change in another panel) between their press and its
 * release. A browser sends the click only when the release lands on the
 * element pressed (`assets/js/app/ui/core/press-hold.js`), so a check made
 * with these says the press still acts.
 *
 * Each redraw `during` asks for is given two frames to land before the
 * release: a panel that draws on its next frame has drawn by then.
 *
 * @module tests/browser/helpers/press-across
 */

/** Two animation frames of the page. */
export async function nextFrames(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/**
 * Press `locator` with the mouse, run `during` while it is held, and release
 * it where it was pressed. The pointer is brought over it as a person's is
 * (`hover`: scrolled into view, stable, the element under the pointer), which
 * finds the element again when a redraw before the press replaced it.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} locator
 * @param {() => Promise<unknown>} during
 * @param {{position?: {x: number, y: number}}} [where] - Where in the element, for one whose words do not reach its
 *   middle: WebKit loses the click of a press on words that are made anew, not of one beside them
 */
export async function pressAcross(page, locator, during, { position } = {}) {
  await locator.hover({ position });
  await page.mouse.down();
  await during();
  await nextFrames(page);
  await page.mouse.up();
}

/**
 * Focus `locator`, hold Space on it, run `during` while it is held, and let
 * go: a button, a checkbox or a summary acts on Space's release.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} locator
 * @param {() => Promise<unknown>} during
 */
export async function spaceAcross(page, locator, during) {
  await locator.focus();
  await page.keyboard.down('Space');
  await during();
  await nextFrames(page);
  await page.keyboard.up('Space');
}

/** The middle of what `locator` finds, where `fingerAcross` presses: read once a click could be made there. */
export async function middleOf(locator) {
  await locator.click({ trial: true });
  const { x, y, width, height } = await locator.boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
}

/**
 * The finger's `pressAcross`: down at `place`, `during`, two frames, up. Its click goes to what stands under it by then,
 * where a mouse's needs the element pressed. Chromium alone, whose protocol keeps a finger down.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{x: number, y: number}} place
 * @param {() => Promise<unknown>} during
 */
export async function fingerAcross(page, place, during) {
  const protocol = await page.context().newCDPSession(page);
  const touch = (type, touchPoints) => protocol.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', [place]);
  await during();
  await nextFrames(page);
  await touch('touchEnd', []);
  await protocol.detach();
}
