/**
 * The analytics schema stays inside GA4's limits, admits no free text, and is
 * exactly what the code sends - no undeclared event, no declared-but-dead one.
 */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  ANNOTATION_ACTIONS,
  CHANGE_CONTROLS,
  CLICK_CONTROLS,
  DECLARED_CHANGE_CONTROLS,
  DECLARED_CONTROLS,
} from '../assets/js/analytics/controls.js';

import {
  EVENTS,
  FEATURES,
  GA4_CUSTOM_DEFINITIONS,
  GA4_LIMITS,
  LOAD_METHODS,
  RESERVED_EVENT_NAMES,
  USER_PROPERTIES,
  countBucket,
  describeError,
  dimensionsDescriptor,
  durationBucket,
  metricRating,
  validateEvent,
  validateUserProperties,
} from '../assets/js/analytics/schema.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { ContractError, InternalError } from '../assets/js/utils/errors.js';
import { DataSourceError } from '../assets/js/data/data-source.js';
import { DATA_LOAD_METHODS } from '../assets/js/app/data-load-methods.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { runHeadScript } from './helpers/head-script.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS_ROOT = path.join(ROOT, 'assets', 'js');
const SNAKE_CASE = /^[a-z][a-z0-9_]*$/;

/** Values a real session could produce and that must never be accepted. */
const PII_SHAPED = Object.freeze([
  '/Users/alice/data/AML_relapse_donor7.h5ad',
  'C:\\Users\\alice\\cohort.zarr.zip',
  'alice.smith@uni-example.de',
  'https://alice:ghp_secret@github.com/lab/private',
  'http://10.1.2.3:8765/?token=abc',
  'AML relapse donor 7',
  'Failed to fetch https://lab.example/data/patient7.h5ad',
  'x'.repeat(101),
]);

async function listModules(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return listModules(full);
    return entry.name.endsWith('.js') ? [full] : [];
  }));
  return nested.flat();
}

test('every declared name and value is within GA4 limits', () => {
  for (const [name, definition] of Object.entries(EVENTS)) {
    assert.match(name, SNAKE_CASE);
    assert.ok(name.length <= GA4_LIMITS.eventNameLength, name);
    assert.equal(RESERVED_EVENT_NAMES.has(name), false, name);
    assert.doesNotMatch(name, /^(google_|ga_|firebase_)/);
    const params = Object.keys(definition.params);
    assert.ok(params.length <= GA4_LIMITS.paramsPerEvent, name);
    for (const required of definition.required) {
      assert.ok(params.includes(required), `${name}.${required}`);
    }
    for (const [paramName, type] of Object.entries(definition.params)) {
      assert.match(paramName, SNAKE_CASE);
      assert.ok(paramName.length <= GA4_LIMITS.paramNameLength, paramName);
      if (type.kind === 'enum') {
        for (const value of type.values) {
          assert.ok(value.length <= GA4_LIMITS.paramValueLength, value);
        }
      }
    }
  }
  const userProperties = Object.entries(USER_PROPERTIES);
  assert.ok(userProperties.length <= GA4_LIMITS.userProperties);
  for (const [name, values] of userProperties) {
    assert.match(name, SNAKE_CASE);
    assert.ok(name.length <= GA4_LIMITS.userPropertyNameLength, name);
    for (const value of values) {
      assert.ok(value.length <= GA4_LIMITS.userPropertyValueLength, value);
    }
  }
  for (const [feature, variants] of Object.entries(FEATURES)) {
    assert.match(feature, SNAKE_CASE);
    for (const variant of variants ?? []) {
      assert.ok(variant.length <= GA4_LIMITS.paramValueLength);
    }
  }
});

test('no string parameter accepts a path, an email, a URL or free text', () => {
  const base = {
    data_load: {
      load_method: 'dataset-dropdown',
      source_type: 'local-demo',
      outcome: 'failure',
      duration_ms: 1,
      duration_bucket: '<1s',
    },
    startup_failure: {
      startup_phase: 'catalog',
      source_type: 'remote',
      error_code: 'none',
      error_name: 'Error',
    },
    feature_used: { feature: 'filter', variant: 'category' },
    web_vital: {
      metric_name: 'LCP',
      metric_value: 1,
      navigation_type: 'navigate',
    },
    app_ready: { startup_ms: 1, startup_bucket: '<1s', has_dataset: 0 },
  };
  for (const [eventName, definition] of Object.entries(EVENTS)) {
    assert.doesNotThrow(() => validateEvent(eventName, base[eventName]));
    for (const paramName of Object.keys(definition.params)) {
      for (const value of PII_SHAPED) {
        assert.throws(
          () => validateEvent(eventName, { ...base[eventName], [paramName]: value }),
          { name: 'AnalyticsSchemaError' },
          `${eventName}.${paramName} accepted ${JSON.stringify(value)}`
        );
      }
    }
  }
  for (const name of Object.keys(USER_PROPERTIES)) {
    for (const value of PII_SHAPED) {
      assert.throws(() => validateUserProperties({ [name]: value }), { code: 'analytics-value-not-listed' });
    }
  }
});

test('the validator refuses undeclared, reserved and malformed payloads whole', () => {
  const cases = [
    ['analytics-event-undeclared', 'ui_button_click', { control_id: 'session:save' }],
    ['analytics-event-reserved', 'session_start', {}],
    ['analytics-name-form', 'google_event', {}],
    ['analytics-param-missing', 'data_load', { load_method: 'dataset-dropdown' }],
    ['analytics-variant-missing', 'feature_used', { feature: 'analysis' }],
    ['analytics-variant-undeclared', 'feature_used', { feature: 'analysis', variant: 'quick' }],
    ['analytics-variant-undeclared', 'feature_used', { feature: 'figure_export', variant: 'png' }],
    ['analytics-param-undeclared', 'feature_used', { feature: 'benchmark', dataset_name: 'x' }],
    ['analytics-value-not-listed', 'web_vital', { metric_name: 'FID', metric_value: 1, navigation_type: 'navigate' }],
    ['analytics-value-number', 'web_vital', { metric_name: 'LCP', metric_value: Number.NaN, navigation_type: 'navigate' }],
    ['analytics-value-integer', 'app_ready', { startup_ms: 1.5, startup_bucket: '<1s', has_dataset: 0 }],
    ['analytics-value-integer', 'app_ready', { startup_ms: 1, startup_bucket: '<1s', has_dataset: 2 }],
  ];
  for (const [code, name, params] of cases) {
    assert.throws(() => validateEvent(name, params), { name: 'AnalyticsSchemaError', code }, name);
  }
  assert.deepEqual(
    validateEvent('feature_used', { feature: 'benchmark', variant: undefined }),
    { feature: 'benchmark' }
  );
});

test('descriptors map raw measurements onto declared enums', () => {
  assert.equal(durationBucket(999), '<1s');
  assert.equal(durationBucket(119_999), '30-120s');
  assert.equal(durationBucket(10 ** 9), '120s+');
  assert.equal(countBucket(999), '<1k');
  assert.equal(countBucket(1_000), '1k-10k');
  assert.equal(countBucket(20_000_000), '10M+');
  // `embeddings.defaults` has one key per dimension the dataset shows,
  // however many embeddings each dimension carries.
  assert.equal(
    dimensionsDescriptor({ '3d': 'X_umap_3d', '2d': 'X_umap' }),
    '2+3'
  );
  assert.equal(
    dimensionsDescriptor({ '1d': 'X_dpt', '2d': 'X_umap', '3d': 'X_umap_3d' }),
    '1+2+3'
  );
  assert.equal(dimensionsDescriptor({ '2d': 'X_pca' }), '2');
  assert.equal(dimensionsDescriptor({ '4d': 'X_umap_4d' }), undefined);
  assert.equal(dimensionsDescriptor({}), undefined);
  assert.equal(dimensionsDescriptor(null), undefined);
  // An array of dimensions is not a defaults object.
  assert.equal(dimensionsDescriptor([3, 2, 2]), undefined);
  assert.equal(metricRating('LCP', 2500), 'good');
  assert.equal(metricRating('CLS', 0.3), 'poor');
  assert.equal(metricRating('LONGTASK_MAX', 400), undefined);
  assert.deepEqual(
    describeError(Object.assign(new TypeError('/Users/alice'), { code: 'X' })),
    { error_code: 'other', error_name: 'TypeError', http_status: undefined }
  );
  // The checks of the code's own contracts and its broken invariants are counted by their own
  // names, not as `other`; a contract's rule code has no kind, so it is published as `other`.
  assert.deepEqual(
    describeError(new ContractError('record-keys', 'a record with an extra key')),
    { error_code: 'other', error_name: 'ContractError', http_status: undefined }
  );
  assert.equal(describeError(new InternalError('gpu-transform-feedback-creation', 'VelocityOverlay could not allocate')).error_name, 'InternalError');
  // A data source failure is published by the kind of the rule it broke, or `none` for one of no kind.
  assert.deepEqual(describeError(new DataSourceError('/Users/alice is offline', 'host-offline', 'link')), {
    error_code: 'NETWORK_ERROR',
    error_name: 'DataSourceError',
    http_status: undefined,
  });
  assert.equal(describeError(new DataSourceError('Failed to open /Users/alice', 'link-open-failed', 'link')).error_code, 'none');
  assert.deepEqual(describeError('a thrown string'), {
    error_code: 'none',
    error_name: 'other',
    http_status: undefined,
  });
});

test('every parameter is listed for registration in the GA4 admin exactly once', () => {
  const registered = [
    ...GA4_CUSTOM_DEFINITIONS.eventDimensions,
    ...GA4_CUSTOM_DEFINITIONS.eventMetrics.map(metric => metric.name),
    ...GA4_CUSTOM_DEFINITIONS.eventFlagDimensions,
  ];
  assert.equal(new Set(registered).size, registered.length);
  const declared = new Set(
    Object.values(EVENTS).flatMap(definition => Object.keys(definition.params))
  );
  assert.deepEqual([...declared].sort(), [...registered].sort());
  assert.deepEqual(
    [...GA4_CUSTOM_DEFINITIONS.userDimensions].sort(),
    Object.keys(USER_PROPERTIES).sort()
  );
});

test('every load method is reachable from a current load path', async () => {
  assert.deepEqual([...LOAD_METHODS].sort(), Object.values(DATA_LOAD_METHODS).sort());
  const sources = await Promise.all(
    (await listModules(JS_ROOT))
      .filter(file => !file.endsWith(`${path.sep}data-load-methods.js`))
      .map(file => readFile(file, 'utf8'))
  );
  const all = sources.join('\n');
  for (const key of Object.keys(DATA_LOAD_METHODS)) {
    assert.match(all, new RegExp(`DATA_LOAD_METHODS\\.${key}\\b`), key);
  }
});

test('only the bootstrap, the code-load watch and the tracker call gtag', async () => {
  // A rule over the whole tree: everything else reaches analytics through the tracker, which validates it.
  const gtagCallers = [];
  for (const file of await listModules(JS_ROOT)) {
    if (/\bwindow\.gtag\(/.test(await readFile(file, 'utf8'))) gtagCallers.push(relativePath(JS_ROOT, file));
  }
  assert.deepEqual(gtagCallers.sort(), [
    'analytics/tracker.js',
    'app/ui/core/code-load-watch.js',
    'app/ui/core/ga-init.js',
  ].sort());
});

/**
 * A production page's tracker (a module instance of its own, `instance`),
 * driven through its entry points: what reached `gtag`, and every schema
 * violation it dropped.
 */
async function productionTracker(instance) {
  const calls = [];
  const violations = [];
  const listeners = new Map();
  globalThis.window = {
    cellucidAnalyticsEnabled: true,
    location: { href: 'https://app.cellucid.com/', search: '' },
    innerWidth: 1440,
    matchMedia: () => ({ matches: false }),
    gtag: (...call) => calls.push(call),
  };
  globalThis.document = {
    addEventListener: (type, handler) => listeners.set(type, handler),
    querySelectorAll: () => [],
  };
  const warn = console.warn;
  console.warn = (...message) => violations.push(message.join(' '));
  const tracker = await import(`../assets/js/analytics/tracker.js?${instance}`);
  tracker.initAnalytics();
  const restore = () => {
    console.warn = warn;
    delete globalThis.window;
    delete globalThis.document;
  };
  return {
    tracker, calls, violations, restore,
    click: target => listeners.get('click')({ isTrusted: true, target }),
    change: target => listeners.get('change')({ isTrusted: true, target }),
  };
}

/** A stand-in element: an id, a dataset and whatever else the test gives it. */
function element({ id = '', dataset = {}, parentElement = null, ...rest } = {}) {
  return { id, dataset, parentElement, ...rest };
}

/** Every value a change control could hold, for each of the controls `CHANGE_CONTROLS` names. */
function changeTargets(id) {
  const values = ['points', 'smoke', 'grid', 'single', ...FEATURES.navigation_mode, 'not-a-value'];
  const dimensions = [...FEATURES.dimension, '9'];
  return [
    ...[true, false].map(checked => element({ id, checked })),
    ...values.map(value => element({ id, value })),
    ...dimensions.map(dimension => element({ id, selectedOptions: [{ parentElement: { label: `${dimension}D` } }] })),
  ];
}

test('every declared event is sent on some path, and every declared feature and variant counted from some control', async () => {
  const sent = new Set();
  const counted = new Set();
  // Smoke support is probed when the viewer first runs: a run that probed none, and one whose GPU has none.
  for (const probed of [false, true]) {
    const page = await productionTracker(`coverage-${probed}`);
    try {
      const { tracker } = page;
      if (probed) tracker.trackAppReady({ viewer: { getGLContext: () => null }, hasDataset: true });
      tracker.trackStartupFailure({ phase: 'catalog', error: new TypeError('Failed to fetch') });
      tracker.trackDataLoad({ loadMethod: 'dataset-dropdown', sourceType: 'local-demo', outcome: 'success', durationMs: 5, metadata: null, stateStatus: 'ready' });
      tracker.trackWebVital('LCP', 1200, { navigationType: 'navigate', sourceType: null });
      for (const id of Object.keys(CLICK_CONTROLS)) page.click(element({ parentElement: element({ id }) }));
      for (const analyticsId of Object.keys(DECLARED_CONTROLS)) page.click(element({ dataset: { analyticsId } }));
      for (const communityAnnotationAction of Object.keys(ANNOTATION_ACTIONS)) page.click(element({ dataset: { communityAnnotationAction } }));
      for (const id of Object.keys(CHANGE_CONTROLS)) for (const target of changeTargets(id)) page.change(target);
      for (const analyticsId of Object.keys(DECLARED_CHANGE_CONTROLS)) page.change(element({ dataset: { analyticsId } }));
      assert.deepEqual(page.violations, []);
      for (const [command, name, params] of page.calls) {
        if (command !== 'event') continue;
        sent.add(name);
        if (name === 'feature_used') counted.add(`${params.feature}:${params.variant ?? ''}`);
      }
    } finally {
      page.restore();
    }
  }
  // The code-load watch sends the one failure the module graph cannot (held below).
  sent.add('startup_failure');
  assert.deepEqual([...sent].sort(), Object.keys(EVENTS).sort());
  const declared = Object.entries(FEATURES).flatMap(([feature, variants]) => (variants ?? ['']).map(variant => `${feature}:${variant}`));
  assert.deepEqual([...counted].sort(), declared.sort());
});

test('every control analytics counts is one the page or a module of the app makes', async () => {
  // A rule over the whole tree: each id and attribute value the controls name is written where an element is
  // made, in the page's markup or a module's (an analysis's header is its accordion's, one per analysis).
  const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
  const modules = (await Promise.all((await listModules(JS_ROOT))
    .filter(file => path.dirname(file) !== path.join(JS_ROOT, 'analytics'))
    .map(file => readFile(file, 'utf8')))).join('\n');
  const made = {
    id: id => html.includes(`id="${id}"`) || modules.includes(`id: '${id}'`) || modules.includes(`.id = '${id}'`)
      || ANALYSIS_MODES.some(mode => id === `analysis-header-${mode.id}`),
    analyticsId: value => modules.includes(`analyticsId = '${value}'`) || modules.includes(`analyticsId: '${value}'`),
    action: value => modules.includes(`'data-community-annotation-action': '${value}'`),
  };
  const missing = [
    ...[...Object.keys(CLICK_CONTROLS), ...Object.keys(CHANGE_CONTROLS)].filter(id => !made.id(id)).map(id => `#${id}`),
    ...[...Object.keys(DECLARED_CONTROLS), ...Object.keys(DECLARED_CHANGE_CONTROLS)].filter(value => !made.analyticsId(value))
      .map(value => `data-analytics-id ${value}`),
    ...Object.keys(ANNOTATION_ACTIONS).filter(value => !made.action(value)).map(value => `data-community-annotation-action ${value}`),
  ];
  assert.deepEqual(missing, []);
  // And the other way for the analyses, which are counted one by one.
  assert.deepEqual(ANALYSIS_MODES.filter(({ id }) => CLICK_CONTROLS[`analysis-header-${id}`] === undefined).map(({ id }) => id), [], 'an analysis nobody would see used');
});

test('the code-load watch reports one schema-valid failure, only on production', async () => {
  // `failure` is how the graph fails, as the boot script hands it over
  // (`cellucid-code-load-failed`): a file that did not download (a fetch
  // TypeError), or code that did not run (a link SyntaxError).
  const run = async (enabled, search, failure) => {
    const calls = [];
    let listener = null;
    const root = { dataset: {} };
    const context = runHeadScript('app/ui/core/code-load-watch.js', {
      URL,
      URLSearchParams,
      AbortSignal,
      // The build check before a failure is said finds no connection here.
      fetch: () => Promise.reject(new TypeError('offline')),
      location: { origin: 'https://app.cellucid.com', pathname: '/' },
      document: {
        readyState: 'loading',
        baseURI: 'https://app.cellucid.com/',
        documentElement: root,
        getElementById: () => null,
        querySelector: () => null,
        addEventListener: () => {},
      },
      window: {
        cellucidAnalyticsEnabled: enabled,
        location: { search },
        gtag: (...args) => calls.push(args),
        addEventListener: (type, handler) => { if (type === 'cellucid-code-load-failed') listener = handler; },
      },
    });
    const error = vm.runInContext(
      failure === 'download'
        ? "new TypeError('Failed to fetch dynamically imported module: https://app.cellucid.com/assets/page/main.ABCDEFGH.js')"
        : "new SyntaxError(\"The requested module './x.js' does not provide an export named 'y'\")",
      context
    );
    const event = { detail: { entry: 'https://app.cellucid.com/assets/page/main.ABCDEFGH.js', error } };
    await listener(event);
    await listener(event);
    return calls;
  };
  for (const failure of ['download', 'run']) {
    const production = await run(true, '?remote=http%3A%2F%2F10.1.2.3&dataset=x', failure);
    assert.equal(production.length, 1, failure);
    const [[command, name, params]] = production;
    assert.equal(command, 'event');
    // Copied out of the vm realm, whose objects have their own prototype.
    assert.deepEqual(validateEvent(name, JSON.parse(JSON.stringify(params))), {
      startup_phase: 'code-load',
      source_type: 'remote',
      error_code: 'CODE_LOAD_FAILED',
      error_name: 'Error',
    });
    assert.deepEqual(await run(false, '', failure), []);
  }
});
