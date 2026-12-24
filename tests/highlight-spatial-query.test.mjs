import assert from 'node:assert/strict';
import test from 'node:test';

import { SpatialIndex } from '../assets/js/rendering/high-perf/spatial-index.js';
import { POINT_VISIBILITY_THRESHOLD } from '../assets/js/rendering/alpha-visibility.js';
import {
  BoxHitTest,
  LassoHitTest,
  nearCells,
  prepareInSlices,
  ProjectedCells,
  ProximityHitTest,
  StrokeBandHitTest,
} from '../assets/js/rendering/selection-gesture-queries.js';
import {
  findScreenSpacePick,
} from '../assets/js/rendering/picking.js';

function identityMatrix() {
  const matrix = new Float32Array(16);
  matrix[0] = 1;
  matrix[5] = 1;
  matrix[10] = 1;
  matrix[15] = 1;
  return matrix;
}

function makeViewport() {
  return {
    vpWidth: 160,
    vpHeight: 120,
    vpOffsetX: 25,
    vpOffsetY: 15,
    visibleOffsetX: 25,
    visibleOffsetY: 15,
    visibleWidth: 160,
    visibleHeight: 120,
  };
}

// The selection rules, written out cell by cell: the even-odd test over the
// path's vertices in drawing order, on each drawn cell's projected
// pane-local position.
function referenceLasso({ path, mvp, viewport, transparency, positions, dimensionLevel }) {
  if (path.length < 3) return [];
  const local = path.map(point => ({
    x: point.x - viewport.vpOffsetX,
    y: point.y - viewport.vpOffsetY,
  }));
  const minX = viewport.visibleOffsetX - viewport.vpOffsetX;
  const minY = viewport.visibleOffsetY - viewport.vpOffsetY;
  const out = [];
  for (let cell = 0; cell < transparency.length; cell++) {
    if (!(transparency[cell] >= POINT_VISIBILITY_THRESHOLD)) continue;
    const base = cell * dimensionLevel;
    const px = positions[base];
    const py = dimensionLevel > 1 ? positions[base + 1] : 0;
    const pz = dimensionLevel > 2 ? positions[base + 2] : 0;
    const clipX = mvp[0] * px + mvp[4] * py + mvp[8] * pz + mvp[12];
    const clipY = mvp[1] * px + mvp[5] * py + mvp[9] * pz + mvp[13];
    const clipZ = mvp[2] * px + mvp[6] * py + mvp[10] * pz + mvp[14];
    const clipW = mvp[3] * px + mvp[7] * py + mvp[11] * pz + mvp[15];
    if (Math.abs(clipW) < 1e-10) continue;
    const ndcZ = clipZ / clipW;
    if (ndcZ < -1 || ndcZ > 1) continue;
    const x = (clipX / clipW + 1) * 0.5 * viewport.vpWidth;
    const y = (1 - clipY / clipW) * 0.5 * viewport.vpHeight;
    if (x < minX || x > minX + viewport.visibleWidth || y < minY || y > minY + viewport.visibleHeight) continue;
    let inside = false;
    for (let i = 0, j = local.length - 1; i < local.length; j = i++) {
      const xi = local[i].x, yi = local[i].y;
      const xj = local[j].x, yj = local[j].y;
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
        inside = !inside;
      }
    }
    if (inside) out.push(cell);
  }
  return out;
}

function referenceProximity({ center, radius, transparency, positions, dimensionLevel }) {
  if (radius === 0) return [];
  const out = [];
  for (let cell = 0; cell < transparency.length; cell++) {
    if (!(transparency[cell] >= POINT_VISIBILITY_THRESHOLD)) continue;
    const base = cell * dimensionLevel;
    const dx = positions[base] - center[0];
    const dy = (dimensionLevel > 1 ? positions[base + 1] : 0) - center[1];
    const dz = (dimensionLevel > 2 ? positions[base + 2] : 0) - center[2];
    if (dx * dx + dy * dy + dz * dz <= radius * radius) out.push(cell);
  }
  return out;
}

function lassoHits({ path, mvp, viewport, transparency, positions, dimensionLevel }) {
  const lasso = new LassoHitTest({
    positions,
    dimensionLevel,
    transparency,
    mvpMatrix: mvp,
    viewport,
  });
  lasso.prepare(Infinity);
  for (const point of path) lasso.appendVertex(point.x, point.y);
  return lasso.hits().toArray();
}

function makeSpatialIndex(
  positions,
  dimensionLevel,
  maxPointsPerNode = 8,
) {
  return new SpatialIndex(
    positions,
    null,
    dimensionLevel,
    maxPointsPerNode,
    18,
    {
      },
  );
}

test('lasso, box and proximity queries answer every move exactly as the cell-by-cell rule', () => {
  let randomState = 0x51f15e;
  const random = () => {
    randomState = (
      Math.imul(randomState, 1664525) + 1013904223
    ) >>> 0;
    return randomState / 0x100000000;
  };

  for (const dimensionLevel of [1, 2, 3]) {
    const pointCount = 40_000;
    // Exactly `dimensionLevel` components per cell.
    const positions = new Float32Array(pointCount * dimensionLevel);
    const transparency = new Uint8Array(pointCount);
    const axisRange = [[4, -2], [4, -2], [2.8, -1.4]];
    for (let cellIndex = 0; cellIndex < pointCount; cellIndex++) {
      const offset = cellIndex * dimensionLevel;
      for (let axis = 0; axis < dimensionLevel; axis++) {
        positions[offset + axis] =
          random() * axisRange[axis][0] + axisRange[axis][1];
      }
      transparency[cellIndex] = cellIndex % 17 === 0 ? 0 : 1;
    }
    // A cell without a position is never selected.
    positions[3 * dimensionLevel] = Number.NaN;

    const center = [0.1, -0.15, 0.05];
    const proximity = new ProximityHitTest({
      positions,
      dimensionLevel,
      transparency,
      center,
    });
    proximity.setRadius(0.42);
    // A past deadline: one chunk of the pass a call.
    let slices = 1;
    while (!proximity.prepare(0)) slices++;
    assert.ok(slices > 2, 'the distance pass runs in slices');
    // Growing, shrinking, zero and covering-everything radii, and radii that
    // land exactly on a cell's distance.
    const onCell = cell => {
      const base = cell * dimensionLevel;
      const dx = positions[base] - center[0];
      const dy = (dimensionLevel > 1 ? positions[base + 1] : 0) - center[1];
      const dz = (dimensionLevel > 2 ? positions[base + 2] : 0) - center[2];
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    };
    for (const radius of [0.42, 0.43, 1.7, 0.2, 0, 9, onCell(11), onCell(12345), 0.05]) {
      proximity.setRadius(radius);
      assert.deepEqual(
        proximity.hits().toArray(),
        referenceProximity({ center, radius, transparency, positions, dimensionLevel }),
        `${dimensionLevel}D proximity at ${radius}`
      );
    }

    const viewport = makeViewport();
    const mvp = identityMatrix();
    // Pane-local cell positions, so vertices can sit exactly on cells.
    const cellOnPane = cell => ({
      x: (positions[cell * dimensionLevel] + 1) * 0.5 * 160 + 25,
      y: (1 - (dimensionLevel > 1 ? positions[cell * dimensionLevel + 1] : 0)) * 0.5 * 120 + 15,
    });
    const paths = {
      convex: [{ x: 73, y: 40 }, { x: 131, y: 37 }, { x: 146, y: 72 }, { x: 112, y: 104 }, { x: 66, y: 83 }],
      // A figure eight and a pentagram cross themselves.
      figureEight: Array.from({ length: 120 }, (_, index) => {
        const angle = 2 * Math.PI * index / 120;
        return { x: 105 + 70 * Math.sin(angle), y: 75 + 70 * Math.sin(angle) * Math.cos(angle) };
      }),
      pentagram: Array.from({ length: 5 }, (_, index) => {
        const angle = 4 * Math.PI * index / 5;
        return { x: 105 + 55 * Math.cos(angle), y: 75 + 55 * Math.sin(angle) };
      }),
      // Vertices on cells, and a horizontal edge through a cell.
      onCells: [cellOnPane(5), cellOnPane(6), cellOnPane(7), cellOnPane(8), cellOnPane(9)],
      horizontal: [
        { x: 30, y: cellOnPane(21).y }, { x: 180, y: cellOnPane(21).y },
        { x: 180, y: 130 }, { x: 30, y: 130 },
      ],
      // Partly beyond the presented pane.
      offPane: [{ x: 150, y: 10 }, { x: 260, y: 30 }, { x: 240, y: 160 }, { x: 140, y: 120 }],
    };
    for (const [name, path] of Object.entries(paths)) {
      const lasso = new LassoHitTest({
        positions,
        dimensionLevel,
        transparency,
        mvpMatrix: mvp,
        viewport,
      });
      lasso.appendVertex(path[0].x, path[0].y);
      while (!lasso.prepare(0));
      for (let count = 1; count < path.length; count++) {
        lasso.appendVertex(path[count].x, path[count].y);
        assert.deepEqual(
          lasso.hits().toArray(),
          referenceLasso({
            path: path.slice(0, count + 1),
            mvp,
            viewport,
            transparency,
            positions,
            dimensionLevel,
          }),
          `${dimensionLevel}D ${name} lasso after ${count + 1} vertices`
        );
      }
    }

    // A box drag: the press corner stays, the other follows the pointer —
    // growing, shrinking, across the press corner on each axis, onto cells,
    // past the pane, back to no width — and each box holds exactly the cells
    // a lasso drawn along its four sides holds.
    const anchor = { x: 90, y: 60 };
    const corners = [
      { x: 91, y: 61 }, { x: 120, y: 80 }, { x: 150, y: 110 }, { x: 130, y: 70 },
      { x: 60, y: 70 }, { x: 40, y: 30 }, { x: 140, y: 20 }, cellOnPane(31), cellOnPane(32),
      { x: 260, y: 170 }, { x: -40, y: -20 }, { x: 90, y: 100 }, { x: 115, y: 60 }, { x: 118, y: 95 },
    ];
    const box = new BoxHitTest({
      positions,
      dimensionLevel,
      transparency,
      mvpMatrix: mvp,
      viewport,
    });
    box.setCorners(anchor.x, anchor.y, corners[0].x, corners[0].y);
    while (!box.prepare(0));
    for (const corner of corners) {
      box.setCorners(anchor.x, anchor.y, corner.x, corner.y);
      const sides = [anchor, { x: corner.x, y: anchor.y }, corner, { x: anchor.x, y: corner.y }];
      const expected = referenceLasso({ path: sides, mvp, viewport, transparency, positions, dimensionLevel });
      assert.deepEqual(
        box.hits().toArray(),
        expected,
        `${dimensionLevel}D box to (${corner.x}, ${corner.y})`
      );
      assert.equal(box.hits().size, expected.length, `${dimensionLevel}D box count to (${corner.x}, ${corner.y})`);
    }
  }
});

test('proximity selection has no cap and holds every cell once', () => {
  const pointCount = 513;
  const positions = new Float32Array(pointCount * 3);
  const transparency = new Uint8Array(pointCount).fill(1);
  for (let cellIndex = 0; cellIndex < pointCount; cellIndex++) {
    const offset = cellIndex * 3;
    positions[offset] = (cellIndex % 9) * 0.0001;
    positions[offset + 1] = (cellIndex % 7) * 0.0001;
    positions[offset + 2] = (cellIndex % 5) * 0.0001;
  }
  const proximity = new ProximityHitTest({
    positions,
    dimensionLevel: 3,
    transparency,
    center: [0, 0, 0],
  });
  proximity.prepare(Infinity);
  proximity.setRadius(0.01);
  const selected = proximity.hits().toArray();
  assert.equal(selected.length, pointCount);
  assert.equal(new Set(selected).size, pointCount);
});

test('the lasso projection is exact across clip-W and near-plane adversaries', () => {
  // clipW=z. Negative-W points reverse screen inequalities.
  const projection = identityMatrix();
  projection[11] = 1;
  projection[15] = 0;
  const positions = Float32Array.from([
    0, 0, -1,
    0, 0, 1,
    0.05, -0.05, -0.5,
    0.05, -0.05, 0.5,
    2, 0, 1,
    -2, 0, -1,
    0, 0, 1e-11,
    0, 0, -1e-11,
    0, 0, 2,
    0, 0, -2,
    4, 4, 1,
    -4, -4, -1,
  ]);
  const transparency = Uint8Array.from([
    1, 1, 1, 1, 1, 1,
    1, 1, 1, 1, 1, 0,
  ]);
  const path = [
    { x: 85, y: 55 },
    { x: 125, y: 55 },
    { x: 125, y: 95 },
    { x: 85, y: 95 },
  ];
  const query = {
    path,
    mvp: projection,
    viewport: makeViewport(),
    transparency,
    positions,
    dimensionLevel: 3,
  };
  const selected = lassoHits(query);
  assert.deepEqual(selected, referenceLasso(query));
  assert.ok(selected.includes(0), 'negative clip-W point remains selectable');
  assert.ok(selected.includes(1), 'positive clip-W point remains selectable');
  assert.ok(!selected.includes(6), 'clip-W singularity is rejected exactly');
  assert.ok(!selected.includes(7), 'negative clip-W singularity is rejected exactly');
});

test('picking rejects a same-size spatial index from another position owner', () => {
  const positions = Float32Array.from([
    0, 0, 0,
    0.1, 0.1, 0.1,
  ]);
  const wrongPositions = Float32Array.from([
    50, 50, 50,
    60, 60, 60,
  ]);
  const transparency = Uint8Array.of(1, 1);
  const wrongIndex = makeSpatialIndex(wrongPositions, 3, 1);

  assert.throws(
    () => findScreenSpacePick({
      dimension: 3,
      positions,
      transparency,
      mvpMatrix: identityMatrix(),
      cursor: { x: 10, y: 10 },
      pane: { cssWidth: 20, cssHeight: 20, framebufferHeight: 20 },
      pointSize: 4,
      sizeAttenuation: 0,
      fov: Math.PI / 4,
      pointSizeMax: 160,
      spatialIndex: wrongIndex,
    }),
    { code: 'picking-spatial-index' },
  );
});

test('lasso and proximity admit exactly the cells the shader draws', () => {
  const positions = Float32Array.from([
    0, 0, 0,
    0.01, 0, 0,
    -0.01, 0, 0,
  ]);
  const transparency = Uint8Array.from([0, 1, 0]);

  const proximity = new ProximityHitTest({
    positions,
    dimensionLevel: 3,
    transparency,
    center: [0, 0, 0],
  });
  proximity.prepare(Infinity);
  proximity.setRadius(1);
  const lasso = lassoHits({
    path: [
      { x: 80, y: 55 },
      { x: 130, y: 55 },
      { x: 130, y: 100 },
      { x: 80, y: 100 },
    ],
    mvp: identityMatrix(),
    viewport: makeViewport(),
    transparency,
    positions,
    dimensionLevel: 3,
  });

  assert.deepEqual(proximity.hits().toArray(), [1]);
  assert.deepEqual(lasso, [1]);
});

// ---------------------------------------------------------------------------
// The projection the lasso shares with a stroke's band and the cells near a
// point, and the stroke's band read cell by cell.

/** A cell's pane-local position under `mvp`, written out; null when the pane does not present it. */
function referenceOnPane(cell, { mvp, viewport, transparency, positions, dimensionLevel }) {
  if (!(transparency[cell] >= POINT_VISIBILITY_THRESHOLD)) return null;
  const base = cell * dimensionLevel;
  const px = positions[base];
  const py = dimensionLevel > 1 ? positions[base + 1] : 0;
  const pz = dimensionLevel > 2 ? positions[base + 2] : 0;
  const clipX = mvp[0] * px + mvp[4] * py + mvp[8] * pz + mvp[12];
  const clipY = mvp[1] * px + mvp[5] * py + mvp[9] * pz + mvp[13];
  const clipZ = mvp[2] * px + mvp[6] * py + mvp[10] * pz + mvp[14];
  const clipW = mvp[3] * px + mvp[7] * py + mvp[11] * pz + mvp[15];
  if (Math.abs(clipW) < 1e-10) return null;
  const ndcZ = clipZ / clipW;
  if (ndcZ < -1 || ndcZ > 1) return null;
  const x = (clipX / clipW + 1) * 0.5 * viewport.vpWidth;
  const y = (1 - clipY / clipW) * 0.5 * viewport.vpHeight;
  const minX = viewport.visibleOffsetX - viewport.vpOffsetX;
  const minY = viewport.visibleOffsetY - viewport.vpOffsetY;
  if (!(x >= minX && x <= minX + viewport.visibleWidth && y >= minY && y <= minY + viewport.visibleHeight)) return null;
  return { x, y };
}

/**
 * The band's rule cell by cell: every segment measured (its start, its end,
 * or the foot of the perpendicular), the nearest kept (ties to the earlier),
 * then the side: on a segment the cross product's sign (positive is the
 * right hand, y down), at a turning vertex the outer side of the turn, at a
 * straight or reversing vertex the incoming segment's sign; the end caps
 * and the line itself have no side.
 */
function referenceBand({ points, band, ...scene }) {
  const xs = points.map(point => point.x - scene.viewport.vpOffsetX);
  const ys = points.map(point => point.y - scene.viewport.vpOffsetY);
  const last = xs.length - 2;
  const left = [];
  const right = [];
  for (let cell = 0; cell < scene.transparency.length; cell++) {
    const p = referenceOnPane(cell, scene);
    if (p === null) continue;
    let best = Infinity;
    let bestSegment = -1;
    let bestPlace = '';
    for (let s = 0; s <= last; s++) {
      const dx = xs[s + 1] - xs[s];
      const dy = ys[s + 1] - ys[s];
      const lengthSquared = dx * dx + dy * dy;
      const along = lengthSquared > 0 ? ((p.x - xs[s]) * dx + (p.y - ys[s]) * dy) / lengthSquared : 0;
      let distance;
      let place;
      if (along <= 0) {
        place = 'start';
        distance = (p.x - xs[s]) ** 2 + (p.y - ys[s]) ** 2;
      } else if (along >= 1) {
        place = 'end';
        distance = (p.x - xs[s + 1]) ** 2 + (p.y - ys[s + 1]) ** 2;
      } else {
        place = 'on';
        const fx = p.x - xs[s] - along * dx;
        const fy = p.y - ys[s] - along * dy;
        distance = fx * fx + fy * fy;
      }
      if (distance < best) {
        best = distance;
        bestSegment = s;
        bestPlace = place;
      }
    }
    if (!(best <= band * band)) continue;
    if ((bestSegment === 0 && bestPlace === 'start') || (bestSegment === last && bestPlace === 'end')) continue;
    let cross;
    if (bestPlace === 'on') {
      const s = bestSegment;
      cross = (xs[s + 1] - xs[s]) * (p.y - ys[s]) - (ys[s + 1] - ys[s]) * (p.x - xs[s]);
    } else {
      const into = bestPlace === 'start' ? bestSegment - 1 : bestSegment;
      const v = into + 1;
      const inX = xs[v] - xs[into];
      const inY = ys[v] - ys[into];
      const turn = inX * (ys[v + 1] - ys[v]) - inY * (xs[v + 1] - xs[v]);
      cross = turn !== 0 ? -turn : inX * (p.y - ys[v]) - inY * (p.x - xs[v]);
    }
    if (cross < 0) left.push(cell);
    else if (cross > 0) right.push(cell);
  }
  return { left, right };
}

function referenceNear({ point, radius, ...scene }) {
  const x = point.x - scene.viewport.vpOffsetX;
  const y = point.y - scene.viewport.vpOffsetY;
  const out = [];
  for (let cell = 0; cell < scene.transparency.length; cell++) {
    const p = referenceOnPane(cell, scene);
    if (p !== null && (p.x - x) ** 2 + (p.y - y) ** 2 <= radius * radius) out.push(cell);
  }
  return out;
}

/** A perspective camera turned about two axes, column-major projection * view (`fovY` 45°). */
function rotatedPerspective(yaw, pitch, distance, aspect) {
  const f = 1 / Math.tan(Math.PI / 8);
  const near = 0.02;
  const far = 1000;
  const projection = [
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ];
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  // view = translate(0, 0, -distance) * rotateX(pitch) * rotateY(yaw)
  const view = [
    cy, sp * sy, -cp * sy, 0,
    0, cp, sp, 0,
    sy, -sp * cy, cp * cy, 0,
    0, 0, -distance, 1,
  ];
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

function plantedScene(dimensionLevel, pointCount, seed) {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const positions = new Float32Array(pointCount * dimensionLevel);
  for (let index = 0; index < positions.length; index++) positions[index] = random() * 2.2 - 1.1;
  const transparency = new Uint8Array(pointCount);
  // Every 13th cell filtered out; one without a position.
  for (let cell = 0; cell < pointCount; cell++) transparency[cell] = cell % 13 === 0 ? 0 : 1;
  positions[7 * dimensionLevel] = Number.NaN;
  return { positions, transparency, dimensionLevel };
}

/**
 * A pane offset on the canvas whose left part lies under the sidebar: the
 * presented rectangle starts 40 px into it.
 */
function offsetPane() {
  return {
    vpWidth: 320,
    vpHeight: 240,
    vpOffsetX: 210,
    vpOffsetY: 30,
    visibleOffsetX: 250,
    visibleOffsetY: 30,
    visibleWidth: 280,
    visibleHeight: 240,
  };
}

/** Strokes in canvas-local pixels over `offsetPane`, each crossing what makes the rule. */
function plantedStrokes() {
  return {
    straight: [{ x: 260, y: 150 }, { x: 500, y: 150 }],
    reversed: [{ x: 500, y: 150 }, { x: 260, y: 150 }],
    diagonal: [{ x: 270, y: 60 }, { x: 330, y: 110 }, { x: 400, y: 170 }, { x: 480, y: 250 }],
    zigzag: [{ x: 260, y: 200 }, { x: 300, y: 80 }, { x: 340, y: 200 }, { x: 380, y: 80 }, { x: 420, y: 200 }],
    // A hairpin doubles back; the turn's vertex measures the cells ahead of it.
    hairpin: [{ x: 280, y: 120 }, { x: 440, y: 130 }, { x: 290, y: 150 }],
    // Straight on through a vertex, and a repeated vertex (a segment of no length).
    collinear: [{ x: 270, y: 100 }, { x: 350, y: 100 }, { x: 350, y: 100 }, { x: 450, y: 100 }],
    // Past the presented rectangle: under the sidebar, and off the pane.
    offPane: [{ x: 215, y: 140 }, { x: 330, y: 20 }, { x: 560, y: 230 }],
  };
}

test('a stroke\'s band holds the drawn cells near it, each on its side, exactly as the cell-by-cell rule, in 2D, in 3D turned, on an offset pane', () => {
  const viewport = offsetPane();
  const scenes = [
    { name: '2D', ...plantedScene(2, 30_000, 0x5eed), mvp: identityMatrix() },
    { name: '3D', ...plantedScene(3, 30_000, 0xfeed), mvp: rotatedPerspective(0.7, -0.4, 3, 320 / 240) },
  ];
  for (const scene of scenes) {
    const sceneWithPane = { ...scene, viewport };
    for (const [name, points] of Object.entries(plantedStrokes())) {
      for (const band of [6, 24]) {
        const projected = new ProjectedCells({
          positions: scene.positions,
          dimensionLevel: scene.dimensionLevel,
          transparency: scene.transparency,
          mvpMatrix: scene.mvp,
          viewport,
        });
        const query = new StrokeBandHitTest({ projected, points, band });
        // A past deadline: one chunk of the pass a call.
        let slices = 1;
        while (!query.prepare(0)) slices++;
        assert.ok(slices > 2, 'the pass runs in slices');
        const { left, right } = query.sides();
        const reference = referenceBand({ points, band, ...sceneWithPane });
        assert.deepEqual(Array.from(left), reference.left, `${scene.name} ${name} band ${band}: left`);
        assert.deepEqual(Array.from(right), reference.right, `${scene.name} ${name} band ${band}: right`);
        assert.ok(left.length + right.length > 0, `${scene.name} ${name} band ${band} holds cells`);
      }
    }
  }
});

test('a box in 3D turned, on an offset pane, holds exactly the cells a lasso along its sides holds, at every move', () => {
  const viewport = offsetPane();
  const scene = { ...plantedScene(3, 30_000, 0xb0c5), mvp: rotatedPerspective(0.7, -0.4, 3, 320 / 240) };
  const options = {
    positions: scene.positions,
    dimensionLevel: scene.dimensionLevel,
    transparency: scene.transparency,
    mvpMatrix: scene.mvp,
    viewport,
  };
  // Pressed under the sidebar's edge, dragged across the pane, past it and back across the press.
  const press = { x: 300, y: 120 };
  const box = new BoxHitTest(options);
  box.setCorners(press.x, press.y, 420, 200);
  let slices = 1;
  while (!box.prepare(0)) slices++;
  assert.ok(slices > 2, 'the projection runs in slices');
  let held = 0;
  for (const corner of [
    { x: 420, y: 200 }, { x: 470, y: 230 }, { x: 560, y: 280 }, { x: 240, y: 60 },
    { x: 205, y: 10 }, { x: 380, y: 60 }, { x: 301, y: 121 }, { x: 350, y: 180 },
  ]) {
    box.setCorners(press.x, press.y, corner.x, corner.y);
    const sides = [press, { x: corner.x, y: press.y }, corner, { x: press.x, y: corner.y }];
    const expected = referenceLasso({ path: sides, mvp: scene.mvp, viewport, ...scene });
    assert.deepEqual(box.hits().toArray(), expected, `box to (${corner.x}, ${corner.y})`);
    held += expected.length;
  }
  assert.ok(held > 0, 'the boxes hold cells');
});

test('a stroke\'s sides: the right hand walking it, no side on the line or past its ends, the band\'s edge inclusive', () => {
  const viewport = makeViewport();
  // Pane-local (x, y) for identity MVP: x = (px + 1) * 80, y = (1 - py) * 60.
  const at = (x, y) => [x / 80 - 1, 1 - y / 60];
  // Each coordinate is exact in float32, so a cell the band's width away is
  // exactly that far.
  const cells = [
    at(80, 70), // 0: below a rightward line: right hand
    at(80, 50), // 1: above: left
    at(80, 60), // 2: on the line: no side
    at(125, 60), // 3: past the last vertex: end cap
    at(35, 60), // 4: before the first: start cap
    at(80, 75), // 5: exactly the band away, below: right
    at(80, 44.9), // 6: just past the band: out
  ];
  const positions = Float32Array.from(cells.flat());
  const transparency = new Uint8Array(cells.length).fill(1);
  const points = [{ x: 40 + 25, y: 60 + 15 }, { x: 120 + 25, y: 60 + 15 }];
  const projected = new ProjectedCells({ positions, dimensionLevel: 2, transparency, mvpMatrix: identityMatrix(), viewport });
  const query = new StrokeBandHitTest({ projected, points, band: 15 });
  query.prepare(Infinity);
  assert.deepEqual(query.sides(), { left: Uint32Array.of(1), right: Uint32Array.of(0, 5) });
  // Drawn the other way, the hands swap.
  const back = new StrokeBandHitTest({ projected, points: [...points].reverse(), band: 15 });
  back.prepare(Infinity);
  assert.deepEqual(back.sides(), { left: Uint32Array.of(0, 5), right: Uint32Array.of(1) });
});

test('the lasso reads the same projection a stroke does, bit for bit, and the cells near a point are read from it', async () => {
  const viewport = offsetPane();
  for (const [dimensionLevel, mvp] of [[2, identityMatrix()], [3, rotatedPerspective(-0.5, 0.3, 2.5, 320 / 240)]]) {
    const scene = { ...plantedScene(dimensionLevel, 20_000, 0xa11ce), mvp, viewport };
    const options = {
      positions: scene.positions, dimensionLevel, transparency: scene.transparency, mvpMatrix: mvp, viewport,
    };
    const path = [{ x: 270, y: 60 }, { x: 470, y: 80 }, { x: 430, y: 250 }, { x: 300, y: 200 }, { x: 340, y: 120 }];
    const own = new LassoHitTest(options);
    own.prepare(Infinity);
    const projected = new ProjectedCells(options);
    await prepareInSlices(projected);
    const shared = new LassoHitTest({ projected });
    shared.prepare(Infinity);
    for (const point of path) {
      own.appendVertex(point.x, point.y);
      shared.appendVertex(point.x, point.y);
      assert.deepEqual(shared.hits().toArray(), own.hits().toArray());
    }
    assert.deepEqual(own.hits().toArray(), referenceLasso({ path, ...scene }));
    for (const [point, radius] of [[{ x: 350, y: 150 }, 16], [{ x: 252, y: 40 }, 30], [{ x: 100, y: 100 }, 50], [{ x: 400, y: 200 }, 0]]) {
      assert.deepEqual(
        Array.from(nearCells({ projected, point, radius })),
        referenceNear({ point, radius, ...scene }),
        `${dimensionLevel}D near (${point.x}, ${point.y}) within ${radius}`
      );
    }
  }
});

test('a projection prepared in slices yields between them and stops when its signal aborts; a query asks for it complete', async () => {
  const scene = plantedScene(2, 200_000, 0xbead);
  const projected = new ProjectedCells({
    positions: scene.positions, dimensionLevel: 2, transparency: scene.transparency,
    mvpMatrix: identityMatrix(), viewport: offsetPane(),
  });
  assert.throws(() => nearCells({ projected, point: { x: 300, y: 100 }, radius: 4 }), { code: 'gesture-not-prepared' });
  const controller = new AbortController();
  const slices = { count: 0 };
  const counted = { prepare: deadline => { slices.count++; if (slices.count === 2) controller.abort(); return projected.prepare(deadline - 1e9); } };
  await assert.rejects(prepareInSlices(counted, { signal: controller.signal }), error => error.name !== undefined);
  assert.equal(slices.count, 2, 'no slice runs after the abort');
  assert.equal(projected.ready, false);
  await prepareInSlices(projected);
  assert.equal(projected.ready, true);
  assert.throws(() => new StrokeBandHitTest({ projected, points: [{ x: 1, y: 1 }], band: 10 }), { code: 'stroke-vertex-count' });
  assert.throws(() => new StrokeBandHitTest({ projected, points: [{ x: 1, y: 1 }, { x: 9, y: 9 }], band: 0 }), RangeError);
});

