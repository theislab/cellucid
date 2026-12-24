import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FieldLoadingMethods,
} from '../assets/js/app/state/managers/field/loading.js';
import {
  FieldOverlayPublicMethods,
} from '../assets/js/app/state/managers/field/overlay-public.js';
import {
  createObsFieldLoader,
  createVarFieldLoader,
} from '../assets/js/data/data-loaders.js';
import {
  getDataSourceManager,
} from '../assets/js/data/data-source-manager.js';
import {
  InlineEditor,
} from '../assets/js/app/ui/components/inline-editor.js';
import { settleSessionsOnFields } from '../assets/js/app/ui/core/session-field-settlement.js';
import { cancellationKind, cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { ContractError } from '../assets/js/utils/errors.js';
import { DataState } from '../assets/js/app/state/core/data-state.js';
import { createInMemoryDimensionManager } from '../assets/js/data/dimension-manager.js';
import { getActions } from '../assets/js/app/actions/index.js';
import { beginCellsChangeOnceSettled } from '../assets/js/data/open-cells-work.js';
import { mountFieldSelector } from './helpers/field-selector-harness.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { sceneOf } from './helpers/scene.mjs';

function deferred() {
  let reject;
  let resolve;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });
  return { promise, reject, resolve };
}

function createFieldLoadingState({
  obsFields = [],
  obsDescriptors = obsFields,
  varFields = [],
  varDescriptors = varFields,
  pointCount = 2,
} = {}) {
  return Object.assign(
    Object.create(FieldLoadingMethods.prototype),
    {
      _datasetGeneration: 1,
      _fieldDataCache: new Map(),
      _obsFieldDescriptors: Object.freeze([...obsDescriptors]),
      _varFieldDataCache: new Map(),
      _varFieldDescriptors: Object.freeze([...varDescriptors]),
      fieldLoader: null,
      obsData: { fields: obsFields },
      pointCount,
      varData: { fields: varFields },
      varFieldLoader: null,
    },
  );
}

function replaceObsGeneration(state, field, descriptor, loader) {
  state._datasetGeneration += 1;
  state.obsData = { fields: [field] };
  state._obsFieldDescriptors = Object.freeze([descriptor]);
  state.fieldLoader = loader;
  state._fieldDataCache.clear();
}

function replaceVarGeneration(state, field, descriptor, loader) {
  state._datasetGeneration += 1;
  state.varData = { fields: [field] };
  state._varFieldDescriptors = Object.freeze([descriptor]);
  state.varFieldLoader = loader;
  state._varFieldDataCache.clear();
}

test('inline field editors expose exact synchronous cancellation ownership', t => {
  const previousDocument = globalThis.document;
  const listeners = new Map();
  let removed = false;
  const input = {
    classList: { add() {} },
    style: {},
    value: '',
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    setAttribute() {},
    focus() {},
    scrollIntoView() {},
    remove() {
      removed = true;
    },
    select() {},
  };
  globalThis.document = {
    createElement() {
      return input;
    },
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  let saves = 0;
  let cancels = 0;
  const target = {
    getBoundingClientRect: () => ({ width: 100 }),
    parentNode: {
      insertBefore() {},
    },
    style: {
      display: '',
    },
  };
  const editor = InlineEditor.create(target, 'before', {
    onSave() {
      saves++;
    },
    onCancel() {
      cancels++;
    },
  });

  assert.strictEqual(editor, input);
  assert.equal(InlineEditor.cancel(editor), true);
  assert.equal(InlineEditor.cancel(editor), false);
  listeners.get('keydown')({
    key: 'Enter',
    preventDefault() {},
  });
  assert.deepEqual({ cancels, saves, removed }, {
    cancels: 1,
    saves: 0,
    removed: true,
  });
  assert.equal(target.style.display, '');
});

test('inline field editors replace one exact target owner and clean up callback failures', t => {
  const previousDocument = globalThis.document;
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  const inputs = [];
  globalThis.document = {
    createElement() {
      const listeners = new Map();
      const input = {
        classList: { add() {} },
        listeners,
        removed: false,
        style: {},
        value: '',
        addEventListener(type, listener) {
          listeners.set(type, listener);
        },
        setAttribute() {},
        focus() {},
        scrollIntoView() {},
        remove() {
          input.removed = true;
        },
        select() {},
      };
      inputs.push(input);
      return input;
    },
  };
  globalThis.requestAnimationFrame = callback => {
    callback();
    return 1;
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = previousAnimationFrame;
    }
  });

  const target = {
    getBoundingClientRect: () => ({ width: 100 }),
    parentNode: {
      insertBefore() {},
    },
    hidden: false,
  };
  let firstCancellations = 0;
  const first = InlineEditor.create(target, 'first', {
    onSave() {},
    onCancel() {
      firstCancellations++;
    },
  });
  const callbackFailure = new Error('exact inline save failure');
  const second = InlineEditor.create(target, 'second', {
    onSave() {
      throw callbackFailure;
    },
  });

  assert.equal(firstCancellations, 1);
  assert.equal(first.removed, true);
  // The label is hidden while its editor stands in for it.
  assert.equal(target.hidden, true);
  second.value = 'changed';
  assert.throws(
    () => second.listeners.get('keydown')({
      key: 'Enter',
      preventDefault() {},
    }),
    error => error === callbackFailure,
  );
  assert.equal(second.removed, true);
  assert.equal(InlineEditor.cancel(second), false);
  assert.equal(target.hidden, false);
});

test(
  'field-loader factories preserve a configured abort owner without a runtime override',
  async t => {
    const manager = getDataSourceManager();
    const previousSource = manager.activeSource;
    const previousDatasetId = manager.activeDatasetId;
    let directCalls = 0;
    const adapter = {
      async getObsFieldData() {
        directCalls++;
        return {
          data: Float32Array.from([1, 2]).buffer,
          kind: 'continuous',
        };
      },
      async getGeneValues() {
        directCalls++;
        return Float32Array.from([1, 2]);
      },
    };
    manager.activeDatasetId = 'configured-owner';
    manager.activeSource = {
      datasetId: 'configured-owner',
      getAdapter: () => adapter,
      getType: () => 'anndata',
    };
    t.after(() => {
      manager.activeSource = previousSource;
      manager.activeDatasetId = previousDatasetId;
    });
    const controller = new AbortController();
    controller.abort(cancelled('closed', 'The configured field-loader owner retired.'));
    const options = { signal: controller.signal };
    const obsField = {
      key: 'score',
      kind: 'continuous',
      fieldIndex: 0,
      outlierQuantilesPath: null,
    };
    const varField = {
      key: 'GAPDH',
      kind: 'continuous',
      path: 'var/0',
    };

    const obsLoader = createObsFieldLoader(
      'anndata://configured-owner/obs',
      options,
    );
    const varLoader = createVarFieldLoader(
      'anndata://configured-owner/var',
      options,
    );
    // The owner's own cancellation, its kind kept, whichever loader stops on it.
    await assert.rejects(obsLoader(obsField), error => cancellationKind(error) === 'closed');
    await assert.rejects(varLoader(varField), error => cancellationKind(error) === 'closed');
    assert.equal(directCalls, 0);
  },
);

test(
  'an old observation load cannot publish into a same-key same-length replacement dataset',
  async () => {
    const oldField = { key: 'cell_type', kind: 'category', loaded: false };
    const oldDescriptor = { key: 'cell_type', kind: 'category' };
    const oldLoad = deferred();
    const state = createFieldLoadingState({
      obsFields: [oldField],
      obsDescriptors: [oldDescriptor],
    });
    state.fieldLoader = descriptor => {
      assert.strictEqual(descriptor, oldDescriptor);
      return oldLoad.promise;
    };

    const loadTask = state.ensureFieldLoaded(0, { silent: true });
    const nextField = { key: 'cell_type', kind: 'category', loaded: false };
    const nextDescriptor = { key: 'cell_type', kind: 'category' };
    replaceObsGeneration(
      state,
      nextField,
      nextDescriptor,
      async () => ({ codes: Uint16Array.from([1, 1]) }),
    );

    oldLoad.resolve({ codes: Uint16Array.from([0, 0]) });
    await assert.rejects(loadTask, { name: 'AbortError', kind: 'superseded' });

    assert.equal(oldField.loaded, false);
    assert.equal(Object.hasOwn(oldField, 'codes'), false);
    assert.equal(nextField.loaded, false);
    assert.equal(state._fieldDataCache.has('cell_type'), false);
  },
);

test(
  'an old gene load cannot publish into a same-key same-length replacement dataset',
  async () => {
    const oldField = { key: 'GAPDH', kind: 'continuous', loaded: false };
    const oldDescriptor = { key: 'GAPDH', kind: 'continuous' };
    const oldLoad = deferred();
    const state = createFieldLoadingState({
      varFields: [oldField],
      varDescriptors: [oldDescriptor],
    });
    state.varFieldLoader = descriptor => {
      assert.strictEqual(descriptor, oldDescriptor);
      return oldLoad.promise;
    };

    const loadTask = state.ensureVarFieldLoaded(0, { silent: true });
    const nextField = { key: 'GAPDH', kind: 'continuous', loaded: false };
    const nextDescriptor = { key: 'GAPDH', kind: 'continuous' };
    replaceVarGeneration(
      state,
      nextField,
      nextDescriptor,
      async () => ({ values: Float32Array.from([7, 8]) }),
    );

    oldLoad.resolve({ values: Float32Array.from([1, 2]) });
    await assert.rejects(loadTask, { name: 'AbortError', kind: 'superseded' });

    assert.equal(oldField.loaded, false);
    assert.equal(Object.hasOwn(oldField, 'values'), false);
    assert.equal(nextField.loaded, false);
    assert.equal(state._varFieldDataCache.has('GAPDH'), false);
  },
);

test(
  'field loading aborts cooperatively and never publishes the abandoned payload',
  async () => {
    const field = { key: 'score', kind: 'continuous', loaded: false };
    const descriptor = { key: 'score', kind: 'continuous' };
    const load = deferred();
    const state = createFieldLoadingState({
      obsFields: [field],
      obsDescriptors: [descriptor],
    });
    let receivedSignal = null;
    state.fieldLoader = (_descriptor, options) => {
      receivedSignal = options?.signal ?? null;
      return load.promise;
    };
    const controller = new AbortController();
    const exactAbort = cancelled('superseded', 'Exact field interaction supersession.');

    const loadTask = state.ensureFieldLoaded(0, {
      signal: controller.signal,
      silent: true,
    });
    await Promise.resolve();
    controller.abort(exactAbort);
    load.resolve({ values: Float32Array.from([3, 4]) });

    await assert.rejects(loadTask, error => error === exactAbort);
    assert.ok(receivedSignal instanceof AbortSignal);
    assert.notStrictEqual(receivedSignal, controller.signal);
    assert.equal(receivedSignal.aborted, true);
    assert.strictEqual(receivedSignal.reason, exactAbort);
    assert.equal(field.loaded, false);
    assert.equal(Object.hasOwn(field, 'values'), false);
    assert.equal(state._fieldDataCache.has('score'), false);
  },
);

test(
  'a new same-field owner restarts an already-aborted deduplicated load',
  async () => {
    const field = { key: 'score', kind: 'continuous', loaded: false };
    const descriptor = { key: 'score', kind: 'continuous' };
    const loads = [deferred(), deferred()];
    const state = createFieldLoadingState({
      obsFields: [field],
      obsDescriptors: [descriptor],
    });
    let loadCalls = 0;
    state.fieldLoader = () => loads[loadCalls++].promise;
    const firstController = new AbortController();
    const secondController = new AbortController();
    const exactAbort = new Error('exact first same-field abort');

    const first = state.ensureFieldLoaded(0, {
      signal: firstController.signal,
      silent: true,
    });
    await Promise.resolve();
    firstController.abort(exactAbort);
    const second = state.ensureFieldLoaded(0, {
      signal: secondController.signal,
      silent: true,
    });

    loads[0].resolve({ values: Float32Array.from([1, 2]) });
    loads[1].resolve({ values: Float32Array.from([7, 8]) });
    await assert.rejects(first, error => error === exactAbort);
    const loaded = await second;

    assert.equal(loadCalls, 2);
    assert.deepEqual([...loaded.values], [7, 8]);
    assert.deepEqual(
      [...state._fieldDataCache.get('score').values],
      [7, 8],
    );
  },
);

test(
  'one canceled field waiter cannot abort an independent deduplicated waiter',
  async () => {
    const field = { key: 'score', kind: 'continuous', loaded: false };
    const descriptor = { key: 'score', kind: 'continuous' };
    const load = deferred();
    const state = createFieldLoadingState({
      obsFields: [field],
      obsDescriptors: [descriptor],
    });
    let loadCalls = 0;
    let sharedSignal = null;
    state.fieldLoader = (_descriptor, options) => {
      loadCalls++;
      sharedSignal = options.signal;
      return load.promise;
    };
    const uiController = new AbortController();
    const exactAbort = new Error('retired UI field waiter');
    const uiWaiter = state.ensureFieldLoaded(0, {
      signal: uiController.signal,
      silent: true,
    });
    const analysisWaiter = state.ensureFieldLoaded(0, { silent: true });
    await Promise.resolve();

    uiController.abort(exactAbort);
    const sharedWasAborted = sharedSignal.aborted;
    load.resolve({ values: Float32Array.from([7, 8]) });

    const [uiOutcome, analysisOutcome] = await Promise.allSettled([
      uiWaiter,
      analysisWaiter,
    ]);
    assert.equal(sharedWasAborted, false);
    assert.equal(uiOutcome.status, 'rejected');
    assert.strictEqual(uiOutcome.reason, exactAbort);
    assert.equal(analysisOutcome.status, 'fulfilled');
    const loaded = analysisOutcome.value;
    assert.equal(loadCalls, 1);
    assert.strictEqual(loaded, field);
    assert.deepEqual([...field.values], [7, 8]);
    assert.deepEqual(
      [...state._fieldDataCache.get('score').values],
      [7, 8],
    );
  },
);

test(
  'abort between loader settlement and publication still retires the payload',
  async () => {
    const field = { key: 'score', kind: 'continuous', loaded: false };
    const descriptor = { key: 'score', kind: 'continuous' };
    const load = deferred();
    const state = createFieldLoadingState({
      obsFields: [field],
      obsDescriptors: [descriptor],
    });
    state.fieldLoader = () => load.promise;
    const controller = new AbortController();
    const exactAbort = new Error('exact post-load pre-publication abort');
    const loading = state.ensureFieldLoaded(0, {
      signal: controller.signal,
      silent: true,
    });

    load.resolve({ values: Float32Array.from([4, 5]) });
    queueMicrotask(() => controller.abort(exactAbort));

    await assert.rejects(loading, error => error === exactAbort);
    assert.equal(field.loaded, false);
    assert.equal(Object.hasOwn(field, 'values'), false);
    assert.equal(state._fieldDataCache.has('score'), false);
  },
);

test(
  'a malformed loaded field is rejected without partially mutating scientific state',
  async () => {
    const field = { key: 'score', kind: 'continuous', loaded: false };
    const descriptor = { key: 'score', kind: 'continuous' };
    const state = createFieldLoadingState({
      obsFields: [field],
      obsDescriptors: [descriptor],
    });
    state.fieldLoader = async () => ({
      values: Float32Array.from([1]),
    });

    await assert.rejects(
      state.ensureFieldLoaded(0, { silent: true }),
      { code: 'field-values-length' },
    );

    assert.equal(field.loaded, false);
    assert.equal(Object.hasOwn(field, 'values'), false);
    assert.equal(state._fieldDataCache.has('score'), false);
  },
);

test(
  'field duplication cannot adopt a source captured from a replaced dataset',
  async () => {
    const sourceField = {
      key: 'score',
      kind: 'continuous',
      loaded: true,
      values: Float32Array.from([1, 2]),
    };
    const load = deferred();
    let registryMutations = 0;
    const state = Object.assign(
      Object.create(FieldOverlayPublicMethods.prototype),
      {
        _datasetGeneration: 1,
        obsData: { fields: [sourceField] },
        pointCount: 2,
        varData: { fields: [] },
        getDatasetGeneration() {
          return this._datasetGeneration;
        },
        ensureFieldLoaded: () => load.promise,
        _userDefinedFields: {
          computeCentroidsByLayout() {},
          createContinuousAlias() {
            registryMutations++;
            throw new Error('replacement registry was mutated');
          },
          createFromCategoricalCodes() {},
          getField() {},
          updateField() {},
        },
      },
    );

    const duplication = state.duplicateField('obs', 0);
    state._datasetGeneration += 1;
    state.obsData = {
      fields: [{
        key: 'score',
        kind: 'continuous',
        loaded: true,
        values: Float32Array.from([7, 8]),
      }],
    };
    load.resolve(sourceField);

    await assert.rejects(
      duplication,
      { name: 'AbortError', kind: 'superseded' },
    );
    assert.equal(registryMutations, 0);
    assert.equal(state.obsData.fields.length, 1);
  },
);

test(
  'an older loader cannot clear a newer exact loading-promise owner',
  async () => {
    const field = { key: 'score', kind: 'continuous', loaded: false };
    const descriptor = { key: 'score', kind: 'continuous' };
    const load = deferred();
    const state = createFieldLoadingState({
      obsFields: [field],
      obsDescriptors: [descriptor],
    });
    state.fieldLoader = () => load.promise;
    const exactFailure = new Error('exact retired loader failure');

    const loadTask = state.ensureFieldLoaded(0, { silent: true });
    const replacementOwner = Promise.resolve(field);
    field._loadingPromise = replacementOwner;
    load.reject(exactFailure);

    await assert.rejects(loadTask, error => error === exactFailure);
    assert.strictEqual(field._loadingPromise, replacementOwner);
  },
);

test('a dataset replaced under a field or gene read whose source never answers stops the read, ends its notice and leaves no waiter', async () => {
  // The cards hold each card published and not yet ended, as the page's do.
  const ended = new Set();
  const said = recordNotices({
    hasNotification: id => !ended.has(id),
    dismiss: id => ended.add(id),
    complete: id => { ended.add(id); },
  });
  const N = 4;
  const state = new DataState(null, null);
  state.viewer = new Proxy({}, { get: () => () => {} });
  state.pointCount = N;
  state.dimensionManager = createInMemoryDimensionManager({ positions: new Float32Array(N * 2), dimension: 2 });
  state.activeDimensionLevel = 2;
  const obsDescriptor = Object.freeze({ key: 'stage', kind: 'continuous' });
  const varDescriptor = Object.freeze({ key: 'GAPDH', kind: 'continuous' });
  state._obsFieldDescriptors = Object.freeze([obsDescriptor]);
  state._varFieldDescriptors = Object.freeze([varDescriptor]);
  const obsField = { ...obsDescriptor, loaded: false };
  const gene = { ...varDescriptor, loaded: false };
  state.obsData = { fields: [obsField] };
  state.varData = { fields: [gene] };
  // A source that never answers and does not hear its signal: only the
  // state can end these reads.
  const readSignals = [];
  const neverAnswers = (_descriptor, { signal }) => {
    readSignals.push(signal);
    return new Promise(() => {});
  };
  state.fieldLoader = neverAnswers;
  state.varFieldLoader = neverAnswers;
  // Each waiter is a reader that stays (an action still running): nothing
  // of theirs leaves.
  const waiter = new AbortController();
  const outcomes = [state.ensureFieldLoaded(0, { signal: waiter.signal }), state.ensureVarFieldLoaded(0, { signal: waiter.signal })]
    .map(load => load.then(() => 'loaded', error => (isCancellation(error) ? 'canceled' : error)));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(readSignals.length, 2, 'both reads are under way');
  const loadingIds = said.filter(([method]) => method === 'loading').map((_, index) => `notice-${index + 1}`);
  assert.equal(loadingIds.length, 2);

  state.initScene(sceneOf(state, new Float32Array(N * 2)), { fields: [] });

  assert.deepEqual(readSignals.map(signal => signal.aborted), [true, true], 'the replaced dataset\'s reads are stopped');
  assert.deepEqual(await Promise.all(outcomes), ['canceled', 'canceled'], 'no waiter is left on them');
  assert.deepEqual(loadingIds.filter(id => !ended.has(id)), [], 'each read\'s notice ends');
  assert.equal(said.some(([method]) => method === 'error'), false, 'a superseded read is not a failure');
  assert.equal(obsField._loadingPromise, null);
  assert.equal(gene._loadingPromise, null);
});

test('unloading a gene aborts its shared backend generation immediately', async () => {
  const field = { key: 'GAPDH', kind: 'continuous', loaded: false };
  const descriptor = { key: 'GAPDH', kind: 'continuous' };
  const load = deferred();
  const state = createFieldLoadingState({
    varFields: [field],
    varDescriptors: [descriptor],
  });
  state.activeFieldSource = null;
  state.activeFieldIndex = -1;
  state.activeVarFieldIndex = -1;
  state.viewContexts = new Map();
  let backendSignal = null;
  state.varFieldLoader = (_field, options) => {
    backendSignal = options.signal;
    return load.promise;
  };

  const loading = state.ensureVarFieldLoaded(0, { silent: true });
  await Promise.resolve();
  assert.equal(state.unloadVarField(0), true);
  const abortedSynchronously = backendSignal.aborted;
  load.resolve({ values: Float32Array.from([1, 2]) });

  await assert.rejects(loading, { name: 'AbortError', kind: 'closed' });
  assert.equal(abortedSynchronously, true);
  assert.equal(field.loaded, false);
  assert.equal(field.values, null);
});

test(
  'the shared interaction owner is latest-wins, abortable, drainable, and exact',
  async () => {
    const { createFieldInteractionOwner } = await import(
      '../assets/js/app/ui/modules/field-interaction-owner.js'
    );
    const owner = createFieldInteractionOwner();
    const firstGate = deferred();
    const published = [];
    let firstSignal = null;

    const first = owner.run(async token => {
      firstSignal = token.signal;
      await firstGate.promise;
      owner.assertCurrent(token);
      published.push('first');
    });
    const secondGate = deferred();
    const second = owner.run(async token => {
      await secondGate.promise;
      owner.assertCurrent(token);
      published.push('second');
    });

    assert.equal(firstSignal.aborted, true);
    firstGate.resolve();
    await assert.rejects(first, isCancellation);

    let settled = false;
    const settlement = owner.settleAll().then(() => {
      settled = true;
    });
    await Promise.resolve();
    assert.equal(settled, false);

    secondGate.resolve();
    await second;
    await settlement;
    assert.deepEqual(published, ['second']);

    const releaseSuspension = owner.acquireSuspension('a saved view is being restored');
    assert.equal(owner.isSuspended(), true);
    assert.throws(
      () => owner.run(async () => {}),
      isCancellation,
    );
    releaseSuspension();
    assert.equal(owner.isSuspended(), false);

    const exactFailure = new Error('exact interaction destruction failure');
    const rejected = owner.run(async () => {
      throw exactFailure;
    });
    rejected.catch(() => {});
    const destruction = owner.destroy();
    assert.strictEqual(owner.destroy(), destruction);
    await assert.rejects(
      destruction,
      error => (
        error === exactFailure
        || (
          error instanceof AggregateError
          && error.errors.includes(exactFailure)
        )
      ),
    );
  },
);

test(
  'restore suspension retires the current token and intent before draining',
  async () => {
    const { createFieldInteractionOwner } = await import(
      '../assets/js/app/ui/modules/field-interaction-owner.js'
    );
    const tokenOwner = createFieldInteractionOwner();
    const tokenGate = deferred();
    let tokenSignal = null;
    const tokenTask = tokenOwner.run(async token => {
      tokenSignal = token.signal;
      await tokenGate.promise;
      tokenOwner.assertCurrent(token);
    });
    const tokenRejection = assert.rejects(
      tokenTask,
      isCancellation,
    );

    const releaseTokenSuspension =
      tokenOwner.acquireSuspension('a saved view is being restored');
    assert.equal(tokenOwner.isSuspended(), true);
    assert.equal(tokenSignal.aborted, true);
    tokenGate.resolve();
    await Promise.all([tokenRejection, tokenOwner.settleAll()]);
    releaseTokenSuspension();

    const intentOwner = createFieldInteractionOwner();
    const intent = intentOwner.beginIntent();
    const releaseIntentSuspension =
      intentOwner.acquireSuspension('a saved view is being restored');
    assert.equal(intentOwner.isSuspended(), true);
    assert.equal(intentOwner.isIntentCurrent(intent), false);
    releaseIntentSuspension();

    await Promise.all([tokenOwner.destroy(), intentOwner.destroy()]);
  },
);

test(
  'field settlement drains tasks added by a failing task before surfacing errors',
  async () => {
    const {
      createFieldInteractionOwner,
    } = await import(
      '../assets/js/app/ui/modules/field-interaction-owner.js'
    );
    const owner = createFieldInteractionOwner();
    const later = deferred();
    const exactFailure = new Error('exact first settlement failure');
    const first = Promise.reject(exactFailure);
    first.catch(() => {
      owner.track(later.promise);
    });
    owner.track(first);

    let finished = false;
    const settlement = owner.settleAll().then(
      () => {
        finished = true;
        return null;
      },
      error => {
        finished = true;
        return error;
      },
    );
    for (let checkpoint = 0; checkpoint < 10; checkpoint++) {
      await Promise.resolve();
    }
    assert.equal(finished, false);

    later.resolve();
    const error = await settlement;
    assert.strictEqual(error, exactFailure);
  },
);

test(
  'field settlement journals a fast failure that retires before an older task',
  async () => {
    const {
      createFieldInteractionOwner,
    } = await import(
      '../assets/js/app/ui/modules/field-interaction-owner.js'
    );
    const owner = createFieldInteractionOwner();
    const older = deferred();
    owner.track(older.promise);
    const settlement = owner.settleAll();

    const exactFailure = new Error('exact fast settlement failure');
    const fastFailure = Promise.reject(exactFailure);
    fastFailure.catch(() => {});
    owner.track(fastFailure);
    for (let checkpoint = 0; checkpoint < 4; checkpoint++) {
      await Promise.resolve();
    }
    older.resolve();

    await assert.rejects(
      settlement,
      error => error === exactFailure,
    );
  },
);

test(
  'a settlement journals the failure of an interaction that replaced the one it waited for',
  async () => {
    const {
      createFieldInteractionOwner,
    } = await import(
      '../assets/js/app/ui/modules/field-interaction-owner.js'
    );
    const owner = createFieldInteractionOwner();
    const older = deferred();
    const olderTask = owner.run(async () => {
      await older.promise;
    });
    const settlement = owner.settleAll();

    const exactFailure = new Error('exact fast current failure');
    const replacement = owner.run(async () => {
      throw exactFailure;
    });
    replacement.catch(() => {});
    for (let checkpoint = 0; checkpoint < 4; checkpoint++) {
      await Promise.resolve();
    }
    older.resolve();

    await olderTask;
    await assert.rejects(
      settlement,
      error => error === exactFailure,
    );
  },
);

test(
  'a deferred duplicate intent cannot publish after a newer field selection',
  async () => {
    const { createFieldInteractionOwner } = await import(
      '../assets/js/app/ui/modules/field-interaction-owner.js'
    );
    const owner = createFieldInteractionOwner();
    const duplication = deferred();
    const intent = owner.beginIntent();
    let duplicatePublications = 0;
    const duplicateTask = duplication.promise.then(() => {
      owner.assertIntentCurrent(intent);
      duplicatePublications++;
    });
    owner.track(duplicateTask);

    const selection = owner.run(async token => {
      owner.assertCurrent(token);
      return 'newer-selection';
    });
    duplication.resolve();

    assert.equal(await selection, 'newer-selection');
    await assert.rejects(
      duplicateTask,
      isCancellation,
    );
    assert.equal(duplicatePublications, 0);
  },
);

test('a session save and a session load wait for the gene list; a load then holds the fields, retiring their choice under way', async () => {
  const settlements = {};
  const genes = deferred();
  const events = [];
  settleSessionsOnFields({
    sessionSerializer: {
      setCaptureSettlement: settle => { settlements.capture = settle; },
      setRestoreSettlement: settle => { settlements.restore = settle; },
    },
    state: { whenGenesListed: () => { events.push('genes?'); return genes.promise; } },
    fieldSelector: {
      acquireSessionRestoreOperation: async () => { events.push('retire for a load'); return () => events.push('released'); },
    },
  });
  const saving = settlements.capture();
  const loading = settlements.restore();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['genes?', 'genes?'], 'nothing is held while the genes are being listed');
  genes.resolve();
  const [releaseSave, releaseLoad] = await Promise.all([saving, loading]);
  assert.deepEqual(events.slice(2), ['retire for a load']);
  assert.equal(releaseSave, undefined, 'a save holds no choice: one made while it is written is shown');
  releaseLoad();
  assert.deepEqual(events.slice(3), ['released']);
  assert.throws(() => settleSessionsOnFields({ sessionSerializer: {}, state: {}, fieldSelector: {} }), error => error instanceof ContractError && error.code === 'session-settlement-owner');
});

test('a field whose categories are found on load adopts them, renamed, and every later load reuses them', async () => {
  const { FieldOverlayInternalMethods } = await import('../assets/js/app/state/managers/field/overlay-internals.js');
  const field = { key: 'label', kind: 'category', categories: null, loaded: false };
  const descriptor = Object.freeze({ key: 'label', kind: 'category', categories: null });
  const state = createFieldLoadingState({ obsFields: [field], obsDescriptors: [descriptor] });
  state._renameRegistry = {
    getDisplayCategory: (_source, _key, label) => (label === 'a' ? 'Alpha' : label),
    getCategoryOrder: () => null,
  };
  state._applyCategoryOverlay = FieldOverlayInternalMethods.prototype._applyCategoryOverlay;
  state._syncCentroidCategoryLabels = () => {};
  let loads = 0;
  state.fieldLoader = async () => {
    loads++;
    return { codes: Uint8Array.from([1, 0]), categories: ['a', 'b'] };
  };
  await state.ensureFieldLoaded(0, { silent: true });
  assert.deepEqual(field.categories, ['Alpha', 'b']);
  assert.deepEqual(field._originalCategories, ['a', 'b']);
  assert.deepEqual(Array.from(field.codes), [1, 0]);

  // Another view's copy of the field, made before the load, takes them from
  // the loaded data without loading again.
  const clone = { key: 'label', kind: 'category', categories: null, loaded: false };
  state.obsData = { fields: [clone] };
  await state.ensureFieldLoaded(0, { silent: true });
  assert.equal(loads, 1);
  assert.deepEqual(clone.categories, ['Alpha', 'b']);
});

/* A field chosen in the menus or duplicated, by the selector the page mounts and the dispatcher that runs its actions. */

/** Every phase of the actions `types`, as `type kind` with a failure's code, until `stop()`. */
function hearActions(...types) {
  const events = [];
  const stop = getActions().subscribe(({ type, kind, error }) => {
    if (types.includes(type) && ['start', 'done', 'failed'].includes(kind)) events.push(`${type} ${kind}${error ? ` ${error.code}` : ''}`);
  });
  return { events, stop };
}

/** Let the turns between a choice, its read and its landing pass. */
const settleTurns = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve)); };

test('a field chosen is shown on the cells it was read on, before a change of them asked for meanwhile', async t => {
  const said = recordNotices();
  const actions = getActions();
  for (const field of ['pseudotime', 'CD3E', null]) {
    await t.test(field ?? 'Duplicate', async t => {
      const mounted = mountFieldSelector();
      t.after(() => mounted.selector.destroy());
      const { log } = mounted;
      const { events, stop } = hearActions('color.by', 'field.duplicate', 'cells.open');
      t.after(stop);
      // As Subsample's Apply: it waits for work on the cells, then replaces them and refreshes the selector.
      t.after(actions.provide('cells.open', async () => {
        const end = await beginCellsChangeOnceSettled();
        mounted.changeCells();
        end();
        mounted.selector.syncFromState();
        return { cells: 5, of: 10 };
      }));

      const chosen = field === null
        ? actions.dispatch('field.duplicate', { field: { source: 'obs', key: 'pseudotime' } })
        : actions.dispatch('color.by', { field: { source: field === 'CD3E' ? 'var' : 'obs', key: field } });
      await settleTurns();
      assert.equal(mounted.reading().length, 1);
      const applied = actions.dispatch('cells.open', { mode: 'subsample', count: 5 });
      await settleTurns();
      assert.ok(!log.includes('cells changed'), 'the change waits for the field');

      mounted.release();
      await Promise.all([chosen, applied]);
      const shown = field ?? 'pseudotime (copy)';
      assert.ok(log.indexOf(`shown ${shown}`) > 0 && log.indexOf(`shown ${shown}`) < log.indexOf('cells changed'), log.join(', '));
      assert.equal(mounted.shown(), shown);
      assert.deepEqual(events.filter(event => event.includes('failed')), []);
      assert.deepEqual(said, []);
    });
  }
});

test('the menus name a field chosen and are held from its choice until it is shown or its action has ended', async t => {
  recordNotices();
  const actions = getActions();
  const mounted = mountFieldSelector();
  t.after(() => mounted.selector.destroy());
  const { menus } = mounted;
  // Another action on what coloring changes is in its turn, so the field read waits to be shown.
  let endOther;
  t.after(actions.provide('filter.category.all', () => new Promise(resolve => { endOther = () => resolve(null); })));
  const holdTurn = async () => {
    const other = actions.dispatch('filter.category.all', { field: { source: 'obs', key: 'stage' }, visible: true });
    await settleTurns();
    return other;
  };

  const before = { categorical: 'stage', continuous: null, gene: '', held: false };
  assert.deepEqual(menus(), before);
  mounted.choose('pseudotime');
  const chosen = { categorical: null, continuous: 'pseudotime', gene: '', held: true };
  await settleTurns();
  assert.deepEqual(menus(), chosen, 'being read');
  const first = holdTurn();
  await settleTurns();
  mounted.release();
  await settleTurns();
  assert.equal(mounted.shown(), 'stage');
  assert.deepEqual(menus(), chosen, 'read, waiting to be shown');
  endOther();
  await first;
  await settleTurns();
  assert.equal(mounted.shown(), 'pseudotime');
  assert.deepEqual(menus(), { ...chosen, held: false });

  // A gene an agent chooses, ended while it waits: the menus name what is shown.
  const stop = new AbortController();
  const gene = actions.dispatch('color.by', { field: { source: 'var', key: 'CD3E' } }, { signal: stop.signal });
  await settleTurns();
  const second = holdTurn();
  await settleTurns();
  mounted.release();
  await settleTurns();
  assert.deepEqual(menus(), { categorical: null, continuous: null, gene: 'CD3E', held: true });
  stop.abort(cancelled('user', 'Stopped.'));
  await assert.rejects(gene, isCancellation);
  assert.deepEqual(menus(), { ...chosen, held: false });
  endOther();
  await second;
});

test('a copy a restored view ends is not made, and says so once; a newer choice ends it without a word', async t => {
  const said = recordNotices();
  const actions = getActions();
  const duplicate = () => assert.rejects(
    actions.dispatch('field.duplicate', { field: { source: 'obs', key: 'pseudotime' } }),
    { code: 'coloring-not-shown' }
  );
  const mounted = mountFieldSelector();
  t.after(() => mounted.selector.destroy());

  // While its field is read.
  const reading = duplicate();
  await settleTurns();
  const release = await mounted.selector.acquireSessionRestoreOperation();
  await reading;
  assert.equal(said.length, 1);
  // While choices are held.
  await duplicate();
  assert.equal(said.length, 2);
  release();

  const replaced = duplicate();
  await settleTurns();
  mounted.choose('stage');
  await replaced;
  await settleTurns();
  assert.equal(said.length, 2);
  assert.ok(!mounted.log.some(line => line.startsWith('copied')));
});

const NOTEBOOK = Object.freeze({ origin: 'host', host: 'python' });

/** The parameters of each step recorded until the test ends. */
function recordSteps(t) {
  const steps = [];
  const recorder = {
    before: async ({ definition }) => ({ type: definition.type }),
    after: async ({ type }, _outcome, params) => { steps.push([type, params]); return { id: steps.length }; },
    failed: async () => {},
  };
  getActions().setRecorder(recorder);
  t.after(() => getActions().setRecorder(null));
  return steps;
}

test('a field, a gene and a copy color the view they were asked for when another is selected before they are read, and the step names it', async t => {
  const said = recordNotices();
  const actions = getActions();
  const steps = recordSteps(t);
  for (const [name, type, field, shown] of [
    ['a field', 'color.by', { source: 'obs', key: 'pseudotime' }, 'pseudotime'],
    ['a gene', 'color.by', { source: 'var', key: 'CD3E' }, 'CD3E'],
    ['a copy of a field', 'field.duplicate', { source: 'obs', key: 'pseudotime' }, 'pseudotime (copy)'],
    ['a copy of a gene', 'field.duplicate', { source: 'var', key: 'CD3E' }, 'CD3E (copy)'],
  ]) {
    await t.test(name, async t => {
      const mounted = mountFieldSelector();
      t.after(() => mounted.selector.destroy());
      const { log, menus } = mounted;
      const early = mounted.keepView('Early');
      const chosen = actions.dispatch(type, { field });
      await settleTurns();
      mounted.focus(early);
      // The menus are the selected view's, and free, while the other's choice is read.
      assert.deepEqual(menus(), { categorical: 'stage', continuous: null, gene: '', held: false });
      if (type === 'color.by') {
        mounted.focus('live');
        assert.equal(menus().held, true, 'the choice under way is that view\'s');
        mounted.focus(early);
      }
      mounted.release();
      const { outcome } = await chosen;
      assert.deepEqual([mounted.shown('live'), mounted.shown(early)], [shown, 'stage'], log.join(', '));
      assert.equal(log.at(-1), 'other view refreshed');
      assert.equal(log.filter(line => line.startsWith('copied')).length, type === 'field.duplicate' ? 1 : 0);
      assert.equal(outcome.label, undefined, 'the live view has no name of its own');
      assert.deepEqual(steps.splice(0), [[type, { field, view: 'View 1' }]]);
      assert.deepEqual(menus(), { categorical: 'stage', continuous: null, gene: '', held: false });
    });
  }
  await t.test('nothing, and a view named', async t => {
    const mounted = mountFieldSelector();
    t.after(() => mounted.selector.destroy());
    const early = mounted.keepView('Early');
    // Two lines of one cell, one for each view: both land.
    const named = [
      actions.dispatch('color.by', { field: { source: 'var', key: 'CD3E' }, view: 'View 2' }, NOTEBOOK),
      actions.dispatch('color.by', { field: null, view: 'View 1' }, NOTEBOOK),
    ];
    await settleTurns();
    mounted.release();
    assert.equal((await named[0]).outcome.label, 'Early');
    await named[1];
    assert.deepEqual([mounted.shown('live'), mounted.shown(early)], [null, 'CD3E']);
    // The one in focus as it lands is not named in its step.
    assert.deepEqual(steps.splice(0).map(([, params]) => params), [{ field: { source: 'var', key: 'CD3E' }, view: 'View 2' }, { field: null }]);
    const reads = mounted.log.length;
    await assert.rejects(actions.dispatch('color.by', { field: null, view: 'View 3' }), { code: 'no-such-view' });
    assert.equal(mounted.log.length, reads);
  });
  for (const [name, pick, menusOf, shown] of [
    ['a field', mounted => mounted.choose('pseudotime'), { categorical: null, continuous: 'pseudotime', gene: '' }, 'pseudotime'],
    ['a gene', mounted => mounted.type('CD3E'), { categorical: null, continuous: null, gene: 'CD3E' }, 'CD3E'],
  ]) {
    await t.test(`${name} chosen while a view is being kept is of the kept view: named in the menus from the choice on, in whichever view is in focus`, async t => {
      const mounted = mountFieldSelector();
      t.after(() => mounted.selector.destroy());
      const making = deferred();
      let kept = null;
      t.after(actions.provide('view.keep', async () => {
        await making.promise;
        kept = mounted.keepView();
        mounted.focus(kept);
        return { view: 'View 2' };
      }));
      const keeping = actions.dispatch('view.keep', {});
      pick(mounted);
      await settleTurns();
      const chosen = { ...menusOf, held: true };
      assert.deepEqual([mounted.menus(), mounted.reading()], [chosen, []], 'named, and not yet read');
      making.resolve();
      await keeping;
      assert.deepEqual(mounted.menus(), chosen, 'the kept view takes the focus, its choice still named');
      await settleTurns();
      // Read now, for the kept view alone.
      assert.deepEqual(mounted.menus(), chosen);
      mounted.focus('live');
      assert.deepEqual(mounted.menus(), { categorical: 'stage', continuous: null, gene: '', held: false });
      mounted.focus(kept);
      mounted.release();
      await actions.idle();
      await settleTurns();
      assert.deepEqual([mounted.shown('live'), mounted.shown(kept)], ['stage', shown]);
      assert.deepEqual(mounted.menus(), { ...chosen, held: false });
      assert.deepEqual(steps.splice(0).map(([type]) => type), ['view.keep', 'color.by']);
    });
  }
  await t.test('a field that is not there: refused, and the gene being read is shown', async t => {
    const mounted = mountFieldSelector();
    t.after(() => mounted.selector.destroy());
    const gene = actions.dispatch('color.by', { field: { source: 'var', key: 'CD3E' } });
    await settleTurns();
    await assert.rejects(actions.dispatch('color.by', { field: { source: 'obs', key: 'stag' } }), { code: 'no-such-field' });
    await assert.rejects(actions.dispatch('color.by', { field: { source: 'var', key: 'CD3Z' } }), { code: 'no-such-gene' });
    mounted.release();
    await gene;
    assert.equal(mounted.shown(), 'CD3E');
    steps.splice(0);
  });
  assert.deepEqual(said, []);
});

test('a coloring or a copy whose view was closed before it was read is refused, said once with both names', async t => {
  const actions = getActions();
  for (const type of ['color.by', 'field.duplicate']) {
    await t.test(type, async t => {
      const said = recordNotices();
      const mounted = mountFieldSelector();
      t.after(() => mounted.selector.destroy());
      const early = mounted.keepView('Early');
      mounted.focus(early);
      const chosen = actions.dispatch(type, { field: { source: 'var', key: 'CD3E' } });
      await settleTurns();
      mounted.focus('live');
      mounted.closeView(early);
      mounted.release();
      await assert.rejects(chosen, error => error.code === 'coloring-view-closed' && error.message.includes('"CD3E"') && error.message.includes('View 2 "Early"'));
      assert.equal(said.length, 1);
      assert.equal(mounted.shown(), 'stage');
      assert.ok(!mounted.log.some(line => /^(copied|shown CD3E)/.test(line)), mounted.log.join(', '));
    });
  }
});

test('a gene read in parts is drawn so far in its own view alone, and the view\'s colors come back when it ends unshown, stopped too', async t => {
  recordNotices();
  const mounted = mountFieldSelector();
  t.after(() => mounted.selector.destroy());
  const { log } = mounted;
  const early = mounted.keepView();
  const stop = new AbortController();
  const chosen = getActions().dispatch('color.by', { field: { source: 'var', key: 'CD3E' } }, { signal: stop.signal });
  await settleTurns();
  mounted.partly('CD3E');
  mounted.focus(early);
  mounted.partly('CD3E');
  assert.deepEqual(log.filter(line => line.startsWith('partly')), ['partly CD3E in live']);
  stop.abort(cancelled('user', 'Stopped.'));
  await assert.rejects(chosen, isCancellation);
  await settleTurns();
  assert.deepEqual(log.filter(line => line.startsWith('colors back')), ['colors back in live']);
  assert.equal(mounted.shown(early), 'stage');
});
