/**
 * Min annotators is bounded only by what the contract carries (a JSON safe
 * integer): an author's 100 stays 100 (the panel does not clamp a value
 * to 50 and republish it), and input the field cannot mean keeps the value
 * in force instead of rewriting it. The author's input reads through this
 * rule, walked where a person types into it
 * (`browser/ui-keyboard-lifecycle.spec.mjs`, "the signed-in community panel names its legend…").
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { minAnnotatorsFromInput } from '../assets/js/app/ui/modules/community-annotation/consensus-math.js';

test('any non-negative safe integer is kept exactly', () => {
  assert.equal(minAnnotatorsFromInput('0', 7), 0);
  assert.equal(minAnnotatorsFromInput('100', 7), 100);
  assert.equal(minAnnotatorsFromInput(' 51 ', 7), 51);
  assert.equal(minAnnotatorsFromInput(String(Number.MAX_SAFE_INTEGER), 7), Number.MAX_SAFE_INTEGER);
});

test('input that is not a count keeps the value in force', () => {
  for (const raw of ['', '-1', '2.5', '1e3', 'abc', String(Number.MAX_SAFE_INTEGER + 1), '99999999999999999999']) {
    assert.equal(minAnnotatorsFromInput(raw, 100), 100, raw);
  }
});
