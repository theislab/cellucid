/**
 * The records of a long JSON list read one by one (`formats/text/json-items.js`),
 * whatever pieces its bytes arrive in, and the middle of a cell's outline
 * (`data/anndata/views/cell-outlines.js`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { centroidOf } from '../assets/js/data/anndata/views/cell-outlines.js';
import { forEachJsonItem } from '../assets/js/formats/text/json-items.js';

const readerOf = text => {
  const bytes = new TextEncoder().encode(text);
  return { size: bytes.length, read: async (start, length) => bytes.slice(start, start + length) };
};

async function itemsOf(text) {
  const items = [];
  await forEachJsonItem(readerOf(text), item => items.push(item));
  return items;
}

test('each record of a list is read as JSON.parse reads it, with braces and quotes inside its text, across the pieces of a long file', async () => {
  const records = Array.from({ length: 40_000 }, (_, id) => ({ id, name: `cell "${id}" {[\\ – µ`, at: [[id / 3, 1 - id]], inside: { list: [{ deep: true }] } }));
  const file = { type: 'FeatureCollection', about: { list: [{ not: 'one' }], text: '[{' }, features: records, more: [] };
  const text = JSON.stringify(file, null, 1);
  assert.ok(text.length > 4 * 2 ** 20);
  assert.deepEqual(await itemsOf(text), records);
  assert.deepEqual(await itemsOf('{"features": []}'), []);
});

test('a file that ends early, is no JSON or holds more than one value is refused as JSON.parse refuses one', async () => {
  for (const text of ['', '{"features": [{"a": 1}', '{"features": [{"a": }]}', '{"features": [}]', '{"features": []} {}', 'none']) {
    await assert.rejects(itemsOf(text), SyntaxError, text);
  }
});

test('the middle of an outline is that of its area, holes taken off, whichever way round it is written', () => {
  const square = (x, y, side) => [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]];
  assert.deepEqual(centroidOf([[square(10, 20, 4)]]), [12, 22]);
  assert.deepEqual(centroidOf([[[...square(10, 20, 4)].reverse()]]), [12, 22]);
  // A square of 16 without its right quarter: (16 · 2 - 4 · 3) / 12 from its left side.
  const [x, y] = centroidOf([[square(10, 20, 4), [[12, 21], [14, 21], [14, 23], [12, 23], [12, 21]]]]);
  assert.ok(Math.abs(x - (10 + 20 / 12)) < 1e-12 && Math.abs(y - 22) < 1e-12);
  // Two parts, one three times the other's area.
  assert.deepEqual(centroidOf([[square(0, 0, 2)], [[[10, 0], [16, 0], [16, 2], [10, 2], [10, 0]]]]), [(4 * 1 + 12 * 13) / 16, 1]);
  assert.equal(centroidOf([[[[1, 1], [2, 2], [1, 1]]]]), null);
  assert.equal(centroidOf([]), null);
});
