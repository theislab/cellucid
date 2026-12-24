/**
 * Whether a page nobody sees may be ended and shown again with nothing lost
 * (`app/page-rest.js`): what its program asks, and the page's answer.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { AGAIN_MOST_MS, REST_EVENT, answerRest } from '../assets/js/app/page-rest.js';

/** What the page answers its program, which takes silence for no. */
function asked(windowOwner) {
  const detail = { may: false };
  windowOwner.dispatchEvent(new CustomEvent(REST_EVENT, { detail }));
  return detail.may;
}

test('a page may be ended only while nothing is under way and nothing would be lost or long to make again', () => {
  const windowOwner = new EventTarget();
  const page = { atWork: false, keptHere: true, againMs: 0 };
  assert.equal(asked(windowOwner), false, 'a page that does not answer stays');
  const stop = answerRest({ atWork: () => page.atWork, keptHere: () => page.keptHere, againMs: () => page.againMs, windowOwner });
  assert.equal(asked(windowOwner), true);
  for (const [what, held] of [
    ['a job is under way', { atWork: true }],
    ['the browser does not keep the work', { keptHere: false }],
    ['its results take long to make again', { againMs: AGAIN_MOST_MS + 1 }],
  ]) {
    Object.assign(page, held);
    assert.equal(asked(windowOwner), false, what);
    Object.assign(page, { atWork: false, keptHere: true, againMs: AGAIN_MOST_MS });
    assert.equal(asked(windowOwner), true, `once ${what} no more`);
  }
  stop();
  assert.equal(asked(windowOwner), false);
});
