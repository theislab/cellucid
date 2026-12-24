/**
 * Connectivity's level of detail and visibility: the one shared
 * \`LodMembership\` validator it reads the level of detail through, the edge
 * selection (an edge is shown exactly when both its cells pass the point
 * threshold and the level of detail), and the application's rollback of a
 * transparency the viewer refused. The connectivity panel's own work (each
 * pane's edges, the selected pane counted, one Max edges for every pane, a
 * refresh the GPU keeps refusing) is walked in
 * \`browser/connectivity-open-cells.spec.mjs\`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MIN_VISIBLE_ALPHA_BYTE,
  POINT_VISIBILITY_THRESHOLD,
} from '../assets/js/rendering/alpha-visibility.js';
import {
  viewContextViewerSyncMethods,
} from '../assets/js/app/state/managers/view-context-viewer-sync.js';
import {
  connectivityVisibleCells,
  countVisibleConnectivityEdges,
  createConnectivityEdgeIndex,
  createConnectivitySelectionScratch,
  selectConnectivityEdges,
} from '../assets/js/rendering/connectivity-edge-selection.js';
import { requireLodMembership } from '../assets/js/rendering/high-perf/renderer-contracts.js';
import { connectivityEdgesFromPairs } from './helpers/connectivity-edges.mjs';
import { admissionMembership, prefixMembership } from './helpers/lod-membership.mjs';

function nextFloat32(value, direction) {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value, true);
  const bits = view.getUint32(0, true);
  view.setUint32(0, bits + direction, true);
  return view.getFloat32(0, true);
}

test('connectivity takes the level of detail through the one shared LodMembership validator', () => {
  const owner = { pointCount: 3, dimensionLevel: 2, owner: 'Connectivity level of detail' };
  const tree = admissionMembership(Uint8Array.from([0, 2, 1]), 1, { dimensionLevel: 2 });
  const rank = prefixMembership(3, 2, { dimensionLevel: 2 });
  assert.equal(requireLodMembership(null, owner), null);
  assert.equal(requireLodMembership(tree, owner), tree);
  assert.equal(requireLodMembership(rank, owner), rank);
  // A record carrying more fields than the contract names still passes.
  const extra = Object.freeze({ ...rank, ownerNote: 'kept' });
  assert.equal(requireLodMembership(extra, owner), extra);
  assert.throws(() => requireLodMembership({ ...tree }, owner), { code: 'render-lod-membership' });
  assert.throws(
    () => requireLodMembership(Object.freeze({ ...tree, admissionLevels: Uint8Array.from([0, 1]) }), owner),
    { code: 'render-lod-admission' }
  );
  assert.throws(() => requireLodMembership(Object.freeze({ ...tree, dimensionLevel: 3 }), owner), { code: 'render-lod-membership-shape' });
  assert.throws(() => requireLodMembership(Object.freeze({ ...tree, generationToken: null }), owner), { code: 'render-lod-generation' });
  assert.throws(() => requireLodMembership(Object.freeze({ ...tree, generationToken: 1 }), owner), { code: 'render-lod-generation' });
  assert.throws(() => requireLodMembership(Object.freeze({ ...tree, lodLevel: 0xff }), owner), { code: 'render-lod-reduced-level' });
  assert.throws(() => requireLodMembership(Object.freeze({ ...rank, count: 4 }), owner), { code: 'render-lod-reduced-level' });
  assert.throws(
    () => requireLodMembership(Object.freeze({ ...rank, indices: Uint32Array.of(0) }), owner),
    { code: 'render-lod-indices' }
  );
});

test('an edge is visible exactly when both endpoints pass the point threshold and the LOD admission boundary', () => {
  const belowThreshold = nextFloat32(
    POINT_VISIBILITY_THRESHOLD,
    -1
  );
  const aboveThreshold = nextFloat32(
    POINT_VISIBILITY_THRESHOLD,
    1
  );
  assert.equal(MIN_VISIBLE_ALPHA_BYTE, 3);
  assert.equal(Math.round(belowThreshold * 255), MIN_VISIBLE_ALPHA_BYTE - 1);
  assert.equal(Math.round(POINT_VISIBILITY_THRESHOLD * 255), MIN_VISIBLE_ALPHA_BYTE);
  assert.equal(Math.round(aboveThreshold * 255), MIN_VISIBLE_ALPHA_BYTE);

  // Transparency bytes are 0 or 1 (alpha-visibility.js): 1 passes the shared
  // threshold, 0 does not. Admission level <= the pane's level passes LOD.
  const sources = Uint32Array.from([0, 0, 1, 2]);
  const destinations = Uint32Array.from([1, 2, 3, 3]);
  const transparency = Uint8Array.from([1, 1, 1, 0]);
  const admissionLevels = Uint8Array.from([0, 1, 2, 0]);
  const index = createConnectivityEdgeIndex(connectivityEdgesFromPairs(sources, destinations, 4));
  const visibleAt = (lodMembership) => {
    const visibility = { transparency, lodMembership };
    const { mask } = connectivityVisibleCells(visibility, null);
    const output = new Uint32Array(4 * 3);
    const { shown } = selectConnectivityEdges(index, mask, 4, output, createConnectivitySelectionScratch());
    assert.equal(shown, countVisibleConnectivityEdges(index, mask, 0, 4));
    // Each record names its endpoints: map it back to its edge.
    return Array.from({ length: shown }, (_value, record) => {
      const edge = Array.from(sources).findIndex(
        (source, at) => source === output[record * 3] && destinations[at] === output[record * 3 + 1]
      );
      assert.notEqual(edge, -1);
      return edge;
    }).sort();
  };
  // Cell 3 is hidden: edges 1-3 and 2-3 are not visible.
  assert.deepEqual(visibleAt(null), [0, 1]);
  // LOD level 1 admits cells 0, 1 and 3: edge 0-2 (cell 2 at level 2) goes.
  assert.deepEqual(visibleAt(admissionMembership(admissionLevels, 1)), [0]);
  assert.deepEqual(visibleAt(admissionMembership(admissionLevels, 2)), [0, 1]);
  // A rank-order level of the first two cells keeps only edge 0-1.
  assert.deepEqual(visibleAt(prefixMembership(4, 2)), [0]);
  assert.deepEqual(visibleAt(prefixMembership(4, 3)), [0, 1]);
});

test('application transparency rolls back to the accepted viewer owner on publication failure', () => {
  const accepted = Uint8Array.from([1, 1, 0]);
  const categoryTransparency = Uint8Array.from([0, 0, 1]);
  const publicationError = new Error('synthetic GPU upload failure');
  let countSyncs = 0;
  const state = {
    activeViewId: 'live',
    categoryTransparency,
    viewer: {
      getViewTransparency(viewId) {
        assert.equal(viewId, 'live');
        return accepted;
      },
      updateTransparency(owner) {
        assert.equal(owner, categoryTransparency);
        throw publicationError;
      },
    },
    _isLiveView() {
      return true;
    },
    _updateActiveCategoryCounts() {
      countSyncs += 1;
    },
  };

  assert.throws(
    () => viewContextViewerSyncMethods._pushTransparencyToViewer.call(state),
    (error) => error === publicationError
  );
  // The transparency is restored; the colors carry no visibility to restore.
  assert.deepEqual(Array.from(categoryTransparency), Array.from(accepted));
  assert.equal(countSyncs, 1);
});
