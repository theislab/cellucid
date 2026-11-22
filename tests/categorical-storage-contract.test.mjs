/**
 * Categorical code storage is derived in exactly one place.
 *
 * A categorical column's code width decides two coupled things: which code is
 * reserved for "missing", and how many real categories are left. If a reader
 * and a writer disagree by one, nothing throws — the reader either reads the
 * missing marker as a real category or a real category as missing, and colors
 * cells by a label they do not have. These tests pin the pairing; that no
 * other module derives it for itself is a rule of `one-implementation-contract`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CATEGORICAL_CODE_DTYPES,
  MAX_CATEGORICAL_CATEGORIES,
  categoricalStorageForCount,
  categoricalStorageForDtype,
  requireCategoricalCategoryCount,
} from '../assets/js/data/categorical-storage-contract.js';

test('each code width reserves its terminal code and keeps the rest', () => {
  assert.deepEqual([...CATEGORICAL_CODE_DTYPES], ['uint8', 'uint16', 'uint32']);
  assert.equal(MAX_CATEGORICAL_CATEGORIES, 4_294_967_295);

  const uint8 = categoricalStorageForDtype('uint8', 'Field');
  assert.deepEqual({ ...uint8 }, {
    dtype: 'uint8',
    TypedArrayClass: Uint8Array,
    missingValue: 255,
    maxCategories: 255,
  });

  const uint16 = categoricalStorageForDtype('uint16', 'Field');
  assert.deepEqual({ ...uint16 }, {
    dtype: 'uint16',
    TypedArrayClass: Uint16Array,
    missingValue: 65_535,
    maxCategories: 65_535,
  });

  const uint32 = categoricalStorageForDtype('uint32', 'Field');
  assert.deepEqual({ ...uint32 }, {
    dtype: 'uint32',
    TypedArrayClass: Uint32Array,
    missingValue: 4_294_967_295,
    maxCategories: 4_294_967_295,
  });

  // The pairing that matters: the sentinel is exactly one past the last real
  // code, so the widest legal code and the sentinel can never collide.
  for (const storage of [uint8, uint16, uint32]) {
    assert.equal(storage.missingValue, storage.maxCategories);
    assert.equal(
      storage.missingValue,
      2 ** (storage.TypedArrayClass.BYTES_PER_ELEMENT * 8) - 1
    );
    // A field filled to capacity uses codes 0..maxCategories-1, which stops
    // one short of the sentinel.
    assert.equal(storage.maxCategories - 1 < storage.missingValue, true);
  }

  // The records are shared and frozen, so no consumer can edit the contract.
  assert.equal(Object.isFrozen(uint8), true);
  assert.equal(categoricalStorageForDtype('uint8', 'Other'), uint8);
});

test('a declared code width must be one the format defines', () => {
  for (const rejected of [
    'uint64', 'int8', 'u8', 'UINT8', '', 'uint8 ',
    8, null, undefined, ['uint8'], { dtype: 'uint8' },
    'toString', 'constructor', '__proto__',
  ]) {
    assert.throws(
      () => categoricalStorageForDtype(rejected, 'Field "label"'),
      /Field "label" must use one of the exact categorical code widths uint8, uint16, uint32/,
      `dtype ${String(rejected)} must be refused`
    );
  }
  assert.throws(
    () => categoricalStorageForDtype('uint8', ''),
    /label must be a non-empty string/
  );
});

test('the narrowest width that fits is chosen at the exact boundary', () => {
  // 255 categories still fit uint8: codes 0..254, sentinel 255.
  assert.equal(categoricalStorageForCount(0, 'Field').dtype, 'uint8');
  assert.equal(categoricalStorageForCount(1, 'Field').dtype, 'uint8');
  assert.equal(categoricalStorageForCount(254, 'Field').dtype, 'uint8');
  assert.equal(categoricalStorageForCount(255, 'Field').dtype, 'uint8');
  // 256 does not, because code 255 is spoken for.
  assert.equal(categoricalStorageForCount(256, 'Field').dtype, 'uint16');
  assert.equal(categoricalStorageForCount(65_535, 'Field').dtype, 'uint16');
  // Past 65,535 a column needs uint32; every narrower column keeps its width.
  assert.equal(categoricalStorageForCount(65_536, 'Field').dtype, 'uint32');
  assert.equal(categoricalStorageForCount(4_294_967_295, 'Field').dtype, 'uint32');

  assert.throws(
    () => categoricalStorageForCount(4_294_967_296, 'Field "label"'),
    /Field "label" has 4,294,967,296 categories, but Cellucid supports at most 4,294,967,295/
  );
  for (const rejected of [-1, 1.5, NaN, Infinity, '3', null, undefined]) {
    assert.throws(
      () => requireCategoricalCategoryCount(rejected, 'Field "label"'),
      /invalid category count/,
      `count ${String(rejected)} must be refused`
    );
  }
});
