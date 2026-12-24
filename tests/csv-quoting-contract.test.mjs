/**
 * One quoting rule for every CSV the app writes (`operations/csv-export.js`
 * `csvText`): a cell holding a quote, a comma or a line break, `\n` or `\r`,
 * is quoted. The composition and dot plot tables go through it: a copy of
 * their own would leave a `\r` (a label read from a file with Windows line
 * endings) unquoted, so the row would break in two for every CSV reader, and
 * would write a missing value as `NA` where every other CSV writes an empty
 * cell (`toCSVCell`). A text a spreadsheet would run is written as text.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { csvText, toCSVCell } from '../assets/js/app/analysis/operations/csv-export.js';
import { csvCell } from '../assets/js/app/exports/cell-exports.js';
import { sourceFiles } from './helpers/source-files.mjs';

test('a quote, a comma, a line feed or a carriage return makes a quoted cell', () => {
  for (const [text, expected] of [
    ['plain', 'plain'], ['a,b', '"a,b"'], ['say "x"', '"say ""x"""'], ['B\ncell', '"B\ncell"'], ['B\rcell', '"B\rcell"'],
  ]) {
    assert.equal(csvText(text), expected);
    assert.equal(toCSVCell(text), expected);
    assert.equal(csvCell(text), expected);
  }
});

test('a name written as a formula that reaches out is text in a spreadsheet; a number, a sign and any other name stay as they are', () => {
  for (const [text, expected] of [
    ['=HYPERLINK("https://example.org","T cells")', '"\'=HYPERLINK(""https://example.org"",""T cells"")"'],
    ["=cmd|' /C calc'!A0", "'=cmd|' /C calc'!A0"], ['@SUM(A1)', "'@SUM(A1)"], ['+1+SUM(A1)', "'+1+SUM(A1)"], ['\t=SUM(A1)', "'\t=SUM(A1)"],
    // One that begins with an apostrophe already gets another: taking one away gives each back.
    ["'=SUM(A1)", "''=SUM(A1)"],
    ['-1', '-1'], ['+', '+'], ['-', '-'], ['-1.5e3', '-1.5e3'], ['CD4+ (naive)', 'CD4+ (naive)'], ["5' end (a)", "5' end (a)"], ['=x', '=x'],
  ]) {
    assert.equal(csvText(text), expected);
    assert.equal(toCSVCell(text), expected);
  }
  assert.equal(toCSVCell(-2), '-2');
});

test('no module but the CSV writer quotes CSV text itself', () => {
  const quoting = sourceFiles('assets/js')
    .filter(file => /replace\(\/"\/g, '""'\)/.test(readFileSync(file.path, 'utf8')))
    .map(file => file.relative);
  assert.deepEqual(quoting.filter(file => !file.startsWith('dev/')), ['app/analysis/operations/csv-export.js']);
});

test('a missing value is an empty cell in every CSV, never NA', () => {
  assert.equal(toCSVCell(null), '');
  assert.equal(toCSVCell(Number.NaN), '');
  // An endless number is no missing value: base R, readr, data.table and pandas read this word back as it (readr takes a column with "Infinity" for text).
  assert.deepEqual([toCSVCell(Number.POSITIVE_INFINITY), toCSVCell(Number.NEGATIVE_INFINITY)], ['Inf', '-Inf']);
  const writesNa = sourceFiles('assets/js/app')
    .filter(file => /: 'NA'\)|\? 'NA' :|'NA'\s*[,;)]/.test(readFileSync(file.path, 'utf8')))
    .map(file => file.relative);
  assert.deepEqual(writesNa, []);
});
