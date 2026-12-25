/**
 * @fileoverview Copying text for the person: the one way the page writes the
 * clipboard, and it always says how it went — copied, or why not and what to
 * do. Contract: `tests/one-implementation-contract.test.mjs`
 * (no other module calls `clipboard.writeText`).
 *
 * @module app/utils/clipboard
 */

import { notices } from '../../utils/notices.js';
import { upperFirst } from '../../utils/text-case.js';
import { writeText } from './dom-utils.js';

/** How long a button says "Copied" / "Copy failed" before its own label comes back. */
const BUTTON_FEEDBACK_MS = 1400;

/**
 * Put `text` on the clipboard: by the Clipboard API, or, where the page has
 * none (an http:// address) or may not use it (a frame whose page does not
 * pass `clipboard-write` on, as an embed's does not), by the browser's own
 * Copy, which a press allows in both.
 *
 * @param {string} text
 * @returns {Promise<boolean>} Whether the clipboard holds it
 */
async function writeClipboard(text) {
  try {
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Not there, or not allowed: the browser's Copy, below.
  }
  let put = false;
  const answerCopy = event => {
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    event.stopImmediatePropagation();
    put = true;
  };
  document.addEventListener('copy', answerCopy, { capture: true });
  try {
    // Its answer is not read: WebKit says false of a copy it made.
    document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', answerCopy, { capture: true });
  }
  return put;
}

/**
 * Copy `text` and say so.
 *
 * Copied: `success` as a notification (none when null: the caller says it in
 * its own place), or, given a `button`, "Copied" on it for a moment. Not
 * copied: "Copy failed" on the button, and always a notification of why,
 * with `failure` after it (the text itself, to select by hand, when short).
 *
 * @param {string} text
 * @param {{what: string, success?: string|null, failure?: string|null,
 *   button?: HTMLButtonElement|null, category?: string,
 *   notifications?: import('../../utils/notices.js').NoticeCards}} options -
 *   `what`: what is copied, as it reads in a sentence ("the link")
 * @returns {Promise<boolean>} Whether it was copied
 */
export async function copyText(text, {
  what,
  success = `Copied ${what}.`,
  failure = null,
  button = null,
  category = 'data',
  notifications = notices,
} = {}) {
  if (typeof text !== 'string') throw new TypeError('Copying takes text.');
  if (typeof what !== 'string' || what.trim() === '') throw new TypeError('Copying names what is copied.');
  const copied = await writeClipboard(text);
  if (button !== null) {
    const label = button.dataset.label ?? button.textContent;
    button.dataset.label = label;
    // As wide as its own label: what stands after it keeps its place.
    button.style.minWidth = `${button.offsetWidth}px`;
    writeText(button, copied ? 'Copied' : 'Copy failed');
    globalThis.setTimeout(() => {
      writeText(button, button.dataset.label);
      button.style.minWidth = '';
    }, BUTTON_FEEDBACK_MS);
  }
  if (copied) {
    if (button === null && success !== null) notifications.success(success, { category });
    return true;
  }
  const said = `${upperFirst(what)} could not be copied: the browser allows that only right after a press, with this page in front.`;
  notifications.error(failure === null ? said : `${said} ${failure}`, { category });
  return false;
}
