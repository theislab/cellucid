/**
 * @fileoverview Figure-export reproduction of the viewer's backdrop looks
 * (`Atelier`, `Nebula`, `Abyss`, `Aurora`; `rendering/backdrops/`).
 *
 * WHAT THE VIEWER DRAWS
 * A look is a procedural raster: baked sky cube maps and tiles composited per
 * fragment with star cores, paper grain, light, an optional contact shadow
 * and (Abyss) marine-snow sprites. None of it is line geometry, so unlike the
 * grid and the studio backdrop it cannot become vectors.
 *
 * HOW IT IS REPRODUCED
 * The same renderer and shaders draw the look again, offscreen, for the
 * figure's plot rectangle (`rendering/backdrops/backdrop-look-raster.js`),
 * from the screen's frozen state for the pane — the look, the data tints, the
 * ambient clock and Atelier's contact-shadow map — and the pane's presented
 * camera. Each raster pixel is mapped back to the pane NDC it shows through
 * the same viewport-to-plot placement as the points (`createPlotPlacement`:
 * the plot has the view's aspect and the view fills it), so the look stays
 * registered with the data under any crop.
 * PNG gets the raster at device pixels; SVG embeds it as an `<image>` under
 * the points, at the hybrid point raster's 2× density.
 *
 * WHEN IT IS DRAWN
 * Only on the viewer's own paper (`Background: Match viewer`): a look is an
 * opaque picture of the stage, so on White, Transparent or a custom color
 * the figure keeps the paper it was asked for.
 *
 * KNOWN, BOUNDED DIFFERENCES FROM THE SCREEN
 * - The screen's sub-code-value dither is re-drawn, not copied: grain differs
 *   pixel by pixel at under one code value.
 * - A figure larger than the GPU's largest render target, or one whose motes
 *   (Abyss) would pass its largest point, is drawn at that size and scaled up
 *   with high-quality smoothing.
 * - The 0.35 s fade after selecting a look is not reproduced: an export shows
 *   the settled look.
 *
 * @module ui/modules/figure-export/components/backdrop-look-export
 */

import { renderBackdropLookRaster } from '../../../../../rendering/backdrops/backdrop-look-raster.js';
import { createPlotPlacement, paneNdcTransform } from '../utils/plot-fit.js';

/**
 * Whether a figure draws the pane's look: a look is active for the pane and
 * the figure's paper is the viewer's own.
 *
 * @param {object|null} appearance - from `app/exports/figure/viewer-background.js`
 * @param {{ viewerPaper: boolean }|null} surface - `resolveReferenceGridSurface`
 * @param {object|null} renderState
 */
export function figureDrawsBackdropLook(appearance, surface, renderState) {
  return appearance?.kind === 'look'
    && surface?.viewerPaper === true
    && renderState?.backdrop?.look != null;
}

/**
 * Render the pane's look for a plot rectangle at `width` × `height` pixels.
 *
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function renderBackdropLookForPlot({
  renderState,
  plotRect,
  crop = null,
  width,
  height,
  signal = null,
}) {
  const { source, scale } = createPlotPlacement({ renderState, plotRect, crop });
  // Raster pixels per pane pixel.
  const pixelScale = (width / plotRect.width) * scale;
  return renderBackdropLookRaster({
    renderState,
    width,
    height,
    ndcTransform: paneNdcTransform(source),
    pixelScale,
    signal,
  });
}

/** The SVG `<image>` of a look raster covering `plotRect`. */
export function renderSvgBackdropLookImage(dataUrl, plotRect) {
  return `<image class="cellucid-backdrop-look" x="${plotRect.x}" y="${plotRect.y}" `
    + `width="${plotRect.width}" height="${plotRect.height}" href="${dataUrl}" preserveAspectRatio="none"/>`;
}

/**
 * What tells one pane's look from another: two render states of the same key
 * draw the same raster at one framing and size.
 *
 * @param {object} renderState - whose `backdrop.look` is not null
 * @returns {string}
 */
export function backdropLookKey(renderState) {
  const { look } = renderState.backdrop;
  return JSON.stringify([
    look.id, look.tints, look.time, look.shadow?.window ?? null,
    Array.from(renderState.mvpMatrix), renderState.viewportWidth, renderState.viewportHeight,
  ]);
}
