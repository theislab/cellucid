/**
 * The ids of an SVG renamed, with whatever refers to one (`url(#…)`,
 * `href="#…"`): for a picture that shares a file with others
 * (`figure-page/compose.js`), and for one whose ids were drawn by chance
 * (`analysis/plots/plot-file.js`). Text is not touched, whatever it says.
 *
 * @module app/exports/figure/svg-ids
 */

/** A tag, whatever its attributes hold. */
const TAG = /<(?:"[^"]*"|'[^']*'|[^<>"'])*>/g;

/** What stands before an id in a tag: where it is given, and in the two ways it is referred to. */
const BEFORE_ID = [/(\sid\s*=\s*["'])([^"']*)/g, /(url\((?:&quot;|&apos;|["'])?#)([^)"'&]*)/g, /(\s(?:xlink:)?href\s*=\s*["']#)([^"']*)/g];

/**
 * @param {string} svg - An SVG, or a part of one
 * @param {(id: string) => string} rename
 * @returns {string}
 */
export function withIds(svg, rename) {
  return svg.replace(TAG, tag => (tag.includes('#') || /\sid\s*=/.test(tag)
    ? BEFORE_ID.reduce((text, pattern) => text.replace(pattern, (_, before, id) => `${before}${rename(id)}`), tag)
    : tag));
}
