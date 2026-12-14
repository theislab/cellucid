/**
 * @fileoverview A mark drawn as a shape (`assets/css/components/_shapes.css`,
 * the one set of them): a warning beside a stale step, a star beside the main
 * branch, a caret on a menu button, a notification's category.
 *
 * A mark is never written as a character: a symbol the page's font does not
 * hold has the engine search the system's fonts for one that does, inside the
 * layout that first shows it (developer doc 40, the page's frames). A shape is
 * decorative (`aria-hidden`); the element it marks says its meaning in words,
 * as its text, its accessible name or its title.
 *
 * @module ui/components/shape
 */

/**
 * A shape's element: `<span class="shape" data-shape="name" aria-hidden="true">`.
 *
 * @param {string} name - a shape of `_shapes.css`
 * @param {Document} [doc]
 * @returns {HTMLSpanElement}
 */
export function createShape(name, doc = document) {
  const element = doc.createElement('span');
  element.className = 'shape';
  element.dataset.shape = name;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

/**
 * A shape's markup, for markup built as a whole (a notification's card): the
 * element `createShape` makes, as text. `name` is a constant of the caller.
 *
 * @param {string} name - a shape of `_shapes.css`
 * @returns {string}
 */
export function shapeMarkup(name) {
  return `<span class="shape" data-shape="${name}" aria-hidden="true"></span>`;
}

/**
 * Words with a shape before them (or after, `at: 'end'`), as nodes to
 * append: "⚠ 2 stale" drawn as the warning shape and its words.
 *
 * @param {string} name - a shape of `_shapes.css`
 * @param {string} text
 * @param {{at?: 'start'|'end', doc?: Document}} [options]
 * @returns {Array<Node>}
 */
export function shapedText(name, text, { at = 'start', doc = document } = {}) {
  const shape = createShape(name, doc);
  const words = doc.createTextNode(at === 'start' ? ` ${text}` : `${text} `);
  return at === 'start' ? [shape, words] : [words, shape];
}
