import { expect } from '@playwright/test';

import { clearNotices } from './what-pages-said.mjs';

/**
 * The key that moves focus to the next control of any kind (Shift: the one
 * before). WebKit moves to buttons, links, checkboxes and other controls
 * that take no text only with Option held (Alt+Tab here), as Safari does
 * unless full keyboard access is on; plain Tab there skips from text field
 * to text field (macOS's WebKit, and Linux's as the specs run it:
 * `focus-as-on-a-mac.mjs`), so a test that means "the next control" presses
 * this, on every engine.
 */
export function tabKey(browserName, { shift = false } = {}) {
  return `${browserName === 'webkit' ? 'Alt+' : ''}${shift ? 'Shift+' : ''}Tab`;
}

/**
 * Where Tab goes from the focused element, `count` times: each element's id
 * (or its text, or its tag), and whether it is inside `dialogSelector`. A modal `<dialog>`
 * makes the page behind it inert, so Tab moves through the dialog's controls
 * and, past the last, out of the page to the browser's own controls (`BODY`
 * here) and back in: never to a control of the page. WebKit moves through
 * buttons and links only with Option held (Alt+Tab here), as Safari does
 * unless full keyboard access is on. An open dialog holds the notices on
 * screen, whose buttons are stops too: the walk begins with none.
 */
export async function tabWalk(page, browserName, dialogSelector, count, { shift = false } = {}) {
  const key = tabKey(browserName, { shift });
  await clearNotices(page);
  const walk = [];
  for (let step = 0; step < count; step++) {
    await page.keyboard.press(key);
    walk.push(await page.evaluate(selector => {
      const active = document.activeElement;
      if (active === null || active === document.body) return { at: 'BODY', inside: false };
      return {
        at: active.id || active.textContent.replace(/\s+/g, ' ').trim() || active.tagName,
        inside: active.closest(selector) !== null,
      };
    }, dialogSelector));
  }
  return walk;
}

/** Every stop is inside the dialog or the browser's own controls past it. */
export function expectContained(walk, label) {
  const outside = walk.filter(stop => !stop.inside && stop.at !== 'BODY');
  expect(outside, `${label}: Tab reached the page behind the dialog`).toEqual([]);
}

/**
 * Whether a control is out of a person's reach: in an inert subtree, or behind
 * an open modal `<dialog>` (the browser makes everything outside the topmost
 * one inert without an attribute, so the control cannot take focus). Focus
 * goes back where it was.
 */
export function outOfReach(locator) {
  return locator.evaluate(element => {
    if (element.closest('[inert]') !== null) return true;
    const before = document.activeElement;
    element.focus({ preventScroll: true });
    const reached = document.activeElement === element;
    if (reached && before instanceof HTMLElement) before.focus({ preventScroll: true });
    return !reached;
  });
}

/**
 * Wait until a question is drawn where it stands: a press made before that
 * answers nothing (`assets/js/app/ui/core/drawn-question.js`). Playwright's
 * `click` waits so by itself, for the button to stand still over two frames;
 * a key, and an event a test sends, go to the button at once.
 *
 * @param {import('@playwright/test').Locator} question - It, or a part of it
 */
export async function whenQuestionDrawn(question) {
  await question.evaluate(() => new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }));
}

/**
 * Answer a question by the keyboard, as whoever has read it: Enter on
 * `answer`, one of its buttons, once the question is drawn.
 *
 * @param {import('@playwright/test').Locator} answer
 */
export async function answerByKey(answer) {
  await answer.focus();
  await whenQuestionDrawn(answer);
  await answer.press('Enter');
}
