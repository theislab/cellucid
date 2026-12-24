/**
 * @fileoverview The centroid labels: each category's name over the middle of
 * its cells, page elements on the label layer above the plot. A view's labels
 * are published whole and each element belongs to one view; on every drawn
 * frame each is placed where its centroid stands in the view's pane, and
 * shown only inside the pane's presented part. Where another name is, one
 * stands as near as it finds room, a line leading to its cells when it is
 * away from them, and one that finds none is left out until there is room:
 * the placement a figure's names have too (`utils/label-places.js`), found
 * when the picture comes to rest. A long one is cut where it is like the
 * others (`utils/short-names.js`). Their text has one size in every view, the
 * label layer's, which costs a frame nothing.
 *
 * @module rendering/centroid-labels
 */

import { POINT_VISIBILITY_THRESHOLD } from './alpha-visibility.js';
import { assertCentroidLabelEntries, assertFiniteNumberInRange, assertViewId } from './viewer/viewer-contracts.js';
import { ContractError } from '../utils/errors.js';
import { LABEL_LINE_WIDTH, labelBox, nameRoom, placeLabels } from '../utils/label-places.js';
import { namePieceNodes } from '../utils/name-pieces.js';
import { drawnName, nameParts, piecesWithin } from '../utils/short-names.js';
import { textMeasureIn } from '../utils/text-measure.js';

/** The labels' text size in CSS pixels: what the page opens with, and what it may be set to. */
export const CENTROID_LABEL_PX = Object.freeze({ standard: 11, min: 8, max: 40 });

/**
 * Where a name stands from its centroid, in CSS pixels: its middle, and where the line there meets the name's edge
 * (null without a line).
 *
 * @typedef {{x: number, y: number, edge: {x: number, y: number}|null}} PlaceFromCentroid
 */

/** @type {PlaceFromCentroid} */
const AT_CENTROID = Object.freeze({ x: 0, y: 0, edge: null });

/** @returns {PlaceFromCentroid} */
function fromCentroid({ x, y, line }, centroidX, centroidY) {
  if (x === centroidX && y === centroidY) return AT_CENTROID;
  return { x: x - centroidX, y: y - centroidY, edge: line === null ? null : { x: line.to.x - centroidX, y: line.to.y - centroidY } };
}

/**
 * What a view's labels stand by, from one frame to the next.
 *
 * @typedef {object} LabelPlacement
 * @property {ReadonlyArray<{el: HTMLElement, position: ReadonlyArray<number>, alpha?: number, cells?: number}>} labels - The labels it is of
 * @property {number} size - The text size it is of
 * @property {number} room - How wide a name may be drawn, in CSS pixels
 * @property {import('../utils/short-names.js').NamePart[][]|null} parts - What each name is cut by; null while each has room
 * @property {Float64Array} widths - Each one's text as drawn, in CSS pixels; NaN for one not measured yet
 * @property {number[]} order - The labels in the order they are placed: those that name the most cells first
 * @property {import('../utils/label-places.js').Box} box - The pane's presented part
 * @property {Float64Array} anchors - Where each one's centroid is in the pane, x and y; NaN for one not shown
 * @property {Array<PlaceFromCentroid|null>|null} places - Each one's place; null for one with no room, or before the first is found
 * @property {boolean} settled - The places were found for these anchors
 */

/**
 * @param {object} options
 * @param {HTMLElement|null|undefined} options.labelLayer
 * @param {Float32Array} options.mvpMatrix - The matrix of the pane being drawn, rewritten in place by the viewer
 * @param {(viewId: string) => boolean} options.showsLabels
 * @param {() => boolean} options.isSingleLayout - One pane fills the plot
 * @param {() => string} options.getFocusedViewId
 */
export function createCentroidLabels({
  labelLayer,
  mvpMatrix,
  showsLabels,
  isSingleLayout,
  getFocusedViewId,
}) {
  const vec4 = glMatrix.vec4;
  const tempVec4 = vec4.create();
  const viewCentroidLabels = new Map();
  const hiddenCentroidLabelViews = new Set();
  const EMPTY_CENTROID_LABELS = Object.freeze([]);
  const centroidLabelOwners = new WeakMap();
  const centroidLabelPresentation = new WeakMap();
  /** What is drawn of each name that is cut. @type {WeakMap<HTMLElement, string>} */
  const cutNames = new WeakMap();
  const pendingCentroidLabelRetirements = new Map();
  /** @type {Map<string, LabelPlacement>} */
  const placements = new Map();
  let labelSize = CENTROID_LABEL_PX.standard;

  function getLabelsForView(viewId) {
    return (
      viewCentroidLabels.get(assertViewId(viewId)) ??
      EMPTY_CENTROID_LABELS
    );
  }

  function createOwnedCentroidLabel(item) {
    const owned = {
      el: item.el,
      position: Object.freeze([...item.position])
    };
    if (Object.hasOwn(item, 'alpha')) {
      owned.alpha = item.alpha;
    }
    if (Object.hasOwn(item, 'cells')) {
      owned.cells = item.cells;
    }
    return Object.freeze(owned);
  }

  function queueCentroidLabelRetirements(viewId, labels, excludedElements = null) {
    const key = assertViewId(viewId);
    const pending = pendingCentroidLabelRetirements.get(key) || [];
    const queuedElements = new Set(pending.map(item => item.el));
    for (const item of labels) {
      const element = item?.el;
      if (
        !(element instanceof HTMLElement) ||
        excludedElements?.has(element) ||
        queuedElements.has(element)
      ) {
        continue;
      }
      pending.push(item);
      queuedElements.add(element);
      centroidLabelOwners.set(element, key);
    }
    if (pending.length > 0) {
      pendingCentroidLabelRetirements.set(key, pending);
    }
  }

  function cancelCentroidLabelRetirements(viewId, retainedElements) {
    const key = assertViewId(viewId);
    const pending = pendingCentroidLabelRetirements.get(key);
    if (!pending) return;
    const remaining = pending.filter(item => !retainedElements.has(item.el));
    if (remaining.length > 0) {
      pendingCentroidLabelRetirements.set(key, remaining);
    } else {
      pendingCentroidLabelRetirements.delete(key);
    }
  }

  /**
   * The elements of the labels `viewId` publishes now, as one set: a drain
   * asks it once per retired label, so a field with tens of thousands of
   * categories retires its labels in time linear in their number, not in
   * its square.
   */
  function centroidLabelElementsOfView(viewId) {
    const labels =
      viewCentroidLabels.get(assertViewId(viewId)) ??
      EMPTY_CENTROID_LABELS;
    return new Set(labels.map(item => item.el));
  }

  function drainCentroidLabelRetirements(viewId) {
    const key = assertViewId(viewId);
    const pending = pendingCentroidLabelRetirements.get(key) || [];
    pendingCentroidLabelRetirements.delete(key);
    const failed = [];
    const failures = [];
    // Removing an element from the DOM does not change what the view
    // publishes, so the set holds for the whole drain.
    const published = pending.length === 0 ? null : centroidLabelElementsOfView(key);
    for (const item of pending) {
      const element = item.el;
      let retirementError = null;
      const parent = element.parentNode;
      if (parent !== null) {
        try {
          parent.removeChild(element);
        } catch (error) {
          // A hostile wrapper may throw after performing the removal. The
          // observable ownership state, rather than the exception alone,
          // determines whether this exact element still needs retirement.
          if (element.parentNode !== null) {
            retirementError = error instanceof Error
              ? error
              : Object.assign(new Error(
                'Centroid label retirement threw a non-Error value.'
              ), { code: 'centroid-label-retire-failed' });
          }
        }
      }
      if (element.parentNode !== null && retirementError === null) {
        retirementError = Object.assign(new Error(
          'Centroid label retirement returned without detaching its element.'
        ), { code: 'centroid-label-not-detached' });
      }
      if (element.parentNode !== null) {
        try {
          element.style.display = 'none';
        } catch (error) {
          failures.push(
            error instanceof Error
              ? error
              : Object.assign(new Error(
                'Centroid label retirement hiding threw a non-Error value.'
              ), { code: 'centroid-label-hide-failed' })
          );
        }
        failed.push(item);
        failures.push(retirementError);
        continue;
      }
      if (
        centroidLabelOwners.get(element) === key &&
        !published.has(element)
      ) {
        centroidLabelOwners.delete(element);
      }
    }
    if (failed.length > 0) {
      pendingCentroidLabelRetirements.set(key, failed);
    }
    return failures;
  }

  function removeLabelsForView(viewId) {
    const key = assertViewId(viewId);
    hiddenCentroidLabelViews.delete(key);
    const labels =
      viewCentroidLabels.get(key) ??
      EMPTY_CENTROID_LABELS;
    viewCentroidLabels.delete(key);
    placements.delete(key);
    queueCentroidLabelRetirements(key, labels);
    const failures = drainCentroidLabelRetirements(key);
    if (failures.length > 0) {
      // Keep an empty publication sentinel so terminal/disposal retries that
      // enumerate published view IDs cannot lose this pending DOM owner.
      viewCentroidLabels.set(key, []);
      throw new AggregateError(
        failures,
        `Centroid labels for view "${key}" could not be fully removed.`
      );
    }
  }

  function captureCentroidLabelDomState(item) {
    const element = item.el;
    return {
      element,
      parent: element.parentNode,
      nextSibling: element.nextSibling,
      hadViewId: element.hasAttribute('data-view-id'),
      viewId: element.getAttribute('data-view-id'),
      domAttempted: false,
      datasetAttempted: false,
      domError: null,
      datasetError: null
    };
  }

  function restoreCentroidLabelDomStates(states, viewId) {
    const key = assertViewId(viewId);
    for (let index = states.length - 1; index >= 0; index -= 1) {
      const state = states[index];
      if (state.datasetAttempted) {
        try {
          if (state.hadViewId) {
            state.element.setAttribute('data-view-id', state.viewId);
          } else {
            state.element.removeAttribute('data-view-id');
          }
        } catch (error) {
          state.datasetError = error;
        }
      }
      if (state.domAttempted) {
        try {
          if (state.parent === null) {
            state.element.parentNode?.removeChild(state.element);
          } else if (state.nextSibling?.parentNode === state.parent) {
            state.parent.insertBefore(state.element, state.nextSibling);
          } else {
            state.parent.appendChild(state.element);
          }
        } catch (error) {
          state.domError = error;
        }
      }
    }

    const failures = [];
    for (const state of states) {
      const datasetRestored = (
        state.element.hasAttribute('data-view-id') === state.hadViewId &&
        (
          !state.hadViewId ||
          state.element.getAttribute('data-view-id') === state.viewId
        )
      );
      if (!datasetRestored) {
        failures.push(
          state.datasetError instanceof Error
            ? state.datasetError
            : Object.assign(new Error(
              'Centroid label rollback could not restore data-view-id.'
            ), { code: 'centroid-label-rollback-view-id' })
        );
      }

      const domRestored = (
        !state.domAttempted ||
        (
          state.element.parentNode === state.parent &&
          state.element.nextSibling === state.nextSibling
        )
      );
      if (!domRestored) {
        failures.push(
          state.domError instanceof Error
            ? state.domError
            : Object.assign(new Error(
              'Centroid label rollback could not restore DOM ownership.'
            ), { code: 'centroid-label-rollback-owner' })
        );
        if (
          state.parent !== labelLayer &&
          state.element.parentNode === labelLayer
        ) {
          try {
            state.element.style.display = 'none';
          } catch (error) {
            failures.push(
              error instanceof Error
                ? error
                : Object.assign(new Error(
                  'Centroid label rollback hiding threw a non-Error value.'
                ), { code: 'centroid-label-hide-failed' })
            );
          }
          const rollbackLabel = Object.freeze({
            el: state.element,
            position: Object.freeze([0, 0, 0]),
            alpha: 0
          });
          centroidLabelOwners.set(state.element, key);
          queueCentroidLabelRetirements(key, [rollbackLabel]);
          if (!viewCentroidLabels.has(key)) {
            viewCentroidLabels.set(key, []);
          }
        }
      }
    }
    return failures;
  }

  function hideLabelsForView(viewId) {
    const key = assertViewId(viewId);
    if (hiddenCentroidLabelViews.has(key)) return;
    const labels = getLabelsForView(key);
    for (const item of labels) {
      const element = item?.el;
      if (!element) continue;
      let previous = centroidLabelPresentation.get(element);
      if (!previous) {
        previous = {
          visible: null,
          screenX: Number.NaN,
          screenY: Number.NaN,
          place: AT_CENTROID,
          line: null
        };
        centroidLabelPresentation.set(element, previous);
      }
      if (
        previous.visible !== false ||
        element.style.display !== 'none'
      ) {
        element.style.display = 'none';
      }
      previous.visible = false;
    }
    hiddenCentroidLabelViews.add(key);
  }

  function retireCentroidLabelOwners() {
    const failures = [];
    const ownedViewIds = new Set([
      ...viewCentroidLabels.keys(),
      ...pendingCentroidLabelRetirements.keys(),
    ]);
    for (const viewId of ownedViewIds) {
      try {
        removeLabelsForView(viewId);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        'Viewer centroid-label retirement was incomplete.'
      );
    }
  }

  function updateLabelLayerVisibility() {
    labelLayerAnyVisible = false;
    labelLayerSingleMode = isSingleLayout();
    labelLayerFocusKey = getFocusedViewId();
    // forEach with a hoisted callback rather than an entries() iterator: this
    // runs on every drawn frame.
    viewCentroidLabels.forEach(updateLabelLayerVisibilityForView);
    if (labelLayer) {
      const display = labelLayerAnyVisible ? 'block' : 'none';
      if (labelLayer.style.display !== display) {
        labelLayer.style.display = display;
      }
    }
  }

  let labelLayerAnyVisible = false;
  let labelLayerSingleMode = false;
  let labelLayerFocusKey = '';
  function updateLabelLayerVisibilityForView(labels, viewId) {
    // In single mode the first visible label settles the layer.
    if (labelLayerAnyVisible && labelLayerSingleMode) return;
    if (!showsLabels(viewId) || !labels.length) return;
    const isActiveView = String(viewId) === labelLayerFocusKey;
    if (labelLayerSingleMode && !isActiveView) {
      hideLabelsForView(viewId);
      return;
    }
    if (labelLayerAnyVisible) return;
    for (let index = 0; index < labels.length; index++) {
      const item = labels[index];
      if (item?.el && item.el.style.display !== 'none') {
        labelLayerAnyVisible = true;
        return;
      }
    }
  }

  /**
   * What a view's labels stand by: made new when they are published or sized.
   *
   * @param {string} viewId
   * @param {ReturnType<typeof getLabelsForView>} labels
   * @returns {LabelPlacement}
   */
  function placementOf(viewId, labels) {
    const kept = placements.get(viewId);
    if (kept?.labels === labels && kept.size === labelSize) return kept;
    const placement = {
      labels,
      size: labelSize,
      room: 0,
      parts: null,
      widths: new Float64Array(labels.length).fill(Number.NaN),
      order: labels.map((_, index) => index).sort((a, b) => (labels[b].cells ?? 0) - (labels[a].cells ?? 0)),
      box: { left: 0, top: 0, right: 0, bottom: 0 },
      anchors: new Float64Array(labels.length * 2).fill(Number.NaN),
      places: null,
      settled: false,
    };
    placements.set(viewId, placement);
    return placement;
  }

  /** Draw a name in the pane's room for it (`nameRoom`), and say how wide it is. */
  function fitName(placement, index, measure) {
    const { labels, room } = placement;
    const { el } = labels[index];
    const name = el.textContent ?? '';
    const width = measure(name);
    if (width <= room && !cutNames.has(el)) return width;
    if (width > room) placement.parts ??= nameParts(labels.map(label => label.el.textContent ?? ''));
    const pieces = width > room ? piecesWithin(placement.parts[index], room, measure) : [{ text: name, cut: false }];
    const drawn = drawnName(pieces);
    if (cutNames.get(el) !== drawn) {
      const line = centroidLabelPresentation.get(el)?.line ?? null;
      el.replaceChildren(...namePieceNodes(pieces, el.ownerDocument), ...(line === null ? [] : [line]));
    }
    if (width > room) cutNames.set(el, drawn);
    else cutNames.delete(el);
    return measure(drawn);
  }

  /** Find the names in view their places (`utils/label-places.js`), each kept as the way there from its centroid. */
  function findPlaces(placement) {
    const { labels, widths, order, anchors, box } = placement;
    const shown = order.filter(index => !Number.isNaN(anchors[2 * index]));
    const room = nameRoom(labelSize, box.right - box.left);
    if (placement.room !== room) {
      placement.room = room;
      widths.fill(Number.NaN);
    }
    if (shown.some(index => Number.isNaN(widths[index]))) {
      const measureText = textMeasureIn(window.getComputedStyle(labelLayer).fontFamily);
      const measure = text => measureText(text, labelSize);
      for (const index of shown) if (Number.isNaN(widths[index])) widths[index] = fitName(placement, index, measure);
    }
    const found = placeLabels(
      shown.map(index => {
        // Where it stood last: a picture that moved a little keeps every name on its side.
        const { x, y } = centroidLabelPresentation.get(labels[index].el)?.place ?? AT_CENTROID;
        const far = Math.hypot(x, y);
        return labelBox(
          { x: anchors[2 * index], y: anchors[2 * index + 1] }, widths[index], labelSize, far === 0 ? null : { x: x / far, y: y / far },
        );
      }),
      null,
      box,
    );
    placement.places = labels.map(() => AT_CENTROID);
    shown.forEach((index, at) => {
      const place = found[at];
      placement.places[index] = place === null ? null : fromCentroid(place, anchors[2 * index], anchors[2 * index + 1]);
    });
    placement.settled = true;
  }

  /**
   * Place one pane's centroid labels. Projection maps NDC onto the pane's
   * render rectangle; a label is shown only while its centroid is inside its
   * presented part, so no label sits under the sidebar or over a neighboring
   * grid cell. While the camera moves each keeps its place beside its
   * centroid, so none jumps; the names find new places once a frame draws
   * what the one before it drew.
   */
  function updateCentroidLabelPositions(labels, pane, viewId) {
    hiddenCentroidLabelViews.delete(viewId);
    // Pane rectangles are canvas-local CSS pixels resolved from the
    // ResizeObserver-owned canvas size: no per-label layout read.
    const vpX = pane.cssLeft;
    const vpY = pane.cssTop;
    const vpW = pane.cssWidth;
    const vpH = pane.cssHeight;
    const visibleLeft = pane.visibleCssLeft;
    const visibleTop = pane.visibleCssTop;
    const visibleRight = visibleLeft + pane.visibleCssWidth;
    const visibleBottom = visibleTop + pane.visibleCssHeight;
    // Small margin to hide labels that are partially outside (avoids text clipping at edges)
    const margin = 5;

    const placement = placementOf(viewId, labels);
    const { anchors, box } = placement;
    let moved = box.left !== visibleLeft || box.top !== visibleTop || box.right !== visibleRight || box.bottom !== visibleBottom;
    if (moved) placement.box = { left: visibleLeft, top: visibleTop, right: visibleRight, bottom: visibleBottom };
    for (let index = 0; index < labels.length; index++) {
      const item = labels[index];
      let screenX = Number.NaN;
      let screenY = Number.NaN;
      if (item.alpha == null || item.alpha >= POINT_VISIBILITY_THRESHOLD) {
        vec4.set(tempVec4, item.position[0], item.position[1], item.position[2], 1);
        vec4.transformMat4(tempVec4, tempVec4, mvpMatrix);
        if (tempVec4[3] > 0) {
          // NDC x: -1 = left, +1 = right
          screenX = vpX + ((tempVec4[0] / tempVec4[3]) * 0.5 + 0.5) * vpW;
          // NDC y: -1 = bottom, +1 = top; CSS y: 0 = top
          screenY = vpY + (0.5 - (tempVec4[1] / tempVec4[3]) * 0.5) * vpH;
        }
      }
      if (!(
        screenX >= visibleLeft + margin &&
        screenX <= visibleRight - margin &&
        screenY >= visibleTop + margin &&
        screenY <= visibleBottom - margin
      )) {
        screenX = Number.NaN;
        screenY = Number.NaN;
      }
      if (!Object.is(anchors[2 * index], screenX) || !Object.is(anchors[2 * index + 1], screenY)) {
        anchors[2 * index] = screenX;
        anchors[2 * index + 1] = screenY;
        moved = true;
      }
    }
    if (placement.places === null || (!moved && !placement.settled)) findPlaces(placement);
    else if (moved) placement.settled = false;

    for (let index = 0; index < labels.length; index++) {
      const element = labels[index].el;
      const place = placement.places[index];
      let previous = centroidLabelPresentation.get(element);
      if (!previous) {
        previous = {
          visible: null,
          screenX: Number.NaN,
          screenY: Number.NaN,
          place: AT_CENTROID,
          line: null
        };
        centroidLabelPresentation.set(element, previous);
      }

      if (place === null || Number.isNaN(anchors[2 * index])) {
        if (
          previous.visible !== false ||
          element.style.display !== 'none'
        ) {
          element.style.display = 'none';
        }
        previous.visible = false;
        continue;
      }

      if (
        previous.visible !== true ||
        element.style.display !== 'block'
      ) {
        element.style.display = 'block';
        previous.visible = true;
      }
      const screenX = anchors[2 * index] + place.x;
      const screenY = anchors[2 * index + 1] + place.y;
      if (previous.screenX !== screenX) {
        element.style.left = `${screenX}px`;
        previous.screenX = screenX;
      }
      if (previous.screenY !== screenY) {
        element.style.top = `${screenY}px`;
        previous.screenY = screenY;
      }
      if (previous.place !== place) {
        presentLine(element, previous, place);
        previous.place = place;
      }
    }
  }

  /**
   * Draw a label's line from its name to its centroid: an element in the label's own, which moves with it. The label
   * then lies under those without a line, so the line passes under their names.
   */
  function presentLine(element, previous, { x, y, edge }) {
    element.style.zIndex = edge === null ? '' : '-1';
    if (edge === null) {
      if (previous.line !== null) previous.line.style.display = 'none';
      return;
    }
    if (previous.line === null) {
      previous.line = element.ownerDocument.createElement('span');
      previous.line.className = 'centroid-label-line';
      previous.line.style.height = `${LABEL_LINE_WIDTH}em`;
      element.appendChild(previous.line);
    }
    const { style } = previous.line;
    // From the label's middle, which `left` and `top` place.
    style.left = `calc(50% + ${edge.x - x}px)`;
    style.top = `calc(50% + ${edge.y - y}px)`;
    style.width = `${Math.hypot(edge.x, edge.y)}px`;
    style.transform = `rotate(${Math.atan2(-edge.y, -edge.x)}rad) translateY(-50%)`;
    style.display = 'block';
  }

  /** Place a view's centroid labels in the pane this frame drew it in, or hide them while they are off. */
  function placePaneLabels(viewId, pane) {
    if (!showsLabels(viewId)) {
      hideLabelsForView(viewId);
      return;
    }
    const labels = getLabelsForView(viewId);
    if (labels.length) updateCentroidLabelPositions(labels, pane, viewId);
  }

  /**
   * The names the last drawn frame shows of a view, as drawn, and where each stands (canvas CSS pixels).
   *
   * @returns {Array<{text: string} & import('../utils/label-places.js').LabelPlace>}
   */
  function presentedLabels(viewId) {
    const presented = [];
    for (const { el } of getLabelsForView(viewId)) {
      const placed = centroidLabelPresentation.get(el);
      if (placed?.visible !== true) continue;
      const { screenX: x, screenY: y, place } = placed;
      const from = { x: x - place.x, y: y - place.y };
      presented.push({
        text: cutNames.get(el) ?? el.textContent ?? '', x, y,
        line: place.edge === null ? null : { from, to: { x: from.x + place.edge.x, y: from.y + place.edge.y } },
      });
    }
    return presented;
  }

  /**
   * Publish a view's labels: whole, or the page as it was and the reason.
   *
   * @param {string} targetId - A view the viewer knows
   * @param {Iterable<{el: HTMLElement, position: ArrayLike<number>, alpha?: number, cells?: number}>} labels - `cells`: how many cells it
   *   names; those of the most are placed first
   */
  function publishCentroidLabels(targetId, labels) {
    const entries = [...assertCentroidLabelEntries(labels)];
    if (entries.length > 0 && !labelLayer) {
      throw Object.assign(new Error(
        'Centroid labels require a label-layer element.'
      ), { code: 'centroid-label-layer' });
    }
    const candidateElements = new Set();
    for (const [index, item] of entries.entries()) {
      const element = item.el;
      if (candidateElements.has(element)) {
        throw new ContractError('centroid-label-twice',
          `Centroid label ${index} aliases an element already present in this publication.`
        );
      }
      if (
        centroidLabelOwners.has(element) &&
        centroidLabelOwners.get(element) !== targetId
      ) {
        throw new ContractError('centroid-label-owned',
          `Centroid label ${index} is already owned by view ` +
          `"${centroidLabelOwners.get(element)}".`
        );
      }
      candidateElements.add(element);
    }

    const domStates = entries.map(captureCentroidLabelDomState);
    try {
      for (const state of domStates) {
        if (state.element.parentNode !== labelLayer) {
          state.domAttempted = true;
          labelLayer.appendChild(state.element);
        }
      }
      for (const state of domStates) {
        state.datasetAttempted = true;
        state.element.setAttribute('data-view-id', targetId);
      }
    } catch (error) {
      const rollbackFailures = restoreCentroidLabelDomStates(
        domStates,
        targetId
      );
      if (rollbackFailures.length > 0) {
        throw Object.assign(new AggregateError(
          [error, ...rollbackFailures],
          `Centroid labels for view "${targetId}" were not published and rollback was incomplete.`
        ), { code: 'centroid-labels-rollback-failed' });
      }
      throw error;
    }

    const previousLabels =
      viewCentroidLabels.get(targetId) ??
      EMPTY_CENTROID_LABELS;
    const ownedEntries = entries.map(createOwnedCentroidLabel);
    cancelCentroidLabelRetirements(targetId, candidateElements);
    viewCentroidLabels.set(targetId, ownedEntries);
    hiddenCentroidLabelViews.delete(targetId);
    for (const element of candidateElements) {
      centroidLabelOwners.set(element, targetId);
    }
    queueCentroidLabelRetirements(
      targetId,
      previousLabels,
      candidateElements
    );
    if (!showsLabels(targetId)) {
      hideLabelsForView(targetId);
    }

    const settlementFailures = drainCentroidLabelRetirements(targetId);
    try {
      updateLabelLayerVisibility();
    } catch (error) {
      settlementFailures.push(
        error instanceof Error
          ? error
          : Object.assign(new Error(
            'Centroid label visibility reconciliation threw a non-Error value.'
          ), { code: 'centroid-label-visibility-failed' })
      );
    }
    if (settlementFailures.length > 0) {
      throw Object.assign(new AggregateError(
        settlementFailures,
        `Centroid labels for view "${targetId}" were published, but prior-generation settlement was incomplete.`
      ), { code: 'centroid-labels-retirement-pending' });
    }
  }

  /**
   * Set the text size of every view's labels.
   *
   * @param {number} px - CSS pixels, within `CENTROID_LABEL_PX`
   * @returns {boolean} whether it changed
   */
  function setLabelSize(px) {
    const next = assertFiniteNumberInRange(px, CENTROID_LABEL_PX.min, CENTROID_LABEL_PX.max, 'Centroid label size');
    if (next === labelSize) return false;
    labelSize = next;
    if (labelLayer) labelLayer.style.fontSize = `${labelSize}px`;
    return true;
  }

  if (labelLayer) labelLayer.style.fontSize = `${labelSize}px`;

  return {
    publish: publishCentroidLabels,
    getSize: () => labelSize,
    setSize: setLabelSize,
    remove: removeLabelsForView,
    hide: hideLabelsForView,
    hasView: viewId => viewCentroidLabels.has(viewId),
    getViewIds: () => Array.from(viewCentroidLabels.keys()),
    placePaneLabels,
    presentedLabels,
    updateLayerVisibility: updateLabelLayerVisibility,
    forgetHiddenViews: () => hiddenCentroidLabelViews.clear(),
    retire: retireCentroidLabelOwners,
  };
}
