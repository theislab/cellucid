import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BENEATH_ALPHA_BYTE,
  MIN_VISIBLE_ALPHA_BYTE,
  UNREAD_ALPHA_BYTE,
  colorLayersOf,
  countShownMarks,
  firstNonBinaryByte,
  requirePointTransparency,
  visibilityMoved,
  writeVisibilityTexels,
} from '../assets/js/rendering/alpha-visibility.js';

/**
 * The per-cell 0/1 bytes are read four cells to a word, and the colors'
 * layers a block of words at a time. These tests hold each to the
 * cell-by-cell definition at every alignment, length and position of the
 * byte that decides, so the word form can never answer differently.
 */

function byteFirstNonBinary(bytes) {
  for (let i = 0; i < bytes.length; i++) if (bytes[i] > 1) return i;
  return -1;
}

function pattern(length, seed) {
  const bytes = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    bytes[i] = (x >>> 16) & 1;
  }
  return bytes;
}

test('firstNonBinaryByte equals the byte definition at every offset, length and bad position', () => {
  const backing = new Uint8Array(64 + 8);
  for (let offset = 0; offset < 4; offset++) {
    for (let length = 0; length <= 40; length++) {
      const view = backing.subarray(offset, offset + length);
      view.set(pattern(length, length * 7 + offset));
      assert.equal(firstNonBinaryByte(view), -1, `clean ${offset}/${length}`);
      for (let bad = 0; bad < length; bad++) {
        for (const value of [2, 3, 128, 255]) {
          const kept = view[bad];
          view[bad] = value;
          if (bad + 3 < length) view[bad + 3] = 7;
          assert.equal(firstNonBinaryByte(view), byteFirstNonBinary(view), `${offset}/${length}/${bad}/${value}`);
          assert.equal(firstNonBinaryByte(view), bad);
          view[bad] = kept;
          if (bad + 3 < length) view.set(pattern(length, length * 7 + offset));
        }
      }
    }
  }
});

test('requirePointTransparency names the first value above one', () => {
  const values = Uint8Array.from([1, 0, 1, 1, 0, 1, 4, 1, 9]);
  assert.throws(() => requirePointTransparency(values, values.length, 'T'), { code: 'visibility-mask-value' });
  values[6] = 1;
  values[8] = 1;
  assert.equal(requirePointTransparency(values, values.length, 'T'), values);
});

test('visibilityMoved and writeVisibilityTexels equal the byte definition at every offset, range and moved cell', () => {
  const backing = [new Uint8Array(64), new Uint8Array(64)];
  for (const [left, right] of [[0, 0], [0, 1], [1, 0], [3, 3]]) {
    const next = backing[0].subarray(left, left + 43);
    const accepted = backing[1].subarray(right, right + 43);
    next.set(pattern(43, 5));
    accepted.set(next);
    for (let from = 0; from <= 9; from++) {
      for (let to = from; to <= 43; to++) {
        assert.equal(visibilityMoved(next, accepted, from, to), false, `same ${left}/${right}/${from}/${to}`);
        const texels = new Uint8Array(48).fill(9);
        writeVisibilityTexels(next, from, to, texels);
        assert.deepEqual([...texels.subarray(0, to - from)], [...next.subarray(from, to)].map(shown => shown * 255));
        assert.ok(texels.subarray(to - from).every(byte => byte === 9), 'nothing past the range is written');
      }
      for (let moved = 0; moved < 43; moved++) {
        accepted[moved] ^= 1;
        assert.equal(visibilityMoved(next, accepted, from, 40), moved >= from && moved < 40, `moved ${left}/${right}/${from}/${moved}`);
        accepted[moved] ^= 1;
      }
    }
    // Every cell shown is what no accepted bytes means.
    next.fill(1);
    assert.equal(visibilityMoved(next, null, 0, 43), false);
    for (let hidden = 0; hidden < 43; hidden++) {
      next[hidden] = 0;
      assert.equal(visibilityMoved(next, null, 0, 43), true, `hidden ${left}/${hidden}`);
      next[hidden] = 1;
    }
  }
});

test('countShownMarks equals the cell by cell count for every byte, at every offset and past a block of words', () => {
  const cells = 3 * 255 * 4 + 7;
  const backing = [new Uint8Array(cells + 3), new Uint8Array(cells + 3)];
  for (const [left, right] of [[0, 0], [0, 1], [2, 0]]) {
    const marks = backing[0].subarray(left, left + cells);
    const alphas = backing[1].subarray(right, right + cells);
    for (const fill of [i => i % 256, i => (i * 89 >>> 3) % 6, () => 255, () => 0]) {
      for (const shown of [pattern(cells, 11), new Uint8Array(cells).fill(1)]) {
        for (let i = 0; i < cells; i++) marks[i] = fill(i);
        alphas.set(shown);
        for (const count of [0, 1, 3, 4, 5, 255 * 4, 255 * 4 + 1, cells]) {
          let expected = 0;
          for (let i = 0; i < count; i++) if (marks[i] >= MIN_VISIBLE_ALPHA_BYTE && alphas[i] === 1) expected++;
          assert.equal(countShownMarks(marks, alphas, count), expected, `${left}/${right}/${count}`);
        }
      }
    }
  }
});

test('colorLayersOf equals the cell by cell definition across its blocks, aligned or not', () => {
  const cells = 4096 * 2 + 5;
  const backing = new Uint8Array(cells * 4 + 1);
  const byCell = colors => {
    const layers = { layered: false, beneath: 0, unread: 0, top: 255 };
    for (let i = 3; i < colors.length; i += 4) {
      layers.layered ||= colors[i] !== 255;
      if (colors[i] === BENEATH_ALPHA_BYTE) layers.beneath++;
      else if (colors[i] === UNREAD_ALPHA_BYTE) layers.unread++;
      else layers.top = Math.min(layers.top, colors[i]);
    }
    return layers;
  };
  for (const offset of [0, 1]) {
    const colors = backing.subarray(offset, offset + cells * 4);
    // Colors of every value beside alpha bytes of the top layer.
    for (let i = 0; i < colors.length; i++) colors[i] = i % 4 === 3 ? 255 : (i * 37) & 0xff;
    assert.deepEqual({ ...colorLayersOf(colors) }, { layered: false, beneath: 0, unread: 0, top: 255 });
    for (const lower of [[BENEATH_ALPHA_BYTE], [UNREAD_ALPHA_BYTE], [BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE], [0], [252, UNREAD_ALPHA_BYTE], [BENEATH_ALPHA_BYTE, 251]]) {
      for (const cell of [0, 1, 4095, 4096, 4097, cells - 2]) {
        lower.forEach((byte, index) => { colors[(cell + index) * 4 + 3] = byte; });
        assert.deepEqual({ ...colorLayersOf(colors) }, byCell(colors), `${offset}/${cell}/${lower}`);
        lower.forEach((byte, index) => { colors[(cell + index) * 4 + 3] = 255; });
      }
    }
  }
});
