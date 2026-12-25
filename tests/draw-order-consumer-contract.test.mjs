/**
 * Point stores on the GPU hold a geometry's points in its tree's draw order,
 * so slot k of a store is not cell k. No per-cell consumer may read those
 * stores with a source id:
 *
 * - nothing outside the renderer reaches its point buffers, vertex arrays,
 *   color stores or draw-order records;
 * - the one shader that reads a per-cell texture by vertex maps the stored
 *   slot back to its source index through the order's permutation;
 * - every per-cell CPU consumer (highlight rings, picking, the cell card,
 *   lasso and proximity, KNN previews and edges, velocity, centroids, smoke,
 *   figure export, the benchmark, analysis read-backs) reads source-order
 *   arrays: the published positions, LOD membership in source ids, and the
 *   view's draw order as a list of source ids.
 */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_CELL_PRIORITY } from '../assets/js/data/cell-priority.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { HighPerfRenderer } from '../assets/js/rendering/high-perf-renderer.js';
import { SpatialIndex } from '../assets/js/rendering/high-perf/spatial-index.js';
import { StoreOrder } from '../assets/js/rendering/high-perf/store-order.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RENDERER = 'assets/js/rendering/high-perf-renderer.js';

async function sources(directory) {
  const out = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...await sources(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const FILES = await sources(path.join(ROOT, 'assets', 'js'));
const CODE = new Map(await Promise.all(FILES.map(async file => [
  relativePath(ROOT, file),
  await readFile(file, 'utf8'),
])));

function hits(pattern, { except = [] } = {}) {
  const found = [];
  for (const [file, text] of CODE) {
    if (except.includes(file)) continue;
    text.split('\n').forEach((line, index) => {
      if (pattern.test(line)) found.push(`${file}:${index + 1}: ${line.trim()}`);
    });
  }
  return found;
}

test('nothing outside the renderer reaches its draw-ordered point stores', () => {
  // The renderer instance is reached as `hpRenderer` (viewer), `renderer`
  // (dev tools) or `ctx._hpRenderer` (overlays).
  assert.deepEqual(
    hits(
      /\b(?:hpRenderer|_hpRenderer|renderer)\??\.(?:buffers|snapshotBuffers|vao|_liveOrder|_liveColorOrder|_snapshotGeometryPools|_writeOrdered\w+|_createStoreOrder\w*)\b/,
      { except: [RENDERER] },
    ),
    [],
  );
  // Draw-order and color-store records exist only in the renderer.
  assert.deepEqual(
    hits(/\bcolorOwner\b|\b_liveOrder\b|\bgeometry\.order\b|\b_advanceDrawOrderAdoption\b/, { except: [RENDERER] }),
    [],
  );
});

test('the point shader maps a stored slot back to its source index before any per-cell lookup', () => {
  const shaders = CODE.get('assets/js/rendering/shaders/high-perf-shaders.js');
  const lookups = shaders.match(/texelFetch\(u_alphaTex,/g) ?? [];
  assert.ok(lookups.length > 0);
  // Every per-cell alpha lookup is preceded by the permutation fetch.
  const routed = shaders.match(
    /int slot = u_slotBase \+ gl_VertexID;\s*int origIdx = slot < u_orderedSlots\s*\? int\(texelFetch\(u_lodIndexTex, linearTexel\(slot, u_lodIndexLayout\), 0\)\.r\)\s*: slot;\s*alpha = texelFetch\(u_alphaTex, linearTexel\(origIdx, u_alphaLayout\), 0\)/g,
  ) ?? [];
  assert.equal(routed.length, lookups.length);
  // No other shader indexes a per-cell texture by gl_VertexID.
  const elsewhere = hits(/gl_VertexID/, {
    except: ['assets/js/rendering/shaders/high-perf-shaders.js'],
  }).filter(line => !/^\S+:\d+: \/\//.test(line));
  for (const line of elsewhere) {
    assert.doesNotMatch(line, /texelFetch|u_alphaTex|u_lodIndexTex/, line);
  }
  // That the renderer binds the slot map for every per-cell read is its
  // behaviour, held in snapshot-alpha-texture-transaction.test.mjs.
});

function silenceCalculationNotifications(t) {
  const notifications = getNotificationCenter();
  const previous = {
    complete: notifications.complete,
    fail: notifications.fail,
    hasNotification: notifications.hasNotification,
    loading: notifications.loading,
  };
  Object.assign(notifications, {
    complete() {},
    fail() {},
    hasNotification: () => true,
    loading: () => 'consumer-contract',
  });
  t.after(() => Object.assign(notifications, previous));
}

test('per-cell CPU read-backs are source-order: positions, LOD membership and the draw order as source ids', t => {
  silenceCalculationNotifications(t);
  const pointCount = 2_000;
  const positions = new Float32Array(pointCount * 2);
  for (let id = 0; id < pointCount; id++) {
    positions[id * 2] = Math.cos(id * 0.37) * (id % 97);
    positions[id * 2 + 1] = Math.sin(id * 0.11) * (id % 89);
  }
  const tree = new SpatialIndex(positions, null, 2, 32, 8);
  const drawOrder = tree.drawOrder;
  // The ladder of 2,000 cells: 1,000, 1,250, 1,562, 1,952 and all of them.
  const level = 2;
  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    currentDimensionLevel: 2,
    pointCount,
    snapshotBuffers: new Map(),
    spatialIndices: new Map([[2, tree]]),
    _cellPriority: DEFAULT_CELL_PRIORITY,
    _liveGeometryGeneration: 1,
    _liveOrder: new StoreOrder({
      pointCount,
      target: drawOrder,
      adopted: pointCount,
      base: null,
      baseEnd: pointCount,
      map: { texture: {}, plan: null, byteLength: pointCount * 4 },
      ranked: false,
    }),
    _lodSpatialOwnerTokens: new WeakMap(),
    _perViewState: new Map([['live', { lastLodLevel: level, lodLevels: tree }]]),
    _positions: positions,
    _snapshotGeometryPools: new Map(),
  });

  // The published positions are the source array itself, never a read-back
  // of a draw-ordered store.
  assert.strictEqual(renderer.getPositions(), positions);

  // LOD membership names source ids: the level's set, whatever the order.
  const membership = renderer.getCurrentLodMembership('live', 2);
  const indices = membership.indices;
  assert.deepEqual(
    new Set(indices),
    new Set(tree.lodLevels[level].indices),
  );
  for (const id of indices) assert.ok(id < pointCount);
  assert.equal(membership.count, indices.length);

  // The view's draw order is a list of source ids, one per stored slot:
  // drawing a figure in this order overlaps points as the pane does, and
  // every lookup it makes is by source id.
  const order = renderer.getViewDrawOrder('live');
  assert.deepEqual(order, drawOrder.indices);
  assert.deepEqual(
    Array.from(order).sort((a, b) => a - b),
    Array.from({ length: pointCount }, (_, id) => id),
  );
  // A reduced level's draw is the order's prefix: the same ids as its membership.
  assert.deepEqual(
    Array.from(order.subarray(0, tree.lodLevels[level].pointCount)),
    Array.from(indices),
  );

  // Of overlapping dots of a view without depth, the pointer's is the one
  // this order puts last.
  const slotOf = new Map(Array.from(order, (cell, slot) => [cell, slot]));
  const some = Array.from({ length: 40 }, (_, k) => (k * 97) % pointCount);
  const last = some.reduce((best, cell) => (slotOf.get(cell) > slotOf.get(best) ? cell : best));
  assert.equal(renderer.getLastDrawn('live')(some), last);
  // One cell's place in that order, for what puts a sample in it.
  const placeOf = renderer.getDrawPlaces('live', tree);
  for (const cell of some) assert.equal(placeOf(cell), slotOf.get(cell));

  // A flat map has the one order before it was ever drawn, and with no tree.
  renderer._liveOrder = null;
  renderer.spatialIndices.clear();
  assert.deepEqual(renderer.getViewDrawOrder('live'), order);
  assert.equal(renderer.getLastDrawn('live')(some), last);
  assert.equal(renderer.getDrawPlaces('live', null)(some[7]), slotOf.get(some[7]));

  // Where its store could not be put in it, the map is drawn in source order,
  // its highest cell last, and says so.
  renderer._adoptionFailures = new WeakSet([positions]);
  assert.equal(renderer.getViewDrawOrder('live'), null);
  assert.equal(renderer.getLastDrawn('live')(some), Math.max(...some));
  assert.equal(renderer.getDrawPlaces('live', null)(7), 7);
});
