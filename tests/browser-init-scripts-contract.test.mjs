/**
 * The browser specs' init scripts run once where they act (`tests/browser/helpers/init-scripts.mjs`): a window a
 * page opens on its own site keeps the window of its empty first document for the page it then shows, and the
 * context's init scripts run again there. A script of the window (a prototype wrapped, a listener on the window)
 * then acts once in that window, and one of the document (an observer of it, a listener on it) once in each
 * document; a second run in the same place changes nothing. The mark holds what the script made, for a reader to
 * find by the same name.
 *
 * Run here as a browser runs them (`tests/helpers/stand-in-page.mjs`): each script serialized by its text into a
 * window of its own.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { addInitScriptOnce } from './browser/helpers/init-scripts.mjs';
import { standInContext, standInPage } from './helpers/stand-in-page.mjs';

/** A document that counts the listeners added to it. */
const countingDocument = () => ({ listeners: 0, addEventListener() { this.listeners += 1; } });

/** A window with a prototype a script wraps, as `test.mjs` wraps `getContext`. */
function canvasPage(context) {
  class Canvas { getContext(kind) { return { kind, lost: true }; } }
  return standInPage('http://127.0.0.1:4173/', context, { globals: { Canvas }, newDocument: countingDocument });
}

test('a script of the window wraps once in a window kept for a second document; a script of the document runs in each', async () => {
  const context = standInContext();
  await addInitScriptOnce(context, '__lostContexts', () => {
    const made = Canvas.prototype.getContext;
    const counted = { lost: 0 };
    Canvas.prototype.getContext = function (kind) {
      const handed = made.call(this, kind);
      if (handed.lost) counted.lost += 1;
      return handed;
    };
    return counted;
  });
  await addInitScriptOnce(context, '__documentWatched', () => { document.addEventListener('pointerdown', () => {}, true); }, { per: 'document' });
  const page = canvasPage(context);
  const empty = page.open();
  const shown = page.nextDocument();
  page.runInitScripts();

  // One wrapper: a lost context is counted once, in the record the mark holds.
  assert.equal(await page.evaluate(() => { new Canvas().getContext('webgl2'); return window.__lostContexts.lost; }), 1);
  // The document's listener: once on the empty document, once on the one shown, none again for a second run.
  assert.deepEqual([empty.listeners, shown.listeners], [1, 1]);
  assert.equal(await page.evaluate(() => document.__documentWatched), true, 'a script that returns nothing is marked done');
});

test('a script that throws is not marked done; a place other than a window or a document is refused', async () => {
  const context = standInContext();
  await addInitScriptOnce(context, '__fails', () => { throw new Error('no WebGL here'); });
  const page = canvasPage(context);
  assert.throws(() => page.open(), /no WebGL here/);
  assert.equal(await page.evaluate(() => Object.hasOwn(window, '__fails')), false);
  assert.throws(() => addInitScriptOnce(context, '__x', () => {}, { per: 'frame' }), TypeError);
});
