/**
 * `revealInSidebar` opens the sidebar for a control outside it that leads to
 * one inside it (Data mapping's way to its checklist, a gene sample's way to
 * Genes read for), from the first frame on.
 *
 * On a phone the panel starts as its peek bar. Until the sidebar controls
 * take that state over it is only the root's mark (`viewport-init.js`): the
 * toggle has no listener yet, so clicking it would do nothing. The mark is
 * dropped instead, so the panel starts open. Afterwards the toggle opens it,
 * through an action, so the sidebar opens later: the promise resolves once it
 * is shown, when a control in it can take focus (`?` would focus nothing with
 * the sidebar hidden).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { revealInSidebar } from '../assets/js/app/ui/modules/sidebar-controls.js';
import { revealGeneReadControl } from '../assets/js/app/ui/modules/gene-read-control.js';

function fakeDocument({ peek, hidden }) {
  const stored = new Map();
  const clicks = [];
  const observers = [];
  const sidebar = {
    hidden,
    classList: { contains: name => name === 'hidden' && sidebar.hidden },
  };
  // The toggle asks through an action: the sidebar opens later (`show()`).
  const toggle = { click: () => clicks.push('sidebar-toggle') };
  class FakeMutationObserver {
    constructor(callback) { this.callback = callback; this.on = false; }
    observe(target, options) {
      assert.equal(target, sidebar);
      assert.deepEqual(options, { attributes: true, attributeFilter: ['class'] });
      this.on = true;
      observers.push(this);
    }
    disconnect() { this.on = false; }
  }
  const documentOwner = {
    documentElement: { dataset: peek ? { phoneSheet: 'peek' } : {} },
    defaultView: {
      sessionStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
      MutationObserver: FakeMutationObserver,
    },
    getElementById: id => ({ sidebar, 'sidebar-toggle': toggle })[id] ?? null,
  };
  const show = () => {
    sidebar.hidden = false;
    for (const observer of observers.filter(each => each.on)) observer.callback([]);
  };
  return { documentOwner, stored, clicks, observers, show };
}

test('before the sidebar controls are wired, a phone panel starts open instead of as its peek bar', () => {
  const { documentOwner, stored, clicks } = fakeDocument({ peek: true, hidden: false });
  revealInSidebar(documentOwner, () => {});
  assert.equal('phoneSheet' in documentOwner.documentElement.dataset, false);
  // Kept for the tab, as opening it from the bar is.
  assert.equal(stored.get('cellucid:phone-sheet'), 'open');
  assert.deepEqual(clicks, []);
});

test('once wired, a closed sidebar opens through its toggle, and an open one is left alone', async () => {
  const closed = fakeDocument({ peek: false, hidden: true });
  let resolved = false;
  const shown = revealInSidebar(closed.documentOwner, () => {}).then(() => { resolved = true; });
  assert.deepEqual(closed.clicks, ['sidebar-toggle']);
  assert.equal(closed.stored.size, 0);
  // A second reveal while the first waits shares it: one toggle press.
  void revealInSidebar(closed.documentOwner, () => {});
  assert.deepEqual(closed.clicks, ['sidebar-toggle']);

  const open = fakeDocument({ peek: false, hidden: false });
  await revealInSidebar(open.documentOwner, () => {});
  assert.deepEqual(open.clicks, []);

  // The reveal resolves only once the sidebar is shown (until then it is
  // inert and nothing in it can take focus), and stops watching then.
  await Promise.resolve();
  assert.equal(resolved, false);
  closed.show();
  await shown;
  assert.equal(resolved, true);
  assert.deepEqual(closed.observers.map(observer => observer.on), [false]);
});

test('Genes read for, reached from outside a hidden sidebar: the sidebar opens first, then its section and the slider\'s focus', async () => {
  // The other ways in are walked in a browser from a hidden sidebar: `?`
  // (keyboard-menus-and-focus.spec) and Data mapping's Show (data-mapping.spec, on a phone).
  const closed = fakeDocument({ peek: false, hidden: true });
  const order = [];
  const reading = {
    expanded: false,
    getAttribute: name => (name === 'aria-expanded' ? String(reading.expanded) : null),
    click: () => { reading.expanded = !reading.expanded; order.push('section'); },
  };
  const elements = {
    'gene-read-block': { hidden: false, scrollIntoView: () => order.push('scrolled') },
    'gene-read-slider': { focus: () => order.push('focused') },
    'session-section': { open: false },
    'reading-toggle': reading,
  };
  const getElementById = closed.documentOwner.getElementById;
  closed.documentOwner.getElementById = id => elements[id] ?? getElementById(id);

  assert.equal(revealGeneReadControl(closed.documentOwner), true);
  assert.deepEqual(closed.clicks, ['sidebar-toggle']);
  await Promise.resolve();
  assert.deepEqual(order, [], 'nothing in the hidden sidebar is opened or focused');
  closed.show();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['section', 'scrolled', 'focused']);
  assert.equal(elements['session-section'].open, true);

  // No gene sample to change: the control is hidden, and nothing is opened.
  const none = fakeDocument({ peek: false, hidden: true });
  none.documentOwner.getElementById = id => (id === 'gene-read-block' ? { hidden: true } : null);
  assert.equal(revealGeneReadControl(none.documentOwner), false);
  assert.deepEqual(none.clicks, []);
});

test('revealInSidebar opens what it is given only once the sidebar is shown', async () => {
  const closed = fakeDocument({ peek: false, hidden: true });
  const order = [];
  const done = revealInSidebar(closed.documentOwner, () => { order.push('opened'); return 'focused'; });
  await Promise.resolve();
  assert.deepEqual(order, [], 'nothing opens while the sidebar action is starting');
  closed.show();
  assert.equal(await done, 'focused');
  assert.deepEqual(order, ['opened']);
});
