/**
 * @fileoverview Highlight mode help text strings.
 *
 * Centralized copy used by the highlight mode toolbelt and step UI panels.
 *
 * @module ui/modules/highlight/mode-copy
 */

import { PLACES } from '../../../../words/place-names.js';
import { SELECTION_TOOLS } from '../../../../words/selection-tool-names.js';
import { ContractError } from '../../../../utils/errors.js';

/**
 * One line per tool: the gesture and nothing else, shown first in the
 * Selection (i) tip (`publishToolHint`), above the modifier keys (Shift adds,
 * Ctrl subtracts), Select mode for screens with no Alt key and each tool's
 * details (`ui/components/info-tips.js`). The panel under the Tool buttons
 * says the gesture in one short line while nothing is in progress
 * (`TOOL_IDLE_COPY`), so a chosen tool never leaves a plain drag turning the
 * camera unexplained, and what a gesture did once it ran.
 */
export const HIGHLIGHT_MODE_COPY = {
  annotation: 'Alt+click a cell to select its group.',
  knn: 'Alt+drag up from a cell to grow along neighbors.',
  proximity: 'Alt+drag from a cell to select nearby cells.',
  lasso: 'Alt+draw around cells to select them.',
  box: 'Alt+drag a box around cells to select them.'
};

/**
 * The panel's line under the Tool buttons while the tool has nothing in
 * progress: the gesture with Alt, and Select mode as the way without it
 * (`keys`; `SELECT_MODE_FIRST_COPY` on a touch screen, which has no Alt); while Select mode is on, the plain gesture it makes (`selectMode`).
 * Which shows follows the switch at once (`components/_filters.css`). Each
 * fits one line of the sidebar; the details are the Selection (i)'s.
 * `annotationNeedsField` stands for the annotation tool's while no presented
 * pane is colored by a field (ANNOTATION_NEEDS_FIELD_COPY says it in full).
 */
export const TOOL_IDLE_COPY = Object.freeze({
  annotation: Object.freeze({ keys: 'Alt+click a cell · or Select mode', selectMode: 'Tap or click a cell' }),
  knn: Object.freeze({ keys: 'Alt+drag up from a cell · or Select mode', selectMode: 'Drag up from a cell' }),
  proximity: Object.freeze({ keys: 'Alt+drag from a cell · or Select mode', selectMode: 'Drag from a cell' }),
  lasso: Object.freeze({ keys: 'Alt+draw around cells · or Select mode', selectMode: 'Draw around cells' }),
  box: Object.freeze({ keys: 'Alt+drag a box · or Select mode', selectMode: 'Drag a box around cells' }),
  annotationNeedsField: Object.freeze({ keys: 'Color by a field first', selectMode: 'Color by a field first' }),
});

/** What stands for the Alt keys on a touch screen while Select mode is off. */
export const SELECT_MODE_FIRST_COPY = 'Turn on Select mode to select';

/** How a gesture combines with the selection, by the keys held (no Select mode). */
export const COMBINE_KEYS_COPY = Object.freeze({
  range: 'Alt to intersect, Shift+Alt to add, Ctrl+Alt to subtract',
  categorical: 'Alt to replace, Shift+Alt to add, Ctrl+Alt to subtract',
});

/** How a gesture combines while Select mode is on: the choice under the tools, not keys. */
export const COMBINE_SELECT_MODE_COPY =
  'Select mode: Intersect, Add or Subtract under the tools combines each gesture';

/**
 * What the panel says of a gesture as HTML, in every form, the one that holds
 * shown (`components/_filters.css`): with Select mode on, `selectMode`; off,
 * `keys`, or `touch` on a screen with neither a mouse nor keys. It follows the
 * switch at once, without a new gesture.
 */
const gestureHtml = ({ keys, touch, selectMode }) =>
  `<span class="combine-help-keys">${keys}</span><span class="combine-help-touch">${touch}</span>`
  + `<span class="combine-help-select">${selectMode}</span>`;

/**
 * The step line's help on combining, as HTML (`gestureHtml`), so the step line
 * never says the Alt keys while Select mode chooses the combine.
 *
 * @param {{categorical?: boolean}} [options] - an annotation step on a
 *   categorical field replaces with plain Alt
 * @returns {string}
 */
export function combineHelpHtml({ categorical = false } = {}) {
  const keys = categorical ? COMBINE_KEYS_COPY.categorical : COMBINE_KEYS_COPY.range;
  return gestureHtml({ keys, touch: SELECT_MODE_FIRST_COPY, selectMode: COMBINE_SELECT_MODE_COPY });
}

/**
 * Replaces the annotation tool's line in the Selection (i) while no presented
 * pane is colored by a field.
 *
 * An annotation press is read on the field of the pane it lands in, and a
 * pane colored by none selects nothing (the press is answered with
 * `SELECTION_NOTICE.noPanelField`). So "Alt+click a cell to select" is a
 * promise the app cannot keep only when no pane on screen has a field — in a
 * grid, the focused view having none is not enough — and only then does the
 * panel name the missing precondition and the control that supplies it.
 */
export const ANNOTATION_NEEDS_FIELD_COPY =
  `Color by a field first (${PLACES.coloringFiltering.name}), then Alt+click a cell.`;

/**
 * Why a completed gesture left the selection exactly as it was.
 *
 * A gesture that changes nothing must not be recorded as a step — it would
 * inflate the step counter and cost an undo for an action that did nothing —
 * but it must not be silent either, or it reads as the tool being broken.
 *
 * `noCellUnderPointer` names the two remedies hit testing responds to. A click
 * hits the dot drawn under the pointer, sized exactly as the shader sizes it
 * (`findScreenSpacePick` in `rendering/picking.js`), so Point size widens what
 * is hittable. Zoom does too: a nearer camera draws larger dots under
 * perspective and selects a finer LOD level, and picking rejects every cell the
 * active level has not admitted.
 *
 * `noFieldValue` and `noPanelField` name the panel, not the focused view: in a
 * grid of views an annotation gesture is read on the field of the panel it
 * landed in, and the gesture never moves focus.
 */
export const SELECTION_NOTICE = Object.freeze({
  noFieldValue:
    'That cell has no value on that panel\'s field, so there is nothing to select.',
  noPanelField:
    'That panel is not colored by a field, so there is nothing to select.',
  noCellUnderPointer:
    'That click did not land on a cell, so there is nothing to select. Zoom '
    + 'in or raise Point size to make cells easier to hit: only the cells the '
    + 'viewer is currently drawing can be clicked.',
  releasedOffView:
    'That gesture ended outside the view, so nothing was selected.',
  interrupted:
    'That gesture was interrupted before it ended, by a second finger or by '
    + 'the browser, so nothing was selected.',
  escaped: 'Esc let that gesture go, so nothing was selected.',
  keysLeft:
    'The box drawn by keys was let go when the plot was clicked or left, so '
    + 'nothing was selected.',
  unchanged: 'That gesture did not change the selection.'
});

/**
 * The selection bar's one-line invitation for each tool while Select mode is
 * on and nothing is being selected. The bar sits over the plot, where the
 * panel's longer copy (which is about Alt) cannot fit and is not visible on a
 * phone, so it names the tool and the gesture a finger or a plain click makes.
 */
export const SELECT_BAR_HINT = Object.freeze({
  annotation: `${SELECTION_TOOLS.annotation.name}: tap or click a cell to select its group.`,
  knn: `${SELECTION_TOOLS.knn.name}: press a cell and drag up to grow along neighbors.`,
  proximity: `${SELECTION_TOOLS.proximity.name}: press a cell and drag to select nearby cells.`,
  lasso: `${SELECTION_TOOLS.lasso.name}: draw around cells to select them.`,
  box: `${SELECTION_TOOLS.box.name}: drag a box around cells to select them.`
});

/**
 * The selection bar's annotation invitation while no presented pane is
 * colored by a field, when a tap could not select anything (see
 * ANNOTATION_NEEDS_FIELD_COPY).
 */
export const SELECT_BAR_ANNOTATION_NEEDS_FIELD_HINT =
  `${SELECTION_TOOLS.annotation.name}: color by a field in the menu first, then tap a cell.`;

/**
 * The selection bar's short form of each SELECTION_NOTICE. The panel keeps the
 * full sentence; the bar has one line, and it must still say that a tap that
 * missed changed nothing, or an empty-space tap reads as a broken tool.
 */
const SELECT_BAR_NOTICE = new Map([
  [SELECTION_NOTICE.noFieldValue, 'That cell has no value here. Nothing changed.'],
  [SELECTION_NOTICE.noPanelField, 'That panel has no field. Nothing changed.'],
  [SELECTION_NOTICE.noCellUnderPointer, 'No cell there. Nothing changed; zoom in to hit cells.'],
  [SELECTION_NOTICE.releasedOffView, 'Ended outside the view. Nothing changed.'],
  [SELECTION_NOTICE.interrupted, 'Gesture interrupted. Nothing changed.'],
  [SELECTION_NOTICE.escaped, 'Let go with Esc. Nothing changed.'],
  [SELECTION_NOTICE.keysLeft, 'Box by keys let go. Nothing changed.'],
  [SELECTION_NOTICE.unchanged, 'That gesture changed nothing.']
]);

/**
 * @param {string} notice "" or one SELECTION_NOTICE value
 * @returns {string} the selection bar's line for it ("" for none)
 */
export function selectBarNotice(notice) {
  if (notice === '') return '';
  if (!SELECT_BAR_NOTICE.has(notice)) {
    throw new ContractError('selection-notice',
      'Selection notice must be exactly "" or one SELECTION_NOTICE value.'
    );
  }
  return SELECT_BAR_NOTICE.get(notice);
}

/**
 * The wording for each reason the renderer abandons a gesture.
 *
 * The renderer reports what happened — a pick that found no cell, a release
 * that landed off the view — and nothing about what the user is told; the
 * sentence is the tool's. Both notices ride the same one-line slot as every
 * other `SELECTION_NOTICE`, so repeating the gesture repaints an identical
 * panel rather than stacking a second line, and the readout directly above
 * them already distinguishes the two cases the user cares about: the idle mode
 * copy when nothing was in progress, and "Step N: X cells — current selection"
 * when the miss interrupted an add, subtract, or intersect that stands
 * untouched.
 */
const ABANDONED_GESTURE_NOTICE = Object.freeze({
  'no-cell-under-pointer': SELECTION_NOTICE.noCellUnderPointer,
  'no-field-in-pane': SELECTION_NOTICE.noPanelField,
  'released-off-view': SELECTION_NOTICE.releasedOffView,
  interrupted: SELECTION_NOTICE.interrupted,
  escaped: SELECTION_NOTICE.escaped,
  'keys-left': SELECTION_NOTICE.keysLeft
});

/** Every reason any selection tool will accept from the renderer. */
export const ABANDONED_GESTURE_REASONS = Object.freeze([
  'no-cell-under-pointer',
  'released-off-view',
  'interrupted',
  'escaped',
  'keys-left'
]);

/**
 * The reasons the annotation tool accepts: the shared ones, plus a press in a
 * pane colored by no field, which only the annotation tool reads a field for.
 */
export const ANNOTATION_ABANDONED_GESTURE_REASONS = Object.freeze([
  ...ABANDONED_GESTURE_REASONS,
  'no-field-in-pane'
]);

/**
 * @param {string} reason
 * @returns {string} the notice one abandoned gesture is explained with
 */
export function abandonedGestureNotice(reason) {
  if (!Object.hasOwn(ABANDONED_GESTURE_NOTICE, reason)) {
    throw new ContractError('selection-abandon-reason',
      `Unknown abandoned gesture reason: ${reason}.`
    );
  }
  return ABANDONED_GESTURE_NOTICE[reason];
}

/**
 * Render one selection notice as the extra line under a step readout.
 *
 * Notices are module constants, never user text, so they are interpolated
 * directly; the guard exists so a future caller cannot quietly start feeding
 * arbitrary strings into `innerHTML` through this door.
 *
 * @param {string} notice
 * @returns {string}
 */
function requireSelectionNotice(notice) {
  if (
    typeof notice !== 'string'
    || notice.length === 0
    || notice !== notice.trim()
    || !Object.values(SELECTION_NOTICE).includes(notice)
  ) {
    throw new ContractError('selection-notice',
      'Selection notice must be exactly "" or one SELECTION_NOTICE value.'
    );
  }
  return notice;
}

export function selectionNoticeHtml(notice) {
  if (notice === '') return '';
  return `<br><small>${requireSelectionNotice(notice)}</small>`;
}

/**
 * The panel line of a tool with nothing in progress: the notice of the
 * gesture that just ended, else the tool's gesture (`TOOL_IDLE_COPY`,
 * `gestureHtml`).
 *
 * @param {keyof TOOL_IDLE_COPY} idle - the tool, or `annotationNeedsField`
 * @param {string} notice
 * @returns {string}
 */
export function idleSelectionNoticeHtml(idle, notice) {
  if (!Object.hasOwn(TOOL_IDLE_COPY, idle)) {
    throw new ContractError('selection-idle-line', `Unknown selection tool idle line: ${idle}.`);
  }
  if (notice !== '') return `<small>${requireSelectionNotice(notice)}</small>`;
  const copy = TOOL_IDLE_COPY[idle];
  return gestureHtml({ ...copy, touch: idle === 'annotationNeedsField' ? copy.keys : SELECT_MODE_FIRST_COPY });
}
