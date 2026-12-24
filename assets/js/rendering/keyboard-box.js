/**
 * The Box tool by keys, on the focused plot.
 *
 * A box is the one selection that keys can draw: it is two corners, where a
 * lasso is a free path and the other tools pick a cell. With Box chosen and
 * the plot focused, Enter presses the first corner at the centre of the
 * focused view (where the free-fly crosshair sits); the arrow keys move the
 * other corner, a step of `BOX_KEY_STEP_PX` (Shift: `BOX_KEY_FAST_STEP_PX`),
 * and Enter lets it go. The keys drive the same press, move and release as a
 * pointer (`HighlightTools.handlePointerDown/Move/Up`), so the box, its
 * preview, its step and how it combines are the pointer's: Enter alone
 * intersects as Alt does, Shift+Enter adds, Ctrl+Enter subtracts, and Select
 * mode's choice holds while it is on. A region away from the centre is
 * brought there with the camera's keys first (W A S D).
 *
 * While the keys draw a box it is theirs alone: the viewer passes it no move
 * or release of the pointer (`isDrawing`). It is abandoned, which is said, by
 * Esc and by what takes the plot from the keys: a press on the plot, or the
 * focus leaving it (Tab, a click elsewhere), after which no key could end it
 * (`abandon`).
 *
 * @module rendering/keyboard-box
 */

/** How far one arrow press moves the box's corner, in CSS pixels. */
const BOX_KEY_STEP_PX = 8;

/** How far one arrow press moves it with Shift held. */
const BOX_KEY_FAST_STEP_PX = 40;

/** The arrow keys (`KeyboardEvent.key`) and the way each moves the corner. */
export const BOX_KEY_ARROWS = Object.freeze({
  ArrowLeft: Object.freeze([-1, 0]),
  ArrowRight: Object.freeze([1, 0]),
  ArrowUp: Object.freeze([0, -1]),
  ArrowDown: Object.freeze([0, 1]),
});

/**
 * @typedef {{x: number, y: number, left: number, top: number, right: number, bottom: number}} BoxKeyStart
 *   the press point and the part of its pane on screen, in client coordinates
 */

/**
 * @param {object} options
 * @param {() => object|null} options.tools the highlight tools, or null before a dataset
 * @param {() => BoxKeyStart|null} options.start where a box by keys starts: the focused pane's centre
 * @returns {{handleKeyDown: (event: KeyboardEvent) => boolean, isDrawing: () => boolean, abandon: () => boolean}}
 */
export function createKeyboardBox({ tools, start }) {
  /** The corner the keys move, and the pane it stays in, while a box drawn by keys is in flight. */
  let corner = null;

  const pointerAt = (x, y, event = null) => ({
    button: 0,
    buttons: 1,
    altKey: true,
    shiftKey: event?.shiftKey === true,
    ctrlKey: event?.ctrlKey === true,
    metaKey: event?.metaKey === true,
    clientX: x,
    clientY: y,
    preventDefault() {},
  });

  /**
   * Whether the keys draw a box now. One that ended another way (another
   * tool, a new dataset) is no longer theirs.
   */
  function isDrawing() {
    if (corner !== null && tools()?.isLassoing !== true) corner = null;
    return corner !== null;
  }

  /** @param {'escaped'|'keys-left'} reason */
  function letGo(reason) {
    if (!isDrawing()) return false;
    corner = null;
    return tools().abandonKeyGesture(reason);
  }

  /**
   * Abandon the box the keys draw, if there is one: the plot was pressed, or
   * left by the focus.
   *
   * @returns {boolean} true when there was one
   */
  function abandon() {
    return letGo('keys-left');
  }

  /**
   * Answer a key pressed on the focused plot.
   *
   * @param {KeyboardEvent} event
   * @returns {boolean} true when the key drew the box (the caller prevents its default)
   */
  function handleKeyDown(event) {
    const highlight = tools();
    const drawing = isDrawing();
    if (highlight === null || highlight.getLassoEnabled() !== true || highlight.getLassoShape() !== 'box') return false;
    if (event.altKey === true) return false;

    if (event.key === 'Enter') {
      if (event.repeat === true) return true;
      if (drawing) {
        corner = null;
        highlight.handlePointerUp(undefined);
        return true;
      }
      if (highlight.isLassoing === true) return false;
      const at = start();
      if (at === null) return false;
      if (!highlight.handlePointerDown(pointerAt(at.x, at.y, event))) return false;
      corner = { ...at };
      return true;
    }

    if (event.key === 'Escape') return letGo('escaped');

    const way = BOX_KEY_ARROWS[event.key];
    if (way === undefined || !drawing) return false;
    if (event.ctrlKey === true || event.metaKey === true) return false;
    const step = event.shiftKey === true ? BOX_KEY_FAST_STEP_PX : BOX_KEY_STEP_PX;
    corner.x = Math.min(corner.right, Math.max(corner.left, corner.x + way[0] * step));
    corner.y = Math.min(corner.bottom, Math.max(corner.top, corner.y + way[1] * step));
    highlight.handlePointerMove(pointerAt(corner.x, corner.y));
    return true;
  }

  return { handleKeyDown, isDrawing, abandon };
}
