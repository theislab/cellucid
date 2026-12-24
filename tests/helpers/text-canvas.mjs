/**
 * The canvas a plot measures its text with before it draws
 * (`plots/text-measure.js`), for a test outside a browser: a letter is half
 * its size wide.
 */

const canvas = { font: '', measureText: text => ({ width: String(text).length * Number.parseFloat(canvas.font.split(' ')[1]) * 0.5 }) };

/**
 * For the length of a test, where the test has no document of its own; for
 * the length of its file by the file's own `after`.
 *
 * @param {{after: (undo: () => void) => void}} t
 */
export function useTextCanvas(t) {
  if (globalThis.document !== undefined) return;
  globalThis.document = /** @type {any} */ ({ createElement: () => ({ getContext: () => canvas }) });
  t.after(() => { delete globalThis.document; });
}
