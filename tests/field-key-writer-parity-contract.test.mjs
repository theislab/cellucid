/**
 * The app must accept every field key a file brings, and hold every name it
 * is given to the writers' rule.
 *
 * A field key reaches `data/field-key.js` from two directions. A file brings
 * one, as an obs column or a gene name, which requireField() checks on every
 * overlay and rename path; the field list check (data-loaders.js) accepts it
 * long before those paths run, so a key validateFieldKey() rejects loads fine
 * and then throws the first time the reader touches the field. And a person
 * gives one (rename, user-defined field), which validateNewFieldKey() checks.
 *
 * The second rule is the writers' identity rule, character for character:
 * cellucid-python's _require_field_identities() and cellucid-r's
 * .require_field_identities() require a non-empty string, distinct on its
 * axis, with no leading or trailing whitespace and no character that has no
 * glyph. The first is wider by the white space alone: a file neither writer
 * made may hold it.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { validateFieldKey, validateNewFieldKey } from '../assets/js/data/field-key.js';

// Keys both writers publish without complaint. Each one is a name a real
// dataset carries.
const WRITER_ACCEPTED = [
  'A:B',
  'chr1:1000000-1000500', // an ATAC peak, the reason ':' cannot be banned
  'HLA-DRB1/2',
  'CD8+ T cell',
  'bad id!',
  'CON', // reserved as a filename, but payload names are integer indices
  'trailing.',
  'Épsilon',
  '细胞类型',
  'gene\u200Cname', // U+200C joins real text, so the writers allow it
  'a'.repeat(300), // the writers cap no identifier's length
];

// Keys both writers reject, because the stored value differs from the drawn
// one: a control character, a zero-width character, or edge whitespace; each
// with the code of the rule it breaks.
const WRITER_REJECTED = [
  ['leading space', ' Liver', 'field-name-space'],
  ['trailing space', 'Liver ', 'field-name-space'],
  ['trailing non-breaking space', 'Liver\u00A0', 'field-name-space'],
  ['ideographic space at the end', 'Liver\u3000', 'field-name-space'],
  ['tab inside', 'Li\u0009ver', 'field-name-control-character'],
  ['newline inside', 'Li\u000Aver', 'field-name-control-character'],
  ['C1 control inside', 'Li\u0085ver', 'field-name-control-character'],
  ['delete inside', 'Li\u007Fver', 'field-name-control-character'],
  ['zero width space inside', 'Li\u200Bver', 'field-name-zero-width-character'],
  ['word joiner inside', 'Li\u2060ver', 'field-name-zero-width-character'],
  ['byte order mark inside', 'Li\uFEFFver', 'field-name-zero-width-character'],
];

test('every key the writers publish is accepted', () => {
  for (const key of WRITER_ACCEPTED) {
    for (const validate of [validateFieldKey, validateNewFieldKey]) {
      assert.equal(
        validate(key),
        true,
        `the writers publish ${JSON.stringify(key)} and the app rejected it`,
      );
    }
  }
});

test('a colon is an ordinary character in a field key', () => {
  // The field list check accepts a gene named with a colon; the overlay
  // path must accept it too.
  assert.equal(validateFieldKey('A:B'), true);
});

test('no length cap rejects a name a producer may publish', () => {
  assert.equal(validateFieldKey('g'.repeat(4096)), true);
});

test('every key the writers reject is rejected as a name given, and only its white space is taken from a file', () => {
  for (const [description, key, code] of WRITER_REJECTED) {
    assert.throws(
      () => validateNewFieldKey(key),
      { code },
      `the writers reject ${description} and the app accepted it`,
    );
    if (code === 'field-name-space') assert.equal(validateFieldKey(key), true, `a file may bring a ${description}`);
    else assert.throws(() => validateFieldKey(key), { code });
  }
});

test('a key that is not a non-empty string is rejected', () => {
  for (const key of ['', null, undefined, 0, 1, {}, [], Symbol('k')]) {
    assert.throws(
      () => validateFieldKey(key),
      { code: 'field-name-empty' },
    );
  }
});

test('a rejected key is reported with the code point that caused it', () => {
  assert.throws(
    () => validateFieldKey('Li\u200Bver'),
    { code: 'field-name-zero-width-character' },
  );
  assert.throws(
    () => validateFieldKey('Li\u0007ver'),
    { code: 'field-name-control-character' },
  );
});
