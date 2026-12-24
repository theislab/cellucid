/**
 * A classic script of the page's head (`assets/js/...`, loaded by a plain
 * `<script src>`), run as the page runs it: in a realm of its own whose
 * globals are the ones given. A classic script is no module and cannot be
 * imported, so this is how a Node test runs one and asserts what it did.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { repositoryPath } from './source-files.mjs';

/**
 * Run `script` (its path under `assets/js/`) with `globals` as its global
 * object, and answer `globals`.
 *
 * @template {object} T
 * @param {string} script
 * @param {T} globals
 * @returns {T}
 */
export function runHeadScript(script, globals) {
  const file = repositoryPath(`assets/js/${script}`);
  vm.runInNewContext(readFileSync(file, 'utf8'), globals, { filename: file });
  return globals;
}

/**
 * A page's address as the head scripts read and replace it: `location` and
 * `history.replaceState`, which moves `location` to the new address as a
 * browser does. `replaced` records each replacement.
 *
 * @param {string} href - The address the page was opened at.
 * @param {{ framed?: boolean, state?: unknown }} [options] - `framed`: the page is inside another site's frame.
 */
export function pageAt(href, { framed = false, state = { kept: true } } = {}) {
  const replaced = [];
  const address = new URL(href);
  const location = {};
  const show = url => Object.assign(location, {
    href: url.href, origin: url.origin, hostname: url.hostname, pathname: url.pathname, search: url.search, hash: url.hash,
  });
  show(address);
  const window = {
    location,
    history: {
      state,
      replaceState(nextState, _title, url) {
        replaced.push({ state: nextState, url });
        show(new URL(url, location.href));
      },
    },
  };
  window.top = framed ? {} : window;
  return { window, replaced };
}

/**
 * Run the analytics bootstrap (`app/ui/core/ga-init.js`) on a page opened at
 * `href`, and answer the page's `window` and the addresses of the scripts it
 * asked for.
 *
 * @param {string} href
 * @param {{ referrer?: string, framed?: boolean }} [options]
 */
export function runAnalyticsBootstrap(href, { referrer = '', framed = false } = {}) {
  const { window } = pageAt(href, { framed });
  const scripts = [];
  runHeadScript('app/ui/core/ga-init.js', {
    URL,
    URLSearchParams,
    window,
    document: { referrer, createElement: () => ({}), head: { appendChild: ({ src, async }) => scripts.push({ src, async }) } },
  });
  return { window, scripts };
}
