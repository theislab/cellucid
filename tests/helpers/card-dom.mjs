/**
 * The document of a Node test's notice and job cards: as much of the DOM as
 * `app/notification-center.js` and `app/jobs/job-card.js` use, so a test
 * reads the card a person would see (its title, its line, its buttons, what
 * its (i) holds) from the elements the real code made.
 *
 * Text is measured by its characters: `dom.room` is how many fit on one line
 * of any element (every one does unless a test says so), which is what a card
 * asks before it shows a title or a line.
 *
 * @module tests/helpers/card-dom
 */

/** A selector of these cards: compounds of tag, `.class`, `#id` and `[attribute]`, joined by descent or `:scope >`. */
function matcherOf(selector) {
  return selector.split(',').map(one => {
    const child = one.trim().startsWith(':scope > ');
    const steps = one.trim().replace(/^:scope > /, '').split(/\s+/).map(compound => {
      const tests = [];
      for (const [, tag, name, id, attribute, value] of compound.matchAll(/^([a-z][a-z0-9-]*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)) {
        if (tag) tests.push(element => element.localName === tag);
        else if (name) tests.push(element => element.classList.contains(name));
        else if (id) tests.push(element => element.id === id);
        else tests.push(element => element.hasAttribute(attribute) && (value === undefined || element.getAttribute(attribute) === value));
      }
      if (tests.length === 0) throw new Error(`card-dom does not read the selector "${selector}".`);
      return element => tests.every(test => test(element));
    });
    return (element, scope) => {
      if (!steps.at(-1)(element)) return false;
      if (child) return element.parentNode === scope;
      let above = element.parentNode;
      for (const step of steps.slice(0, -1).reverse()) {
        while (above instanceof CardElement && !step(above)) above = above.parentNode;
        if (!(above instanceof CardElement)) return false;
        above = above.parentNode;
      }
      return true;
    };
  });
}

class CardNode {
  constructor(ownerDocument) {
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
  }

  get parentElement() { return this.parentNode instanceof CardElement ? this.parentNode : null; }

  get isConnected() {
    for (let node = this; node !== null; node = node.parentNode) if (node === this.ownerDocument.body) return true;
    return false;
  }

  /** Taken out, also to be put elsewhere, it takes the focus from what it holds. */
  remove() {
    if (this.parentNode === null) return;
    const { ownerDocument: dom } = this;
    if (this instanceof CardElement && dom.activeElement !== dom.body && this.contains(dom.activeElement)) dom.activeElement = dom.body;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }

  after(...nodes) { this.parentNode.insert(this.parentNode.childNodes.indexOf(this) + 1, nodes); }

  replaceWith(...nodes) {
    this.after(...nodes);
    this.remove();
  }
}

class CardText extends CardNode {
  constructor(ownerDocument, data, nodeType = 3) {
    super(ownerDocument);
    this.nodeType = nodeType;
    this.data = String(data);
  }

  get textContent() { return this.nodeType === 3 ? this.data : ''; }
}

/** A text node of `ownerDocument`, for a test's document of its own. */
export const cardText = (ownerDocument, data) => new CardText(ownerDocument, data);

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'" };
const unescape = text => text.replace(/&(?:amp|lt|gt|quot|#0?39);/g, entity => ENTITIES[entity]);

export class CardElement extends CardNode {
  #listeners = new Map();

  constructor(ownerDocument, tag) {
    super(ownerDocument);
    this.nodeType = tag === '#fragment' ? 11 : 1;
    this.localName = tag;
    this.childNodes = [];
    this.attributes = new Map();
    this.disabled = false;
    const classes = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: name => classes().includes(name),
      add: (...names) => { this.className = [...new Set([...classes(), ...names])].join(' '); },
      remove: (...names) => { this.className = classes().filter(name => !names.includes(name)).join(' '); },
      toggle: (name, on = !classes().includes(name)) => {
        this.classList[on ? 'add' : 'remove'](name);
        return on;
      },
    };
    this.dataset = new Proxy({}, {
      get: (_, key) => this.attributes.get(`data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`),
      set: (_, key, value) => {
        this.setAttribute(`data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`, value);
        return true;
      },
    });
    const style = {};
    this.style = Object.assign(style, {
      setProperty: (name, value) => { style[name] = value; },
      getPropertyValue: name => style[name] ?? '',
      removeProperty: name => { delete style[name]; },
    });
  }

  get tagName() { return this.localName.toUpperCase(); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get id() { return this.getAttribute('id') ?? ''; }
  set id(value) { this.setAttribute('id', value); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) {
    if (value) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }

  get children() { return this.childNodes.filter(node => node instanceof CardElement); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] ?? null; }
  get lastElementChild() { return this.children.at(-1) ?? null; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes.at(-1) ?? null; }

  insert(at, nodes) {
    const adopted = nodes.flatMap(node => (
      node instanceof CardElement && node.nodeType === 11 ? [...node.childNodes]
        : [node instanceof CardNode ? node : new CardText(this.ownerDocument, node)]));
    const next = this.childNodes[at] ?? null;
    for (const node of adopted) node.remove();
    this.childNodes.splice(next === null ? this.childNodes.length : this.childNodes.indexOf(next), 0, ...adopted);
    for (const node of adopted) node.parentNode = this;
  }

  append(...nodes) { this.insert(this.childNodes.length, nodes); }
  prepend(...nodes) { this.insert(0, nodes); }
  appendChild(node) {
    this.append(node);
    return node;
  }

  insertBefore(node, reference) {
    this.insert(reference === null ? this.childNodes.length : this.childNodes.indexOf(reference), [node]);
    return node;
  }

  replaceChildren(...nodes) {
    for (const node of [...this.childNodes]) node.remove();
    this.append(...nodes);
  }

  get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
  set textContent(text) { this.replaceChildren(...(text === '' ? [] : [String(text)])); }

  /** The markup a card is made with: elements with quoted attributes, escaped text. */
  set innerHTML(html) {
    this.replaceChildren();
    let into = this;
    for (const [, close, tag, attributes, text] of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)([^>]*)>|([^<]+)/g)) {
      if (text !== undefined) {
        if (text.trim() !== '') into.append(unescape(text));
      } else if (close === '/') into = into.parentNode;
      else {
        const element = this.ownerDocument.createElement(tag);
        for (const [, name, value] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) element.setAttribute(name, unescape(value ?? ''));
        into.append(element);
        into = element;
      }
    }
  }

  querySelectorAll(selector) {
    const matchers = matcherOf(selector);
    const found = [];
    const walk = node => {
      for (const child of node.children) {
        if (matchers.some(matches => matches(child, this))) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  contains(node) {
    for (let each = node; each !== null && each !== undefined; each = each.parentNode) if (each === this) return true;
    return false;
  }

  closest(selector) {
    for (let each = this; each !== null; each = each.parentElement) if (each.matches(selector)) return each;
    return null;
  }

  scrollIntoView() {}

  get clientWidth() { return this.ownerDocument.room; }
  get scrollWidth() { return Math.min(this.textContent.length, Number.MAX_SAFE_INTEGER); }

  /** As the platform has it, the `signal` holds what listens by it until it ends, an element taken away as well. */
  addEventListener(type, listener, { signal = null } = {}) {
    if (signal?.aborted) return;
    this.#listeners.set(type, [...this.#listeners.get(type) ?? [], listener]);
    signal?.addEventListener('abort', () => this.removeEventListener(type, listener), { once: true });
  }
  removeEventListener(type, listener) { this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter(each => each !== listener)); }
  setCustomValidity(reason) { this.validationMessage = reason; }
  /** The keyboard's focus, or with `focusVisible: false` the one a press of the pointer leaves on a button. */
  focus({ focusVisible = true } = {}) {
    this.ownerDocument.activeElement = this;
    this.ownerDocument.focusVisible = focusVisible;
  }
  matches(selector) {
    if (selector === ':focus-visible') return this.ownerDocument.activeElement === this && this.ownerDocument.focusVisible;
    return matcherOf(selector).some(matches => matches(this, this.parentNode));
  }
  blur() { this.ownerDocument.activeElement = this.ownerDocument.body; }

  /** A person's click, told to it and then to each element it is in. */
  click() {
    if (!this.disabled) this.#tell('click');
  }

  #tell(type) {
    for (let each = this; each !== null; each = each.parentElement) {
      for (const listener of each.#listeners.get(type) ?? []) listener({ type, target: this, currentTarget: each });
    }
  }

  /** A person's change of a control: what it holds then (`{checked}`, `{valueAsNumber}` …), and the event it says so by, told as a click is. */
  change(holds) {
    Object.assign(this, holds);
    this.#tell('change');
  }

  /** Its box: a card document lays nothing out, so every box is empty, at the top left. */
  getBoundingClientRect() {
    return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }

  /** A person's pointer coming over it (`'enter'`) or leaving it (`'leave'`) for a point off every box. */
  pointer(change) {
    const type = `pointer${change}`;
    for (const listener of this.#listeners.get(type) ?? []) listener({ type, target: this, currentTarget: this, clientX: 1, clientY: 1 });
  }
}

/**
 * A document of its own for this test's cards, on the globals the cards read
 * (`document`, `requestAnimationFrame`) until the test ends.
 *
 * @param {import('node:test').TestContext} t
 * @returns {{body: CardElement, room: number, activeElement: CardElement}} `room`: the characters that fit on one line
 */
export function cardDocument(t) {
  const dom = {
    nodeType: 9,
    room: Number.POSITIVE_INFINITY,
    defaultView: null,
    createElement: tag => new CardElement(dom, tag),
    createTextNode: text => new CardText(dom, text),
    createComment: text => new CardText(dom, text, 8),
    createDocumentFragment: () => new CardElement(dom, '#fragment'),
    querySelector: selector => dom.body.querySelector(selector),
    querySelectorAll: selector => dom.body.querySelectorAll(selector),
    getElementById: id => dom.body.querySelector(`#${id}`),
    addEventListener() {},
    removeEventListener() {},
  };
  dom.body = new CardElement(dom, 'body');
  dom.activeElement = dom.body;
  const standsIn = { document: dom, HTMLElement: CardElement, requestAnimationFrame: () => 0 };
  const kept = Object.fromEntries(Object.keys(standsIn).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(standsIn)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => {
    for (const [name, descriptor] of Object.entries(kept)) {
      if (descriptor === undefined) delete globalThis[name];
      else Object.defineProperty(globalThis, name, descriptor);
    }
  });
  return dom;
}

/**
 * What a job's card says now, as a person and a screen reader get it.
 *
 * @param {CardElement} element - The card, or the box in a panel
 * @returns {{title: string, line: string, share: number|null, bar: boolean, said: string, facts: string[], buttons: string[]}}
 *   `share`: what its bar says (null: moving without one); `bar`: whether it has one; `facts`: behind its (i)
 */
export function cardSays(element) {
  const text = selector => element.querySelector(selector)?.textContent ?? null;
  const bar = element.querySelector('.job-progress');
  const share = bar?.getAttribute('aria-valuenow') ?? null;
  return {
    title: text('.job-card-title'),
    line: text('.job-card-line'),
    share: share === null ? null : Number(share),
    bar: bar !== null,
    said: text('.job-card-said'),
    facts: element.querySelectorAll('.job-card-facts p').map(line => line.textContent),
    buttons: element.querySelectorAll('button')
      .filter(button => !button.classList.contains('info-btn') && !button.hasAttribute('data-info-tip-close'))
      .map(button => button.textContent),
  };
}
