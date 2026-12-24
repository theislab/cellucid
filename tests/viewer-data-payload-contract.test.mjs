/**
 * What the viewer takes as the live cells (`setData`, `resizeLiveCells`):
 * `pointCount` cells with their colors and transparency, and the positions
 * of the layout the live view shows, or none. Cells with no layout (a file
 * that stores no embedding) publish positions, layout and dimension all
 * null; without this, the scene of such a file could not be published, or
 * half a layout (positions without the key they belong to) could reach the
 * renderer.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { assertViewerDataPayload } from '../assets/js/rendering/viewer/viewer-contracts.js';

function cells(pointCount, extra = {}) {
  return {
    positions: null,
    colors: new Uint8Array(pointCount * 4),
    transparency: new Uint8Array(pointCount).fill(1),
    dimensionLevel: null,
    layoutKey: null,
    pointCount,
    ...extra,
  };
}

test('cells with no layout are published with their colors and transparency', () => {
  const payload = cells(3);
  const exact = assertViewerDataPayload(payload);
  assert.equal(exact.pointCount, 3);
  assert.equal(exact.positions, null);
  assert.equal(exact.layoutKey, null);
  assert.equal(exact.dimensionLevel, null);
  // The scene of no dataset is that scene with no cells.
  assert.equal(assertViewerDataPayload(cells(0)).pointCount, 0);
});

test('cells with a layout carry its positions, its key and its dimension together', () => {
  const exact = assertViewerDataPayload(cells(2, {
    positions: Float32Array.from([0, 0, 1, 1]), dimensionLevel: 2, layoutKey: 'X_umap',
  }));
  assert.deepEqual([exact.pointCount, exact.dimensionLevel, exact.layoutKey], [2, 2, 'X_umap']);
  for (const half of [
    { positions: Float32Array.from([0, 0, 1, 1]) },
    { layoutKey: 'X_umap' },
    { dimensionLevel: 2 },
    { positions: Float32Array.from([0, 0, 1, 1]), layoutKey: 'X_umap' },
    { positions: Float32Array.from([0, 0, 1, 1]), dimensionLevel: 2 },
  ]) {
    assert.throws(() => assertViewerDataPayload(cells(2, half)), { code: 'viewer-positions-together' });
  }
});

test('every per-cell array is held to the cell count', () => {
  assert.throws(() => assertViewerDataPayload(cells(2, {
    positions: Float32Array.from([0, 0, 1]), dimensionLevel: 2, layoutKey: 'X_umap',
  })), { code: 'float32-array-length' });
  assert.throws(() => assertViewerDataPayload({ ...cells(2), colors: new Uint8Array(4) }), { code: 'uint8-array-length' });
  assert.throws(() => assertViewerDataPayload({ ...cells(2), transparency: new Uint8Array(3) }), { code: 'uint8-array-length' });
  for (const pointCount of [-1, 1.5, Number.NaN, '2']) {
    assert.throws(() => assertViewerDataPayload({ ...cells(2), pointCount }), { code: 'viewer-point-count' });
  }
  const { pointCount: _dropped, ...withoutCount } = cells(2);
  assert.throws(() => assertViewerDataPayload(withoutCount), { code: 'record-keys' });
});
