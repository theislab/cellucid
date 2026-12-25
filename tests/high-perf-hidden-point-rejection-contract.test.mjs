import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../scripts/lib/relative-path.mjs';

/**
 * Hidden points must be rejected before rasterization.
 *
 * `gl_PointSize = 0.0` does not do that. `ALIASED_POINT_SIZE_RANGE` starts at
 * 1.0 on the ANGLE/Metal driver this ships against, so a zero-size point is
 * clamped up to one pixel, assembled, rasterized, and only then thrown away
 * (measured: 28_decisions_rendering_layers.md).
 *
 * Two consequences, both at ten million points:
 *
 *  - Cost. With everything hidden the GPU frame costs many times what it
 *    needs to, and hiding 90% of the dataset renders *no faster* than showing
 *    all of it.
 *  - Correctness. `HP_FS_ULTRALIGHT` has no `discard`, so in that quality a
 *    hidden point still writes depth and occludes visible points behind it —
 *    filtered-out cells silently delete cells the user asked to see.
 *
 * So the rejection belongs in the vertex shader, on `gl_Position`, for every
 * vertex shader a live program uses.
 *
 * What a hidden cell draws is read back from the GPU in
 * `tests/browser/point-sprite-pixels.spec.mjs`: every live point vertex
 * shader draws not one pixel of it, even with a fragment shader that writes
 * every pixel it is given, and the fragment shaders of the passes that write
 * depth discard it behind that, leaving the depth they found. This file holds
 * the rule over the whole tree, for every module that carries GLSL, the
 * velocity overlay's included.
 *
 * The sweep is about the *assignment*, not a spelling: it starts from every
 * `gl_PointSize = 0.0` in every module in the tree that carries GLSL, finds the
 * branch that guards it whatever the condition says (a single-statement branch
 * with any variable included), and requires that branch to also put
 * `gl_Position` outside the clip volume — checked numerically against
 * `-w <= c <= w` rather than against a particular constant, because the velocity
 * overlay rejects with `vec4(0.0, 0.0, -2.0, 1.0)` and is just as correct as the
 * point shaders' `vec4(2.0, 2.0, 2.0, 1.0)`.
 *
 * The rule has no exceptions, for `HP_VS_HIGHLIGHT` and `CENTROID_VS` too. Their
 * fragment shaders discard, so neither could write depth over a visible point;
 * that explains why neither is an emergency, never why the construct should
 * stay:
 *
 *  - `CENTROID_VS`'s branch is **live**. `state/managers/field/summary.js` sets
 *    a centroid's alpha to 0 for every category with no visible cells, so an
 *    ordinary filter drives it, and the centroid pass draws on the renderer's
 *    `depthMask(true)` (`centroid-points.js`). One `discard` in another
 *    file is the whole of the protection.
 *  - `HP_VS_HIGHLIGHT`'s branch is **dead**. `MIN_VISIBLE_ALPHA_BYTE` is 3, and
 *    3/255 = 0.01176 > 0.01, so no vertex either producer packs can satisfy
 *    `a_color.a < 0.01`. It reads as a safety net while being unable to fire.
 *
 * Both carry the rejection, and the picture does not move: the framebuffer
 * digest with the shipped fragment shaders is identical with and without it,
 * rasterized fragments (counted before any discard) fall by one per hidden
 * vertex, and with the fragment discard removed hidden points take pixels away
 * from visible ones without the rejection and none with it (measured:
 * 28_decisions_rendering_layers.md).
 *
 * So the exception list is gone rather than empty: there is no shader in the
 * tree that hides a point by shrinking it, and this file has no place
 * to record one.
 */

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const JS_ROOT = path.join(REPOSITORY_ROOT, 'assets', 'js');

// =============================================================================
// A shader-source reader that finds the branch, not a spelling of it
// =============================================================================

/** Every module in the tree that carries GLSL, discovered rather than listed. */
async function readGlslModules(directory) {
  const modules = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      modules.push(...await readGlslModules(entryPath));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const source = await readFile(entryPath, 'utf8');
    if (!source.includes('#version 300 es')) continue;
    modules.push({
      relativePath: relativePath(REPOSITORY_ROOT, entryPath),
      source,
    });
  }
  return modules.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en'));
}

/** The innermost `{` enclosing `index`, or -1 at top level. */
function enclosingOpenBrace(source, index) {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const character = source[i];
    if (character === '}') depth++;
    else if (character === '{') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** The `}` closing the block that opens at `openIndex`. */
function closingBrace(source, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < source.length; i++) {
    const character = source[i];
    if (character === '{') depth++;
    else if (character === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The `(` matching the `)` at `closeIndex`. */
function openingParen(source, closeIndex) {
  let depth = 0;
  for (let i = closeIndex; i >= 0; i--) {
    const character = source[i];
    if (character === ')') depth++;
    else if (character === '(') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * If the text ending at `endIndex` is an `if (…)` header, its start index.
 *
 * The condition is read as balanced parentheses rather than as text, so
 * `a < 0.01`, `col.a < 0.01`, `v_alpha < 0.01 || speed < 0.00001` and anything
 * else a future shader writes are all the same to this check.
 */
function ifHeaderStart(source, endIndex) {
  let i = endIndex - 1;
  while (i >= 0 && /\s/.test(source[i])) i--;
  if (i < 0 || source[i] !== ')') return -1;
  const open = openingParen(source, i);
  if (open < 0) return -1;
  let j = open - 1;
  while (j >= 0 && /\s/.test(source[j])) j--;
  if (j < 1 || source.slice(j - 1, j + 1) !== 'if') return -1;
  if (j - 2 >= 0 && /[A-Za-z0-9_]/.test(source[j - 2])) return -1;
  return j - 1;
}

/**
 * The branch guarding the statement at `index`, braced or single-statement.
 *
 * Returns `null` when the statement is not guarded at all, which is itself a
 * violation: an unconditional `gl_PointSize = 0.0` hides every point.
 */
function guardingBranch(source, index) {
  // Innermost guard first: a braceless `if (…) gl_PointSize = 0.0;` is a branch
  // of exactly one statement, and taking the enclosing block instead would let
  // an unrelated rejection elsewhere in that block excuse it.
  const inlineStart = ifHeaderStart(source, index);
  if (inlineStart >= 0) {
    const semicolon = source.indexOf(';', index);
    if (semicolon >= 0) return source.slice(inlineStart, semicolon + 1);
  }
  const open = enclosingOpenBrace(source, index);
  if (open >= 0) {
    const start = ifHeaderStart(source, open);
    if (start >= 0) {
      const close = closingBrace(source, open);
      if (close >= 0) return source.slice(start, close + 1);
    }
  }
  return null;
}

/** The shader constant a source offset belongs to. */
function owningExport(source, index) {
  const declarations = [
    ...source.slice(0, index).matchAll(/export\s+const\s+([A-Za-z_$][\w$]*)\s*=/g),
  ];
  return declarations.length > 0
    ? declarations[declarations.length - 1][1]
    : null;
}

const LITERAL_CLIP_POSITION =
  /gl_Position\s*=\s*vec4\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/;

/**
 * Whether a branch moves the vertex outside the clip volume.
 *
 * The clip test is `-w <= c <= w` and a point sprite is clipped on its center,
 * so one component failing it by any margin rejects the primitive. `w` must be
 * finite and positive: `w = 0` is a degenerate position, not a rejection.
 */
function clipRejection(branch) {
  const match = LITERAL_CLIP_POSITION.exec(branch);
  if (match === null) return null;
  const [x, y, z, w] = match.slice(1).map(Number);
  return {
    x,
    y,
    z,
    w,
    outside: Number.isFinite(w) && w > 0
      && [x, y, z].some(component => Math.abs(component) > w),
  };
}

const ZEROED_POINT_SIZE = /gl_PointSize\s*=\s*0(?:\.0*)?\s*;/g;

/** Every `gl_PointSize = 0.0` in a module, with the branch that guards it. */
function findZeroedPointSizes({ relativePath, source }) {
  const sites = [];
  for (const match of source.matchAll(ZEROED_POINT_SIZE)) {
    const branch = guardingBranch(source, match.index);
    sites.push({
      relativePath,
      shader: owningExport(source, match.index),
      line: source.slice(0, match.index).split('\n').length,
      branch,
      rejection: branch === null ? null : clipRejection(branch),
    });
  }
  return sites;
}

function isRejected(site) {
  return site.branch !== null
    && site.rejection !== null
    && site.rejection.outside;
}

function describe(site) {
  return `${site.relativePath}:${site.line} (${site.shader ?? 'no export'})`;
}

// =============================================================================
// Tests
// =============================================================================

test('no shader in the tree hides a point by shrinking it alone', async () => {
  const modules = await readGlslModules(JS_ROOT);
  assert.ok(
    modules.length >= 8,
    `found ${modules.length} GLSL-bearing modules; the tree carries at least 8, `
      + 'so this sweep would otherwise assert nothing',
  );

  const offenders = [];
  let sitesSeen = 0;
  for (const module of modules) {
    for (const site of findZeroedPointSizes(module)) {
      sitesSeen++;
      if (isRejected(site)) continue;
      offenders.push(describe(site));
    }
  }

  assert.ok(
    sitesSeen >= 5,
    `found ${sitesSeen} hidden-point branches; the tree carries at least 5 `
      + '(four point shaders and the velocity overlay), so this sweep would '
      + 'otherwise assert nothing',
  );
  // No exception list: HP_VS_HIGHLIGHT and CENTROID_VS reject too, so the rule
  // is unconditional and a new offender has nowhere to be recorded as tolerable.
  assert.deepEqual(
    offenders,
    [],
    `${offenders.join(', ')} hide a point by shrinking it, which the driver `
      + 'clamps back to one rasterised pixel. Reject the vertex from the clip '
      + 'volume in the same branch, as HP_VS_FULL does.',
  );
});

test('the sweep catches a single-statement branch with another variable name', () => {
  // The body of a texture-fetch shader that hides points with a different
  // variable name in a single-statement branch, which a sweep that greps for
  // `if (alpha < 0.01)` cannot see.
  const reintroduced = `export const HP_VS_TEXTURE = \`#version 300 es
precision highp float;

uniform sampler2D u_positionTex;
uniform sampler2D u_colorTex;
uniform int u_texWidth;
uniform mat4 u_mvpMatrix;
uniform float u_pointSize;

out vec3 v_color;
out float v_alpha;

void main() {
  int idx = gl_VertexID;
  vec4 pos = texelFetch(u_positionTex, ivec2(idx, 0), 0);
  vec4 col = texelFetch(u_colorTex, ivec2(idx, 0), 0);

  gl_Position = u_mvpMatrix * vec4(pos.xyz, 1.0);
  gl_PointSize = u_pointSize;

  if (col.a < 0.01) gl_PointSize = 0.0;

  v_color = col.rgb;
  v_alpha = col.a;
}
\`;
`;

  const sites = findZeroedPointSizes({
    relativePath: 'scratch/reintroduced-offender.js',
    source: reintroduced,
  });

  assert.equal(sites.length, 1);
  assert.equal(sites[0].shader, 'HP_VS_TEXTURE');
  assert.equal(
    sites[0].branch,
    'if (col.a < 0.01) gl_PointSize = 0.0;',
    'the single-statement branch must be found without braces to delimit it',
  );
  assert.equal(
    sites[0].rejection,
    null,
    'a `gl_Position = u_mvpMatrix * …` earlier in main is not a rejection, and '
      + 'must not be mistaken for one',
  );
  assert.equal(
    isRejected(sites[0]),
    false,
    'so the sweep above would report it, with no exception list to land in',
  );
});

test('a rejection inside the clip volume is not accepted as one', () => {
  // The velocity overlay rejects with vec4(0.0, 0.0, -2.0, 1.0) and the point
  // shaders with vec4(2.0, 2.0, 2.0, 1.0). Both are correct, so the check is
  // numeric rather than textual — which means it also has to refuse the
  // constants that look like a rejection and are not.
  const branchFor = (position) => `if (alpha < 0.01) {
    gl_PointSize = 0.0;
    gl_Position = vec4(${position});
  }`;

  assert.equal(clipRejection(branchFor('2.0, 2.0, 2.0, 1.0')).outside, true);
  assert.equal(clipRejection(branchFor('0.0, 0.0, -2.0, 1.0')).outside, true);
  assert.equal(
    clipRejection(branchFor('0.0, 0.0, 1.0, 1.0')).outside,
    false,
    'z = w sits exactly on the far plane and is inside the clip volume',
  );
  assert.equal(
    clipRejection(branchFor('2.0, 2.0, 2.0, 4.0')).outside,
    false,
    'a large w brings the same components back inside',
  );
  assert.equal(
    clipRejection(branchFor('2.0, 2.0, 2.0, 0.0')).outside,
    false,
    'w = 0 is a degenerate position, not a rejection',
  );
});
