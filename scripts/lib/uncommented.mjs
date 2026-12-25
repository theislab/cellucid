/**
 * A module's source without its comments, for the rules that choose test files
 * by what their source says (`machine-contracts.mjs`, `system-specs.mjs`): a
 * word a comment quotes chooses nothing.
 *
 * A block comment starts a line or follows a space or a bracket. The slash and
 * star in the pattern of an address (`assets/*.js`) follow neither, and what
 * comes after them is code.
 *
 * @module scripts/lib/uncommented
 */

/** `source` without its comments: a block's, and a line's that holds nothing else. @param {string} source */
export const uncommented = source => source.replace(/(^|[\s(,[{])\/\*[\s\S]*?\*\//gm, '$1').replace(/^\s*\/\/.*$/gm, '');
