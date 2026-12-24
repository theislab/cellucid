/**
 * One number format for every measured value the app shows:
 * the legends' color bars, the filter list and figure provenance, exported
 * figures' axes and legends, cell info, range labels and analysis summaries
 * all write a value through `formatSignificant` (`utils/format-units.js`).
 * Three significant figures by default — in every range (not one or two in
 * [0.01, 1) and in the mantissas) —
 * with the notation chosen after rounding, so a value that rounds into the
 * next decade is written in that decade's form, never "10.0e-3".
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BOUND_FIGURES,
  formatBound,
  formatSignificant,
  tickFigures
} from '../assets/js/utils/format-units.js';
import { tickLabels } from '../assets/js/app/ui/modules/figure-export/components/axes-builder.js';
import { niceNumbers } from '../assets/js/utils/nice-ticks.js';
import { formatCellValue } from '../assets/js/app/ui/modules/cell-info.js';
import { boundText, parseBound } from '../assets/js/app/ui/modules/legend/range-bounds.js';

test('three significant figures in every range; scientific outside 0.01 to a million', () => {
  const cases = [
    [0.0149, '0.0149'],
    [0.0123, '0.0123'],
    [0.0851, '0.0851'],
    [0.123456, '0.123'],
    [1.23456, '1.23'],
    [12.345, '12.3'],
    [123.456, '123'],
    [1234.5, '1,230'],
    [79534, '79,500'],
    [501, '501'],
    [400000, '400,000'],
    [0.00123, '1.23e-3'],
    [1234567.891, '1.23e6'],
    [0.001, '1e-3'],
    [-0.0851, '-0.0851'],
    [-98765, '-98,800'],
    [0.1 + 0.2, '0.3'],
    [5e-324, '4.94e-324'],
    [1.7976931348623157e308, '1.8e308']
  ];
  for (const [value, text] of cases) assert.equal(formatSignificant(value), text, String(value));
});

test('decade boundaries: the rounded value picks the notation, the mantissa is renormalised', () => {
  // These are not written "1e-2"/"10.0e-3", "1,000,000" or "10.0e5" or worse.
  assert.equal(formatSignificant(0.00996), '9.96e-3');
  assert.equal(formatSignificant(0.009996), '0.01');
  assert.equal(formatSignificant(9999.6), '10,000');
  assert.equal(formatSignificant(9994), '9,990');
  assert.equal(formatSignificant(999400), '999,000');
  assert.equal(formatSignificant(999600), '1e6');
  assert.equal(formatSignificant(0.099996), '0.1');
  assert.equal(formatSignificant(9.9996e-5), '1e-4');
});

test('no value, zero, and the figures asked for', () => {
  for (const missing of [NaN, Infinity, -Infinity, null, undefined]) assert.equal(formatSignificant(missing), '—');
  assert.equal(formatSignificant(0), '0');
  assert.equal(formatSignificant(-0), '0');
  assert.equal(formatSignificant(123456, 6), '123,456');
  assert.equal(formatSignificant(1234567, 7), '1,234,567', 'as many digits as the figures asked for');
  assert.equal(formatSignificant(12345.678, 7), '12,345.68', 'the fraction is never grouped');
  assert.equal(formatSignificant(1234567, 6), '1.23457e6');
  assert.equal(formatSignificant(0.012345678, 6), '0.0123457');
  assert.throws(() => formatSignificant(1, 0), { code: 'significant-figures' });
  assert.throws(() => formatSignificant(1, 18), { code: 'significant-figures' });
});

test('a range bound is written exactly when typed or set by a slider', () => {
  assert.equal(BOUND_FIGURES, 6);
  for (const [bound, text] of [[1500, '1,500'], [1234, '1,234'], [0.012, '0.012'], [0.0135, '0.0135'], [1, '1'], [12345, '12,345'], [99900, '99,900']]) {
    assert.equal(formatBound(bound), text);
  }
  // A filter of 0.012 to 0.014 is not "0.01 – 0.01".
  assert.notEqual(formatBound(0.012), formatBound(0.014));
});

test('axis tick labels tell their ticks apart and agree with the screen', () => {
  assert.deepEqual(tickLabels(niceNumbers(0, 1, 5)), ['0', '0.2', '0.4', '0.6', '0.8', '1']);
  assert.deepEqual(tickLabels(niceNumbers(100, 102, 4)), ['100', '100.5', '101', '101.5', '102']);
  assert.deepEqual(tickLabels(niceNumbers(0, 100000, 5)), ['0', '20,000', '40,000', '60,000', '80,000', '100,000']);
  assert.deepEqual(tickLabels(niceNumbers(0.001, 0.003, 4)), ['1e-3', '1.5e-3', '2e-3', '2.5e-3', '3e-3']);
  assert.equal(tickFigures(101, 0.5), 4);
  assert.equal(tickFigures(1, 0.2), 3);
  for (const labels of [tickLabels(niceNumbers(-3.3, 7.7, 6)), tickLabels(niceNumbers(12000, 12500, 5))]) {
    assert.equal(new Set(labels).size, labels.length, `distinct: ${labels.join(', ')}`);
  }
});

test('cell info writes a cell value to six figures, a count whole', () => {
  assert.equal(formatCellValue(12345), '12,345');
  assert.equal(formatCellValue(1.6094379124341003), '1.60944');
  assert.equal(formatCellValue(0.000123), '1.23e-4');
  assert.equal(formatCellValue(NaN), 'Missing', 'the word the legend and the filters use');
});

test('a number box writes a bound as it is typed: what it shows reads back as that bound', () => {
  // A comma in the box may be read as a decimal comma: "79,534" as 79.534.
  for (const [bound, text] of [[79534, '79534'], [79534.21, '79534.2'], [123456.78, '123457'], [1234567, '1234567'], [-98765.4321, '-98765']]) {
    assert.equal(boundText(bound), text);
    assert.ok(Math.abs(parseBound(text, { min: -1e9, max: 1e9 }) - bound) < 0.5);
  }
});
