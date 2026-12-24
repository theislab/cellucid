/**
 * The names of a list where there is no room for them whole: what a name
 * shares with the others is what is cut, what tells it apart stays.
 *
 * "Haematopoietic lineage, CD4 T (annotated 2026)" beside
 * "Haematopoietic lineage, CD8 T (annotated 2026)" is "Haemato… CD4 T…",
 * where a cut end would write "Haematopoietic l…" twice.
 *
 * Of each name, the words that tell it apart are the rarest of its words that
 * no other name has together. The others give way first: those that most of
 * the list has, then those another name has, then its first word and its own,
 * and of each the last before the first, so that a name still begins as
 * itself, and one whose words are all its own loses its end, as a name alone
 * does. The words that tell it apart give way last, and only by the letters
 * that no other word of the list differs in.
 *
 * @module utils/short-names
 */

/**
 * A stretch of a name, and whether it is cut: drawn as "…".
 *
 * @typedef {{text: string, cut: boolean}} NamePiece
 */

/**
 * A stretch of a name that gives way as one, and how soon among the others
 * of the name: the higher the sooner, 0 never.
 *
 * @typedef {{text: string, yields: number}} NamePart
 */

/**
 * A word with what stands before it: a number with its decimals, what
 * hyphens join ("CD14-positive"), and the plus or minus that ends a marker
 * ("CD4+ T" is not "CD4- T").
 */
const WORDS = /[^\p{L}\p{N}]*[\p{L}\p{N}]+(?:[-‐‑.,'’](?=[\p{L}\p{N}])[\p{L}\p{N}]+)*(?:\++|[-−]+(?![\p{L}\p{N}]))*/gu;
/** What stands before a word and says nothing of it, unlike "> 0.25" or "(6". */
const LEAD = /^[\s,;:_|·/([{-]+(?=[^\s,;:_|·/([{-])/u;
/** Fewer letters than this say nothing before "…", and take its room: a stretch stays with more, or goes whole. */
const LEAST_LETTERS = 3;
/** What says nothing at the edge of a cut: before "…", and after it. */
const LOOSE_END = /[\s,;:([{_-]+$/u;
const LOOSE_START = /^[,;:.)\]}]+(?=\s)/u;

/** The first digits of a number with decimals, which say nothing cut from the rest. */
const OF_A_DECIMAL = /\p{N}[.,]\p{N}*$/u;

const isDigit = letter => letter >= '0' && letter <= '9';

/** A name as its words; what stands after the last of them goes with it. */
function wordsOf(name) {
  const words = name.match(WORDS) ?? [];
  const rest = name.slice(words.reduce((length, word) => length + word.length, 0));
  if (rest === '') return words;
  return words.length === 0 ? [rest] : [...words.slice(0, -1), words[words.length - 1] + rest];
}

/** How many letters two words begin alike with. */
function alikeLetters(a, b) {
  const most = Math.min(a.length, b.length);
  let at = 0;
  while (at < most && a[at] === b[at]) at++;
  return at;
}

/**
 * The letters that tell each word of a list from the others: from the first
 * in which a word that begins like it differs, to the first in which every
 * other word does; to the end of a number, whose first digits are another
 * number.
 *
 * @param {Iterable<string>} words
 * @returns {Map<string, {from: number, to: number}>}
 */
function tellingLetters(words) {
  const sorted = [...words].sort((a, b) => (a < b ? -1 : 1));
  // With the word before, by place: 0 where they begin too unlike to be told by what follows.
  const alike = sorted.map((word, place) => (place === 0 ? 0 : alikeLetters(sorted[place - 1], word)));
  alike.push(0);
  /** @type {Map<string, {from: number, to: number}>} */
  const telling = new Map();
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    let from = Infinity;
    while (end < sorted.length && alike[end] > LEAST_LETTERS) from = Math.min(from, alike[end++]);
    if (end - start === 1 || OF_A_DECIMAL.test(sorted[start].slice(0, from))) from = 0;
    for (let place = start; place < end; place++) {
      const word = sorted[place];
      let to = Math.min(word.length, Math.max(alike[place], alike[place + 1]) + 1);
      while (to < word.length && isDigit(word[to - 1]) && isDigit(word[to])) to++;
      telling.set(word, { from: Math.min(from, to - 1), to });
    }
    start = end;
  }
  return telling;
}

/**
 * Each name of a list in its parts, which joined are the name.
 *
 * @param {ReadonlyArray<string>} names - The whole list, as read
 * @returns {NamePart[][]} By place
 */
export function nameParts(names) {
  const distinct = [...new Set(names)];
  const words = distinct.map(wordsOf);
  const keys = words.map(list => list.map(word => word.replace(LEAD, '')));
  /** The names that have each word. */
  const having = new Map();
  keys.forEach((list, name) => {
    for (const key of new Set(list)) {
      if (having.has(key)) having.get(key).push(name);
      else having.set(key, [name]);
    }
  });
  const sets = keys.map(list => new Set(list));
  const telling = tellingLetters(having.keys());

  const parts = new Map(distinct.map((name, at) => {
    const list = keys[at];
    const often = list.map(key => having.get(key).length);
    const rarest = list.map((_, place) => place).sort((a, b) => often[a] - often[b] || a - b);
    /** The places of the words that tell the name apart. */
    const own = new Set();
    let alike = distinct.length === 1 ? [] : null;
    for (const place of rarest) {
      if (alike !== null && alike.length === 0) break;
      const left = alike === null ? having.get(list[place]).filter(other => other !== at) : alike.filter(other => sets[other].has(list[place]));
      if (alike === null ? often[place] < distinct.length : left.length < alike.length) own.add(place);
      alike = left;
    }
    // The same words in another order, or joined by other marks: told by the first that is not as in the other.
    for (const other of alike ?? []) {
      if (sets[other].size === sets[at].size) own.add(Math.max(0, words[at].findIndex((word, place) => word !== words[other][place])));
    }
    return [name, partsOf(words[at], often.map((times, place) => (2 * times > distinct.length ? 2 : times > 1 && place > 0 ? 1 : 0)), own, telling, list)];
  }));
  return names.map(name => parts.get(name));
}

/** A name's words as parts, each with its turn to give way; `shared`: whether most of the list has the word (2), or another name one that is not the first (1). */
function partsOf(words, shared, own, telling, keys) {
  // Its first letters stand for a name that is only told by what it has not: "CD4 T" beside "CD4 T memory".
  const first = own.size === 0;
  /** @type {{text: string, turn: number[]|null}[]} */
  const parts = words.flatMap((word, place) => {
    const { from, to } = first ? { from: 0, to: Math.min(LEAST_LETTERS, word.length) } : telling.get(keys[place]);
    if (!(own.has(place) || (first && place === 0))) return [{ text: word, turn: [2, shared[place], place] }];
    const lead = word.length - keys[place].length;
    const [stem, letters] = [from > LEAST_LETTERS ? lead + from : 0, word.length - lead - to > LEAST_LETTERS ? lead + to : word.length];
    return [
      { text: word.slice(0, stem), turn: [0, 0, place] },
      { text: word.slice(stem, letters), turn: null },
      { text: word.slice(letters), turn: [1, 0, place] },
    ].filter(({ text }) => text !== '');
  });
  const order = parts.filter(({ turn }) => turn !== null).sort((a, b) => a.turn[0] - b.turn[0] || a.turn[1] - b.turn[1] || a.turn[2] - b.turn[2]);
  return parts.map(part => ({ text: part.text, yields: order.indexOf(part) + 1 }));
}

/**
 * A name in pieces no wider than a room, those cut drawn as "…"; joined they
 * are the name. One that fits is one piece. Where the room holds less than
 * what tells the name apart, the pieces are wider than it.
 *
 * @param {NamePart[]} parts - Of `nameParts`
 * @param {number} room - In `measure`'s unit
 * @param {(text: string) => number} measure
 * @returns {NamePiece[]}
 */
export function piecesWithin(parts, room, measure) {
  const name = parts.map(({ text }) => text).join('');
  if (measure(name) <= room) return [{ text: name, cut: false }];
  const order = parts.filter(({ yields }) => yields > 0).sort((a, b) => b.yields - a.yields);
  // The least letters that give way: the more, the narrower.
  let [short, enough] = [0, order.reduce((letters, { text }) => letters + text.length, 0)];
  while (enough - short > 1) {
    const middle = (short + enough) >> 1;
    if (measure(drawnName(piecesWithout(parts, order, middle))) <= room) enough = middle;
    else short = middle;
  }
  return piecesWithout(parts, order, enough);
}

/** What a name in pieces is drawn as. @param {ReadonlyArray<NamePiece>} pieces */
export const drawnName = pieces => pieces.map(({ text, cut }) => (cut ? '…' : text)).join('');

/** A name's pieces with so many letters given way, in their order. */
function piecesWithout(parts, order, letters) {
  const kept = new Map();
  for (const part of order) {
    const left = Math.max(0, part.text.length - letters);
    letters = Math.max(0, letters - part.text.length);
    kept.set(part, left < LEAST_LETTERS && left < part.text.length ? 0 : left);
  }
  /** @type {NamePiece[]} */
  const pieces = [];
  const add = (text, cut) => {
    if (text === '') return;
    const last = pieces.at(-1);
    if (last?.cut === cut) last.text += text;
    else pieces.push({ text, cut });
  };
  for (const part of parts) {
    const whole = kept.get(part) ?? part.text.length;
    const after = pieces.at(-1)?.cut === true && whole > 0 ? (part.text.slice(0, whole).match(LOOSE_START)?.[0].length ?? 0) : 0;
    const stays = whole === part.text.length ? whole : part.text.slice(0, whole).replace(LOOSE_END, '').length;
    add(part.text.slice(0, after), true);
    add(part.text.slice(after, stays), false);
    add(part.text.slice(Math.max(after, stays)), true);
  }
  return pieces;
}

/**
 * The names of a list, each within a room: one that fits as it is, the others
 * cut where they are like each other. A name keeps the few letters that tell
 * it apart where the room is less than they take.
 *
 * @param {ReadonlyArray<string>} names - The whole list a reader sees together, as read (no markup)
 * @param {number|ReadonlyArray<number>} room - What each may take, in `measure`'s unit; by place where they differ
 * @param {(text: string) => number} measure
 * @param {(names: ReadonlyArray<string>) => NamePart[][]} [partsFor] - `nameParts`, or the parts it made of this list before
 * @returns {string[]} By place
 */
export function shortNames(names, room, measure, partsFor = nameParts) {
  const roomOf = typeof room === 'number' ? () => room : place => room[place];
  if (names.every((name, place) => measure(name) <= roomOf(place))) return [...names];
  return partsFor(names).map((parts, place) => drawnName(piecesWithin(parts, roomOf(place), measure)));
}
