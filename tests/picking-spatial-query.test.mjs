/**
 * Screen-space picking (assets/js/rendering/picking.js): the cell is the dot
 * drawn under the pointer, sized exactly as the vertex shader sizes it. Hidden
 * cells and cells the current level of detail does not draw are never picked,
 * and the spatial-index traversal finds exactly what a full scan finds.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_CELL_PRIORITY, OPEN_ORDER_PRIORITY } from '../assets/js/data/cell-priority.js';
import { lastDrawnOf } from '../assets/js/rendering/high-perf/draw-order.js';
import { SpatialIndex } from '../assets/js/rendering/high-perf/spatial-index.js';
import {
  PICK_TOLERANCE_CSS_PX,
  dotSprite,
  drawnPointRadiusCss,
  findScreenSpacePick,
} from '../assets/js/rendering/picking.js';
import { POINT_SPRITE_MAX_PX, pointScaleFor, pointSpriteSize } from '../assets/js/rendering/point-sprite.js';
import { admissionMembership, prefixMembership } from './helpers/lod-membership.mjs';

const FOV = (45 * Math.PI) / 180;
const PANE = Object.freeze({ cssWidth: 800, cssHeight: 600, framebufferHeight: 600 });

/** Column-major perspective × translate(0, 0, -distance): a camera on +Z looking at the origin. */
function cameraMvp(distance = 3, aspect = PANE.cssWidth / PANE.cssHeight, near = 0.1, far = 100) {
  const f = 1 / Math.tan(FOV / 2);
  const projection = [
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ];
  const view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -distance, 1];
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += projection[k * 4 + row] * view[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/** Where a world point lands on the pane, in CSS pixels. */
function project(mvp, [x, y, z]) {
  const w = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
  const ndcX = (mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12]) / w;
  const ndcY = (mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13]) / w;
  return { x: (ndcX * 0.5 + 0.5) * PANE.cssWidth, y: (0.5 - ndcY * 0.5) * PANE.cssHeight, w };
}

function pick(overrides) {
  return findScreenSpacePick({
    dimension: 3,
    transparency: new Uint8Array(overrides.positions.length / (overrides.dimension ?? 3)).fill(1),
    mvpMatrix: cameraMvp(),
    pane: PANE,
    pointSize: 8,
    sizeAttenuation: 0,
    fov: FOV,
    pointSizeMax: POINT_SPRITE_MAX_PX,
    spatialIndex: null,
    ...overrides,
  });
}

function makeSpatialIndex(positions, dimension = 3) {
  return new SpatialIndex(positions, null, dimension, 4, 12, {
    });
}

test('the dot under the pointer wins over a nearer dot beside it', () => {
  // A ray search taking the first cell within a fixed world radius of the ray
  // would let a dot nearer the camera but beside the pointer beat the dot
  // drawn right under it.
  const mvp = cameraMvp();
  const under = [0, 0, 0];
  // 0.025 from the ray: inside a 0.03 world radius, yet about 7.5 px
  // from the pointer, beyond its 4 px dot plus the 3 px tolerance.
  const nearerBeside = [0.025, 0, 0.6];
  const positions = Float32Array.from([...nearerBeside, ...under]);
  const cursor = project(mvp, under);
  const beside = project(mvp, nearerBeside);
  const besideRadius = drawnPointRadiusCss(beside.w, dotSprite({
    pointSize: 8, sizeAttenuation: 0, fov: FOV, framebufferHeight: 600, devicePixelRatio: 1,
    pointSizeMax: POINT_SPRITE_MAX_PX,
  }));
  assert.ok(Math.hypot(beside.x - cursor.x, beside.y - cursor.y) > besideRadius + PICK_TOLERANCE_CSS_PX);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor }).cellIndex, 1);
});

test('where drawn dots overlap, the front-most one is picked', () => {
  const mvp = cameraMvp();
  const back = [0, 0, -0.5];
  const front = [0.001, 0, 0.5];
  const positions = Float32Array.from([...back, ...front]);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor: project(mvp, [0, 0, 0]) }).cellIndex, 1);
});

test('of dots at one depth the cell is the one drawn last, whatever order its store is in; in a 1-D or 2-D view a highlighted one is over the others', () => {
  let seed = 11;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pointCount = 6000;
  const transparency = new Uint8Array(pointCount).fill(255);
  const mvp = cameraMvp(3.2);
  for (const dimension of [1, 2, 3]) {
    // In 3-D a plane seen face on: every dot at one depth.
    const positions = Float32Array.from({ length: pointCount * dimension }, (_, at) => (at % dimension === 2 ? 0 : random() * 2 - 1));
    const centers = Array.from({ length: pointCount }, (_, cell) => project(mvp, [
      positions[cell * dimension], dimension > 1 ? positions[cell * dimension + 1] : 0, 0,
    ]));
    // A file's own order, and one Cellucid did not write (its cells rank by hash).
    const orders = [OPEN_ORDER_PRIORITY, DEFAULT_CELL_PRIORITY]
      .map(priority => ({ priority, tree: new SpatialIndex(positions, null, dimension, 32, 8, { priority }) }));
    const highlighted = Uint8Array.from({ length: pointCount }, () => (random() < 0.05 ? 1 : 0));
    const stores = [
      { order: Uint32Array.from({ length: pointCount }, (_, cell) => cell), lastDrawn: cells => Math.max(...cells) },
      ...orders.map(({ priority, tree }) => ({
        order: tree.drawOrder.indices,
        spatialIndex: tree,
        lastDrawn: cells => lastDrawnOf(tree.drawOrder, positions, dimension, priority, dimension === 3 ? tree.root : null, cells),
      })),
    ];
    let overlaps = 0;
    for (const { order, ...input } of stores) {
      const slotOf = new Uint32Array(pointCount);
      order.forEach((cell, slot) => { slotOf[cell] = slot; });
      for (let trial = 0; trial < 60; trial++) {
        const cursor = { x: 150 + random() * 500, y: dimension > 1 ? 50 + random() * 500 : 300 };
        const under = centers.flatMap(({ x, y }, cell) => (Math.hypot(x - cursor.x, y - cursor.y) <= 8 ? [cell] : []));
        if (under.length > 1) overlaps++;
        const last = cells => cells.reduce((best, cell) => (best === -1 || slotOf[cell] > slotOf[best] ? cell : best), -1);
        const common = { positions, dimension, transparency, mvpMatrix: mvp, cursor, pointSize: 16, ...input };
        if (under.length > 0) assert.equal(pick(common).cellIndex, last(under), `${dimension}-D, trial ${trial}`);
        const ringed = under.filter(cell => highlighted[cell] > 0);
        if (dimension < 3 && ringed.length > 0) assert.equal(pick({ ...common, highlighted }).cellIndex, last(ringed));
      }
    }
    assert.ok(overlaps > 100, `${overlaps} places with several cells`);
  }
});

test('the hit area is the drawn dot plus the tolerance, and follows point size', () => {
  const mvp = cameraMvp();
  const positions = Float32Array.from([0, 0, 0]);
  const centre = project(mvp, [0, 0, 0]);
  const cursor = { x: centre.x + 6, y: centre.y };
  // 16 px dot: radius 8 covers 6 px away.
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, pointSize: 16 }).cellIndex, 0);
  // 2 px dot: radius 1 plus 3 px of tolerance does not reach 6 px away.
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, pointSize: 2 }).cellIndex, -1);
  // Perspective attenuation grows a near dot exactly as the shader does.
  const radius = drawnPointRadiusCss(centre.w, dotSprite({
    pointSize: 2, sizeAttenuation: 1, fov: FOV, framebufferHeight: 600, devicePixelRatio: 1,
    pointSizeMax: POINT_SPRITE_MAX_PX,
  }));
  assert.equal(
    pick({ positions, mvpMatrix: mvp, cursor, pointSize: 2, sizeAttenuation: 1 }).cellIndex,
    6 <= radius + PICK_TOLERANCE_CSS_PX ? 0 : -1,
  );
});

test('a cell near the camera is picked whole, in front of what lies behind it (no near fade)', () => {
  // The camera 3 from the target. A near fade would leave cells nearer than
  // 1.5 of it unpicked; a cell is picked at its drawn size however near the
  // camera it is.
  const mvp = cameraMvp(3);
  const cursor = project(mvp, [0, 0, 0]);
  const common = { mvpMatrix: mvp, cursor, pointSize: 8, sizeAttenuation: 1 };
  const atDepth = depth => Float32Array.from([0, 0, 3 - depth, 0, 0, 0]);
  for (const depth of [0.39, 0.8, 1.4]) {
    assert.equal(pick({ ...common, positions: atDepth(depth) }).cellIndex, 0, `the cell at ${depth} is on top`);
  }
  // Alone and off the pointer by a little less than its drawn radius: still it.
  const near = [0.02, 0, 2.2];
  const offset = project(mvp, near);
  const radius = drawnPointRadiusCss(offset.w, dotSprite({ pointSize: 8, sizeAttenuation: 1, fov: FOV, framebufferHeight: 600, devicePixelRatio: 1, pointSizeMax: POINT_SPRITE_MAX_PX }));
  assert.ok(Math.hypot(offset.x - cursor.x, offset.y - cursor.y) < radius);
  assert.equal(pick({ ...common, positions: Float32Array.from(near) }).cellIndex, 0);
  for (const depth of [0.39, 0.8, 1.4, 3]) {
    assert.equal(
      drawnPointRadiusCss(depth, dotSprite({ pointSize: 8, sizeAttenuation: 1, fov: FOV, framebufferHeight: 600, devicePixelRatio: 1, pointSizeMax: POINT_SPRITE_MAX_PX })),
      pointSpriteSize(depth, { pointSize: 8, pointScale: pointScaleFor(600, FOV), sizeAttenuation: 1, pointSizeMax: POINT_SPRITE_MAX_PX, pixelRatio: 1 }) / 2,
      'the picked size is the drawn sprite\'s',
    );
  }
});

test('a filtered-out cell is never picked; the visible cell behind it is', () => {
  const mvp = cameraMvp();
  const positions = Float32Array.from([0, 0, 0.5, 0, 0, -0.5]);
  const transparency = Uint8Array.of(0, 1);
  const cursor = project(mvp, [0, 0, 0]);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, transparency }).cellIndex, 1);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, transparency: Uint8Array.of(0, 0) }).cellIndex, -1);
});

test('a cell the current level of detail does not draw is never picked', () => {
  const mvp = cameraMvp();
  const positions = Float32Array.from([0, 0, 0.5, 0, 0, -0.5, 5, 5, 0]);
  // A tree's level, admitting by byte: cell 0 only at full detail.
  const lodMembership = admissionMembership(Uint8Array.from([0xff, 0, 0]), 0, { indices: Uint32Array.of(1, 2) });
  const cursor = project(mvp, [0, 0, 0]);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor }).cellIndex, 0);
  const coarse = pick({ positions, mvpMatrix: mvp, cursor, lodMembership });
  assert.equal(coarse.cellIndex, 1);
  assert.equal(coarse.examinedPointCount, 2);
  const indexed = pick({ positions, mvpMatrix: mvp, cursor, lodMembership, spatialIndex: makeSpatialIndex(positions) });
  assert.equal(indexed.cellIndex, 1);
});

test('a rank-order level picks among its first cells, with and without a tree (the level drawn while a tree is built or adopted)', () => {
  const mvp = cameraMvp();
  // Cells 0 and 1 overlap at the cursor; cell 1 is in front.
  const positions = Float32Array.from([0, 0, -0.5, 0, 0, 0.5, 5, 5, 0]);
  const cursor = project(mvp, [0, 0, 0]);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor }).cellIndex, 1);
  // The level of the first cell (as `RankLevels` publishes it: by count).
  const first = prefixMembership(3, 1);
  const scan = pick({ positions, mvpMatrix: mvp, cursor, lodMembership: first });
  assert.equal(scan.cellIndex, 0);
  assert.equal(scan.examinedPointCount, 1, 'a scan visits the level only');
  const spatialIndex = makeSpatialIndex(positions);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, lodMembership: first, spatialIndex }).cellIndex, 0);
  // A ranked tree's record names the same cells in its draw order.
  const ranked = prefixMembership(3, 2, { indices: Uint32Array.of(1, 0) });
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, lodMembership: ranked }).cellIndex, 1);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, lodMembership: ranked, spatialIndex }).cellIndex, 1);
});

test('picking sizes a reduced level\'s dots as drawn: the level\'s size multiplier widens the hit', () => {
  const mvp = cameraMvp();
  const positions = Float32Array.from([0, 0, 0]);
  const centre = project(mvp, [0, 0, 0]);
  const cursor = { x: centre.x + 9, y: centre.y };
  // 8 px dots: radius 4 plus 3 px of tolerance does not reach 9 px.
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, pointSize: 8 }).cellIndex, -1);
  // The same dots at a level drawn 2x larger (16 px: radius 8) do.
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor, pointSize: 8 * 2 }).cellIndex, 0);
});

test('a malformed level-of-detail record is refused', () => {
  const positions = Float32Array.from([0, 0, 0.1, 0, 0, 0.2]);
  const base = { positions, cursor: { x: 400, y: 300 } };
  const membership = ({ admissionLevels = Uint8Array.from([0, 0xff]), indices = Uint32Array.of(0) } = {}) => Object.freeze({
    admissionLevels,
    count: indices === null ? 1 : indices.length,
    dimensionLevel: 3,
    generationToken: Object.freeze({}),
    indices,
    lodLevel: 0,
    pointCount: 2,
  });
  assert.throws(() => pick({ ...base, lodMembership: { ...membership() } }), { code: 'render-lod-membership' });
  assert.throws(() => pick({ ...base, lodMembership: prefixMembership(3, 1) }), { code: 'render-lod-membership-shape' });
  assert.throws(() => pick({ ...base, lodMembership: prefixMembership(2, 1, { dimensionLevel: 2 }) }), { code: 'render-lod-membership-shape' });
  assert.throws(() => pick({ ...base, lodMembership: membership({ indices: Uint32Array.of(2) }) }), { code: 'picking-compact-index' });
  assert.throws(() => pick({ ...base, lodMembership: membership({ admissionLevels: Uint8Array.from([0xff, 0]) }) }), { code: 'picking-compact-index' });
});

/** The cell under the cursor in 3-D by the rule alone: every visible dot sized and measured, one after the other. */
function cellByTheRule({ positions, transparency, mvpMatrix, cursor, pointSize, sizeAttenuation }) {
  let front = { cell: -1, w: Infinity };
  let near = { cell: -1, gap: PICK_TOLERANCE_CSS_PX };
  for (let cell = 0; cell < transparency.length; cell++) {
    if (transparency[cell] === 0) continue;
    const { x, y, w } = project(mvpMatrix, positions.subarray(cell * 3, cell * 3 + 3));
    if (w <= 0.1) continue; // in front of the near plane
    const gap = Math.hypot(x - cursor.x, y - cursor.y) - drawnPointRadiusCss(w, dotSprite({
      pointSize, sizeAttenuation, fov: FOV, framebufferHeight: PANE.framebufferHeight, devicePixelRatio: 1, pointSizeMax: POINT_SPRITE_MAX_PX,
    }));
    if (gap <= 0 && w < front.w) front = { cell, w };
    else if (gap > 0 && gap <= near.gap) near = { cell, gap };
  }
  return front.cell === -1 ? near.cell : front.cell;
}

test('a full scan and the spatial index find the cell the rule names', () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pointCount = 4000;
  const positions = new Float32Array(pointCount * 3);
  for (let index = 0; index < positions.length; index++) positions[index] = random() * 2 - 1;
  const transparency = new Uint8Array(pointCount);
  for (let index = 0; index < pointCount; index++) transparency[index] = random() < 0.8 ? 1 : 0;
  const spatialIndex = makeSpatialIndex(positions);
  // From outside the cloud, from its edge and from within it: dots of every size, up to the cap.
  for (const [distance, attenuation] of [3.2, 1.1, 0.2].flatMap(from => [-0.5, 0, 0.65, 1].map(part => [from, part]))) {
    const mvp = cameraMvp(distance);
    for (let trial = 0; trial < 200; trial++) {
      const cursor = { x: random() * PANE.cssWidth, y: random() * PANE.cssHeight };
      const common = { positions, transparency, mvpMatrix: mvp, cursor, pointSize: 6, sizeAttenuation: attenuation };
      const direct = pick(common);
      if (trial < 40) assert.equal(direct.cellIndex, cellByTheRule(common), `trial ${trial}, attenuation ${attenuation}, camera at ${distance}`);
      const indexed = pick({ ...common, spatialIndex });
      assert.equal(indexed.cellIndex, direct.cellIndex, `trial ${trial}, attenuation ${attenuation}, camera at ${distance}`);
      assert.ok(indexed.examinedPointCount <= direct.examinedPointCount);
    }
  }
});

test('a pick reads the cells whose dots can reach the pointer, not those within the largest dot a view may draw', () => {
  // 40,000 cells about 3 px apart, each drawn 2 px wide: 4 px and the tolerance hold a few dozen,
  // the widest sprite there is (160 px) thousands.
  const side = 200;
  const positions = new Float32Array(side * side * 2);
  for (let index = 0; index < side * side; index++) {
    positions[index * 2] = ((index % side) / side) * 2 - 1;
    positions[index * 2 + 1] = (Math.floor(index / side) / side) * 2 - 1;
  }
  const spatialIndex = makeSpatialIndex(positions, 2);
  const mvpMatrix = cameraMvp();
  for (const target of [[0, 0, 0], [0.31, -0.42, 0], [-0.99, 0.99, 0]]) {
    const common = { positions, dimension: 2, mvpMatrix, cursor: project(mvpMatrix, target), pointSize: 2 };
    const found = pick({ ...common, spatialIndex });
    assert.equal(found.cellIndex, pick(common).cellIndex);
    assert.ok(found.examinedPointCount <= 60, `${found.examinedPointCount} cells read`);
  }
});

test('a 2D or 1D layout picks exactly what its zero-padded XYZ copy picks', () => {
  const mvp = cameraMvp();
  const xyz = Float32Array.from([-0.2, 0.1, 0, 0.3, -0.2, 0, 0.05, 0.05, 0]);
  const xy = Float32Array.from([-0.2, 0.1, 0.3, -0.2, 0.05, 0.05]);
  const x = Float32Array.from([-0.2, 0.3, 0.05]);
  const xOnly = Float32Array.from([-0.2, 0, 0, 0.3, 0, 0, 0.05, 0, 0]);
  for (const target of [[-0.2, 0.1, 0], [0.3, -0.2, 0], [0.05, 0.05, 0]]) {
    const cursor = project(mvp, target);
    const expected = pick({ positions: xyz, mvpMatrix: mvp, cursor }).cellIndex;
    assert.equal(pick({ positions: xy, dimension: 2, mvpMatrix: mvp, cursor }).cellIndex, expected);
    assert.equal(
      pick({ positions: xy, dimension: 2, mvpMatrix: mvp, cursor, spatialIndex: makeSpatialIndex(xy, 2) }).cellIndex,
      expected,
    );
  }
  for (const target of [[-0.2, 0, 0], [0.3, 0, 0]]) {
    const cursor = project(mvp, target);
    assert.equal(
      pick({ positions: x, dimension: 1, mvpMatrix: mvp, cursor }).cellIndex,
      pick({ positions: xOnly, mvpMatrix: mvp, cursor }).cellIndex,
    );
  }
});

test('nothing behind the camera or outside the clip range is picked', () => {
  const mvp = cameraMvp(3, PANE.cssWidth / PANE.cssHeight, 0.1, 4);
  const cursor = project(mvp, [0, 0, 0]);
  // Behind the camera (z beyond +3) and past the far plane (z below -1).
  const positions = Float32Array.from([0, 0, 3.5, 0, 0, -1.5]);
  assert.equal(pick({ positions, mvpMatrix: mvp, cursor }).cellIndex, -1);
});

test('picking input is validated', () => {
  const positions = Float32Array.from([0, 0, 0]);
  assert.throws(() => pick({ positions, cursor: { x: 1, y: 1 }, mvpMatrix: new Float32Array(15) }), { code: 'picking-matrix' });
  assert.throws(() => pick({ positions, cursor: { x: Number.NaN, y: 1 } }), { code: 'picking-finite-number' });
  assert.throws(() => pick({ positions, cursor: { x: 1, y: 1 }, pane: { ...PANE, cssWidth: 0 } }), { code: 'picking-finite-number' });
  assert.throws(() => pick({ positions, cursor: { x: 1, y: 1 }, pointSize: 0 }), { code: 'picking-finite-number' });
  assert.throws(
    () => pick({ positions, cursor: { x: 1, y: 1 }, spatialIndex: makeSpatialIndex(Float32Array.from([1, 1, 1])) }),
    { code: 'picking-spatial-index' },
  );
});
