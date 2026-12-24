/**
 * The real viewer made in Node (`helpers/viewer-in-node.mjs`) puts back every
 * global it installs when its test ends, however many viewers the test made:
 * a test after it runs on the real clock and timers. A global left faked
 * stops every later test that waits on a timer of its own.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';

const REAL = { setTimeout: globalThis.setTimeout, performance: globalThis.performance, document: globalThis.document };

test('a test makes two viewers in Node, one after the other', async t => {
  await viewerInNode(t);
  await viewerInNode(t);
  assert.notEqual(globalThis.setTimeout, REAL.setTimeout, 'the test runs on the viewers\' timers');
});

test('the test after them has the globals the first began with', () => {
  assert.equal(globalThis.setTimeout, REAL.setTimeout);
  assert.equal(globalThis.performance, REAL.performance);
  assert.equal(globalThis.document, REAL.document);
});
