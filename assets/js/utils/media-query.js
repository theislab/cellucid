/**
 * @fileoverview Whether a media query matches, asked when a decision is
 * made, and being told when it changes.
 *
 * The layout follows a change of the viewport at once: any layout the page
 * forces after a resize applies the new size, and the stylesheet's media
 * queries with it. A `MediaQueryList` kept from earlier changes its
 * `matches` only when the browser's rendering update evaluates media
 * queries, and WebKit waits for that update, which comes late on a busy
 * page. Between the two, a kept list says the layout that was, and a
 * decision read from it refuses what the page shows (a press on the
 * sidebar's resize handle, drawn, refused as if the window were still
 * narrow). A list made now is evaluated now, against the
 * viewport the layout uses, so every decision that depends on a media
 * query (what a press may do, how a panel is laid out, how many cards fit)
 * asks `mediaMatches` at the moment it decides, and a kept list serves only
 * to be told of a change (`onMediaChange`), whose event carries what it
 * changed to.
 *
 * @module utils/media-query
 */

/**
 * Whether `query` matches in `view` now.
 *
 * @param {Window} view
 * @param {string} query - A media query list, e.g. `(max-width: 900px)`
 * @returns {boolean}
 */
export function mediaMatches(view, query) {
  return view.matchMedia(query).matches;
}

/**
 * Call `listener` with whether `query` matches, each time that changes.
 *
 * @param {Window} view
 * @param {string} query
 * @param {(matches: boolean) => void} listener
 * @returns {() => void} Stops listening
 */
export function onMediaChange(view, query, listener) {
  if (typeof listener !== 'function') throw new TypeError('A media query listener must be a function.');
  const list = view.matchMedia(query);
  const onChange = event => listener(event.matches);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}
