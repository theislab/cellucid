/**
 * Whether a WebGL2 context can sum into float32 colour targets: the one
 * capability every density surface needs (the smoke volume's splat atlases,
 * the density ink's targets) and core WebGL2 does not give.
 *
 * - `EXT_color_buffer_float`: core WebGL2 renders into no float format.
 * - `EXT_float_blend`: core WebGL2 forbids blending into a float32 target,
 *   and iOS and many Android GPUs do not offer the extension. A half-float
 *   sum is no substitute: it loses an addition of less than its spacing (0.5
 *   from 512 up) and saturates at 2,048 (measured:
 *   28_decisions_rendering_layers.md), so a dense region would silently read
 *   wrong.
 *
 * Asking for an extension enables it, so a context this answers `null` for
 * can draw into float32 targets and blend there from then on. The check reads
 * no limit and allocates nothing; each surface adds its own limits (smoke's
 * 3-D texture sizes, `smoke-cloud/smoke-capabilities.js`) and words the
 * refusal for the person in its own terms.
 *
 * @module rendering/density/float-accumulation
 */

/**
 * The extensions, in the order they are asked for, each with the reason a
 * refusal names.
 */
const REQUIRED = Object.freeze([
  Object.freeze({ extension: 'EXT_color_buffer_float', reason: 'color-buffer-float' }),
  Object.freeze({ extension: 'EXT_float_blend', reason: 'float-blend' }),
]);

/**
 * The first extension `gl` lacks for float32 accumulation, or null when it
 * has both (and has enabled them).
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {Readonly<{reason: 'color-buffer-float'|'float-blend', extension: string}>|null}
 */
export function missingFloatAccumulation(gl) {
  if (!gl || typeof gl.getExtension !== 'function') {
    throw new TypeError('Float accumulation is checked on a WebGL2 context.');
  }
  for (const required of REQUIRED) {
    if (gl.getExtension(required.extension) === null) {
      return /** @type {Readonly<{reason: 'color-buffer-float'|'float-blend', extension: string}>} */ (required);
    }
  }
  return null;
}
