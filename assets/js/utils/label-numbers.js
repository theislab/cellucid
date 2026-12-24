/**
 * @fileoverview The numbers people write in labels and tables: `82` in
 * "82-year-old stage", `7.5` in "7,5", and which of a column's labels say
 * one in the same words.
 *
 * **A wording** is a label with one of its numbers taken out, `#` in its
 * place: "82-year-old stage" is `#-year-old stage`. Only labels of one
 * wording are numbers of one kind. "8-month-old stage" beside weeks, and
 * "Carnegie stage 13" beside weeks after fertilization, are other wordings,
 * so they are never read as 8 and 13 of the unit the others have. A plural
 * is no other wording ("1 day", "3 days"), nor is an ordinal ("21st week",
 * "24th week").
 *
 * **A comma** is a decimal point where it can be nothing else ("63,5",
 * "0,125"). Before three digits it may part thousands as well ("1,250"):
 * such a text is no number until something else settles it. In a table a
 * point may part thousands too ("1.250"), as German writes them.
 *
 * Pure.
 *
 * @module utils/label-numbers
 */

/** What stands for the number in a wording. */
export const NUMBER_PLACE = '#';

const NUMBER = String.raw`\d+(?:[.,]\d+)?(?:[eE][+-]?\d+(?![\p{L}\d]))?`;
/** A number as a label writes it: a minus only where no word or number ends before it ("day -3", never "donor-3"). */
const NUMBER_IN_LABEL = new RegExp(String.raw`(?:(?<![^\s(\[])[-\u2212])?(?<![\d.,])${NUMBER}(?![.,]?\d)`, 'gu');
const WHOLE_NUMBER = new RegExp(String.raw`^[+\-\u2212]?(?:${NUMBER}|\.\d+)$`, 'u');
/** Digits parted by threes, and what follows the other mark: "1,250", "1,250,000", "1.250,5". */
const IN_THREES = /^[+\-\u2212]?[1-9]\d{0,2}([.,])\d{3}((?:\1\d{3})*)(?:(?!\1)([.,])\d+)?$/;
/** The word after the number, where its plural `s` parts no wording: of three letters at least ("ms" is no plural of "m"). */
const PLURAL = new RegExp(String.raw`(${NUMBER_PLACE}[\s-]?\p{L}{3,}?)s(?!\p{L})`, 'u');
/** What an English ordinal ends in ("21st", "22nd", "23rd", "24th"). */
const ORDINAL = new RegExp(String.raw`${NUMBER_PLACE}(?:st|nd|rd|th)(?!\p{L})`, 'u');

const otherMark = mark => (mark === '.' ? ',' : '.');

/**
 * Which mark stands before the decimals of a number, by its digits alone.
 *
 * @param {string} text
 * @returns {'.'|','|'either'|null} `either`: three digits after its one mark ("1,250"); null: no mark, or no number
 */
export function decimalMarkOf(text) {
  const trimmed = text.trim();
  const threes = trimmed.match(IN_THREES);
  if (threes !== null) return threes[3] ?? (threes[2] === '' ? 'either' : otherMark(threes[1]));
  return WHOLE_NUMBER.test(trimmed) ? trimmed.match(/[.,]/)?.[0] ?? null : null;
}

/**
 * The number a text is, with a point or a comma before its decimals.
 *
 * @param {string} text
 * @param {{decimal?: '.'|','|null}} [options] - `decimal`: the mark before the decimals of a text that may be read either way;
 *   null: a point is, a comma leaves it no number
 * @returns {number} NaN for any other text
 */
export function numberOfText(text, { decimal = null } = {}) {
  const trimmed = text.trim();
  const own = decimalMarkOf(trimmed);
  if (own === null && !WHOLE_NUMBER.test(trimmed)) return NaN;
  const mark = own === 'either' ? decimal ?? (trimmed.includes('.') ? '.' : null) : own ?? '.';
  if (mark === null) return NaN;
  const number = Number(trimmed.replace('−', '-').replaceAll(otherMark(mark), '').replace(mark, '.'));
  return Number.isFinite(number) ? number : NaN;
}

/** One wording for a number of one and of several ("# day", "# days"), and for every ordinal ("#st week", "#th week"). */
const sameWords = wording => wording.replace(ORDINAL, `${NUMBER_PLACE}th`).replace(PLURAL, '$1');

/**
 * The wordings a label has, one a number in it, each with that number.
 *
 * @param {string} label
 * @returns {Array<{wording: string, number: number}>}
 */
function wordingsOf(label) {
  const text = label.trim();
  return [...text.matchAll(NUMBER_IN_LABEL)].flatMap(match => {
    const number = numberOfText(match[0]);
    return Number.isNaN(number) ? [] : [{ wording: `${text.slice(0, match.index)}${NUMBER_PLACE}${text.slice(match.index + match[0].length)}`, number }];
  });
}

/**
 * The wordings that several labels share, the one of most labels first (of
 * as many, the first met): each with how many labels say a number in it.
 * A wording whose labels all say one number tells nothing apart, and is left
 * out.
 *
 * @param {ReadonlyArray<string>} labels
 * @returns {Array<{wording: string, labels: number}>}
 */
export function numberWordings(labels) {
  /** @type {Map<string, {written: Map<string, number>, numbers: Set<number>, labels: number}>} */
  const found = new Map();
  for (const label of labels) {
    for (const { wording, number } of wordingsOf(label)) {
      const key = sameWords(wording);
      if (!found.has(key)) found.set(key, { written: new Map(), numbers: new Set(), labels: 0 });
      const entry = found.get(key);
      entry.written.set(wording, (entry.written.get(wording) ?? 0) + 1);
      entry.numbers.add(number);
      entry.labels++;
    }
  }
  return [...found.values()]
    .filter(({ numbers }) => numbers.size > 1)
    // As most of its labels write it.
    .map(({ written, labels: count }) => ({ wording: [...written].reduce((most, each) => (each[1] > most[1] ? each : most))[0], labels: count }))
    .sort((left, right) => right.labels - left.labels);
}

/**
 * The number each label says in `wording`; NaN for a label of other words.
 *
 * @param {ReadonlyArray<string>} labels
 * @param {string} wording - A label with `#` where its number stands
 * @returns {number[]}
 */
export function numbersInWording(labels, wording) {
  const asked = sameWords(wording.trim());
  return labels.map(label => wordingsOf(label).find(found => sameWords(found.wording) === asked)?.number ?? NaN);
}
