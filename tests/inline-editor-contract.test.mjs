/**
 * The inline editor (`ui/components/inline-editor.js`) names a field, a
 * category and a saved state in place. Leaving the box names it, as Enter
 * does, like a view's and a highlight page's names; a name refused is said on
 * the box as the browser says a refused entry, and goes as the name is changed.
 * A box left with a refused name stays open and never takes the keyboard back.
 * The box takes focus and comes into view at once, in every engine, and says
 * to a screen reader what is typed in it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

const { InlineEditor } = await import('../assets/js/app/ui/components/inline-editor.js');

function fakeInput() {
  const listeners = new Map();
  const attributes = new Map();
  return {
    listeners,
    value: '',
    title: '',
    style: {},
    validity: '',
    reported: 0,
    focused: 0,
    removed: false,
    addEventListener(type, listener) { listeners.set(type, listener); },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    removeAttribute(name) { attributes.delete(name); },
    setCustomValidity(message) { this.validity = message; },
    reportValidity() { this.reported += 1; return this.validity === ''; },
    focusOptions: [],
    scrolled: [],
    focus(options) { this.focused += 1; this.focusOptions.push(options); },
    scrollIntoView(options) { this.scrolled.push(options); },
    select() {},
    remove() { this.removed = true; },
  };
}

/** An editor opened from `opener` (the control that had the focus) on a page of its own. */
async function editor(t, options) {
  const input = fakeInput();
  const opener = { focus() { page.activeElement = opener; } };
  const page = { createElement: () => input, activeElement: opener };
  opener.ownerDocument = page;
  const focus = input.focus.bind(input);
  input.focus = given => { focus(given); page.activeElement = input; };
  const previous = { document: globalThis.document };
  t.after(() => { globalThis.document = previous.document; });
  globalThis.document = page;
  const target = { hidden: false, getBoundingClientRect: () => ({ width: 100 }), parentNode: { insertBefore() {} } };
  InlineEditor.create(target, 'before', options);
  const blur = async () => {
    page.activeElement = null;
    input.listeners.get('blur')();
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  return { input, target, blur, opener, page };
}

test('leaving the box names it, as Enter does; Escape leaves it as it was', async t => {
  const saved = [];
  const left = await editor(t, { onSave: value => saved.push(value) });
  // The box comes into view at once, not at Firefox's next refresh tick, where
  // a late scroll could undo one the page makes meanwhile (`focus-field.js`).
  assert.deepEqual(left.input.focusOptions, [{ preventScroll: true }]);
  assert.deepEqual(left.input.scrolled, [{ block: 'nearest', inline: 'nearest' }]);
  assert.equal(left.input.getAttribute('aria-label'), 'Rename before');
  assert.equal((await editor(t, { onSave() {}, label: 'Cells to keep' })).input.getAttribute('aria-label'), 'Cells to keep');
  left.input.value = ' after ';
  await left.blur();
  assert.deepEqual(saved, ['after']);
  assert.equal(left.input.removed, true);
  assert.equal(left.target.hidden, false);
  assert.equal(left.page.activeElement, null, 'who went elsewhere stays there');

  let cancelled = 0;
  const escaped = await editor(t, { onSave: value => saved.push(value), onCancel: () => { cancelled += 1; } });
  escaped.input.value = 'typed';
  escaped.input.listeners.get('keydown')({ key: 'Escape', preventDefault() {} });
  assert.equal(escaped.page.activeElement, escaped.opener, 'the keyboard is back where the box was opened');
  await escaped.blur();
  assert.deepEqual(saved, ['after']);
  assert.equal(cancelled, 1);
});

test('a refused name is said on the box until it is changed; the box stays open and lets the keyboard go', async t => {
  const saved = [];
  const { input, blur, opener, page } = await editor(t, {
    onSave: value => saved.push(value),
    validate: value => (value === 'taken' ? 'A field with this name already exists' : true),
  });
  input.value = 'taken';
  input.listeners.get('keydown')({ key: 'Enter', preventDefault() {} });
  assert.equal(input.validity, 'A field with this name already exists');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(input.reported, 1);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.removed, false);
  // Left refused, it stays open with its mark. To have the browser say why again would take the keyboard back, and
  // the words meant for the next box would land in this name.
  await blur();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(input.removed, false);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.title, 'A field with this name already exists');
  assert.equal(input.reported, 1);
  assert.equal(page.activeElement, null);
  // Typing clears the refusal; a free name is taken.
  page.activeElement = input;
  input.value = 'free';
  input.listeners.get('input')();
  assert.equal(input.validity, '');
  assert.equal(input.getAttribute('aria-invalid'), null);
  assert.equal(input.title, '');
  input.listeners.get('keydown')({ key: 'Enter', preventDefault() {} });
  assert.deepEqual(saved, ['free']);
  assert.equal(input.removed, true);
  assert.equal(page.activeElement, opener);
});
