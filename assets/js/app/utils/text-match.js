/**
 * @fileoverview Ranking a typed query's matches.
 *
 * A search box whose Enter takes the first match must list the match the
 * reader most likely meant first: the name itself, then names whose first
 * word it is (an antibody's name with its label after it), then names that
 * start with what was typed, then names that contain it anywhere. Within each
 * rank the shorter name comes first, having less in it that was not typed,
 * and names of one length keep the list's order. Typing `TNF` finds `TNF`
 * before `TNFAIP3`, and both before `C1QTNF1`; `CD3` finds `CD3_TotalSeqB`,
 * then `CD3E` before `CD300A`.
 *
 * @module utils/text-match
 */

const WORD_GOES_ON = /[\p{L}\p{N}]/u;

/**
 * The positions of `keys` that contain `query`, best match first: equal,
 * then its first word, then starting with it, then containing it; each rank by length, then in list order.
 * `keys` and `query` are compared as given (callers lower-case both). A word
 * ends before anything that is no letter or digit.
 *
 * @param {string[]} keys
 * @param {string} query - Non-empty.
 * @returns {number[]}
 */
export function rankedMatchIndices(keys, query) {
  const equal = [];
  // By the length of the name: a list per length, in list order.
  const words = [];
  const starts = [];
  const contains = [];
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    const at = key.indexOf(query);
    if (at < 0) continue;
    if (at === 0 && key.length === query.length) equal.push(index);
    else ((at > 0 ? contains : WORD_GOES_ON.test(key[query.length]) ? starts : words)[key.length] ??= []).push(index);
  }
  return equal.concat(words.flat(), starts.flat(), contains.flat());
}
