import assert from 'node:assert/strict';
import test from 'node:test';

import { DOMAIN_OWNED_IDS, createUiControlSerializer } from '../assets/js/app/state-serializer/ui-controls.js';
import { SessionSerializer } from '../assets/js/app/session/session-serializer.js';

class FakeControl {
  constructor({
    id,
    tagName = 'INPUT',
    type = '',
    value = '',
    checked = false,
    options = [],
    open = false,
    summary = '',
    skipped = false,
    afterEmbedding = false,
  }) {
    this.id = id;
    this.tagName = tagName;
    this.type = type;
    this.value = value;
    this.checked = checked;
    this.options = options.map(optionValue => ({ value: optionValue }));
    this.open = open;
    this.summary = summary;
    this.skipped = skipped;
    this.afterEmbedding = afterEmbedding;
    this.events = [];
    this.dispatchFailure = null;
  }

  closest(selector) {
    if (selector === '[data-state-serializer-skip]') return this.skipped ? this : null;
    if (selector === '[data-state-serializer-after-embedding]') {
      return this.afterEmbedding ? this : null;
    }
    // Loose controls: in no section, with no readout beside them.
    if (selector === 'details.accordion-section' || selector === '.slider-row') return null;
    throw new Error(`FakeControl.closest() does not implement ${selector}`);
  }

  querySelector(selector) {
    if (selector !== 'summary' || this.tagName !== 'DETAILS') return null;
    return { textContent: this.summary };
  }

  dispatchEvent(event) {
    if (this.dispatchFailure) throw this.dispatchFailure;
    this.events.push(event.type);
    return true;
  }
}

class FakeRoot {
  constructor(controls) {
    this.controls = controls;
  }

  querySelectorAll(selector) {
    if (selector === 'input[id]') {
      return this.controls.filter(control => control.tagName === 'INPUT' && control.id);
    }
    if (selector === 'select[id]') {
      return this.controls.filter(control => control.tagName === 'SELECT' && control.id);
    }
    if (selector === 'details.accordion-section') {
      return this.controls.filter(control => control.tagName === 'DETAILS');
    }
    return [];
  }
}

function installDocument(controls) {
  const previousDocument = globalThis.document;
  const previousEvent = globalThis.Event;
  const sidebar = new FakeRoot(controls);
  const byId = new Map(controls.filter(control => control.id).map(control => [control.id, control]));
  globalThis.document = {
    getElementById(id) {
      if (id === 'floating-panels-root') return null;
      return byId.get(id) ?? null;
    },
  };
  globalThis.Event = class {
    constructor(type) {
      this.type = type;
    }
  };
  return {
    sidebar,
    restore() {
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
      if (previousEvent === undefined) delete globalThis.Event;
      else globalThis.Event = previousEvent;
    },
  };
}

test('UI restore rejects an unavailable select option before mutating any control or scheduling work', () => {
  const enabled = new FakeControl({ id: 'enabled', type: 'checkbox', checked: false });
  const mode = new FakeControl({
    id: 'mode',
    tagName: 'SELECT',
    value: 'points',
    options: ['points', 'smoke'],
  });
  const fixture = installDocument([enabled, mode]);
  const previousSetTimeout = globalThis.setTimeout;
  let scheduled = 0;
  globalThis.setTimeout = () => {
    scheduled += 1;
    return 1;
  };

  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.throws(
      () => serializer.restoreUIControls({
        enabled: { type: 'checkbox', checked: true },
        mode: { type: 'select', value: 'removed-mode' },
      }),
      { code: 'control-option-missing' },
    );
    assert.equal(enabled.checked, false);
    assert.deepEqual(enabled.events, []);
    assert.equal(scheduled, 0);
  } finally {
    globalThis.setTimeout = previousSetTimeout;
    fixture.restore();
  }
});

test('UI restore rejects missing controls instead of warning and continuing', () => {
  const fixture = installDocument([]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.throws(
      () => serializer.restoreUIControls({
        removed: { type: 'text', value: 'stale' },
      }),
      { code: 'control-unknown' },
    );
  } finally {
    fixture.restore();
  }
});

test('UI restore rejects coercive and open control records', () => {
  const enabled = new FakeControl({ id: 'enabled', type: 'checkbox', checked: false });
  const fixture = installDocument([enabled]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.throws(
      () => serializer.restoreUIControls({
        enabled: { type: 'checkbox', checked: 'false' },
      }),
      { code: 'control-checked-type' },
    );
    assert.throws(
      () => serializer.restoreUIControls({
        enabled: { type: 'checkbox', checked: false, legacyValue: 0 },
      }),
      { code: 'record-keys' },
    );
    assert.equal(enabled.checked, false);
  } finally {
    fixture.restore();
  }
});

test('UI restore propagates a control event failure', () => {
  const enabled = new FakeControl({ id: 'enabled', type: 'checkbox', checked: false });
  const failure = new Error('consumer failed');
  enabled.dispatchFailure = failure;
  const fixture = installDocument([enabled]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.throws(
      () => serializer.restoreUIControls({
        enabled: { type: 'checkbox', checked: true },
      }),
      error => error === failure,
    );
  } finally {
    fixture.restore();
  }
});

test('UI capture omits controls owned by exact domain restorers', () => {
  const navigation = new FakeControl({
    id: 'navigation-mode',
    tagName: 'SELECT',
    value: 'planar',
    options: ['planar', 'orbit', 'free'],
  });
  const theme = new FakeControl({
    id: 'theme-select',
    tagName: 'SELECT',
    value: 'light',
    options: ['light', 'dark'],
  });
  const pointerLock = new FakeControl({
    id: 'pointer-lock',
    type: 'checkbox',
    checked: true,
  });
  const fixture = installDocument([navigation, pointerLock, theme]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.deepEqual(serializer.collectUIControls(), {
      'theme-select': { type: 'select', value: 'light' },
    });
  } finally {
    fixture.restore();
  }
});

test('UI capture omits every control id a domain owner holds, whatever its type', () => {
  const theme = new FakeControl({
    id: 'theme-select',
    tagName: 'SELECT',
    value: 'light',
    options: ['light', 'dark'],
  });
  const owned = [...DOMAIN_OWNED_IDS].map(id => new FakeControl({ id, type: 'checkbox', checked: true }));
  assert.ok(owned.length > 0);
  const fixture = installDocument([...owned, theme]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.deepEqual(serializer.collectUIControls(), {
      'theme-select': { type: 'select', value: 'light' },
    });
  } finally {
    fixture.restore();
  }
});

test('UI capture requires a stable id for every serialized accordion', () => {
  const details = new FakeControl({
    id: '',
    tagName: 'DETAILS',
    summary: 'Localized title',
    open: true,
  });
  const fixture = installDocument([details]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.throws(
      () => serializer.collectUIControls(),
      { code: 'control-id-missing' },
    );
  } finally {
    fixture.restore();
  }
});

test('UI restore requires the complete current control inventory', () => {
  const enabled = new FakeControl({ id: 'enabled', type: 'checkbox', checked: false });
  const mode = new FakeControl({
    id: 'mode',
    tagName: 'SELECT',
    value: 'points',
    options: ['points', 'smoke'],
  });
  const fixture = installDocument([enabled, mode]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.throws(
      () => serializer.restoreUIControls({
        enabled: { type: 'checkbox', checked: true },
      }),
      { code: 'control-missing' },
    );
    assert.equal(enabled.checked, false);
  } finally {
    fixture.restore();
  }
});

test('UI restore applies one complete exact record synchronously', () => {
  const enabled = new FakeControl({ id: 'enabled', type: 'checkbox', checked: false });
  const mode = new FakeControl({
    id: 'mode',
    tagName: 'SELECT',
    value: 'points',
    options: ['points', 'smoke'],
  });
  const details = new FakeControl({
    id: 'visualization-section',
    tagName: 'DETAILS',
    summary: 'Visualization',
    open: true,
  });
  const fixture = installDocument([enabled, mode, details]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    serializer.restoreUIControls({
      enabled: { type: 'checkbox', checked: true },
      mode: { type: 'select', value: 'smoke' },
      'accordion:visualization-section': { type: 'details', open: false },
    });
    assert.equal(enabled.checked, true);
    assert.equal(mode.value, 'smoke');
    assert.equal(details.open, false);
    assert.deepEqual(enabled.events, ['change']);
    assert.deepEqual(mode.events, ['change']);
  } finally {
    fixture.restore();
  }
});

test('UI restore applies the complete record now and the deferred controls when asked', () => {
  const enabled = new FakeControl({
    id: 'enabled',
    type: 'checkbox',
    checked: false,
  });
  const mode = new FakeControl({
    id: 'mode',
    tagName: 'SELECT',
    value: 'points',
    options: ['points', 'smoke'],
  });
  const fixture = installDocument([enabled, mode]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const controls = {
      enabled: { type: 'checkbox', checked: true },
      mode: { type: 'select', value: 'smoke' },
    };
    const restoreDeferred = serializer.restoreUIControls(controls, {
      deferControlIds: ['mode'],
    });
    assert.equal(enabled.checked, true);
    assert.equal(mode.value, 'points');
    assert.deepEqual(mode.events, []);

    controls.mode.value = 'points';
    restoreDeferred();
    assert.equal(mode.value, 'smoke');
    assert.deepEqual(mode.events, ['change']);
  } finally {
    fixture.restore();
  }
});

test('UI restore rejects a consumer that silently reverts an exact value', () => {
  const mode = new FakeControl({
    id: 'mode',
    tagName: 'SELECT',
    value: 'points',
    options: ['points', 'smoke'],
  });
  mode.dispatchEvent = (event) => {
    mode.events.push(event.type);
    mode.value = 'points';
    return true;
  };
  const fixture = installDocument([mode]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.throws(
      () => serializer.restoreUIControls({
        mode: { type: 'select', value: 'smoke' },
      }),
      { code: 'control-value-rejected' },
    );
    assert.equal(mode.value, 'points');
    assert.deepEqual(mode.events, ['change']);
  } finally {
    fixture.restore();
  }
});

test('a control whose choices follow the embedding is checked and applied only once the embedding is back', () => {
  // A vector field is bound to one embedding, so the select lists different
  // fields per view layout. The session was saved while the active view
  // showed an embedding with `velocity_tsne`; the page restoring it shows
  // another, whose select lists `velocity_umap`. Checked against that page,
  // the record was refused; applied to it, the value was lost when the
  // embedding changed under it.
  const enabled = new FakeControl({ id: 'velocity-overlay-enabled', type: 'checkbox', afterEmbedding: true });
  const field = new FakeControl({
    id: 'velocity-field',
    tagName: 'SELECT',
    value: 'velocity_umap',
    options: ['velocity_umap'],
    afterEmbedding: true,
  });
  const theme = new FakeControl({ id: 'theme-select', tagName: 'SELECT', value: 'light', options: ['light', 'dark'] });
  const fixture = installDocument([enabled, field, theme]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const controls = {
      'velocity-overlay-enabled': { type: 'checkbox', checked: true },
      'velocity-field': { type: 'select', value: 'velocity_tsne' },
      'theme-select': { type: 'select', value: 'dark' },
    };
    // Read now, its shape is checked and its value is not held against
    // today's choices: the saved field is kept for later.
    assert.deepEqual(serializer.readSavedControls(controls), { controls, unread: [] });
    const misshapen = serializer.readSavedControls({ ...controls, 'velocity-field': { type: 'select', value: 3 } });
    assert.deepEqual(misshapen.unread.map(({ id }) => id), ['velocity-field']);
    assert.match(misshapen.unread[0].reason, /value must be a string/);

    const restoreDeferred = serializer.restoreUIControls(controls);
    assert.equal(theme.value, 'dark');
    assert.equal(enabled.checked, false);
    assert.equal(field.value, 'velocity_umap');
    assert.deepEqual(field.events, []);

    // The embedding came back and the select lists the saved field.
    field.options = [{ value: 'velocity_tsne' }];
    field.value = '';
    restoreDeferred();
    assert.equal(enabled.checked, true);
    assert.equal(field.value, 'velocity_tsne');
    assert.deepEqual(field.events, ['change']);
  } finally {
    fixture.restore();
  }
});

test('the restored choice is applied before the switch that shows it', () => {
  // A session saved with the drift overlay on, restored over a page showing
  // velocity: switched on first, the overlay began loading velocity and the
  // field change that followed left it stuck "loading". The field goes first.
  const order = [];
  const enabled = new FakeControl({ id: 'velocity-overlay-enabled', type: 'checkbox', afterEmbedding: true });
  const sync = new FakeControl({ id: 'velocity-sync-lod', type: 'checkbox', checked: true, afterEmbedding: true });
  const field = new FakeControl({
    id: 'velocity-field', tagName: 'SELECT', value: 'velocity', options: ['drift', 'velocity'], afterEmbedding: true,
  });
  const colormap = new FakeControl({
    id: 'velocity-colormap', tagName: 'SELECT', value: 'viridis', options: ['viridis', 'magma'], afterEmbedding: true,
  });
  for (const control of [enabled, sync, field, colormap]) {
    const dispatch = control.dispatchEvent.bind(control);
    control.dispatchEvent = event => {
      order.push(`${control.id}:${event.type}`);
      return dispatch(event);
    };
  }
  const fixture = installDocument([enabled, sync, field, colormap]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const restoreDeferred = serializer.restoreUIControls({
      'velocity-overlay-enabled': { type: 'checkbox', checked: true },
      'velocity-sync-lod': { type: 'checkbox', checked: false },
      'velocity-field': { type: 'select', value: 'drift' },
      'velocity-colormap': { type: 'select', value: 'magma' },
    });
    assert.deepEqual(order, []);
    restoreDeferred();
    assert.deepEqual(order, [
      'velocity-field:change',
      'velocity-colormap:change',
      'velocity-overlay-enabled:change',
      'velocity-sync-lod:change',
    ]);
  } finally {
    fixture.restore();
  }
});

test('a deferred value that the restored embedding does not offer keeps its control, is returned, and never stops the others', () => {
  const enabled = new FakeControl({ id: 'velocity-overlay-enabled', type: 'checkbox', afterEmbedding: true });
  const field = new FakeControl({
    id: 'velocity-field',
    tagName: 'SELECT',
    value: 'velocity_umap',
    options: ['velocity_umap'],
    afterEmbedding: true,
  });
  const fixture = installDocument([enabled, field]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const restoreDeferred = serializer.restoreUIControls({
      'velocity-overlay-enabled': { type: 'checkbox', checked: true },
      'velocity-field': { type: 'select', value: 'velocity_tsne' },
    });
    const unread = restoreDeferred();
    assert.deepEqual(unread.map(({ id }) => id), ['velocity-field']);
    assert.match(unread[0].reason, /option "velocity_tsne" is not available in current control "velocity-field"/);
    // The overlay switch is restored; the field keeps the one it has.
    assert.equal(enabled.checked, true);
    assert.equal(field.value, 'velocity_umap');
    assert.deepEqual(field.events, []);
  } finally {
    fixture.restore();
  }
});

test('a saved record is read one control at a time: a value refused, a control added or removed since never fails the others', () => {
  const mode = new FakeControl({ id: 'render-mode', tagName: 'SELECT', value: 'points', options: ['points', 'smoke'] });
  const fog = new FakeControl({ id: 'fog-enabled', type: 'checkbox' });
  const added = new FakeControl({ id: 'added-since', type: 'checkbox', checked: true });
  const fixture = installDocument([mode, fog, added]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const { controls, unread } = serializer.readSavedControls({
      'render-mode': { type: 'select', value: 'volume' },
      'fog-enabled': { type: 'checkbox', checked: true },
      'removed-since': { type: 'checkbox', checked: true },
    });
    // The fog switch is read; the mode keeps its value; the control added since keeps its value.
    assert.deepEqual(controls, {
      'render-mode': { type: 'select', value: 'points' },
      'fog-enabled': { type: 'checkbox', checked: true },
      'added-since': { type: 'checkbox', checked: true },
    });
    assert.deepEqual(unread.map(({ id }) => id), ['render-mode', 'removed-since']);
    assert.match(unread[0].reason, /option "volume" is not available/);
    assert.match(unread[1].reason, /no such control/);
    // The record read is complete and valid: it restores.
    serializer.restoreUIControls(controls)();
    assert.equal(fog.checked, true);
    assert.equal(mode.value, 'points');
  } finally {
    fixture.restore();
  }
});

test('a withheld control is checked, never applied, and cannot also be deferred', () => {
  const mode = new FakeControl({ id: 'render-mode', tagName: 'SELECT', value: 'points', options: ['points', 'smoke'] });
  const field = new FakeControl({ id: 'velocity-field', tagName: 'SELECT', value: '', options: [], afterEmbedding: true });
  const fixture = installDocument([mode, field]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const controls = {
      'render-mode': { type: 'select', value: 'smoke' },
      'velocity-field': { type: 'select', value: '' },
    };
    assert.throws(
      () => serializer.restoreUIControls({ ...controls, 'render-mode': { type: 'select', value: 'volume' } }, { withholdControlIds: ['render-mode'] }),
      { code: 'control-option-missing' },
    );
    const restoreDeferred = serializer.restoreUIControls(controls, { withholdControlIds: ['render-mode'] });
    restoreDeferred();
    assert.equal(mode.value, 'points');
    assert.deepEqual(mode.events, []);
    assert.throws(
      () => serializer.restoreUIControls(controls, { deferControlIds: ['render-mode'], withholdControlIds: ['render-mode'] }),
      { code: 'control-deferred-and-withheld' },
    );
    assert.throws(
      () => serializer.restoreUIControls(controls, { withholdControlIds: ['missing'] }),
      { code: 'control-deferred-unknown' },
    );
  } finally {
    fixture.restore();
  }
});

test('UI restore preserves an exact empty select when the current feature has no choices', () => {
  const unavailableField = new FakeControl({
    id: 'velocity-field',
    tagName: 'SELECT',
    value: '',
    options: [],
  });
  const fixture = installDocument([unavailableField]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    serializer.restoreUIControls({
      'velocity-field': { type: 'select', value: '' },
    });
    assert.equal(unavailableField.value, '');
    assert.deepEqual(unavailableField.events, []);
  } finally {
    fixture.restore();
  }
});

function installFilePicker({ outcome, selectedFile = null }) {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const listeners = new Map();
  let appended = 0;
  let removed = 0;
  let fileSystemPickerCalls = 0;
  let focusListenerCalls = 0;

  const input = {
    type: '',
    accept: '',
    style: {},
    files: selectedFile === null ? [] : [selectedFile],
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    remove() {
      removed += 1;
    },
    click() {
      if (outcome === 'change') {
        listeners.get('change')?.({ target: input });
      } else {
        listeners.get('cancel')?.();
      }
    },
  };

  globalThis.document = {
    createElement(tagName) {
      assert.equal(tagName, 'input');
      return input;
    },
    body: {
      appendChild(element) {
        assert.equal(element, input);
        appended += 1;
      },
    },
  };
  globalThis.window = {
    async showOpenFilePicker() {
      fileSystemPickerCalls += 1;
      return [{
        async getFile() {
          return { name: 'alternate-api.cellucid-session' };
        },
      }];
    },
    addEventListener(type) {
      if (type === 'focus') focusListenerCalls += 1;
    },
  };

  return {
    input,
    metrics() {
      return {
        appended,
        removed,
        fileSystemPickerCalls,
        focusListenerCalls,
      };
    },
    restore() {
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    },
  };
}

test('session loading uses one cross-browser file-input contract even when another picker API exists', async () => {
  const selectedFile = { name: 'current.cellucid-session' };
  const fixture = installFilePicker({ outcome: 'change', selectedFile });
  try {
    const result = await SessionSerializer.prototype.pickSessionFile.call({});
    assert.equal(result, selectedFile);
    assert.equal(fixture.input.type, 'file');
    assert.equal(fixture.input.accept, '.cellucid-session,application/octet-stream');
    assert.deepEqual(fixture.metrics(), {
      appended: 1,
      removed: 1,
      fileSystemPickerCalls: 0,
      focusListenerCalls: 0,
    });
  } finally {
    fixture.restore();
  }
});

test('session file-picker cancellation terminates once without polling', async () => {
  const fixture = installFilePicker({ outcome: 'cancel' });
  try {
    const result = await SessionSerializer.prototype.pickSessionFile.call({});
    assert.equal(result, null);
    assert.deepEqual(fixture.metrics(), {
      appended: 1,
      removed: 1,
      fileSystemPickerCalls: 0,
      focusListenerCalls: 0,
    });
  } finally {
    fixture.restore();
  }
});

test('a slider whose range follows unread data saves and restores the preference its owner keeps, whatever its range is now', () => {
  // The edge-count slider: its range is the graph's visible edges, 0 until
  // the graph is read after a reload, while the session records 250,000.
  const limit = new FakeControl({ id: 'connectivity-limit', type: 'range', value: '0' });
  limit.min = '0';
  limit.max = '0';
  limit.dataset = { sessionPreference: '120000' };
  const fixture = installDocument([limit]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.deepEqual(serializer.collectUIControls()['connectivity-limit'], { type: 'range', value: '120000' }, 'the preference, not the value shown');
    serializer.restoreUIControls({ 'connectivity-limit': { type: 'range', value: '250000' } });
    assert.equal(limit.dataset.sessionPreference, '250000', 'kept above the range shown now');
    assert.equal(limit.value, '0', 'the slider shows what the data allows; its owner does that');
    assert.deepEqual(limit.events, ['session-preference']);
    // Not a count a person can choose: the slider's smallest stop is one edge
    // or more, and 0 is the value it shows while no graph is read (what saves
    // recorded before the preference was saved), which restored would turn
    // edges on with none shown.
    for (const value of ['2.5', '0', '-1', '01', '']) {
      assert.throws(
        () => serializer.restoreUIControls({ 'connectivity-limit': { type: 'range', value } }),
        { code: 'control-preference-number' },
        `refuses ${JSON.stringify(value)}`,
      );
    }
    assert.equal(limit.dataset.sessionPreference, '250000', 'a refused preference changes nothing');
  } finally {
    fixture.restore();
  }
});

test('a slider whose preference may be "none chosen" saves its word, or a value of its range', () => {
  // The 3D lighting: `dimension` while none is set, when the slider shows
  // what the view worked in opens with; a switch of dimension is then no
  // change of the setting.
  const lighting = new FakeControl({ id: 'lighting-strength', type: 'range', value: '60' });
  lighting.min = '0';
  lighting.max = '100';
  lighting.step = '1';
  lighting.dataset = {
    sessionPreference: 'dimension', sessionPreferenceUnchosen: 'dimension', sessionPreferenceUnchosenLabel: 'Automatic',
  };
  const fixture = installDocument([lighting]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const saved = () => serializer.collectUIControls()['lighting-strength'];
    const setting = () => {
      const { kind, value, at, min, max, step, options } = serializer.readSetting('lighting-strength');
      return { kind, value, at, min, max, step, options };
    };
    const range = { kind: 'number', min: 0, max: 100, step: 1, options: [{ value: 'dimension', label: 'Automatic' }] };
    assert.deepEqual(saved(), { type: 'range', value: 'dimension' }, 'the preference, not the value shown');
    assert.deepEqual(setting(), { ...range, value: 'dimension', at: 60 }, 'and where the slider stands, so that more and less can be told');
    assert.equal(serializer.stepWords('lighting-strength').shown, 'Automatic');

    serializer.restoreUIControls({ 'lighting-strength': { type: 'range', value: '0' } });
    assert.equal(lighting.dataset.sessionPreference, '0', 'off is a value a person can set');
    assert.equal(lighting.value, '60', 'its owner shows what the preference means');
    assert.deepEqual(lighting.events, ['session-preference']);
    assert.deepEqual(setting(), { ...range, value: 0, at: undefined }, 'a number is its own place');

    serializer.setSetting('lighting-strength', 45);
    assert.deepEqual(saved(), { type: 'range', value: '45' });
    serializer.setSetting('lighting-strength', 'dimension');
    assert.deepEqual(saved(), { type: 'range', value: 'dimension' });

    for (const [value, code] of [
      ['101', 'control-value-above-maximum'],
      ['-1', 'control-value-below-minimum'],
      ['', 'control-value-not-number'],
      ['Dimension', 'control-value-not-number'],
      ['theme', 'control-value-not-number'],
      ['6e', 'control-value-not-number'],
    ]) {
      assert.throws(
        () => serializer.restoreUIControls({ 'lighting-strength': { type: 'range', value } }),
        { code },
        `refuses ${JSON.stringify(value)}`,
      );
    }
    assert.throws(() => serializer.setSetting('lighting-strength', 101), RangeError);
    assert.throws(() => serializer.setSetting('lighting-strength', 'theme'), { code: 'setting-not-number' });
    assert.equal(lighting.dataset.sessionPreference, 'dimension', 'a refused preference changes nothing');
    const read = serializer.readSavedControls({ 'lighting-strength': { type: 'range', value: '400' } });
    assert.deepEqual(read.controls['lighting-strength'], { type: 'range', value: 'dimension' });
    assert.deepEqual(read.unread.map(entry => entry.id), ['lighting-strength']);
  } finally {
    fixture.restore();
  }
});

test('a switch whose preference may be "none chosen" saves its word, never what the page turned on, or on or off as chosen', () => {
  // Level of detail: `automatic` while nobody has chosen, whatever the page turned on for this machine.
  const levels = new FakeControl({ id: 'hp-lod-enabled', type: 'checkbox', checked: true });
  levels.dataset = {
    sessionPreference: 'automatic', sessionPreferenceUnchosen: 'automatic', sessionPreferenceUnchosenLabel: 'Automatic',
  };
  const fixture = installDocument([levels]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    const saved = () => serializer.collectUIControls()['hp-lod-enabled'];
    const setting = () => {
      const { kind, value, shown, options } = serializer.readSetting('hp-lod-enabled');
      return { kind, value, shown, options };
    };
    const word = [{ value: 'automatic', label: 'Automatic' }];
    assert.deepEqual(saved(), { type: 'checkbox', checked: 'automatic' }, 'not the box shown');
    assert.deepEqual(setting(), { kind: 'switch', value: 'automatic', shown: 'on', options: word });
    assert.equal(serializer.stepWords('hp-lod-enabled').shown, 'Automatic');

    // On as the page had it, chosen now: a change of the setting.
    serializer.restoreUIControls({ 'hp-lod-enabled': { type: 'checkbox', checked: true } });
    assert.equal(levels.dataset.sessionPreference, 'on');
    assert.deepEqual(levels.events, ['session-preference']);
    assert.deepEqual(saved(), { type: 'checkbox', checked: true });
    assert.equal(serializer.stepWords('hp-lod-enabled').shown, null, 'on and off the step says itself');
    serializer.setSetting('hp-lod-enabled', false);
    assert.deepEqual(saved(), { type: 'checkbox', checked: false });
    serializer.setSetting('hp-lod-enabled', 'automatic');
    assert.deepEqual(saved(), { type: 'checkbox', checked: 'automatic' });

    for (const checked of ['on', 'Automatic', '', null, 1]) {
      assert.throws(
        () => serializer.restoreUIControls({ 'hp-lod-enabled': { type: 'checkbox', checked } }),
        { code: 'control-checked-type' },
        `refuses ${JSON.stringify(checked)}`,
      );
    }
    assert.throws(() => serializer.setSetting('hp-lod-enabled', 'on'), { code: 'setting-not-switch-value' });
    assert.equal(levels.dataset.sessionPreference, 'automatic', 'a refused preference changes nothing');
  } finally {
    fixture.restore();
  }
});

test('a select whose preference may be "none chosen" saves and restores the preference, not the option it shows', () => {
  // The Background: `theme` while no background is chosen, when the select
  // shows the theme's own; a theme change is then no change of the setting.
  const background = new FakeControl({
    id: 'background-select', tagName: 'SELECT', value: 'studio-dark', options: ['studio', 'studio-dark', 'nebula'],
  });
  background.dataset = {
    sessionPreference: 'theme', sessionPreferenceUnchosen: 'theme', sessionPreferenceUnchosenLabel: 'Automatic',
  };
  const fixture = installDocument([background]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar });
    assert.deepEqual(serializer.collectUIControls()['background-select'], { type: 'select', value: 'theme' }, 'the preference, not the option shown');
    assert.deepEqual(serializer.stepWords('background-select'), { label: 'background-select', shown: 'Automatic' });
    serializer.restoreUIControls({ 'background-select': { type: 'select', value: 'nebula' } });
    assert.equal(background.dataset.sessionPreference, 'nebula');
    assert.equal(background.value, 'studio-dark', 'its owner shows what the preference means');
    assert.deepEqual(background.events, ['session-preference']);
    assert.deepEqual(serializer.stepWords('background-select'), { label: 'background-select', shown: 'nebula' });
    serializer.restoreUIControls({ 'background-select': { type: 'select', value: 'theme' } });
    assert.equal(background.dataset.sessionPreference, 'theme');
    for (const value of ['plaid', '', 'Theme']) {
      assert.throws(
        () => serializer.restoreUIControls({ 'background-select': { type: 'select', value } }),
        RangeError,
        `refuses ${JSON.stringify(value)}`,
      );
    }
    assert.equal(background.dataset.sessionPreference, 'theme', 'a refused preference changes nothing');
    // A saved record read control by control: a preference it does not offer keeps the one now, and is said.
    const read = serializer.readSavedControls({ 'background-select': { type: 'select', value: 'plaid' } });
    assert.deepEqual(read.controls['background-select'], { type: 'select', value: 'theme' });
    assert.deepEqual(read.unread.map(entry => entry.id), ['background-select']);
  } finally {
    fixture.restore();
  }
});

test('the theme is saved and handed back as its choice, never dispatched as a pick of the person\'s', () => {
  const theme = new FakeControl({ id: 'theme-select', tagName: 'SELECT', value: 'system', options: ['light', 'dark', 'system'] });
  theme.dataset = { sessionPreference: 'system' };
  const fixture = installDocument([theme]);
  try {
    const serializer = createUiControlSerializer({ sidebar: fixture.sidebar, domains: ['layout'] });
    assert.deepEqual(serializer.collectUIControls(), { 'theme-select': { type: 'select', value: 'system' } });
    serializer.restoreUIControls({ 'theme-select': { type: 'select', value: 'dark' } });
    assert.equal(theme.dataset.sessionPreference, 'dark');
    assert.deepEqual(theme.events, ['session-preference'], 'no `change`, which its owner keeps as the person\'s');
    const read = serializer.readSavedControls({ 'theme-select': { type: 'select', value: 'sepia' } });
    assert.deepEqual(read.controls, { 'theme-select': { type: 'select', value: 'dark' } });
    assert.deepEqual(read.unread.map(entry => entry.id), ['theme-select']);
  } finally {
    fixture.restore();
  }
});
