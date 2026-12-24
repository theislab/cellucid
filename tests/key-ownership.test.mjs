/**
 * Who a key press belongs to (`utils/key-ownership.js`): one rule for every
 * page-wide key listener. Not six listeners each keeping their own
 * "is the person typing?" test, five of which treat every `<input>` as a text
 * field, so that after a slider or a checkbox was used W A S D, H, R, O… do
 * nothing until the plot is clicked.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { isInKeyKeepingWidget, isPageKey, isTextEntry } from '../assets/js/utils/key-ownership.js';
import { sourceFiles } from './helpers/source-files.mjs';

const input = type => ({ tagName: 'INPUT', getAttribute: name => (name === 'type' ? type : null), closest: () => null });
/**
 * An element of a stand-in page, as the DOM answers for it: `closest` walks up from it through its parents, each
 * matching the one selector it names (`is`), and `checkVisibility` is false when it or a parent is not shown.
 */
const element = (tagName, { is = null, shown = true, parent = null, editable = false } = {}) => {
  const self = {
    tagName,
    is,
    shown,
    isContentEditable: editable,
    parentElement: parent,
    closest(selector) {
      const wanted = selector.split(', ');
      for (let at = self; at !== null; at = at.parentElement) if (wanted.includes(at.is)) return at;
      return null;
    },
    checkVisibility() {
      for (let at = self; at !== null; at = at.parentElement) if (!at.shown) return false;
      return true;
    },
  };
  return self;
};
/** A button inside a widget matching `widget`, shown or not. */
const inside = (widget, { shown = true } = {}) => element('BUTTON', { parent: element('DIV', { is: widget, shown }) });
const key = (target, extra = {}) => ({ target, defaultPrevented: false, ...extra });
const WIDGETS = ['[role="menu"]', '[role="menubar"]', '[role="listbox"]', '[role="combobox"]', '[role="dialog"]', '[role="alertdialog"]', '[aria-modal="true"]', 'dialog'];

test('a text field types its keys and keeps its undo; other inputs type nothing', () => {
  assert.equal(isTextEntry(null), false);
  assert.equal(isTextEntry({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEntry({ tagName: 'DIV', isContentEditable: true }), true);
  for (const type of ['text', 'search', 'number', 'email', 'password', 'date', null]) {
    assert.equal(isTextEntry(input(type)), true, `${type} input`);
  }
  for (const type of ['range', 'checkbox', 'radio', 'color', 'button', 'file', 'submit']) {
    assert.equal(isTextEntry(input(type)), false, `${type} input`);
  }
  assert.equal(isTextEntry({ tagName: 'SELECT' }), false, 'a select has no undo of its own');
});

test('a slider, a checkbox, a radio, a button or the plot leaves the keys to the page', () => {
  for (const type of ['range', 'checkbox', 'radio', 'color', 'button', 'file']) {
    assert.equal(isPageKey(key(input(type))), true, `${type} input`);
  }
  for (const tagName of ['BUTTON', 'CANVAS', 'SUMMARY', 'A', 'BODY']) {
    assert.equal(isPageKey(key(element(tagName))), true, tagName);
  }
  assert.equal(isPageKey(key(null)), true, 'no target (the window)');
});

test('a text field, a select, or a shown menu, list, combo box or dialog keeps its keys', () => {
  assert.equal(isPageKey(key(input('text'))), false);
  assert.equal(isPageKey(key(element('TEXTAREA'))), false);
  assert.equal(isPageKey(key(element('DIV', { editable: true }))), false);
  assert.equal(isPageKey(key(element('SELECT'))), false, 'a select jumps to the option a letter starts');
  for (const widget of WIDGETS) {
    assert.equal(isInKeyKeepingWidget(inside(widget)), true, widget);
    assert.equal(isPageKey(key(inside(widget))), false, widget);
  }
});

test('a widget not shown keeps no keys: a key pressed while focus has yet to leave it is the page\'s', () => {
  // Closed, `hidden`, or a closed popover, whatever its tag or role says.
  for (const widget of WIDGETS) {
    assert.equal(isInKeyKeepingWidget(inside(widget, { shown: false })), false, widget);
    assert.equal(isPageKey(key(inside(widget, { shown: false }))), true, widget);
  }
  assert.equal(isPageKey(key(element('DIALOG', { is: 'dialog', shown: false }))), true, 'a closed dialog, focused itself');
  const hiddenPanel = element('SECTION', { shown: false });
  const menuInHiddenPanel = element('DIV', { is: '[role="menu"]', parent: hiddenPanel });
  assert.equal(isPageKey(key(element('BUTTON', { parent: menuInHiddenPanel }))), true, 'a menu in a hidden panel');
  // A hidden tip in an open dialog: the dialog keeps the key from the page behind it.
  const dialog = element('DIALOG', { is: 'dialog' });
  const hiddenTip = element('DIV', { is: '[role="dialog"]', shown: false, parent: dialog });
  assert.equal(isPageKey(key(element('BUTTON', { parent: hiddenTip }))), false, 'a hidden tip in an open dialog');
});

test('a key the focused control already took is not the page\'s', () => {
  // The history list takes [ ] and / on a focused row: before, [ also zoomed
  // the camera behind it.
  assert.equal(isPageKey(key(element('DIV'), { defaultPrevented: true })), false);
});

test('no module keeps its own "is the person typing?" rule', async () => {
  // The shapes a copy takes: a tag list, a closest() over fields, a
  // named predicate.
  const copies = [
    /\[\s*'INPUT',\s*'TEXTAREA'/,
    /closest\(\s*'input,\s*textarea/,
    /\bfunction\s+is(?:Typing|TextEntry)Target\b/,
    /tagName\s*===\s*'TEXTAREA'/,
    /isContentEditable\s*\|\|\s*active\s+instanceof\s+HTMLTextAreaElement/,
  ];
  const offenders = [];
  for (const { path, relative } of sourceFiles('assets/js')) {
    if (relative === 'utils/key-ownership.js') continue;
    const source = await readFile(path, 'utf8');
    for (const pattern of copies) if (pattern.test(source)) offenders.push(`${relative}: ${pattern}`);
  }
  assert.deepEqual(offenders, [], 'decide who a key belongs to with utils/key-ownership.js');
});
