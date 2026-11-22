/**
 * A script a helper runs in every document of a context before the page's
 * own (`addInitScript`), run once where it acts.
 *
 * A window a page opens on its own site (a sign-in popup) keeps the window
 * object of the empty document it starts on: HTML reuses it for the first
 * document of the same origin. WebKit runs a context's init scripts for both
 * of those documents, so a script runs twice on one window. One that wraps a
 * prototype would then wrap its own wrapper (a lost context counted twice, a
 * download recorded twice), one that listens on the window would hear each
 * event twice, and one that defines a read-only property would throw on the
 * second definition, failing the page with an error of the test's own.
 *
 * So each such script runs once in its place, marked by a name there: once a
 * window for what lives on the window (its prototypes, its listeners), and
 * once a document for what is the document's (an observer of it, a listener
 * on it). A second run in the same place changes nothing; a new document in
 * a kept window gets the document's part afresh. The mark holds what the
 * script returned (`true` when it returned nothing): a record a reader finds
 * by the same name.
 *
 * @module tests/browser/helpers/init-scripts
 */

/**
 * Run `script(arg)` in every document `target` opens from now on, once a
 * window (`per: 'window'`) or once a document (`per: 'document'`), marked
 * by `name` on that window or document.
 *
 * @param {import('@playwright/test').BrowserContext|import('@playwright/test').Page} target
 * @param {string} name - the mark: a property no page of the app defines
 * @param {(arg: any) => unknown} script - serialized by its text, as `addInitScript` does: it may use only its argument
 * @param {{per?: 'window'|'document', arg?: unknown}} [options] - `arg`: JSON
 */
export function addInitScriptOnce(target, name, script, { per = 'window', arg } = {}) {
  if (per !== 'window' && per !== 'document') throw new TypeError(`An init script runs once a window or once a document, not once a ${per}.`);
  if (typeof script !== 'function') throw new TypeError('An init script is a function, sent by its text.');
  const content = `(() => {
  const place = ${per};
  const name = ${JSON.stringify(name)};
  if (Object.hasOwn(place, name)) return;
  const made = (${script})(${arg === undefined ? '' : JSON.stringify(arg)});
  Object.defineProperty(place, name, { value: made === undefined ? true : made });
})();`;
  return target.addInitScript({ content });
}
