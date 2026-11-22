/**
 * A browser context and its pages as Playwright drives them, for the
 * contracts of the browser specs' init scripts (`tests/browser/helpers/`):
 * each script and each read is sent as text into a document of its own (a
 * `vm` context with the page's globals), its results come back as JSON, and
 * a window can be kept for a second document, as HTML keeps the window of a
 * popup's empty first document for the page of the same origin it then
 * shows (WebKit runs a context's init scripts for both).
 *
 * The document is the caller's stand-in DOM: `newDocument(window)` makes
 * one, with what it needs to deliver mutation records as a browser does.
 */
import vm from 'node:vm';

/**
 * A context: its init scripts, in the order added, and its events.
 */
export function standInContext() {
  const listeners = new Map();
  const context = {
    initScripts: [],
    pages: () => [],
    on(event, listener) { listeners.set(event, listener); },
    /** As Playwright: a function with its argument, or `{content}`. */
    async addInitScript(script, arg) { context.initScripts.push({ script, arg }); },
    emit: (event, value) => listeners.get(event)(value),
  };
  return context;
}

/** The text a browser runs for an init script, as Playwright sends it. */
function scriptText({ script, arg }) {
  if (typeof script === 'function') return `(${script})(${arg === undefined ? '' : JSON.stringify(arg)})`;
  return script.content;
}

/**
 * A page of `context` at `url`.
 *
 * @param {string} url
 * @param {ReturnType<typeof standInContext>} context
 * @param {{globals?: object, newDocument: (window: object) => object}} options - `globals`: what each window
 *   has besides `window` and `document` (its constructors); `newDocument(window)`: a document in that window
 */
export function standInPage(url, context, { globals = {}, newDocument }) {
  let window = null;
  const page = {
    closed: false,
    url: () => url,
    isClosed: () => page.closed,
    /** The window now: its globals, `window` and `document` among them. */
    window: () => window,
    /** A navigation: a new window and its document, with the context's init scripts run in it first. */
    open() {
      window = vm.createContext({ ...globals });
      window.window = window;
      return page.nextDocument();
    },
    /** The window kept for a new document (a popup's page after its empty one): the init scripts run again in it. */
    nextDocument() {
      window.document = newDocument(window);
      page.runInitScripts();
      return window.document;
    },
    /** The context's init scripts, run (again) in the document shown. */
    runInitScripts() {
      for (const entry of context.initScripts) vm.runInContext(scriptText(entry), window);
    },
    async evaluate(fn, arg) {
      const result = vm.runInContext(`(${fn})(${JSON.stringify(arg) ?? 'undefined'})`, window);
      const settled = await result;
      return settled === undefined ? undefined : JSON.parse(JSON.stringify(settled));
    },
    async waitForFunction(fn, arg) {
      for (;;) {
        const value = await page.evaluate(fn, arg);
        if (value !== null && value !== undefined && value !== false) return { jsonValue: async () => value };
        await new Promise(resolve => setImmediate(resolve));
      }
    },
  };
  return page;
}
