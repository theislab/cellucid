/**
 * A gene listed twice is scored once, never a failure: the editor keeps one
 * of each, and matching resolves each dataset gene once (the score's
 * program refuses a set that still names a gene twice, a programming
 * error, not a user's: `numerics-gene-score.test.mjs`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { parseGeneText } from '../assets/js/data/gene-sets/gene-set-files.js';
import { resolveGenes } from '../assets/js/app/analysis/shared/gene-sets.js';

test('a gene typed twice, or twice by case, is matched once', () => {
  assert.deepEqual(parseGeneText('CD3E, CD8A, CD3E'), ['CD3E', 'CD8A']);
  assert.deepEqual(resolveGenes(['CD3E', 'cd3e', 'CD8A'], ['CD3E', 'CD8A']).resolved, ['CD3E', 'CD8A']);
});
