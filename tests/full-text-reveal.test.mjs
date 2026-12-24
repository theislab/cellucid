/**
 * The one rule for a text narrower than what it says
 * (`app/ui/components/full-text-reveal.js`): it shows whole where it is
 * pointed at and where it has the focus, and not beside a list that is open.
 * What each engine lays out, and its own order of events, is walked in
 * `browser/names-shown-whole.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { REST_MS, fullTextOf, initFullTextReveal, isTextCut } from '../assets/js/app/ui/components/full-text-reveal.js';

const kebab = name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);

/** An element 100 px wide and 20 high: `needs` is the width its text takes. */
class FakeElement {
  constructor(document, tagName = 'SPAN', { text = '', needs = 50, ellipsis = true, attributes = {}, top = 10, height = 20 } = {}) {
    Object.assign(this, { ownerDocument: document, tagName, text, scrollWidth: needs, clientWidth: 100, scrollHeight: height, clientHeight: height, top, height, dataset: {}, className: '', parentElement: null, children: [] });
    this.css = ellipsis ? { overflowX: 'hidden', textOverflow: 'ellipsis' } : { overflowX: 'visible', textOverflow: 'clip' };
    this.attributes = new Map(Object.entries(attributes));
    this.style = {};
    this.size = 0;
    this.multiple = false;
    this.focusVisible = true;
  }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(' '); }
  set textContent(value) { this.text = value; }
  get value() { return this.text; }
  get selectedOptions() { return [{ text: this.text }]; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  matches(selector) {
    if (selector === ':focus-visible') return this.focusVisible;
    return selector.split(',').map(part => part.trim()).some(part => {
      const [, tag, name, value] = /^([a-z]*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/.exec(part);
      return (tag === '' || tag.toUpperCase() === this.tagName) && (name === undefined || (this.hasAttribute(kebab(name)) && (value === undefined || this.getAttribute(name) === value)));
    });
  }
  closest(selector) { for (let at = this; at !== null; at = at.parentElement) if (at.matches(selector)) return at; return null; }
  contains(other) { for (let at = other; at; at = at.parentElement) if (at === this) return true; return false; }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  append(...children) { for (const child of children) this.appendChild(child); return this; }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; }
  querySelectorAll() { return this.children.flatMap(child => [child, ...child.querySelectorAll('*')]); }
  // The probe a select's text is measured in is as wide as the text: 8 px a letter.
  getBoundingClientRect() { const width = this.className === 'full-text-probe' ? this.text.length * 8 : 100; return { left: 10, top: this.top, right: 10 + width, bottom: this.top + this.height, width, height: this.height }; }
  showPopover() { this.shown = true; }
}

function page(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = new Map();
  const view = {
    Element: FakeElement, innerWidth: 800, innerHeight: 600, addEventListener() {},
    setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: id => clearTimeout(id),
    getComputedStyle: element => ({ paddingLeft: '8px', paddingRight: '24px', webkitLineClamp: 'none', ...element.css }),
  };
  const document = {
    defaultView: view,
    activeElement: null,
    under: null,
    addEventListener(type, listener) { listeners.set(type, listener); },
    createElement: tag => new FakeElement(document, tag.toUpperCase(), { ellipsis: false }),
    elementFromPoint(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError('The provided double value is non-finite.');
      return document.under;
    },
  };
  document.body = new FakeElement(document, 'BODY', { ellipsis: false, height: 600 });
  document.activeElement = document.body;
  const make = (tag, options) => new FakeElement(document, tag, options);
  const send = (type, event) => listeners.get(type)({ relatedTarget: null, buttons: 0, detail: 1, clientX: 5, clientY: 5, pointerType: 'mouse', ...event });
  const reveal = initFullTextReveal({ root: document });
  t.after(() => reveal.destroy());
  let x = 5;
  return {
    document, make, send,
    shown: () => document.body.querySelectorAll('*').filter(each => each.className === 'full-text-popover').map(each => each.textContent),
    rest: () => t.mock.timers.tick(REST_MS),
    pointAt(element) { document.under = element; send('pointerover', { target: element, clientX: x += 1 }); },
    moveOn(element) { send('pointermove', { target: element, clientX: x += 1 }); },
    press(element, pointerType = 'mouse') {
      document.under = element;
      send('pointerdown', { target: element, pointerType });
      send('click', { target: element, pointerType });
      t.mock.timers.tick(0);
    },
    focus(element) { document.activeElement = element; send('keydown', { key: 'Tab' }); send('focusin', { target: element }); },
  };
}

test('a text is cut when its own style ends it with an ellipsis and it needs more room than it has', () => {
  const document = { defaultView: { getComputedStyle: element => element.css }, body: null };
  const make = options => new FakeElement(document, 'SPAN', options);
  assert.equal(isTextCut(make({ text: 'a long name', needs: 300 })), true);
  assert.equal(isTextCut(make({ text: 'short' })), false);
  assert.equal(isTextCut(make({ text: 'a wide picture', needs: 300, ellipsis: false })), false);
  // Written shorter than it is by the code, it says itself what it is short for.
  const short = make({ text: 'example.org/…/atlas' });
  short.dataset.fullText = 'https://example.org/a/b/atlas';
  assert.deepEqual([isTextCut(short), fullTextOf(short)], [true, 'https://example.org/a/b/atlas']);
});

test('pointed at, a cut name shows whole once the pointer rests; off it, or where a name fits, nothing shows', t => {
  const { document, make, send, shown, rest, pointAt } = page(t);
  const cut = make('SPAN', { text: 'Macrophage phagocytosing erythrocytes', needs: 300 });
  const fits = make('SPAN', { text: 'B cells' });
  document.body.append(cut, fits);
  pointAt(cut);
  assert.deepEqual(shown(), [], 'a pointer on its way asks nothing');
  rest();
  assert.deepEqual(shown(), ['Macrophage phagocytosing erythrocytes']);
  // The press a session gives a control to put it back has no place: the pointer lies where it lay.
  send('click', { target: fits, detail: undefined, clientX: undefined, clientY: undefined });
  rest();
  assert.deepEqual(shown(), ['Macrophage phagocytosing erythrocytes']);
  pointAt(fits);
  rest();
  assert.deepEqual(shown(), []);
});

test('a press of the mouse shows a cut name before the pointer has rested on it, and puts away the one its rest showed', t => {
  const { document, make, shown, rest, pointAt, press } = page(t);
  const cut = make('SPAN', { text: 'Macrophage phagocytosing erythrocytes', needs: 300 });
  const fits = make('SPAN', { text: 'B cells' });
  document.body.append(cut, fits);
  pointAt(cut);
  press(cut);
  assert.deepEqual(shown(), ['Macrophage phagocytosing erythrocytes']);
  pointAt(fits);
  rest();
  pointAt(cut);
  rest();
  assert.deepEqual(shown(), ['Macrophage phagocytosing erythrocytes']);
  press(cut);
  rest();
  assert.deepEqual(shown(), []);
});

test('a select shows the whole name of what it holds, measured in its own type, and another once another is chosen', t => {
  const { document, make, send, shown, rest, pointAt } = page(t);
  const select = make('SELECT', { text: 'cell type annotation' });
  document.body.append(select);
  pointAt(select);
  rest();
  assert.deepEqual(shown(), ['cell type annotation']);
  select.text = 'leiden';
  send('change', { target: select });
  rest();
  assert.deepEqual(shown(), [], 'a name that fits needs nothing beside it');
});

test('with the focus of the keyboard: the name in the control, the name on the line of its control, and no name of another control', t => {
  const { document, make, shown, rest, focus } = page(t);
  const row = make('DIV', { ellipsis: false });
  const box = make('INPUT');
  const name = make('SPAN', { text: 'CD4-positive, alpha-beta memory T cell', needs: 300 });
  const other = make('BUTTON', { ellipsis: false }).append(make('SPAN', { text: 'a page with a long name of its own', needs: 300 }));
  const next = make('SPAN', { text: 'the name of the next row, as long', needs: 300, top: 40 });
  row.append(box, name, other, next);
  document.body.append(row);
  focus(box);
  rest();
  assert.deepEqual(shown(), ['CD4-positive, alpha-beta memory T cell']);
  focus(other);
  rest();
  assert.deepEqual(shown(), ['a page with a long name of its own']);
  // The control whose own label says that name shows it too.
  const show = make('INPUT');
  show.setAttribute('aria-label', 'Show a page with a long name of its own');
  document.body.append(make('DIV', { ellipsis: false }).append(show, other));
  focus(show);
  rest();
  assert.deepEqual(shown(), ['a page with a long name of its own']);
  // A focus the pointer gave shows nothing by itself.
  const plain = make('BUTTON', { text: 'a button with a very long name', needs: 300 });
  plain.focusVisible = false;
  document.body.append(plain);
  focus(plain);
  rest();
  assert.deepEqual(shown(), []);
});

test('while its list is open a control shows nothing beside it: the list has every name whole', t => {
  const { document, make, shown, rest, pointAt, focus } = page(t);
  const button = make('BUTTON', { text: 'A long name of a dataset', needs: 300, attributes: { 'aria-haspopup': 'menu', 'aria-expanded': 'true' } });
  const search = make('INPUT', { text: 'ENSG00000211592.8_IGKC', needs: 300, attributes: { role: 'combobox', 'aria-expanded': 'true' } });
  document.body.append(button, search);
  for (const control of [button, search]) {
    pointAt(control);
    rest();
    assert.deepEqual(shown(), []);
    focus(control);
    rest();
    assert.deepEqual(shown(), []);
    control.setAttribute('aria-expanded', 'false');
    focus(control);
    rest();
    assert.deepEqual(shown(), [control.textContent]);
  }
});

test('a finger reads a name by a tap, puts it away by another, and opens a select\'s list alone', t => {
  const { document, make, shown, press } = page(t);
  const chip = make('BUTTON', { ellipsis: false }).append(make('SPAN', { text: 'memory cells of the second visit', needs: 300 }));
  const select = make('SELECT', { text: 'cell type annotation' });
  document.body.append(chip, select);
  press(chip, 'touch');
  assert.deepEqual(shown(), ['memory cells of the second visit']);
  press(chip, 'touch');
  assert.deepEqual(shown(), []);
  press(chip, 'touch');
  assert.deepEqual(shown(), ['memory cells of the second visit']);
  press(select, 'touch');
  assert.deepEqual(shown(), []);
});

test('Escape puts a name away until the person goes to another, or comes to it again from elsewhere', t => {
  const { document, make, send, shown, rest, focus, pointAt, moveOn } = page(t);
  const one = make('BUTTON', { text: 'the first of two long names', needs: 300 });
  const two = make('BUTTON', { text: 'the second of two long names', needs: 300 });
  document.body.append(one, two);
  focus(one);
  rest();
  assert.equal(shown().length, 1);
  send('keydown', { key: 'Escape' });
  rest();
  send('change', { target: one });
  rest();
  assert.deepEqual(shown(), []);
  focus(two);
  rest();
  assert.deepEqual(shown(), ['the second of two long names']);
  focus(one);
  rest();
  assert.deepEqual(shown(), ['the first of two long names']);
  // Put away with the keyboard, then pointed at: the pointer passes others on its way and rests on none.
  send('keydown', { key: 'Escape' });
  pointAt(two);
  pointAt(one);
  rest();
  assert.deepEqual(shown(), ['the first of two long names']);
  // The keyboard's turn, and the pointer moved where it lies: its turn again.
  focus(two);
  rest();
  assert.deepEqual(shown(), ['the second of two long names']);
  moveOn(one);
  rest();
  assert.deepEqual(shown(), ['the first of two long names']);
});
