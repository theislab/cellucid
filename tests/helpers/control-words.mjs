/**
 * Where the app writes the words of a control that stands with `textContent`,
 * read from its source.
 *
 * A write of `textContent` puts a new text node in place of the one under the
 * pointer, also for the same words, and WebKit then sends no click
 * (`app/ui/core/press-hold.js`): the press does nothing. `writeText`
 * (`app/utils/dom-utils.js`) changes the words where they stand.
 *
 * A control is a button, a link, a label or a summary. A name in a module
 * means one when the module
 * - makes one under it (`createElement('button')`, `createButton(…)`);
 * - looks it up by an id that `index.html` gives a control, or an element
 *   inside one;
 * - declares it as one (`HTMLButtonElement`, `HTMLAnchorElement`, `HTMLLabelElement`).
 * A write in the function that makes the control is its first words, not a
 * change, and is left alone. So is a name the module gives another kind of
 * element as well: which one is written is not known from the source.
 *
 * Not found, since no name says it: an element inside a control that the
 * module makes itself, or is handed under a type of its own (a span).
 *
 * @module tests/helpers/control-words
 */

import ts from 'typescript';

const CONTROL_TAGS = new Set(['a', 'button', 'label', 'summary']);
const MAKERS = new Set(['createButton', 'createIconButton']);
const TAG_MAKERS = new Set(['createElement', 'el', 'element', 'make']);

/** The ids `html` gives to a control or to an element inside one. */
export function idsInControls(html) {
  const ids = new Set();
  let depth = 0;
  const markup = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
  for (const [, closes, tag, attributes] of markup.matchAll(/<(\/?)([a-z][a-z0-9]*)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
    if (CONTROL_TAGS.has(tag)) depth += closes ? -1 : 1;
    const id = /\bid="([^"]+)"/.exec(attributes)?.[1];
    if (!closes && depth > 0 && id !== undefined) ids.add(id);
  }
  return ids;
}

/** The function `node` runs in, or its file. */
function scopeOf(node) {
  let at = node.parent;
  while (!ts.isFunctionLike(at) && !ts.isSourceFile(at)) at = at.parent;
  return at;
}

/** The control a write of `expression`'s words is in: `expression` itself, or what `save.querySelector('span')` looks in. */
function writtenIn(expression) {
  if (!ts.isCallExpression(expression) || !ts.isPropertyAccessExpression(expression.expression)) return nameOf(expression);
  return expression.expression.name.text === 'querySelector' ? nameOf(expression.expression.expression) : null;
}

/** What `expression` calls its element: its own name, or the last one of `dom.save`. */
function nameOf(expression) {
  let at = expression;
  while (ts.isParenthesizedExpression(at) || ts.isNonNullExpression(at)) at = at.expression;
  if (ts.isIdentifier(at)) return at.text;
  return ts.isPropertyAccessExpression(at) ? at.name.text : null;
}

/** What `value` makes: 'control', 'other' element, or null for neither. */
function makes(value) {
  if (!ts.isCallExpression(value)) return null;
  const called = nameOf(value.expression);
  if (MAKERS.has(called)) return 'control';
  const [tag] = value.arguments;
  if (!TAG_MAKERS.has(called) || tag === undefined || !ts.isStringLiteral(tag)) return null;
  return CONTROL_TAGS.has(tag.text) ? 'control' : 'other';
}

/**
 * The writes found in one module.
 *
 * @param {string} file - Its path, said in what is found
 * @param {string} text
 * @param {ReadonlySet<string>} ids - `idsInControls`
 * @returns {string[]} Each as `file:line: code`
 */
export function controlWordsWrittenAnew(file, text, ids) {
  if (!text.includes('.textContent = ')) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  /** name → the functions that make a control under it */
  const made = new Map();
  /** Names of controls that stand before the module sees them. */
  const standing = new Set();
  const other = new Set();
  for (const [, name] of text.matchAll(/\b(\w+)\??:\s*HTML(?:Anchor|Button|Label)Element\b/g)) standing.add(name);
  for (const [, name] of text.matchAll(/@(?:param|property) \{HTML(?:Anchor|Button|Label)Element(?:\|null)?\} \[?(?:\w+\.)?(\w+)/g)) standing.add(name);
  const byId = literal => ids.has(literal.text.replace(/^#/, ''));
  const bind = (name, value) => {
    if (name === null || value === undefined) return;
    const kind = makes(value);
    if (kind === 'other') other.add(name);
    if (kind === 'control') made.set(name, (made.get(name) ?? new Set()).add(scopeOf(value)));
    const literals = ts.isStringLiteral(value) ? [value] : ts.isCallExpression(value) ? value.arguments.filter(ts.isStringLiteral) : [];
    if (literals.some(byId)) standing.add(name);
  };
  /** @type {{name: string, node: ts.Node}[]} */
  const writes = [];
  const visit = node => {
    if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && ts.isIdentifier(node.name)) bind(node.name.text, node.initializer);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const { left, right } = node;
      if (ts.isPropertyAccessExpression(left) && left.name.text === 'textContent') writes.push({ name: writtenIn(left.expression), node });
      else bind(nameOf(left), right);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return writes
    .filter(({ name, node }) => !other.has(name) && (standing.has(name) || made.has(name)) && made.get(name)?.has(scopeOf(node)) !== true)
    .map(({ node }) => `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source).replace(/\s+/g, ' ')}`);
}
