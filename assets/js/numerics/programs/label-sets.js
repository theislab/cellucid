/**
 * @fileoverview The label of each cell that may be of several types at once
 * (CellTypist's probability match): the types it is said to be of
 * (`linear-model.js` `above`), named by their names joined with `|` in the
 * model's order, and by a name of its own where they are none.
 *
 * A label is a code: a cell of one type has that type's, `0 … types − 1`; a
 * cell of none or of several has `types + k`, `k` its set's place among the
 * others in the order of the first cell of each. Two labels that read the
 * same are one, the one of the smaller code (a type the model calls by the
 * name of no type). Beside the codes stand the labels' places in the order
 * of their names, character by character (their code points), which is how
 * the vote of a cluster tells equal counts apart (`cluster-vote.js`).
 *
 * Inputs: `above` (u32, `aboveWords(types)` a cell), `nameStart` (i32, the
 * types' and one more) and `nameChars` (i32 code points): each type's name
 * and, last, that of no type. Params: `types`. Outputs: `code` (i32, a cell
 * each), `sets` (u32, `aboveWords(types)` a set, by `k`, room for one a
 * cell), `placeOf` (i32, one a label: `types` and room for one a cell).
 * Summary: `cells`, `sets`.
 *
 * @module numerics/programs/label-sets
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { aboveWords } from './linear-model.js';

/** What stands between two types' names in the name of a set. */
export const SET_JOINT = '|';
const JOINT = /** @type {number} */ (SET_JOINT.codePointAt(0));

/** Multiplied into a set's hash a word: the 32-bit golden ratio, odd. */
const HASH_STEP = 0x9e3779b1;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'label-sets': ${words}`);
}

/** The slots of a table that holds a set a cell at most, half of them free: a power of two. */
const slotsFor = cells => 2 ** Math.ceil(Math.log2(Math.max(2, 2 * cells)));

/** How many of the words `[at, at + words)` of `bits` are set, up to two, and the place of the first: `−1` none, `−2` several, else the type. */
function soleOf(bits, at, words) {
  let sole = -1;
  for (let w = 0; w < words; w++) {
    const word = bits[at + w];
    if (word === 0) continue;
    if (sole !== -1 || (word & (word - 1)) !== 0) return -2;
    sole = w * 32 + 31 - Math.clz32(word);
  }
  return sole;
}

/** The type of the set at `sets[base]` after type `after` (−1: its first), or −1 for none left. */
function typeAfter(sets, base, types, after) {
  for (let t = after + 1; t < types; t++) if ((sets[base + (t >>> 5)] >>> (t & 31)) & 1) return t;
  return -1;
}

/** The piece of a name a label starts with: itself, or its set's first type (the last name, that of no type, where it has none). */
function firstPiece({ types, words }, sets, label) {
  if (label < types) return label;
  const first = typeAfter(sets, (label - types) * words, types, -1);
  return first < 0 ? types : first;
}

/** The type a label's name goes on with after its piece `piece`, or −1 where it ends. */
function nextPiece({ types, words }, sets, label, piece) {
  return label < types || piece === types ? -1 : typeAfter(sets, (label - types) * words, types, piece);
}

/**
 * How label `a` stands to label `b` in the order of their names: below 0
 * before it, 0 the same name. Each name is read a character at a time: a
 * type's own, or a set's, its types' in order with the joint between them.
 */
function byName({ S, v }, a, b) {
  const { sets, nameStart, nameChars } = v;
  let pieceA = firstPiece(S, sets, a);
  let pieceB = firstPiece(S, sets, b);
  let atA = nameStart[pieceA];
  let atB = nameStart[pieceB];
  for (;;) {
    let charA = -1;
    let charB = -1;
    if (atA < nameStart[pieceA + 1]) charA = nameChars[atA++];
    else {
      const next = nextPiece(S, sets, a, pieceA);
      if (next >= 0) {
        charA = JOINT;
        pieceA = next;
        atA = nameStart[next];
      }
    }
    if (atB < nameStart[pieceB + 1]) charB = nameChars[atB++];
    else {
      const next = nextPiece(S, sets, b, pieceB);
      if (next >= 0) {
        charB = JOINT;
        pieceB = next;
        atB = nameStart[next];
      }
    }
    if (charA !== charB || charA < 0) return charA - charB;
  }
}

/**
 * `v.ordered[0, labels)`, the labels in the order of their codes, put in the
 * order of their names: runs of twice the length merged at each pass, by way
 * of `v.one`. Of two that read the same the smaller code stays first.
 */
function sortByName(c, labels) {
  const { ordered, one } = c.v;
  for (let run = 1; run < labels; run *= 2) {
    for (let from = 0; from < labels; from += 2 * run) {
      const middle = Math.min(labels, from + run);
      const end = Math.min(labels, from + 2 * run);
      let left = from;
      let right = middle;
      for (let to = from; to < end; to++) {
        const takesLeft = right >= end || (left < middle && byName(c, ordered[left], ordered[right]) <= 0);
        one[to] = takesLeft ? ordered[left++] : ordered[right++];
      }
    }
    for (let at = 0; at < labels; at++) ordered[at] = one[at];
  }
}

export const LABEL_SETS = defineProgram({
  id: 'label-sets',
  wasm: false,

  shape({ types }, lengths) {
    if (!Number.isSafeInteger(types) || types < 1) refuse('label-sets-types', `types is how many types there are, 1 or more, not ${String(types)}.`);
    const words = aboveWords(types);
    if (lengths.above % words !== 0) refuse('label-sets-above-length', `above holds ${formatCountOf(lengths.above, 'word')}, no whole number of cells of ${words}.`);
    if (lengths.nameStart !== types + 2) refuse('label-sets-names', `nameStart holds ${formatCountOf(lengths.nameStart, 'value')}: where each type's name starts, that of no type, and their end (${types + 2}).`);
    const n = lengths.above / words;
    return { n, types, words, chars: lengths.nameChars, slots: slotsFor(n) };
  },

  buffers: S => ({
    above: { type: 'u32', length: S.n * S.words, role: 'input', row: S.words },
    nameStart: { type: 'i32', length: S.types + 2, role: 'input' },
    nameChars: { type: 'i32', length: S.chars, role: 'input' },
    // Which set holds a slot of the table, 1 more than its place; the labels held by a cell, in the order of their names.
    table: { type: 'i32', length: S.slots, role: 'scratch' },
    ordered: { type: 'i32', length: S.types + S.n, role: 'scratch' },
    // A label's code once two that read the same are one; the sort's second array before.
    one: { type: 'i32', length: S.types + S.n, role: 'scratch' },
    code: { type: 'i32', length: S.n, role: 'output' },
    sets: { type: 'u32', length: S.n * S.words, role: 'output' },
    placeOf: { type: 'i32', length: S.types + S.n, role: 'output' },
  }),

  phases: {
    // One unit: the sets are numbered in the cells' order. Answers how many there are.
    label: {
      units: () => 1,
      scratch: ['table', 'ordered', 'one'],
      partial: 1,
      sends: (S, b) => b.code + b.sets + b.placeOf,
      writes: (S, a, u, P, into) => {
        into.write('code', 0, S.n);
        into.write('sets', 0, S.n * S.words);
        into.write('placeOf', 0, S.types + S.n);
      },
      run(c) {
        const { S, v } = c;
        const { types, words } = S;
        const { above, table, ordered, one, code, sets, placeOf } = v;
        table.fill(0, 0, S.slots);
        let held = 0;
        for (let cell = 0; cell < S.n; cell++) {
          const at = cell * words;
          const sole = soleOf(above, at, words);
          if (sole >= 0) {
            code[cell] = sole;
            continue;
          }
          let hash = 0;
          for (let w = 0; w < words; w++) hash = Math.imul(hash ^ above[at + w], HASH_STEP) ^ (hash >>> 15);
          let slot = ((hash ^ (hash >>> 16)) >>> 0) & (S.slots - 1);
          for (;; slot = (slot + 1) & (S.slots - 1)) {
            if (table[slot] === 0) {
              for (let w = 0; w < words; w++) sets[held * words + w] = above[at + w];
              table[slot] = ++held;
              break;
            }
            const base = (table[slot] - 1) * words;
            let same = 0;
            while (same < words && sets[base + same] === above[at + same]) same++;
            if (same === words) break;
          }
          code[cell] = types + table[slot] - 1;
        }
        const labels = types + held;
        for (let label = 0; label < labels; label++) ordered[label] = label;
        sortByName(c, labels);
        for (let place = 0; place < labels; place++) {
          const label = ordered[place];
          placeOf[label] = place;
          one[label] = place > 0 && byName(c, ordered[place - 1], label) === 0 ? one[ordered[place - 1]] : label;
        }
        // The room no set takes: past every label, each a place of its own.
        for (let label = labels; label < types + S.n; label++) placeOf[label] = label;
        for (let cell = 0; cell < S.n; cell++) code[cell] = one[code[cell]];
        c.part[0] = held;
      },
    },
  },

  *plan(S) {
    const [sets] = yield ['label'];
    return { summary: { cells: S.n, sets } };
  },

  work: S => [{ phase: 'label', count: S.n + S.types, calls: 1 }],
  rates: {
    shared: { label: 40 },
    handed: { label: 55 },
  },

  examples: [
    {
      name: 'cells of one type, of several and of none, two words of types, a type called as no type is, names that begin alike',
      params: { types: 40 },
      inputs: rng => ({
        above: Uint32Array.from({ length: 2 * 300 }, (_, at) => (at % 2 === 0 ? [0, 1, 2, 3, 0, 5][rng.below(6)] : [0, 0, 0, 128, 1][rng.below(5)])),
        ...namePoints([...Array.from({ length: 39 }, (_, type) => `T${type % 7 === 3 ? '|' : ''}${type}`), 'none', 'none']),
      }),
    },
    {
      name: 'no cell',
      params: { types: 1 },
      inputs: () => ({ above: new Uint32Array(0), ...namePoints(['a', 'none']) }),
    },
  ],
});

/**
 * Names as the program takes them: every one's code points, and where each
 * starts.
 *
 * @param {ReadonlyArray<string>} names - The types', then that of no type
 * @returns {{nameStart: Int32Array, nameChars: Int32Array}}
 */
export function namePoints(names) {
  const points = names.map(name => Array.from(name, char => /** @type {number} */ (char.codePointAt(0))));
  const nameStart = new Int32Array(names.length + 1);
  points.forEach((own, at) => {
    nameStart[at + 1] = nameStart[at] + own.length;
  });
  return { nameStart, nameChars: Int32Array.from(points.flat()) };
}
