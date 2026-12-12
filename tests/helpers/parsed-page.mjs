/**
 * A served page (`index.html`, the standalone pages) as a reader that runs no
 * script builds it: its elements, their attributes and their text, in order.
 * A crawler, a link preview and a browser with scripting off read exactly
 * this, and a browser starts every page from it, so a contract test asks the
 * parsed page what it holds instead of matching how its file is written.
 *
 * It is the HTML a page here is written in, not the whole of HTML: elements
 * close by their end tag (a missing one closes at its parent's), void
 * elements and `/>` close at once, `script`, `style`, `textarea` and `title`
 * hold raw text, and comments and declarations are no nodes. Each element
 * keeps where it starts, where its start tag ends and where it ends in the
 * file (`start`, `startTagEnd`, `end`: UTF-16 offsets into the text it was
 * parsed from), for what a reader of a prefix of the bytes sees.
 *
 * Queries take the selectors a contract needs — compounds of a type, `#id`,
 * `.class` and `[attribute]`, `[attribute="value"]` (also `~=`, `^=`, `*=`),
 * joined by descendant and child (`>`) combinators, in comma lists — and
 * throw on any other, so a query this reader cannot answer is never answered
 * with a plausible empty list. Character references are decoded from the
 * table below, and an unknown one throws for the same reason.
 */

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

/**
 * The HTML input types a browser keeps. `input.type` reports `text` for
 * anything else, which is what makes an unknown type indistinguishable from a
 * text box. This is the HTML specification's list, not a Cellucid policy.
 */
const HTML_INPUT_TYPES = new Set([
  'button', 'checkbox', 'color', 'date', 'datetime-local', 'email', 'file',
  'hidden', 'image', 'month', 'number', 'password', 'radio', 'range', 'reset',
  'search', 'submit', 'tel', 'text', 'time', 'url', 'week',
]);

/** The named character references the pages use, as HTML defines them. */
const NAMED_REFERENCES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', times: '×', copy: '©',
});

/** `text` with its character references decoded. */
export function decodeReferences(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (reference, name) => {
    if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    if (!Object.hasOwn(NAMED_REFERENCES, name)) {
      throw new Error(`The parsed page decodes no character reference ${reference}; add it to NAMED_REFERENCES.`);
    }
    return NAMED_REFERENCES[name];
  });
}

/** One element of the parsed page. */
export class ParsedElement {
  constructor(tagName, attributes, parentElement, start) {
    this.tagName = tagName;
    this.attributes = attributes;
    this.parentElement = parentElement;
    /** The child elements, in order. */
    this.children = [];
    /** The child elements and text (strings, decoded), in order. */
    this.childNodes = [];
    /** A raw text element's text, as written. */
    this.rawText = '';
    this.start = start;
    /** Where its start tag ends, and where it ends (after its end tag, when it has one). */
    this.startTagEnd = start;
    this.end = start;
  }

  get id() {
    return this.attributes.id ?? '';
  }

  get classNames() {
    return (this.attributes.class ?? '').split(/\s+/).filter(Boolean);
  }

  get type() {
    if (this.tagName !== 'input') return this.attributes.type ?? '';
    const declared = (this.attributes.type ?? '').toLowerCase();
    return HTML_INPUT_TYPES.has(declared) ? declared : 'text';
  }

  get checked() {
    return Object.hasOwn(this.attributes, 'checked');
  }

  get open() {
    return Object.hasOwn(this.attributes, 'open');
  }

  get disabled() {
    return Object.hasOwn(this.attributes, 'disabled');
  }

  get hidden() {
    return Object.hasOwn(this.attributes, 'hidden');
  }

  get min() {
    return this.attributes.min ?? '';
  }

  get max() {
    return this.attributes.max ?? '';
  }

  /** `data-*` attributes by camel-cased name, as `HTMLElement.dataset` reads them. */
  get dataset() {
    const entries = Object.entries(this.attributes)
      .filter(([name]) => name.startsWith('data-'))
      .map(([name, value]) => [
        name.slice('data-'.length).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
        value,
      ]);
    return Object.freeze(Object.fromEntries(entries));
  }

  get options() {
    return this.descendants().filter(node => node.tagName === 'option');
  }

  get value() {
    if (this.tagName === 'option') {
      return this.attributes.value ?? this.textContent.trim();
    }
    if (this.tagName === 'select') {
      const { options } = this;
      const selected = options.find(option => Object.hasOwn(option.attributes, 'selected'));
      if (selected !== undefined) return selected.value;
      return options.length > 0 ? options[0].value : '';
    }
    return this.attributes.value ?? '';
  }

  /** The text of the element and every descendant, in order, as `Node.textContent` reads it. */
  get textContent() {
    // A title's and a text area's text decode their references; a script's and a style's are as written.
    if (this.tagName === 'title' || this.tagName === 'textarea') return decodeReferences(this.rawText);
    if (RAW_TEXT_ELEMENTS.has(this.tagName)) return this.rawText;
    return this.childNodes.map(node => (typeof node === 'string' ? node : node.textContent)).join('');
  }

  /** The element's text with white space collapsed, as a reader hears it. */
  get spokenText() {
    return this.textContent.replace(/\s+/g, ' ').trim();
  }

  descendants(collected = []) {
    for (const child of this.children) {
      collected.push(child);
      child.descendants(collected);
    }
    return collected;
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  hasAttribute(name) {
    return Object.hasOwn(this.attributes, name);
  }

  getElementById(id) {
    return this.descendants().find(node => node.id === id) ?? null;
  }

  matches(selector) {
    return parseSelectorList(selector).some(chain => matchesChain(this, chain));
  }

  closest(selector) {
    const chains = parseSelectorList(selector);
    for (let node = this; node !== null && node.tagName !== '#document'; node = node.parentElement) {
      if (chains.some(chain => matchesChain(node, chain))) return node;
    }
    return null;
  }

  querySelectorAll(selector) {
    const chains = parseSelectorList(selector);
    return this.descendants().filter(node => chains.some(chain => matchesChain(node, chain, this)));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  /** Whether `other` is this element or inside it. */
  contains(other) {
    for (let node = other; node !== null; node = node.parentElement) if (node === this) return true;
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * Selectors
 * ------------------------------------------------------------------ */

const COMPOUND = /^(\*|[a-zA-Z][a-zA-Z0-9-]*)?((?:#[\w-]+|\.[\w-]+|\[[a-zA-Z_:][-a-zA-Z0-9_:.]*(?:[~^*]?="[^"]*")?\])*)$/;

function parseCompound(text, selector) {
  const match = COMPOUND.exec(text);
  if (match === null || text === '') {
    throw new Error(`The parsed page answers no selector ${JSON.stringify(selector)} (at ${JSON.stringify(text)}).`);
  }
  const parts = { tag: match[1] && match[1] !== '*' ? match[1].toLowerCase() : null, ids: [], classes: [], attributes: [] };
  for (const [part] of match[2].matchAll(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g)) {
    if (part.startsWith('#')) parts.ids.push(part.slice(1));
    else if (part.startsWith('.')) parts.classes.push(part.slice(1));
    else {
      const [, name, operator, value] = /^\[([^~^*=\]]+)(?:([~^*]?=)"([^"]*)")?\]$/.exec(part);
      parts.attributes.push({ name: name.toLowerCase(), operator: operator ?? null, value: value ?? null });
    }
  }
  return parts;
}

/** `text` split at each `separator` that stands outside an attribute selector. */
function splitOutsideBrackets(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let from = 0;
  for (let at = 0; at < text.length; at += 1) {
    const character = text[at];
    if (quote !== null) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") quote = character;
    else if (character === '[') depth += 1;
    else if (character === ']') depth -= 1;
    else if (depth === 0 && separator.test(character)) {
      parts.push(text.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

/** A selector list: each selector a list of `{compound, combinator}` from the left. */
function parseSelectorList(selector) {
  return splitOutsideBrackets(selector, /,/).map(one => {
    const tokens = splitOutsideBrackets(one.trim(), /[\s>]/).filter(Boolean);
    const combinators = [];
    // Each gap between two tokens is a descendant (white space) or a child (`>`) combinator.
    let rest = one.trim();
    for (const token of tokens) {
      const at = rest.indexOf(token);
      combinators.push(rest.slice(0, at).includes('>') ? '>' : ' ');
      rest = rest.slice(at + token.length);
    }
    if (tokens.length === 0) throw new Error(`The parsed page answers no empty selector ${JSON.stringify(selector)}.`);
    return tokens.map((token, index) => ({ compound: parseCompound(token, selector), combinator: combinators[index] }));
  });
}

function matchesCompound(node, { tag, ids, classes, attributes }) {
  if (node.tagName === '#document') return false;
  if (tag !== null && node.tagName !== tag) return false;
  if (ids.some(id => node.id !== id)) return false;
  const names = node.classNames;
  if (classes.some(name => !names.includes(name))) return false;
  return attributes.every(({ name, operator, value }) => {
    const actual = node.getAttribute(name);
    if (actual === null) return false;
    if (operator === null) return true;
    if (operator === '=') return actual === value;
    if (operator === '~=') return actual.split(/\s+/).includes(value);
    if (operator === '^=') return actual.startsWith(value);
    return actual.includes(value);
  });
}

/** Whether `node` matches the chain, its ancestors taken no further up than `scope`'s descendants. */
function matchesChain(node, chain, scope = null) {
  const last = chain.length - 1;
  if (!matchesCompound(node, chain[last].compound)) return false;
  const within = candidate => candidate !== null && candidate !== scope && candidate.tagName !== '#document';
  const matchFrom = (current, index) => {
    if (index < 0) return true;
    const { combinator } = chain[index + 1];
    if (combinator === '>') {
      const parent = current.parentElement;
      return within(parent) && matchesCompound(parent, chain[index].compound) && matchFrom(parent, index - 1);
    }
    for (let ancestor = current.parentElement; within(ancestor); ancestor = ancestor.parentElement) {
      if (matchesCompound(ancestor, chain[index].compound) && matchFrom(ancestor, index - 1)) return true;
    }
    return false;
  };
  return matchFrom(node, last - 1);
}

/* ------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------ */

/** Index of the `>` that closes the tag opening at `openIndex`. */
function findTagEnd(html, openIndex) {
  let quote = null;
  for (let cursor = openIndex + 1; cursor < html.length; cursor += 1) {
    const character = html[cursor];
    if (quote !== null) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '>') {
      return cursor;
    }
  }
  return -1;
}

function parseAttributes(source) {
  const attributes = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>`]+)))?/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const name = match[1].toLowerCase();
    if (Object.hasOwn(attributes, name)) continue;
    attributes[name] = decodeReferences(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

function appendText(element, text) {
  if (text === '') return;
  element.childNodes.push(decodeReferences(text));
}

/**
 * The page `html` as a document: an element `#document` whose children are
 * the page's top elements.
 *
 * @param {string} html
 * @returns {ParsedElement}
 */
export function parsePage(html) {
  const documentRoot = new ParsedElement('#document', {}, null, 0);
  documentRoot.end = html.length;
  let openElement = documentRoot;
  let cursor = 0;
  const close = (element, at) => {
    for (let node = openElement; node !== element.parentElement; node = node.parentElement) node.end = at;
    openElement = element.parentElement;
  };

  while (cursor < html.length) {
    const openIndex = html.indexOf('<', cursor);
    if (openIndex === -1) {
      appendText(openElement, html.slice(cursor));
      break;
    }
    appendText(openElement, html.slice(cursor, openIndex));

    if (html.startsWith('<!--', openIndex)) {
      const commentEnd = html.indexOf('-->', openIndex);
      cursor = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }
    if (html.startsWith('<!', openIndex) || html.startsWith('<?', openIndex)) {
      const declarationEnd = html.indexOf('>', openIndex);
      cursor = declarationEnd === -1 ? html.length : declarationEnd + 1;
      continue;
    }
    if (html.startsWith('</', openIndex)) {
      const closeEnd = html.indexOf('>', openIndex);
      const name = html.slice(openIndex + 2, closeEnd).trim().toLowerCase();
      let target = openElement;
      while (target !== documentRoot && target.tagName !== name) target = target.parentElement;
      if (target !== documentRoot) close(target, closeEnd + 1);
      cursor = closeEnd === -1 ? html.length : closeEnd + 1;
      continue;
    }

    const tagEnd = findTagEnd(html, openIndex);
    if (tagEnd === -1) {
      appendText(openElement, html.slice(openIndex));
      break;
    }
    const tagSource = html.slice(openIndex + 1, tagEnd);
    const nameMatch = /^([a-zA-Z][-a-zA-Z0-9:]*)/.exec(tagSource);
    if (nameMatch === null) {
      cursor = tagEnd + 1;
      continue;
    }
    const name = nameMatch[1].toLowerCase();
    const selfClosing = tagSource.trimEnd().endsWith('/');
    const element = new ParsedElement(
      name,
      parseAttributes(tagSource.slice(nameMatch[0].length).replace(/\/$/, '')),
      openElement,
      openIndex,
    );
    element.end = tagEnd + 1;
    element.startTagEnd = tagEnd + 1;
    openElement.children.push(element);
    openElement.childNodes.push(element);
    cursor = tagEnd + 1;

    if (RAW_TEXT_ELEMENTS.has(name)) {
      const closeIndex = html.toLowerCase().indexOf(`</${name}`, cursor);
      element.rawText = closeIndex === -1 ? html.slice(cursor) : html.slice(cursor, closeIndex);
      cursor = closeIndex === -1 ? html.length : html.indexOf('>', closeIndex) + 1;
      element.end = cursor;
      continue;
    }
    if (!VOID_ELEMENTS.has(name) && !selfClosing) openElement = element;
  }
  for (let node = openElement; node !== documentRoot; node = node.parentElement) node.end = html.length;
  return documentRoot;
}
