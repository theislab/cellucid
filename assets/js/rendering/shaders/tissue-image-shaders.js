// tissue-image-shaders.js - one rectangle of a tissue's image, in the plane of its cells

/** The rectangle's corners as a strip, without a buffer: `u_place` is it in the drawn space, `u_share` in its texture. */
export const TISSUE_IMAGE_VS = `#version 300 es
precision highp float;

uniform mat4 u_mvpMatrix;
uniform vec4 u_place;
uniform vec4 u_share;
out vec2 v_share;

void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_share = mix(u_share.xy, u_share.zw, corner);
  gl_Position = u_mvpMatrix * vec4(mix(u_place.xy, u_place.zw, corner), 0.0, 1.0);
}
`;

export const TISSUE_IMAGE_FS = `#version 300 es
precision highp float;

uniform sampler2D u_image;
uniform float u_strength;
in vec2 v_share;
out vec4 fragColor;

void main() {
  fragColor = vec4(texture(u_image, v_share).rgb, u_strength);
}
`;
