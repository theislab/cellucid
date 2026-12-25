import assert from 'node:assert/strict';
import test from 'node:test';

class FakeElement {
  constructor(tagName = 'div') {
    // A page names an element's tag in capitals (\`HTMLElement.tagName\`).
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = globalThis.document;
    this.children = [];
    this.style = { setProperty() {} };
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.textContent = '';
    this.value = '';
    this.classList = {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      },
    };
  }

  appendChild(child) {
    this.children.push(child);
    child.holder = this;
    return child;
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  replaceChildren() {
    this.children = [];
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  setCustomValidity(message) {
    this.validationMessage = message;
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }

  querySelector() {
    return null;
  }

  querySelectorAll() {
    return [];
  }

  focus() {
    this.ownerDocument.focused = this;
  }

  contains(node) {
    return node === this || this.children.some((child) => child.contains?.(node));
  }

  set innerHTML(_value) {
    this.children = [];
  }
}

const previousDocument = globalThis.document;
const previousHTMLElement = globalThis.HTMLElement;
const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
const previousCancelAnimationFrame = globalThis.cancelAnimationFrame;
globalThis.HTMLElement = FakeElement;
globalThis.document = {
  createElement: (tagName) => new FakeElement(tagName),
  createTextNode: (text) => ({ textContent: text, children: [] }),
  addEventListener() {},
};
// A slider applies its work once per animation frame. Frames here run at the
// end of the dispatching task, which is when the filter state is read.
const pendingFrames = [];
globalThis.requestAnimationFrame = (callback) => pendingFrames.push(callback);
globalThis.cancelAnimationFrame = (handle) => {
  pendingFrames[handle - 1] = null;
};
function runFrames() {
  while (pendingFrames.some(Boolean)) {
    const frames = pendingFrames.splice(0);
    for (const frame of frames) frame?.();
  }
}
test.after(() => {
  globalThis.document = previousDocument;
  globalThis.HTMLElement = previousHTMLElement;
  globalThis.requestAnimationFrame = previousRequestAnimationFrame;
  globalThis.cancelAnimationFrame = previousCancelAnimationFrame;
});

const { initLegendRenderer } = await import('../assets/js/app/ui/modules/legend-renderer.js');
const { RAW_VALUES } = await import('../assets/js/data/expression-transform.js');
const { DataStateColorMethods } = await import('../assets/js/app/state/managers/color-manager.js');
const { installFieldActions } = await import('../assets/js/app/state/actions/field-actions.js');

// The legend's controls dispatch actions (`app/actions/`): the state's own
// implementations, installed for the legend drawn last.
let removeFieldActions = null;
test.after(() => removeFieldActions?.());
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** An event as the page delivers it: to its target, then up through what holds it. */
function deliver(node, type) {
  const event = { type, target: node, stopPropagation() {} };
  for (let at = node; at !== undefined; at = at.holder) (at.listeners[type] ?? []).forEach((listener) => listener(event));
}

/**
 * The legend of one continuous field, drawn in a fake page. `gene`: a gene
 * (a var field) rather than an obs field; `countsMatrix`: the mapped matrix
 * holds counts (Data mapping's "· counts"); `totalsField`: the obs column the
 * file names as each cell's total, else null.
 */
function renderLegend(values, prepare = () => {}, { gene = false, countsMatrix = false, totalsField = null } = {}) {
  const field = {
    kind: 'continuous',
    key: 'gene',
    values: Float32Array.from(values),
    loaded: true,
  };
  const visibilityPublications = [];
  const transformsAsked = [];
  const state = {
    pointCount: values.length,
    activeFieldIndex: gene ? -1 : 0,
    activeFieldSource: gene ? 'var' : 'obs',
    activeVarFieldIndex: gene ? 0 : -1,
    obsData: { fields: gene ? [] : [field] },
    varData: { fields: gene ? [field] : [] },
    // The mapped matrix and its values as shown (`expression-values.js`).
    dataMapping: { expression: 'X' },
    getDataMapping() {
      return this.dataMapping;
    },
    mappingMatrixHoldsCounts() {
      return countsMatrix;
    },
    getExpressionTransform() {
      return { ...RAW_VALUES, proteins: 'raw' };
    },
    getShownExpressionTransform() {
      return RAW_VALUES;
    },
    // Every gene is of the mapped matrix (`modality-features.js`).
    mappingOfGeneField() {
      return this.dataMapping;
    },
    valuesShownOf: () => RAW_VALUES,
    geneSampleOfField: () => null,
    expressionTransformOffer() {
      return countsMatrix ? { offered: true, reason: null } : { offered: false, reason: 'X does not hold counts.' };
    },
    cellTotalsPlan() {
      return { refused: [], unasked: null, ...(totalsField === null ? { field: null, over: null, genes: 1 } : { field: totalsField, over: 'all genes', genes: 0 }) };
    },
    async setExpressionTransform(asked) {
      transformsAsked.push(asked);
      return { changed: true, shown: asked, dropped: [] };
    },
    _signedColumns: null,
    // The views and what they are drawn on, as a DataState has them.
    _cellBackground: [1, 1, 1],
    viewContexts: new Map(),
    colorsArray: new Uint8Array(values.length * 4),
    categoryTransparency: new Uint8Array(values.length).fill(1),
    getActiveField() {
      return field;
    },
    getContinuousFieldRef() {
      return { field };
    },
    getLegendModel(target, options) {
      return this.updateLegendState(target, options);
    },
    getContinuousColormaps() {
      return [];
    },
    getFilteredCount() {
      const { min, max } = field._continuousFilter;
      return { shown: values.filter(value => value >= min && value <= max).length, total: values.length };
    },
    computeGlobalVisibility() {
      visibilityPublications.push({ ...field._continuousFilter });
    },
    // The cells whose value the published range keeps, as `getFilteredCount` counts them.
    getFilteredCount() {
      const range = field._continuousFilter;
      const shown = field.values.reduce((count, value) => count + (value >= range.min && value <= range.max ? 1 : 0), 0);
      return { shown, total: values.length };
    },
    _pushColorsToViewer() {},
    _syncActiveContext() {},
    on() {
      return () => {};
    },
    getActiveViewId() {
      return 'live';
    },
    getDatasetGeneration() {
      return 0;
    },
    getFields() {
      return this.obsData.fields;
    },
    getVarFields() {
      return this.varData.fields;
    },
    // A DataState is an event emitter: a color change says so (`colors:changed`).
    emit() {},
  };
  for (const name of Object.getOwnPropertyNames(DataStateColorMethods.prototype)) {
    if (name !== 'constructor') state[name] = DataStateColorMethods.prototype[name];
  }
  state.ensureContinuousMetadata(field);
  prepare(field);
  const proxy = new Proxy(state, {
    get(target, key) {
      return key in target ? target[key] : () => {};
    },
  });
  const legendEl = new FakeElement();
  legendEl.ownerDocument = {
    defaultView: {
      HTMLElement: FakeElement,
      HTMLButtonElement: FakeElement,
      addEventListener() {},
    },
    createElement: (tagName) => new FakeElement(tagName),
  };
  removeFieldActions?.();
  removeFieldActions = installFieldActions({ state: proxy });
  const legend = initLegendRenderer({
    state: proxy,
    viewer: null,
    dom: { legendEl, legendVisibilityEl: new FakeElement(), legendShowAllBtn: new FakeElement(), legendHideAllBtn: new FakeElement(), optionsContainer: new FakeElement() },
    dataSourceManager: { getCurrentIdentityId: () => null },
  });
  legend.render(field);
  const nodes = [];
  (function walk(node) {
    nodes.push(node);
    node.children.forEach(walk);
  })(legendEl);
  const sliders = nodes.filter((node) => node.tagName === 'INPUT' && node.type === 'range');
  const boxes = nodes.filter((node) => node.tagName === 'INPUT' && node.type === 'text');
  const buttons = nodes.filter((node) => node.tagName === 'BUTTON');
  const switchNamed = (label) => buttons.find((node) => node.attributes.role === 'switch' && node.children.some((child) => child.textContent === label));
  // The legend's controls as drawn now (a rebuild replaces them).
  const drawn = () => {
    const all = [];
    (function walk(node) {
      all.push(node);
      node.children.forEach(walk);
    })(legendEl);
    return all;
  };
  return {
    field,
    state,
    drawn,
    transformsAsked,
    // The legend drawn again (another field and back, another view, a session).
    redraw: (shown = field) => legend.render(shown),
    // Colored by nothing meanwhile: the next drawing is made anew.
    leave: () => legend.render(null),
    visibilityPublications,
    minSlider: sliders[0],
    maxSlider: sliders[1],
    minBox: boxes[0],
    maxBox: boxes[1],
    logToggle: switchNamed('Log color scale'),
    zeroGrayToggle: switchNamed('Gray for zero'),
    resetButton: buttons.find((node) => node.textContent === 'Reset'),
    // A control's change is dispatched: it has applied once the dispatch settles.
    async fire(node, type) {
      deliver(node, type);
      runFrames();
      await settle();
      runFrames();
    },
    // The event alone, as the page delivers it, nothing waited for: no frame, no dispatch settled.
    deliver,
    runFrames,
  };
}

test('a log color scale never stops the range filter from applying', async () => {
  const legend = renderLegend([0, 0.5, 5, 10]);
  await legend.fire(legend.logToggle, 'click');
  assert.equal(legend.field._useLogScale, true);

  // Max at the track's start (the zeros' step, below the smallest positive
  // value 0.5): the filter is in data units and must follow the slider.
  legend.maxSlider.value = '0';
  await legend.fire(legend.maxSlider, 'input');
  assert.deepEqual(legend.field._continuousFilter, { min: 0, max: 0 });
  // And a typed bound below it, exactly as typed.
  legend.maxBox.value = '0,3';
  await legend.fire(legend.maxBox, 'change');
  assert.deepEqual(legend.field._continuousFilter, { min: 0, max: 0.3 });
  assert.deepEqual(legend.visibilityPublications.at(-1), { min: 0, max: 0.3 });
});

test('RESET and the sliders work on a constant field', async () => {
  const legend = renderLegend([2, 2, 2]);
  assert.equal(legend.minSlider.value, '0');
  assert.equal(legend.maxSlider.value, '1000');

  await legend.fire(legend.resetButton, 'click');
  assert.deepEqual(legend.field._continuousFilter, { min: 2, max: 2 });

  legend.maxSlider.value = '400';
  await legend.fire(legend.maxSlider, 'input');
  assert.deepEqual(legend.field._continuousFilter, { min: 2, max: 2 });
});

test('the slider track ends are the exact data bounds', async () => {
  const legend = renderLegend([0.1, 0.4, 0.7]);
  legend.minSlider.value = '0';
  await legend.fire(legend.minSlider, 'input');
  legend.maxSlider.value = '1000';
  await legend.fire(legend.maxSlider, 'input');
  assert.deepEqual(
    legend.field._continuousFilter,
    { min: Math.fround(0.1), max: Math.fround(0.7) },
  );
});

test('a bound is typed exactly, a slider sets a short one, and only the moved bound changes', async () => {
  // total_counts from 500 to 100,000: a 1% step is 995 counts, so "≥ 1,500" cannot be set by it.
  const legend = renderLegend([500, 900, 1500, 2000, 40000, 100000]);
  legend.minBox.value = '1500';
  await legend.fire(legend.minBox, 'change');
  assert.deepEqual(legend.field._continuousFilter, { min: 1500, max: 100000 });
  assert.equal(legend.minSlider.value, '10', 'the slider follows the typed bound');
  // The other slider moves; the typed bound stays exactly as typed.
  legend.maxSlider.value = '500';
  await legend.fire(legend.maxSlider, 'input');
  assert.deepEqual(legend.field._continuousFilter, { min: 1500, max: 50250 });
  assert.equal(legend.maxBox.value, '50250', 'the box shows the bound applied');
  assert.equal(legend.minBox.value, '1500');
  // Text that is not a number is refused on its box, which keeps it while the bound stays; the other box still applies.
  legend.minBox.value = '1.2.3';
  await legend.fire(legend.minBox, 'change');
  assert.match(legend.minBox.validationMessage, /^Minimum must be a number/);
  legend.maxBox.value = '50000';
  await legend.fire(legend.maxBox, 'change');
  assert.deepEqual([legend.minBox.value, legend.minBox.getAttribute('aria-invalid')], ['1.2.3', 'true']);
  assert.deepEqual(legend.field._continuousFilter, { min: 1500, max: 50000 });
  // A bound set elsewhere is shown over it.
  legend.state.applyContinuousFilter(legend.field, 2000, 50000);
  legend.redraw();
  assert.deepEqual([legend.minBox.value, legend.minBox.getAttribute('aria-invalid')], ['2000', null]);
  // A bound past the data is the data's end; a minimum past the maximum moves it.
  legend.minBox.value = '70000';
  await legend.fire(legend.minBox, 'change');
  assert.deepEqual(legend.field._continuousFilter, { min: 70000, max: 70000 });
});

test("a session's exact bounds are shown exactly and survive the other slider moving", async () => {
  const legend = renderLegend([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], (field) => {
    field._continuousFilter.min = 1.234;
    field._continuousFilter.max = 8.765;
  });
  assert.equal(legend.minBox.value, '1.234');
  assert.equal(legend.maxBox.value, '8.765');
  legend.maxSlider.value = '900';
  await legend.fire(legend.maxSlider, 'input');
  assert.deepEqual(legend.field._continuousFilter, { min: 1.234, max: 9 });
});

// Each value a control pushes is dispatched in turn and settles later
// (`createLatestDispatch`): what the person does meanwhile is theirs, and the
// legend's own value settling never writes over it.
const TEN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
async function settleAll(legend) {
  for (let round = 0; round < 4; round += 1) {
    await settle();
    legend.runFrames();
  }
}

test('a slider moved on before its last value applied keeps where it was moved', async () => {
  const legend = renderLegend(TEN);
  legend.maxSlider.value = '500';
  legend.deliver(legend.maxSlider, 'input');
  legend.runFrames();
  // Moved on; that value's frame comes after the 5 dispatched has settled.
  legend.maxSlider.value = '700';
  legend.deliver(legend.maxSlider, 'input');
  await settle();
  await settle();
  legend.runFrames();
  legend.deliver(legend.maxSlider, 'change');
  await settleAll(legend);
  assert.equal(legend.maxSlider.value, '700');
  assert.deepEqual(legend.field._continuousFilter, { min: 0, max: 7 });
});

test('a bound typed while the other bound applies stays as typed, and applies when committed', async () => {
  const legend = renderLegend(TEN);
  legend.minBox.value = '2';
  legend.deliver(legend.minBox, 'change');
  legend.maxBox.value = '8.5';
  legend.deliver(legend.maxBox, 'input');
  await settleAll(legend);
  assert.deepEqual(legend.field._continuousFilter, { min: 2, max: 10 });
  assert.equal(legend.maxBox.value, '8.5');
  legend.deliver(legend.maxBox, 'change');
  await settleAll(legend);
  assert.deepEqual(legend.field._continuousFilter, { min: 2, max: 8.5 });
});

test('a range set elsewhere while a bound is typed is shown, the box once the typing ends', async () => {
  const legend = renderLegend(TEN);
  legend.maxBox.value = '8.5';
  legend.deliver(legend.maxBox, 'input');
  // An undo, an agent: the legend follows the state in place.
  legend.state.applyContinuousFilter(legend.field, 1, 9);
  legend.redraw();
  assert.equal(legend.minBox.value, '1');
  assert.equal(legend.minSlider.value, '100');
  assert.equal(legend.maxBox.value, '8.5');
  // Left without committing: the box shows the range in force.
  legend.deliver(legend.maxBox, 'focusout');
  await settle();
  assert.equal(legend.maxBox.value, '9');
  assert.deepEqual(legend.field._continuousFilter, { min: 1, max: 9 });
});

test('more cells read, the range reaches further in the legend that stands: the open palettes, a bound half typed and one not filtered yet stay', async () => {
  const legend = renderLegend(TEN);
  /** The first cells' values are followed by others, as when genes are read for more cells. */
  const readTo = (values) => {
    const { field, state } = legend;
    const { min, max } = field._continuousFilter;
    const whole = min === field._continuousStats.min && max === field._continuousStats.max;
    for (const name of ['_continuousStats', '_positiveStats', '_continuousFilter']) delete field[name];
    field.values = Float32Array.from(values);
    state.pointCount = values.length;
    state.colorsArray = new Uint8Array(values.length * 4);
    state.categoryTransparency = new Uint8Array(values.length).fill(1);
    state.ensureContinuousMetadata(field);
    if (!whole) field._continuousFilter = { min, max };
    legend.redraw();
  };
  await press(paletteBar(legend));
  const [bar, plasma] = [paletteBar(legend), paletteOption(legend, 'Plasma')];
  legend.minBox.value = '2';
  legend.deliver(legend.minBox, 'input');
  readTo([...TEN, 20]);
  assert.equal(paletteBar(legend), bar);
  assert.equal(bar.attributes['aria-expanded'], 'true');
  assert.equal(paletteOption(legend, 'Plasma'), plasma);
  assert.equal(legend.minBox.value, '2');
  assert.equal(legend.maxBox.value, '20');
  assert.equal(legend.maxSlider.value, '1000');
  // Entered, it is a bound of the further range; the other end is the data's.
  legend.deliver(legend.minBox, 'change');
  await settleAll(legend);
  assert.deepEqual(legend.field._continuousFilter, { min: 2, max: 20 });
  assert.equal(legend.minSlider.value, '100');
  // Live filtering off: a bound moved and not filtered yet stays, too.
  await legend.fire(liveSwitch(legend), 'click');
  legend.minBox.value = '5';
  await legend.fire(legend.minBox, 'change');
  readTo([...TEN, 20, 50]);
  assert.equal(legend.minBox.value, '5');
  assert.equal(legend.minSlider.value, '100');
  assert.equal(legend.maxBox.value, '20');
  assert.equal(legend.maxSlider.value, '400');
});

test('a gene shown in other values, or in another view, has their range in the legend that stands; another field has a legend of its own', async () => {
  const legend = renderLegend(TEN);
  await legend.fire(liveSwitch(legend), 'click');
  legend.minBox.value = '5';
  await legend.fire(legend.minBox, 'change');
  const bar = paletteBar(legend);
  /** The view shows `values` of the field `key`, held by another object. */
  const show = (key, values) => {
    const shown = { kind: 'continuous', key, values: Float32Array.from(values), loaded: true };
    legend.state.getActiveField = () => shown;
    legend.state.ensureContinuousMetadata(shown);
    legend.redraw(shown);
    return shown;
  };
  show('gene', TEN.map(value => Math.log1p(value)));
  assert.equal(paletteBar(legend), bar);
  // The bound moved and not filtered was one of the values before.
  assert.equal(legend.minBox.title, '0');
  assert.equal(legend.maxBox.title, String(Math.fround(Math.log1p(10))));
  assert.equal(legend.maxSlider.value, '1000');
  show('gene', TEN);
  assert.equal(paletteBar(legend), bar);
  assert.equal(legend.maxBox.value, '10');
  show('another gene', TEN);
  assert.notEqual(paletteBar(legend), bar);
});

test('Reset is the last word over a drag whose values are still applying', async () => {
  const legend = renderLegend(TEN);
  legend.maxSlider.value = '500';
  legend.deliver(legend.maxSlider, 'input');
  legend.runFrames();
  legend.maxSlider.value = '600';
  legend.deliver(legend.maxSlider, 'input');
  legend.runFrames();
  legend.deliver(legend.maxSlider, 'change');
  legend.deliver(legend.resetButton, 'click');
  await settleAll(legend);
  assert.deepEqual(legend.field._continuousFilter, { min: 0, max: 10 });
  assert.equal(legend.maxBox.value, '10');
  assert.equal(legend.maxSlider.value, '1000');
});

test('drawing the legend does not rewrite the filter it displays', () => {
  const legend = renderLegend([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], (field) => {
    field._continuousFilter.min = 1.234;
    field._continuousFilter.max = 8.765;
  });
  assert.deepEqual(legend.visibilityPublications, []);
  assert.deepEqual(legend.field._continuousFilter, { min: 1.234, max: 8.765 });
});

test('a color range asked for is drawn, the colors rescaled to it or not before; a filter leaves them as they were', () => {
  const legend = renderLegend([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const spans = () => {
    const { min, max } = legend.state.getContinuousColorDomain(legend.field);
    return [min, max];
  };
  legend.state.setContinuousColorRescale(0, false);
  legend.state.applyContinuousFilter(legend.field, 3, 8);
  assert.deepEqual(spans(), [0, 10], 'every value, whatever the filter');
  legend.state.setContinuousColorRange(0, 2, 6);
  assert.deepEqual(spans(), [2, 6]);
  assert.equal(legend.state.getLegendModel(legend.field).colorbar.usingFilter, true, 'Rescale to range is on');
});

test('a color range following a filter of "≥ 1" on counts keeps the cells at 1 colored; with gray for zero, only zeros are gray', async () => {
  const { NEUTRAL_GRAY_UINT8 } = await import('../assets/js/rendering/neutral-gray.js');
  const counts = [0, 0, 1, 1, 1, 2, 5, 9];
  const legend = renderLegend(counts);
  // Colored as a gene with gray for zero on: count data has a gray floor at its zeros.
  legend.state.activeFieldSource = 'var';
  legend.state.setContinuousZeroGray(0, true);
  legend.minBox.value = '1';
  await legend.fire(legend.minBox, 'change');
  legend.state.setContinuousColorRescale(0, true);
  legend.state.setContinuousColorRange(0, 1, 9);
  legend.state.updateColorsContinuous(legend.field, { expression: true });
  const colors = legend.state.colorsArray;
  const isGray = cell => colors[cell * 4] === NEUTRAL_GRAY_UINT8 && colors[cell * 4 + 1] === NEUTRAL_GRAY_UINT8 && colors[cell * 4 + 2] === NEUTRAL_GRAY_UINT8 && colors[cell * 4 + 3] !== 255;
  assert.deepEqual(counts.map((_, cell) => isGray(cell)), [true, true, false, false, false, false, false, false]);
  // The cells at the bound take the colormap's lowest color, opaque.
  assert.equal(colors[2 * 4 + 3], 255);
});

test('a diverging colormap over data spanning 0 is centred there; a sequential one and one-signed data are not', async () => {
  const { buildColorScaleNote } = await import('../assets/js/app/ui/modules/figure-export/components/legend-builder.js');
  const { CONTINUOUS_COLORMAPS } = await import('../assets/js/data/palettes.js');
  assert.deepEqual(
    CONTINUOUS_COLORMAPS.filter(map => map.diverging).map(map => map.id),
    ['coolwarm', 'bluered', 'spectral', 'rdylbu', 'rdbu', 'piyg', 'prgn', 'brbg', 'seismic']
  );
  // z-scores from -1 to 4: RdBu's white middle at 0, not at 1.5.
  const scaled = renderLegend([-1, 0, 2, 4], field => { field._colormapId = 'rdbu'; });
  const domain = scaled.state.getContinuousColorDomain(scaled.field);
  assert.deepEqual([domain.min, domain.max, domain.centered], [-4, 4, true]);
  const model = scaled.state.updateLegendState(scaled.field);
  assert.equal(model.colorbar.centered, true);
  assert.equal(buildColorScaleNote(model, model.colorbar.min, model.colorbar.max), 'Color scale centered at 0');
  // Numbers of two groups, one over the other: the figure's note says which side of 0 is whose, whatever the color map.
  scaled.state.adoptSignedColumns(new Map([[scaled.field.key, () => ({ above: 'more after', below: 'more before' })]]));
  const noteNow = () => {
    const now = scaled.state.updateLegendState(scaled.field);
    return buildColorScaleNote(now, now.colorbar.min, now.colorbar.max);
  };
  assert.equal(noteNow(), 'Color scale centered at 0 · Above 0: more after. Below 0: more before');
  scaled.field._colormapId = 'viridis';
  assert.equal(noteNow(), 'Above 0: more after. Below 0: more before');
  scaled.field._colormapId = 'rdbu';
  // The color of 0 is the map's middle.
  const values = Float32Array.of(-4, 0, 4);
  const { writeContinuousColors } = await import('../assets/js/app/state/managers/continuous-colors.js');
  const rdbu = CONTINUOUS_COLORMAPS.find(map => map.id === 'rdbu');
  const colors = new Uint8Array(12);
  writeContinuousColors(colors, values, domain, rdbu);
  const middle = [0, 1, 2].map(channel => Math.round(rdbu.sample(0.5)[channel] * 255));
  assert.deepEqual([...colors.subarray(4, 7)], middle);
  // Viridis, and RdBu over one-signed data, keep the data's own range.
  const sequential = renderLegend([-1, 0, 2, 4]);
  assert.deepEqual([sequential.state.getContinuousColorDomain(sequential.field).min, sequential.state.getContinuousColorDomain(sequential.field).centered], [-1, false]);
  const positive = renderLegend([1, 2, 4], field => { field._colormapId = 'rdbu'; });
  assert.deepEqual(positive.state.getContinuousColorDomain(positive.field).min, Math.fround(1));
});

test('gray for zero is on by default for a gene: its 0 is gray beneath; off, it takes the scale\'s lowest color; never for an obs field or data with negatives', async () => {
  const { NEUTRAL_GRAY_UINT8 } = await import('../assets/js/rendering/neutral-gray.js');
  const { getColormap, getColormapByteTable } = await import('../assets/js/data/palettes.js');
  const { BENEATH_ALPHA_BYTE } = await import('../assets/js/rendering/alpha-visibility.js');
  const counts = [0, 0, 1, 4];
  const legend = renderLegend(counts);
  const colors = legend.state.colorsArray;
  const gray = cell => colors[cell * 4] === NEUTRAL_GRAY_UINT8 && colors[cell * 4 + 3] === BENEATH_ALPHA_BYTE;
  // An obs field: 0 is a value, whatever the switch says.
  legend.state.updateColorsContinuous(legend.field, { expression: false });
  assert.equal(gray(0), false);
  assert.equal(legend.state.getLegendModel(legend.field).zeroGray.applies, false);
  // A gene, as it opens: zeros gray beneath, the expressing cells colored, on a linear scale.
  legend.state.varData = { fields: [legend.field] };
  legend.state.activeFieldSource = 'var';
  legend.state.updateColorsContinuous(legend.field, { expression: true });
  assert.deepEqual(counts.map((_, cell) => gray(cell)), [true, true, false, false]);
  assert.deepEqual(legend.state.getLegendModel(legend.field).zeroGray, { enabled: true, applies: true, drawn: true });
  assert.equal(legend.state.getLegendModel(legend.field).logEnabled, false);
  // Off: the lowest color, opaque.
  legend.state.setContinuousZeroGray(0, false);
  const lowest = Array.from(getColormapByteTable(getColormap(legend.state.getLegendModel(legend.field).colormap.id)).subarray(0, 3));
  assert.deepEqual(Array.from(colors.subarray(0, 3)), lowest);
  assert.equal(colors[3], 255);
  assert.deepEqual(legend.state.getLegendModel(legend.field).zeroGray, { enabled: false, applies: true, drawn: false });
  // On again.
  legend.state.setContinuousZeroGray(0, true);
  assert.deepEqual(counts.map((_, cell) => gray(cell)), [true, true, false, false]);
  assert.deepEqual(legend.state.getLegendModel(legend.field).zeroGray, { enabled: true, applies: true, drawn: true });
  // A log scale draws 0 gray either way (it has no logarithm): said by the model.
  legend.state.setContinuousZeroGray(0, false);
  legend.state.setContinuousLogScale(0, true);
  assert.equal(gray(0), true);
  assert.deepEqual(legend.state.getLegendModel(legend.field).zeroGray, { enabled: false, applies: true, drawn: true });
  assert.throws(() => legend.state.setContinuousZeroGray(0, 'yes'), { code: 'color-flag' });
  // Scaled data (negative values): no floor, the switch does not apply.
  const scaled = renderLegend([-1, 0, 2]);
  scaled.state.varData = { fields: [scaled.field] };
  scaled.state.activeFieldSource = 'var';
  scaled.state.setContinuousZeroGray(0, true);
  assert.equal(scaled.state.colorsArray[1 * 4 + 3], 255);
  assert.equal(scaled.state.getLegendModel(scaled.field).zeroGray.applies, false);
});

test('while a gene\'s zeros are gray its color scale starts where it stands out from the background, and is whole otherwise: the cells, the legend and a figure on a paper of its own', async () => {
  const { getColormap } = await import('../assets/js/data/palettes.js');
  const { colormapOnBackground } = await import('../assets/js/rendering/scale-on-background.js');
  const { BENEATH_ALPHA_BYTE } = await import('../assets/js/rendering/alpha-visibility.js');
  const dark = [0.08, 0.09, 0.1];
  const white = [1, 1, 1];
  const whole = getColormap('viridis');
  const later = colormapOnBackground(whole, dark);
  assert.notEqual(later, whole);
  const counts = [0, 1, 4, 10];
  const { state, field } = renderLegend(counts);
  Object.assign(state, { obsData: { fields: [] }, varData: { fields: [field] }, activeFieldSource: 'var', activeVarFieldIndex: 0, activeViewId: 'live' });
  field.loaded = true;
  const announced = [];
  state.emit = name => announced.push(name);
  const drawnIn = (colormap, colors, model, zerosGray, message, { placeOf = count => count / 10, from = 0 } = {}) => {
    counts.forEach((count, cell) => {
      if (count === 0 && zerosGray) assert.equal(colors[cell * 4 + 3], BENEATH_ALPHA_BYTE, `${message}: a zero is gray`);
      else assert.deepEqual(Array.from(colors.subarray(cell * 4, cell * 4 + 3)), colormap.sample(placeOf(count)).map(channel => Math.round(channel * 255)), `${message}: a cell of ${count}`);
    });
    assert.deepEqual(model.colorStops, colormap.cssStops, `${message}: the legend`);
    assert.equal(model.colorbar.min, from, `${message}: the range is the values'`);
  };
  const now = () => state.getLegendModel(field);

  state.setContinuousZeroGray(0, true);
  drawnIn(whole, state.colorsArray, now(), true, 'on white');
  state.followCellBackground(dark);
  drawnIn(later, state.colorsArray, now(), true, 'on a dark background');
  assert.deepEqual(announced.filter(name => name === 'colors:changed').length, 2, 'the legend hears of the switch and of the background');

  // A figure on white paper from the dark screen, and some of its cells.
  const paper = state.coloringOnBackground('live', white);
  assert.equal(paper.colorMap, whole.colors);
  drawnIn(whole, paper.colorsOf(state.colorsArray), state.getLegendModel(field, { background: white }), true, 'a figure on white');
  assert.deepEqual(
    Array.from(paper.colorsOf(state.colorsArray.slice(8, 16), Uint32Array.of(2, 3))),
    Array.from(paper.colorsOf(state.colorsArray).subarray(8, 16)),
    'the cells named'
  );
  assert.equal(state.coloringOnBackground('live', dark), null, 'a paper as the screen changes nothing');

  // Off: 0 is the scale's own low end, which may be as faint as it is.
  state.setContinuousZeroGray(0, false);
  drawnIn(whole, state.colorsArray, now(), false, 'the switch off');
  assert.equal(state.coloringOnBackground('live', white), null);
  // On a log scale 0 has no place and is gray, the switch off or on: the scale starts later as well.
  const log = { placeOf: count => Math.log10(count), from: 1 };
  state.setContinuousLogScale(0, true);
  drawnIn(later, state.colorsArray, now(), true, 'a log scale', log);
  drawnIn(whole, state.coloringOnBackground('live', white).colorsOf(state.colorsArray), state.getLegendModel(field, { background: white }), true, 'a figure of it on white', log);
  state.setContinuousLogScale(0, false);
  drawnIn(whole, state.colorsArray, now(), false, 'a linear scale again');
  // A field of the cells, whose 0 is a value like any other.
  state.setContinuousZeroGray(0, true);
  Object.assign(state, { obsData: { fields: [field] }, varData: { fields: [] }, activeFieldSource: 'obs', activeFieldIndex: 0 });
  state.updateColorsContinuous(field);
  drawnIn(whole, state.colorsArray, now(), false, 'a field of the cells');
  // Another background redraws only what starts elsewhere on it.
  announced.length = 0;
  state.followCellBackground(white);
  assert.deepEqual(announced, []);
});

test('a gene of a matrix of counts opens on a log scale with its zeros gray, its Values line says raw counts, and one click normalizes and logs it when the file names the cells\' totals', async () => {
  const { NEUTRAL_GRAY_UINT8 } = await import('../assets/js/rendering/neutral-gray.js');
  const { BENEATH_ALPHA_BYTE } = await import('../assets/js/rendering/alpha-visibility.js');
  const counts = [0, 0, 1, 4];
  // The status lines under the scale that name the gene's values.
  const valuesLines = (legend) => legend.drawn().filter((node) => node.attributes.role === 'status' && node.textContent.startsWith('Values')).map((node) => node.textContent);
  const normalizeButton = (legend) => legend.drawn().find((node) => node.tagName === 'BUTTON' && node.textContent === 'Normalize + log');
  const legend = renderLegend(counts, () => {}, { gene: true, countsMatrix: true, totalsField: 'total_counts' });
  // Opened, its zeros are gray beneath the cells that express it.
  legend.state.updateColorsContinuous(legend.field, { expression: true });
  const colors = legend.state.colorsArray;
  assert.deepEqual(counts.map((_, cell) => colors[cell * 4] === NEUTRAL_GRAY_UINT8 && colors[cell * 4 + 3] === BENEATH_ALPHA_BYTE), [true, true, false, false]);
  const model = legend.state.getLegendModel(legend.field);
  assert.deepEqual(model.zeroGray, { enabled: true, applies: true, drawn: true });
  assert.equal(legend.zeroGrayToggle.attributes['aria-checked'], 'true');
  // On a log scale over its counts above 0, which the legend's switch and its bar say.
  const logSwitch = legend.drawn().find((node) => node.attributes.role === 'switch' && node.children.some((child) => child.textContent === 'Log color scale'));
  assert.equal(logSwitch.attributes['aria-checked'], 'true');
  assert.deepEqual([model.logEnabled, model.scale, model.colorbar.min, model.colorbar.max], [true, 'log', 1, 4]);
  // The line under the scale names the values, and offers the one click.
  assert.deepEqual(valuesLines(legend), ['Values: raw counts']);
  assert.equal(normalizeButton(legend).hidden, false);
  await press(normalizeButton(legend));
  assert.deepEqual(legend.transformsAsked, [{ normalize: true, log1p: true, target: RAW_VALUES.target, proteins: 'raw' }]);
  // Turned off, each stays off.
  legend.state.setContinuousLogScale(0, false);
  assert.deepEqual([legend.state.getLegendModel(legend.field).logEnabled, legend.state.getLegendModel(legend.field).colorbar.min], [false, 0]);
  legend.state.setContinuousZeroGray(0, false);
  assert.deepEqual(legend.state.getLegendModel(legend.field).zeroGray, { enabled: false, applies: true, drawn: false });
  // No total named by the file: the line still says raw counts, with no one-click offer (it would read every gene).
  const unnamed = renderLegend(counts, () => {}, { gene: true, countsMatrix: true });
  assert.deepEqual(valuesLines(unnamed), ['Values: raw counts']);
  assert.equal(normalizeButton(unnamed).hidden, true);
  // A gene of a matrix that does not hold counts: a linear scale, no Values line; nor has one with no count above 0 a log scale.
  const scaled = renderLegend(counts, () => {}, { gene: true, countsMatrix: false, totalsField: 'total_counts' });
  assert.deepEqual([scaled.state.getLegendModel(scaled.field).logEnabled, scaled.state.getLegendModel(scaled.field).zeroGray.drawn], [false, true]);
  const silent = renderLegend([0, 0, 0, 0], () => {}, { gene: true, countsMatrix: true });
  assert.equal(silent.state.getLegendModel(silent.field).logEnabled, false);
  assert.deepEqual(valuesLines(scaled), []);
  assert.equal(normalizeButton(scaled).hidden, true);
  // While the change is made (cells being added end first) the button says so, also in a legend drawn again meanwhile.
  const waiting = renderLegend(counts, () => {}, { gene: true, countsMatrix: true, totalsField: 'total_counts' });
  const { promise: made, resolve: make } = Promise.withResolvers();
  waiting.state.setExpressionTransform = async asked => { await made; return { changed: true, shown: asked, dropped: [] }; };
  const pressed = normalizeButton(waiting);
  await press(pressed);
  const atWork = () => waiting.drawn().filter((node) => node.tagName === 'BUTTON' && node.textContent === 'Normalizing…');
  assert.deepEqual(atWork(), [pressed]);
  waiting.leave();
  waiting.redraw();
  const [drawnAgain, ...others] = atWork();
  assert.deepEqual([drawnAgain.disabled, drawnAgain.attributes['aria-busy'], others.length], [true, 'true', 0]);
  assert.notEqual(drawnAgain, pressed);
  make();
  await settleAll(waiting);
  assert.deepEqual(atWork(), []);
  assert.deepEqual([normalizeButton(waiting).disabled, normalizeButton(waiting).attributes['aria-busy']], [false, 'false']);
});


// A click as the page delivers it: the legend's palette controls stop it.
async function press(node) {
  node.listeners.click.forEach((listener) => listener({ target: node, stopPropagation() {} }));
  runFrames();
  await settle();
  runFrames();
}
const paletteBar = (legend) => legend.drawn().find((node) => node.className === 'colorbar-gradient');
const paletteOption = (legend, label) => legend.drawn().find((node) => String(node.className ?? '').startsWith('colormap-option') && node.children.some((child) => child.textContent === label));
const liveSwitch = (legend) => legend.drawn().find((node) => node.attributes.role === 'switch' && node.children.some((child) => child.textContent === 'Live filtering'));

test('the palette menu marks the palette the field is drawn in now, and choosing it applies it', async () => {
  const legend = renderLegend([0, 1, 2, 3]);
  await press(paletteBar(legend));
  await press(paletteOption(legend, 'Plasma'));
  assert.equal(legend.field._colormapId, 'plasma');
  // Set elsewhere (an undo, an agent): the menu marks it, and Plasma can be chosen again.
  legend.state.setContinuousColormap(0, 'viridis');
  assert.equal(legend.field._colormapId, undefined, 'the default is written nowhere');
  await press(paletteBar(legend));
  assert.equal(paletteOption(legend, 'Viridis').attributes['aria-pressed'], 'true');
  assert.equal(paletteOption(legend, 'Plasma').attributes['aria-pressed'], 'false');
  await press(paletteOption(legend, 'Plasma'));
  assert.equal(legend.field._colormapId, 'plasma');
});

test('choosing a palette keeps Live filtering off and the bounds moved but not filtered', async () => {
  const legend = renderLegend([0, 1, 2, 3, 4]);
  await legend.fire(liveSwitch(legend), 'click');
  assert.equal(liveSwitch(legend).attributes['aria-checked'], 'false');
  legend.minBox.value = '2';
  await legend.fire(legend.minBox, 'change');
  assert.deepEqual(legend.field._continuousFilter, { min: 0, max: 4 });
  await press(paletteBar(legend));
  await press(paletteOption(legend, 'Magma'));
  assert.equal(legend.field._colormapId, 'magma');
  assert.equal(liveSwitch(legend).attributes['aria-checked'], 'false');
  assert.equal(legend.drawn().find((node) => node === legend.minBox)?.value, '2');
  assert.equal(paletteBar(legend).attributes['aria-label'], 'Color palette: Magma');
});

test('Live filtering, turned off, stays off when the legend is drawn again', async () => {
  const legend = renderLegend([0, 1, 2, 3, 4]);
  await legend.fire(liveSwitch(legend), 'click');
  legend.redraw();
  assert.equal(liveSwitch(legend).attributes['aria-checked'], 'false');
  const filterButton = legend.drawn().find((node) => node.tagName === 'BUTTON' && node.textContent === 'Filter');
  assert.equal(filterButton.hidden, false);
  // A bound typed is not applied until Filter.
  const box = legend.drawn().filter((node) => node.tagName === 'INPUT' && node.type === 'text')[0];
  box.value = '3';
  await legend.fire(box, 'change');
  assert.deepEqual(legend.field._continuousFilter, { min: 0, max: 4 });
  await legend.fire(filterButton, 'click');
  assert.deepEqual(legend.field._continuousFilter, { min: 3, max: 4 });
});
