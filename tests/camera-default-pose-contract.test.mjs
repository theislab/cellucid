import assert from 'node:assert/strict';
import test from 'node:test';

import { readPositionReach } from '../assets/js/data/position-layout.js';
import { createDefaultCameraPose } from '../assets/js/rendering/camera-state-contract.js';
import { fieldOfViewFor } from '../assets/js/rendering/viewer/field-of-view.js';

test('the free-fly reset pose looks at the orbit reset target from the orbit eye', () => {
  const { orbit, freefly } = createDefaultCameraPose();
  // The viewer's orbit eye convention.
  const eye = [
    orbit.target[0] + orbit.radius * Math.sin(orbit.phi) * Math.cos(orbit.theta),
    orbit.target[1] + orbit.radius * Math.cos(orbit.phi),
    orbit.target[2] + orbit.radius * Math.sin(orbit.phi) * Math.sin(orbit.theta),
  ];
  freefly.position.forEach((value, index) => {
    assert.ok(Math.abs(value - eye[index]) < 1e-12);
  });
  // The viewer's free-fly forward convention.
  const forward = [
    Math.cos(freefly.pitch) * Math.cos(freefly.yaw),
    Math.sin(freefly.pitch),
    Math.cos(freefly.pitch) * Math.sin(freefly.yaw),
  ];
  const toTarget = orbit.target.map((value, index) => value - eye[index]);
  const length = Math.hypot(...toTarget);
  const alignment = forward.reduce(
    (sum, value, index) => sum + value * (toTarget[index] / length),
    0,
  );
  assert.ok(alignment > 1 - 1e-12, `free-fly reset faces ${alignment} of the way to the data`);
});

test('leaving free-fly after a reset recovers the orbit reset angles', () => {
  const { orbit, freefly } = createDefaultCameraPose();
  // Mirrors syncOrbitFromFreefly().
  const offset = freefly.position.map((value, index) => value - orbit.target[index]);
  const radius = Math.hypot(...offset);
  assert.ok(Math.abs(radius - orbit.radius) < 1e-12);
  assert.ok(Math.abs(Math.atan2(offset[2], offset[0]) - orbit.theta) < 1e-12);
  assert.ok(Math.abs(Math.acos(offset[1] / radius) - orbit.phi) < 1e-12);
});

test('the default framing of a 3D view holds every open cell, from any side and in a window of any shape', () => {
  // A cloud that fills the box a layout is scaled to, corners and all, and a cell the embedding does not place.
  const cells = [];
  for (const x of [-1, -0.2, 1]) for (const y of [-1, 0.4, 1]) for (const z of [-1, 0, 1]) cells.push([x, y, z]);
  const positions = Float32Array.from([...cells.flat(), NaN, NaN, NaN]);
  const reach = readPositionReach(positions, 3);
  assert.ok(Math.abs(reach - Math.sqrt(3)) < 1e-6);
  const { orbit } = createDefaultCameraPose(reach);
  assert.deepEqual(orbit.target, [0, 0, 0], 'the view turns around the center of the cells');

  let nearest = 0;
  for (const aspect of [21 / 9, 1, 9 / 19]) {
    const tanY = Math.tan(fieldOfViewFor(aspect) / 2);
    const tanX = tanY * aspect;
    for (let turn = 0; turn < 400; turn++) {
      const theta = turn * 2.399963;
      const phi = Math.acos(1 - (2 * (turn + 0.5)) / 400);
      const toward = [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)];
      const right = [toward[2] / Math.sin(phi), 0, -toward[0] / Math.sin(phi)];
      const up = [toward[1] * right[2] - toward[2] * right[1], toward[2] * right[0] - toward[0] * right[2], toward[0] * right[1] - toward[1] * right[0]];
      const along = (cell, axis) => cell.reduce((sum, value, at) => sum + value * axis[at], 0);
      for (const cell of cells) {
        const depth = orbit.radius - along(cell, toward);
        nearest = Math.max(nearest, Math.abs(along(cell, right)) / (depth * tanX), Math.abs(along(cell, up)) / (depth * tanY));
      }
    }
  }
  assert.ok(nearest <= 0.93 + 1e-9, `a cell lies at ${nearest} of the half picture`);
  assert.ok(nearest > 0.92, `the picture is filled up to its margin: ${nearest}`);
});

test('a view of the plane, or of no cell, keeps the one distance that holds the box a layout is scaled to', () => {
  assert.equal(createDefaultCameraPose().orbit.radius, 3);
  assert.equal(readPositionReach(new Float32Array(0), 3), 0);
  assert.deepEqual(createDefaultCameraPose(0), createDefaultCameraPose());
});
