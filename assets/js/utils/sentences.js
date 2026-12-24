/**
 * @fileoverview The first sentence of a text, taken one way: a message says
 * first, in a few words, what is the matter, then the rest, so a line that
 * has no room for all of it shows that and keeps the whole behind its (i).
 *
 * @module utils/sentences
 */

/**
 * `text` up to its first full stop, question or exclamation mark (one a
 * space or the end follows, so "0.05" ends nothing), whole where it has
 * none.
 *
 * @param {string} text
 * @returns {string}
 */
export function firstSentence(text) {
  return /^.+?[.!?](?=\s|$)/s.exec(text)?.[0] ?? text;
}
