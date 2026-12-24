// A verdict that two pictures are the same bytes is given only by a settled
// comparison (tests/browser/helpers/settled-frame.mjs `untilSame`): it draws
// both sides again while a software renderer has not settled, and a verdict
// asked of one pair of draws elsewhere throws, so a spec cannot compare two
// frames without settling them.

import assert from 'node:assert/strict';
import test from 'node:test';

import { comparePixels, pixelParityVerdict } from './browser/helpers/pixel-parity.mjs';
import { untilSame, untilSamePixels } from './browser/helpers/settled-frame.mjs';

const SOFTWARE = { unmaskedRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', unmaskedVendor: 'Google Inc.' };
const HARDWARE = { unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', unmaskedVendor: 'Google Inc. (Apple)' };

const pixel = (...rgba) => Uint8Array.from(rgba);

test('two pictures are said to be the same bytes only inside a settled comparison', () => {
  const report = comparePixels(pixel(1, 2, 3, 255), pixel(1, 2, 3, 255), 1);
  assert.throws(() => pixelParityVerdict(report, 'frame'), /only inside untilSame/);
  // That two pictures differ is read from the report itself, anywhere.
  assert.equal(comparePixels(pixel(1, 2, 3, 255), pixel(9, 2, 3, 255), 1).mismatched, 1);
});

test('a software renderer\'s sides are drawn again until they are the same bytes; each verdict is a settled one', async () => {
  // The right side rounds one pixel otherwise on its first two draws, as an unsettled software renderer does.
  const draws = [];
  const { verdict, rounds } = await untilSamePixels({
    draw: round => {
      draws.push(round);
      return [pixel(10, 20, 30, 255), pixel(round < 2 ? 11 : 10, 20, 30, 255)];
    },
    width: 1,
    timeout: 60_000,
    renderer: SOFTWARE,
  });
  assert.equal(verdict, null);
  assert.equal(rounds, 3);
  assert.deepEqual(draws, [0, 1, 2]);
});

test('a hardware renderer\'s first difference is a defect, said at once with the pixels', async () => {
  await assert.rejects(untilSame({
    draw: () => [pixel(10, 20, 30, 255), pixel(11, 20, 30, 255)],
    compare: ([left, right]) => pixelParityVerdict(comparePixels(left, right, 1), 'pane'),
    timeout: 60_000,
    renderer: HARDWARE,
  }), error => {
    assert.equal(error.code, 'hardware-pictures-differ');
    assert.match(error.message, /pane: 1 of 1 lit pixels differ, max delta 1/);
    return true;
  });
});
