/**
 * A console message's words, the same in every engine: an error a page
 * passes to `console.error` (or `warn`, `info`, `log`, `debug`) reaches every
 * `console` listener of a spec, and the failure record of
 * `what-pages-said.mjs`, as its name, message, stack and causes.
 *
 * Playwright writes a message's `text()` from each argument's preview, which
 * each engine's protocol makes: Chromium's is an error's stack (its first
 * line the name and message); WebKit's is `Error: <message>`, with no frame;
 * Firefox's protocol sends no preview of an object at all, so the text reads
 * `JSHandle@object` and a failure's log hides what went wrong. No engine
 * says an error's `cause`. The argument's handle is gone by the time a failure is
 * reported, and a listener cannot wait to read it without missing what the
 * page said just before a test's check, so the words are made in the page,
 * as it calls the console: an error argument is passed on as one string of
 * its words; a call with no error in it is passed on unchanged.
 *
 * A message's location is then this script's frame, not the caller's;
 * nothing reads the location of a page's own call (`engine-console.mjs` and
 * `automation-console.mjs` read the engine's and Playwright's messages, which
 * no page function makes). A spec that wraps the console itself wraps this
 * one and still receives the page's own arguments. Workers take no init
 * script, so a worker's own `console.error` of an error reads as its engine
 * says it.
 *
 * @module tests/browser/helpers/console-words
 */

import { addInitScriptOnce } from './init-scripts.mjs';

/** Contexts whose windows say errors in full already. */
const said = new WeakSet();

/**
 * Pass every error argument of a window's console calls as its words, in
 * every window of `context` from now on. Once a context and once a window.
 *
 * @param {import('@playwright/test').BrowserContext} context
 */
export async function sayConsoleErrorsInFull(context) {
  if (said.has(context)) return;
  said.add(context);
  await addInitScriptOnce(context, '__cellucidSaysConsoleErrorsInFull', sayErrorsInFull);
}

/**
 * The window's side: each console method of the five a spec listens to is
 * wrapped once. An error is one of any realm (its tag), a `DOMException`
 * included; its words are its own line (`String(error)`), then its stack's
 * frames (V8 starts its stack with that line, SpiderMonkey and
 * JavaScriptCore give only the frames), then each cause in turn.
 */
function sayErrorsInFull() {
  const tagOf = value => Object.prototype.toString.call(value);
  const isError = value => value instanceof Error || tagOf(value) === '[object Error]' || tagOf(value) === '[object DOMException]';
  const lineOf = error => {
    try {
      return String(error);
    } catch {
      return `${error.name}: ${error.message}`;
    }
  };
  const wordsOf = error => {
    const said = [];
    const seen = new Set();
    for (let each = error; each !== undefined && !seen.has(each); each = isError(each) ? each.cause : undefined) {
      seen.add(each);
      if (!isError(each)) {
        said.push(`caused by: ${String(each)}`);
        break;
      }
      const line = lineOf(each);
      const stack = typeof each.stack === 'string' ? each.stack.trimEnd() : '';
      const words = stack === '' ? line : stack.startsWith(line) ? stack : `${line}\n${stack}`;
      said.push(said.length === 0 ? words : `caused by: ${words}`);
    }
    return said.join('\n');
  };
  for (const name of ['error', 'warn', 'info', 'log', 'debug']) {
    const method = console[name];
    if (typeof method !== 'function') continue;
    console[name] = function consoleSaysErrorsInFull(...args) {
      return Reflect.apply(method, this, args.some(isError) ? args.map(arg => (isError(arg) ? wordsOf(arg) : arg)) : args);
    };
  }
}
