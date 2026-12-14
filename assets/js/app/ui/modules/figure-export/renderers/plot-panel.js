/**
 * @fileoverview Where a plot's points land in a figure and the frame around
 * them, the same in the PNG and the preview (a Canvas) and the SVG: the
 * points (`plot-points.js`) on the plot's whole device pixels, one to one,
 * and the frame drawn after them as a ring one figure pixel wide just outside
 * the plot. The frame never covers a point's pixel, so a plot drawn over its
 * paper is the pane's pixels to its edge.
 *
 * @module ui/modules/figure-export/renderers/plot-panel
 */

/**
 * A plot rectangle (in the context's units) as the whole device pixels it
 * covers. The plot is laid out in figure pixels and the canvas is scaled
 * (by `dpi / 96` in a PNG), so its edges land between device pixels; a
 * raster drawn into that fractional rectangle is resampled by the 2D canvas
 * (a blur of a fraction of a pixel whose bytes depend on how the browser
 * resamples: 36_decisions_figure_export.md). A raster of exactly the snapped
 * size drawn there, one to one, is neither.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @returns {{x: number, y: number, width: number, height: number}}
 */
export function snapPlotRectToDevicePixels(ctx, rect) {
  const m = ctx.getTransform();
  if (m.b !== 0 || m.c !== 0) {
    throw new Error('A figure\'s plot rectangles are never rotated or skewed.');
  }
  const left = Math.round(m.a * rect.x + m.e);
  const top = Math.round(m.d * rect.y + m.f);
  const right = Math.round(m.a * (rect.x + rect.width) + m.e);
  const bottom = Math.round(m.d * (rect.y + rect.height) + m.f);
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

/**
 * Copy a raster rendered at `deviceRect`'s size onto those device pixels,
 * one to one (`snapPlotRectToDevicePixels`).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource & {width: number, height: number}} raster
 * @param {{x: number, y: number, width: number, height: number}} deviceRect
 */
export function drawRasterAtDevicePixels(ctx, raster, deviceRect) {
  if (raster.width !== deviceRect.width || raster.height !== deviceRect.height) {
    throw new Error('A figure\'s raster must match its device rectangle.');
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(raster, deviceRect.x, deviceRect.y);
  ctx.restore();
}

/**
 * Copy a plot's points (`requestPlotPoints`) onto the plot's device pixels:
 * one to one, or scaled up to them when the view was zoomed past the GPU's
 * sprite range (`exact` false).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ImageBitmap} raster
 * @param {{x: number, y: number, width: number, height: number}} deviceRect
 * @param {boolean} exact
 */
export function drawPlotPoints(ctx, raster, deviceRect, exact) {
  if (exact) {
    drawRasterAtDevicePixels(ctx, raster, deviceRect);
    return;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(raster, deviceRect.x, deviceRect.y, deviceRect.width, deviceRect.height);
  ctx.restore();
}

/**
 * The plot's frame on a Canvas: one figure pixel wide (whole device pixels,
 * so its edges are sharp at any DPI), just outside the plot's device pixels,
 * drawn after the points so it never covers one.
 *
 * @param {CanvasRenderingContext2D} ctx - scaled to figure pixels
 * @param {{x: number, y: number, width: number, height: number}} plotRect - in figure pixels
 * @param {string} color
 */
export function drawCanvasPlotFrame(ctx, plotRect, color) {
  const { x, y, width, height } = snapPlotRectToDevicePixels(ctx, plotRect);
  const line = Math.max(1, Math.round(ctx.getTransform().a));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = color;
  ctx.fillRect(x - line, y - line, width + 2 * line, line);
  ctx.fillRect(x - line, y + height, width + 2 * line, line);
  ctx.fillRect(x - line, y, line, height);
  ctx.fillRect(x + width, y, line, height);
  ctx.restore();
}

/**
 * The plot's frame in an SVG: a 1 px stroke whose inner edge is the plot's
 * edge, written after the points so it never covers one.
 *
 * @param {{x: number, y: number, width: number, height: number}} plotRect
 * @param {string} color
 * @returns {string}
 */
export function svgPlotFrame(plotRect, color) {
  return `<rect x="${plotRect.x - 0.5}" y="${plotRect.y - 0.5}" width="${plotRect.width + 1}" height="${plotRect.height + 1}" fill="none" stroke="${color}" stroke-width="1"/>`;
}
