/**
 * The layers of a field's colours, in GLSL, for the density surfaces' vertex
 * shaders (the smoke splat, the density ink): which layer a cell's alpha
 * byte names (`rendering/alpha-visibility.js`) and the colour the lower
 * layers are drawn in (`rendering/read-cell-layer.js`, `cellLayerColors`).
 *
 * @module rendering/density/layer-glsl
 */

import { BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE } from '../alpha-visibility.js';

/**
 * `cellLayerOf(color)`: the layer byte of a normalized RGBA8 colour, exact (a
 * normalized byte is k / 255), and the bytes of the two lower layers,
 * `BENEATH_LAYER` (the grey of the cells with no value) and `UNREAD_LAYER`
 * (cells not read); any other byte is a coloured cell. Splice at global
 * scope, after the precision statement.
 */
export const CELL_LAYER_GLSL = `
// A cell's layer, by its color's alpha byte (rendering/alpha-visibility.js).
const int BENEATH_LAYER = ${BENEATH_ALPHA_BYTE};
const int UNREAD_LAYER = ${UNREAD_ALPHA_BYTE};

int cellLayerOf(vec4 color) {
  return int(color.a * 255.0 + 0.5);
}
`;

/**
 * `layerColorOf(layer, rgb)`: the colour a cell of `layer` is drawn in, its
 * own `rgb` for a coloured cell. Declares `u_zeroColor` and `u_unreadColor`
 * (sRGB, 0..1); splice after `CELL_LAYER_GLSL`.
 */
export const LAYER_COLOR_GLSL = `
// The colors of the lower layers, made from the view's background
// (rendering/read-cell-layer.js, cellLayerColors): the grey of the cells with
// no value and the fade of the cells not read. Their own RGB bytes are not
// drawn.
uniform vec3 u_zeroColor;
uniform vec3 u_unreadColor;

vec3 layerColorOf(int layer, vec3 rgb) {
  return layer == BENEATH_LAYER ? u_zeroColor : (layer == UNREAD_LAYER ? u_unreadColor : rgb);
}
`;
