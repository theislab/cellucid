/**
 * @fileoverview A name of which some is cut (`short-names.js`), as nodes of
 * the page: the whole name stays in the text, for a search, a copy, a screen
 * reader and whoever reads the element, and "…" is drawn for each stretch cut
 * (`assets/css/components/_controls.css`, `.name-cut`).
 *
 * @module utils/name-pieces
 */

/**
 * @param {ReadonlyArray<import('./short-names.js').NamePiece>} pieces
 * @param {Document} document
 * @returns {Array<string|HTMLElement>} What an element of the name holds
 */
export function namePieceNodes(pieces, document) {
  return pieces.map(({ text, cut }) => {
    if (!cut) return text;
    const stretch = document.createElement('span');
    stretch.className = 'name-cut';
    const hidden = document.createElement('span');
    hidden.textContent = text;
    stretch.appendChild(hidden);
    return stretch;
  });
}
