/**
 * @fileoverview The one measure of a figure's cells the preview keeps: every
 * line that speaks of them reads it, and it is made again only when the views
 * show other cells or show them elsewhere. A walk over ten million cells takes
 * most of a second, so it is made in slices, and a measure under way for what
 * is no longer shown is stopped.
 *
 * @module ui/modules/figure-export/utils/cells-measure
 */

/**
 * What a measure is of.
 *
 * @typedef {object} CellsMeasureSubject
 * @property {string} views - names the views drawn and how each shows its cells
 * @property {boolean} exportAllViews - whether the figure draws every view
 * @property {{x: number, y: number, width: number, height: number}|null} frame - the frame the cells outside are counted for; null for none
 */

/**
 * @typedef {{frame: {x: number, y: number, width: number, height: number}|null, outside: number}} FigureCells
 *   `frame`: the one that holds every cell drawn, null when none is; `outside`: the cells outside the subject's frame
 */

/** Whether a measure of `made` answers for `asked`: of the same views, and of its frame where it has one. */
function answers(made, asked) {
  return made.views === asked.views
    && (asked.frame === null || JSON.stringify(made.frame) === JSON.stringify(asked.frame));
}

/**
 * @param {object} options
 * @param {(subject: CellsMeasureSubject, signal: AbortSignal|null) => Promise<FigureCells>} options.measure
 * @param {() => void} options.onMeasured - a measure asked for is made: `read` answers it
 * @param {(error: unknown) => void} options.onFailure
 */
export function createCellsMeasureKeeper({ measure, onMeasured, onFailure }) {
  /** @type {{subject: CellsMeasureSubject, cells: FigureCells}|null} */
  let made = null;
  /** @type {{subject: CellsMeasureSubject, controller: AbortController}|null} */
  let underWay = null;

  /** Stop the measure under way: the views change. */
  function stop() {
    underWay?.controller.abort();
    underWay = null;
  }

  /** Take a measure made elsewhere. */
  function set(subject, cells) {
    stop();
    made = { subject, cells };
  }

  /**
   * The measure of `subject`, or null while it is being made (`onMeasured`
   * tells when it is).
   *
   * @param {CellsMeasureSubject} subject
   * @returns {FigureCells|null}
   */
  function read(subject) {
    if (made !== null && answers(made.subject, subject)) return made.cells;
    if (underWay !== null && answers(underWay.subject, subject)) return null;
    stop();
    const mine = { subject, controller: new AbortController() };
    underWay = mine;
    measure(subject, mine.controller.signal).then((cells) => {
      if (underWay !== mine) return;
      set(subject, cells);
      onMeasured();
    }, (error) => {
      if (underWay !== mine) return;
      underWay = null;
      onFailure(error);
    });
    return null;
  }

  /**
   * The measure of `subject` for one who waits for it: the one made already,
   * or one made now, whatever the views do meanwhile.
   *
   * @param {CellsMeasureSubject} subject
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<FigureCells>}
   */
  async function ask(subject, signal = null) {
    if (made !== null && answers(made.subject, subject)) return made.cells;
    stop();
    return measure(subject, signal);
  }

  return { read, ask, set, stop };
}
