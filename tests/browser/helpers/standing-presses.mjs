/**
 * A press waits until what it is on stands.
 *
 * Playwright takes a control for still once it lies at one place for two
 * frames, and presses it. On a busy computer two frames of a transition can
 * show the same place: the control is pressed, moves on, and a press as long
 * as a person's ends beside it, so the browser sends its click to neither
 * (`split-clicks.mjs`). A person sees the thing move and presses once it
 * stands. So does every press of a locator here: it waits until no animation
 * or transition with an end moves or sizes the control or anything it is in
 * (an expanded view that grows as it opens, the sidebar that slides, a panel
 * taken out, a card that comes in), then presses as Playwright does.
 *
 * What a spec does with the mouse itself, at a place it has read, waits by
 * `stands`.
 */

/** The presses of a locator. `setChecked` is `check` or `uncheck`. */
const PRESSES = Object.freeze(['click', 'dblclick', 'tap', 'hover', 'check', 'uncheck', 'dragTo']);

/** This file in a stack: a failed press is said at the line that asked for it. */
const HERE = 'helpers/standing-presses.mjs';

/** Playwright's locators whose presses wait already: one kind a worker. */
const waiting = new WeakSet();

/**
 * Runs in the page: resolves once the one element found stands, with whether
 * it is shown; at once with false when there is not exactly one.
 *
 * @param {Element[]} found
 * @returns {Promise<boolean>}
 */
async function standsInPage(found) {
  if (found.length !== 1) return false;
  const places = /^(transform|translate|rotate|scale|cssOffset|offset(Path|Distance|Position|Rotate|Anchor)|top|right|bottom|left|inset|(min|max)?(width|height|inlineSize|blockSize)|margin|padding|border.*Width|flex|(row|column)?gap|grid|zoom)/i;
  // A frame's own `offset` is its moment, no place.
  const moves = animation => animation.playState === 'running'
    && Number.isFinite(animation.effect.getComputedTiming().endTime)
    && animation.effect.getKeyframes().some(frame => Object.keys(frame).some(property => places.test(property)));
  for (;;) {
    const moving = [];
    for (let node = found[0]; node instanceof Element; node = node.parentElement ?? node.getRootNode().host) {
      moving.push(...node.getAnimations().filter(moves));
    }
    if (moving.length === 0) return found[0].checkVisibility({ visibilityProperty: true });
    // One that is called off ends its wait too: what took its place is looked at next.
    await Promise.allSettled(moving.map(animation => animation.finished));
  }
}

/**
 * Wait until what `locator` finds is shown and stands: before a spec reads
 * its place to go there with the mouse.
 *
 * @param {import('@playwright/test').Locator} locator
 * @param {{timeout?: number}} [options]
 */
export async function stands(locator, { timeout } = {}) {
  // A page that goes to another document meanwhile has nothing that moves: the press waits for the next one itself.
  const look = () => locator.evaluateAll(standsInPage).catch(() => false);
  if (await look()) return;
  await locator.waitFor({ state: 'visible', timeout });
  await look();
}

/**
 * Every press of a locator in `context` waits until what it is on stands. A
 * press with `force` asks for no wait and gets none.
 *
 * @param {import('@playwright/test').BrowserContext} context
 */
export function pressWhatStands(context) {
  const teach = page => {
    const locators = Object.getPrototypeOf(page.locator('html'));
    if (waiting.has(locators)) return;
    waiting.add(locators);
    for (const name of PRESSES) {
      const press = locators[name];
      locators[name] = async function pressOnceItStands(...asked) {
        const from = new Error('asked here');
        const options = asked.at(-1);
        try {
          if (options?.force !== true) await stands(this, { timeout: options?.timeout });
          return await press.apply(this, asked);
        } catch (error) {
          throw saidAt(error, from);
        }
      };
    }
  };
  context.on('page', teach);
  context.pages().forEach(teach);
}

/** The error of a press, with the stack of who asked for the press. */
function saidAt(error, from) {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return error;
  const isFrame = line => /^\s+at /.test(line);
  const words = error.stack.split('\n');
  const first = words.findIndex(isFrame);
  error.stack = [
    ...(first === -1 ? words : words.slice(0, first)),
    ...from.stack.split('\n').filter(line => isFrame(line) && !line.includes(HERE)),
  ].join('\n');
  return error;
}
