import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createBackdropLookRenderer } from '../assets/js/rendering/backdrops/backdrop-look-renderer.js';
import {
  createProgramBatch,
  deleteGlObject,
  deleteProgramReleasingUse,
  deleteTextureTracked,
  enableParallelCompile,
  forgetHeldPrograms,
  restorableTexture,
  startLink,
} from '../assets/js/rendering/gl-utils.js';
import { createPulseSampleMask } from '../assets/js/rendering/pulse-sample-mask.js';
import { yieldToMacrotask } from '../assets/js/utils/yield-macrotask.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { createFakeWebGl2 } from './helpers/fake-webgl2.mjs';

/**
 * Re-binding a deleted object raises INVALID_OPERATION (0x502), and nothing
 * reads it where it happens: the next owner to read the error queue (a
 * dataset switch's renderer load) fails with it. Two ways a deleted object
 * came back:
 *
 * WebGL keeps a deleted program current, and `CURRENT_PROGRAM` keeps naming
 * it. An owner that saves and restores the current program then hands a
 * deleted object to `useProgram`: INVALID_OPERATION (0x502), unread there,
 * so the next owner to read the error queue fails with it.
 */
function fakeGl(current) {
  const calls = [];
  return {
    CURRENT_PROGRAM: 0x8b8d,
    calls,
    getParameter(parameter) {
      assert.equal(parameter, 0x8b8d);
      return current;
    },
    useProgram(program) {
      calls.push(['useProgram', program]);
      current = program;
    },
    deleteProgram(program) {
      calls.push(['deleteProgram', program]);
    },
  };
}

test('deleting the current program unbinds it first', () => {
  const program = { id: 'p' };
  const gl = fakeGl(program);
  deleteProgramReleasingUse(gl, program);
  assert.deepEqual(gl.calls, [['useProgram', null], ['deleteProgram', program]]);
});

test('deleting another program leaves the current one in use', () => {
  const current = { id: 'current' };
  const other = { id: 'other' };
  const gl = fakeGl(current);
  deleteProgramReleasingUse(gl, other);
  deleteProgramReleasingUse(gl, null);
  assert.deepEqual(gl.calls, [['deleteProgram', other]]);
});

/**
 * A context whose GPU links until the test says it has (`link`), with the
 * programs deleted so far and the statuses read; `parallel` says whether the
 * browser offers KHR_parallel_shader_compile.
 */
function linkingContext({ parallel = true } = {}) {
  const context = createFakeWebGl2({ width: 8, height: 8 }, parallel ? { extensions: ['KHR_parallel_shader_compile'] } : {});
  const { gl } = context;
  let linked = false;
  let lost = false;
  const answer = gl.getProgramParameter;
  const statuses = [];
  gl.getProgramParameter = function (program, pname) {
    statuses.push(pname);
    return pname === 0x91b1 ? linked : Reflect.apply(answer, this, [program, pname]);
  };
  gl.isContextLost = () => lost;
  const deleted = () => context.calls.filter(([name]) => name === 'deleteProgram').map(([, program]) => program);
  return { gl, deleted, statuses, link: () => { linked = true; }, lose: () => { lost = true; } };
}

test('a program the GPU still links is deleted in the frame that finds its link complete, with no wait for it', t => {
  // Deleted at once, Chromium leaves INVALID_VALUE (0x501) in the error queue
  // for the next owner that reads it.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { gl, deleted, statuses, link } = linkingContext();
  enableParallelCompile(gl);
  const program = gl.createProgram();
  startLink(gl, program);
  deleteProgramReleasingUse(gl, program);
  deleteProgramReleasingUse(gl, program);
  t.mock.timers.tick(16);
  assert.deepEqual(deleted(), []);
  link();
  t.mock.timers.tick(16);
  assert.deepEqual(deleted(), [program], 'once, whoever let go of it twice');
  assert.equal(statuses.includes(gl.LINK_STATUS), false, 'reading the status would wait for the link');
  const asked = statuses.length;
  t.mock.timers.tick(160);
  assert.equal(statuses.length, asked, 'nothing is asked once none is held');
});

test('a program is deleted at once where its link cannot still be asked for, and forgotten with a lost context', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const enabled of [true, false]) {
    const { gl, deleted } = linkingContext({ parallel: enabled === false });
    if (enabled) enableParallelCompile(gl);
    const program = gl.createProgram();
    startLink(gl, program);
    deleteProgramReleasingUse(gl, program);
    assert.deepEqual(deleted(), [program], enabled ? 'the browser offers no extension' : 'no owner enabled it');
  }
  for (const drop of ['in the next frame', 'before a restored context is asked']) {
    const { gl, deleted, statuses, lose, link } = linkingContext();
    enableParallelCompile(gl);
    const program = gl.createProgram();
    startLink(gl, program);
    deleteProgramReleasingUse(gl, program);
    if (drop === 'in the next frame') lose();
    else forgetHeldPrograms(gl);
    link();
    const asked = statuses.length;
    t.mock.timers.tick(160);
    assert.deepEqual([deleted(), statuses.length], [[], asked], drop);
  }
  // A restored context lets go of a program before the frame that would have
  // checked the forgotten ones: that frame checks it, once, and so does each
  // frame after it until it is deleted.
  const { gl, deleted, statuses, link } = linkingContext();
  enableParallelCompile(gl);
  const forgotten = gl.createProgram();
  startLink(gl, forgotten);
  deleteProgramReleasingUse(gl, forgotten);
  forgetHeldPrograms(gl);
  const program = gl.createProgram();
  startLink(gl, program);
  deleteProgramReleasingUse(gl, program);
  const askedPerFrame = [];
  for (let frame = 0; frame < 3; frame += 1) {
    const asked = statuses.length;
    t.mock.timers.tick(16);
    askedPerFrame.push(statuses.length - asked);
  }
  assert.deepEqual(askedPerFrame, [1, 1, 1], 'one check a frame');
  link();
  t.mock.timers.tick(16);
  assert.deepEqual(deleted(), [program]);
});

test('the pulse mask, the backdrop looks and a failed batch let go of a program that links only once it has', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const owners = {
    'the pulse mask': gl => {
      const mask = createPulseSampleMask(gl);
      mask.prepare();
      mask.dispose();
    },
    'the backdrop looks': async gl => {
      const looks = createBackdropLookRenderer(gl, {
        invalidate() {}, requestFrame() {}, prefersReducedMotion: () => true, readViewSource: () => null,
      });
      looks.setLook('atelier');
      // Its first slice asks for the programs.
      await yieldToMacrotask();
      looks.dispose();
    },
    'a batch whose second program cannot be made': gl => {
      enableParallelCompile(gl);
      const createProgram = gl.createProgram;
      let made = 0;
      gl.createProgram = function () { return ++made === 2 ? null : Reflect.apply(createProgram, this, []); };
      const spec = { label: 'a', vs: 'VS', fs: 'FS' };
      assert.throws(() => createProgramBatch(gl, [spec, spec]), { code: 'gl-program-allocation' });
    },
  };
  for (const [name, letGo] of Object.entries(owners)) {
    const { gl, deleted, statuses, link } = linkingContext();
    await letGo(gl);
    t.mock.timers.tick(16);
    assert.deepEqual(deleted(), [], `${name}: none is deleted while it links`);
    assert.equal(statuses.includes(gl.LINK_STATUS), false, `${name}: none is waited for`);
    link();
    t.mock.timers.tick(16);
    assert.ok(deleted().length > 0, `${name}: deleted once linked`);
  }
});

test('a saved binding of a deleted texture is not restored', () => {
  // Chrome keeps reporting a texture bound to TEXTURE_3D or TEXTURE_2D_ARRAY
  // on a unit after it is deleted, when that unit is beyond the last one it
  // counts as holding a 2D or cube-map texture (measured on Metal Chromium).
  const live = { id: 'live' };
  const gone = { id: 'gone' };
  const deleted = [];
  const gl = { deleteTexture: texture => deleted.push(texture) };
  deleteTextureTracked(gl, gone);
  deleteTextureTracked(gl, null);
  assert.deepEqual(deleted, [gone]);
  assert.equal(restorableTexture(gone), null);
  assert.equal(restorableTexture(live), live);
  assert.equal(restorableTexture(null), null);
});

test('objects deleted by method name go through the same owners', () => {
  const program = { id: 'program' };
  const texture = { id: 'texture' };
  const buffer = { id: 'buffer' };
  const calls = [];
  const gl = {
    CURRENT_PROGRAM: 0x8b8d,
    getParameter: () => program,
    useProgram: value => calls.push(['useProgram', value]),
    deleteProgram: value => calls.push(['deleteProgram', value]),
    deleteTexture: value => calls.push(['deleteTexture', value]),
    deleteBuffer: value => calls.push(['deleteBuffer', value]),
  };
  deleteGlObject(gl, 'deleteProgram', program);
  deleteGlObject(gl, 'deleteTexture', texture);
  deleteGlObject(gl, 'deleteBuffer', buffer);
  assert.deepEqual(calls, [
    ['useProgram', null],
    ['deleteProgram', program],
    ['deleteTexture', texture],
    ['deleteBuffer', buffer],
  ]);
  assert.equal(restorableTexture(texture), null);
});

test('renderers delete programs and textures only through the helpers', () => {
  const root = fileURLToPath(new URL('../assets/js/rendering/', import.meta.url));
  const files = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.js')) files.push(full);
    }
  };
  walk(root);
  walk(fileURLToPath(new URL('../assets/js/app/ui/modules/figure-export/', import.meta.url)));
  const direct = [];
  for (const file of files) {
    const relative = relativePath(root, file);
    // gl-utils owns both deletions.
    if (relative === 'gl-utils.js') continue;
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\bgl\.delete(?:Program|Texture)\(/g)) {
      const line = source.slice(0, match.index).split('\n').length;
      direct.push(`${relative}:${line}`);
    }
  }
  assert.deepEqual(direct, []);
});
