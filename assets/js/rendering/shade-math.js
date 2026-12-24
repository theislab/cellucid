/**
 * @fileoverview The arithmetic of light and color the page computes as a
 * shader does: GLSL's `smoothstep`, its `mix` of two colors, and the sRGB
 * transfer. A figure that redraws what the viewer shows, and a color chosen
 * by its luminance, read the one that the shaders mirror.
 *
 * @module rendering/shade-math
 */

/**
 * GLSL's `smoothstep`: 0 up to `edge0`, 1 from `edge1`, a smooth rise between.
 *
 * @param {number} edge0
 * @param {number} edge1
 * @param {number} x
 * @returns {number}
 */
export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * GLSL's `mix` of two RGB colors: `from` at 0, `to` at 1.
 *
 * @param {ArrayLike<number>} from
 * @param {ArrayLike<number>} to
 * @param {number} amount
 * @returns {number[]}
 */
export function mixRgb(from, to, amount) {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

/**
 * An sRGB channel (0 to 1) as linear light.
 *
 * @param {number} channel
 * @returns {number}
 */
export function srgbToLinear(channel) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/**
 * Linear light (0 to 1) as an sRGB channel.
 *
 * @param {number} light
 * @returns {number}
 */
export function linearToSrgb(light) {
  return light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055;
}
