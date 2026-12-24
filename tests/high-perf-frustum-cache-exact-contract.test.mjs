import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';

import { SpatialIndex } from '../assets/js/rendering/high-perf/spatial-index.js';
import {
  HighPerfRenderer,
} from '../assets/js/rendering/high-perf-renderer.js';

function makeRenderer() {
  // Planes are extracted against the live tree's bounds when one exists.
  return Object.assign(Object.create(HighPerfRenderer.prototype), {
    currentDimensionLevel: 3,
    spatialIndices: new Map(),
  });
}

function makeViewState() {
  const planes = () => Array.from({ length: 6 }, () => new Float32Array(4));
  return {
    frustumPlaneScratch: planes(),
    frustumPlanes: planes(),
    lastDimensionLevel: undefined,
    lastFrustumBounds: null,
    lastFrustumMVP: null,
  };
}

function makeIdentityMatrix(ArrayType = Float32Array) {
  const matrix = new ArrayType(16);
  matrix[0] = 1;
  matrix[5] = 1;
  matrix[10] = 1;
  matrix[15] = 1;
  return matrix;
}

test('every finite MVP element change invalidates frustum visibility while stable matrices remain allocation-free', (t) => {
  const renderer = makeRenderer();
  const viewState = makeViewState();
  const baseline = makeIdentityMatrix(Float64Array);
  baseline[12] = 0.1;

  assert.equal(
    renderer._prepareFrustumCache(
      baseline,
      viewState,
      3,
    ),
    true,
  );
  assert.ok(viewState.lastFrustumMVP instanceof Float64Array);
  const acceptedCache = viewState.lastFrustumMVP;

  assert.equal(
    renderer._prepareFrustumCache(
      baseline.slice(),
      viewState,
      3,
    ),
    false,
  );
  assert.strictEqual(viewState.lastFrustumMVP, acceptedCache);

  const tinyMotion = baseline.slice();
  tinyMotion[12] += 1e-6;
  assert.ok(
    (tinyMotion[12] - baseline[12]) ** 2 < 0.0005,
    'fixture must be below the retired squared-difference threshold',
  );
  assert.equal(
    renderer._prepareFrustumCache(
      tinyMotion,
      viewState,
      3,
    ),
    true,
  );
  assert.strictEqual(viewState.lastFrustumMVP, acceptedCache);
  assert.equal(viewState.lastFrustumMVP[12], tinyMotion[12]);

  let invalidations = 0;
  const startedAt = performance.now();
  for (let iteration = 0; iteration < 100_000; iteration++) {
    if (
      renderer._prepareFrustumCache(
        tinyMotion,
        viewState,
        3,
      )
    ) {
      invalidations++;
    }
  }
  const elapsedMs = performance.now() - startedAt;
  assert.equal(invalidations, 0);
  assert.strictEqual(viewState.lastFrustumMVP, acceptedCache);
  t.diagnostic(
    `100,000 exact stable-matrix cache checks: ${elapsedMs.toFixed(2)}ms; ` +
    `${(elapsedMs * 1e6 / 100_000).toFixed(1)}ns/check; zero allocations/invalidations`,
  );

  const source =
    HighPerfRenderer.prototype
      ._prepareFrustumCache
      .toString();
  assert.doesNotMatch(source, /0\.0005|sumSqDiff/);
});

test('sub-threshold camera motion recomputes a point exactly across a frustum boundary', () => {
  const renderer = makeRenderer();
  const viewState = makeViewState();
  const boundaryNode = {
    bounds: {
      minX: 1,
      maxX: 1,
      minY: 0,
      maxY: 0,
      minZ: 0,
      maxZ: 0,
    },
  };
  const baseline = makeIdentityMatrix();
  const tinyMotion = baseline.slice();
  tinyMotion[12] = 1e-6;
  let cachedVisibility = null;
  let classifications = 0;

  const renderBoundary = matrix => {
    if (
      renderer._prepareFrustumCache(
        matrix,
        viewState,
        2,
      )
    ) {
      // For an MVP x translation t, the exact right clip plane at this
      // boundary is -x + (1 - t) >= 0.
      const rightPlane =
        Float32Array.of(-1, 0, 0, 1 - matrix[12]);
      cachedVisibility = renderer._planesCrossed(
        boundaryNode.bounds,
        [rightPlane],
        0b1,
      ) === 0 ? 'inside' : 'outside';
      classifications++;
    }
    return cachedVisibility;
  };

  assert.equal(renderBoundary(baseline), 'inside');
  assert.equal(renderBoundary(tinyMotion), 'outside');
  assert.equal(
    renderBoundary(tinyMotion.slice()),
    'outside',
  );
  assert.equal(
    classifications,
    2,
    'stable frames reuse visibility, but the tiny boundary crossing must recompute',
  );
});

test('non-finite MVP rejection is atomic across matrix and dimension cache keys', () => {
  const renderer = makeRenderer();
  const viewState = makeViewState();
  const accepted = makeIdentityMatrix();
  renderer._prepareFrustumCache(
    accepted,
    viewState,
    2,
  );
  const acceptedCache = viewState.lastFrustumMVP;
  const acceptedValues = Array.from(acceptedCache);

  const invalid = accepted.slice();
  invalid[7] = Number.NaN;
  assert.throws(
    () => renderer._prepareFrustumCache(
      invalid,
      viewState,
      3,
    ),
    { code: 'render-frustum-mvp' },
  );
  assert.strictEqual(viewState.lastFrustumMVP, acceptedCache);
  assert.deepEqual(
    Array.from(viewState.lastFrustumMVP),
    acceptedValues,
  );
  assert.equal(viewState.lastDimensionLevel, 2);
});

test('the leaves a frustum reaches are those no plane puts outside, whatever planes their parents lie inside', () => {
  const renderer = makeRenderer();
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const positions = Float32Array.from({ length: 20_000 * 3 }, () => random() * 2 - 1);
  const { root } = new SpatialIndex(positions, null, 3, 64, 8);
  const units = [];
  const visit = node => {
    if (node.drawUnit === true) units.push(node);
    else for (const child of node.children) if (child) visit(child);
  };
  visit(root);
  const outside = (bounds, [a, b, c, d]) => {
    const corners = [bounds.minX, bounds.maxX].flatMap(x => [bounds.minY, bounds.maxY].flatMap(y => [bounds.minZ, bounds.maxZ].map(z => a * x + b * y + c * z + d)));
    return Math.max(...corners) < 0;
  };
  let partly = 0;
  for (let trial = 0; trial < 50; trial++) {
    const planes = Array.from({ length: 6 }, () => {
      const normal = [random() - 0.5, random() - 0.5, random() - 0.5];
      const length = Math.hypot(...normal);
      return Float32Array.of(...normal.map(value => value / length), random() * 1.2);
    });
    const cull = { runs: new Uint32Array(2), runCount: 0, stack: [], stackPlanes: [] };
    renderer._collectVisibleLeafRuns(cull, root, planes);
    const reached = new Set();
    for (let run = 0; run < cull.runCount; run++) {
      for (let leaf = cull.runs[run * 2]; leaf < cull.runs[run * 2 + 1]; leaf++) reached.add(leaf);
    }
    const expected = units.filter(node => !planes.some(plane => outside(node.bounds, plane))).map(node => node.leafStart);
    assert.deepEqual([...reached], expected);
    if (expected.length > 0 && expected.length < units.length) partly += 1;
  }
  assert.ok(partly > 25, 'most frustums cut the cloud');
});
