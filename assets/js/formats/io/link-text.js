/**
 * What a message says of a link, built on its public form
 * (`link-credentials.js` `publicLink`): text with every web address in it
 * made public (`textWithPublicLinks`), whether a link's public form leaves
 * something of it out (`linkLeavesOutParts`), and the name of the file it
 * leads to (`fileNameOfUrl`).
 *
 * Kept apart from `link-credentials.js` on purpose. That module says what a
 * link *is* (`linkIdentity`), which is what a directory kept in this browser
 * is filed under, so the code fingerprints of kept data cover it
 * (`scripts/kept-code-fingerprints.mjs`): a change to its code makes every
 * browser make again what it kept. How a message words a link is not what
 * is kept, and changes here change no fingerprint.
 *
 * @module formats/io/link-text
 */

import { publicLink } from './link-credentials.js';

/** A link as a URL, or null when it is none. */
function parseLink(href) {
  try {
    return new URL(href);
  } catch {
    return null;
  }
}

/** A part of an address as a person reads it. A percent sign that encodes nothing (`top 10%.h5ad`) is the name's own. */
export function decodedPart(part) {
  return part.replace(/(?:%[0-9a-f]{2})+/gi, encoded => {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  });
}

/**
 * The file name a URL names: its last path segment, or the one before a
 * trailing `content` segment (`.../files/<name>/content`, as Zenodo's API).
 *
 * @param {URL} url
 * @returns {string}
 */
export function fileNameOfUrl(url) {
  const segments = url.pathname.split('/').filter(Boolean).map(decodedPart);
  const last = segments.at(-1) ?? url.host;
  return last === 'content' && segments.length >= 2 ? segments[segments.length - 2] : last;
}

/** A web address inside text, up to whitespace or a quote or bracket. */
const LINK_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi;

/** Punctuation that ends a sentence rather than the address before it. */
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/;

/**
 * Text with every web address in it in its public form (`publicLink`): the
 * one rule for what a message, an error, a notification or the console says
 * about a link. An anchor that holds no `=` (a documentation section) is
 * kept; any other fragment is not.
 *
 * @param {string} text
 * @returns {string}
 */
export function textWithPublicLinks(text) {
  if (typeof text !== 'string') return text;
  return text.replace(LINK_IN_TEXT, found => {
    const trailing = TRAILING_PUNCTUATION.exec(found)?.[0] ?? '';
    const href = found.slice(0, found.length - trailing.length);
    const url = parseLink(href);
    if (url === null) return found;
    const anchor = url.hash !== '' && !url.hash.includes('=') ? url.hash : '';
    const shown = `${publicLink(href)}${anchor}`;
    // A link that loses nothing is said as it was written: its parsed
    // spelling would change what the person typed (`http://host:8765`
    // said as `http://host:8765/`, an upper-case host lowered).
    return `${shown === url.href ? href : shown}${trailing}`;
  });
}

/**
 * Whether a link's public form (`publicLink`) leaves something out of it: a
 * user name or password, a fragment, a parameter off the allow-list. Its
 * spelling alone (a trailing slash, the case of its host) is not.
 *
 * @param {string} href
 * @returns {boolean}
 */
export function linkLeavesOutParts(href) {
  const url = parseLink(href);
  return url !== null && publicLink(href) !== url.href;
}
