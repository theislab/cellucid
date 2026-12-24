/**
 * @fileoverview What a selection gesture draws over the plot, on one 2D
 * canvas above the WebGL one: the path of a lasso, a box or a stroke, the
 * circle of a proximity drag and the reach of a k-NN drag, each clipped to
 * the pane it was started in.
 *
 * @module rendering/selection-overlay
 */

import { readPositionXYZ } from '../data/position-layout.js';
import {
  requireHighlightPositions,
  requireHighlightMatrix,
  requireHighlightViewport,
} from './highlight-contracts.js';

/**
 * Clip an overlay drawing to the part of the canvas its pane presents, as
 * the WebGL scissor clips the pane's points: an indicator never spills under
 * the sidebar or into a neighboring grid cell.
 */
function clipToPresentedPane(ctx, viewport) {
  ctx.beginPath();
  ctx.rect(
    viewport.visibleOffsetX,
    viewport.visibleOffsetY,
    viewport.visibleWidth,
    viewport.visibleHeight
  );
  ctx.clip();
}

const lassoParentPositionOwners = new WeakMap();

function acquireLassoParentPosition(parentElement) {
  const existing = lassoParentPositionOwners.get(parentElement);
  if (existing) {
    existing.ownerCount++;
    return { parentElement, record: existing, released: false };
  }

  const previousInlinePosition = parentElement.style.position;
  const computedPosition = window.getComputedStyle(parentElement).position;
  const changedInlinePosition = computedPosition === 'static';
  if (changedInlinePosition) {
    parentElement.style.position = 'relative';
  }
  const record = {
    ownerCount: 1,
    previousInlinePosition,
    changedInlinePosition,
  };
  lassoParentPositionOwners.set(parentElement, record);
  return { parentElement, record, released: false };
}

export function releaseLassoParentPosition(lease) {
  if (!lease || lease.released) return;
  const { parentElement, record } = lease;
  const current = lassoParentPositionOwners.get(parentElement);
  if (current !== record) {
    lease.released = true;
    return;
  }
  if (record.ownerCount > 1) {
    record.ownerCount--;
    lease.released = true;
    return;
  }

  // Restore only the inline value owned by this overlay generation. If another
  // component changed the parent meanwhile, its newer publication wins.
  if (
    record.changedInlinePosition &&
    parentElement.style.position === 'relative'
  ) {
    parentElement.style.position = record.previousInlinePosition;
  }
  lassoParentPositionOwners.delete(parentElement);
  lease.released = true;
}

/**
 * Create a 2D overlay canvas attached to the same parent as the main canvas.
 * Returns the canvas, context, resize subscription, and parent-style lease.
 */
export function createLassoOverlay(canvas) {
  const parentElement = canvas.parentElement;
  if (!parentElement) {
    throw Object.assign(new Error(
      'Highlight lasso overlay requires the main canvas to have a parent element.'
    ), { code: 'lasso-canvas-parent' });
  }

  const lassoCanvas = document.createElement('canvas');
  lassoCanvas.id = 'lasso-overlay';
  lassoCanvas.style.cssText = `
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 10;
    display: none;
  `;
  const parentPositionLease = acquireLassoParentPosition(parentElement);
  let lassoCtx = null;
  let observer = null;
  let activeDprRegistration = null;
  const dprRegistrations = new Set();
  let resizeSubscriptionActive = true;

  function syncLassoCanvasSize() {
    if (!resizeSubscriptionActive) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    lassoCanvas.width = Math.floor(rect.width * dpr);
    lassoCanvas.height = Math.floor(rect.height * dpr);
    lassoCanvas.style.width = rect.width + 'px';
    lassoCanvas.style.height = rect.height + 'px';
    lassoCtx.setTransform(1, 0, 0, 1, 0, 0);
    lassoCtx.scale(dpr, dpr);
  }

  function retireDprRegistration(registration) {
    registration.mediaQuery.removeEventListener(
      'change',
      registration.handler
    );
    dprRegistrations.delete(registration);
  }

  function armDprMonitor() {
    if (!resizeSubscriptionActive) return;
    const dpr = window.devicePixelRatio || 1;
    const registration = {
      handler: null,
      mediaQuery: window.matchMedia(`(resolution: ${dpr}dppx)`),
    };
    registration.handler = () => {
      if (
        !resizeSubscriptionActive ||
        activeDprRegistration !== registration
      ) {
        return;
      }
      syncLassoCanvasSize();
      armDprMonitor();
    };
    // Record candidate ownership before the fallible external subscription so
    // a host that attaches and then throws can still be rolled back exactly.
    dprRegistrations.add(registration);
    try {
      registration.mediaQuery.addEventListener(
        'change',
        registration.handler
      );
    } catch (error) {
      try {
        retireDprRegistration(registration);
      } catch (cleanupError) {
        throw Object.assign(new AggregateError(
          [error, cleanupError],
          'Highlight lasso DPR-listener setup and rollback both failed.'
        ), { code: 'lasso-dpr-listener-failed' });
      }
      throw error;
    }

    const previousRegistration = activeDprRegistration;
    activeDprRegistration = registration;
    if (previousRegistration !== null) {
      // Retire every stale generation, including an older generation whose
      // prior external removal failed. Identity fencing keeps all retained
      // handlers inert until one of these bounded retries succeeds.
      for (const staleRegistration of dprRegistrations) {
        if (staleRegistration === registration) continue;
        try {
          retireDprRegistration(staleRegistration);
        } catch {
          // Explicit disposal owns the final retry if the host remains hostile.
        }
      }
    }
  }

  function disconnectResizeSources() {
    // Fence already-queued ResizeObserver and media-query callbacks before
    // attempting any fallible external cleanup.
    resizeSubscriptionActive = false;
    activeDprRegistration = null;
    const failures = [];
    if (observer !== null) {
      try {
        observer.disconnect();
        observer = null;
      } catch (error) {
        failures.push(error);
      }
    }
    for (const registration of dprRegistrations) {
      try {
        retireDprRegistration(registration);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        `Highlight lasso resize subscription retains ${failures.length} pending cleanup failure(s).`
      ), { code: 'lasso-subscription-pending' });
    }
  }

  try {
    parentElement.appendChild(lassoCanvas);
    lassoCtx = lassoCanvas.getContext('2d');
    if (!lassoCtx) {
      throw Object.assign(new Error('Unable to allocate the highlight lasso 2D context.'), { code: 'lasso-context' });
    }
    syncLassoCanvasSize();
    observer = new ResizeObserver(syncLassoCanvasSize);
    observer.observe(canvas);
    armDprMonitor();
  } catch (error) {
    const cleanupFailures = [];
    try {
      disconnectResizeSources();
    } catch (cleanupError) {
      cleanupFailures.push(cleanupError);
    }
    try {
      lassoCanvas.remove();
    } catch (cleanupError) {
      cleanupFailures.push(cleanupError);
    }
    try {
      releaseLassoParentPosition(parentPositionLease);
    } catch (cleanupError) {
      cleanupFailures.push(cleanupError);
    }
    if (cleanupFailures.length > 0) {
      throw Object.assign(new AggregateError(
        [error, ...cleanupFailures],
        'Highlight lasso overlay construction and rollback both failed.'
      ), { code: 'lasso-overlay-failed' });
    }
    throw error;
  }

  const resizeSubscription = {
    disconnect() {
      disconnectResizeSources();
    },
  };
  return {
    lassoCanvas,
    lassoCtx,
    resizeSubscription,
    parentPositionLease,
  };
}

/**
 * Show or hide the overlay canvas. Hidden whenever nothing is drawn on it, so
 * a full-window transparent layer is not composited over the scene every
 * frame.
 */
function setOverlayShown(lassoCtx, shown) {
  const style = lassoCtx?.canvas?.style;
  if (!style) return;
  const display = shown ? '' : 'none';
  if (style.display !== display) style.display = display;
}

/**
 * How a path drawn on the overlay looks, by its role: the one under the
 * pointer (`live`: a lasso, a stroke being drawn) and one kept on the plot
 * beside it, dimmed (`kept`: the first region of a pair while the second is
 * drawn). A closed path (a lasso, a region) is filled; an open one (a line)
 * is not. Every path is dashed with a dot at each vertex.
 */
const OVERLAY_PATH_STYLES = Object.freeze({
  live: Object.freeze({
    fill: 'rgba(17, 24, 39, 0.08)',
    line: 'rgba(17, 24, 39, 0.7)',
    vertex: 'rgba(17, 24, 39, 0.9)',
  }),
  kept: Object.freeze({
    fill: 'rgba(17, 24, 39, 0.04)',
    line: 'rgba(17, 24, 39, 0.35)',
    vertex: 'rgba(17, 24, 39, 0.45)',
  }),
});
const OVERLAY_PATH_LINE_WIDTH = 2;
const OVERLAY_PATH_DASH = Object.freeze([4, 3]);
const OVERLAY_PATH_VERTEX_RADIUS = 3;

/**
 * Draw one path on the overlay, over what is drawn there: its vertices in
 * canvas-local CSS pixels, joined in order (and the last to the first when
 * `closed`), in its role's style (`OVERLAY_PATH_STYLES`). A path of fewer
 * than two vertices draws nothing.
 *
 * @param {CanvasRenderingContext2D} lassoCtx
 * @param {{points: ReadonlyArray<{x: number, y: number}>, closed: boolean, style: keyof typeof OVERLAY_PATH_STYLES}} path
 */
function drawStroke(lassoCtx, { points, closed, style }) {
  const look = OVERLAY_PATH_STYLES[style];
  if (look === undefined) throw Object.assign(new RangeError(`"${style}" is not an overlay path's style.`), { code: 'lasso-path-style' });
  if (!points || points.length < 2) return;
  lassoCtx.beginPath();
  lassoCtx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    lassoCtx.lineTo(points[i].x, points[i].y);
  }
  if (closed) {
    lassoCtx.closePath();
    lassoCtx.fillStyle = look.fill;
    lassoCtx.fill();
  }

  lassoCtx.strokeStyle = look.line;
  lassoCtx.lineWidth = OVERLAY_PATH_LINE_WIDTH;
  lassoCtx.setLineDash(OVERLAY_PATH_DASH);
  lassoCtx.stroke();

  lassoCtx.setLineDash([]);
  lassoCtx.fillStyle = look.vertex;
  for (const pt of points) {
    lassoCtx.beginPath();
    lassoCtx.arc(pt.x, pt.y, OVERLAY_PATH_VERTEX_RADIUS, 0, Math.PI * 2);
    lassoCtx.fill();
  }
}

/**
 * Show exactly `paths` on the overlay (`drawStroke` each, in order), or
 * hide it when none has two vertices.
 *
 * @param {{canvas: HTMLCanvasElement, lassoCtx: CanvasRenderingContext2D,
 *   paths: ReadonlyArray<Parameters<typeof drawStroke>[1]>}} options
 */
export function paintOverlayPaths({ canvas, lassoCtx, paths }) {
  const rect = canvas.getBoundingClientRect();
  lassoCtx.setTransform(1, 0, 0, 1, 0, 0);
  const dpr = window.devicePixelRatio || 1;
  lassoCtx.scale(dpr, dpr);
  lassoCtx.clearRect(0, 0, rect.width, rect.height);
  const shown = paths.some(path => path.points && path.points.length >= 2);
  setOverlayShown(lassoCtx, shown);
  if (!shown) return;
  for (const path of paths) drawStroke(lassoCtx, path);
}

/**
 * The box from the press corner to the pointer's as a lasso path: the press,
 * then round the box (the press corner stays first, as `_lassoQuery` reads
 * it, with the pointer's corner third).
 *
 * @param {{x: number, y: number}} press
 * @param {{x: number, y: number}} corner
 */
export function boxPath(press, corner) {
  return [
    press,
    { x: corner.x, y: press.y },
    corner,
    { x: press.x, y: corner.y },
  ];
}

export function drawLasso({ canvas, lassoCtx, lassoPath }) {
  paintOverlayPaths({
    canvas,
    lassoCtx,
    paths: [{ points: lassoPath, closed: true, style: 'live' }],
  });
}

export function clearLassoOverlay({ canvas, lassoCtx }) {
  const rect = canvas.getBoundingClientRect();
  lassoCtx.setTransform(1, 0, 0, 1, 0, 0);
  const dpr = window.devicePixelRatio || 1;
  lassoCtx.scale(dpr, dpr);
  lassoCtx.clearRect(0, 0, rect.width, rect.height);
  setOverlayShown(lassoCtx, false);
}

export function drawProximityIndicator({
  canvas,
  lassoCtx,
  proximityCenter,
  proximityCurrentRadius,
  mat4,
  viewMatrix,
  modelMatrix
}) {
  if (!proximityCenter || proximityCurrentRadius <= 0) return;

  const rect = canvas.getBoundingClientRect();
  lassoCtx.setTransform(1, 0, 0, 1, 0, 0);
  const dpr = window.devicePixelRatio || 1;
  lassoCtx.scale(dpr, dpr);
  lassoCtx.clearRect(0, 0, rect.width, rect.height);
  setOverlayShown(lassoCtx, true);

  const vp = requireHighlightViewport(
    proximityCenter.viewport,
    'Proximity indicator viewport'
  );
  const vpWidth = vp.vpWidth;
  const vpHeight = vp.vpHeight;
  const vpOffsetX = vp.vpOffsetX;
  const vpOffsetY = vp.vpOffsetY;

  const localMvp = mat4.create();
  const effectiveView = vp.effectiveViewMatrix === null
    ? requireHighlightMatrix(viewMatrix, 'Proximity indicator view matrix')
    : vp.effectiveViewMatrix;
  mat4.multiply(localMvp, vp.projectionMatrix, effectiveView);
  mat4.multiply(localMvp, localMvp, modelMatrix);

  const centerScreen = projectPointToScreen(
    proximityCenter.worldPos[0],
    proximityCenter.worldPos[1],
    proximityCenter.worldPos[2],
    localMvp, vpWidth, vpHeight
  );
  if (!centerScreen) return;

  const edgeX = proximityCenter.worldPos[0] + proximityCurrentRadius;
  const edgeScreen = projectPointToScreen(
    edgeX,
    proximityCenter.worldPos[1],
    proximityCenter.worldPos[2],
    localMvp, vpWidth, vpHeight
  );

  let screenRadius = 50;
  if (edgeScreen) {
    const dx = edgeScreen.x - centerScreen.x;
    const dy = edgeScreen.y - centerScreen.y;
    screenRadius = Math.sqrt(dx * dx + dy * dy);
  }

  const drawX = centerScreen.x + vpOffsetX;
  const drawY = centerScreen.y + vpOffsetY;

  lassoCtx.save();
  try {
  clipToPresentedPane(lassoCtx, vp);
  lassoCtx.beginPath();
  lassoCtx.arc(drawX, drawY, screenRadius, 0, Math.PI * 2);
  lassoCtx.fillStyle = 'rgba(17, 24, 39, 0.08)';
  lassoCtx.fill();
  lassoCtx.strokeStyle = 'rgba(17, 24, 39, 0.7)';
  lassoCtx.lineWidth = 2;
  lassoCtx.setLineDash([4, 3]);
  lassoCtx.stroke();

  lassoCtx.setLineDash([]);
  lassoCtx.beginPath();
  lassoCtx.arc(drawX, drawY, 3, 0, Math.PI * 2);
  lassoCtx.fillStyle = 'rgba(17, 24, 39, 0.9)';
  lassoCtx.fill();
  } finally {
    lassoCtx.restore();
  }
}

export function clearProximityOverlay({ canvas, lassoCtx }) {
  clearLassoOverlay({ canvas, lassoCtx });
}

export function drawKnnIndicator({
  canvas,
  lassoCtx,
  knnSeedCell,
  knnCurrentDegree,
  mat4,
  viewMatrix,
  modelMatrix,
  viewPositions,
  dimensionLevel
}) {
  if (!knnSeedCell) return;
  const positions = viewPositions;
  requireHighlightPositions(
    positions,
    dimensionLevel,
    'KNN-indicator view positions'
  );

  const rect = canvas.getBoundingClientRect();
  lassoCtx.setTransform(1, 0, 0, 1, 0, 0);
  const dpr = window.devicePixelRatio;
  if (!Number.isFinite(dpr) || dpr <= 0) {
    throw Object.assign(new Error('window.devicePixelRatio must be a positive finite number.'), { code: 'device-pixel-ratio' });
  }
  lassoCtx.scale(dpr, dpr);
  lassoCtx.clearRect(0, 0, rect.width, rect.height);
  setOverlayShown(lassoCtx, true);

  const vp = requireHighlightViewport(
    knnSeedCell.viewport,
    'KNN indicator viewport'
  );
  const vpWidth = vp.vpWidth;
  const vpHeight = vp.vpHeight;
  const vpOffsetX = vp.vpOffsetX;
  const vpOffsetY = vp.vpOffsetY;

  const localMvp = mat4.create();
  const effectiveView = vp.effectiveViewMatrix === null
    ? requireHighlightMatrix(viewMatrix, 'KNN indicator view matrix')
    : vp.effectiveViewMatrix;
  mat4.multiply(localMvp, vp.projectionMatrix, effectiveView);
  mat4.multiply(localMvp, localMvp, modelMatrix);

  const [px, py, pz] = readPositionXYZ(
    positions,
    dimensionLevel,
    knnSeedCell.cellIndex,
    [0, 0, 0]
  );

  const centerScreen = projectPointToScreen(px, py, pz, localMvp, vpWidth, vpHeight);
  if (!centerScreen) return;

  const drawX = centerScreen.x + vpOffsetX;
  const drawY = centerScreen.y + vpOffsetY;

  const baseRadius = 20;
  const ringSpacing = 15;

  lassoCtx.save();
  try {
  clipToPresentedPane(lassoCtx, vp);

  for (let d = knnCurrentDegree; d >= 0; d--) {
    const ringRadius = baseRadius + d * ringSpacing;
    const alpha = d === knnCurrentDegree ? 0.7 : 0.15;

    lassoCtx.beginPath();
    lassoCtx.arc(drawX, drawY, ringRadius, 0, Math.PI * 2);

    if (d === knnCurrentDegree) {
      lassoCtx.fillStyle = `rgba(17, 24, 39, 0.08)`;
      lassoCtx.fill();
      lassoCtx.strokeStyle = `rgba(17, 24, 39, ${alpha})`;
      lassoCtx.lineWidth = 2;
      lassoCtx.setLineDash([4, 3]);
      lassoCtx.stroke();
    } else {
      lassoCtx.strokeStyle = `rgba(17, 24, 39, ${alpha})`;
      lassoCtx.lineWidth = 1;
      lassoCtx.setLineDash([]);
      lassoCtx.stroke();
    }
  }

  lassoCtx.setLineDash([]);
  lassoCtx.beginPath();
  lassoCtx.arc(drawX, drawY, 4, 0, Math.PI * 2);
  lassoCtx.fillStyle = 'rgba(17, 24, 39, 0.9)';
  lassoCtx.fill();

  lassoCtx.font = 'bold 12px system-ui, sans-serif';
  lassoCtx.textAlign = 'center';
  lassoCtx.textBaseline = 'middle';
  lassoCtx.fillStyle = 'rgba(17, 24, 39, 0.9)';
  const labelY = drawY - baseRadius - knnCurrentDegree * ringSpacing - 12;
  const degreeLabel = knnCurrentDegree === 0 ? 'seed' : `${knnCurrentDegree}°`;
  lassoCtx.fillText(degreeLabel, drawX, labelY);
  } finally {
    lassoCtx.restore();
  }
}

export function clearKnnOverlay({ canvas, lassoCtx }) {
  clearLassoOverlay({ canvas, lassoCtx });
}

function projectPointToScreen(px, py, pz, mvp, vpWidth, vpHeight) {
  const clipX = mvp[0] * px + mvp[4] * py + mvp[8] * pz + mvp[12];
  const clipY = mvp[1] * px + mvp[5] * py + mvp[9] * pz + mvp[13];
  const clipZ = mvp[2] * px + mvp[6] * py + mvp[10] * pz + mvp[14];
  const clipW = mvp[3] * px + mvp[7] * py + mvp[11] * pz + mvp[15];

  if (Math.abs(clipW) < 1e-10) return null;
  const ndcX = clipX / clipW;
  const ndcY = clipY / clipW;
  const ndcZ = clipZ / clipW;
  if (ndcZ < -1 || ndcZ > 1) return null;

  const screenX = (ndcX + 1) * 0.5 * vpWidth;
  const screenY = (1 - ndcY) * 0.5 * vpHeight;
  return { x: screenX, y: screenY, depth: ndcZ };
}
