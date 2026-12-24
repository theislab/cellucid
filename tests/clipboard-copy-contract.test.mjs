/**
 * Copying always says how it went: copied, or why not. A refusal is never
 * swallowed in silence (the Marker genes "Copy genes" button), and every
 * caller writes the clipboard the one way.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { copyText } from '../assets/js/app/utils/clipboard.js';

function center() {
  const said = [];
  return { said, success: (message, options) => said.push(['success', message, options.category]), error: (message, options) => said.push(['error', message, options.category]) };
}

/** A page with `clipboard` (none when undefined), whose own Copy a press `allows` or not; what that Copy put is in `copies`. */
function withClipboard(clipboard, run, { allows = false, copies = [] } = {}) {
  const document = new EventTarget();
  document.execCommand = command => {
    if (!allows) return false;
    const event = Object.assign(new Event(command, { cancelable: true }), { clipboardData: { setData: (type, text) => copies.push([type, text]) } });
    return !document.dispatchEvent(event);
  };
  const given = { navigator: clipboard === undefined ? {} : { clipboard }, document };
  const before = Object.keys(given).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(given)) Object.defineProperty(globalThis, name, { configurable: true, value });
  return Promise.resolve(run()).finally(() => {
    for (const [name, own] of before) {
      if (own === undefined) delete globalThis[name]; else Object.defineProperty(globalThis, name, own);
    }
  });
}

test('copied: said as asked, or by the caller (success null)', async () => {
  const written = [];
  await withClipboard({ writeText: async text => { written.push(text); } }, async () => {
    const notifications = center();
    assert.equal(await copyText('G1\nG2', { what: '2 genes', success: 'Copied 2 genes.', category: 'analysis', notifications }), true);
    assert.equal(await copyText('x', { what: 'the report', success: null, notifications }), true);
    assert.deepEqual(notifications.said, [['success', 'Copied 2 genes.', 'analysis']]);
  });
  assert.deepEqual(written, ['G1\nG2', 'x']);
});

test('a page without the Clipboard API, or a frame not allowed it, copies by the browser\'s own Copy', async () => {
  const denied = Object.assign(new Error('blocked by a permissions policy'), { name: 'NotAllowedError' });
  for (const clipboard of [undefined, { writeText: async () => { throw denied; } }]) {
    const copies = [];
    await withClipboard(clipboard, async () => {
      const notifications = center();
      assert.equal(await copyText('a link', { what: 'the link', notifications }), true);
      assert.deepEqual(notifications.said, [['success', 'Copied the link.', 'data']]);
    }, { allows: true, copies });
    assert.deepEqual(copies, [['text/plain', 'a link']]);
  }
});

test('refused or unavailable: why, and what to do, always said', async () => {
  const denied = Object.assign(new Error('Document is not focused.'), { name: 'NotAllowedError' });
  await withClipboard({ writeText: async () => { throw denied; } }, async () => {
    const notifications = center();
    assert.equal(await copyText('a link', { what: 'the link', success: null, failure: 'The link: a link', notifications }), false);
    assert.deepEqual(notifications.said, [['error', 'The link could not be copied: the browser allows that only right after a press, with this page in front. The link: a link', 'data']]);
  });
  await withClipboard(undefined, async () => {
    const notifications = center();
    assert.equal(await copyText('code', { what: 'the code', notifications }), false);
    assert.match(notifications.said[0][1], /^The code could not be copied: the browser allows that only right after a press/);
  });
});

test('a button says it on itself for a moment, no narrower than before; a refusal is said in a notification too', async () => {
  const button = { textContent: 'Copy genes', dataset: {}, style: {}, offsetWidth: 81 };
  await withClipboard({ writeText: async () => { throw new Error('no'); } }, async () => {
    const notifications = center();
    await copyText('t', { what: 'the reference', button, notifications });
    assert.equal(button.textContent, 'Copy failed');
    assert.equal(notifications.said.length, 1);
  });
  await withClipboard({ writeText: async () => {} }, async () => {
    const notifications = center();
    await copyText('t', { what: 'the reference', button, notifications });
    assert.equal(button.textContent, 'Copied');
    assert.equal(button.style.minWidth, '81px', 'what stands after it keeps its place');
    assert.deepEqual(notifications.said, [], 'the button says it; no card besides');
  });
});
