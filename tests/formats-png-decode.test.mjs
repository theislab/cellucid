/**
 * PNG images decoded to their own numbers (`formats/png/decode.js`): images
 * of every color type and bit depth, each row under another of the five
 * filters, made from known values by the format's rules
 * (`helpers/png-image.mjs`) and read back;
 * the image of a slide reads as the pictures Pillow writes do in
 * `formats-corpus-conformance.test.mjs`. A damaged or interlaced file is
 * refused by what is wrong with it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { PNG_HEAD_BYTES, decodePng, pngHeadOf } from '../assets/js/formats/png/decode.js';
import { STORED, pngOf } from './helpers/png-image.mjs';

const WIDTH = 13;
const HEIGHT = 11;
const SIZE = { width: WIDTH, height: HEIGHT };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

/** Numbers of a fixed sequence below `end`, the first and the last there are among them. */
function numbers(count, end) {
  let state = 1;
  return Array.from({ length: count }, (_, index) => {
    state = (state * 48271) % 2147483647;
    return index < 2 ? index * (end - 1) : state % end;
  });
}

for (const type of [0, 2, 3, 4, 6]) {
  for (const depth of DEPTHS[type]) {
    test(`an image of color type ${type} and ${depth} bits is read as its own numbers`, async () => {
      const values = numbers(WIDTH * HEIGHT * STORED[type], 2 ** depth);
      const palette = type === 3 ? Uint8Array.from(numbers(3 * 2 ** depth, 256)) : null;
      const bytes = pngOf(values, { ...SIZE, type, depth, palette });
      const byte = value => Math.round(value * 255 / (2 ** depth - 1));
      const expected = type === 3 ? values.flatMap(value => [...palette.subarray(value * 3, value * 3 + 3)])
        : type === 4 ? values.filter((_, index) => index % 2 === 0).map(byte)
          : values.map(byte);
      const colors = { 0: 1, 2: 3, 3: 3, 4: 1, 6: 4 }[type];
      assert.deepEqual(pngHeadOf(bytes.subarray(0, PNG_HEAD_BYTES)), { width: WIDTH, height: HEIGHT, colors, depth, type, interlaced: false });
      assert.deepEqual(Array.from((await decodePng({ bytes, label: 'a.png' })).pixels), expected);
    });
  }
}

test('each filter is taken off the first row too, and off an image of one column', async () => {
  for (const filter of [0, 1, 2, 3, 4]) {
    for (const [width, height] of [[WIDTH, 1], [1, HEIGHT]]) {
      const values = numbers(width * height * 3, 256);
      const { pixels } = await decodePng({ bytes: pngOf(values, { width, height, filterOf: () => filter }), label: 'a.png' });
      assert.deepEqual(Array.from(pixels), values, `filter ${filter}, ${width} by ${height}`);
    }
  }
});

test('a file that is damaged, cut short, interlaced or no PNG image is refused by what is wrong with it', async () => {
  const values = numbers(WIDTH * HEIGHT * 3, 256);
  const good = pngOf(values, SIZE);
  const cases = {
    'png-head': new Uint8Array([0xff, 0xd8, ...good.subarray(2)]),
    'png-cut-short': good.subarray(0, good.length - 40),
    'png-interlaced': pngOf(values, { ...SIZE, interlace: 1 }),
    'png-palette': pngOf(values.slice(0, WIDTH * HEIGHT), { ...SIZE, type: 3 }),
    'png-filter': pngOf(values, { ...SIZE, filterOf: row => (row === 3 ? 7 : 0) }),
  };
  for (const [code, bytes] of Object.entries(cases)) {
    await assert.rejects(decodePng({ bytes, label: 'spatial/a.png' }), error => error.code === code && error.message.startsWith('spatial/a.png'), code);
  }
  // A byte of the compressed pixels changed: found by their checksum, or by the stream itself.
  const damaged = good.slice();
  damaged[good.length - 20] ^= 0xff;
  await assert.rejects(decodePng({ bytes: damaged, label: 'spatial/a.png' }));
  assert.equal(pngHeadOf(good.subarray(0, PNG_HEAD_BYTES - 1)), null);
});
