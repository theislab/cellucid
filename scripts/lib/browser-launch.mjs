/**
 * One browser launch for every measuring script (`render-scenarios.mjs`,
 * `benchmark-*.mjs`, `efficiency-floor/*`): the machine's GPU, and the WebGL
 * renderer each run drew with, recorded and checked.
 *
 * A software rasterizer (SwiftShader, llvmpipe) draws every frame on the CPU:
 * a frame of millions of points then costs seconds, and a synchronous GL call
 * (a frame-cost measurement, a read-back) holds the main thread for it, so a
 * timing taken on one measures the rasterizer, not the app. Chromium starts
 * on the GPU (ANGLE over Metal on macOS; over EGL on Linux, where the run
 * says the machine has one), Firefox with WebGL forced on;
 * `requireHardwareRenderer` refuses a run that still lands on a software
 * renderer unless the run asked for one (`--software-gl`: a machine without
 * a GPU, a check of drawing alone, never a timing).
 *
 * @module scripts/lib/browser-launch
 */

import { classifyRasterizer } from '../../assets/js/rendering/renderer-identity.js';
import { ContractError } from '../../assets/js/utils/errors.js';

/**
 * Whether the command line asks for a software renderer (`--software-gl`).
 *
 * @param {string[]} [argv]
 * @returns {boolean}
 */
export function softwareGlRequested(argv = process.argv) {
  return argv.includes('--software-gl');
}

/**
 * What the run says the machine draws WebGL with (`CELLUCID_BROWSER_GL`):
 * unset, or `hardware` (a GPU Chromium can reach), which a Linux machine has
 * to say (`angleOnTheGpu`). `playwright.config.mjs` reads the same.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {''|'hardware'}
 */
export function browserGl(env = process.env) {
  const value = env.CELLUCID_BROWSER_GL ?? '';
  if (value !== '' && value !== 'hardware') {
    throw Object.assign(new Error(`CELLUCID_BROWSER_GL is "hardware" or unset, not "${value}".`), { code: 'browser-gl-setting' });
  }
  return value;
}

/**
 * The ANGLE backend that reaches the machine's GPU from Playwright's headless
 * Chromium, which otherwise draws with SwiftShader whatever else it is told.
 * On macOS, Metal. On Linux, OpenGL ES over EGL, which needs no display
 * server (a GPU node of a cluster has none), and only when the run says the
 * machine has a GPU: without one, EGL is Mesa's llvmpipe, which Chromium then
 * composites the page on too, far slower than SwiftShader (developer doc 38,
 * engines and renderers).
 *
 * @param {string} platform
 * @param {boolean} hardwareGl
 * @returns {string[]}
 */
function angleOnTheGpu(platform, hardwareGl) {
  if (platform === 'darwin') return ['--use-angle=metal'];
  if (platform === 'linux' && hardwareGl) return ['--use-gl=angle', '--use-angle=gl-egl'];
  return [];
}

/**
 * Playwright launch options for `engine` on the machine's GPU (or, with
 * `softwareGl`, Chromium's SwiftShader).
 *
 * @param {'chromium'|'firefox'|'webkit'} engine
 * @param {{args?: string[], headless?: boolean, softwareGl?: boolean, hardwareGl?: boolean}} [options]
 *   `args`: more Chromium switches (a debugging port, certificate errors);
 *   `hardwareGl`: the machine has a GPU (`CELLUCID_BROWSER_GL=hardware`)
 * @returns {object}
 */
export function browserLaunchOptions(engine, {
  args = [], headless = true, softwareGl = softwareGlRequested(), hardwareGl = browserGl() === 'hardware',
} = {}) {
  if (engine === 'chromium') {
    const gpu = softwareGl
      ? ['--enable-unsafe-swiftshader']
      : ['--enable-gpu', '--ignore-gpu-blocklist', ...angleOnTheGpu(process.platform, hardwareGl)];
    return { headless, args: [...gpu, '--enable-precise-memory-info', ...args] };
  }
  if (engine === 'firefox') {
    return {
      headless,
      firefoxUserPrefs: {
        'webgl.disabled': false,
        'webgl.enable-webgl2': true,
        'webgl.forbid-software': false,
        'webgl.force-enabled': true,
        // The renderer named as it is, not as a family: a software renderer
        // is told by its name (`rendering/renderer-identity.js`).
        'webgl.sanitize-unmasked-renderer': false,
      },
    };
  }
  if (engine === 'webkit') return { headless };
  throw new ContractError('browser-engine-unknown', `Unknown browser engine "${engine}".`);
}

/**
 * The WebGL renderer `page` draws with (`WEBGL_debug_renderer_info`'s
 * unmasked renderer), classified by the app's own rule
 * (`renderer-identity.js`, `classifyRasterizer`). Throws when WebGL 2 is
 * missing, or when the rasterizer is software or cannot be identified (on
 * Linux every WebKit: it names each renderer `Apple GPU`) and `softwareGl` is
 * not set: a run records this string with its results.
 *
 * @param {import('playwright').Page|import('playwright').Frame} page
 * @param {{softwareGl?: boolean}} [options]
 * @returns {Promise<string>}
 */
export async function requireHardwareRenderer(page, { softwareGl = softwareGlRequested() } = {}) {
  const identity = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return null;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const read = parameter => {
      const value = gl.getParameter(parameter);
      return typeof value === 'string' && value.length > 0 ? value : null;
    };
    const record = {
      unmaskedRenderer: info ? read(info.UNMASKED_RENDERER_WEBGL) : null,
      unmaskedVendor: info ? read(info.UNMASKED_VENDOR_WEBGL) : null,
      maskedRenderer: read(gl.RENDERER),
      platform: navigator.platform || null,
    };
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return record;
  });
  if (identity === null) throw Object.assign(new Error('This browser has no WebGL 2: the run would not draw.'), { code: 'browser-no-webgl2' });
  const classification = classifyRasterizer(identity);
  if (!softwareGl && classification.kind !== 'hardware') {
    throw Object.assign(new Error(
      `${classification.reason} A timing on it would not be the app's: run on a machine with a GPU ` +
      '(on Linux, say so: CELLUCID_BROWSER_GL=hardware), or pass --software-gl for a run that times nothing.'
    ), { code: 'browser-software-rasterizer' });
  }
  return identity.unmaskedRenderer ?? identity.maskedRenderer ?? 'unknown';
}
