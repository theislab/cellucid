/**
 * @fileoverview A part of the figure preview that is drawn elsewhere (in the
 * worker, or in a WebGL context of its own): asked for once, kept, and shown
 * at every redraw of the preview until something it was drawn from changes.
 *
 * The preview is redrawn at every letter of a title and every step of a font
 * size, and neither its cells nor its edges change with those. What a drawing
 * is of has three parts: its `subject` (the preview's sample, by identity),
 * its `settings` and its `size`. While a drawing at a new size is on its way,
 * the last one of the same subject and settings stands in, scaled, so the
 * preview does not blink as the figure is laid out anew; a drawing of
 * anything else is never shown. A drawing that failed is not asked for again
 * until something it is of changes or it is let go: the same request would
 * fail at every redraw.
 *
 * @module ui/modules/figure-export/utils/kept-drawing
 */

import { cancel } from '../../../../../utils/abort.js';

/**
 * @template S, D
 * @param {object} options
 * @param {(subject: S, request: object, signal: AbortSignal) => Promise<D>} options.draw - `request`: the settings
 *   and the size in one record; the signal aborts once nothing waits for the drawing
 * @param {(drawing: D) => void} options.close - releases a drawing let go
 * @param {() => void} options.onDrawn - a drawing asked for has landed: draw the preview again
 * @param {(error: unknown) => void} options.onFailure - the drawing asked for last failed (`failure` keeps it)
 */
export function createKeptDrawing({ draw, close, onDrawn, onFailure }) {
  /** @type {{subject: S, settings: string, size: string, drawing: D}|null} */
  let kept = null;
  /** @type {{subject: S, settings: string, size: string, stop: AbortController}|null} */
  let asked = null;
  /** @type {{subject: S, settings: string, size: string, error: unknown}|null} */
  let failed = null;

  const isOf = (entry, subject, settings) => entry !== null && entry.subject === subject && entry.settings === settings;

  function withdraw() {
    cancel(asked?.stop, 'superseded', 'The preview draws something else now.');
    asked = null;
  }

  function letGo() {
    if (kept !== null) close(kept.drawing);
    kept = null;
  }

  function ask(subject, settings, size, request) {
    withdraw();
    failed = null;
    const mine = { subject, settings, size, stop: new AbortController() };
    asked = mine;
    draw(subject, request, mine.stop.signal).then((drawing) => {
      if (asked !== mine) {
        close(drawing);
        return;
      }
      asked = null;
      letGo();
      kept = { subject, settings, size, drawing };
      onDrawn();
    }, (error) => {
      // One withdrawn is nobody's failure.
      if (asked !== mine) return;
      asked = null;
      failed = { subject, settings, size, error };
      onFailure(error);
    });
  }

  return {
    /**
     * The drawing to show now for `subject`, asked for when it is not on its
     * way; null while there is none to show, and when it failed. `scaled`: it
     * stands in for one at another size.
     *
     * @param {S} subject
     * @param {{settings: object, size: object}} of
     * @returns {{drawing: D, scaled: boolean}|null}
     */
    now(subject, of) {
      const settings = JSON.stringify(of.settings);
      const size = JSON.stringify(of.size);
      if (isOf(kept, subject, settings) && kept.size === size) {
        withdraw();
        failed = null;
        return { drawing: kept.drawing, scaled: false };
      }
      if (isOf(failed, subject, settings) && failed.size === size) return null;
      if (!isOf(asked, subject, settings) || asked.size !== size) {
        ask(subject, settings, size, { ...of.settings, ...of.size });
      }
      return isOf(kept, subject, settings) ? { drawing: kept.drawing, scaled: true } : null;
    },
    /** Why the drawing `now` was last asked for is missing, or null when it did not fail. */
    failure() {
      return failed?.error ?? null;
    },
    /** Let go of the drawing kept, of the one asked for and of a failure: the next `now` asks. */
    release() {
      withdraw();
      letGo();
      failed = null;
    },
  };
}
