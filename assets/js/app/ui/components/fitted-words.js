/**
 * @fileoverview A line of words said in more words and in fewer: the fullest
 * that its element has room for on one line, and another when the element's
 * width changes (a panel dragged wider, one opened). The line over Run that
 * counts a run's cells (`analysis/ui/components/cells-line.js`), the line of a
 * run (`run-line.js`) and that of a result
 * (`analysis/ui/components/result-line.js`) are such lines.
 *
 * The widths are the canvas's own, so a live region is written once, with
 * what it says.
 *
 * @module ui/components/fitted-words
 */

import { textMeasureIn } from '../../../utils/text-measure.js';

/** What a text drawn a little wider than the canvas measures it may take more, in px. */
const SPARE = 0.5;

/**
 * @param {HTMLElement} element - The line, which keeps its width whatever it says
 * @param {(text: string) => void} write - Says a line in it, at every `say` and where another form fits
 * @returns {{say: (lines: string|readonly string[]) => void, stop: () => void}} `say` takes the line in its words, the
 *   fullest first
 */
export function createFittedWords(element, write) {
  /** @type {readonly string[]} */
  let said = [];
  /** The width last fitted to; null while a line in one form of words needs none. @type {number|null} */
  let fitted = null;
  /** The form of the line that has the room. */
  let shown = '';
  /** Watches the width while a line has more than one form of words. @type {ResizeObserver|null} */
  let watch = null;

  function fit() {
    fitted = element.clientWidth;
    // A panel that is not laid out has no width: its line is fitted once it has one.
    if (fitted === 0) return write(shown = said[0]);
    const { fontFamily, fontSize, fontWeight } = element.ownerDocument.defaultView.getComputedStyle(element);
    const measure = textMeasureIn(fontFamily);
    const room = fitted + SPARE;
    write(shown = said.find(line => measure(line, parseFloat(fontSize), Number(fontWeight)) <= room) ?? said[said.length - 1]);
  }

  function stop() {
    watch?.disconnect();
    watch = null;
    fitted = null;
  }

  return {
    say(lines) {
      const next = typeof lines === 'string' ? [lines] : lines;
      if (next.length === 0) throw new TypeError('A line says something, or nothing in no words');
      const same = next.length === said.length && next.every((line, at) => line === said[at]);
      said = [...next];
      const view = element.ownerDocument?.defaultView;
      if (said.length < 2 || typeof view?.ResizeObserver !== 'function') {
        stop();
        write(said[0]);
        return;
      }
      // The same words are written again: their writer may say them in another tone.
      if (same && fitted === element.clientWidth) return write(shown);
      fit();
      if (watch === null) {
        watch = new view.ResizeObserver(() => { if (element.clientWidth !== fitted) fit(); });
        watch.observe(element);
      }
    },
    stop,
  };
}
