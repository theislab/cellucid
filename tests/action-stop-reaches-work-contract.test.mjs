/**
 * An action's Stop reaches the work its implementation waits for. The
 * dispatcher waits for a stopped action to end before it puts back what the
 * action changed (never a half-made change), so a wait not tied to the
 * action's signal holds every later history move and every action on its
 * domains until that work ends. Each shared wait below takes the signal:
 *
 * - a view's embedding (`setViewRepresentation`, under `view.embedding.*`
 *   and the `views` domain's restore): stopped while it waits for its turn
 *   or its coordinates, it throws why at once and publishes nothing;
 * - a field copied (`duplicateField`, under `field.duplicate`): stopped
 *   while its source field is read, nothing is made;
 * - the history report's pictures (`history.report`): stopped, no further
 *   step is shown, the jump under way ends and the step shown before comes
 *   back before the report ends as a cancellation.
 *
 * That each action hands its own signal to these is held where the action
 * is driven: the embedding actions in `representation-controls-contract`,
 * `view.keep` with a branch in `view-controls-owner-derivation-contract`,
 * `history.saved.open` in `dataset-open-action`, `history-dataset-histories`
 * and `session-dataset-source-contract`, and on the page itself (the copy in
 * `browser/actions-fields.spec`, the report in
 * `browser/agent-person-features.spec`, the saved state's restore in
 * `browser/agent-chat-histories.spec`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { DataStateViewMethods } from '../assets/js/app/state/managers/view-manager.js';
import { DataStateMappingMethods } from '../assets/js/app/state/managers/mapping-manager.js';
import { createViewsDomain } from '../assets/js/app/state/domains/views.js';
import { FieldOverlayPublicMethods } from '../assets/js/app/state/managers/field/overlay-public.js';
import { createHistorySharing } from '../assets/js/app/ui/modules/state/share.js';
import { abortReason, cancelled, onAbort } from '../assets/js/utils/abort.js';
import { outcomeOf } from './helpers/settles.mjs';
import { DEFAULT_TISSUE_SETTINGS } from '../assets/js/data/tissue.js';

const STOP = () => cancelled('user', 'The person stopped Claude.');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

/** A 2-cell page whose live view shows `2d`; `3d`'s coordinates arrive when `positions` resolves. */
function representationState(positions) {
  const published = [];
  const layouts = { '2d': 2, '3d': 3 };
  const viewLayouts = new Map([['live', '2d']]);
  const manager = {
    getLayout: key => ({ layoutKey: key, dimension: layouts[key], label: key }),
    getPositions: () => positions,
    getViewLayout: id => viewLayouts.get(id),
    getDefaultLayout: level => (level === 3 ? '3d' : '2d'),
    getOpeningLayout: level => (level === 3 ? '3d' : '2d'),
    getEnabledLayoutsForDimension: level => Object.keys(layouts).filter(key => layouts[key] === level).map(layoutKey => ({ layoutKey })),
    resolveRepresentation: ref => (ref.columns.length === 3 ? '3d' : '2d'),
    viewLayouts,
    isEnabled: () => true,
    pinLayout: () => () => {},
    residentLayouts: () => [],
    setViewLayout: (id, key) => { published.push(['layout', id, key]); viewLayouts.set(id, key); },
  };
  const state = Object.assign(Object.create(DataStateViewMethods.prototype), {
    // An embedding named by its key (the representation picker's, an action's) is the mapping's to show.
    setViewEmbeddingRef: DataStateMappingMethods.prototype.setViewEmbeddingRef,
    _unusableEmbeddings: new Map(),
    activeViewId: 'live',
    centroidColors: null,
    centroidLabels: [],
    centroidPositions: null,
    dimensionManager: manager,
    getFieldForView: () => null,
    pointCount: 2,
    positionsArray: Float32Array.from([-0.5, -0.5, 0.5, 0.5]),
    positionsDimension: 2,
    viewer: {
      beginDrawOrder: () => {},
      prepareDrawOrder: async () => {},
      setViewEmbedding: (id, { dimension }) => published.push(['viewer', id, dimension]),
      updatePositions: (_positions, level) => published.push(['positions', 'live', level]),
    },
    viewContexts: new Map([['live', { id: 'live', followsDefault: true, centroidPositions: null, centroidColors: null, centroidLabels: [] }]]),
    _dimensionChangeLock: null,
    emit: () => {},
  });
  return { state, published, viewLayouts };
}

test('a view\'s embedding stopped while its coordinates are read ends at once and publishes nothing', async () => {
  const coordinates = deferred();
  const { state, published, viewLayouts } = representationState(coordinates.promise);
  const stop = new AbortController();
  const changing = state.setViewRepresentation('live', '3d', { followsDefault: true, signal: stop.signal });
  await new Promise(resolve => setImmediate(resolve));
  const reason = STOP();
  stop.abort(reason);
  const outcome = await outcomeOf(changing);
  assert.equal(outcome.error, reason);
  assert.deepEqual(published, [], 'nothing published');
  assert.equal(viewLayouts.get('live'), '2d');
  // The coordinates arriving later change nothing; the next change runs (its turn is free).
  coordinates.resolve(new Float32Array(6));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(published, []);
  await state.setViewRepresentation('live', '3d', { followsDefault: true });
  assert.equal(viewLayouts.get('live'), '3d');
  // A caller already stopped changes nothing.
  const stopped = new AbortController();
  stopped.abort(STOP());
  await assert.rejects(state.setViewRepresentation('live', '2d', { followsDefault: true, signal: stopped.signal }), error => error.name === 'AbortError');
  assert.equal(viewLayouts.get('live'), '3d');
  // Anything but a signal is refused as before.
  await assert.rejects(state.setViewRepresentation('live', '2d', { followsDefault: true, signal: 'stop' }), { code: 'representation-options' });
});

test('every embedding change of the state, stopped while it waits for its turn or its coordinates, ends at once and publishes nothing', async () => {
  // What the representation picker and its actions call (`representation-controls-contract` holds that each action
  // gives its own signal): an embedding named by its key, a dimension's default, and the next one of a dimension.
  const changes = [
    ['an embedding by its key', (state, signal) => state.setViewEmbeddingRef('live', { key: 'X_umap_3d', columns: [0, 1, 2] }, { signal })],
    ['a dimension\'s default', (state, signal) => state.showDefaultRepresentation('live', 3, { signal })],
    ['the next of a dimension', (state, signal) => state.cycleRepresentation('live', 3, { signal })],
  ];
  for (const [what, change] of changes) {
    const coordinates = deferred();
    const { state, published, viewLayouts } = representationState(coordinates.promise);
    const stop = new AbortController();
    const changing = change(state, stop.signal);
    await new Promise(resolve => setImmediate(resolve));
    const reason = STOP();
    stop.abort(reason);
    assert.equal((await outcomeOf(changing)).error, reason, `${what}: ends as the stop says`);
    assert.deepEqual(published, [], `${what}: nothing published`);
    assert.equal(viewLayouts.get('live'), '2d', what);
  }
  // Waiting for its turn behind a change that reads its coordinates, a stopped change ends at once; the first goes on.
  const coordinates = deferred();
  const { state, viewLayouts } = representationState(coordinates.promise);
  const first = state.setViewRepresentation('live', '3d', { followsDefault: true });
  await new Promise(resolve => setImmediate(resolve));
  const stop = new AbortController();
  const waiting = state.setViewRepresentation('live', '2d', { followsDefault: true, signal: stop.signal });
  await new Promise(resolve => setImmediate(resolve));
  const reason = STOP();
  stop.abort(reason);
  assert.equal((await outcomeOf(waiting)).error, reason, 'stopped while it waits for its turn');
  coordinates.resolve(new Float32Array(6));
  await first;
  assert.equal(viewLayouts.get('live'), '3d', 'the change ahead of it is made');
});

test('a views restore hands its signal to each view\'s embedding: stopped while one is shown, it ends as the stop says', async () => {
  // A history move's restore of the views domain (its Stop): one view whose embedding changes from 2d to 3d.
  const given = [];
  const state = {
    getActiveViewId: () => 'live',
    setActiveView: () => {},
    viewContexts: new Map([['live', { followsDefault: true }]]),
    viewFollowsDefault: () => true,
    getViewLayoutKey: () => '2d',
    getTissueSettings: () => DEFAULT_TISSUE_SETTINGS,
    setTissueSettings: async () => {},
    dimensionManager: { viewLayouts: new Map([['live', '2d']]), getLayout: () => ({ provenance: null }) },
    setViewRepresentation: (id, layoutKey, { signal }) => {
      given.push([id, layoutKey, signal]);
      return new Promise((_resolve, reject) => onAbort(signal, () => reject(abortReason(signal))));
    },
  };
  const viewer = {
    getSnapshotViews: () => [],
    getViewLayout: () => ({ mode: 'single', liveViewHidden: false }),
    getCentroidFlags: () => ({ points: false, labels: false }),
    getViewName: () => null,
    getCamerasLocked: () => false,
  };
  const views = createViewsDomain({ state, viewer, refreshUi: () => {} });
  const wanted = { ...views.capture(), views: [{ embedding: { layout: '3d' }, followsDefault: true, centroids: { points: false, labels: false } }] };
  const stop = new AbortController();
  const restoring = views.restore(wanted, { signal: stop.signal });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(given.map(([id, layoutKey, signal]) => [id, layoutKey, signal === stop.signal]), [['live', '3d', true]]);
  const reason = STOP();
  stop.abort(reason);
  assert.equal((await outcomeOf(restoring)).error, reason);
});

test('a field copy stopped while its source field is read makes nothing', async () => {
  const sourceField = { key: 'score', kind: 'continuous', loaded: false };
  const asked = [];
  let made = 0;
  const state = Object.assign(Object.create(FieldOverlayPublicMethods.prototype), {
    _datasetGeneration: 1,
    obsData: { fields: [sourceField] },
    pointCount: 2,
    varData: { fields: [] },
    getDatasetGeneration() { return this._datasetGeneration; },
    // A read that ends with the signal it is given (`ensureFieldLoaded`).
    ensureFieldLoaded: (_index, { signal = null } = {}) => new Promise((_resolve, reject) => {
      asked.push(signal);
      onAbort(signal, () => reject(abortReason(signal)));
    }),
    _userDefinedFields: { createContinuousAlias() { made++; } },
  });
  const stop = new AbortController();
  const copying = state.duplicateField('obs', 0, { newKey: 'score copy', signal: stop.signal });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(asked[0], stop.signal, 'the read is given the signal');
  const reason = STOP();
  stop.abort(reason);
  const outcome = await outcomeOf(copying);
  assert.equal(outcome.error, reason);
  assert.equal(made, 0);
  assert.equal(state.obsData.fields.length, 1);
});

/** A history shown at s3 (s0 → s1 → s2 → s3); `jump` moves its head, and the jump to s2 holds until its signal aborts. */
function reportPage() {
  const steps = new Map([
    ['s0', { id: 's0', parent: null, label: 'Opened' }],
    ['s1', { id: 's1', parent: 's0', label: 'One' }],
    ['s2', { id: 's2', parent: 's1', label: 'Two' }],
    ['s3', { id: 's3', parent: 's2', label: 'Three' }],
  ].map(([id, step]) => [id, { kind: id === 's0' ? 'root' : 'action', touches: [], readAt: null, ...step }]));
  const history = {
    id: 't1', headId: 's3', activeBranch: 'main',
    step: id => steps.get(id),
    branch: () => ({ tip: 's3', name: 'Main' }),
    history: { steps, branches: [{ id: 'main', name: 'Main', tip: 's3' }], activeBranch: 'main', get headId() { return history.headId; } },
  };
  const jumps = [];
  const jump = (stepId, { signal = null } = {}) => {
    jumps.push([stepId, signal !== null]);
    if (stepId !== 's2') {
      history.headId = stepId;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      onAbort(signal, () => reject(abortReason(signal)));
    });
  };
  const pictured = [];
  const sharing = createHistorySharing({
    ownerDocument: {},
    history: () => null,
    view: () => history,
    jump,
    datasetFacts: () => ({ name: 'Demo' }),
    citation: async () => null,
    pictures: async () => { pictured.push(history.headId); return { bytes: Uint8Array.of(0xff, 0xd8, 0xff), mimeType: 'image/jpeg' }; },
    reportDom: null,
    run: task => task(),
  });
  return { sharing, history, jumps, pictured };
}

test('a report stopped while it shows a step for a picture ends at once and comes back to the step shown', async () => {
  const { sharing, history, jumps, pictured } = reportPage();
  const stop = new AbortController();
  const reporting = sharing.report({ pictures: ['s1', 's2', 's3'], signal: stop.signal });
  while (jumps.length < 2) await new Promise(resolve => setImmediate(resolve));
  const reason = STOP();
  stop.abort(reason);
  const outcome = await outcomeOf(reporting);
  assert.equal(outcome.error, reason);
  assert.deepEqual(jumps, [['s1', true], ['s2', true], ['s3', false]], 'no further step; the step shown before comes back, whatever stopped');
  assert.deepEqual(pictured, ['s1']);
  assert.equal(history.headId, 's3');
});
