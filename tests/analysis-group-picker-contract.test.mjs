/**
 * The group picker keeps "every group" as an intent of its own: groups that
 * arrive after the picker is drawn (a field read asynchronously) are all
 * chosen, and an empty list while loading never becomes "no group chosen"
 * (`analysis/ui/components/group-picker.js`). Its button is named by the
 * field's label and the state it shows, so a screen reader hears what is
 * picked with how much of it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.style = { setProperty() {} };
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = '';
    this.value = '';
    this.scrollTop = 0;
    this.clientHeight = 280;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  insertBefore(child, before) {
    child.remove();
    child.parentNode = this;
    this.children.splice(before === null ? this.children.length : this.children.indexOf(before), 0, child);
    return child;
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  matches() { return false; }
  contains() { return false; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  get ownerDocument() { return globalThis.document; }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  focus() {}
}

globalThis.document ??= {
  defaultView: { MutationObserver: class { observe() {} disconnect() {} } },
  createElement: tag => new FakeNode(tag),
};
globalThis.window ??= { addEventListener() {}, innerWidth: 1024, innerHeight: 768 };

class HTMLInputElementStub {}
globalThis.HTMLInputElement ??= HTMLInputElementStub;

const { createGroupPicker } = await import('../assets/js/app/analysis/ui/components/group-picker.js');

const LABEL_ID = 'option-groups--1';

const GROUPS = [
  { id: 'a', name: 'A', count: 30 },
  { id: 'b', name: 'B', count: 20 },
  { id: 'c', name: 'C', count: 4 },
];

test('"all groups" holds while the groups load, and covers the groups that arrive', () => {
  const changes = [];
  const picker = createGroupPicker({ label: 'Groups', labelId: LABEL_ID, groups: [], value: { mode: 'all' }, onChange: v => changes.push(v) });
  assert.deepEqual(picker.getValue(), { mode: 'all' }, 'an empty list while loading is not "none chosen"');
  picker.setGroups(GROUPS);
  assert.deepEqual(picker.getValue(), { mode: 'all' });
  picker.setGroups([...GROUPS, { id: 'd', name: 'D', count: 9 }]);
  assert.deepEqual(picker.getValue(), { mode: 'all' }, 'a group added later is chosen too');
  assert.deepEqual(changes, [], 'loading groups changes nothing the user chose');
});

test('a chosen subset survives the groups loading late; a name that is gone is shown as missing until the next choice', () => {
  const changes = [];
  const picker = createGroupPicker({ label: 'Groups', labelId: LABEL_ID, groups: [], value: { mode: 'subset', ids: ['a', 'zz'] }, onChange: v => changes.push(v) });
  assert.deepEqual(picker.getValue(), { mode: 'subset', ids: ['a', 'zz'] });
  const state = picker.toggle.children[0];
  // What the button says, and the mark beside it: never a part of the names.
  const mark = picker.root.children[1];
  const said = () => [state.textContent, mark.hidden ? null : mark.textContent];
  const find = node => (node.listeners.has('change') ? node : node.children.map(find).find(Boolean) ?? null);
  const list = find(picker.root);
  const press = dataset => list.listeners.get('change')({ target: Object.assign(Object.create(HTMLInputElementStub.prototype), { checked: dataset.checked, dataset }) });

  picker.setGroups(GROUPS, null, ['zz']);
  assert.deepEqual([picker.getValue(), said()], [{ mode: 'subset', ids: ['a', 'zz'] }, ['A, zz', '1 missing']]);
  assert.equal(picker.toggle.getAttribute('aria-describedby'), mark.id, 'a screen reader hears it after the names');
  assert.equal(picker.toggle.getAttribute('aria-invalid'), 'true');
  // A cluster of the same number is another one: every name held is gone, and none of the groups is checked for it.
  picker.setGroups(GROUPS, null, ['a', 'zz']);
  assert.deepEqual([picker.getValue(), said()], [{ mode: 'subset', ids: ['a', 'zz'] }, ['a, zz', '2 missing']]);
  assert.deepEqual(changes, [], 'showing what is gone changes nothing the person chose');
  // The groups it was chosen among are there again.
  picker.setGroups(GROUPS, null, []);
  assert.deepEqual([picker.getValue(), said()], [{ mode: 'subset', ids: ['a'] }, ['A', null]]);
  assert.equal(picker.toggle.getAttribute('aria-invalid'), null);

  picker.setGroups(GROUPS, null, ['a']);
  press({ groupId: 'b', checked: true });
  assert.deepEqual([changes.at(-1), state.textContent], [{ mode: 'subset', ids: ['b'] }, 'B'], 'the next choice is among the groups there are');
});

test('unchecking one group leaves "all"; checking every group returns to it', () => {
  const changes = [];
  const picker = createGroupPicker({ label: 'Groups', labelId: LABEL_ID, groups: GROUPS, value: { mode: 'all' }, onChange: v => changes.push(v) });
  const find = node => (node.listeners.has('change') ? node : node.children.map(find).find(Boolean) ?? null);
  const list = find(picker.root);
  const toggleBox = (id, checked) => list.listeners.get('change')({ target: Object.assign(Object.create(HTMLInputElementStub.prototype), { checked, dataset: { groupId: id } }) });
  toggleBox('c', false);
  assert.deepEqual(changes.at(-1), { mode: 'subset', ids: ['a', 'b'] });
  toggleBox('c', true);
  assert.deepEqual(changes.at(-1), { mode: 'all' });
});

test('as a list it holds what was checked in that order, never "all", and names a row without a count alone', () => {
  const changes = [];
  const fields = ['total_counts', 'pct_mt', 'score'].map(id => ({ id, name: id }));
  const picker = createGroupPicker({ label: 'Numeric fields', labelId: LABEL_ID, noun: 'fields', asList: true, groups: fields, value: { mode: 'subset', ids: [] }, onChange: v => changes.push(v) });
  const state = picker.toggle.children[0];
  assert.equal(state.textContent, 'None');
  const find = node => (node.listeners.has('change') ? node : node.children.map(find).find(Boolean) ?? null);
  const list = find(picker.root);
  const toggleBox = (id, checked) => list.listeners.get('change')({ target: Object.assign(Object.create(HTMLInputElementStub.prototype), { checked, dataset: { groupId: id } }) });
  toggleBox('score', true);
  toggleBox('total_counts', true);
  assert.deepEqual(changes.at(-1), { mode: 'subset', ids: ['score', 'total_counts'] });
  assert.equal(state.textContent, 'score, total_counts');
  toggleBox('pct_mt', true);
  assert.deepEqual(changes.at(-1), { mode: 'subset', ids: ['score', 'total_counts', 'pct_mt'] }, 'every row checked is still a list');
  assert.equal(state.textContent, '3 of 3 fields');
});

test('the button is named by the field\'s label and the state it shows, which follow each other', () => {
  const picker = createGroupPicker({ label: 'Groups to test', labelId: LABEL_ID, groups: GROUPS, value: { mode: 'all' } });
  const [label, stateId] = picker.toggle.attributes.get('aria-labelledby').split(' ');
  assert.equal(label, LABEL_ID, 'the label the form shows names what is picked');
  const state = picker.toggle.children.find(child => child.id === stateId);
  assert.ok(state !== undefined, 'the rest of the name is the button\'s own text');
  assert.equal(state.textContent, 'All 3 groups');
  picker.setValue({ mode: 'subset', ids: ['a', 'b', 'zz'] });
  assert.equal(state.textContent, 'A, B');
  picker.setValue({ mode: 'subset', ids: [] });
  assert.equal(state.textContent, '0 of 3 groups');
  // All of two are both, and the only one is named.
  const allOf = groups => createGroupPicker({ label: 'Groups to test', labelId: LABEL_ID, groups, value: { mode: 'all' } }).toggle.children.find(child => child.id?.includes('state') || child.textContent !== '').textContent;
  assert.deepEqual([allOf(GROUPS.slice(0, 2)), allOf(GROUPS.slice(0, 1))], ['Both groups', 'A']);
  assert.throws(() => createGroupPicker({ label: 'Groups to test', groups: GROUPS }), TypeError, 'a picker without its label\'s id is refused');
});

test('a list opened by an icon button, taken as a whole: rows by name alone, one call as it closes, none for what was checked already', () => {
  const taken = [];
  const toggle = new FakeNode('button');
  toggle.setAttribute('aria-label', 'Choose statistics fields');
  const picker = createGroupPicker({
    label: 'Statistics fields',
    noun: 'fields',
    toggle,
    groups: [{ id: 'n_genes', name: 'n_genes' }, { id: 'score', name: 'score' }],
    value: { mode: 'subset', ids: ['n_genes'] },
    onClose: value => taken.push(value),
  });
  assert.equal(picker.toggle, toggle);
  assert.equal(toggle.attributes.get('aria-label'), 'Choose statistics fields', 'the button keeps its own name');
  assert.equal(toggle.title, 'Statistics fields: n_genes', 'its tooltip says what is chosen');

  const all = node => [node, ...node.children.flatMap(all)];
  const panel = picker.root.children.find(child => child.className === 'group-picker-panel');
  let shown = false;
  panel.matches = selector => selector === ':popover-open' && shown;
  panel.showPopover = () => { shown = true; panel.listeners.get('toggle')({ newState: 'open' }); };
  panel.hidePopover = () => { shown = false; panel.listeners.get('toggle')({ newState: 'closed' }); };
  panel.style.setProperty = () => {};
  toggle.getBoundingClientRect = () => ({ left: 0, top: 0, bottom: 20, width: 20 });
  const press = text => all(panel).find(node => node.tagName === 'BUTTON' && node.textContent === text).listeners.get('click')();

  picker.open();
  const row = all(panel).find(node => node.className === 'group-picker-row');
  assert.deepEqual(row.children.map(child => child.textContent), ['', 'n_genes'], 'no count and no color where there is none');
  press('All');
  assert.deepEqual(taken, [], 'nothing is taken while the list is open');
  press('Done');
  assert.deepEqual(taken, [{ mode: 'all' }]);

  picker.open();
  press('None');
  press('All');
  press('Done');
  assert.equal(taken.length, 1, 'the same fields checked again are no other choice');
});

test('a row is the same element for as long as it offers the same group: shown again, ticked elsewhere, or beside others', () => {
  const picker = createGroupPicker({ label: 'Groups', labelId: LABEL_ID, groups: GROUPS, value: { mode: 'subset', ids: ['a', 'gone'] } });
  const all = node => [node, ...node.children.flatMap(all)];
  const rows = () => Object.fromEntries(all(picker.root).filter(node => node.className === 'group-picker-row')
    .map(row => [row.dataset.groupId ?? 'gone', row]));
  const ticked = () => Object.entries(rows()).filter(([, row]) => row.children[0].checked).map(([id]) => id);
  const show = (groups, ids, gone = []) => {
    picker.setGroups(groups, null, gone);
    picker.setValue({ mode: 'subset', ids }, gone);
  };
  show(GROUPS, ['a', 'gone'], ['gone']);
  const first = rows();
  assert.deepEqual([Object.keys(first), ticked()], [['gone', 'a', 'b', 'c'], ['gone', 'a']]);

  show(GROUPS.map(group => ({ ...group })), ['a', 'gone'], ['gone']);
  assert.deepEqual(Object.entries(rows()).filter(([id, row]) => row !== first[id]), [], 'the same groups and value: every row stays');
  show(GROUPS, ['b']);
  assert.deepEqual([Object.keys(rows()), ticked()], [['a', 'b', 'c'], ['b']]);
  assert.deepEqual(Object.entries(rows()).filter(([id, row]) => row !== first[id]), [], 'another value: the rows stay, ticked as it says');
  show([{ id: 'n', name: 'N', count: 9 }, { ...GROUPS[0], count: 31 }, GROUPS[1]], ['b']);
  const next = rows();
  assert.deepEqual(Object.keys(next), ['n', 'a', 'b'], 'in the order given');
  assert.equal(next.b, first.b, 'the row of a group that stays, one more before it');
  assert.notEqual(next.a, first.a, 'the row of a group with other cells says so');
  assert.equal(next.a.children.at(-1).textContent, '31');
});
