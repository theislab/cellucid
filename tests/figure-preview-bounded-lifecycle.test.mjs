/**
 * The figure preview's sampling: bounded at any cell count, exact at its
 * boundaries, fenced by epoch and certificate, its crop mapping, and the
 * drawings other threads make for it, each asked for once. What the
 * preview's interface does with it (reads the viewer's arrays in place, rests
 * while the camera moves, a frame moved by one pointer, its teardown) is
 * walked in `browser/figure-export.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  areFigurePreviewCertificatesEqual,
  createFigurePreviewEpochFence,
  mapFigurePreviewPointToPlot,
} from '../assets/js/app/ui/modules/figure-export/figure-export-ui.js';
import { createKeptDrawing } from '../assets/js/app/ui/modules/figure-export/utils/kept-drawing.js';
import {
  reducePointsByDensity,
} from '../assets/js/app/ui/modules/figure-export/utils/density-reducer.js';

const IDENTITY_MATRIX = Float32Array.from([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function renderState({
  viewportHeight = 100,
  viewportWidth = 100,
} = {}) {
  return {
    mvpMatrix: IDENTITY_MATRIX,
    coveredLeft: 0,
    viewportHeight,
    viewportWidth,
  };
}

function observeNumericReads(owner, counter) {
  return new Proxy(owner, {
    get(target, key) {
      if (/^(?:0|[1-9][0-9]*)$/.test(String(key))) {
        counter.count++;
      }
      return Reflect.get(target, key, target);
    },
  });
}

test('large-N preview reads and retains only bounded sampled ownership', () => {
  const pointCount = 1_000_000;
  const maxScanPoints = 1_000;
  const targetCount = 100;
  const positionsOwner = new Float32Array(pointCount * 3);
  const highlightOwner = new Uint8Array(pointCount);
  highlightOwner.fill(255);
  const stride = Math.ceil(pointCount / maxScanPoints);
  for (
    let pointIndex = 0;
    pointIndex < pointCount;
    pointIndex += stride
  ) {
    positionsOwner[pointIndex * 3] =
      pointIndex / pointCount;
  }

  const positionReads = { count: 0 };
  const highlightReads = { count: 0 };
  const sparseReads = { count: 0 };
  const positions = observeNumericReads(
    positionsOwner,
    positionReads
  );
  const highlightArray = observeNumericReads(
    highlightOwner,
    highlightReads
  );
  const hugeSparseOwner = new Proxy(
    new Array(pointCount),
    {
      get(target, key) {
        if (/^(?:0|[1-9][0-9]*)$/.test(String(key))) {
          sparseReads.count++;
        }
        return Reflect.get(target, key);
      },
    }
  );

  const reduced = reducePointsByDensity({
    positions,
    dimension: 3,
    highlightArray,
    highlightedIndices: hugeSparseOwner,
    renderState: renderState(),
    targetCount,
    maxScanPoints,
    gridSize: 32,
    seed: 20260730,
  });

  assert.equal(reduced.index.length, targetCount);
  assert.equal(reduced.scannedSourceCount, maxScanPoints);
  assert.equal(reduced.candidateSourceCount, pointCount);
  assert.equal(reduced.highlighted.length, targetCount);
  assert.equal(
    Array.from(reduced.highlighted).every(value => value === 255),
    true
  );
  for (let outputIndex = 0; outputIndex < targetCount; outputIndex++) {
    const sourceIndex = reduced.index[outputIndex];
    assert.equal(sourceIndex % stride, 0);
    // Identity projection on a 100 × 100 viewport: x is the source's own.
    assert.ok(
      Math.abs(reduced.x[outputIndex] - (positionsOwner[sourceIndex * 3] * 0.5 + 0.5) * 100) < 1e-3
    );
  }

  assert.equal(
    sparseReads.count,
    0,
    'H > target must not traverse the huge sparse highlight inventory'
  );
  assert.ok(positionReads.count < 10_000, positionReads.count);
  assert.ok(highlightReads.count < 10_000, highlightReads.count);
  assert.ok(
    positionReads.count + highlightReads.count <
      15_000
  );
  for (const retained of Object.values(reduced)) {
    assert.notStrictEqual(retained, positions);
    assert.notStrictEqual(retained, highlightArray);
    assert.notStrictEqual(retained, hugeSparseOwner);
  }
  const retainedBytes = [
    reduced.x,
    reduced.y,
    reduced.alpha,
    reduced.index,
    reduced.highlighted,
  ].reduce((sum, owner) => sum + owner.byteLength, 0);
  assert.ok(retainedBytes < 10_000, retainedBytes);

  const sparseHighlightArray = new Uint8Array(pointCount);
  const sparseHighlightIds = [999_997, 999_998, 999_999];
  for (const sourceIndex of sparseHighlightIds) {
    sparseHighlightArray[sourceIndex] = 255;
  }
  const sparseVisible = reducePointsByDensity({
    positions: positionsOwner,
    dimension: 3,
    highlightArray: sparseHighlightArray,
    highlightedIndices: sparseHighlightIds,
    renderState: renderState(),
    targetCount: 5,
    maxScanPoints,
    gridSize: 32,
    seed: 20260730,
  });
  assert.equal(sparseVisible.candidateSourceCount, pointCount);
  assert.equal(
    sparseVisible.scannedSourceCount,
    maxScanPoints + sparseHighlightIds.length
  );
  for (const sourceIndex of sparseHighlightIds) {
    assert.equal(sparseVisible.index.includes(sourceIndex), true);
  }
});

test('preview sampling consumes the exact cap just above its boundary', () => {
  const pointCount = 101;
  const positions = new Float32Array(pointCount * 3);

  const reduced = reducePointsByDensity({
    positions,
    dimension: 3,
    renderState: renderState(),
    targetCount: 10,
    maxScanPoints: 100,
    gridSize: 32,
    seed: 19,
  });

  assert.equal(reduced.candidateSourceCount, pointCount);
  assert.equal(reduced.scannedSourceCount, 100);
  assert.equal(reduced.index.length, 10);
  assert.throws(
    () => reducePointsByDensity({
      positions,
      dimension: 3,
      renderState: renderState(),
      targetCount: 10,
      maxScanPoints: 0,
    }),
    { code: 'density-scan-points' }
  );
});

test('small sparse highlights preserve exact source positions and sampled ownership', () => {
  const pointCount = 100;
  const positions = new Float32Array(pointCount * 3);
  const highlightArray = new Uint8Array(pointCount);
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
    positions[pointIndex * 3] =
      ((pointIndex % 10) + 0.5) / 5 - 1;
    positions[pointIndex * 3 + 1] =
      (Math.floor(pointIndex / 10) + 0.5) / 5 - 1;
    positions[pointIndex * 3 + 2] = pointIndex / 100;
  }
  const highlightedIndices = [97, 98, 99];
  for (const pointIndex of highlightedIndices) {
    highlightArray[pointIndex] = 255;
  }

  const reduced = reducePointsByDensity({
    positions,
    dimension: 3,
    highlightArray,
    highlightedIndices,
    renderState: renderState(),
    targetCount: 10,
    maxScanPoints: 10,
    gridSize: 32,
    seed: 41,
  });
  const slotBySource = new Map(
    Array.from(reduced.index, (sourceIndex, slot) => [
      sourceIndex,
      slot,
    ])
  );
  assert.equal(
    reduced.scannedSourceCount,
    13,
    'the exact scan count includes the capped base stride and three sparse supplements'
  );
  assert.equal(reduced.candidateSourceCount, pointCount);
  for (const sourceIndex of highlightedIndices) {
    const slot = slotBySource.get(sourceIndex);
    assert.notEqual(slot, undefined);
    assert.equal(reduced.highlighted[slot], 255);
    assert.ok(Math.abs(reduced.x[slot] - (positions[sourceIndex * 3] * 0.5 + 0.5) * 100) < 1e-3);
    assert.ok(Math.abs(reduced.y[slot] - (0.5 - positions[sourceIndex * 3 + 1] * 0.5) * 100) < 1e-3);
  }
});

test('crop mapping subtracts its source origin exactly once', () => {
  assert.deepEqual(
    mapFigurePreviewPointToPlot({
      viewportX: 40,
      viewportY: 35,
      sourceOriginX: 30,
      sourceOriginY: 20,
      plotOffsetX: 5,
      plotOffsetY: 7,
      plotScale: 2,
    }),
    {
      x: 25,
      y: 37,
    }
  );

  const reduced = reducePointsByDensity({
    positions: Float32Array.from([0, 0, 0]),
    dimension: 3,
    renderState: renderState(),
    targetCount: 1,
    crop: {
      enabled: true,
      x: 0.25,
      y: 0.2,
      width: 0.5,
      height: 0.6,
    },
    gridSize: 32,
  });
  assert.deepEqual(Array.from(reduced.x), [25]);
  assert.deepEqual(Array.from(reduced.y), [30]);
  assert.deepEqual(
    mapFigurePreviewPointToPlot({
      viewportX: reduced.x[0],
      viewportY: reduced.y[0],
      sourceOriginX: 0,
      sourceOriginY: 0,
      plotOffsetX: 0,
      plotOffsetY: 0,
      plotScale: 1,
    }),
    {
      x: 25,
      y: 30,
    }
  );
});

test('preview epoch and certificate fences reject stale or closed work', () => {
  const lodToken = Object.freeze({});
  const certificate = {
    aspect: { height: 900, width: 1200 },
    dimensionLevel: 2,
    geometryGeneration: 7,
    lodGeneration: lodToken,
    mode: 'full',
    presentedCacheKey: 'live|7|camera-a|layout-a',
    viewId: 'live',
  };
  const equivalent = {
    ...certificate,
    aspect: { height: 900, width: 1200 },
  };
  assert.equal(
    areFigurePreviewCertificatesEqual(
      certificate,
      equivalent
    ),
    true
  );
  assert.equal(
    areFigurePreviewCertificatesEqual(
      certificate,
      {
        ...equivalent,
        presentedCacheKey: 'live|7|camera-b|layout-a',
      }
    ),
    false
  );
  assert.equal(
    areFigurePreviewCertificatesEqual(
      certificate,
      {
        ...equivalent,
        lodGeneration: Object.freeze({}),
      }
    ),
    false,
    'opaque generation owners compare by identity'
  );

  const fence = createFigurePreviewEpochFence();
  const first = fence.capture(certificate);
  assert.equal(fence.accepts(first, equivalent), true);
  fence.invalidate();
  assert.equal(fence.accepts(first, equivalent), false);
  const second = fence.capture(equivalent);
  assert.equal(fence.accepts(second, equivalent), true);
  fence.close();
  assert.equal(fence.accepts(second, equivalent), false);
  assert.equal(fence.closed, true);
});

test('empty and fully cropped reductions publish deterministic empty owners', () => {
  const empty = reducePointsByDensity({
    positions: new Float32Array(0),
    dimension: 3,
    renderState: renderState({
      viewportHeight: 80,
      viewportWidth: 120,
    }),
    targetCount: 0,
  });
  assert.deepEqual(
    {
      alpha: empty.alpha.length,
      highlighted: empty.highlighted.length,
      index: empty.index.length,
      x: empty.x.length,
      y: empty.y.length,
    },
    {
      alpha: 0,
      highlighted: 0,
      index: 0,
      x: 0,
      y: 0,
    }
  );
  assert.equal(empty.viewportWidth, 120);
  assert.equal(empty.viewportHeight, 80);
  assert.equal(empty.scannedSourceCount, 0);
  assert.equal(empty.candidateSourceCount, 0);

  const cropped = reducePointsByDensity({
    positions: Float32Array.from([-0.9, -0.9, 0]),
    dimension: 3,
    renderState: renderState(),
    targetCount: 1,
    crop: {
      enabled: true,
      x: 0.5,
      y: 0.5,
      width: 0.4,
      height: 0.4,
    },
  });
  assert.equal(cropped.index.length, 0);
  assert.equal(cropped.highlighted.length, 0);
  assert.equal(cropped.scannedSourceCount, 1);
  assert.equal(cropped.candidateSourceCount, 1);
  assert.equal(cropped.viewportWidth, 40);
  assert.equal(cropped.viewportHeight, 40);
});

test('a drawing of the preview is asked for once, shown at every redraw, and asked again only when what it is of changes', async () => {
  const asks = [];
  const closed = [];
  const failures = [];
  let redraws = 0;
  const kept = createKeptDrawing({
    draw: (subject, request, signal) => new Promise((resolve, reject) => {
      asks.push({ subject, request, signal, resolve, reject });
    }),
    close: drawing => closed.push(drawing),
    onDrawn: () => { redraws += 1; },
    onFailure: error => failures.push(error.message),
  });
  const landed = async (ask, drawing) => {
    asks[ask].resolve(drawing);
    await null;
    await null;
  };
  const sample = {};
  const of = (deviceWidth = 300, crop = null) => ({ settings: { crop }, size: { deviceWidth } });

  // Redrawn while it is on its way and after it landed (each letter of a title): one ask.
  assert.equal(kept.now(sample, of()), null);
  assert.equal(kept.now(sample, of()), null);
  assert.deepEqual(asks.map(ask => ask.request), [{ crop: null, deviceWidth: 300 }]);
  await landed(0, 'first');
  assert.equal(redraws, 1);
  for (let letter = 0; letter < 5; letter++) assert.deepEqual(kept.now(sample, of()), { drawing: 'first', scaled: false });
  assert.equal(asks.length, 1);

  // Another size: the last drawing stands in, and one step replaced by the next is stopped and never shown.
  assert.deepEqual(kept.now(sample, of(310)), { drawing: 'first', scaled: true });
  assert.deepEqual(kept.now(sample, of(320)), { drawing: 'first', scaled: true });
  assert.deepEqual(asks.map(ask => ask.signal.aborted), [false, true, false]);
  await landed(1, 'late');
  assert.deepEqual([closed, redraws], [['late'], 1]);
  await landed(2, 'second');
  assert.deepEqual([closed, redraws], [['late', 'first'], 2]);
  assert.deepEqual(kept.now(sample, of(320)), { drawing: 'second', scaled: false });

  // Another framing, or another sample: what is kept is of something else, and is not shown.
  assert.equal(kept.now(sample, of(320, { x: 0.5 })), null);
  // Back again before it lands: the kept one, and the ask is stopped.
  assert.deepEqual(kept.now(sample, of(320)), { drawing: 'second', scaled: false });
  assert.equal(asks[3].signal.aborted, true);
  assert.equal(kept.now({}, of(320)), null);
  assert.equal(asks.length, 5);

  // One that failed is said once, with its reason kept, and no redraw asks for the same again; one of a stopped ask is
  // nobody's failure.
  const other = {};
  assert.equal(kept.now(other, of(320)), null);
  asks[3].reject(new Error('stopped'));
  asks[5].reject(new Error('no canvas'));
  await null;
  await null;
  assert.deepEqual(failures, ['no canvas']);
  for (let letter = 0; letter < 5; letter++) assert.equal(kept.now(other, of(320)), null);
  assert.deepEqual([asks.length, kept.failure()?.message], [6, 'no canvas']);
  // Something it is of changed, or it was let go: asked again, and no failure until that one fails.
  assert.equal(kept.now(other, of(300)), null);
  assert.deepEqual([asks.length, kept.failure()], [7, null]);

  // Let go: what is kept is closed, and what lands later is closed too.
  kept.now(sample, of(330));
  kept.release();
  assert.deepEqual([closed, asks.at(-1).signal.aborted], [['late', 'first', 'second'], true]);
  await landed(asks.length - 1, 'after');
  assert.deepEqual([closed, redraws], [['late', 'first', 'second', 'after'], 2]);
});
