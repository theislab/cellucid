/**
 * Press guard (classic script, runs before the module graph): one gesture is
 * one press, and a press acts on what it is on.
 *
 * A button that commits work, or starts and stops it, often changes what it does the moment
 * it is pressed: Export becomes Cancel export, Read becomes Stop, Send gives
 * its place to Stop, Cancel uncovers the Run it lay on, a confirmation closes its
 * dialog and uncovers what was under it. The second click of a double click
 * then lands on the new role and undoes or repeats what the first press
 * started, silently. A held Enter goes further: it follows the focus, so it
 * answers the question its first press opened.
 *
 * So, at the document, before any handler of the page:
 * - a click that continues a multi-click (`event.detail > 1`, as the
 *   platform counts a double click: same place, within its double-click
 *   time) is dropped when it lands on such a button, or when the click that
 *   began the sequence pressed one (wherever the next click lands: the
 *   control that took the button's place, or what its dialog uncovered);
 * - so is one that lands in another dialog than the click that began the
 *   sequence, or in none after one: the first click opened that dialog, or
 *   closed it. The second would land on its backdrop and close it, so a
 *   double click on Save… would open nothing, or press what stood behind it;
 * - a repeated Enter or Space (`event.repeat`, a held key) presses nothing,
 *   whatever it lands on. It goes on writing: spaces in a line of text, and
 *   both keys in a text of several lines.
 *
 * A first click, a click after the platform's double-click time, a single
 * key press and a programmatic `click()` (`detail` 0 or 1) always act. The
 * buttons of the first rule are the primary ones (`.btn-primary`: the one
 * action that commits a panel's work), the ones that take something away for
 * good (`.btn-danger`) and those marked `data-single-press` (a button that
 * turns into its own Stop or Cancel, or uncovers another); an ordinary control
 * keeps its double clicks.
 *
 * Third, nothing stays selected under a press on a control or on a part that
 * is moved. After Select All the plot, every edge and every slider lie in the
 * selection, and a press that moves there starts the browser's own drag of the
 * selected text: the plot does not turn, the edge does not follow, and a click
 * that slips by a few pixels presses nothing. A click on the plot leaves the
 * selection as it is, so the next drag fails too. The selection is dropped at
 * the press, as a click on a button drops it in every engine. Text keeps its
 * own: a word selected in a message is dragged and copied as anywhere, a text
 * field handles its own selection, and a finger, which starts no such drag,
 * drops nothing.
 *
 * Loaded directly from `index.html` with no dependencies, like
 * `file-drop-guard.js`, so it holds from the first paint and for the page's
 * life.
 */
(() => {
  const SINGLE_PRESS = '.btn-primary, .btn-danger, [data-single-press]';
  const singlePressButton = target =>
    target != null && typeof target.closest === 'function' ? target.closest(SINGLE_PRESS) : null;
  /** The open dialog `target` stands in (its own box is its backdrop too), or null. */
  const dialogOf = target =>
    target != null && typeof target.closest === 'function' ? target.closest('dialog[open]') : null;
  // Whether the click that began the current multi-click pressed one, and the dialog it was in.
  let sequenceBeganOnButton = false;
  let sequenceBeganIn = null;
  document.addEventListener('click', event => {
    if (!(event.detail > 1)) {
      if (event.detail === 1) {
        sequenceBeganOnButton = singlePressButton(event.target) !== null;
        sequenceBeganIn = dialogOf(event.target);
      }
      return;
    }
    if (!sequenceBeganOnButton && singlePressButton(event.target) === null && dialogOf(event.target) === sequenceBeganIn) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  /** What a press works or moves: never text to read, nor a field to write in. */
  const WORKED = 'canvas, button, select, summary, label, [type="checkbox"], [type="radio"], [type="range"], [draggable="true"], '
    + '[role="separator"], #sidebar-resize-handle, .analysis-modal-header, .js-plotly-plot';
  document.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const selection = document.getSelection();
    if (selection === null || selection.isCollapsed || event.target.closest(WORKED) === null) return;
    selection.removeAllRanges();
  }, true);
  /** The inputs that hold a line of text. */
  const LINE_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'tel']);
  /** Whether a held `key` writes into `target`. */
  const writes = (target, key) => {
    if (target?.isContentEditable === true) return true;
    const tag = String(target?.tagName).toLowerCase();
    return tag === 'textarea' || (key === ' ' && tag === 'input' && LINE_TYPES.has(target.type));
  };
  document.addEventListener('keydown', event => {
    if (!event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
    if (writes(event.target, event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
})();
