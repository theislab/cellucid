/**
 * A number written as Python writes a float (`pythonFloatText`,
 * `assets/js/utils/format-units.js`): the names a frame's columns take where
 * Python reads them back with `float(name)`, a pseudotime grid as Palantir
 * writes it. Held to `repr(float)` itself on a table of edge values, each
 * double given by its bits (`scripts/generate-format-fixtures.py`), and read
 * back as the same double.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { pythonFloatText } from '../assets/js/utils/format-units.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/python-float-text.json', import.meta.url), 'utf8'));

/** The double whose 64 bits, big-endian, are `hex`. */
function fromBits(hex) {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, BigInt(`0x${hex}`));
  return view.getFloat64(0);
}

test('every double is written as repr(float) writes it, and reads back as itself', () => {
  assert.ok(FIXTURE.cases.length > 1000, 'the table holds the edges and every exponent');
  const differ = [];
  for (const [bits, text] of FIXTURE.cases) {
    const value = fromBits(bits);
    const written = pythonFloatText(value);
    if (written !== text) differ.push(`${bits}: ${written} where Python writes ${text}`);
    // Python's float() and JavaScript's Number() read the text alike: the same double, NaN as NaN.
    const back = Number(written.replace('inf', 'Infinity').replace('nan', 'NaN'));
    if (!(Object.is(back, value) || (Number.isNaN(back) && Number.isNaN(value)))) differ.push(`${bits}: ${written} reads back as ${back}`);
  }
  assert.deepEqual(differ, []);
});

test('a value that is not a number is refused, not written', () => {
  for (const value of ['1', null, undefined, 1n]) assert.throws(() => pythonFloatText(/** @type {any} */ (value)), { code: 'float-value' });
});
