/**
 * What a settle that gives up says (`browser/helpers/stillness.mjs`): which
 * reading never came to rest, by name, with its two last values. The control
 * walk and the history's keyboard spec count their agreeing rounds with it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createStillness, elementWords } from './browser/helpers/stillness.mjs';

test('a page stands still for as many rounds as nothing was under way and every fact was as before', () => {
  const stillness = createStillness();
  const facts = { head: 'a', steps: ['a'] };
  assert.equal(stillness.take({ underWay: [], facts }), 0, 'one reading agrees with none');
  assert.equal(stillness.take({ underWay: [], facts: structuredClone(facts) }), 1);
  assert.equal(stillness.take({ underWay: ['the camera'], facts }), 0);
  assert.equal(stillness.take({ underWay: [], facts }), 1);
  assert.equal(stillness.take({ underWay: [], facts }), 2);
  assert.equal(stillness.take({ underWay: [], facts: { ...facts, head: 'b' } }), 0);
  assert.equal(stillness.take({ underWay: [], facts: { head: 'b' } }), 0, 'a fact gone is a change');
});

test('a settle that gives up names what was under way and what changed, with the values where they part', () => {
  const stillness = createStillness();
  const long = 'the same beginning of both values, '.repeat(20);
  for (let round = 0; round < 10; round++) {
    stillness.take({ underWay: round < 9 ? ['#analysis-panel-communication'] : [], facts: { head: 'steady', layout: `${long}${round % 2 === 0 ? 'open' : 'shut'}` } });
  }
  const words = stillness.words();
  for (const part of ['10 rounds', '#analysis-panel-communication', 'layout', 'open', 'shut']) assert.ok(words.includes(part), `${part}: ${words}`);
  assert.ok(!words.includes('steady') && !words.includes('head'), `what stood still is not named: ${words}`);
  assert.ok(words.length < 400, words);
});

test('an element is named by its id, or by its classes inside the nearest one with an id, and says when it is not on the screen', () => {
  const holder = { id: 'panel', localName: 'div', classList: [], getClientRects: () => [{}] };
  holder.closest = () => holder;
  const inner = { id: '', localName: 'div', classList: ['plot'], getClientRects: () => [], closest: () => holder };
  const loose = { id: '', localName: 'p', classList: [], getClientRects: () => [{}], closest: () => null };
  assert.equal(elementWords(holder), '#panel');
  assert.equal(elementWords(inner), '#panel div.plot (not on the screen)');
  assert.equal(elementWords(loose), 'p');
});
