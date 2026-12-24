import assert from 'node:assert/strict';
import test from 'node:test';

import { initFilterControls } from '../assets/js/app/ui/modules/filter-controls.js';
import { getActions } from '../assets/js/app/actions/index.js';

const settle = () => new Promise(resolve => setImmediate(resolve));

function createElement(tagName = 'div') {
  const listeners = new Map();
  const element = {
    tagName,
    checked: false,
    children: [],
    className: '',
    dataset: {},
    attributes: {},
    textContent: '',
    parentElement: null,
    ownerDocument: {
      getElementById() {
        return null;
      },
      defaultView: {}
    },
    addEventListener(type, listener, options = {}) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          this.removeEventListener(type, listener);
        }, { once: true });
      }
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter(candidate => candidate !== listener)
      );
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attributes[name];
      if (name === 'title') this.title = '';
    },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    replaceChildren(...children) {
      this.children = [];
      for (const child of children) this.appendChild(child);
    },
    contains(node) {
      for (let current = node; current; current = current.parentElement) {
        if (current === this) return true;
      }
      return false;
    },
    closest(selector) {
      const className = selector.slice(1);
      for (let current = this; current; current = current.parentElement) {
        if (String(current.className).split(/\s+/).includes(className)) return current;
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
    listeners(type) {
      return [...(listeners.get(type) ?? [])];
    }
  };
  return element;
}

test('filter-control destroy detaches and fences the delegated list listeners', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement };
  const mutations = [];
  // A row's toggle and remove are the actions filter.enable and filter.remove,
  // naming the filter by its field and kind.
  const unprovide = [
    getActions().provide('filter.enable', ({ field, kind, enabled }) => {
      mutations.push(['toggle', `${field.source}:${field.key}:${kind}`, enabled]);
      return { enabled };
    }),
    getActions().provide('filter.remove', ({ field, kind }) => {
      mutations.push(['remove', `${field.source}:${field.key}:${kind}`]);
      return null;
    }),
  ];
  try {
    const countEl = createElement();
    const activeFiltersEl = createElement();
    const controls = initFilterControls({
      state: {
        getActiveFiltersStructured() {
          return [{ id: 'obs-category-0', source: 'obs', fieldKey: 'cell_type', type: 'category', text: 'Current filter', enabled: true }];
        },
        getFilterCellCounts() {
          return { visible: 1, available: 2 };
        },
        getFilteredCount() {
          return { shown: 1, total: 2 };
        },
        removeFilter(id) {
          mutations.push(['remove', id]);
        },
        toggleFilterEnabled(id, enabled) {
          mutations.push(['toggle', id, enabled]);
        }
      },
      viewer: {
        hasSnapshots() {
          return true;
        }
      },
      dom: { countEl, activeFiltersEl },
      callbacks: {
        onFiltersChanged() {
          mutations.push(['changed']);
        },
        onViewBadgesMaybeChanged() {
          mutations.push(['badges']);
        }
      }
    });
    controls.render();
    assert.equal(countEl.textContent, 'Showing 1 of 2 cells');
    const renderedItem = activeFiltersEl.children[0];
    assert.equal(renderedItem.dataset.filterId, 'obs-category-0');
    const checkbox = renderedItem.children[0];
    const removeButton = renderedItem.children[2];
    // Rows carry no listeners: the list delegates both interactions.
    assert.equal(checkbox.listeners('change').length, 0);
    assert.equal(removeButton.listeners('click').length, 0);
    const retainedChange = activeFiltersEl.listeners('change')[0];
    const retainedClick = activeFiltersEl.listeners('click')[0];

    mutations.length = 0;
    checkbox.checked = false;
    retainedChange({ target: checkbox });
    await settle();
    assert.deepEqual(mutations.slice(0, 2), [['toggle', 'obs:cell_type:category', false], ['changed']]);
    mutations.length = 0;

    controls.destroy();
    controls.destroy();
    assert.equal(activeFiltersEl.listeners('change').length, 0);
    assert.equal(activeFiltersEl.listeners('click').length, 0);

    retainedChange({ target: checkbox });
    retainedClick({ target: removeButton, stopPropagation() {} });
    controls.render();
    await settle();
    assert.deepEqual(mutations, []);
  } finally {
    globalThis.document = previousDocument;
    for (const remove of unprovide) remove();
  }
});

test('while a filter moves a row says the cells shown at once, and of how many once the filters rest', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previousDocument = globalThis.document;
  globalThis.document = { createElement };
  try {
    const activeFiltersEl = createElement();
    const passes = [];
    let visible = 900;
    let counted = null;
    let finish = null;
    const ended = async () => { finish(); await Promise.resolve(); await Promise.resolve(); };
    const controls = initFilterControls({
      state: {
        getActiveFiltersStructured: () => [{ id: 'obs-continuous-0', source: 'obs', fieldKey: 'score', type: 'continuous', text: 'score: 1 – 2', enabled: true }],
        getFilterCellCounts: () => ({ visible, available: counted === visible ? 1500 : null }),
        countFilterCells({ signal }) {
          passes.push(signal);
          return new Promise(resolve => { finish = () => { if (!signal.aborted) counted = visible; resolve(); }; });
        },
        getFilteredCount: () => ({ shown: visible, total: 2000 }),
      },
      viewer: { hasSnapshots: () => false },
      dom: { countEl: createElement(), activeFiltersEl },
    });
    const count = () => activeFiltersEl.children[0].children[2];
    controls.render();
    for (visible of [800, 700, 600]) {
      t.mock.timers.tick(100);
      controls.render();
      assert.equal(count().textContent, String(visible));
      assert.ok(!count().title, 'no words of a move before');
    }
    assert.equal(passes.length, 0, 'no pass while the filter moves');
    t.mock.timers.tick(150);
    assert.equal(passes.length, 1, 'one, once it rests');
    assert.ok(!count().title);
    await ended();
    assert.equal(count().title, '600 of 1,500 cells pass this filter');
    t.mock.timers.tick(1000);
    assert.equal(passes.length, 1, 'and no other');

    visible = 500;
    controls.render();
    t.mock.timers.tick(150);
    visible = 400;
    controls.render();
    assert.equal(passes[1].aborted, true, 'a move stops the count under way');
    await ended();
    assert.ok(!count().title);
    t.mock.timers.tick(150);
    await ended();
    assert.equal(count().title, '400 of 1,500 cells pass this filter');

    visible = 300;
    controls.render();
    controls.destroy();
    t.mock.timers.tick(1000);
    assert.equal(passes.length, 3, 'nothing is counted after the list is gone');
  } finally {
    globalThis.document = previousDocument;
  }
});
