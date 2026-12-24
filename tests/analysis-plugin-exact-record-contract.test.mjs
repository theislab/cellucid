import assert from 'node:assert/strict';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';
import test from 'node:test';

import {
  mergeOptions,
  validateOptionSchema,
  validateOptionsAgainstSchema,
} from '../assets/js/app/analysis/core/analysis-types.js';
import {
  BasePluginRegistry,
} from '../assets/js/app/analysis/core/plugin-contract.js';
import {
  PlotRegistry,
} from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import {
  AnalysisUIManager,
} from '../assets/js/app/analysis/ui/analysis-ui-manager.js';
import {
  DetailedAnalysisUI,
} from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import {
  FormBasedAnalysisUI,
} from '../assets/js/app/analysis/ui/analysis-types/base/form-based-analysis.js';
import {
  clearPlotOptions,
  renderPlotOptions,
} from '../assets/js/app/analysis/ui/components/options.js';
import { formatDecimal } from '../assets/js/app/ui/components/display-format.js';
import '../assets/js/app/analysis/plots/types/index.js';
import { cardDocument } from './helpers/card-dom.mjs';

const PROTOTYPE_PROPERTY_NAMES =
  Object.getOwnPropertyNames(Object.prototype);

function assertExactOrdinaryRecord(record, expectedKeys) {
  assert.equal(Object.getPrototypeOf(record), Object.prototype);
  assert.deepEqual(Object.keys(record), expectedKeys);
  for (const key of expectedKeys) {
    assert.equal(Object.hasOwn(record, key), true, key);
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    assert.equal(descriptor.configurable, true, key);
    assert.equal(descriptor.enumerable, true, key);
    assert.equal(descriptor.writable, true, key);
  }
}

class ExactFakeElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.attributes = new Map();
    this.children = [];
    this.className = '';
    this.dataset = {};
    this.listeners = new Map();
    this.parentNode = null;
    this.selectedIndex = -1;
    this.textContent = '';
    this.type = '';
    this.value = '';
  }

  appendChild(child) {
    this.children.push(child);
    if (child && typeof child === 'object') child.parentNode = this;
    return child;
  }

  insertBefore(child, next) {
    this.appendChild(child);
    if (next !== null) this.children.splice(this.children.indexOf(next), 0, this.children.pop());
    return child;
  }

  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
  }

  getAttribute(name) {
    return this.attributes.get(String(name)) ?? null;
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  querySelector(selector) {
    const match = /^\[data-setting-key="([^"]+)"\]$/.exec(selector);
    if (!match) return null;
    return this._descendants().find(
      element => element.dataset?.settingKey === match[1],
    ) ?? null;
  }

  querySelectorAll(selector) {
    if (!selector.startsWith('.')) return [];
    const className = selector.slice(1);
    return this._descendants().filter(element =>
      String(element.className).split(/\s+/).includes(className)
    );
  }

  _descendants() {
    const result = [];
    const pending = [...this.children];
    while (pending.length > 0) {
      const current = pending.shift();
      if (!current || typeof current !== 'object') continue;
      result.push(current);
      pending.unshift(...(current.children || []));
    }
    return result;
  }

  set innerHTML(value) {
    if (value !== '') {
      throw new TypeError('The exact fake DOM accepts only an empty innerHTML');
    }
    this.children = [];
  }

  get innerHTML() {
    return '';
  }
}

function installExactFakeDocument(t) {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement(tagName) {
      return new ExactFakeElement(tagName);
    },
    createTextNode(text) {
      return { textContent: String(text) };
    },
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
}

test('analysis option merging and validation use exact own keys recursively', () => {
  const defaultSymbol = Symbol('default option');
  const mergedDefaultSymbol = mergeOptions(
    { [defaultSymbol]: 'preserved' },
    {},
  );
  assert.equal(mergedDefaultSymbol[defaultSymbol], 'preserved');

  const overrides = Object.fromEntries(
    PROTOTYPE_PROPERTY_NAMES.map((key, index) => [
      key,
      { nested: index },
    ]),
  );
  const merged = mergeOptions({}, overrides);

  assertExactOrdinaryRecord(merged, PROTOTYPE_PROPERTY_NAMES);
  for (const [index, key] of PROTOTYPE_PROPERTY_NAMES.entries()) {
    assert.deepEqual(merged[key], { nested: index }, key);
  }

  const nested = mergeOptions(
    Object.fromEntries([
      ['outer', Object.fromEntries([['__proto__', { left: true }]])],
    ]),
    {
      outer: Object.fromEntries([
        ['__proto__', { right: true }],
      ]),
    },
  );
  assertExactOrdinaryRecord(nested.outer, ['__proto__']);
  assert.deepEqual(nested.outer.__proto__, {
    left: true,
    right: true,
  });

  const schema = Object.fromEntries(
    PROTOTYPE_PROPERTY_NAMES.map(key => [
      key,
      { type: 'text', label: key },
    ]),
  );
  assert.deepEqual(
    validateOptionsAgainstSchema({}, schema, {}),
    { valid: true, errors: [], warnings: [] },
  );
  assert.deepEqual(
    validateOptionsAgainstSchema(
      Object.fromEntries(
        PROTOTYPE_PROPERTY_NAMES.map(key => [key, 'exact']),
      ),
      schema,
      {},
    ),
    { valid: true, errors: [], warnings: [] },
  );
  assert.deepEqual(
    validateOptionsAgainstSchema(overrides, {}, {}).warnings,
    PROTOTYPE_PROPERTY_NAMES.map(key => `Unknown option: ${key}`),
  );
});

test('option schema definitions require own fields and own constraints', () => {
  const inheritedDefinition = Object.create({
    label: 'Inherited label',
    type: 'text',
  });
  assert.deepEqual(
    validateOptionSchema({ inheritedDefinition }),
    [
      'inheritedDefinition: missing type',
      'inheritedDefinition: missing label',
    ],
  );

  const selectDefinition = Object.create({
    options: [{ label: 'Inherited', value: 'inherited' }],
  });
  selectDefinition.type = 'select';
  selectDefinition.label = 'Select';
  assert.deepEqual(
    validateOptionSchema({ selectDefinition }),
    ['selectDefinition: select type requires options array'],
  );

  const numberDefinition = Object.create({ max: 1, min: 10 });
  numberDefinition.type = 'number';
  numberDefinition.label = 'Number';
  assert.deepEqual(
    validateOptionSchema({ numberDefinition }),
    [],
  );

  const requiredDefinition = Object.create({ required: true });
  requiredDefinition.type = 'text';
  requiredDefinition.label = 'Required';
  const constrainedSelect = Object.create({
    options: [{ label: 'Inherited', value: 'inherited' }],
  });
  constrainedSelect.type = 'select';
  constrainedSelect.label = 'Select';
  const constrainedNumber = Object.create({ max: 20, min: 10 });
  constrainedNumber.type = 'number';
  constrainedNumber.label = 'Number';
  const inheritedValidator = Object.create({
    validate: () => 'inherited validator ran',
  });
  inheritedValidator.type = 'text';
  inheritedValidator.label = 'Validator';
  assert.deepEqual(
    validateOptionsAgainstSchema(
      {
        constrainedNumber: 5,
        constrainedSelect: 'not-in-inherited-options',
        inheritedValidator: 'exact',
      },
      {
        constrainedNumber,
        constrainedSelect,
        inheritedValidator,
        requiredDefinition,
      },
      {},
    ),
    {
      valid: false,
      errors: ['constrainedSelect: select type requires options array'],
      warnings: [],
    },
  );
  assert.deepEqual(
    validateOptionsAgainstSchema(
      {
        constrainedNumber: 5,
        inheritedValidator: 'exact',
      },
      {
        constrainedNumber,
        inheritedValidator,
        requiredDefinition,
      },
      {},
    ),
    { valid: true, errors: [], warnings: [] },
  );

  const ownValidator = {
    label: 'Own validator',
    type: 'text',
  };
  ownValidator.validate = function() {
    return this === ownValidator
      ? 'own validator ran'
      : 'own validator receiver changed';
  };
  assert.deepEqual(
    validateOptionsAgainstSchema(
      { ownValidator: 'exact' },
      { ownValidator },
      {},
    ),
    {
      valid: false,
      errors: ['Own validator: own validator ran'],
      warnings: [],
    },
  );
});

test('plugin registries reject inherited contracts and count exact supported types', () => {
  const inheritedPlugin = Object.create({
    id: 'inherited-contract',
    name: 'Inherited contract',
    supportedTypes: ['continuous'],
    render() {},
  });
  const inheritedRegistry = new BasePluginRegistry({
    name: 'Inherited contract probe',
    pluginType: 'plot',
  });
  assert.equal(inheritedRegistry.register(inheritedPlugin), false);
  assert.equal(inheritedRegistry.has('inherited-contract'), false);

  const registry = new BasePluginRegistry({
    name: 'Exact type probe',
    pluginType: 'plugin',
  });
  assert.equal(registry.register({
    id: 'exact-type-probe',
    name: 'Exact type probe',
    supportedTypes: PROTOTYPE_PROPERTY_NAMES,
    defaultOptions: {},
    optionSchema: {},
  }), true);

  const stats = registry.getStats();
  assertExactOrdinaryRecord(stats.byType, PROTOTYPE_PROPERTY_NAMES);
  for (const type of PROTOTYPE_PROPERTY_NAMES) {
    assert.equal(stats.byType[type], 1, type);
  }
});

test('PlotRegistry preserves exact option schemas, values, and type statistics', t => {
  const pluginId = 'exact-record-probe';
  t.after(() => PlotRegistry.unregister(pluginId));
  PlotRegistry.unregister(pluginId);

  const optionSchema = Object.fromEntries(
    PROTOTYPE_PROPERTY_NAMES.map(key => {
      const definition = Object.create({ showWhen: () => false });
      definition.type = 'text';
      definition.label = key;
      return [key, definition];
    }),
  );
  const ownShowWhenDefinition = optionSchema[PROTOTYPE_PROPERTY_NAMES[0]];
  ownShowWhenDefinition.showWhen = function() {
    return this === ownShowWhenDefinition;
  };
  const defaultOptions = Object.fromEntries(
    PROTOTYPE_PROPERTY_NAMES.map((key, index) => [
      key,
      `default-${index}`,
    ]),
  );
  const baselineStats = PlotRegistry.getStats().byType;

  assert.equal(PlotRegistry.register({
    id: pluginId,
    name: 'Exact record probe',
    supportedTypes: PROTOTYPE_PROPERTY_NAMES,
    supportsLegend: false,
    defaultOptions,
    optionSchema,
    exportCSV() { return { rows: [], columns: [] }; },
    render() {},
  }), true);

  const visible = PlotRegistry.getVisibleOptions(pluginId, {});
  // Its own options, and the title every plot takes.
  assertExactOrdinaryRecord(visible, [...PROTOTYPE_PROPERTY_NAMES, 'title']);

  const overrides = Object.fromEntries(
    PROTOTYPE_PROPERTY_NAMES.map((key, index) => [
      key,
      `override-${index}`,
    ]),
  );
  const merged = PlotRegistry.mergeOptions(pluginId, overrides);
  assertExactOrdinaryRecord(merged, [...PROTOTYPE_PROPERTY_NAMES, 'title']);
  for (const [index, key] of PROTOTYPE_PROPERTY_NAMES.entries()) {
    assert.equal(merged[key], `override-${index}`, key);
  }

  const stats = PlotRegistry.getStats().byType;
  for (const type of PROTOTYPE_PROPERTY_NAMES) {
    const prior = Object.hasOwn(baselineStats, type)
      ? baselineStats[type]
      : 0;
    assert.equal(Object.hasOwn(stats, type), true, type);
    assert.equal(stats[type], prior + 1, type);
  }
});

test('a plot type without its own CSV table is refused', t => {
  const pluginId = 'no-table-probe';
  t.after(() => PlotRegistry.unregister(pluginId));
  t.mock.method(console, 'error', () => {});
  assert.equal(PlotRegistry.register({ id: pluginId, supportedTypes: ['any'], render() {} }), false);
  assert.equal(PlotRegistry.has(pluginId), false);
});

test('PlotRegistry keeps every member a plot type declares', async t => {
  const pluginId = 'own-members-probe';
  t.after(() => PlotRegistry.unregister(pluginId));
  PlotRegistry.unregister(pluginId);
  assert.equal(PlotRegistry.register({
    id: pluginId,
    supportedTypes: ['any'],
    fitTickLabels: () => false,
    summary() { return 'own helper'; },
    exportCSV() { return { rows: [], columns: [] }; },
    render() { return this.summary(); },
  }), true);
  const registered = PlotRegistry.get(pluginId);
  // A flag PlotFactory reads, and a helper a method reaches through `this`.
  assert.equal(registered.fitTickLabels(), false);
  assert.equal(registered.render(), 'own helper');

  // The plot types themselves: the dot plot names every gene and group itself,
  // the volcano's CSV reads its own summary.
  const { default: volcanoPlotDefinition } = await import('../assets/js/app/analysis/plots/types/volcanoplot.js');
  await import('../assets/js/app/analysis/plots/types/dotplot.js');
  assert.equal(PlotRegistry.get('dotplot').fitTickLabels(), false);
  assert.equal(PlotRegistry.get(volcanoPlotDefinition.id).getSummary, volcanoPlotDefinition.getSummary);
});

test('options records preserve every prototype-named option key as an own field', () => {
  const keys = PROTOTYPE_PROPERTY_NAMES.filter(name => name !== '__proto__');
  const schema = defineOptions({
    id: 'prototypeNames',
    groups: [],
    options: keys.map((key, index) => ({
      key, kind: 'number', label: `Option ${index}`, tip: 'analysis-signature', group: 'essentials', default: index,
    })),
  });
  const record = schema.normalize(schema.defaults());
  assertExactOrdinaryRecord(record, keys);
  keys.forEach((key, index) => assert.equal(record[key], index));
  assert.equal(schema.validate({}).valid, false, 'an inherited value is never read as an option');
});

test('analysis plot-option writers preserve an own __proto__ schema key', () => {
  const value = { exact: true };
  const detailed = Object.create(DetailedAnalysisUI.prototype);
  detailed._currentConfig = {
    plotType: 'exact-record-probe',
    plotOptions: {},
  };
  detailed._saveOptionsForPlotType = () => {};
  detailed._scheduleUpdate = () => {};
  detailed._handlePlotOptionChange('__proto__', value);
  assertExactOrdinaryRecord(
    detailed._currentConfig.plotOptions,
    ['__proto__'],
  );
  assert.equal(detailed._currentConfig.plotOptions.__proto__, value);
});

test('plot option rendering reads defaults and definitions only from own fields', t => {
  cardDocument(t);
  const pluginId = 'exact-default-ownership-probe';
  const definitionPluginId = 'exact-definition-ownership-probe';
  t.after(() => {
    PlotRegistry.unregister(pluginId);
    PlotRegistry.unregister(definitionPluginId);
  });
  PlotRegistry.unregister(pluginId);
  PlotRegistry.unregister(definitionPluginId);

  const optionSchema = Object.fromEntries(
    PROTOTYPE_PROPERTY_NAMES.map(key => [
      key,
      {
        type: 'select',
        label: key,
        options: [{ value: undefined, label: 'Unset' }],
      },
    ]),
  );
  assert.equal(PlotRegistry.register({
    id: pluginId,
    name: 'Exact default ownership probe',
    supportedTypes: ['continuous'],
    supportsLegend: false,
    defaultOptions: {},
    optionSchema,
    exportCSV() { return { rows: [], columns: [] }; },
    render() {},
  }), true);

  const container = document.createElement('div');
  renderPlotOptions(
    container,
    pluginId,
    {},
    () => {},
    { idPrefix: 'exact-defaults' },
  );

  // Its own options, then the fold of the names every plot takes.
  const rows = container.children.slice(0, -1);
  assert.equal(rows.length, PROTOTYPE_PROPERTY_NAMES.length);
  for (const [index, row] of rows.entries()) {
    const select = row.children[1];
    assert.equal(select.selectedIndex, 0, PROTOTYPE_PROPERTY_NAMES[index]);
    assert.equal(select.children.length, 1, PROTOTYPE_PROPERTY_NAMES[index]);
  }

  const inheritedDefinition = Object.create({
    placeholder: { inherited: true },
  });
  inheritedDefinition.type = 'text';
  inheritedDefinition.label = 'Exact text';
  assert.equal(PlotRegistry.register({
    id: definitionPluginId,
    name: 'Exact definition ownership probe',
    supportedTypes: ['continuous'],
    supportsLegend: false,
    defaultOptions: { exactText: 'own default' },
    optionSchema: { exactText: inheritedDefinition },
    exportCSV() { return { rows: [], columns: [] }; },
    render() {},
  }), true);

  const definitionContainer = document.createElement('div');
  renderPlotOptions(
    definitionContainer,
    definitionPluginId,
    {},
    () => {},
    { idPrefix: 'exact-definition' },
  );
  const textInput = definitionContainer.children[0].children[1];
  assert.equal(textInput.value, 'own default');
  assert.equal(textInput.placeholder, 'Automatic', 'its own, or what an empty one stands for');

  for (const currentValue of [null, undefined]) {
    const nullishContainer = document.createElement('div');
    renderPlotOptions(
      nullishContainer,
      definitionPluginId,
      { exactText: currentValue },
      () => {},
      {
        idPrefix: currentValue === null
          ? 'exact-null-current'
          : 'exact-undefined-current',
      },
    );
    const fallbackInput = nullishContainer.children[0].children[1];
    assert.equal(fallbackInput.value, 'own default');
    assert.equal(fallbackInput.placeholder, 'Automatic');
  }
});

test('a plot option still offered stays the control it was, whatever another changes', t => {
  const { body } = cardDocument(t);
  const pluginId = 'kept-plot-options-probe';
  t.after(() => PlotRegistry.unregister(pluginId));
  const choices = [{ value: 'auto', label: 'Automatic' }, { value: 'fixed', label: 'Fixed' }];
  PlotRegistry.register({
    id: pluginId,
    name: 'Kept options probe',
    supportedTypes: ['continuous'],
    supportsLegend: false,
    defaultOptions: { range: 'fixed', low: -3, reverse: false, size: 0.5, title: '' },
    optionSchema: {
      range: { type: 'select', label: 'Range', options: choices },
      low: { type: 'range', label: 'Low', min: -6, max: 6, step: 0.1, showWhen: options => options.range !== 'auto' },
      reverse: { type: 'checkbox', label: 'Reverse' },
      size: { type: 'number', label: 'Size', min: 0, max: 2, step: 0.1 },
      title: { type: 'text', label: 'Title' },
    },
    exportCSV() { return { rows: [], columns: [] }; },
    render() {},
  });
  const panel = document.createElement('div');
  body.append(panel);
  const control = key => panel.querySelector(`#kept-analysis-opt-${key}`);
  const labels = () => panel.children.map(row => row.querySelector('label').textContent);

  // Every change shows the panel again with what the plot is asked for, as the expanded view does.
  let options = {};
  const show = () => renderPlotOptions(panel, pluginId, options, (key, value) => {
    options = { ...options, [key]: value };
    show();
  }, { idPrefix: 'kept' });
  show();
  assert.deepEqual(labels(), ['Range', 'Low', 'Reverse', 'Size', 'Title']);

  // Twenty steps of a slider by its keys: the keyboard is on it for all of them.
  const low = control('low');
  low.focus();
  for (let step = 1; step <= 20; step += 1) {
    low.change({ valueAsNumber: -3 + step / 10 });
    assert.equal(control('low'), document.activeElement, `step ${step}`);
  }
  assert.equal(options.low, -1);
  assert.equal(panel.querySelector('.slider-value').textContent, formatDecimal(-1, 1));
  for (const [key, holds] of [['reverse', { checked: true }], ['size', { value: '1.5' }], ['title', { value: 'Trends' }], ['range', { selectedIndex: 1 }]]) {
    const edited = control(key);
    edited.focus();
    edited.change(holds);
    assert.equal(control(key), document.activeElement, key);
  }
  assert.deepEqual(options, { low: -1, reverse: true, size: 1.5, title: 'Trends', range: 'fixed' });

  // What is being typed in one stands while another one, or the result, shows the panel again.
  control('title').value = 'Trends of';
  control('reverse').change({ checked: false });
  assert.equal(control('title').value, 'Trends of');

  // An option that another one hides goes, and comes back in its place with its value.
  control('range').change({ selectedIndex: 0 });
  assert.deepEqual(labels(), ['Range', 'Reverse', 'Size', 'Title']);
  control('range').change({ selectedIndex: 1 });
  assert.deepEqual(labels(), ['Range', 'Low', 'Reverse', 'Size', 'Title']);
  assert.equal(control('low').valueAsNumber, -1);

  // Undone from elsewhere, or refused: the control shows what holds.
  options = { ...options, low: -2 };
  show();
  assert.equal(control('low').valueAsNumber, -2);
  assert.throws(() => control('size').change({ value: '7' }), { code: 'plot-option-value-out-of-range' });
  show();
  assert.equal(control('size').value, '1.5');

  // Something else in the panel stays when the plot's options go.
  const beside = document.createElement('form');
  panel.prepend(beside);
  clearPlotOptions(panel);
  assert.deepEqual(panel.children, [beside]);
});

test('the options of the expanded view of Detailed follow every change of the plot asked for', t => {
  const { body } = cardDocument(t);
  const ui = new DetailedAnalysisUI({ comparisonModule: {}, dataLayer: {} });
  const panel = document.createElement('div');
  body.append(panel);
  ui._modal = { _optionsContent: panel };
  ui._scheduleUpdate = () => {};
  ui._recordPersonChange = () => {};
  const labelled = text => panel.children.find(row => row.querySelector('label').textContent === text) ?? null;

  ui._applyPlotType('boxplot');
  assert.equal(labelled('Jitter'), null, 'offered with every point drawn');
  // A person has every point drawn: what spreads the points is offered at once, and the keyboard is where it was.
  const points = labelled('Points').querySelector('select');
  points.focus();
  points.change({ selectedIndex: 3 });
  assert.notEqual(labelled('Jitter'), null);
  assert.equal(labelled('Points').querySelector('select'), document.activeElement);
  // Set by an action, or undone: the panel shows it.
  ui._applyPlotOption('markerSize', 9);
  assert.equal(labelled('Point size').querySelector('input').valueAsNumber, 9);
  ui._applyPlotType('violinplot');
  assert.equal(labelled('Box width'), null, 'the box plot’s own option went with it');
});

test('plot option rendering rejects invalid post-registration record mutations', t => {
  installExactFakeDocument(t);
  const pluginId = 'mutated-option-record-probe';
  t.after(() => PlotRegistry.unregister(pluginId));
  PlotRegistry.unregister(pluginId);

  assert.equal(PlotRegistry.register({
    id: pluginId,
    name: 'Mutated option record probe',
    supportedTypes: ['continuous'],
    supportsLegend: false,
    defaultOptions: {},
    optionSchema: {},
    exportCSV() { return { rows: [], columns: [] }; },
    render() {},
  }), true);
  const plotType = PlotRegistry.get(pluginId);

  const renderMutation = (property, value, index) => {
    plotType[property] = value;
    const container = new ExactFakeElement('div');
    try {
      renderPlotOptions(
        container,
        pluginId,
        {},
        () => {},
        { idPrefix: `mutated-${property}-${index}` },
      );
      return null;
    } catch (error) {
      return error;
    }
  };

  const invalidRecords = [null, [], 'not-an-object'];
  const schemaErrors = invalidRecords.map((value, index) =>
    renderMutation('optionSchema', value, index)
  );

  plotType.optionSchema = {
    enabled: { type: 'checkbox', label: 'Enabled' },
  };
  const defaultErrors = invalidRecords.map((value, index) =>
    renderMutation('defaultOptions', value, index)
  );

  assert.deepEqual({
    defaultOptions: defaultErrors.map(error => error?.code ?? null),
    optionSchema: schemaErrors.map(error => error?.code ?? null),
  }, {
    defaultOptions: invalidRecords.map(() => 'plot-default-options'),
    optionSchema: invalidRecords.map(() => 'plot-option-schema'),
  });

  plotType.optionSchema = {};
  plotType.defaultOptions = {};
  const emptyContainer = new ExactFakeElement('div');
  renderPlotOptions(
    emptyContainer,
    pluginId,
    {},
    () => {},
    { idPrefix: 'valid-empty-schema' },
  );
  // Nothing to tune draws nothing: the expanded view then offers no options column.
  assert.equal(emptyContainer.children.length, 0);
});

test('AnalysisUIManager requires own container membership for exact mode IDs', t => {
  const prototypeDescriptor = Object.getOwnPropertyDescriptor(
    Object.prototype,
    'id',
  );
  t.after(() => {
    if (prototypeDescriptor === undefined) delete Object.prototype.id;
    else {
      Object.defineProperty(
        Object.prototype,
        'id',
        prototypeDescriptor,
      );
    }
  });
  const missingManager = new AnalysisUIManager({
    containerMap: {},
    dataLayer: {},
    comparisonModule: {},
  });
  missingManager.register({
    id: '__proto__',
    name: 'Missing exact container',
    factory() {},
  });
  missingManager.initContainers();
  assert.equal(missingManager.switchToMode('__proto__'), false, 'a mode with no container of its own is not shown');
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(Object.prototype, 'id'),
    prototypeDescriptor,
  );

  const unusableContainer = {
    classList: {},
    id: 'unchanged',
  };
  const unusableManager = new AnalysisUIManager({
    containerMap: Object.fromEntries([
      ['constructor', unusableContainer],
    ]),
    dataLayer: {},
    comparisonModule: {},
  });
  unusableManager.register({
    id: 'constructor',
    name: 'Unusable exact container',
    factory() {},
  });
  assert.throws(
    () => unusableManager.initContainers(),
    { code: 'analysis-manager-container-element' },
  );
  assert.equal(unusableContainer.id, 'unchanged');

  const classes = [];
  const attributes = new Map();
  const container = {
    classList: {
      add(...names) {
        classes.push(...names);
      },
    },
    setAttribute(name, value) {
      attributes.set(String(name), String(value));
    },
  };
  const manager = new AnalysisUIManager({
    containerMap: Object.fromEntries([['__proto__', container]]),
    dataLayer: {},
    comparisonModule: {},
  });
  const builtIn = [];
  manager.register({
    id: '__proto__',
    name: 'Exact container',
    factory(options) {
      builtIn.push(options.container);
      return { _container: options.container };
    },
  });
  manager.initContainers();

  assert.equal(manager.switchToMode('__proto__'), true);
  assert.deepEqual(builtIn, [container], 'the mode is built in the container its own key names');
  assert.equal(container.id, '__proto__-analysis-container');
  assert.deepEqual(classes, [
    '__proto__-analysis-panel',
    'analysis-panel',
  ]);
  // Analysis panels are built lazily, so their controls must stay out of the
  // exact session UI-control inventory.
  assert.equal(attributes.get('data-state-serializer-skip'), 'true');
});
