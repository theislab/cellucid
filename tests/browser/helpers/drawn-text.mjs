/**
 * Where a text of the page is drawn: the cells of its glyphs, on the page.
 * A page imports it (`import('/tests/browser/helpers/drawn-text.mjs')`).
 *
 * A cell is a character's advance by the font's height (`getExtentOfChar`),
 * and not the text's client rectangle or `getBBox`: Firefox pads both past
 * the glyphs (a 7 px name turned to run down is wider in either than in its
 * cells), and nothing is drawn in the padding.
 */

/**
 * A box in an element's own coordinates, carried through its transform to the
 * page: the space `getBoundingClientRect` reports.
 *
 * @param {SVGGraphicsElement} element
 * @param {{x: number, y: number, width: number, height: number}} box
 * @returns {{left: number, top: number, right: number, bottom: number}}
 */
export function onPage(element, box) {
  const matrix = element.getScreenCTM();
  const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]]
    .map(([x, y]) => ({ x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f }));
  return around(corners.map(({ x, y }) => ({ left: x, top: y, right: x, bottom: y })));
}

/** The box around some boxes. */
export function around(boxes) {
  return {
    left: Math.min(...boxes.map(box => box.left)),
    top: Math.min(...boxes.map(box => box.top)),
    right: Math.max(...boxes.map(box => box.right)),
    bottom: Math.max(...boxes.map(box => box.bottom)),
  };
}

/**
 * The cells of the glyphs of an element's text: its own, or that of the texts
 * in it.
 *
 * @param {SVGGraphicsElement} element
 * @returns {Array<{left: number, top: number, right: number, bottom: number}>}
 */
export function glyphCells(element) {
  const texts = element instanceof SVGTextElement ? [element] : [...element.querySelectorAll('text')];
  return texts.flatMap(text => Array.from({ length: text.getNumberOfChars() }, (_, index) => onPage(text, text.getExtentOfChar(index))));
}
