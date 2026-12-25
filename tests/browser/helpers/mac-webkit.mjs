/**
 * Playwright's WebKit on Linux behaves as Safari on a Mac does, and its Firefox
 * as Firefox there, wherever the two are known to differ and one can stand in
 * for the other. A spec or a change of the app that fails on every Mac then
 * fails here, before the push that would send it there.
 *
 * Every page of a `webkit` run on Linux gets it through the `test` fixture
 * (`helpers/test.mjs`), so no spec knows of it; on a Mac nothing is added:
 *
 * - the focus: who has it after a press or a Tab (`focus-as-on-a-mac.mjs`);
 * - `EVERY_RUN`: what a Mac does to the letter, and what costs no time;
 * - `COARSER`: what stands in for a Mac only roughly, or takes from a run what
 *   Linux alone can test. Asked for with `CELLUCID_BROWSER_LIKE=mac`:
 *
 *   CELLUCID_BROWSER_LIKE=mac npm run test:browser -- --project=webkit <specs>
 *
 * `CELLUCID_BROWSER_LIKE=mac:links,division` takes the parts named and no
 * other, which tells which of them a red comes from.
 *
 * Each part says what a Mac does and how it is stood in for here. What a Mac's
 * WebKit does is read from WebKit's own source, where `PLATFORM(COCOA)` and
 * `PLATFORM(GTK) || PLATFORM(WPE)` part (Firefox's, from `gfxMacFont`), or from
 * what a hosted Mac answered.
 * A difference with no part here is one Linux cannot show; developer doc 38
 * ("What a Mac's browsers do otherwise") lists those with their reason.
 *
 * Every page of a `firefox` run on Linux has `FIREFOX_ALONE`: the box a Mac's
 * Firefox gives of a text. Chromium keeps Linux's ways. Asked for, both take
 * `meta`: the keys of a Mac, and the name of one in the user agent. On a Mac
 * and on Linux alike, what the page is told of its system fits the key that
 * `ControlOrMeta` presses (`onItsSystem`, from `playwright.config.mjs`).
 *
 * The parts act on a page, a popup and a frame, before any script of theirs. A
 * worker is reached by the letters alone: no init script runs in one.
 *
 * @module tests/browser/helpers/mac-webkit
 */

import { fileURLToPath } from 'node:url';

import { focusAsOnAMac } from './focus-as-on-a-mac.mjs';
import { addInitScriptOnce } from './init-scripts.mjs';

const EVERY_RUN = Object.freeze(['meta', 'control-click', 'select', 'links', 'cancelled']);
const COARSER = Object.freeze(['division', 'gradient', 'letters', 'storage']);
/** What a Mac's Firefox alone does, in every run of it. */
const FIREFOX_ALONE = Object.freeze(['text-boxes']);
/** What of WebKit's parts Chromium and Firefox take, where the run asks. */
const IN_EVERY_ENGINE = Object.freeze(['meta']);

/**
 * The parts this run stands in for in `browserName`. The one place
 * `CELLUCID_BROWSER_LIKE` is read.
 *
 * @param {string} browserName
 * @returns {ReadonlyArray<string>}
 */
export function macParts(browserName) {
  const asked = process.env.CELLUCID_BROWSER_LIKE ?? '';
  const onLinux = process.platform === 'linux';
  if (asked === '') return onLinux ? ({ webkit: EVERY_RUN, firefox: FIREFOX_ALONE })[browserName] ?? [] : [];
  const all = [...EVERY_RUN, ...COARSER, ...FIREFOX_ALONE];
  const parts = asked === 'mac' ? all : (/^mac:(.+)$/.exec(asked)?.[1] ?? '').split(',');
  if (parts.some(part => !all.includes(part))) throw new Error(`CELLUCID_BROWSER_LIKE is "mac", or "mac:" and some of ${all.join(',')}, not "${asked}".`);
  if (!onLinux) throw new Error('CELLUCID_BROWSER_LIKE=mac stands in for a Mac on Linux only.');
  if (browserName === 'webkit') return parts.filter(part => !FIREFOX_ALONE.includes(part));
  return parts.filter(part => IN_EVERY_ENGINE.includes(part) || (browserName === 'firefox' && FIREFOX_ALONE.includes(part)));
}

/** How a browser on a Mac names its system in the user agent. */
const MAC_IN_USER_AGENT = Object.freeze({ chromium: 'Macintosh; Intel Mac OS X 10_15_7', firefox: 'Macintosh; Intel Mac OS X 10.15' });

/**
 * A desktop device of Playwright's list that names a Mac where the run presses
 * a Mac's keys. The list's Chrome and Firefox name Windows on every system, and
 * Chromium tells the page the system its user agent names
 * (`navigator.userAgentData`): on a Mac the page then waits for Ctrl, while
 * `ControlOrMeta` presses ⌘.
 *
 * @template {{ userAgent: string }} Device
 * @param {Device} device
 * @param {'chromium' | 'firefox'} browserName
 * @param {string} [system] - As `process.platform` names it
 * @returns {Device}
 */
export function onItsSystem(device, browserName, system = process.platform) {
  if (system !== 'darwin' && !macParts(browserName).includes('meta')) return device;
  return { ...device, userAgent: device.userAgent.replace('Windows NT 10.0; Win64; x64', MAC_IN_USER_AGENT[browserName]) };
}

/**
 * What a WebKit of this run is started with besides its own environment.
 *
 * `letters`: macOS draws every letter thicker than its outline, at the width it
 * has. What tells a letter from a mark by its ink (a small "e", whose holes
 * close, from a dot) sees it.
 *
 * @returns {Record<string, string>}
 */
export function macWebkitEnvironment() {
  return macParts('webkit').includes('letters') ? { FONTCONFIG_FILE: fileURLToPath(new URL('./mac-fonts.conf', import.meta.url)) } : {};
}

/**
 * Every page `context` opens from now on behaves as on a Mac, as far as this
 * run stands in for one in `browserName`.
 * Before the page's other init scripts: its listeners are the first of the
 * window.
 *
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string} browserName
 */
export async function behaveAsOnAMac(context, browserName) {
  await focusAsOnAMac(context, browserName);
  const parts = macParts(browserName);
  if (parts.length === 0) return;
  await addInitScriptOnce(context, '__cellucidLikeMac', standInForAMac, { arg: { parts, browserName } });
  if (parts.includes('meta')) context.on('page', pressMetaOnAMac);
  if (parts.includes('cancelled')) context.on('requestfailed', nameCancelledAsOnAMac);
}

/** Prototypes of Playwright's client already changed below. */
const changed = new WeakSet();

/** Give `prototype`'s methods the arguments `change` makes of theirs, once. */
function changeArguments(prototype, names, change) {
  if (changed.has(prototype)) return;
  changed.add(prototype);
  for (const name of names) {
    const method = prototype[name];
    prototype[name] = function (...given) { return method.apply(this, change(given)); };
  }
}

/**
 * `meta`, the runner's half: `ControlOrMeta` is ⌘ on a Mac. Pressed here as the
 * right Control key, which no spec names: the page sees ⌘ (its half, below),
 * and the browser on Linux does what its own Ctrl shortcuts do in a text field,
 * as a Mac does ⌘'s.
 *
 * @param {import('@playwright/test').Page} page
 */
function pressMetaOnAMac(page) {
  const key = given => given.map(each => (typeof each === 'string' ? each.replace(/^ControlOrMeta(?=\+|$)/, 'ControlRight') : each));
  changeArguments(Object.getPrototypeOf(page.keyboard), ['press', 'down', 'up'], key);
  // A locator's and a page's press go through their frame's, whose selector comes first.
  changeArguments(Object.getPrototypeOf(page.mainFrame()), ['press'], ([selector, ...rest]) => [selector, ...key(rest)]);
}

/**
 * `cancelled`: a request the page itself stopped fails with "cancelled" on a
 * Mac, with "Load request cancelled" on Linux.
 *
 * @param {import('@playwright/test').Request} request
 */
function nameCancelledAsOnAMac(request) {
  const prototype = Object.getPrototypeOf(request);
  if (changed.has(prototype)) return;
  changed.add(prototype);
  const { failure } = prototype;
  prototype.failure = function () {
    const failed = failure.call(this);
    return failed?.errorText === 'Load request cancelled' ? { ...failed, errorText: 'cancelled' } : failed;
  };
}

/**
 * The page's half of every part, run once a window before any script of the
 * page. It names nothing outside itself: Playwright sends its text.
 *
 * @param {{ parts: ReadonlyArray<string>, browserName: string }} run
 */
function standInForAMac({ parts, browserName }) {
  const has = part => parts.includes(part);

  /**
   * `select`: an arrow on a select opens its menu and chooses nothing
   * (`HTMLSelectElement::platformHandleKeydownEvent`); on Linux it chooses the
   * next option.
   */
  const arrowsOpenASelect = () => {
    addEventListener('keydown', event => {
      if (!event.isTrusted || !/^(?:Arrow|Page|Home$|End$)/.test(event.key)) return;
      if (event.target instanceof HTMLSelectElement && !event.target.multiple && event.target.size <= 1) {
        // The last listener of the window: the page's own act before the select would.
        const atLast = last => {
          removeEventListener('keydown', atLast);
          if (last === event) last.preventDefault();
        };
        addEventListener('keydown', atLast);
      }
    }, true);
  };

  /**
   * `meta`: the page is told it runs on a Mac (`navigator.platform`) and that
   * ⌘ is held while the runner holds the right Control key. WebKit names every
   * renderer "Apple GPU", which on a Mac says that hardware draws
   * (`rendering/renderer-identity.js`): here a processor does, so the page gets
   * no name for it.
   */
  const controlIsMeta = () => {
    Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
    const UNMASKED = new Set([0x9245, 0x9246]);
    for (const { prototype } of browserName === 'webkit' ? [WebGLRenderingContext, WebGL2RenderingContext] : []) {
      const { getParameter } = prototype;
      prototype.getParameter = function (name) { return UNMASKED.has(name) ? null : getParameter.call(this, name); };
    }
    let held = false;
    const own = (prototype, name) => Object.getOwnPropertyDescriptor(prototype, name).get;
    const code = own(KeyboardEvent.prototype, 'code');
    const isHeld = event => event.isTrusted && code.call(event) === 'ControlRight';
    addEventListener('keydown', event => { if (isHeld(event)) held = true; }, true);
    addEventListener('keyup', event => { if (isHeld(event)) held = false; }, true);
    const read = (prototype, name, as) => {
      const native = own(prototype, name);
      Object.defineProperty(prototype, name, { configurable: true, get() { return as(this, native.call(this)); } });
    };
    for (const { prototype } of [KeyboardEvent, MouseEvent]) {
      read(prototype, 'ctrlKey', (event, native) => native && !(held && event.isTrusted));
      read(prototype, 'metaKey', (event, native) => native || (held && event.isTrusted));
      const { getModifierState } = prototype;
      prototype.getModifierState = function (name) {
        if (name === 'Control') return this.ctrlKey;
        return name === 'Meta' ? this.metaKey : getModifierState.call(this, name);
      };
    }
    read(KeyboardEvent.prototype, 'key', (event, native) => (isHeld(event) ? 'Meta' : native));
    read(KeyboardEvent.prototype, 'code', (event, native) => (isHeld(event) ? 'MetaRight' : native));
  };

  /**
   * `control-click`: a click with Control held asks for the context menu and
   * is no click (`EventHandler::handleMouseReleaseEvent`).
   */
  const controlClickAsksForTheMenu = () => {
    const isOne = event => event.isTrusted && event.button === 0 && event.ctrlKey;
    addEventListener('mousedown', event => {
      if (!isOne(event)) return;
      const { target, clientX, clientY, screenX, screenY } = event;
      setTimeout(() => target.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, composed: true, view: window, ctrlKey: true, clientX, clientY, screenX, screenY,
      })), 0);
    }, true);
    addEventListener('click', event => {
      if (!isOne(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  };

  /**
   * `links`: the GPU links a shader program for some frames, and
   * KHR_parallel_shader_compile says so until it is done; a software renderer
   * has linked it before anyone asks. Reading the link's own status waits for
   * it, so it is done then. Whoever asks without letting a frame pass finds it
   * done by the clock, as the GPU's own process goes on meanwhile.
   */
  const programsLinkLate = () => {
    const COMPLETION_STATUS_KHR = 0x91B1;
    const FRAMES = 6;
    const LONGEST_MS = 250;
    const { prototype } = WebGL2RenderingContext;
    const { linkProgram, getProgramParameter } = prototype;
    // The browser's own: a spec may hold the page's frames and clock.
    const nextFrame = requestAnimationFrame.bind(window);
    const now = performance.now.bind(performance);
    /** When each program still linking was asked for. */
    const linking = new WeakMap();
    prototype.linkProgram = function (program) {
      linkProgram.call(this, program);
      if (!(program instanceof WebGLProgram)) return;
      linking.set(program, now());
      let left = FRAMES;
      const count = () => {
        left -= 1;
        if (left === 0) linking.delete(program);
        else nextFrame(count);
      };
      nextFrame(count);
    };
    prototype.getProgramParameter = function (program, name) {
      if (name === this.LINK_STATUS) linking.delete(program);
      if (name === COMPLETION_STATUS_KHR && now() - linking.get(program) < LONGEST_MS && !this.isContextLost()) return false;
      return getProgramParameter.call(this, program, name);
    };
  };

  /**
   * `division`: the GPU divides by multiplying with a reciprocal that can be
   * one unit in its last place off, but for a power of two: 36 / 18 is a trace
   * over 2, as a size, a limit and a step may be. Every division of a shader by
   * something other than a number written there is by a divisor one unit in its
   * last place nearer to zero; whole numbers divide as ever.
   */
  const shadersDivideByAReciprocal = () => {
    const { prototype } = WebGL2RenderingContext;
    const { shaderSource, getShaderSource } = prototype;
    /** The text a page wrote, by the text compiled for it. */
    const written = new Map();
    const DIVISOR = [
      'highp float macDivisor(highp float y) { highp uint bits = floatBitsToUint(y); return (bits & 0x7fffffu) == 0u || isinf(y) || isnan(y) ? y : uintBitsToFloat(bits - 1u); }',
      'highp vec2 macDivisor(highp vec2 y) { return vec2(macDivisor(y.x), macDivisor(y.y)); }',
      'highp vec3 macDivisor(highp vec3 y) { return vec3(macDivisor(y.xy), macDivisor(y.z)); }',
      'highp vec4 macDivisor(highp vec4 y) { return vec4(macDivisor(y.xy), macDivisor(y.zw)); }',
      ...['int', 'ivec2', 'ivec3', 'ivec4', 'uint', 'uvec2', 'uvec3', 'uvec4'].map(type => `highp ${type} macDivisor(highp ${type} y) { return y; }`),
    ].join(' ');

    /** The end of the bracket that opens at `from`. */
    const closing = (text, from) => {
      let depth = 0;
      for (let at = from; at < text.length; at++) {
        if ('(['.includes(text[at])) depth += 1;
        else if (')]'.includes(text[at])) depth -= 1;
        if (depth === 0) return at + 1;
      }
      return text.length;
    };

    /** What is divided by, from `from` on: a name or a bracket, with its calls, indices and members; '' for a number written there. */
    const divisorAt = (text, from) => {
      let at = from + /^\s*/.exec(text.slice(from))[0].length;
      const name = /^[A-Za-z_]\w*/.exec(text.slice(at))?.[0] ?? '';
      if (name === '' && text[at] !== '(') return '';
      at = name === '' ? closing(text, at) : at + name.length;
      for (;;) {
        const member = /^\.[A-Za-z]\w*/.exec(text.slice(at))?.[0];
        if (member !== undefined) at += member.length;
        else if ('(['.includes(text[at] ?? ' ')) at = closing(text, at);
        else return text.slice(from, at);
      }
    };

    const divided = piece => {
      let made = '';
      let at = 0;
      for (let slash = piece.indexOf('/'); slash !== -1; slash = piece.indexOf('/', at)) {
        const divisor = divisorAt(piece, slash + 1);
        made += `${piece.slice(at, slash)}/${divisor === '' ? '' : `macDivisor(${divided(divisor)})`}`;
        at = slash + 1 + divisor.length;
      }
      return made + piece.slice(at);
    };

    /** How many lines come before anything else of a shader may: its version and each extension it asks for, with the `#if` around one. */
    const headOf = lines => {
      let head = 0;
      let conditions = 0;
      let asks = false;
      for (const [at, line] of lines.entries()) {
        const directive = /^\s*#\s*(\w+)/.exec(line)?.[1] ?? '';
        if (directive.startsWith('if')) conditions += 1;
        else if (directive === 'endif') conditions -= 1;
        else if (directive === 'version' || directive === 'extension') asks = true;
        if (!asks || conditions > 0) continue;
        head = at + 1;
        asks = false;
      }
      return head;
    };

    const asOnAMac = source => {
      if (!source.startsWith('#version 300 es')) return source;
      const lines = source.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, comment => comment.replace(/[^\n]/g, ' ')).split('\n');
      const head = headOf(lines);
      // The compiler folds a constant, which calls no function.
      const statements = lines.slice(head).join('\n').split(/(?<=[;{}])|(?=^\s*#)|(?<=^\s*#.*$)/m);
      const compiled = statements.map(each => (/^\s*(?:#|const\b)/.test(each) ? each : divided(each))).join('');
      // On a line of its own, for a directive has to begin its line; the shader's lines keep their numbers.
      return [...lines.slice(0, head), DIVISOR, `#line ${head + 1}`, compiled].join('\n');
    };

    prototype.shaderSource = function (shader, source) {
      const compiled = asOnAMac(String(source));
      written.set(compiled, String(source));
      shaderSource.call(this, shader, compiled);
    };
    prototype.getShaderSource = function (shader) {
      const compiled = getShaderSource.call(this, shader);
      return written.get(compiled) ?? compiled;
    };
  };

  /**
   * `gradient`: a canvas gradient is rounded unevenly: a color one off here and
   * there, an opaque fill 254 in places, and not the same twice.
   */
  const gradientsRoundUnevenly = () => {
    let turn = 0;
    for (const { prototype } of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) {
      const { fillRect } = prototype;
      prototype.fillRect = function (x, y, width, height) {
        fillRect.call(this, x, y, width, height);
        if (!(this.fillStyle instanceof CanvasGradient)) return;
        const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([left, top]) => this.getTransform().transformPoint({ x: left, y: top }));
        const [xs, ys] = [corners.map(corner => corner.x), corners.map(corner => corner.y)];
        // The whole pixels of it: those of its rim mix with what is beside them.
        const [left, top] = [Math.max(0, Math.ceil(Math.min(...xs))), Math.max(0, Math.ceil(Math.min(...ys)))];
        const [right, bottom] = [Math.min(this.canvas.width, Math.floor(Math.max(...xs))), Math.min(this.canvas.height, Math.floor(Math.max(...ys)))];
        if (right <= left || bottom <= top) return;
        const image = this.getImageData(left, top, right - left, bottom - top);
        turn += 1;
        for (let pixel = turn % 7; pixel < image.data.length / 4; pixel += 7) {
          const at = pixel * 4;
          if (image.data[at + 3] === 255) image.data[at + 3] = 254;
          image.data[at + pixel % 3] += image.data[at + pixel % 3] < 128 ? 1 : -1;
        }
        this.putImageData(image, left, top);
      };
    }
  };

  /**
   * `storage`: a site is given a share of the disk, tens of gigabytes, where
   * Linux's WebKit gives 1 GB: no test can fill it. Only what the browser says
   * of it is stood in for; what it stores ends at 1 GB as before.
   */
  const storageIsAShareOfTheDisk = () => {
    if (typeof StorageManager === 'undefined') return;
    const { estimate } = StorageManager.prototype;
    StorageManager.prototype.estimate = async function () {
      return { ...await estimate.call(this), quota: 77e9 };
    };
  };

  /**
   * `text-boxes`: the client rectangle of an SVG text reaches further past its
   * letters, left and right, by two pixels of the screen: a Mac's fonts add one
   * for the smoothing of an edge (`gfxMacFont::Measure`), and the rectangle
   * takes it twice, from the text's measure and from its frame's overflow
   * (`TextRenderedRun::GetRunUserSpaceRect`). Linux's own ends one pixel past
   * them. A group's is the one around what it holds.
   */
  const textBoxesReachFurther = () => {
    const native = Element.prototype.getBoundingClientRect;
    const reaching = text => {
      const rect = native.call(text);
      const by = rect.width > 0 ? 2 / devicePixelRatio : 0;
      return new DOMRect(rect.x - by, rect.y, rect.width + 2 * by, rect.height);
    };
    const around = (first, second) => {
      const [left, top] = [Math.min(first.left, second.left), Math.min(first.top, second.top)];
      return new DOMRect(left, top, Math.max(first.right, second.right) - left, Math.max(first.bottom, second.bottom) - top);
    };
    SVGTextElement.prototype.getBoundingClientRect = function () { return reaching(this); };
    SVGGElement.prototype.getBoundingClientRect = function () {
      return Array.from(this.querySelectorAll('text'), reaching).filter(({ width }) => width > 0).reduce(around, native.call(this));
    };
  };

  if (has('meta')) controlIsMeta();
  if (has('select')) arrowsOpenASelect();
  if (has('control-click')) controlClickAsksForTheMenu();
  if (has('links')) programsLinkLate();
  if (has('division')) shadersDivideByAReciprocal();
  if (has('gradient')) gradientsRoundUnevenly();
  if (has('storage')) storageIsAShareOfTheDisk();
  if (has('text-boxes')) textBoxesReachFurther();
}
