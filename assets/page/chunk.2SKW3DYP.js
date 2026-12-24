import{b as _t,d as mt}from"./chunk.RHO37BR4.js";import{A as ct,B as ut,D as ft,J as dt,O as me,S as gt,T as ve,U as ye,a as ae,b as Qe,c as Ze,d as Je,e as le,g as tt,h as ot,i as rt,k as nt,l as at,m as J,n as lt,v as Ee,w as Te,x as st}from"./chunk.4F6YFJKX.js";import{b as ht,c as K,e as Le,f as Pe,i as Fe,j as pt}from"./chunk.AL2K2IQY.js";import{a as it,e as _e}from"./chunk.XZ74K7CF.js";import{b as Ke}from"./chunk.SNVVQTGX.js";import{la as Z,z as W}from"./chunk.B3JNRQUH.js";import{A as C,B as et}from"./chunk.EGI63DP7.js";import{a as c}from"./chunk.BLB2Q6XA.js";function lr(e,t,o){let r=Math.max(0,Math.min(1,(o-e)/(t-e)));return r*r*(3-2*r)}c(lr,"smoothstep");function vt(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}c(vt,"mixRgb");function Y(e){return e<=.04045?e/12.92:((e+.055)/1.055)**2.4}c(Y,"srgbToLinear");function Ie(e){return e<=.0031308?12.92*e:1.055*e**(1/2.4)-.055}c(Ie,"linearToSrgb");var _r=2,yt=Object.freeze({ambient:.5,diffuse:.5}),we=yt.ambient.toFixed(2),xe=yt.diffuse.toFixed(2),mr=.75,wt=`// The tint while a highlight is shown (HIGHLIGHT_TINT): every color mixed
// toward u_tint.rgb, the background, by u_tint.a.
uniform vec4 u_tint;`;function vr(e,t,o){return Math.round(e+(t*255-e)*o)}c(vr,"tintedChannel");var yr=`#version 300 es
precision highp float;

// Two vertex streams: position (float32, 1-3 components; missing axes read as 0)
// and color.rgba (uint8 normalized)
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${ve}
${ae}
// Alpha in source order, one R8 texel a point, as a linear texture
// (rendering/linear-texture.js), for alpha-only updates.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
// The store order's slot map (slot -> source point), R32UI, so the alpha of
// a point drawn from a reordered store is found exactly at any index. Slots
// from u_orderedSlots on hold their own point (rendering/high-perf/
// store-order.js); 0 for a store in source order.
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
// The first slot of the store segment drawn: gl_VertexID counts from it
// (rendering/high-perf/point-store-segments.js).
uniform int u_slotBase;
// Which cells this pass draws, by the layer their color's alpha byte names
// (alpha-visibility.js): 0 every one; 1 the grey beneath the colored cells
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (any other byte); 3 the
// cells not read (UNREAD_ALPHA_BYTE, 253). A field with several layers is
// drawn a layer a pass, bottom first (3, 1, 2), so each lies over the one
// before in 2-D blending and wins depth ties in 3-D, at every level of
// detail and culled range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// How many drawn point diameters behind its place the depth of this draw's
// cells is taken (cellLayerYield, alpha-visibility.js): with depth tested,
// the cells of a lower layer yield to those of an upper one on the same
// surface, so an expressing cell shows among the grey around it in 3-D too,
// while a cell well in front still occludes.
uniform float u_yieldDepth;
${wt}
${le}
${J}

flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;
// Fog transmittance (1 is unfogged), and the opacity it leaves a translucent
// point (fog-shaders.js). Full thins the point by the opacity; Sculpted is
// opaque and mixes its color by the transmittance.
flat out float v_fogT;
flat out float v_fogOpacity;

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // Fetch alpha from texture if enabled, otherwise use vertex attribute
  float alpha;
  if (u_useAlphaTex) {
    // Integer addressing throughout: a float index loses exactness at 2^24.
    int slot = u_slotBase + gl_VertexID;
    int origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
    alpha = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;
  } else {
    // A layer's byte is not an opacity: a pass of layers draws every cell shown.
    alpha = u_drawPass == 0 ? a_color.a : 1.0;
  }

  // The sprite: perspective size and the cap (rendering/point-sprite.js).
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject invisible points before rasterisation.
  //
  // Shrinking the point is not enough: ALIASED_POINT_SIZE_RANGE starts at 1.0
  // on this driver, so gl_PointSize = 0.0 is clamped back to one pixel and the
  // point is assembled, rasterised, and shaded before the fragment discard
  // throws it away. Moving the vertex outside the clip volume rejects it up
  // front, which is what makes hiding cells cheaper than showing them instead
  // of more expensive. The size is still zeroed as a second line of defence.
  if (u_yieldDepth > 0.0) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - u_yieldDepth * diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && (layer == 254 || layer == 253)) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_fogT = fogTransmittance(length(eyePos.xyz));
  v_fogOpacity = fogOpacity(v_fogT);

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = mix(u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb), u_tint.rgb, u_tint.a);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`,wr=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;

void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  // One discard for both cases: a hidden point (second line of defence
  // behind HP_VS_FULL's clip-volume rejection) and a sprite corner outside the
  // disc. Two separate discards, the first ahead of everything else, cost more
  // on a dense antialiased frame for the same pixels (measured:
  // 28_decisions_rendering_layers.md).
  if (v_alpha < 0.01 || r2 > 1.0) discard;

  // Sphere normal for lighting
  vec3 normal = vec3(coord.x, -coord.y, sqrt(1.0 - r2));

  // Blinn-Phong (FULL_LIGHTING), white specular of exponent 32 (five
  // squarings) and weight 0.3.
  float NdotL = max(dot(normal, u_lightDir), 0.0);
  float specular = max(dot(normal, u_halfDir), 0.0);
  specular *= specular; specular *= specular; specular *= specular;
  specular *= specular; specular *= specular;
  vec3 litColor = v_color * (${we} + ${xe} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = vec4(shadedColor, v_alpha * v_fogOpacity);
}
`,xr=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;
${ye}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // The cases in which HP_FS_FULL discards, as a fragment that blends to
  // nothing: a hidden point and the sprite corners outside the disc.
  bool covered = v_alpha >= 0.01 && coverage > 0.0;

  vec3 normal = vec3(coord.x, -coord.y, sqrt(max(1.0 - r2, 0.0)));
  float NdotL = max(dot(normal, u_lightDir), 0.0);
  float specular = max(dot(normal, u_halfDir), 0.0);
  specular *= specular; specular *= specular; specular *= specular;
  specular *= specular; specular *= specular;
  vec3 litColor = v_color * (${we} + ${xe} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = covered ? vec4(shadedColor, v_alpha * v_fogOpacity * coverage) : vec4(0.0);
}
`,br=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${ve}

// Alpha in source order, one R8 texel a point, as a linear texture
// (rendering/linear-texture.js), for alpha-only updates.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
// The store order's slot map (slot -> source point), R32UI, so the alpha of
// a point drawn from a reordered store is found exactly at any index. Slots
// from u_orderedSlots on hold their own point (rendering/high-perf/
// store-order.js); 0 for a store in source order.
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
// The first slot of the store segment drawn: gl_VertexID counts from it
// (rendering/high-perf/point-store-segments.js).
uniform int u_slotBase;
// Which cells this pass draws, by the layer their color's alpha byte names
// (alpha-visibility.js): 0 every one; 1 the grey beneath the colored cells
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (any other byte); 3 the
// cells not read (UNREAD_ALPHA_BYTE, 253). A field with several layers is
// drawn a layer a pass, bottom first (3, 1, 2), so each lies over the one
// before in 2-D blending and wins depth ties in 3-D, at every level of
// detail and culled range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// How many drawn point diameters behind its place the depth of this draw's
// cells is taken (cellLayerYield, alpha-visibility.js): with depth tested,
// the cells of a lower layer yield to those of an upper one on the same
// surface, so an expressing cell shows among the grey around it in 3-D too,
// while a cell well in front still occludes.
uniform float u_yieldDepth;
${wt}
${le}
${J}

flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;

void main() {
  // The same two products as HP_VS_FULL, not one model-view-projection
  // product: depth is then bit-identical across qualities, so the same point
  // wins every near-tie in every quality.
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // Fetch alpha from texture if enabled
  float alpha;
  if (u_useAlphaTex) {
    // Integer addressing throughout: a float index loses exactness at 2^24.
    int slot = u_slotBase + gl_VertexID;
    int origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
    alpha = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;
  } else {
    // A layer's byte is not an opacity: a pass of layers draws every cell shown.
    alpha = u_drawPass == 0 ? a_color.a : 1.0;
  }

  // The same sprite as HP_VS_FULL and HP_VS_HIGHLIGHT (one GLSL function,
  // rendering/point-sprite.js). Shader quality selects shading, never
  // geometry: a higher ceiling here would make "light" and "ultralight" draw
  // larger points than "full" at close range, which is both a different
  // picture and, because point area is quadratic in the size, more fill
  // (measured: 28_decisions_rendering_layers.md).
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject invisible points before rasterisation — see HP_VS_FULL. This shader
  // also backs the ultralight program, whose fragment shader does not discard,
  // so without the clip rejection a hidden point still writes depth and
  // occludes the visible points behind it.
  if (u_yieldDepth > 0.0) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - u_yieldDepth * diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && (layer == 254 || layer == 253)) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = mix(u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb), u_tint.rgb, u_tint.a);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`,Sr=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  // One discard for a hidden point and a corner outside the disc; see
  // HP_FS_FULL.
  if (v_alpha < 0.01 || r2 > 1.0) discard;

  fragColor = vec4(v_color, v_alpha);
}
`,Ar=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;
${ye}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // The cases in which HP_FS_LIGHT discards, as a fragment that blends to
  // nothing: a hidden point (the vertex shader has already moved it out of
  // the clip volume, so this is the second line of defence), and the sprite
  // corners outside the disc. The rim between is antialiased
  // (discCoverage, rendering/point-sprite.js).
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(v_color, v_alpha * coverage) : vec4(0.0);
}
`,Rr=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  fragColor = vec4(v_color, v_alpha);
}
`,H=Object.freeze({skyAmbient:1,groundAmbient:.5,ambientWeight:.25,wrap:.25,diffuseWeight:1,edgeOcclusion:.22,sheenWeight:.45}),X=c(e=>{let t=String(e);return t.includes(".")||t.includes("e")?t:`${t}.0`},"GLSL_FLOAT"),xt=`${ye}
// Sculpted lighting of one sphere normal, in linear light, before the
// centre normalisation. Mirrors sculptedCenterShade() in JavaScript.
float sculptedShade(vec3 normal, out float sky) {
  sky = normal.y * 0.5 + 0.5;
  float ambient = mix(${X(H.groundAmbient)}, ${X(H.skyAmbient)}, sky);
  float wrapped = clamp(
    (dot(normal, u_lightDir) + ${X(H.wrap)}) * ${X(1/(1+H.wrap))},
    0.0,
    1.0
  );
  float occlusion = mix(${X(H.edgeOcclusion)}, 1.0, smoothstep(0.0, 0.75, normal.z));
  return (
    ${X(H.ambientWeight)} * ambient +
    ${X(H.diffuseWeight)} * wrapped * wrapped
  ) * occlusion;
}

vec3 sculptedColor(vec2 coord, float r2) {
  // The antialiased rim reaches half a pixel past the silhouette; there the
  // normal is the silhouette's own, not a longer-than-unit vector that would
  // light the rim brighter than the sphere.
  vec2 disc = coord * inversesqrt(max(r2, 1.0));
  vec3 normal = vec3(disc.x, -disc.y, sqrt(max(1.0 - r2, 0.0)));
  vec3 albedo = v_color * v_color;
  float sky;
  float shade = sculptedShade(normal, sky) * u_invCenterShade;
  // Gloss: exponent 32 (five squarings), faded in between sprite radii of two
  // and six pixels.
  float gloss = max(dot(normal, u_halfDir), 0.0);
  gloss *= gloss; gloss *= gloss; gloss *= gloss; gloss *= gloss; gloss *= gloss;
  gloss *= smoothstep(2.0, 6.0, v_radiusPx);
  vec3 lit = albedo * shade
    + (${X(H.sheenWeight)} * gloss) * mix(vec3(1.0), albedo, 0.25);
  vec3 shaded = sqrt(lit);
  return mix(u_fogColor, mix(v_color, shaded, u_lightingStrength), v_fogT);
}
`,Cr=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogT;

uniform float u_lightingStrength;
uniform vec3 u_fogColor;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;
uniform float u_invCenterShade;
uniform float u_coverageFloor;

out vec4 fragColor;
${xt}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // One discard: a hidden point (second line of defence behind HP_VS_FULL's
  // clip-volume rejection) and a fragment outside the disc's coverage.
  if (v_alpha < 0.01 || coverage <= u_coverageFloor) discard;
  fragColor = vec4(
    sculptedColor(coord, r2),
    u_coverageFloor > 0.0 ? 1.0 : coverage
  );
}
`,Er=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogT;

uniform float u_lightingStrength;
uniform vec3 u_fogColor;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;
uniform float u_invCenterShade;

out vec4 fragColor;
${xt}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(sculptedColor(coord, r2), v_alpha * coverage) : vec4(0.0);
}
`;function ho(e){let o=H.groundAmbient+(H.skyAmbient-H.groundAmbient)*.5,r=Math.min(1,Math.max(0,(e[2]+H.wrap)/(1+H.wrap)));return H.ambientWeight*o+H.diffuseWeight*r*r}c(ho,"sculptedCenterShade");function Tr(e,t,o,r,a,n){let i=e.modelView,l=t,h=o;for(let v=0;v<4;v++){let w=h[v*4],b=h[v*4+1],_=h[v*4+2],x=h[v*4+3];i[v*4]=l[0]*w+l[4]*b+l[8]*_+l[12]*x,i[v*4+1]=l[1]*w+l[5]*b+l[9]*_+l[13]*x,i[v*4+2]=l[2]*w+l[6]*b+l[10]*_+l[14]*x,i[v*4+3]=l[3]*w+l[7]*b+l[11]*_+l[15]*x}let g=r[0],d=r[1],p=r[2]+1,y=Math.hypot(g,d,p),u=e.halfDir;return y>0?(u[0]=g/y,u[1]=d/y,u[2]=p/y):(u[0]=0,u[1]=0,u[2]=1),e.invCenterShade=1/ho(r),me(a,n)}c(Tr,"writePointShaderFrame");var Lr=Object.freeze({full:Object.freeze({scale:1.75,ringWidth:.42,ringStyle:0,animated:!0}),sculpted:Object.freeze({scale:1.75,ringWidth:.42,ringStyle:0,animated:!1}),light:Object.freeze({scale:1.7,ringWidth:.44,ringStyle:1,animated:!1}),ultralight:Object.freeze({scale:1.65,ringWidth:.46,ringStyle:2,animated:!1}),ink:Object.freeze({scale:1.7,ringWidth:.44,ringStyle:1,animated:!1})}),po=Object.freeze([.4,.85,1]),go=Object.freeze([0,0,0]),_o=Object.freeze([1,1,1]);function mo(e){return(.2126*Y(e[0])+.7152*Y(e[1])+.0722*Y(e[2])+.05)**2>=.05*1.05?go:_o}c(mo,"highlightRingColorFor");var Pr=mo(po),bt=1.08,St=1.65;function Fr({scale:e,ringWidth:t}){let o=bt/e,r=(o*St-o)*.5*(.5+t*.5),a=o+r*2;if(a>.95){let n=.95/a;o*=n,a*=n}return{inner:o*e,outer:a*e}}c(Fr,"highlightRingRadii");var be=2,At=4;function Ir(e){return Math.min(1,Math.max(0,(e-be)/(At-be)))}c(Ir,"highlightRingOpacityAt");function Or(e){return .5+.5*Math.sin(e*4)}c(Or,"highlightGlowAt");var Dr=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed - we only use alpha for visibility
// The cell's layer, the alpha byte of its own color (rendering/alpha-visibility.js);
// not bound while every cell is read.
layout(location = 2) in float a_cellLayer;

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${ve}
// The point size of a cell not read; u_pointSize is that of the others, larger while some are not.
uniform float u_unreadPointSize;
uniform float u_highlightScale; // How much larger the highlight ring is (e.g., 1.5)
// The GPU's largest point (ALIASED_POINT_SIZE_RANGE[1]), in the pixels drawn into.
uniform float u_gpuPointSizeMax;
// Pixels drawn into for one pixel of the screen: 1 on it, a figure's raster scale.
uniform float u_pixelsPerScreenPixel;

${ae}
${J}
flat out float v_alpha;
flat out float v_fogOpacity; // The opacity fog leaves this ring (fog-shaders.js)
flat out float v_ringOpacity; // How much of the ring is drawn (highlightRingOpacityAt)

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // The dot's own sprite (rendering/point-sprite.js: the same function as
  // the point shaders), so the ring sits on the dot at every depth.
  bool unread = int(a_cellLayer * 255.0 + 0.5) == ${K};
  float dotSize = pointSpriteSizeOf(unread ? u_unreadPointSize : u_pointSize, eyeDepth);

  // The ring is a constant multiple of the dot, within the GPU's largest
  // point (u_gpuPointSizeMax: asking for more is undefined, not clamped).
  gl_PointSize = clamp(dotSize * u_highlightScale, 1.0, u_gpuPointSizeMax);
  v_ringOpacity = clamp(
    (dotSize / (u_pointPixelRatio * u_pixelsPerScreenPixel) - ${be.toFixed(1)}) / ${(At-be).toFixed(1)},
    0.0,
    1.0
  );

  v_fogOpacity = fogOpacity(fogTransmittance(length(eyePos.xyz)));

  // Reject unhighlighted points before rasterisation — see HP_VS_FULL. Zeroing
  // the size alone does not hide anything: the driver clamps it back to one
  // pixel, so the point is still assembled, rasterised and shaded.
  //
  // Two facts elsewhere make that harmless, and this shader relies on
  // neither. Both producers pack only points at or above MIN_VISIBLE_ALPHA_BYTE
  // — 3/255 = 0.0118, above this 0.01 threshold — so nothing can reach this
  // branch (highlight-renderer.js, and the figure-export path in
  // app/ui/modules/figure-export/utils/webgl-point-rasterizer.js); and both draw
  // sites run depthMask(false). A producer that stops compacting, or a pass that
  // starts writing depth, is then a change to those files and not to this one.
  if (a_color.a < 0.01 || isUnplacedPosition(a_position)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_alpha = a_color.a;
}
`,Nr=`#version 300 es
precision highp float;

flat in float v_alpha;
flat in float v_fogOpacity; // The opacity fog leaves this ring (HP_VS_HIGHLIGHT)
flat in float v_ringOpacity; // How much of the ring is drawn (HP_VS_HIGHLIGHT)

uniform vec3 u_highlightColor; // The dot (HIGHLIGHT_COLOR)
// The ring around it (highlightRingColorFor(u_highlightColor)): black around
// a light dot, so the pair reads against any coloring.
uniform vec3 u_highlightRingColor;
uniform float u_ringWidth;
uniform float u_highlightScale;
uniform float u_ringStyle; // 0 = 3D torus, 1 = flat circle, 2 = flat square
uniform float u_time; // For the ring shimmer
// The pulse: 0.5 + 0.5 sin(4 t), evaluated once per draw on the CPU.
uniform float u_glow;


// Lighting uniforms (same as HP_FS_FULL)
uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;

void main() {
  if (v_alpha < 0.01) discard;

  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float rCircle = length(coord);
  float rSquare = max(abs(coord.x), abs(coord.y));
  float baseR = (u_ringStyle > 1.5) ? rSquare : rCircle;

  if (baseR > 1.0) discard;

  // === CONSTANT MULTIPLIER RING GEOMETRY ===
  // Inner radius = where the dot ends (1/highlightScale) with small gap
  // Outer radius = innerRadius * constant ring ratio
  // This ensures consistent proportions at ALL zoom levels

  // highlightRingRadii() is this geometry for a vector figure.
  const float INNER_GAP = ${bt.toFixed(2)};      // 8% gap between dot edge and ring inner edge
  const float RING_RATIO = ${St.toFixed(2)};     // Outer radius is 65% larger than inner radius

  // The dot occupies radius (1/u_highlightScale) in normalized sprite coords
  // Add small gap so ring doesn't touch the dot
  float innerRadius = (1.0 / u_highlightScale) * INNER_GAP;

  // Outer radius is constant multiple of inner
  float outerRadius = innerRadius * RING_RATIO;

  // Derive tube geometry from inner/outer
  float tubeRadius = (outerRadius - innerRadius) * 0.5;
  float majorRadius = innerRadius + tubeRadius;

  // Apply u_ringWidth as a scaling factor on tube thickness
  tubeRadius *= (0.5 + u_ringWidth * 0.5);
  // Recalculate outer after adjusting tube
  outerRadius = innerRadius + tubeRadius * 2.0;
  majorRadius = innerRadius + tubeRadius;

  // Clamp to ensure ring stays within sprite bounds
  if (outerRadius > 0.95) {
    float scale = 0.95 / outerRadius;
    innerRadius *= scale;
    outerRadius *= scale;
    tubeRadius *= scale;
    majorRadius = innerRadius + tubeRadius;
  }

  float radial = length(coord);
  float aa = fwidth(radial) * 1.5 + 0.003;

  // The dot radius in normalized coords (where the actual dot ends)
  float dotRadius = 1.0 / u_highlightScale;

  if (u_ringStyle < 0.5) {
    // ============================================
    // 3D TORUS RING + DOT - Full quality
    // Renders BOTH the dot and the ring around it
    // ============================================

    // Check if we're inside the DOT area (extends to innerRadius to fill gap)
    // This prevents underlying main point colors bleeding through when zoomed in close
    bool inDot = radial < innerRadius;

    // Distance from the ring's center circle
    float distFromRing = abs(radial - majorRadius);

    // Check if we're within the ring tube
    bool inRing = distFromRing <= tubeRadius + aa * 2.0;

    // Discard if outside both dot and ring (no outer glow)
    if (!inDot && !inRing) discard;

    vec3 finalColor;
    float finalAlpha;

    if (inDot) {
      // === RENDER THE DOT (including gap region up to innerRadius) ===
      // Scale coord to dot's local space, same approach as HP_FS_FULL
      // Gap region (radial > dotRadius) gets z=0 edge lighting naturally
      vec2 localCoord = coord / dotRadius;
      float localR2 = dot(localCoord, localCoord);
      float z = sqrt(max(1.0 - localR2, 0.0));
      vec3 normal = vec3(localCoord.x, -localCoord.y, z);

      // Glow factor: 0.0 = normal (matches unhighlighted cells), 1.0 = full glow
      float glowFactor = u_glow;

      // === BASE LIGHTING (exactly matches HP_FS_FULL at glowFactor=0) ===
      float NdotL = max(dot(normal, u_lightDir), 0.0);
      float ambient = ${we};
      float diffuse = ${xe} * NdotL;
      float specularBase = max(dot(normal, u_halfDir), 0.0);
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase;
      float specular = specularBase * 0.3;

      // Lit color (same formula as HP_FS_FULL)
      vec3 litColor = u_highlightColor * (ambient + diffuse) + vec3(specular);
      // Apply lighting strength (same as HP_FS_FULL)
      vec3 baseColor = mix(u_highlightColor, litColor, u_lightingStrength);

      // === GLOW ADDITIONS (only when glowFactor > 0) ===
      // Extra brightness
      float extraBrightness = glowFactor * 0.3;
      // Extra specular
      float extraSpecular = glowFactor * 0.2 * specularBase;
      // Rim glow
      float rimFactor = 1.0 - z;
      float rimGlow = glowFactor * rimFactor * 0.25;
      // Subtle emission
      float emission = glowFactor * 0.1;

      vec3 dotColor = baseColor * (1.0 + extraBrightness) + vec3(extraSpecular) + u_highlightColor * (rimGlow + emission);

      finalColor = dotColor;

      // Hard edge at dot boundary - no soft fade
      finalAlpha = (radial <= dotRadius) ? v_alpha : 0.0;

    } else if (inRing) {
      // === RENDER THE RING ===
      // Calculate the "height" on the torus surface (circular cross-section)
      float tubeT = distFromRing / tubeRadius;
      float zNorm = sqrt(max(1.0 - tubeT * tubeT, 0.0));

      // Normal calculation for torus surface
      vec2 radialDir = coord / max(radial, 0.001);
      float radialSign = sign(radial - majorRadius);

      vec3 normal = normalize(vec3(
        radialDir * radialSign * tubeT,
        zNorm
      ));

      // Glow factor synced with dot (0.0 = dim, 1.0 = full glow)
      float glowFactor = u_glow;
      float shimmer = 0.5 + 0.5 * sin(u_time * 8.0 + radial * 3.14159);

      // === BASE LIGHTING (same formula as HP_FS_FULL at glowFactor=0) ===
      float NdotL = max(dot(normal, u_lightDir), 0.0);
      float ambient = ${we};
      float diffuse = ${xe} * NdotL;
      float specularBase = max(dot(normal, u_halfDir), 0.0);
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase;
      float specular = specularBase * 0.3;

      // Lit ring color (same formula as HP_FS_FULL): a black ring keeps
      // only its specular sheen.
      vec3 litColor = u_highlightRingColor * (ambient + diffuse) + vec3(specular);
      // Apply lighting strength (same as HP_FS_FULL)
      vec3 baseColor = mix(u_highlightRingColor, litColor, u_lightingStrength);

      // === GLOW ADDITIONS (only when glowFactor > 0) ===
      float facing = 1.0 - max(normal.z, 0.0);
      float fresnel = facing * facing * facing;
      vec3 warmWhite = vec3(1.0, 0.98, 0.95);

      // Extra brightness
      float extraBrightness = glowFactor * 0.4;
      // Extra specular with shimmer
      float extraSpec = glowFactor * shimmer * specularBase * 0.5;
      // Rim glow
      float rimGlow = glowFactor * fresnel * 0.4;
      // Subtle emission
      float emission = glowFactor * 0.15;

      vec3 ringColor = baseColor * (1.0 + extraBrightness) + warmWhite * extraSpec;
      ringColor = mix(ringColor, u_highlightRingColor * 1.3, rimGlow);
      ringColor += u_highlightRingColor * emission;

      // Hard edge on tube boundary - no soft fade that creates white outline
      bool withinTube = distFromRing <= tubeRadius;

      finalColor = ringColor;
      finalAlpha = withinTube ? (0.95 * v_alpha * v_ringOpacity) : 0.0;
    }

    if (finalAlpha < 0.01) discard;

    // Fog thins the ring toward whatever is behind it (fog-shaders.js).
    fragColor = vec4(finalColor, v_fogOpacity * finalAlpha);
    return;
  }

  // ============================================
  // FLAT RING + DOT VARIANTS (Light/Ultralight quality)
  // Minimal cost: flat colors, no shading calculations
  // High-contrast center for popup effect
  // ============================================

  // Center highlight radius (40% of dot for visible pop)
  float centerRadius = innerRadius * 0.4;

  // CENTER - high contrast bright spot (circle or square based on mode)
  if (baseR < centerRadius) {
    // Bright center: boost highlight color
    vec3 centerColor = min(u_highlightColor * 1.4 + vec3(0.15), vec3(1.0));
    fragColor = vec4(centerColor, v_alpha);
    return;
  }

  // DOT AREA - standard highlight color
  if (baseR < innerRadius) {
    fragColor = vec4(u_highlightColor, v_alpha);
    return;
  }

  // RING AREA - flat fill in the ring color,
  // no fainter than the torus is drawn: at the size where the ring ends, a
  // GPU's rounding may leave a trace of it.
  float ringAlpha = v_alpha * 0.95 * v_ringOpacity;
  if (baseR <= outerRadius && ringAlpha >= 0.01) {
    fragColor = vec4(u_highlightRingColor, ringAlpha);
    return;
  }

  discard;
}
`;var Tt=10,vo=.4,Rt=8192,yo=8,wo=4/Math.PI*Math.log(1/(1-vo));function Lt(e){return .2126*Y(e[0])+.7152*Y(e[1])+.0722*Y(e[2])}c(Lt,"luminanceOf");function Pt(e){let t=Lt(e);return t>216/24389?116*Math.cbrt(t)-16:24389/27*t}c(Pt,"lightnessOf");function Ft(e){return e>8?((e+16)/116)**3:e*(27/24389)}c(Ft,"luminanceOfLightness");function Oe(e,t){if(e===null||typeof e!="object"||e.length<3)throw new C("read-cell-color",`${t} must hold three channels from 0 to 1.`);for(let o=0;o<3;o++)if(!(e[o]>=0&&e[o]<=1))throw Object.assign(new RangeError(`${t} channel ${o} must be from 0 to 1, not ${e[o]}.`),{code:"read-cell-color-range"});return e}c(Oe,"requireRgb01");var xo=c(e=>Math.round(e*255)/255,"asDrawn");function It(e,t,o){let r=Pt(e),a=Ft(r>=50?r-t:r+t)-Lt(e);for(let n=0;n<3;n++)o[n]=xo(Math.min(1,Math.max(0,Ie(Y(e[n])+a))));return o}c(It,"movedTowardMiddle");function jr(e,t){return t===null||t.tone===null?e:vt(e,t.tone,t.strength)}c(jr,"groundUnderCells");function De(e,t=new Float32Array(3)){return It(Oe(e,"The background of the gray for 0"),Tt,t)}c(De,"zeroCellColor");function Ne(e,t=new Float32Array(3)){return It(Oe(e,"The background of cells not read"),Tt/2,t)}c(Ne,"unreadCellColor");var Ct=Object.freeze({onLight:15,onDark:92});function kr(e,t=new Float32Array(3)){Oe(e,"The background of the neutral ink");let o=Ie(Ft(Pt(e)>=50?Ct.onLight:Ct.onDark));return t[0]=o,t[1]=o,t[2]=o,t}c(kr,"neutralInkColor");function $r(e){let t=c(o=>Object.freeze(Array.from(o,r=>Math.round(r*255))),"bytes");return Object.freeze({zero:t(De(e)),unread:t(Ne(e))})}c($r,"cellLayerColors");function Vr(e,t,o){let r=t*4,a=e[r+3];return a===ht?Array.from(o.zero):a===K?Array.from(o.unread):[e[r],e[r+1],e[r+2]]}c(Vr,"drawnCellRgb");function Wr(e,t){let o=e.length>>>2,r=o-t;if(!(t>0)||r<0)return null;let a=Math.min(o,Rt),n=new Uint32Array(a);for(let d=0;d<a;d++)n[d]=Math.floor((d+.5)*o/a);let i=Math.min(r,Rt),l=new Uint32Array(i),h=0,g=0;for(let d=0;d<o&&h<i;d++)e[d*4+3]!==K&&(Math.floor((h+.5)*r/i)===g&&(l[h++]=d),g++);return Object.freeze({pointCount:o,readCount:r,all:n,read:l})}c(Wr,"readCellProbes");var V={x:new Float32Array(0),y:new Float32Array(0),grid:new Uint8Array(0)};function Et(e,t,o){let{positions:r,dimension:a,transparency:n,mvpMatrix:i,width:l,height:h}=t;if(n!==null&&n[e]===0)return!1;let g=e*a,d=r[g],p=a>1?r[g+1]:0,y=a>2?r[g+2]:0,u=i[3]*d+i[7]*p+i[11]*y+i[15];if(!(u>0))return!1;let v=(i[0]*d+i[4]*p+i[8]*y+i[12])/u,w=(i[1]*d+i[5]*p+i[9]*y+i[13])/u,b=(i[2]*d+i[6]*p+i[10]*y+i[14])/u;return v>=-1&&v<=1&&w>=-1&&w<=1&&b>=-1&&b<=1?(o[0]=(v*.5+.5)*l,o[1]=(.5-w*.5)*h,o[2]=u,!0):!1}c(Et,"projectProbe");function Yr(e,t){if(e===null)return 1;let{height:o,pointSize:r,sizeAttenuation:a,fov:n,pointSizeMax:i,pixelRatio:l}=t,h=t.readShare??1,g=e.all.length;V.x.length<g&&(V.x=new Float32Array(g),V.y=new Float32Array(g));let d=[0,0,0],p=0,y=1/0,u=-1/0,v=1/0,w=-1/0;for(let M=0;M<g;M++)Et(e.all[M],t,d)&&(V.x[p]=d[0],V.y[p]=d[1],p++,d[0]<y&&(y=d[0]),d[0]>u&&(u=d[0]),d[1]<v&&(v=d[1]),d[1]>w&&(w=d[1]));let b={pointSize:r,pointScale:me(o,n),sizeAttenuation:a,pointSizeMax:i,pixelRatio:l},_=0,x=0;for(let M=0;M<e.read.length;M++)Et(e.read[M],t,d)&&(_++,x+=gt(d[2],b));if(p===0||_===0)return 1;let R=x/_,E=e.readCount*h*_/e.read.length,P=e.pointCount*p/g,T=Math.max(1,Math.floor(Math.sqrt(p/yo))),I=Math.max((u-y)/T,R),N=Math.max((w-v)/T,R),F=Math.max(1,Math.ceil((u-y)/I)),L=Math.max(1,Math.ceil((w-v)/N));V.grid.length<F*L&&(V.grid=new Uint8Array(F*L));let O=V.grid;O.fill(0,0,F*L);let D=0;for(let M=0;M<p;M++){let Re=Math.min(F-1,Math.floor((V.x[M]-y)/I)),he=Math.min(L-1,Math.floor((V.y[M]-v)/N))*F+Re;O[he]===0&&(O[he]=1,D++)}let U=D*I*N,B=Math.sqrt(wo*U/E)/R,Q=Math.sqrt(Math.max(1,P/E));return Math.min(Q,Math.max(1,B))}c(Yr,"readCellSizeMultiplier");var Jr=160;function en(e,{pointCount:t,label:o="Figure export draw order"}){if(e===null)return null;if(!(e instanceof Uint32Array)||e.length!==t)throw new TypeError(`${o} must be null or a Uint32Array of ${t} source indices.`);return e}c(en,"assertDrawOrder");function bo(e,t=null){if(t===null||!Fe(t).layered)return e;let o=e===null?t.length>>>2:e.length,r=new Uint32Array(Le+1);for(let n=0;n<o;n++)r[Pe(t[n*4+3])+1]++;for(let n=1;n<=Le;n++)r[n]+=r[n-1];let a=Z(Uint32Array,o);for(let n=0;n<o;n++){let i=e===null?n:e[n];a[r[Pe(t[i*4+3])]++]=i}return a}c(bo,"drawnSequence");var So=16777215,Ue=12,se=(1<<Ue)-1;function Ao(e){let t=e.length,o=new Uint32Array(t),r=new Uint32Array(se+2),a=new Uint32Array(se+2);for(let l=0;l<t;l++){let h=Math.round(Math.min(1,Math.max(0,(1-e[l])*.5))*So);o[l]=h,r[(h&se)+1]++,a[(h>>>Ue)+1]++}for(let l=1;l<=se;l++)r[l]+=r[l-1],a[l]+=a[l-1];let n=new Uint32Array(t);for(let l=0;l<t;l++)n[r[o[l]&se]++]=l;let i=new Uint32Array(t);for(let l=0;l<t;l++){let h=n[l];i[a[o[h]>>>Ue]++]=h}return i}c(Ao,"backToFront");function tn({count:e,drawOrder:t,colors:o,isShown:r,isHighlighted:a,depthOf:n}){let i=bo(t,o),l=Z(Uint8Array,e),h=0,g=0;for(let _=0;_<e;_++)r(_)&&(h++,l[_]=1,!(a===null||!a(_))&&(g++,l[_]=2));let d=Z(Uint32Array,h+g),p=0;for(let _=0;_<e;_++){let x=i===null?_:i[_];l[x]>0&&(d[p++]=x)}if(g>0)for(let _=0;_<e;_++){let x=t===null?_:t[_];l[x]===2&&(d[p++]=e+x)}if(n===null)return d;let y=Z(Float32Array,d.length),u=0,v=0;for(let _ of d){let x=_>=e,R=x?_-e:_,E=n(R,x);Number.isNaN(E)||(!x&&o!==null&&o[R*4+3]===K&&v++,d[u]=_,y[u++]=E)}let w=Z(Uint32Array,u);w.set(d.subarray(0,v));let b=Ao(y.subarray(v,u));for(let _=0;_<b.length;_++)w[v+_]=d[v+b[_]];return w}c(tn,"markSequence");function Ro(e,t){if(e===null)return null;if(typeof e!="object"||!(Number.isFinite(e.readScale)&&e.readScale>=1)||!Array.isArray(e.unreadColor)||e.unreadColor.length!==3||!e.unreadColor.every(o=>o>=0&&o<=1)||!Array.isArray(e.zeroColor)||e.zeroColor.length!==3||!e.zeroColor.every(o=>o>=0&&o<=1))throw new TypeError(`${t} must be null or {readScale >= 1, unreadColor, zeroColor: three channels 0..1 each}.`);return e}c(Ro,"requireFigurePointLayers");function on(e,t,o){return e===null||!Fe(e).layered?null:Ro({readScale:t,unreadColor:Array.from(Ne(o)),zeroColor:Array.from(De(o))},"Figure point layers")}c(on,"figurePointLayersOf");var Co=1e-6;function q(e,t){if(typeof e!="number"||!Number.isFinite(e)||e<=0)throw new C("plot-fit-length",`${t} must be a finite positive number.`);return e}c(q,"requirePositive");function Ot({renderState:e,crop:t=null}){let o=q(e?.viewportWidth,"Figure source viewport width"),r=q(e?.viewportHeight,"Figure source viewport height"),{coveredLeft:a}=e;if(!(a>=0&&a<o))throw new C("plot-fit-covered","Figure source covered left must be a length inside the viewport.");let n=o-a,i=mt(_t(t),n,r);return Object.freeze({viewportWidth:o,viewportHeight:r,x:i===null?a:a+i.x,y:i===null?0:i.y,width:i===null?n:i.width,height:i===null?r:i.height})}c(Ot,"figureSourceRect");function sn(e){let{viewportWidth:t,viewportHeight:o}=e;return[e.width/t,e.height/o,2*(e.x+e.width/2)/t-1,1-2*(e.y+e.height/2)/o]}c(sn,"paneNdcTransform");function cn({renderState:e,crop:t=null}){let o=Ot({renderState:e,crop:t});return o.width/o.height}c(cn,"figureSourceAspect");function un({aspect:e,width:t,height:o}){return q(e,"Figure plot aspect"),q(t,"Figure plot box width"),q(o,"Figure plot box height"),t/o<=e?{width:t,height:t/e}:{width:o*e,height:o}}c(un,"fitPlotSize");function Dt({renderState:e,plotRect:t,crop:o=null}){let r=Ot({renderState:e,crop:o}),a=q(t?.width,"Figure plot width")/r.width,n=q(t?.height,"Figure plot height")/r.height;if(Math.abs(a/n-1)>Co)throw Object.assign(new RangeError("Figure plot rectangle must have its view's aspect (fitPlotSize); a figure is never letterboxed."),{code:"plot-fit-aspect"});let i=t.x-r.x*a,l=t.y-r.y*n;return{source:r,scale:a,viewportToPlot:c((h,g)=>({x:i+h*a,y:l+g*n}),"viewportToPlot")}}c(Dt,"createPlotPlacement");function fn(e,t,o,r,a,n){let i=e[3]*o+e[7]*r+e[11]*a+e[15];if(!(i>0)||i===1/0)return!1;let l=(e[0]*o+e[4]*r+e[8]*a+e[12])/i,h=(e[1]*o+e[5]*r+e[9]*a+e[13])/i,g=(e[2]*o+e[6]*r+e[10]*a+e[14])/i;if(!(l>=-1&&l<=1&&h>=-1&&h<=1&&g>=-1&&g<=1))return!1;let d=(l*.5+.5)*t.viewportWidth-t.x,p=(.5-h*.5)*t.viewportHeight-t.y;return d>=0&&d<=t.width&&p>=0&&p<=t.height?(n[0]=d,n[1]=p,n[2]=g,!0):!1}c(fn,"projectIntoSource");function dn(e,t,o,r,a,n){let i=e[3]*o+e[7]*r+e[11]*a+e[15];return!(i>0)||i===1/0?!1:(n[0]=((e[0]*o+e[4]*r+e[8]*a+e[12])/i*.5+.5)*t.viewportWidth-t.x,n[1]=(.5-(e[1]*o+e[5]*r+e[9]*a+e[13])/i*.5)*t.viewportHeight-t.y,!0)}c(dn,"projectOntoSource");function hn(e){return{x:e.x/e.viewportWidth,y:e.y/e.viewportHeight,width:e.width/e.viewportWidth,height:e.height/e.viewportHeight}}c(hn,"sourceRect01");function pn(e,t){return q(t,"Figure source sprite cap"),e===null?1:Math.max(1,e/t)}c(pn,"spriteZoomLimit");function gn({source:e,deviceWidth:t,deviceHeight:o,zoomLimit:r}){q(r,"Figure raster zoom limit");for(let[h,g]of[["width",t],["height",o]])if(!Number.isSafeInteger(g)||g<=0)throw new C("plot-fit-device-size",`Figure raster device ${h} must be a positive integer.`);let a=Math.min(t/e.width,o/e.height);if(a<=r)return{width:t,height:o,zoom:a,exact:!0};let n=r/a,i=Math.max(1,Math.round(t*n)),l=Math.max(1,Math.round(o*n));return{width:i,height:l,zoom:Math.min(i/e.width,l/e.height),exact:!1}}c(gn,"planPlotRaster");var Eo=`
vec2 lineScreenPoint(vec4 clip, vec2 viewportSize) {
  vec2 ndc = clip.xy / clip.w;
  return (ndc * 0.5 + 0.5) * viewportSize;
}

vec2 lineScreenNormal(vec2 screenFrom, vec2 screenTo) {
  vec2 dir = screenTo - screenFrom;
  float len = length(dir);
  return len > 0.001 ? vec2(-dir.y, dir.x) / len : vec2(0.0, 1.0);
}

vec4 lineQuadCorner(vec4 clip, vec2 screenOffset, vec2 viewportSize) {
  vec2 offsetNdc = (screenOffset / viewportSize) * 2.0;
  vec4 corner = clip;
  corner.xy += offsetNdc * clip.w;
  return corner;
}

float lineHalfWidth(float widthCss, float pixelRatio) {
  return max(widthCss * pixelRatio * 0.5, 0.5);
}
`;function Nt(e,t){return 2*Math.max(e*t*.5,.5)}c(Nt,"drawnLineWidth");var Ut=`#version 300 es
precision highp float;

// The vertex's corner of the edge's quad
// x: -1 = source endpoint, +1 = destination endpoint
// y: -1 = right of the line, +1 = left of it (seen from source to destination)
// Location 0 explicitly: a draw whose attribute 0 is not an enabled array
// makes Firefox on desktop OpenGL emulate one per vertex, at real cost.
layout(location = 0) in vec2 a_quadPos;
// The edge's endpoints (missing axes are 0) and its relative
// strength: its weight divided by the graph's largest, as the reader worker
// computes it (data/connectivity-edges.js).
layout(location = 1) in vec3 a_source;
layout(location = 2) in vec3 a_destination;
layout(location = 3) in float a_strength;

// Transform uniforms
uniform mat4 u_mvpMatrix;
uniform mat4 u_modelViewMatrix;
uniform vec2 u_viewportSize;
// The line's width in CSS pixels, and the drawn pixels a CSS pixel.
uniform float u_lineWidth;
uniform float u_pixelRatio;

// Line opacity, thinned by the shared fog model at each endpoint.
uniform float u_lineAlpha;
${ae}
${J}
${Eo}
// The final opacity, linear along the line.
out float v_alpha;

void main() {
  // An edge to or from a cell its embedding does not place is not drawn.
  if (isUnplacedPosition(a_source) || isUnplacedPosition(a_destination)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    v_alpha = 0.0;
    return;
  }
  // Both endpoints in clip space and on the screen, for a width in pixels at
  // any depth.
  vec4 clipSource = u_mvpMatrix * vec4(a_source, 1.0);
  vec4 clipDestination = u_mvpMatrix * vec4(a_destination, 1.0);
  // The normal of the source-to-destination segment at both ends, so that
  // a_quadPos.y names the same side of the line at each: the corners are then
  // (source, -), (source, +), (destination, -), (destination, +), two
  // triangles that tile the rectangle once (a normal that flips at the
  // destination folds them; developer doc 28, rendering layers).
  vec2 normal = lineScreenNormal(
    lineScreenPoint(clipSource, u_viewportSize),
    lineScreenPoint(clipDestination, u_viewportSize)
  );

  // This vertex's endpoint (a_quadPos.x: -1 = source, +1 = destination),
  // moved perpendicular to the line (a_quadPos.y: -1 = right of it, +1 =
  // left of it, seen from the source toward the destination).
  bool atSource = a_quadPos.x < 0.0;
  vec3 myPos = atSource ? a_source : a_destination;
  float halfWidth = lineHalfWidth(u_lineWidth, u_pixelRatio);
  gl_Position = lineQuadCorner(atSource ? clipSource : clipDestination, normal * a_quadPos.y * halfWidth, u_viewportSize);

  // Fog from this endpoint's distance to the eye
  vec4 eyePos = u_modelViewMatrix * vec4(myPos, 1.0);
  v_alpha = u_lineAlpha * a_strength * fogOpacity(fogTransmittance(length(eyePos.xyz)));
}
`,Bt=`#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in uint a_sourceCell;
layout(location = 1) in uint a_destinationCell;
layout(location = 2) in uint a_strengthBits;

uniform highp sampler2DArray u_positions;
uniform ivec2 u_positionsShape;
${le}
// The draw record's seven words, for each corner.
flat out uvec4 v_head0;
flat out uvec3 v_tail0;
flat out uvec4 v_head1;
flat out uvec3 v_tail1;
flat out uvec4 v_head2;
flat out uvec3 v_tail2;
flat out uvec4 v_head3;
flat out uvec3 v_tail3;

uvec3 cellPositionBits(uint cell) {
  return floatBitsToUint(texelFetch(u_positions, linearTexel(int(cell), u_positionsShape), 0).xyz);
}

void main() {
  uvec3 source = cellPositionBits(a_sourceCell);
  uvec3 destination = cellPositionBits(a_destinationCell);
  uvec4 head = uvec4(source, destination.x);
  uvec3 tail = uvec3(destination.yz, a_strengthBits);
  v_head0 = head;
  v_tail0 = tail;
  v_head1 = head;
  v_tail1 = tail;
  v_head2 = head;
  v_tail2 = tail;
  v_head3 = head;
  v_tail3 = tail;
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}
`,Gt=`#version 300 es
precision lowp float;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.0);
}
`,zt=Object.freeze(["v_head0","v_tail0","v_head1","v_tail1","v_head2","v_tail2","v_head3","v_tail3"]),Mt=2,Ht=`#version 300 es
precision mediump float;

in float v_alpha;

uniform vec3 u_lineColor;

out vec4 fragColor;

void main() {
  fragColor = vec4(u_lineColor, v_alpha);
}
`,xn=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;

uniform mat4 u_mvpMatrix;
uniform mat4 u_modelMatrix;
uniform float u_gridSize;

out vec3 v_worldPos;
out vec3 v_localPos;

void main() {
  vec4 worldPos = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = worldPos.xyz;
  v_localPos = a_position / u_gridSize; // Normalized -1 to 1

  gl_Position = u_mvpMatrix * vec4(a_position, 1.0);
}
`,bn=`#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_localPos;

uniform vec3 u_gridColor;
uniform vec3 u_bgColor;
uniform float u_gridSpacing;
uniform float u_gridLineWidth;
uniform float u_gridOpacity;
uniform float u_planeAlpha;      // Per-plane visibility (smooth fade)
uniform int u_planeType;         // 0=XY, 1=XZ, 2=YZ
uniform vec3 u_axisXColor;       // Axis colors for scientific look
uniform vec3 u_axisYColor;
uniform vec3 u_axisZColor;
uniform float u_gridSize;

out vec4 fragColor;

float gridLine(float coord, float spacing, float lineWidth) {
  float f = abs(fract(coord / spacing + 0.5) - 0.5) * spacing;
  float lineHalf = lineWidth * 0.5;
  float derivative = fwidth(coord);
  return 1.0 - smoothstep(lineHalf - derivative, lineHalf + derivative, f);
}

float edgeLine(float coord, float gridSize, float lineWidth) {
  float edgeDist = min(abs(coord + gridSize), abs(coord - gridSize));
  float derivative = fwidth(coord);
  float edgeWidth = lineWidth * 1.4;
  return 1.0 - smoothstep(edgeWidth - derivative, edgeWidth + derivative, edgeDist);
}

float originLine(float coord, float lineWidth) {
  float d = abs(coord);
  float derivative = fwidth(coord);
  // Keep origin axes slightly emphasized, but avoid thick "shaded" bands.
  float w = lineWidth * 1.55;
  return 1.0 - smoothstep(w - derivative, w + derivative, d);
}

void main() {
  float minor = 0.0;
  float major = 0.0;
  float frame = 0.0;
  float xAxis = 0.0;
  float yAxis = 0.0;
  float zAxis = 0.0;

  float mainLineWidth = u_gridLineWidth;
  float majorSpacing = u_gridSpacing * 5.0; // e.g. 0.2 -> 1.0
  float majorLineWidth = mainLineWidth * 1.20;

  vec2 planeUv = vec2(0.0);

  if (u_planeType == 0) {
    // XY plane
    planeUv = v_localPos.xy;
    minor = max(gridLine(v_worldPos.x, u_gridSpacing, mainLineWidth),
                gridLine(v_worldPos.y, u_gridSpacing, mainLineWidth));
    major = max(gridLine(v_worldPos.x, majorSpacing, majorLineWidth),
                gridLine(v_worldPos.y, majorSpacing, majorLineWidth));
    frame = max(edgeLine(v_worldPos.x, u_gridSize, mainLineWidth),
                edgeLine(v_worldPos.y, u_gridSize, mainLineWidth));
    xAxis = originLine(v_worldPos.y, mainLineWidth);
    yAxis = originLine(v_worldPos.x, mainLineWidth);
  } else if (u_planeType == 1) {
    // XZ plane
    planeUv = v_localPos.xz;
    minor = max(gridLine(v_worldPos.x, u_gridSpacing, mainLineWidth),
                gridLine(v_worldPos.z, u_gridSpacing, mainLineWidth));
    major = max(gridLine(v_worldPos.x, majorSpacing, majorLineWidth),
                gridLine(v_worldPos.z, majorSpacing, majorLineWidth));
    frame = max(edgeLine(v_worldPos.x, u_gridSize, mainLineWidth),
                edgeLine(v_worldPos.z, u_gridSize, mainLineWidth));
    xAxis = originLine(v_worldPos.z, mainLineWidth);
    zAxis = originLine(v_worldPos.x, mainLineWidth);
  } else {
    // YZ plane
    planeUv = v_localPos.yz;
    minor = max(gridLine(v_worldPos.y, u_gridSpacing, mainLineWidth),
                gridLine(v_worldPos.z, u_gridSpacing, mainLineWidth));
    major = max(gridLine(v_worldPos.y, majorSpacing, majorLineWidth),
                gridLine(v_worldPos.z, majorSpacing, majorLineWidth));
    frame = max(edgeLine(v_worldPos.y, u_gridSize, mainLineWidth),
                edgeLine(v_worldPos.z, u_gridSize, mainLineWidth));
    yAxis = originLine(v_worldPos.z, mainLineWidth);
    zAxis = originLine(v_worldPos.y, mainLineWidth);
  }

  float effectiveOpacity = u_gridOpacity * u_planeAlpha;

  // Subtle surface shading (vignette) to avoid a flat "sheet" look.
  float r = clamp(length(planeUv), 0.0, 1.41421356);
  float vignette = smoothstep(1.35, 0.15, r);
  float bgLuma = dot(u_bgColor, vec3(0.2126, 0.7152, 0.0722));
  float isDarkBg = 1.0 - step(0.55, bgLuma);
  float isLightBg = 1.0 - isDarkBg;
  float shadeAmount = mix(0.012, 0.020, isDarkBg);
  vec3 surfaceColor = clamp(u_bgColor + vec3((vignette - 0.5) * shadeAmount), 0.0, 1.0);

  // Perceptual curves: keep thin lines readable while staying subtle overall.
  float minorStrength = (0.35 + 0.16 * isLightBg) * pow(effectiveOpacity, 0.60);
  float majorStrength = 0.58 * pow(effectiveOpacity, 0.50);
  float frameStrength = 0.18 * pow(effectiveOpacity, 0.65);

  float gridMix = clamp(minor * minorStrength + major * majorStrength + frame * frameStrength, 0.0, 1.0);

  vec3 finalColor = mix(surfaceColor, u_gridColor, gridMix);

  float axisStrength = (0.32 + 0.03 * isLightBg) * pow(effectiveOpacity, 0.55);
  finalColor = mix(finalColor, u_axisXColor, xAxis * axisStrength);
  finalColor = mix(finalColor, u_axisYColor, yAxis * axisStrength);
  finalColor = mix(finalColor, u_axisZColor, zAxis * axisStrength);

  // Alpha emphasizes lines while keeping surfaces airy (no fog dependence).
  float lineMask = max(max(minor, major), max(frame, max(xAxis, max(yAxis, zAxis))));
  float alpha = effectiveOpacity * (0.55 + 0.45 * lineMask);

  // Discard nearly invisible fragments
  if (alpha < 0.01) discard;

  fragColor = vec4(finalColor, alpha);
}
`;var ce=Object.freeze(["full","sculpted","light","ultralight","ink"]),Rn="full",Cn=Object.freeze({full:Object.freeze({fog:!0,fogAlpha:!0,sphere:!0,ink:!1}),sculpted:Object.freeze({fog:!0,fogAlpha:!1,sphere:!0,ink:!1}),light:Object.freeze({fog:!1,fogAlpha:!1,sphere:!1,ink:!1}),ultralight:Object.freeze({fog:!1,fogAlpha:!1,sphere:!1,ink:!1}),ink:Object.freeze({fog:!0,fogAlpha:!0,sphere:!1,ink:!0})}),To=`${ce.slice(0,-1).map(e=>`"${e}"`).join(", ")}, or "${ce.at(-1)}"`;function En(e){return ce.includes(e)}c(En,"isShaderQuality");function jt(){return To}c(jt,"describeShaderQualities");var Be=new Set([1,2,3]),Wt=new Set(ce),kt=Object.freeze(["pointSize","sizeAttenuation","viewportHeight","viewportWidth","fov","lightingStrength","fogDensity","cameraDistance","pointSizeMax","pixelRatio"]),$t=Object.freeze([Object.freeze(["mvpMatrix",16]),Object.freeze(["viewMatrix",16]),Object.freeze(["modelMatrix",16]),Object.freeze(["projectionMatrix",16]),Object.freeze(["fogColor",3]),Object.freeze(["lightDir",3]),Object.freeze(["cameraPosition",3])]);function Yt(e,t="Renderer dimensionLevel"){if(!Number.isInteger(e)||!Be.has(e))throw new C("render-dimension",`${t} is required and must be exactly 1, 2, or 3; received ${String(e)}.`);return e}c(Yt,"requireDimensionLevel");function Lo(e,t="Renderer viewId"){if(typeof e!="string"||e.length===0)throw new C("render-text",`${t} must be a non-empty string.`);return e}c(Lo,"requireViewId");function Po(e,t="Renderer quality"){if(!Wt.has(e))throw new C("render-shader-quality",`${t} must be exactly ${jt()}; received ${String(e)}.`);return e}c(Po,"requireShaderQuality");function On(e,t){if(!Number.isFinite(e))throw new C("render-finite-number",`${t} must be a finite number; received ${String(e)}.`);return e}c(On,"requireFiniteNumber");function Fo(e,t,o){if(!Array.isArray(e)&&!ArrayBuffer.isView(e)||e.length!==t)throw new C("render-vector-length",`${o} must contain exactly ${t} numeric values.`);for(let r=0;r<t;r++)if(!Number.isFinite(e[r]))throw new C("render-vector-finite",`${o}[${r}] must be a finite number; received ${String(e[r])}.`);return e}c(Fo,"requireNumericVector");function j(e){return e===null?"HighPerfRenderer render":`HighPerfRenderer snapshot "${e}"`}c(j,"getRenderContractOwner");function Io(e,t){if(!Array.isArray(e)&&!ArrayBuffer.isView(e)||e.length!==t)return!1;for(let o=0;o<t;o++)if(!Number.isFinite(e[o]))return!1;return!0}c(Io,"hasExactFiniteVector");function Dn(e,t=null){if(e===null||typeof e!="object"||Array.isArray(e))throw new C("render-parameters-record",`${j(t)} parameters must be an object.`);for(let o=0;o<$t.length;o++){let r=$t[o];Io(e[r[0]],r[1])||Fo(e[r[0]],r[1],`${j(t)} ${r[0]}`)}for(let o=0;o<kt.length;o++){let r=kt[o],a=e[r];if(!Number.isFinite(a))throw new C("render-parameter-finite",`${j(t)} ${r} must be a finite number; received ${String(a)}.`)}if(!(e.pixelRatio>0))throw new C("render-pixel-ratio",`${j(t)} pixelRatio must be positive (drawn pixels per CSS pixel); received ${String(e.pixelRatio)}.`);if(!Number.isInteger(e.forceLOD)||e.forceLOD<-1)throw new C("render-force-lod",`${j(t)} forceLOD must be an integer greater than or equal to -1.`);if(typeof e.autoFog!="boolean")throw new C("render-auto-fog",`${j(t)} autoFog must be a boolean.`);if(typeof e.useAlphaTexture!="boolean")throw new C("render-alpha-texture",`${j(t)} useAlphaTexture must be a boolean.`);if(e.multisampled!==void 0&&typeof e.multisampled!="boolean")throw new C("render-multisampled",`${j(t)} multisampled must be a boolean when given.`);if(e.highlightTint!==void 0&&!(e.highlightTint>=0&&e.highlightTint<=1))throw new C("render-highlight-tint",`${j(t)} highlightTint must be from 0 to 1 when given; received ${String(e.highlightTint)}.`);return Wt.has(e.quality)||Po(e.quality,`${j(t)} quality`),(typeof e.viewId!="string"||e.viewId.length===0)&&Lo(e.viewId,`${j(t)} viewId`),Be.has(e.dimensionLevel)||Yt(e.dimensionLevel,`${j(t)} dimensionLevel`),e}c(Dn,"requireRenderContract");function Nn(e,t,o,r,a,n){let i=Yt(o,`${n} dimensionLevel`);if(!(t instanceof Float32Array)||t.length!==e*i)throw new C("render-positions",`${n} positions must be a Float32Array with exactly ${W(e*i,"value")} (${i} per point).`);if(!(r instanceof Uint8Array)||r.length!==e*4)throw new C("render-colors",`${n} colors must be an RGBA Uint8Array with exactly ${W(e*4,"byte")}.`);if(a!==null&&(!(a instanceof Uint8Array)||a.length!==e))throw new C("render-alpha",`${n} alpha values must be null or a Uint8Array with exactly ${W(e,"entry","entries")}.`);return{alphas:a,colors:r,positions:t}}c(Nn,"requireSnapshotPointData");function Un(e,t,o){if(!(t instanceof Uint8Array)||t.length!==e*4)throw new C("render-colors",`${o} colors must be an RGBA Uint8Array with exactly ${W(e*4,"byte")}.`);return t}c(Un,"requireSnapshotColors");var Vt=255;function Se(e){return Number.isFinite(e)?W(e,"cell"):`${String(e)} (not a count of cells)`}c(Se,"cellsOf");function qt(e,{pointCount:t,dimensionLevel:o=null,owner:r}){if(e===null)return null;if(e===void 0||typeof e!="object"||Array.isArray(e)||!Object.isFrozen(e))throw new C("render-lod-membership",`${r} must be null or one frozen level-of-detail membership.`);let{admissionLevels:a,count:n,generationToken:i,indices:l,lodLevel:h}=e;if(!Number.isSafeInteger(e.pointCount)||e.pointCount!==t||!Be.has(e.dimensionLevel)||o!==null&&e.dimensionLevel!==o)throw new C("render-lod-membership-shape",`${r} describes ${Se(e.pointCount)} in ${String(e.dimensionLevel)}D, not the view's ${Se(t)}${o===null?"":` in ${o}D`}.`);if(!Number.isInteger(h)||h<0||h>=Vt||!Number.isSafeInteger(n)||n<0||n>t)throw new C("render-lod-reduced-level",`${r} must name a reduced level below ${Vt} drawing at most ${Se(t)}.`);if(i===null||typeof i!="object"||!Object.isFrozen(i))throw new C("render-lod-generation",`${r} generationToken must be one frozen object.`);if(a!==null&&(!(a instanceof Uint8Array)||a.length!==t))throw new C("render-lod-admission",`${r} admissionLevels must be null or one byte a cell.`);if(l!==null&&(!(l instanceof Uint32Array)||l.length!==n))throw new C("render-lod-indices",`${r} indices must be null or the level's ${Se(n)} as a Uint32Array.`);return e}c(qt,"requireLodMembership");function Bn(e,t){if(e===null)return!0;let o=e.admissionLevels;return o===null?t<e.count:o[t]<=e.lodLevel}c(Bn,"lodMembershipAdmits");function Gn(e,t,o){if(!(t instanceof Uint8Array)||t.length!==e)throw new C("render-alpha",`${o} alpha values must be a Uint8Array with exactly ${W(e,"entry","entries")}.`);return t}c(Gn,"requireSnapshotAlphas");var Oo=42,z=3,Xt=4;function ee(e){let t=e>>>0;return t^=t>>>16,t=Math.imul(t,2146121005),t^=t>>>15,t=Math.imul(t,2221713035),t^=t>>>16,t>>>0}c(ee,"mix32");function Do(e,t=Oo){if(!Number.isSafeInteger(e)||e<0||e>4294967296)throw new RangeError("Connectivity edge order needs an edge count in [0, 2^32].");let o=2;for(;2**o<e;)o++;let r=Math.ceil(o/2),a=o-r,n=2**r-1>>>0,i=2**a-1>>>0,l=i+1,h=new Uint32Array(Xt),g=ee(t^2654435769);for(let b=0;b<Xt;b++)g=ee(g+1831565813),h[b]=g;let d=new Uint16Array(l),p=new Uint16Array(n+1),y=new Uint16Array(l),u=new Uint16Array(n+1);for(let b=0;b<l;b++)d[b]=ee(b^h[0])&n,y[b]=ee(b^h[2])&n;for(let b=0;b<=n;b++)p[b]=ee(b^h[1])&i,u[b]=ee(b^h[3])&i;return Object.freeze({edgeCount:e,bits:o,at:c(b=>{let _=b;do{let x=_>>>a,R=_&i,E=x^d[R],P=R^p[E],T=E^y[P];_=T*l+(P^u[T])}while(_>=e);return _},"at"),rankOf:c(b=>{let _=b;do{let x=_>>>a,R=_&i^u[x],E=x^y[R],P=R^p[E];_=(E^d[P])*l+P}while(_>=e);return _},"rankOf")})}c(Do,"createConnectivityEdgeOrder");function Qt(e,t){if(e===null||typeof e!="object"||!(e.transparency instanceof Uint8Array)||e.transparency.length!==t)throw new TypeError("Connectivity visibility needs one transparency byte a cell.");return qt(e.lodMembership,{pointCount:t,owner:"Connectivity visibility level of detail"}),e}c(Qt,"requireConnectivityVisibility");var No=Math.ceil(pt);if(No!==1)throw new Error("Connectivity visibility masks need the point threshold between bytes 0 and 1.");function Me(e,t,o=null){if(!(o!==null&&_e(o.positions,o.dimension)>0))return e===null?{mask:null,scratch:t}:Kt(e,t);let{positions:a,dimension:n}=o,i=a.length/n,l=t!==null&&t.length===i?t:new Uint8Array(i),h=e===null?null:Kt(e,l).mask;h===null?l.fill(1):h!==l&&l.set(h);for(let g=0;g<i;g++)it(a,n,g)&&(l[g]=0);return{mask:l,scratch:l}}c(Me,"connectivityVisibleCells");function Kt(e,t){let{transparency:o,lodMembership:r}=e,a=o.length;if(r===null){let d=1;for(let p=0;p<a;p++)d&=o[p];return{mask:d===1?null:o,scratch:t}}let n=t!==null&&t.length===a?t:new Uint8Array(a),{admissionLevels:i,count:l,lodLevel:h}=r,g=1;if(i===null){for(let d=0;d<l;d++){let p=o[d];n[d]=p,g&=p}l<a&&(n.fill(0,l),g=0)}else for(let d=0;d<a;d++){let p=o[d]&(i[d]<=h?1:0);n[d]=p,g&=p}return{mask:g===1?null:n,scratch:n}}c(Kt,"visibleCellsOf");var ze=7;function Zt({forwardOffsets:e,partners:t,strengths:o,nEdges:r,nCells:a}){if(!(e instanceof Uint32Array)||!(t instanceof Uint32Array)||!(o instanceof Float32Array)||!Number.isSafeInteger(r)||r<0||!Number.isSafeInteger(a)||a<=0||e.length!==a+1||e[a]!==r||t.length<r||o.length<r)throw new TypeError("Connectivity edges need Uint32 forward offsets (cells + 1, ending at the edge count), a Uint32 partner and a Float32 strength for every edge, and a positive cell count.");let n=Math.ceil(r/2**ze),i=new Uint32Array(n+1),l=0;for(let h=0;h<a&&l<n;h++){let g=e[h+1];for(;l<n&&l*2**ze<g;)i[l++]=h}return i[n]=a-1,{forwardOffsets:e,partners:t,strengthBits:new Uint32Array(o.buffer,o.byteOffset,o.length),blockSources:i,edgeCount:r,cellCount:a,order:Do(r),prefix:{count:0,records:new Uint32Array(0)}}}c(Zt,"createConnectivityEdgeIndex");function Uo(e,t){let{forwardOffsets:o,blockSources:r}=e,a=t>>>ze,n=r[a],i=r[a+1];for(;n<i;){let l=n+i+1>>>1;o[l]<=t?n=l:i=l-1}return n}c(Uo,"sourceOf");function He(){return{keys:new Uint32Array(0),sorted:new Uint32Array(0),gatherEdges:new Uint32Array(0),gatherSlots:new Uint32Array(0),gatherEdgesOut:new Uint32Array(0),gatherSlotsOut:new Uint32Array(0),histogram:new Uint32Array(1<<ue)}}c(He,"createConnectivitySelectionScratch");function Jt(e,t=null){let o=0;for(let r of Object.values(e))o+=r.byteLength;return o+(t?.prefix.records.byteLength??0)}c(Jt,"connectivitySelectionScratchBytes");function te(e,t,o){return e[t].length<o&&(e[t]=new Uint32Array(o)),e[t]}c(te,"growScratch");var Bo=2,Go=35,zo=95,Mo=1,Ho=25,jo=16384,ue=12,oe=(1<<ue)-1,ko=4,Ge=1<<20;function $o(e,t,o){let r=e.prefix;if(r.count>=t&&r.count<=2*t)return r;let a=new Uint32Array(t*z),n=Math.min(r.count,t);return a.set(r.records.subarray(0,n*z)),eo(e,null,n,t-n,a.subarray(n*z),o),e.prefix={count:t,records:a},e.prefix}c($o,"shownOrderPrefix");function je(e,t,o,r,a){let n=e.edgeCount;if(!Number.isSafeInteger(o)||o<0||o>n)throw new RangeError(`Connectivity selection target must be an integer in [0, ${n}].`);if(!(r instanceof Uint32Array)||r.length<o*3)throw new RangeError("Connectivity selection needs an output of at least the target records.");if(o===0)return{shown:0,visibleCount:t===null?n:null};let i=$o(e,Math.min(n,ko*o),a);if(t===null)return r.set(i.records.subarray(0,o*3)),{shown:o,visibleCount:n};let{order:l,partners:h,strengthBits:g}=e,d=l.at,p=i.records,y=i.count,u=0,v=0,w=0,b=jo;for(;v<n;){let _=Math.min(n,v+b),x=v,R=Math.min(_,y);for(;x<R;){let L=x*3,O=p[L],D=p[L+1],U=u*3;if(r[U]=O,r[U+1]=D,r[U+2]=p[L+2],x++,u+=t[O]&t[D],u===o)break}for(;x<_&&u<o;){let L=d(x++),O=h[L];if(t[O]===0)continue;w++;let D=Uo(e,L);if(t[D]===0)continue;let U=u*3;r[U]=D,r[U+1]=O,r[U+2]=g[L],u++}if(v=x,u===o)return{shown:u,visibleCount:v===n?u:null};if(v===n)break;let E=u/v,P=E>0?Math.min(n-v,(o-u)/E):n-v,T=Math.max(0,Math.min(y-v,P)),I=v>y?w/(v-y):E,N=T*Bo+(P-T)*(Go+I*zo);if(e.cellCount*Mo+E*n*Ho<N)return Vo(e,t,o,r,a);b*=2}return{shown:u,visibleCount:u}}c(je,"selectConnectivityEdges");function Vo(e,t,o,r,a){let{forwardOffsets:n,partners:i,cellCount:l,order:h}=e,g=h.rankOf,d=Math.max(2*o,1<<ue),p=te(a,"keys",d),y=2**h.bits,u=0,v=0;for(let _=0;_<l;_++){if(t[_]===0)continue;let x=n[_+1];for(let R=n[_];R<x;R++){if(t[i[R]]===0)continue;v++;let E=g(R);if(!(E>=y)&&(p[u++]=E,u===d)){y=Wo(p,u,o,y,a.histogram);let P=0;for(let T=0;T<u;T++){let I=p[T];p[P]=I,P+=I<y?1:0}u=P}}}let w=qo(p,u,h.bits,a),b=Math.min(u,o);return eo(e,w,0,b,r,a),{shown:b,visibleCount:v}}c(Vo,"selectFromVisibleCells");function Wo(e,t,o,r,a){let n=0,i=r,l=0;for(;;){let h=1;for(;(i-n)/h>a.length;)h*=2;a.fill(0);for(let p=0;p<t;p++){let y=e[p];y>=n&&a[Math.floor((y-n)/h)]++}let g=0;for(;l+a[g]<o;)l+=a[g++];let d=n+(g+1)*h;if(l+a[g]<t||h===1)return d;n+=g*h,i=d}}c(Wo,"tightenedThreshold");function eo(e,t,o,r,a,n){let{order:i,partners:l,strengthBits:h,forwardOffsets:g,cellCount:d}=e,p=i.at,y=Math.min(r,Ge),u=te(n,"gatherEdges",y),v=te(n,"gatherSlots",y),w=te(n,"gatherEdgesOut",y),b=te(n,"gatherSlotsOut",y);for(let _=0;_<r;_+=Ge){let x=Math.min(Ge,r-_);for(let T=0;T<x;T++){let I=o+_+T;u[T]=p(t===null?I:t[I]),v[T]=_+T}let[R,E]=Yo(u,v,w,b,x,i.bits,n.histogram),P=0;for(let T=0;T<x;T++){let I=R[T];if(g[P+1]<=I){let F=P+1,L=F,O=1;for(;L<d-1&&g[L+1]<=I;)F=L+1,L=Math.min(d-1,L+O),O*=2;for(;F<L;){let D=F+L+1>>>1;g[D]<=I?F=D:L=D-1}P=F}let N=E[T]*3;a[N]=P,a[N+1]=l[I],a[N+2]=h[I]}}}c(eo,"writeRecords");function Yo(e,t,o,r,a,n,i){let l=e,h=t,g=o,d=r;for(let p=0;p<n;p+=ue){i.fill(0);for(let u=0;u<a;u++)i[l[u]>>>p&oe]++;let y=0;for(let u=0;u<=oe;u++){let v=i[u];i[u]=y,y+=v}for(let u=0;u<a;u++){let v=l[u],w=i[v>>>p&oe]++;g[w]=v,d[w]=h[u]}[l,g]=[g,l],[h,d]=[d,h]}return[l,h]}c(Yo,"sortPairs");function qo(e,t,o,r){let a=te(r,"sorted",e.length),n=r.histogram,i=e,l=a;for(let h=0;h<o;h+=ue){n.fill(0);for(let p=0;p<t;p++)n[i[p]>>>h&oe]++;let g=0;for(let p=0;p<=oe;p++){let y=n[p];n[p]=g,g+=y}for(let p=0;p<t;p++){let y=i[p];l[n[y>>>h&oe]++]=y}let d=i;i=l,l=d}return i}c(qo,"sortRanks");function ke(e,t,o,r){let{forwardOffsets:a,partners:n}=e,i=0;for(let l=o;l<r;l++){if(t[l]===0)continue;let h=a[l+1];for(let g=a[l];g<h;g++)i+=t[n[g]]}return i}c(ke,"countVisibleConnectivityEdges");var Ae=z*Uint32Array.BYTES_PER_ELEMENT,fe=7,k=4,re=fe*Float32Array.BYTES_PER_ELEMENT,Ve=6,ne=Math.floor(65535/k),to=128*ne,Xo=25e4,Ko=6,Qo=65536,$e=0;function Zo(e,t){return{mvpMatrix:e.getUniformLocation(t,"u_mvpMatrix"),modelViewMatrix:e.getUniformLocation(t,"u_modelViewMatrix"),viewportSize:e.getUniformLocation(t,"u_viewportSize"),lineWidth:e.getUniformLocation(t,"u_lineWidth"),pixelRatio:e.getUniformLocation(t,"u_pixelRatio"),lineColor:e.getUniformLocation(t,"u_lineColor"),lineAlpha:e.getUniformLocation(t,"u_lineAlpha"),fogNear:e.getUniformLocation(t,"u_fogNear"),fogScale:e.getUniformLocation(t,"u_fogScale")}}c(Zo,"edgeDrawUniformsOf");function Jo(e){let t=e.createBuffer(),o=e.createBuffer();if(!t||!o)throw oo(e,{corners:t,indices:o}),new et("gpu-buffer-creation","Connectivity edges could not allocate their quads.");let r=new Int16Array(ne*k*2),a=new Uint16Array(ne*Ve);for(let n=0;n<ne;n++){let i=n*k;r.set([-1,-1,-1,1,1,-1,1,1],i*2),a.set([i,i+1,i+2,i+2,i+1,i+3],n*Ve)}return e.bindBuffer(e.ARRAY_BUFFER,t),e.bufferData(e.ARRAY_BUFFER,r,e.STATIC_DRAW),e.bindBuffer(e.ARRAY_BUFFER,null),e.bindVertexArray(null),e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,o),e.bufferData(e.ELEMENT_ARRAY_BUFFER,a,e.STATIC_DRAW),e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,null),{corners:t,indices:o}}c(Jo,"createEdgeQuads");function oo(e,{corners:t,indices:o}){e.deleteBuffer(t),e.deleteBuffer(o)}c(oo,"deleteEdgeQuads");function We(e,t,o){e.bindBuffer(e.ARRAY_BUFFER,t),e.vertexAttribPointer(1,3,e.FLOAT,!1,re,o),e.vertexAttribPointer(2,3,e.FLOAT,!1,re,o+12),e.vertexAttribPointer(3,1,e.FLOAT,!1,re,o+24)}c(We,"pointAtDrawRecords");function er(e,t,o){e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,t.indices),e.bindBuffer(e.ARRAY_BUFFER,t.corners),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.SHORT,!1,0,0);for(let r of[1,2,3])e.enableVertexAttribArray(r);We(e,o,0)}c(er,"bindEdgeDrawAttributes");function tr(e,{program:t,uniforms:o,vertexArray:r,drawBuffer:a,count:n,recordsPerEdge:i},l){if(!(Number.isFinite(l.pixelRatio)&&l.pixelRatio>0))throw Object.assign(new RangeError("Connectivity edges draw at a finite positive pixel ratio (drawn pixels a CSS pixel)."),{code:"render-pixel-ratio"});e.useProgram(t),ft(e),e.uniformMatrix4fv(o.mvpMatrix,!1,l.mvpMatrix),e.uniformMatrix4fv(o.modelViewMatrix,!1,l.modelViewMatrix),e.uniform2f(o.viewportSize,l.widthPx,l.heightPx),e.uniform1f(o.lineWidth,l.lineWidth),e.uniform1f(o.pixelRatio,l.pixelRatio),e.uniform3fv(o.lineColor,l.lineColor),e.uniform1f(o.lineAlpha,l.lineAlpha),Ze(e,o.fogNear,o.fogScale,l.fogDensity,l.fogNear,l.fogFar),e.bindVertexArray(r);let h=i===1;for(let g of[1,2,3])e.vertexAttribDivisor(g,h?1:0);if(h)We(e,a,0),e.drawArraysInstanced(e.TRIANGLE_STRIP,0,k,n);else for(let g=0;g<n;g+=ne)We(e,a,g*k*re),e.drawElements(e.TRIANGLES,Math.min(ne,n-g)*Ve,e.UNSIGNED_SHORT,0);e.bindBuffer(e.ARRAY_BUFFER,null),e.bindVertexArray(null)}c(tr,"drawConnectivityEdges");function or(e){return setTimeout(e,0)}c(or,"defaultSchedule");function rr(e){clearTimeout(e)}c(rr,"defaultCancel");function oi({gl:e,getViewGeometry:t,retainsPositions:o=c(()=>!1,"retainsPositions"),onVisibleCount:r=c(()=>{},"onVisibleCount"),schedule:a=or,cancel:n=rr,now:i=c(()=>performance.now(),"now")}){let l=ct(e,Ut,Ht),h=Zo(e,l),g=new Map;function d(s){let f=g.get(s);if(f===void 0){let m=zt.slice(0,s*Mt),S=ut(e,Bt,Gt,m);f={program:S,positions:e.getUniformLocation(S,"u_positions"),positionsShape:e.getUniformLocation(S,"u_positionsShape")},g.set(s,f)}return f}c(d,"gatherWriting"),d(k);let p=e.createTransformFeedback();if(!p)throw new Error("Connectivity edges could not allocate their transform feedback.");let y=Jo(e),u=null,v=0,w=new Map,b=He(),_=new Map;function x(s){if(u===null)throw new Error(`${s} requires a published connectivity graph.`);return u}c(x,"requireGraph");function R(){return{visibility:null,revision:1,mask:null,maskRevision:1,maskScratch:null,records:new Uint32Array(0),shownCount:0,selectedRevision:0,selectedTarget:-1,selectionGeneration:0,uploadedGeneration:-1,gatheredGeneration:-1,gatheredPositions:null,recordBuffer:null,recordBytes:0,gatherVao:null,drawBuffer:null,drawBytes:0,drawVao:null,positions:null,visibleCount:null,countedRevision:0,reportedRevision:0,countJob:null}}c(R,"createView");function E(s,f){_.delete(s),Te(e,f.texture)}c(E,"deletePositionTexture");function P(s,f){let m=f.positions;if(f.positions=null,m===null)return;let S=_.get(m);S!==void 0&&(S.views.delete(s),S.views.size===0&&!o(m)&&E(m,S))}c(P,"releasePositions");function T(){for(let[s,f]of _)f.views.size===0&&!o(s)&&E(s,f)}c(T,"prunePositionTextures");function I(s){s.gatherVao=null,s.drawVao=null,s.recordBuffer=null,s.drawBuffer=null,s.recordBytes=0,s.drawBytes=0,s.uploadedGeneration=-1,s.gatheredGeneration=-1,s.gatheredPositions=null}c(I,"forgetViewGl");function N(s,f){f.gatherVao!==null&&e.deleteVertexArray(f.gatherVao),f.drawVao!==null&&e.deleteVertexArray(f.drawVao),f.recordBuffer!==null&&e.deleteBuffer(f.recordBuffer),f.drawBuffer!==null&&e.deleteBuffer(f.drawBuffer),I(f),P(s,f)}c(N,"releaseViewGl");function F(s){s.countJob!==null&&(n(s.countJob.handle),s.countJob=null)}c(F,"cancelCount");function L(s,f){return Object.freeze({viewId:s,current:f.selectedRevision===f.revision&&f.selectedTarget===v,shownCount:f.shownCount,visibleCount:f.countedRevision===f.revision?f.visibleCount:null,visibilityRevision:f.revision,selectionGeneration:f.selectionGeneration})}c(L,"describe");function O(s,f){let{positions:m,dimension:S}=t(s),A=_e(m,S)>0?{positions:m,dimension:S}:null,G=f.placement??null;(G===null?A===null:G.positions===A?.positions)||(f.placement=A,f.revision+=1,F(f))}c(O,"followPlacement");function D(s){if(s.maskRevision!==s.revision){let f=Me(s.visibility,s.maskScratch,s.placement??null);s.mask=f.mask,s.maskScratch=f.scratch,s.maskRevision=s.revision}return s.mask}c(D,"maskOf");function U(s,f,m){s.visibleCount=m,s.countedRevision=f}c(U,"setCount");function B(s,f){F(f);let m=u,S=f.revision,A={handle:null,cell:0,count:0},G=c(()=>{if(!(f.countJob!==A||u!==m||f.revision!==S)){if(f.countedRevision!==S){let $=D(f);if($===null)U(f,S,m.edgeCount);else{let ie=i()+Ko;for(;A.cell<m.cellCount&&i()<ie;){let pe=Math.min(m.cellCount,A.cell+Qo);A.count+=ke(m,$,A.cell,pe),A.cell=pe}if(A.cell<m.cellCount){A.handle=a(G);return}U(f,S,A.count)}}f.countJob=null,f.reportedRevision=S,r(s,L(s,f))}},"step");f.countJob=A,A.handle=a(G)}c(B,"startCount");function Q(s){let f=x("Connectivity selection"),m=Math.min(v,f.edgeCount);s.records.length<m*z&&(s.records=new Uint32Array(m*z));let S=je(f,D(s),m,s.records,b);s.shownCount=S.shown,S.visibleCount!==null&&U(s,s.revision,S.visibleCount),s.selectedRevision=s.revision,s.selectedTarget=v,s.selectionGeneration+=1}c(Q,"select");function M(s,f,m){e.bindBuffer(e.ARRAY_BUFFER,s),e.bufferData(e.ARRAY_BUFFER,f,e.DYNAMIC_DRAW),e.bindBuffer(e.ARRAY_BUFFER,null);let S=e.getError();if(S!==e.NO_ERROR)throw new Error(`Connectivity edges could not allocate ${W(f,"byte")} of ${m} (WebGL error 0x${S.toString(16)}).`)}c(M,"allocate");function Re(s){if(s.recordBuffer=e.createBuffer(),s.drawBuffer=e.createBuffer(),s.gatherVao=e.createVertexArray(),s.drawVao=e.createVertexArray(),!s.recordBuffer||!s.drawBuffer||!s.gatherVao||!s.drawVao)throw new Error("Connectivity edges could not allocate their buffers.");e.bindVertexArray(s.gatherVao),e.bindBuffer(e.ARRAY_BUFFER,s.recordBuffer);for(let f=0;f<z;f++)e.enableVertexAttribArray(f),e.vertexAttribIPointer(f,1,e.UNSIGNED_INT,Ae,f*4);e.bindVertexArray(s.drawVao),er(e,y,s.drawBuffer),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null)}c(Re,"createViewGl");function Xe(s){s.recordBuffer===null&&Re(s);let f=s.shownCount;if(f*Ae>s.recordBytes){let m=Math.max(f,Math.min(v,u.edgeCount));M(s.recordBuffer,m*Ae,"selection records"),s.recordBytes=m*Ae;let A=Math.max(m,Math.min(m,to)*k)*re;M(s.drawBuffer,A,"draw records"),s.drawBytes=A}f>0&&(e.bindBuffer(e.ARRAY_BUFFER,s.recordBuffer),e.bufferSubData(e.ARRAY_BUFFER,0,s.records,0,f*z),e.bindBuffer(e.ARRAY_BUFFER,null)),s.uploadedGeneration=s.selectionGeneration}c(Xe,"upload");function he(s,f,m,S){let{program:A,...G}=d(S);e.useProgram(A),e.activeTexture(e.TEXTURE0+$e),e.bindTexture(e.TEXTURE_2D_ARRAY,m.texture),e.uniform1i(G.positions,$e),nt(e,G.positionsShape,m.plan),e.bindVertexArray(s.gatherVao),e.bindTransformFeedback(e.TRANSFORM_FEEDBACK,p),e.bindBufferRange(e.TRANSFORM_FEEDBACK_BUFFER,0,s.drawBuffer,0,s.shownCount*S*re),e.enable(e.RASTERIZER_DISCARD),e.beginTransformFeedback(e.POINTS);try{dt(e,0,s.shownCount)}finally{e.endTransformFeedback(),e.disable(e.RASTERIZER_DISCARD),e.bindBufferBase(e.TRANSFORM_FEEDBACK_BUFFER,0,null),e.bindTransformFeedback(e.TRANSFORM_FEEDBACK,null),e.bindVertexArray(null),e.bindTexture(e.TEXTURE_2D_ARRAY,null)}s.gatheredGeneration=s.selectionGeneration,s.gatheredPositions=f}c(he,"gather");function lo(s,f,m){let{positions:S,dimension:A}=m;f.positions!==S&&(P(s,f),T());let G=_.get(S);if(G===void 0){let $=tt(e,u.cellCount),ie=A===1?e.R32F:A===2?e.RG32F:e.RGB32F,pe=A===1?e.RED:A===2?e.RG:e.RGB,ge=e.createTexture();if(!ge)throw new Error("Connectivity edges could not allocate a position texture.");let so=Ke(e).activeTexture,co=e.getParameter(e.UNPACK_ALIGNMENT),uo=e.getParameter(e.PIXEL_UNPACK_BUFFER_BINDING);e.activeTexture(e.TEXTURE0+$e);let fo=e.getParameter(e.TEXTURE_BINDING_2D_ARRAY),Ce;try{e.bindTexture(e.TEXTURE_2D_ARRAY,ge),e.bindBuffer(e.PIXEL_UNPACK_BUFFER,null),e.pixelStorei(e.UNPACK_ALIGNMENT,4),ot(e,ie,$),rt(e,$,pe,e.FLOAT,lt(S,A),A),Ce=e.getError()}finally{e.bindTexture(e.TEXTURE_2D_ARRAY,st(fo)),e.pixelStorei(e.UNPACK_ALIGNMENT,co),e.bindBuffer(e.PIXEL_UNPACK_BUFFER,uo),e.activeTexture(so)}if(Ce!==e.NO_ERROR)throw Te(e,ge),new Error(`Connectivity edges could not upload a ${u.cellCount}-cell position texture (WebGL error 0x${Ce.toString(16)}).`);G={texture:ge,plan:$,bytes:$.texels*A*Float32Array.BYTES_PER_ELEMENT,views:new Set},_.set(S,G)}return G.views.add(s),f.positions=S,G}return c(lo,"positionTextureFor"),{setGraph(s){let f=Zt(s);return this.clear(),u=f,v=Math.min(f.edgeCount,Xo),!0},hasGraph(){return u!==null},getEdgeCount(){return u?.edgeCount??0},addView(s){x("Connectivity pane");let f=w.get(s);return f!==void 0&&(F(f),N(s,f)),w.set(s,R()),!0},hasView(s){return w.has(s)},getViewIds(){return Array.from(w.keys())},deleteView(s){let f=w.get(s);return f===void 0?!1:(F(f),N(s,f),w.delete(s),!0)},publishVisibility(s,f){let m=x("Connectivity visibility"),S=w.get(s);return S===void 0?!1:(S.visibility=f===null?null:Qt(f,m.cellCount),S.revision+=1,F(S),!0)},refresh(s){x("Connectivity refresh");let f=w.get(s);return f===void 0?null:(O(s,f),(f.selectedRevision!==f.revision||f.selectedTarget!==v)&&Q(f),f.reportedRevision!==f.revision&&f.countJob===null&&B(s,f),L(s,f))},setVisibleTarget(s){let f=x("Connectivity edge target");if(!Number.isSafeInteger(s)||s<0||s>f.edgeCount)throw new RangeError(`Connectivity edge target must be an integer in [0, ${f.edgeCount}].`);v=s;let m=!1;for(let[S,A]of w)O(S,A),!(A.selectedTarget===v&&A.selectedRevision===A.revision)&&(Q(A),m=!0);return m},getStats(s){let f=w.get(s);return f===void 0?null:L(s,f)},figureEdges(s,{counted:f=!0}={}){let m=w.get(s);if(u===null||m===void 0)return null;if(O(s,m),m.visibility!==null&&m.visibility.lodMembership!==null){let{mask:S}=Me({transparency:m.visibility.transparency,lodMembership:null},null,m.placement??null),A=Math.min(v,u.edgeCount),G=new Uint32Array(A*z),{shown:$,visibleCount:ie}=je(u,S,A,G,b);return Object.freeze({records:G.subarray(0,$*z),shownCount:$,visibleCount:ie??(f?ke(u,S,0,u.cellCount):null),edgeCount:u.edgeCount})}return(m.selectedRevision!==m.revision||m.selectedTarget!==v)&&Q(m),Object.freeze({records:m.records.subarray(0,m.shownCount*z),shownCount:m.shownCount,visibleCount:m.countedRevision===m.revision?m.visibleCount:null,edgeCount:u.edgeCount})},draw(s,f){let m=w.get(s);if(u===null||m===void 0||(O(s,m),(m.selectedRevision!==m.revision||m.selectedTarget!==v)&&Q(m),m.shownCount===0))return 0;let S=t(s);if(S.positions.length!==u.cellCount*S.dimension)throw new RangeError(`Connectivity positions of view "${s}" do not match the graph's cell count.`);let A=lo(s,m,S);m.uploadedGeneration!==m.selectionGeneration&&Xe(m);let G=m.shownCount<=to?k:1;return(m.gatheredGeneration!==m.selectionGeneration||m.gatheredPositions!==S.positions)&&he(m,S.positions,A,G),tr(e,{program:l,uniforms:h,vertexArray:m.drawVao,drawBuffer:m.drawBuffer,count:m.shownCount,recordsPerEdge:G},f),m.shownCount},describeMemory(){let s=[],f=0;for(let[S,A]of w)f+=A.recordBytes+A.drawBytes,s.push(Object.freeze({viewId:S,gpuBytes:A.recordBytes+A.drawBytes,cpuBytes:A.records.byteLength,shownCount:A.shownCount}));let m=0;for(let S of _.values())m+=S.bytes;return Object.freeze({graphBytes:u===null?0:u.forwardOffsets.byteLength+u.partners.byteLength+u.strengthBits.byteLength+u.blockSources.byteLength,selectionBytes:Jt(b,u),gpuBytes:f+m,positionTextureBytes:m,panes:Object.freeze(s),visibleTarget:v})},clear(){for(let[s,f]of w)F(f),N(s,f);w.clear();for(let[s,f]of _)E(s,f);u=null,v=0,b=He()},dispose(){this.clear(),y!==null&&oo(e,y),Ee(e,l);for(let{program:s}of g.values())Ee(e,s);p!==null&&e.deleteTransformFeedback(p),y=null,l=null,g.clear(),p=null},suspend(){let s={graph:u,target:v,views:Array.from(w,([f,m])=>({viewId:f,visibility:m.visibility}))};return this.abandon(),s},resume(s){if(this.clear(),s.graph!==null){u=s.graph,v=s.target;for(let{viewId:f,visibility:m}of s.views){let S=R();S.visibility=m,S.revision+=1,w.set(f,S)}}},abandon(){for(let s of w.values())F(s),I(s),s.positions=null;w.clear(),_.clear(),u=null,y=null,l=null,g.clear(),p=null}}}c(oi,"createConnectivityEdgeLayer");function de(e,t){let[o,r,a]=t;return{x:e[0]*o+e[4]*r+e[8]*a+e[12],y:e[1]*o+e[5]*r+e[9]*a+e[13],z:e[2]*o+e[6]*r+e[10]*a+e[14],w:e[3]*o+e[7]*r+e[11]*a+e[15]}}c(de,"toClipSpace");function ro(e,t){let o=0,r=1,a=[[e.z+e.w,t.z+t.w],[e.w-e.z,t.w-t.z]];for(let[n,i]of a){if(n<0&&i<0)return null;if(n===i)continue;let l=n/(n-i);n<0?l>o&&(o=l):i<0&&l<r&&(r=l)}return r>o?[o,r]:null}c(ro,"clipSegmentDepthRange");function Ye(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}c(Ye,"lerpPoint");function no({renderState:e,plotRect:t,crop:o=null}){let{source:r,scale:a,viewportToPlot:n}=Dt({renderState:e,plotRect:t,crop:o}),i=r.viewportWidth,l=r.viewportHeight,h=c(d=>d.w>1e-9?{x:(d.x/d.w*.5+.5)*i,y:(-d.y/d.w*.5+.5)*l}:null,"clipToViewport"),g=c(d=>{let p=h(d);return p===null?null:n(p.x,p.y)},"toPlot");return{viewportW:i,viewportH:l,srcX0:r.x,srcY0:r.y,srcW:r.width,srcH:r.height,scale:a,viewportToPlot:n,clipToViewport:h,toPlot:g}}c(no,"createPlotProjection");function ai(e){let t=e[0],o=e[1],r=e[2],a=e[3],n=e[4],i=e[5],l=e[6],h=e[7],g=e[8],d=e[9],p=e[10],y=e[11],u=e[12],v=e[13],w=e[14],b=e[15],_=t*i-o*n,x=t*l-r*n,R=t*h-a*n,E=o*l-r*i,P=o*h-a*i,T=r*h-a*l,I=g*v-d*u,N=g*w-p*u,F=g*b-y*u,L=d*w-p*v,O=d*b-y*v,D=p*b-y*w,U=_*D-x*O+R*L+E*F-P*N+T*I;if(!Number.isFinite(U)||U===0)return null;let B=1/U;return[(i*D-l*O+h*L)*B,(r*O-o*D-a*L)*B,(v*T-w*P+b*E)*B,(p*P-d*T-y*E)*B,(l*F-n*D-h*N)*B,(t*D-r*F+a*N)*B,(w*R-u*T-b*x)*B,(g*T-p*R+y*x)*B,(n*O-i*F+h*I)*B,(o*F-t*O-a*I)*B,(u*P-v*R+b*_)*B,(d*R-g*P-y*_)*B,(i*N-n*L-l*I)*B,(t*L-o*N+r*I)*B,(v*x-u*E-w*_)*B,(g*E-d*x+p*_)*B]}c(ai,"invertMatrix4");var qe=Object.freeze(["alpha","color","edgeCount","lineWidth","records","shownCount","visibleCount"]);function io(e,t,o){if(!(e instanceof Uint32Array)||e.length%z!==0)throw new C("figure-edges-records","A figure's connectivity edges need their selection records, three words an edge.");if(!(t instanceof Float32Array)||![1,2,3].includes(o)||t.length%o!==0)throw new C("figure-edges-positions","A figure's connectivity edges need the pane's float32 positions and their dimension.");return t.length/o}c(io,"requireEdgeSources");function ao(e,t,o){return Object.assign(new RangeError(`Connectivity edge ${e} names cell ${t} of ${o}.`),{code:"figure-edges-cell"})}c(ao,"unknownCell");function _i(e,t,o){let r=io(e,t,o),a=e.length/z,n=new Float32Array(e.buffer,e.byteOffset,e.length),i=k*fe,l=new Float32Array(a*i);for(let h=0;h<a;h++){let g=h*z,d=h*i;for(let p=0;p<2;p++){let y=e[g+p];if(y>=r)throw ao(h,y,r);let u=y*o,v=t[u]!==t[u];for(let w=0;w<o;w++)l[d+p*3+w]=v?at:t[u+w]}l[d+6]=n[g+2];for(let p=1;p<k;p++)l.copyWithin(d+p*fe,d,d+fe)}return l}c(_i,"gatherConnectivityVertices");function mi(e){if(e===null)return null;let t=Object.freeze({records:e.records.slice(0,e.shownCount*z),shownCount:e.shownCount,visibleCount:e.visibleCount,edgeCount:e.edgeCount,lineWidth:e.lineWidth,color:Object.freeze([...e.color]),alpha:e.alpha});return nr(t,"A figure's connectivity edges"),t}c(mi,"figureEdgesOf");function nr(e,t){if(e===null)return;if(e===void 0||typeof e!="object"||Object.getPrototypeOf(e)!==Object.prototype)throw new C("figure-edges-record",`${t} must be null or a plain record.`);let o=Object.keys(e).sort();if(o.length!==qe.length||o.some((d,p)=>d!==qe[p]))throw new C("figure-edges-record",`${t} must contain exactly: ${qe.join(", ")}.`);let{records:r,shownCount:a,visibleCount:n,edgeCount:i,lineWidth:l,color:h,alpha:g}=e;if(!Number.isSafeInteger(i)||i<1||!Number.isSafeInteger(a)||a<1||a>i)throw Object.assign(new RangeError(`${t} draws from 1 to the graph's edges, of a graph of at least one.`),{code:"figure-edges-count"});if(n!==null&&(!Number.isSafeInteger(n)||n<a||n>i))throw Object.assign(new RangeError(`${t}: the visible count is null or from the edges drawn to the graph's.`),{code:"figure-edges-visible-count"});if(!(r instanceof Uint32Array)||r.length!==a*z)throw new C("figure-edges-records",`${t} must hold three words an edge drawn.`);if(!Number.isFinite(l)||l<=0||!Number.isFinite(g)||g<0||g>1)throw Object.assign(new RangeError(`${t}: the line has a positive width and an opacity from 0 to 1.`),{code:"figure-edges-line"});if(!Array.isArray(h)||h.length!==3||h.some(d=>!Number.isInteger(d)||d<0||d>255))throw new C("figure-edges-color",`${t}: the line color is three bytes.`)}c(nr,"assertFigureEdges");function vi(e){return{drawn:e.shownCount,visible:e.visibleCount,total:e.edgeCount}}c(vi,"edgesProvenance");function yi(e){return e===null?null:{records:e.records,lineWidth:e.lineWidth,color:e.color.map(t=>t/255),alpha:e.alpha}}c(yi,"rasterEdgesOf");function ir(e,t){let o=new Float64Array(16);for(let r=0;r<4;r++)for(let a=0;a<4;a++){let n=0;for(let i=0;i<4;i++)n+=e[i*4+a]*t[r*4+i];o[r*4+a]=n}return(r,a,n)=>{let i=o[0]*r+o[4]*a+o[8]*n+o[12],l=o[1]*r+o[5]*a+o[9]*n+o[13],h=o[2]*r+o[6]*a+o[10]*n+o[14];return Math.sqrt(i*i+l*l+h*h)}}c(ir,"eyeDistanceOf");function ar({edges:e,positions:t,dimension:o,renderState:r,plotRect:a,crop:n=null}){let{records:i,lineWidth:l,alpha:h}=e,g=io(i,t,o),d=new Float32Array(i.buffer,i.byteOffset,i.length),p=no({renderState:r,plotRect:a,crop:n}),y=r.mvpMatrix,u=ir(r.viewMatrix,r.modelMatrix),v=Qe(r.fogDensity,r.fogNear,r.fogFar),w=c((_,x)=>h*x*Je(2**(-v*Math.max(u(_[0],_[1],_[2])-r.fogNear,0))),"opacityAt"),b=c((_,x)=>{if(x>=g)throw ao(_,x,g);let R=x*o;return t[R]!==t[R]?null:[t[R],o>1?t[R+1]:0,o>2?t[R+2]:0]},"placeOf");return{width:Nt(l,r.pixelRatio)*p.scale,color:e.color,forEachEdge(_){for(let x=0;x<i.length;x+=z){let R=x/z,E=b(R,i[x]),P=b(R,i[x+1]);if(E===null||P===null)continue;let T=ro(de(y,E),de(y,P));if(T===null)continue;let[I,N]=T,F=p.toPlot(de(y,Ye(E,P,I))),L=p.toPlot(de(y,Ye(E,P,N)));if(F===null||L===null)continue;let O=d[x+2],D=w(E,O),U=w(P,O);_(F.x,F.y,L.x,L.y,D+(U-D)*I,D+(U-D)*N)}}}}c(ar,"planConnectivityFigure");function wi(e,t,{leastWidth:o}){let r=ar(t),a=new Float32Array(t.edges.shownCount*4),n=new Uint8Array(t.edges.shownCount),i=new Uint32Array(257),l=0;r.forEachEdge((u,v,w,b,_,x)=>{let R=Math.round((_+x)/2*255);R!==0&&(a[l*4]=u,a[l*4+1]=v,a[l*4+2]=w,a[l*4+3]=b,n[l++]=R,i[R+1]++)});for(let u=1;u<=256;u++)i[u]+=i[u-1];let h=new Uint32Array(l),g=i.slice();for(let u=0;u<l;u++)h[g[n[u]]++]=u;let[d,p,y]=r.color;e.save(),e.lineCap="butt",e.lineWidth=Math.max(r.width,o);for(let u=1;u<=255;u++)if(i[u]!==i[u+1]){e.strokeStyle=`rgba(${d},${p},${y},${u/255})`,e.beginPath();for(let v=i[u];v<i[u+1];v++){let w=h[v]*4;e.moveTo(a[w],a[w+1]),e.lineTo(a[w+2],a[w+3])}e.stroke()}e.restore()}c(wi,"sketchConnectivityFigure");export{Eo as a,Nt as b,Ut as c,Ht as d,xn as e,bn as f,ce as g,Rn as h,Cn as i,En as j,jt as k,Yt as l,Lo as m,Po as n,On as o,Fo as p,Dn as q,Nn as r,Un as s,Vt as t,qt as u,Bn as v,Gn as w,z as x,k as y,to as z,Xo as A,Zo as B,Jo as C,oo as D,er as E,tr as F,oi as G,lr as H,vt as I,Y as J,_r as K,yt as L,mr as M,vr as N,yr as O,wr as P,xr as Q,br as R,Sr as S,Ar as T,Rr as U,Cr as V,Er as W,Tr as X,Lr as Y,po as Z,mo as _,Pr as $,Fr as aa,Ir as ba,Or as ca,Dr as da,Nr as ea,jr as fa,De as ga,Ne as ha,kr as ia,$r as ja,Vr as ka,Wr as la,Yr as ma,Jr as na,en as oa,bo as pa,tn as qa,Ro as ra,on as sa,Ot as ta,sn as ua,cn as va,un as wa,Dt as xa,fn as ya,dn as za,hn as Aa,pn as Ba,gn as Ca,de as Da,ro as Ea,Ye as Fa,no as Ga,ai as Ha,_i as Ia,mi as Ja,nr as Ka,vi as La,yi as Ma,ar as Na,wi as Oa};
