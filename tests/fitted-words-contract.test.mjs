/**
 * A line said in more words and in fewer (`ui/components/fitted-words.js`): it says the fullest that has the room, and
 * its width is watched only while there is another form to say.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createFittedWords } from '../assets/js/app/ui/components/fitted-words.js';
import { estimateTextWidth } from '../assets/js/utils/text-measure.js';

const FORMS = ['Finding markers · 40% · ~12 s', 'Finding markers · 40%', 'Markers'];

/** A line `width` px wide, what is written in it, and the watches that stand on it. */
function lineOf(width) {
  const watches = new Set();
  class ResizeObserver {
    constructor(changed) { this.changed = changed; }
    observe() { watches.add(this); }
    disconnect() { watches.delete(this); }
  }
  const element = { clientWidth: width, ownerDocument: { defaultView: { ResizeObserver, getComputedStyle: () => ({ fontFamily: 'sans-serif', fontSize: '10px', fontWeight: '400' }) } } };
  const written = [];
  const words = createFittedWords(element, text => written.push(text));
  return {
    words,
    watches,
    says: () => written.at(-1),
    /** The line is made `next` px wide. */
    resize(next) {
      element.clientWidth = next;
      for (const watch of [...watches]) watch.changed();
    },
  };
}
const widthOf = text => Math.ceil(estimateTextWidth(text, 10));

test('the fullest form that has the room is said, and another once the width has room for more or for less', () => {
  const line = lineOf(widthOf(FORMS[1]));
  line.words.say(FORMS);
  assert.equal(line.says(), FORMS[1]);
  line.resize(widthOf(FORMS[0]));
  assert.equal(line.says(), FORMS[0]);
  line.resize(5);
  assert.equal(line.says(), FORMS[2], 'the shortest where none has the room');
});

test('a line is watched while it has another form to say, by one watch, and by none once it has one form or its panel is gone', () => {
  const line = lineOf(1000);
  line.words.say('Runs on 2,000 cells');
  assert.equal(line.watches.size, 0, 'one form');
  for (const percent of [40, 41, 42]) line.words.say(FORMS.map(form => form.replace('40', String(percent))));
  assert.equal(line.watches.size, 1, 'a run in several forms, said again and again');
  line.words.say('');
  assert.equal(line.watches.size, 0, 'the run has ended, and the line says nothing');
  line.words.say(FORMS);
  line.words.stop();
  assert.equal(line.watches.size, 0, 'the panel is gone');
});
