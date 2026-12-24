/**
 * numpy's seeded shuffles (`numerics/numpy-random.js`) and where each of
 * many starts (`programs/shuffle-starts.js`), against numpy itself
 * (`tests/fixtures/annotation/numpy-shuffles.json`, written by
 * `scripts/generate-liana-reference.py`: three shuffles in a row of one
 * generator, by seed and by size, and its state after each).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { GENERATOR_WORDS, WORDS, drawShuffle, seedGenerator, shuffleLabels } from '../assets/js/numerics/numpy-random.js';
import { SHUFFLE_STARTS } from '../assets/js/numerics/programs/shuffle-starts.js';
import { annotationFixture } from './helpers/annotation-data.mjs';

const kernels = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));

/** A generator's words as the fixture writes a state: two 128-bit numbers in hexadecimal, and the half kept. */
const stateOf = words => {
  const hex = from => [3, 2, 1, 0].map(k => words[from + k].toString(16).padStart(8, '0')).join('');
  return { state: hex(0), inc: hex(4), half: words[8] === 1 ? words[9] : null };
};

test('numpy random: every shuffle, and the generator after it, is numpy\'s, and the starts are where each begins', () => {
  const { shuffles } = annotationFixture('numpy-shuffles');
  const words = new Int32Array(WORDS);
  for (const { seed, size, draws, states } of shuffles) {
    const what = `seed ${seed}, ${size} places`;
    const { starts } = runInline(SHUFFLE_STARTS, { params: { n: size, shuffles: draws.length, seed }, inputs: {}, kernels }).outputs;
    const generator = new Uint32Array(GENERATOR_WORDS);
    seedGenerator(seed, generator);
    const drawn = new Int32Array(size);
    draws.forEach((expected, k) => {
      assert.deepEqual(starts.slice(k * GENERATOR_WORDS, (k + 1) * GENERATOR_WORDS), generator, `${what}: where shuffle ${k} starts`);
      drawShuffle(generator, 0, size, drawn, words);
      assert.deepEqual(stateOf(generator), states[k], `${what}: the generator after shuffle ${k}`);
      // The permutation itself: its changes of place, from the last down.
      const places = Int32Array.from({ length: size }, (_, i) => i);
      for (let i = size - 1; i > 0; i--) [places[i], places[drawn[i]]] = [places[drawn[i]], places[i]];
      if (expected.places) assert.deepEqual([...places], expected.places, `${what}: shuffle ${k}`);
      assert.equal(createHash('sha256').update(places).digest('hex'), expected.sha256, `${what}: shuffle ${k}`);
      // Labels put on the shuffled places: the one at j goes to place p[j], those around them untouched.
      const labels = Int32Array.from({ length: size + 2 }, (_, i) => i - 1);
      shuffleLabels(labels, 1, size, drawn);
      assert.ok(places.every((place, j) => labels[place + 1] === j) && labels[0] === -1 && labels[size + 1] === size, `${what}: the labels of shuffle ${k}`);
    });
  }
});

test('numpy random: a seed that is no 32-bit whole number is refused', () => {
  for (const seed of [-1, 1.5, 2 ** 32, null]) assert.throws(() => seedGenerator(seed, new Uint32Array(GENERATOR_WORDS)), { code: 'numpy-random-seed' });
});
