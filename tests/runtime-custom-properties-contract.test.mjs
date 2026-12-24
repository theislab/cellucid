/**
 * A custom property a script sets while the page is used does not inherit.
 *
 * A custom property inherits unless a stylesheet registers it otherwise
 * (`@property … { inherits: false }`). One that inherits and is written on
 * an element has every element under it compute its style again; written on
 * the root or on `<body>`, that is the whole document, at each write
 * (`assets/css/base/_global.css` has the rule and its reason).
 *
 * So the names the page's scripts set are compared with the names the
 * stylesheets register as not inheriting. A property that has to reach
 * elements under the one it is set on by inheritance is listed below with
 * where it is set and what reads it there; the list is held to the scripts
 * and the stylesheets too, so an entry that is no longer true fails.
 *
 * A property that does not inherit is read only by the element it is set
 * on. The lengths several parts of the page read are set on each of them
 * by one module (`app/ui/core/published-lengths.js`): the elements it sets
 * them on are compared with the rules that read them.
 */

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { PUBLISHED_LENGTH_READERS, publishLength, withdrawLength } from '../assets/js/app/ui/core/published-lengths.js';

const SCRIPTS = fileURLToPath(new URL('../assets/js/', import.meta.url));
const STYLESHEETS = fileURLToPath(new URL('../assets/css/', import.meta.url));

/**
 * The properties that inherit on purpose: each is set on one element of a
 * small part of the page and read by elements inside that part, or is set
 * once for a change that restyles the page anyway.
 */
const INHERITED = Object.freeze({
  '--agent-panel-guide': 'set on the agents\' dock while its edge is dragged; the dock\'s guide line, a pseudo-element of it, reads it',
  '--cell-info-columns': 'set on the Cell info card; the list of rows inside it reads it',
  '--cell-unread-color': 'set on the root when the view\'s background changes; the legends\' swatches read it wherever they stand',
  '--cell-zero-color': 'set on the root when the view\'s background changes; the legends\' swatches read it wherever they stand',
  '--floating-area-height': 'set on the layer the floating panels stand in; each panel in it reads it',
  '--floating-area-width': 'set on the layer the floating panels stand in; each panel in it reads it',
  '--floating-header-height': 'set on a floating panel\'s frame; the content box inside it reads it',
  '--hg-indent': 'set on a row of the history graph; the line inside it reads it',
  '--hg-row-column': 'set on a row of the history graph; its line, its rail and its details read it',
  '--hg-total': 'set on the history graph; the sizer inside it reads it',
  '--plot-halo': 'set on the root when the view\'s background changes; the names and the scale bar on the plot read it',
  '--plot-ink': 'set on the root when the view\'s background changes; the names and the scale bar on the plot read it',
  '--plot-title-room': 'set on what a plot is drawn in; the plot\'s toolbar inside it reads it',
  '--pos-height': 'set on a floating panel\'s frame; the frame and the content box inside it read it',
  '--sheet-height': 'set on the phone sheet\'s frame; the frame and the content box inside it read it',
  '--sidebar-user-width': 'set on the root while the sidebar\'s edge is dragged; it is the root\'s own token of the sidebar\'s width, which the stylesheets also set there by the window\'s width and six parts of the page read',
});

/** The lengths set on each of their readers (`app/ui/core/published-lengths.js`). */
const PUBLISHED = ['--agent-panel-inline-size', '--agent-dock-block-size', '--select-bar-block-size'];

async function filesUnder(folder, extension) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter(entry => entry.isFile() && entry.name.endsWith(extension)).map(entry => `${entry.parentPath}/${entry.name}`);
}

/** Every custom property a script sets or takes off, with the files that do. */
async function propertiesScriptsSet() {
  // The style's own calls, and the style manager's (`utils/style-manager.js`) and the published lengths'
  // (`app/ui/core/published-lengths.js`), whose first argument is the element or the document.
  const write = /\b(?:setProperty|removeProperty|setVariable|removeVariable|publishLength|withdrawLength)\(\s*(?:[^,()]+,\s*)?(['"`])(--[\w-]+)\1/g;
  const set = new Map();
  for (const file of await filesUnder(SCRIPTS, '.js')) {
    const source = await readFile(file, 'utf8');
    for (const [, , name] of source.matchAll(write)) {
      if (!set.has(name)) set.set(name, new Set());
      set.get(name).add(file.slice(SCRIPTS.length));
    }
  }
  return set;
}

/** Every registered custom property with whether it inherits. */
async function propertiesRegistered() {
  const registered = new Map();
  for (const file of await filesUnder(STYLESHEETS, '.css')) {
    const sheet = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, name, body] of sheet.matchAll(/@property\s+(--[\w-]+)\s*\{([^}]*)\}/g)) {
      const inherits = /\binherits\s*:\s*(true|false)\s*;/.exec(body);
      assert.notEqual(inherits, null, `${name} is registered without saying whether it inherits`);
      assert.equal(registered.has(name), false, `${name} is registered twice`);
      registered.set(name, inherits[1] === 'true');
    }
  }
  return registered;
}

test('every custom property a script sets is registered as one that does not inherit, or says why it inherits', async () => {
  const set = await propertiesScriptsSet();
  const registered = await propertiesRegistered();
  assert.ok(set.size > 0 && registered.size > 0, 'the scripts and the stylesheets were read');
  const inheriting = [...set].filter(([name]) => registered.get(name) !== false && !Object.hasOwn(INHERITED, name))
    .map(([name, files]) => `${name} (${[...files].join(', ')})`);
  assert.deepEqual(inheriting, [], 'register each with `inherits: false` beside the rule that reads it, and have a reader that is not the element it is set on take it by `inherit`');
  for (const name of Object.keys(INHERITED)) {
    assert.ok(set.has(name), `${name} is listed as inheriting on purpose and no script sets it`);
    assert.notEqual(registered.get(name), false, `${name} is listed as inheriting on purpose and is registered as not inheriting`);
  }
});

test('a custom property a script sets, and one a stylesheet registers, is read by a stylesheet', async () => {
  const set = await propertiesScriptsSet();
  const registered = await propertiesRegistered();
  let sheets = '';
  for (const file of await filesUnder(STYLESHEETS, '.css')) sheets += (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  const unread = [...new Set([...set.keys(), ...registered.keys()])].filter(name => !new RegExp(`var\\(\\s*${name}\\s*[,)]`).test(sheets));
  assert.deepEqual(unread, [], 'a property nothing reads is written for nothing: take its writer out');
});

test('the lengths published to several parts of the page are set on every element whose rule reads one', async () => {
  const set = await propertiesScriptsSet();
  const registered = await propertiesRegistered();
  for (const name of PUBLISHED) {
    assert.equal(registered.get(name), false, `${name} is registered as one that does not inherit`);
  }
  const reads = new RegExp(`var\\(\\s*(?:${PUBLISHED.join('|')})\\s*[,)]`);
  const readers = new Set();
  for (const file of await filesUnder(STYLESHEETS, '.css')) {
    const sheet = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!reads.test(body)) continue;
      for (const selector of selectors.split(',')) {
        // The element a rule styles: the last compound of its selector, by its id or its first class.
        const subject = selector.trim().split(/[\s>+~]+/).at(-1);
        assert.doesNotMatch(subject, /::/, `${selector.trim()} reads a published length in a pseudo-element, which takes none from its element`);
        readers.add(/^[#.][\w-]+/.exec(subject)?.[0] ?? subject);
      }
    }
  }
  assert.deepEqual([...readers].sort(), [...PUBLISHED_LENGTH_READERS].sort());
});

/** A document of elements named by one selector each, with the one watch of its body's children. */
function pageOf(selectors) {
  const element = selector => {
    const own = new Map();
    return {
      nodeType: 1,
      selector,
      matches: list => list.split(', ').includes(selector),
      style: { setProperty: (name, value) => own.set(name, value), removeProperty: name => own.delete(name) },
      own,
    };
  };
  const elements = selectors.map(element);
  const watches = new Set();
  const doc = {
    body: {},
    defaultView: {
      MutationObserver: class {
        constructor(callback) { this.callback = callback; }
        observe() { watches.add(this); }
        disconnect() { watches.delete(this); }
      },
    },
    querySelectorAll: list => elements.filter(each => each.matches(list)),
  };
  return {
    doc,
    elements,
    watches,
    /** An element joins the body. */
    join(selector) {
      const joined = element(selector);
      elements.push(joined);
      for (const watch of watches) watch.callback([{ addedNodes: [joined, { nodeType: 3 }] }]);
      return joined;
    },
  };
}

test('a published length is set on every reader in the page and on one that joins later, on nothing else, and taken off them all', () => {
  const page = pageOf(['#glcanvas', '.notification-center', '#sidebar']);
  const [canvas, cards, sidebar] = page.elements;
  publishLength(page.doc, '--agent-panel-inline-size', '400px');
  publishLength(page.doc, '--select-bar-block-size', '96px');
  assert.deepEqual([...canvas.own], [['--agent-panel-inline-size', '400px'], ['--select-bar-block-size', '96px']]);
  assert.deepEqual([...cards.own], [...canvas.own]);
  assert.equal(sidebar.own.size, 0, 'an element that reads none is given none');
  // A reader made later takes what is published now; another element that joins takes nothing.
  const tour = page.join('.history-tour-bar');
  const other = page.join('.something-else');
  assert.deepEqual([...tour.own], [...canvas.own]);
  assert.equal(other.own.size, 0);
  publishLength(page.doc, '--agent-panel-inline-size', '0px');
  assert.equal(tour.own.get('--agent-panel-inline-size'), '0px');
  // Taken back one at a time; with the last, the page is watched no longer.
  withdrawLength(page.doc, '--agent-panel-inline-size');
  assert.deepEqual([...canvas.own], [['--select-bar-block-size', '96px']]);
  assert.equal(page.watches.size, 1);
  withdrawLength(page.doc, '--select-bar-block-size');
  assert.equal(canvas.own.size + cards.own.size + tour.own.size, 0);
  assert.equal(page.watches.size, 0);
  assert.equal(page.join('.cinematic-caption').own.size, 0);
});
