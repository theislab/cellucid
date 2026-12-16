/**
 * Console errors that Playwright's own Firefox instrumentation raises, kept
 * from every `console` listener of a spec.
 *
 * Playwright's Firefox (juggler) loads its runtime into each worker a page
 * starts (`chrome://juggler/content/content/WorkerMain.js`, its first line
 * `loadSubScript('chrome://juggler/content/content/Runtime.js')`). A page
 * that reloads or leaves while a worker is still starting tears that worker
 * down mid-load, and the aborted load is reported as a console error of the
 * page: `NS_BINDING_ABORTED` from `chrome://juggler/...`. No code of the page
 * ran; a person's Firefox has no juggler and never says it. A spec that
 * fails on any console error of the page would fail on the run's
 * instrumentation instead of on the application.
 *
 * The filter is on where the message comes from, never on its words: a
 * message whose source is a `chrome://juggler/` script, or whose text names
 * one as its file, is the instrumentation's. Every other console message,
 * including every error of the application and of the browser about the
 * page, reaches the listeners as before.
 *
 * It is installed once a run, on the listener methods of the class every
 * Playwright page and context emits `console` from, so every listener of
 * every spec, its helpers and the fixture's own watchers is covered, through
 * whichever context or page it was added on.
 */

const JUGGLER = 'chrome://juggler/';

/**
 * Whether a console message is Playwright's Firefox instrumentation's own.
 *
 * @param {import('@playwright/test').ConsoleMessage} message
 * @returns {boolean}
 */
export function isAutomationConsoleMessage(message) {
  let url = '';
  try {
    url = message.location()?.url ?? '';
  } catch {
    url = '';
  }
  if (url.startsWith(JUGGLER)) return true;
  return /\{file: "chrome:\/\/juggler\//.test(message.text());
}

/** The emitter prototypes patched already. */
const patched = new WeakSet();
/** Marks a listener that filters already. */
const FILTERS = Symbol('filters the instrumentation');

/**
 * The listener actually registered for a spec's `console` listener. It
 * carries the spec's listener as `listener`, the property the emitter matches
 * on removal (as it does for a `once` wrapper), so `off` with the spec's own
 * listener removes it.
 */
function filtered(listener) {
  const wrapper = function automationConsoleFilter(message, ...rest) {
    if (isAutomationConsoleMessage(message)) return undefined;
    return listener.call(this, message, ...rest);
  };
  wrapper.listener = listener.listener ?? listener;
  wrapper[FILTERS] = true;
  return wrapper;
}

/** Whether `listener` filters already: a filter, or `once`'s wrapper of one. */
function filtersAlready(listener) {
  return listener[FILTERS] === true || listener.listener?.[FILTERS] === true;
}

/**
 * Keep the instrumentation's console messages from every `console` listener
 * added through `emitter`'s class (a page or a context: both inherit the same
 * listener methods). `once` wraps the spec's listener in the filter first and
 * then adds its own wrapper through `on`, which leaves it as it is, so the
 * wrapper still removes itself once it has run.
 *
 * @param {object} emitter - A Playwright `BrowserContext` or `Page`
 */
export function hideAutomationConsole(emitter) {
  let owner = Object.getPrototypeOf(emitter);
  while (owner !== null && !Object.prototype.hasOwnProperty.call(owner, 'on')) owner = Object.getPrototypeOf(owner);
  if (owner === null || patched.has(owner)) return;
  patched.add(owner);
  for (const name of ['on', 'addListener', 'prependListener', 'once', 'prependOnceListener']) {
    const original = owner[name];
    if (typeof original !== 'function') continue;
    owner[name] = function (event, listener, ...rest) {
      const wrap = event === 'console' && typeof listener === 'function' && !filtersAlready(listener);
      return original.call(this, event, wrap ? filtered(listener) : listener, ...rest);
    };
  }
}
