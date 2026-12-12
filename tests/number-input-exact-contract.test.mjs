import assert from 'node:assert/strict';
import test from 'node:test';

import * as numberUtils from '../assets/js/app/utils/number-utils.js';

test('finite range parsing accepts only one exact decimal string in range', () => {
  assert.equal(
    numberUtils.parseFiniteNumberInRange('0.15', 0, 1, 'Non-selected opacity'),
    0.15,
  );
  assert.equal(
    numberUtils.parseFiniteNumberInRange('1e-3', 0, 1, 'Non-selected opacity'),
    0.001,
  );

  for (const value of ['', ' ', ' 0.15', '0.15 ', '12px', 'Infinity', 'NaN']) {
    assert.throws(
      () => numberUtils.parseFiniteNumberInRange(
        value,
        0,
        1,
        'Non-selected opacity',
      ),
      /Non-selected opacity.*exact finite decimal/i,
    );
  }
  for (const value of [null, undefined, 0.15, false, {}, []]) {
    assert.throws(
      () => numberUtils.parseFiniteNumberInRange(
        value,
        0,
        1,
        'Non-selected opacity',
      ),
      /Non-selected opacity.*exact finite decimal/i,
    );
  }
  for (const value of ['-0.01', '1.01']) {
    assert.throws(
      () => numberUtils.parseFiniteNumberInRange(
        value,
        0,
        1,
        'Non-selected opacity',
      ),
      /Non-selected opacity.*between 0 and 1/i,
    );
  }
});

test('removed fallback parser is absent from the current utility surface', () => {
  assert.equal(Object.hasOwn(numberUtils, 'parseNumberOr'), false);
});

// Figure export reads the muted opacity its decimal box holds, a point or a
// comma, never a fallback: figure-export-agent-preview.spec.mjs draws the
// preview at each.
