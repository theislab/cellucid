/**
 * The box of a text in Cellucid's Plotly (`scripts/plotly-patches/text-box.mjs`,
 * which the build applies to the pinned upstream bundle): it is the cells the
 * letters are drawn in, whatever rectangle the browser gives for the element,
 * alone and in a group with other marks, turned or not; what holds no letter
 * keeps its rectangle.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { BOX, TEXT_BOX, UPSTREAM_BOX } from '../scripts/plotly-patches/text-box.mjs';

/** A letter is this wide, reaches this far over its line and this deep under it; the rectangle a browser gives reaches `PAD` further. */
const [LETTER, OVER, UNDER, PAD] = [6, 9, 3, 3];
/** Where Plotly's tester stands in the window, and its reference point with it. */
const TESTER = { x: -10000, y: -10000 };

class Matrix {
  constructor(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) { Object.assign(this, { a, b, c, d, e, f }); }

  multiply({ a, b, c, d, e, f }) {
    return new Matrix(this.a * a + this.c * b, this.b * a + this.d * b, this.a * c + this.c * d, this.b * c + this.d * d, this.a * e + this.c * f + this.e, this.b * e + this.d * f + this.f);
  }

  inverse() { return new Matrix(this.a, this.b, this.c, this.d, -this.e, -this.f); }
}
const WINDOW = new Matrix(1, 0, 0, 1, TESTER.x, TESTER.y);
const point = { getScreenCTM: () => WINDOW, getBoundingClientRect: () => ({ left: TESTER.x, top: TESTER.y }) };

const rectangle = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

/** A line of letters from `x`, `y` on, `order` their places on it; `asked` counts the letters asked for. */
function line(words, { x = 0, y = 0, turned = false, order = null, tspans = false } = {}) {
  const text = {
    nodeName: 'text', textContent: words, firstElementChild: tspans ? {} : null, asked: 0,
    getNumberOfChars: () => words.length,
    getScreenCTM: () => WINDOW.multiply(turned ? new Matrix(0, -1, 1, 0, x, y) : new Matrix(1, 0, 0, 1, x, y)),
    getExtentOfChar(index) { text.asked += 1; return { x: (order?.[index] ?? index) * LETTER, y: -OVER, width: LETTER, height: OVER + UNDER }; },
    getBoundingClientRect: () => rectangle(TESTER.x + x - PAD, TESTER.y + y - OVER - PAD, TESTER.x + x + words.length * LETTER + PAD, TESTER.y + y + UNDER + PAD),
  };
  return text;
}
const mark = (left, top, right, bottom) => ({ nodeName: 'rect', firstElementChild: null, getBoundingClientRect: () => rectangle(TESTER.x + left, TESTER.y + top, TESTER.x + right, TESTER.y + bottom) });
const group = (texts, marks) => ({ nodeName: 'g', querySelectorAll: which => (which === 'text' ? texts : marks) });

/** The box one of the two codes of `Drawing.bBox` gives of an element in the tester; both take it out of there again. */
function boxBy(code, element) {
  const removed = [];
  const scope = { o: element, e: false, s: { removeChild: child => removed.push(child) }, x: { testref: { node: () => point } } };
  const box = new Function(...Object.keys(scope), `${TEXT_BOX}${code}return g;`)(...Object.values(scope));
  assert.deepEqual(removed, [element]);
  return box;
}

test('a text\'s box ends with its letters, where the browser\'s rectangle reaches past them', () => {
  assert.deepEqual(boxBy(BOX, line('100%')), rectangle(0, -OVER, 4 * LETTER, UNDER));
  assert.deepEqual(boxBy(UPSTREAM_BOX, line('100%')), rectangle(-PAD, -OVER - PAD, 4 * LETTER + PAD, UNDER + PAD), 'upstream placed a note by the rectangle');
  assert.deepEqual(boxBy(BOX, line('1', { x: 5, y: 7 })), rectangle(5, 7 - OVER, 5 + LETTER, 7 + UNDER));
});

test('a line written one way is told by its first letter and its last; a line in part from right to left, or marked up, by every one', () => {
  const name = line('Dendritic cells');
  assert.equal(boxBy(BOX, name).width, 15 * LETTER);
  assert.equal(name.asked, 2);
  // "ab" and two letters of Hebrew between it and its end: the last letter written is not the last on the line.
  const mixed = line('ab\u05d0\u05d1', { order: [0, 1, 3, 2] });
  assert.equal(boxBy(BOX, mixed).width, 4 * LETTER);
  assert.equal(mixed.asked, 4);
  const marked = line('CD4+', { tspans: true });
  assert.equal(boxBy(BOX, marked).width, 4 * LETTER);
  assert.equal(marked.asked, 4);
});

test('a group\'s box is around its texts\' letters, turned as they are, and its other marks', () => {
  assert.deepEqual(boxBy(BOX, group([line('Ins1', { x: 10, y: 40, turned: true })], [])), rectangle(10 - OVER, 40 - 4 * LETTER, 10 + UNDER, 40));
  assert.deepEqual(boxBy(BOX, group([line('20%', { x: 30 })], [mark(0, -4, 8, 4), mark(5, 5, 5, 5)])), rectangle(0, -OVER, 30 + 3 * LETTER, 4), 'a mark of no size counts for nothing');
});

test('what holds no letter keeps the browser\'s rectangle', () => {
  for (const element of [line(''), { ...group([line('')], []), getBoundingClientRect: line('').getBoundingClientRect }]) {
    assert.deepEqual(boxBy(BOX, element), boxBy(UPSTREAM_BOX, element));
  }
});
