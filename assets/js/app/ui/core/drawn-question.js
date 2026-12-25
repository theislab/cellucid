/**
 * @fileoverview Whether the press that answers a question was made on it.
 *
 * A page that is busy for a moment hears of a press late, and gives it to
 * what stands under the pointer by then. Where questions come one after
 * another in one place (the apps that ask to connect, an agent's questions),
 * a press made on the last one would allow the next, which nobody has read.
 * So a question is answered only by a press that began once it was drawn
 * where it stands: a button or a finger that was down before, or a key, and is
 * let go over the question answers nothing, though the click it makes is a new
 * one. A press on a question that stayed in its place always answers it,
 * whatever came beside it. Enter and Space pressed twice are two presses, which
 * no browser counts as one: a question that may take the place of another opens
 * on its words, not on an answer, and the second goes nowhere.
 * The second click of a double click is another matter, dropped before any
 * handler hears it (`press-guard.js`, `data-single-press`).
 *
 * @module ui/core/drawn-question
 */

/** When the press on its way began, by its own time: a pointer's and a key's. Null while there is none. @typedef {{pointer: number|null, key: number|null}} Presses */

/** The presses on their way in each window. @type {WeakMap<Window, Presses>} */
const windows = new WeakMap();

const clickedBy = click => (click.detail === 0 ? 'key' : 'pointer');

/** The presses on their way in `view`, followed from the first question asked there on. */
function pressesOf(view) {
  const known = windows.get(view);
  if (known !== undefined) return known;
  /** @type {Presses} */
  const own = { pointer: null, key: null };
  windows.set(view, own);
  const presses = event => event.key === 'Enter' || event.key === ' ';
  // A press is over once its click was heard, and that of a key let go comes in the same task as its `keyup`.
  const ends = by => {
    const began = own[by];
    view.setTimeout(() => { if (own[by] === began) own[by] = null; });
  };
  const hear = (type, listener) => view.addEventListener(type, listener, { capture: true });
  hear('pointerdown', event => { if (event.button === 0) own.pointer = event.timeStamp; });
  hear('pointercancel', () => ends('pointer'));
  hear('keydown', event => { if (presses(event) && !event.repeat) own.key = event.timeStamp; });
  hear('keyup', event => { if (presses(event)) ends('key'); });
  hear('click', event => ends(clickedBy(event)));
  return own;
}

/**
 * @param {Window & typeof globalThis} view - The questions' window
 */
export function createDrawnQuestions(view) {
  const presses = pressesOf(view);
  /** Since when each question stands where it does: `Infinity` until the frame that draws it there. @type {WeakMap<Element, {x: number, y: number, since: number}>} */
  const places = new WeakMap();

  /** @param {Element} question */
  function asks(question) {
    const { x, y } = question.getBoundingClientRect();
    const place = { x, y, since: Infinity };
    places.set(question, place);
    view.requestAnimationFrame(() => { place.since = view.performance.now(); });
  }

  /** When the press that made `click` began; a click of no press (a screen reader's, a program's) carries its own time. */
  const beganAt = click => Math.min(presses[clickedBy(click)] ?? Infinity, click.timeStamp);

  return {
    /** `question` is asked now: call once it is on the page. */
    asks,
    /** One came or went beside `questions`: those that stand elsewhere for it stand there from now on. @param {Iterable<Element>} questions */
    placed(questions) {
      for (const question of questions) {
        const { x, y } = question.getBoundingClientRect();
        const place = places.get(question);
        if (place === undefined || place.x !== x || place.y !== y) asks(question);
      }
    },
    /** Whether the press behind `event`, a click, was made on `question`. @param {UIEvent} event @param {Element} question @returns {boolean} */
    answeredBy(event, question) {
      const place = places.get(question);
      return place !== undefined && beganAt(event) >= place.since;
    },
  };
}
