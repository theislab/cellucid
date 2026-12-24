/**
 * Shapes in well-known binary (`formats/wkb.js`), as GeoParquet files hold
 * them: in either order of bytes, with heights and measures by either
 * dialect, and what is no shape of an area or a point.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { readWkb } from '../assets/js/formats/wkb.js';

/** A shape's bytes: `kind` then its numbers, each a count (`{n}`), a coordinate, or the bytes of another shape. */
function wkb(kind, parts, { little = true, system = null } = {}) {
  const bytes = [];
  const push = (size, method, value) => {
    const view = new DataView(new ArrayBuffer(size));
    view[method](0, value, little);
    bytes.push(...new Uint8Array(view.buffer));
  };
  bytes.push(little ? 1 : 0);
  push(4, 'setUint32', kind);
  if (system !== null) push(4, 'setUint32', system);
  for (const part of parts) {
    if (typeof part === 'number') push(8, 'setFloat64', part);
    else if (Array.isArray(part)) bytes.push(...part);
    else push(4, 'setUint32', part.n);
  }
  return bytes;
}

const read = bytes => readWkb(Uint8Array.from([9, 9, ...bytes, 9]), 2, 2 + bytes.length);
const RING = [[0, 0], [4, 0], [4, 3], [0, 0]];

test('points, polygons and sets of polygons are read in either order of bytes', () => {
  for (const little of [true, false]) {
    const polygon = wkb(3, [{ n: 1 }, { n: 4 }, ...RING.flat()], { little });
    assert.deepEqual(read(wkb(1, [2.5, -7], { little })), { type: 'Point', coordinates: [2.5, -7] });
    assert.deepEqual(read(polygon), { type: 'Polygon', coordinates: [RING] });
    // Each part says its own order.
    assert.deepEqual(read(wkb(6, [{ n: 2 }, polygon, wkb(3, [{ n: 1 }, { n: 4 }, ...RING.flat()])], { little })), { type: 'MultiPolygon', coordinates: [[RING], [RING]] });
  }
});

test('heights and measures are passed over, whichever dialect says that they are there', () => {
  const tall = numbers => RING.flatMap(place => [...place, ...numbers]);
  for (const [kind, numbers] of [[1003, [8]], [2003, [8]], [3003, [8, 9]], [0x80000003, [8]], [0x40000003, [8]], [0xc0000003, [8, 9]]]) {
    assert.deepEqual(read(wkb(kind, [{ n: 1 }, { n: 4 }, ...tall(numbers)])), { type: 'Polygon', coordinates: [RING] }, `kind ${kind}`);
  }
  assert.deepEqual(read(wkb(0x20000001, [1, 2], { system: 4326 })), { type: 'Point', coordinates: [1, 2] });
});

test('what is no point and no area, is empty or is cut short is no shape', () => {
  assert.equal(read(wkb(2, [{ n: 2 }, 0, 0, 1, 1])), null, 'a line');
  assert.equal(read(wkb(1, [NaN, NaN])), null, 'an empty point');
  assert.equal(read(wkb(6, [{ n: 1 }, wkb(1, [1, 2])])), null, 'a set of polygons that holds a point');
  assert.equal(read([]), null);
  const whole = wkb(3, [{ n: 1 }, { n: 4 }, ...RING.flat()]);
  for (let length = 1; length < whole.length; length++) assert.equal(read(whole.slice(0, length)), null, `${length} bytes`);
  assert.equal(read(wkb(3, [{ n: 0xffffffff }])), null, 'a count past the bytes');
});
