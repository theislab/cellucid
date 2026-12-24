/**
 * @fileoverview The sizes a figure draws its cells at: those of a pane that
 * draws every cell.
 *
 * A reduced level of detail draws fewer cells, larger, to cover as much
 * (`rendering/high-perf/lod-levels.js`). A figure draws them all, so it takes
 * the pane's point size without the level's share of it, and the size of the
 * cells a gene sample read as the pane gives it at full detail
 * (`figureReadScale`).
 *
 * @module ui/modules/figure-export/utils/point-size
 */

import { isFiniteNumber } from '../../../../utils/number-utils.js';
import { writePointShaderFrame } from '../../../../../rendering/shaders/high-perf-shaders.js';
import { pointSpriteSize } from '../../../../../rendering/point-sprite.js';
import { cellLayerYield, colorLayersOf } from '../../../../../rendering/alpha-visibility.js';
import { readCellSizeMultiplier } from '../../../../../rendering/read-cell-layer.js';

/**
 * The point diameter to rasterize with, for a raster that is `viewportScale`
 * times the on-screen viewport.
 *
 * The shaders take `u_pointSize` as a *scale*, not as a pixel count: with size
 * attenuation on it is a world size that the projection turns into pixels, and
 * with attenuation off it is the pixel diameter directly. Either way the
 * rendered size is linear in it, so a raster `s` times the viewport reproduces
 * the screen exactly when `u_pointSize` is multiplied by `s` — and by nothing
 * else.
 *
 * Flooring the result at one pixel therefore does not "keep points visible": it
 * inflates them. A dataset of around 400,000 cells opens at a point size of 0.75 and the default export
 * is half the viewport, so a 150-DPI export asks for 0.586 and a floor of 1
 * draws every cell 1.7x too large; at the smallest point size the same floor is
 * 5.1x. The minimum that does keep a point visible is the shaders' own
 * (`POINT_SPRITE_MIN_PX`, rendering/point-sprite.js), which is applied to
 * the rendered size where it belongs. The PNG and the hybrid-SVG renderers
 * both resolve the size here, so the same view exported in either agrees with
 * itself.
 *
 * @param {number} diameterViewportPx - the pane's point size (its `u_pointSize`)
 * @param {number} viewportScale - raster pixels per viewport pixel
 * @returns {number}
 */
export function scalePointDiameterToRaster(diameterViewportPx, viewportScale) {
  if (!isFiniteNumber(diameterViewportPx) || diameterViewportPx <= 0) {
    throw Object.assign(new RangeError(
      'Figure-export point diameter must be a finite positive number.'
    ), { code: 'figure-point-diameter' });
  }
  if (!isFiniteNumber(viewportScale) || viewportScale <= 0) {
    throw Object.assign(new RangeError(
      'Figure-export viewport scale must be a finite positive number.'
    ), { code: 'figure-viewport-scale' });
  }
  return diameterViewportPx * viewportScale;
}

/**
 * How much larger than the others the cells a gene sample read are drawn, as
 * a pane drawing every cell sizes them (`_drawPoints` in
 * rendering/high-perf-renderer.js): 1 when every cell is read.
 *
 * @param {object} view
 * @param {Float32Array} view.positions
 * @param {1|2|3} view.dimension
 * @param {ReturnType<typeof import('../../../../../rendering/read-cell-layer.js').readCellProbes>} view.probes - of its colors
 * @param {Uint8Array|null} view.transparency
 * @param {object} view.renderState - the pane's presented render state
 * @returns {number}
 */
export function figureReadScale({ positions, dimension, probes, transparency, renderState }) {
  if (probes === null || probes.readCount === 0) return 1;
  return readCellSizeMultiplier(probes, {
    positions,
    dimension,
    transparency,
    mvpMatrix: renderState.mvpMatrix,
    width: renderState.viewportWidth,
    height: renderState.viewportHeight,
    pointSize: renderState.pointSize,
    sizeAttenuation: renderState.sizeAttenuation,
    fov: renderState.fov,
    pointSizeMax: renderState.pointSizeMax,
    pixelRatio: renderState.pixelRatio,
  });
}

/**
 * The centroids' `u_pointSize` in a pane: four times its point size
 * (`drawCentroids` in rendering/centroid-points.js).
 *
 * @param {{pointSize: number}} renderState
 * @returns {number}
 */
export function centroidPointSize(renderState) {
  return renderState.pointSize * 4;
}

/** The pane's model-view matrix (`writePointShaderFrame`), and its point scale. */
function paneFrame(renderState) {
  const frame = { modelView: new Float32Array(16), halfDir: new Float32Array(3), invCenterShade: 1 };
  const pointScale = writePointShaderFrame(
    frame,
    renderState.viewMatrix,
    renderState.modelMatrix,
    renderState.lightDir,
    renderState.viewportHeight,
    renderState.fov
  );
  return { modelView: frame.modelView, pointScale };
}

/**
 * The diameter, in the pane's viewport pixels, at which the viewer draws a
 * point sprite: the point shaders' sizing (`pointSpriteSize`,
 * rendering/point-sprite.js, the GLSL of `HP_VS_*` and `CENTROID_VS`)
 * evaluated for one point.
 *
 * `u_pointSize` is a scale: with size attenuation `a` the sprite is
 * `mix(u_pointSize · r, u_pointSize · pointScale / eyeDepth, a)` pixels, where
 * r is the pane's drawn pixels per CSS pixel (`renderState.pixelRatio`),
 * `pointScale` the viewport height over `2 tan(fov / 2)` (`· 0.01`,
 * `writePointShaderFrame`) and `eyeDepth` the point's distance in front of the
 * camera, clamped to the pane's cap (`renderState.pointSizeMax`). A point near
 * the camera is drawn larger than one far away. The vector strategies draw
 * their circles at this size (times the plot's scale), as the shader-drawn
 * PNG and Hybrid points are, so a 3-D figure keeps the sizes the screen
 * shows. A circle that took `u_pointSize` as the pixel diameter would draw a
 * 3-D figure's cells as specks where the screen shows spheres several times
 * larger.
 *
 * @param {{ viewMatrix: ArrayLike<number>, modelMatrix: ArrayLike<number>,
 *   lightDir: ArrayLike<number>, viewportHeight: number, fov: number,
 *   sizeAttenuation: number, pointSizeMax: number, pixelRatio: number }} renderState -
 *   the pane's presented render state
 * @returns {(x: number, y: number, z: number, pointSize: number) => number}
 *   the sprite diameter (viewport pixels) of a point at model (x, y, z) drawn
 *   with `u_pointSize` = `pointSize`
 */
export function createViewportPointDiameter(renderState) {
  const attenuation = renderState?.sizeAttenuation;
  if (!isFiniteNumber(attenuation) || attenuation < 0 || attenuation > 1) {
    throw Object.assign(new RangeError('Figure-export size attenuation must be a number from 0 to 1.'), { code: 'figure-size-attenuation' });
  }
  if (!isFiniteNumber(renderState.pointSizeMax) || renderState.pointSizeMax <= 0) {
    throw Object.assign(new RangeError('Figure-export point size cap must be a finite positive number.'), { code: 'figure-point-size-cap' });
  }
  if (!isFiniteNumber(renderState.pixelRatio) || renderState.pixelRatio <= 0) {
    throw Object.assign(new RangeError('Figure-export pixel ratio must be a finite positive number.'), { code: 'figure-pixel-ratio' });
  }
  const { modelView: mv, pointScale } = paneFrame(renderState);
  const sprite = {
    pointSize: 0,
    pointScale,
    sizeAttenuation: attenuation,
    pointSizeMax: renderState.pointSizeMax,
    pixelRatio: renderState.pixelRatio,
  };
  return (x, y, z, pointSize) => {
    sprite.pointSize = pointSize;
    return pointSpriteSize(-(mv[2] * x + mv[6] * y + mv[10] * z + mv[14]), sprite);
  };
}

/**
 * The depth a pane draws a cell at: its own, or, for a cell of a lower layer,
 * behind it by what the layer yields (`cellLayerYield`), as the point
 * shaders move it (`u_yieldDepth`).
 *
 * @param {object} renderState - the pane's presented render state
 * @param {Uint8Array} colors - RGBA8, the alpha byte the cell's layer
 * @returns {(cell: number, x: number, y: number, z: number, pointSize: number, ndcDepth: number) => number}
 *   the NDC depth `cell`, at model (x, y, z) and NDC depth `ndcDepth`, is
 *   drawn at with `u_pointSize` = `pointSize`
 */
export function createDrawnDepth(renderState, colors) {
  const { beneath, top } = colorLayersOf(colors);
  if (beneath === 0 && top === 255) return (cell, x, y, z, pointSize, ndcDepth) => ndcDepth;
  const { modelView: mv, pointScale } = paneFrame(renderState);
  const diameterAt = createViewportPointDiameter(renderState);
  const { mvpMatrix: mvp, projectionMatrix } = renderState;
  return (cell, x, y, z, pointSize, ndcDepth) => {
    const yielded = cellLayerYield(colors[cell * 4 + 3], top);
    if (yielded === 0) return ndcDepth;
    const eyeDepth = -(mv[2] * x + mv[6] * y + mv[10] * z + mv[14]);
    const back = (yielded * diameterAt(x, y, z, pointSize) * eyeDepth) / Math.max(100 * pointScale, 1e-6);
    const w = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
    return (ndcDepth * w - projectionMatrix[10] * back) / (w - projectionMatrix[11] * back);
  };
}
