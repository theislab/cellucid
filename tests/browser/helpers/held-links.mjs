/**
 * The GPU's program links, held until a spec lets them go.
 *
 * What a page does while the GPU links a program (the smoke cloud's noise:
 * the cells stay drawn meanwhile) lasts from nothing to seconds, by the GPU
 * and the engine. Held, it lasts until the spec has read it, on every one:
 * the page asks with KHR_parallel_shader_compile whether a link is complete
 * (`linkIsSettled`, `rendering/gl-utils.js`), and the answer is not yet.
 * Where the browser offers no such extension the stand-in answers for it.
 *
 * @module tests/browser/helpers/held-links
 */

const PARALLEL_COMPILE = 'KHR_parallel_shader_compile';
const COMPLETION_STATUS_KHR = 0x91B1;
const STAND_IN = Object.freeze({
  COMPLETION_STATUS_KHR,
  MAX_SHADER_COMPILER_THREADS_KHR: 0x91B0,
  maxShaderCompilerThreadsKHR() {},
});

/**
 * In the page: from now on no link is complete, in any WebGL2 context of it.
 * `release()`: every link asked about is complete (reading its status then
 * waits for the GPU's own link, so nothing is used before it is there).
 * `restore()`: the browser answers again.
 *
 * @returns {{ release: () => void, restore: () => void }}
 */
export function holdProgramLinks() {
  const prototype = WebGL2RenderingContext.prototype;
  const { getExtension, getProgramParameter } = prototype;
  let complete = false;
  prototype.getExtension = function getExtensionWithHeldLinks(name) {
    return name === PARALLEL_COMPILE ? STAND_IN : getExtension.call(this, name);
  };
  prototype.getProgramParameter = function getProgramParameterWithHeldLinks(program, name) {
    return name === COMPLETION_STATUS_KHR ? complete : getProgramParameter.call(this, program, name);
  };
  return {
    release() { complete = true; },
    restore() { Object.assign(prototype, { getExtension, getProgramParameter }); },
  };
}
