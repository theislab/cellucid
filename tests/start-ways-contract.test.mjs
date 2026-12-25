/**
 * The rows of the start stay the rows they are for as long as their
 * dataset is listed, whatever they come to say and whatever is listed beside
 * them, so what a person presses or has the keyboard on is there when they
 * let go (`app/utils/dom-utils.js` `placeItems`). What such a list takes away
 * is held by nothing: a page open all day lists and lets go all day.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createTranscriptView } from '../assets/js/app/agent/chat/transcript-view.js';
import { syncListItems } from '../assets/js/app/ui/components/controls.js';
import { fitNames, nameList } from '../assets/js/app/ui/components/name-list.js';
import { buildVectorSection, renderVectorSection } from '../assets/js/app/ui/modules/data-mapping/groups.js';
import { initMyDatasetsMenu } from '../assets/js/app/ui/modules/my-datasets/menu.js';
import { createStart } from '../assets/js/app/ui/onboarding/start.js';
import { createStartWays } from '../assets/js/app/ui/onboarding/start-ways.js';
import { placeItems } from '../assets/js/app/utils/dom-utils.js';
import { letGo } from './helpers/collect-garbage.mjs';
import { cardDocument } from './helpers/card-dom.mjs';

const VIEW = { recent: [], samples: null, samplesProblem: null };
const recent = (id, hint) => ({ id, label: `Dataset ${id}`, hint, title: `Open ${id}` });

test('a dataset\'s row is one element while it is listed: its words change in it, others come and go around it', (t) => {
  const pressed = [];
  const ways = createStartWays(cardDocument(t), { onRecent: id => pressed.push(id), onSample: id => pressed.push(`sample ${id}`) });
  const rows = name => ways.root.querySelectorAll(name);
  ways.render({ ...VIEW, recent: [recent('a', 'now'), recent('b', '1 h ago')] });
  assert.equal(ways.root.querySelectorAll('.start-sample-row').some(row => row.localName === 'button'), false, 'only the room of the samples while they are read');
  const [a, b] = rows('.start-recent-row');
  ways.render({ ...VIEW, recent: [recent('c', 'now'), recent('b', '2 h ago')], samples: [{ id: 's', name: 'Pancreas', cells: 3696, dimensions: [2] }] });
  const [c, still] = rows('.start-recent-row');
  assert.equal(still, b);
  assert.equal(b.querySelector('.start-facts').textContent, '2 h ago');
  assert.equal(c.dataset.datasetId, 'c');
  assert.equal(a.parentNode, null);
  const [sample, ...more] = rows('.start-sample-row');
  assert.equal(more.length, 0);
  assert.equal(sample.querySelector('.start-name').textContent, 'Pancreas');
  b.click();
  sample.click();
  assert.deepEqual(pressed, ['b', 'sample s']);
});

test('the first file is the filled button until a dataset was opened, whose list then stands first', (t) => {
  const ways = createStartWays(cardDocument(t), { onRecent() {}, onSample() {} });
  const reads = () => [ways.root.querySelector('.start-recent').hidden, ways.root.querySelector('.start-open-file').classList.contains('brand-btn-primary')];
  ways.render(VIEW);
  assert.deepEqual(reads(), [true, true]);
  ways.render({ ...VIEW, recent: [recent('a', 'now')] });
  assert.deepEqual(reads(), [false, false]);
});

test('Start over is there while something is open or opening; it stops what opens, closes what is open and gives the keyboard to the list', async (t) => {
  const doc = cardDocument(t);
  doc.defaultView = {};
  const [button, next] = ['button', 'button'].map(tag => doc.body.appendChild(doc.createElement(tag)));
  let running = false;
  let open = /** @type {{id: string}|null} */ (null);
  const did = [];
  const listeners = new Set();
  const say = () => { for (const listener of listeners) listener(progress.snapshot()); };
  const progress = {
    snapshot: () => (running ? { state: 'running' } : null),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    cancel: () => { did.push('cancel'); running = false; say(); },
  };
  const start = createStart(/** @type {any} */ ({ doc, startOver: { button, next }, pickLocal: async () => null, progress }));
  assert.equal(button.hidden, true, 'nothing is open');
  running = true;
  say();
  assert.equal(button.hidden, false, 'while it opens');
  start.connect(/** @type {any} */ ({
    shown: () => open,
    followRecent: () => () => {},
    closeDataset: async () => { did.push('close'); open = null; start.refresh(); return true; },
  }));
  open = { id: 'heart' };
  start.refresh();
  button.focus();
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(did, ['cancel', 'close']);
  assert.equal(button.hidden, true);
  assert.equal(doc.activeElement, next);
  start.destroy();
  assert.equal(listeners.size, 0);
});

test('two items of one id are a fault of the list, never one row for both', (t) => {
  const doc = cardDocument(t);
  const list = doc.createElement('div');
  assert.throws(() => placeItems(list, ['a', 'a'], { idOf: item => item, draw: () => doc.createElement('p') }), RangeError);
});

/** A window whose `ResizeObserver` holds what it observes for as long as it is held itself, as Firefox's does. */
const holdingWindow = () => ({
  addEventListener() {},
  ResizeObserver: class {
    #observed = new Set();
    observe(element) { this.#observed.add(element); }
    unobserve(element) { this.#observed.delete(element); }
  },
});

/** Every list of `placeItems` that a test's document can draw, and the names of a list: how it shows the items of these ids, and what it has for them. */
const LISTS = {
  'a list of the helper alone': (doc) => {
    const list = doc.createElement('div');
    const draw = () => {
      const button = doc.createElement('button');
      button.addEventListener('click', () => button.remove());
      return button;
    };
    return { show: ids => placeItems(list, ids, { idOf: id => id, draw }), shown: () => list.children };
  },
  'names cut to their room, a list drawn whole': (doc) => {
    const list = doc.createElement('div');
    const draw = (id) => {
      const name = doc.createElement('span');
      name.textContent = id;
      return name;
    };
    let names = null;
    return {
      show: (ids) => {
        placeItems(list, ids, { idOf: id => id, draw });
        names = fitNames(list.children, names);
      },
      shown: () => list.children,
    };
  },
  'names cut to their room, the rows in view of a longer list': (doc) => {
    const names = nameList(['a', 'b', 'c', 'd']);
    const list = doc.createElement('div');
    return {
      show: (ids) => {
        placeItems(list, ids, { idOf: id => id, draw: () => doc.createElement('span'), write: names.write });
        names.keep(list.children);
      },
      shown: () => list.children,
    };
  },
  'the datasets of the start': (doc) => {
    const ways = createStartWays(doc, { onRecent() {}, onSample() {} });
    return { show: ids => ways.render({ ...VIEW, recent: ids.map(id => recent(id, 'now')) }), shown: () => ways.root.querySelectorAll('.start-recent-row') };
  },
  'the samples of the start': (doc) => {
    const ways = createStartWays(doc, { onRecent() {}, onSample() {} });
    return {
      show: ids => ways.render({ ...VIEW, samples: ids.map(id => ({ id, name: id, cells: 10, dimensions: [2] })) }),
      shown: () => ways.root.querySelectorAll('.start-sample-row'),
    };
  },
  'the menu of My datasets': (doc) => {
    const [root, button, menu, status] = ['div', 'button', 'div', 'p'].map(tag => doc.createElement(tag));
    menu.hidden = true;
    const list = initMyDatasetsMenu({ root, button, menu, status }, { onChoose() {}, onAll() {} });
    const entries = ids => ids.map(id => ({ id, name: id, source: { kind: 'sample' }, ways: [{ id }], lastOpenedAt: 1 }));
    return {
      show: ids => list.render({ entries: entries(ids), currentId: null, now: 2, way: () => 'click', note: '' }),
      shown: () => menu.querySelectorAll('.open-menu-item').slice(0, -1),
    };
  },
  'a list box of the sidebar': (doc) => {
    const list = doc.createElement('div');
    return {
      show: ids => syncListItems(list, ids.map(id => ({ id, text: id, enabled: true, noun: 'filter' })), { idKey: 'filterId', empty: null }),
      shown: () => list.querySelectorAll('.list-item'),
    };
  },
  'the vector fields one can choose': (doc) => {
    const section = buildVectorSection(doc);
    const options = ids => ids.map(id => ({ binding: { obsm: id }, label: id, usable: true, reason: null, suggested: false }));
    return {
      show: ids => renderVectorSection(section, {
        summary: '', groups: [{ embeddingKey: 'X_umap', label: 'UMAP', options: options(ids) }], selected: new Set(), disabled: false, error: '', hint: '',
      }),
      shown: () => section.list.querySelectorAll('.data-mapping-vector-option'),
    };
  },
  'the suggestions of an empty chat': (doc) => {
    const log = doc.createElement('div');
    const view = createTranscriptView({ log, onUndoTurn() {}, onSuggestion() {}, onRevealStep() {}, onEdit() {}, onRetry() {}, onCopy() {} });
    const conversation = { messages: [] };
    return {
      show: suggestions => view.render(conversation, { streaming: null, status: null, running: false, turnSteps: new Map(), toolIndex: new Map(), sentOf: () => null, usageOf: () => null, suggestions }),
      shown: () => log.querySelectorAll('.agent-chat-suggestion'),
    };
  },
};

for (const [name, listOf] of Object.entries(LISTS)) {
  test(`what a list takes away is held by nothing: ${name}`, async (t) => {
    const doc = cardDocument(t);
    doc.defaultView = holdingWindow();
    const { show, shown } = listOf(doc);
    const refs = () => [...shown()].map(element => new WeakRef(element));
    show(['a', 'b', 'c']);
    const [a, b, c] = refs();
    show(['b', 'd']);
    await letGo([a, c], 'the rows no longer listed');
    assert.equal(shown()[0], b.deref(), 'the one still listed is the row it was');
    assert.equal(shown().length, 2);
  });
}
