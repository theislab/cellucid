/**
 * Programs created together compile each distinct shader once, link every
 * program before reading any status, and roll the whole batch back on any
 * failure (gl-utils `createProgramBatch`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createProgramBatch } from '../assets/js/rendering/gl-utils.js';
import { VelocityOverlay } from '../assets/js/rendering/overlays/velocity/velocity-overlay.js';
import { FULLSCREEN_VS, PARTICLE_RENDER_VS, PARTICLE_UPDATE_VS } from '../assets/js/rendering/overlays/velocity/velocity-shaders.js';
import { CENTROID_VS } from '../assets/js/rendering/shaders/centroid-shaders.js';
import { GRID_VS_SOURCE } from '../assets/js/rendering/shaders/edge-grid-shaders.js';
import { STUDIO_VS_SOURCE } from '../assets/js/rendering/shaders/studio-shaders.js';
import { WEBGL2_CONSTANTS as GL } from './helpers/fake-webgl2.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

function fakeGl({ failLink = null } = {}) {
  const log = [];
  const live = { shaders: new Set(), programs: new Set() };
  let next = 1;
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4, INTERLEAVED_ATTRIBS: 5,
    createShader(type) { const s = { id: next++, type }; live.shaders.add(s); return s; },
    shaderSource() {},
    compileShader(shader) { log.push(['compile', shader.type]); },
    getShaderParameter() { log.push(['shaderStatus']); return true; },
    getShaderInfoLog: () => '',
    deleteShader(shader) { live.shaders.delete(shader); },
    createProgram() { const p = { id: next++ }; live.programs.add(p); return p; },
    attachShader() {},
    transformFeedbackVaryings(program, varyings) { log.push(['varyings', varyings.length]); },
    linkProgram() { log.push(['link']); },
    getProgramParameter(program) { log.push(['linkStatus']); return program !== failLink?.(); },
    getProgramInfoLog: () => 'link error',
    deleteProgram(program) { live.programs.delete(program); },
  };
  return { gl, log, live };
}

test('shared shaders compile once; every link precedes every status read', () => {
  const { gl, log, live } = fakeGl();
  const programs = createProgramBatch(gl, [
    { label: 'a', vs: 'VS', fs: 'FS1', varyings: ['v'] },
    { label: 'b', vs: 'VS', fs: 'FS2' },
    { label: 'c', vs: 'VS', fs: 'FS1' },
  ]);
  assert.equal(programs.length, 3);
  assert.equal(log.filter(([name]) => name === 'compile').length, 3);
  const lastLink = log.map(([name]) => name).lastIndexOf('link');
  const firstStatus = log.map(([name]) => name).indexOf('linkStatus');
  assert.ok(lastLink < firstStatus);
  assert.equal(log.some(([name]) => name === 'shaderStatus'), false);
  assert.equal(live.shaders.size, 0, 'shaders are deleted once linked');
  assert.equal(live.programs.size, 3);
});

test('a failed link rolls back the whole batch and names the program', () => {
  let second = null;
  const { gl, live } = fakeGl({ failLink: () => second });
  const createProgram = gl.createProgram;
  let count = 0;
  gl.createProgram = () => {
    const program = createProgram();
    count += 1;
    if (count === 2) second = program;
    return program;
  };
  assert.throws(
    () => createProgramBatch(gl, [
      { label: 'first', vs: 'VS', fs: 'FS1' },
      { label: 'second', vs: 'VS', fs: 'FS2' },
    ]),
    /Could not link the second program/,
  );
  assert.equal(live.programs.size, 0);
  assert.equal(live.shaders.size, 0);
});

/**
 * Whether the `programCount` programs linked from `vertexSources` (each
 * program named by the vertex shader it is linked from) were made as one
 * batch in `calls`:
 * every distinct shader source compiled once, and every program linked
 * before any of their statuses is read.
 */
function assertOneBatch(context, vertexSources, programCount) {
  const programs = new Set();
  const shaderOf = new Map();
  for (const [name, ...args] of context.calls) {
    if (name === 'attachShader') {
      const sources = context.programSources(args[0]);
      if (sources.some(source => vertexSources.includes(source))) programs.add(args[0]);
    }
  }
  assert.equal(programs.size, programCount, 'each program is linked');
  const attached = new Set();
  for (const [name, program, shader] of context.calls) {
    if (name === 'attachShader' && programs.has(program)) attached.add(shader);
  }
  const compiled = context.calls.filter(([name, shader]) => name === 'compileShader' && attached.has(shader)).map(([, shader]) => shader);
  for (const program of programs) for (const source of context.programSources(program)) shaderOf.set(source, true);
  assert.equal(compiled.length, shaderOf.size, 'every distinct shader source is compiled once');
  const links = context.calls.flatMap(([name, program], index) => (name === 'linkProgram' && programs.has(program) ? [index] : []));
  const statuses = context.calls.flatMap(([name, program, pname], index) => (
    name === 'getProgramParameter' && programs.has(program) && pname === GL.LINK_STATUS ? [index] : []));
  assert.ok(statuses.length > 0);
  assert.ok(Math.max(...links) < Math.min(...statuses), 'every link precedes every status read');
}

test('the viewer and the velocity overlay each link their programs as one batch', async t => {
  const harness = await viewerInNode(t);
  assertOneBatch(harness.context, [GRID_VS_SOURCE, STUDIO_VS_SOURCE, CENTROID_VS], 3);
  const overlay = new VelocityOverlay(harness.gl);
  const from = harness.context.calls.length;
  overlay.init();
  t.after(() => overlay.dispose());
  assertOneBatch({ ...harness.context, calls: harness.context.calls.slice(from) }, [PARTICLE_UPDATE_VS, PARTICLE_RENDER_VS, FULLSCREEN_VS], 7);
  // The fullscreen vertex shader serves five of them, compiled once.
});
