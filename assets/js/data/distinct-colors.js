/**
 * @fileoverview When two colors can be told apart, and the color a new or
 * inherited category takes so that it can be: one rule for every place the
 * app gives a category or a highlight page a color of its own choosing.
 *
 * Distance is Euclidean in OKLab (Ottosson 2020), a perceptually uniform
 * space: equal distances look about equally different across hues and
 * lightness, which RGB distances do not (gold and orange are far apart in
 * RGB, close to the eye). Two colors closer than
 * `MIN_DISTINCT_COLOR_DISTANCE` are taken for one. The threshold is 0.08,
 * measured on the colors the app has: an inherited amber (#ECB100) and a
 * bright orange (#FF9900) are 0.063 apart, the default highlight pages' red and rose
 * (#dc2626, #e11d48) 0.039, purple and violet 0.044, green and lime 0.057;
 * red and orange pages (#dc2626, #ea580c), which read as two, are 0.087
 * apart, and the ten colors of Scanpy's default palette (Matplotlib's tab10,
 * the palette most files carry) at least 0.131, so a field colored by it
 * keeps every color.
 *
 * Where it applies (each says why in its own module):
 * - a grouped field's groups inherit their first category's color only when
 *   it stays apart from the colors kept and given before
 *   (`categorical-ops.js` `carryCategoryStateThroughGroup`);
 * - a category a field gains (Unassigned after a deletion, a label a
 *   relabel adds), in the palette chosen for the field if any, and a field
 *   made from highlight pages' categories beyond its pages
 *   (`category-state.js` `carriedCategoryState`,
 *   `user-defined-fields.js` `pageFieldPalette`, `overlay-internals.js`);
 * - a computed labeling's categories beside those it carries of the field it
 *   refined, in the palette chosen for that field if any
 *   (`app/compute/carried-colors.js`);
 * - a new highlight page (`highlight-manager.js`).
 *
 * A batch of choices, each beside the ones before it (`fillDistinctColors`,
 * `settleDistinctCategoryColors`), converts each color to OKLab once and
 * compares each candidate with each taken color once: a refinement landing
 * at full size gives its new categories within a frame.
 *
 * It does not apply to a file's categories opening in Cellucid's category
 * sequence by their place (`palettes.js` `getCategoryColor`): a category's
 * color there must not depend on which others were found first, so a share
 * of the cells and all of them show it alike. Nor does it change a color a
 * person or a file chose: those stay, and the colors given are kept apart
 * from them.
 *
 * @module data/distinct-colors
 */

import { cbrt, pow } from '../numerics/det-math.js';
import { getCategoryColor, getCategoryColorSeedCount } from './palettes.js';

/** OKLab distance below which two colors are taken for one. */
export const MIN_DISTINCT_COLOR_DISTANCE = 0.08;

const toLinear = channel => (channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4));

/**
 * An sRGB color (channels from 0 to 1) in OKLab: two colors' distance is the
 * Euclidean distance of theirs.
 *
 * @param {ArrayLike<number>} rgb
 * @returns {[number, number, number]} L, a, b
 */
export function oklabOf(rgb) {
  const r = toLinear(rgb[0]);
  const g = toLinear(rgb[1]);
  const b = toLinear(rgb[2]);
  const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = cbrt(0.2119034982 * r + 0.6806995289 * g + 0.1073969729 * b);
  const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ];
}

/** The Euclidean distance of two OKLab colors. */
function labDistance(a, b) {
  // Colour differences are bounded, so the sum of squares neither
  // overflows nor underflows where hypot would rescale.
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

/** The distance from `lab` to the nearest of `labs` (Infinity for none). */
function nearest(lab, labs) {
  let closest = Infinity;
  for (const other of labs) closest = Math.min(closest, labDistance(lab, other));
  return closest;
}

/**
 * The colors in use and a sequence's candidates beside them, for a batch of
 * choices each beside the ones before it (`distinctColor`). Every color is
 * converted to OKLab once, and each candidate keeps its distance to the
 * nearest taken color with how many taken colors that covers: colors are
 * only ever added, so a candidate's nearest distance only falls, and a later
 * choice compares it with the colors added since. A batch of n choices
 * beside t colors thus compares each candidate with each color at most once,
 * where choosing afresh compared up to n · (designed + 2t) candidates with
 * every color.
 */
class DistinctChooser {
  /**
   * @param {Iterable<ArrayLike<number>>} taken - Colors in use, channels 0 to 1
   * @param {(index: number) => ArrayLike<number>} sequence
   * @param {number} designed - How many of `sequence`'s colors are designed
   */
  constructor(taken, sequence, designed) {
    /** @type {Array<[number, number, number]>} */
    this.labs = Array.from(taken, oklabOf);
    this.sequence = sequence;
    this.designed = designed;
    /** @type {Array<[number, number, number]>} By candidate: its OKLab. */
    this.candidateLabs = [];
    /** @type {number[]} By candidate: its distance to the nearest of the first `scanned` taken colors. */
    this.closest = [];
    /** @type {number[]} */
    this.scanned = [];
  }

  /**
   * Candidate `index`'s distance to the nearest taken color, or, once that
   * falls to `floor` or under, the distance found then (the scan resumes
   * there on a later call).
   *
   * @param {number} index
   * @param {number} [floor]
   */
  candidateDistance(index, floor = -Infinity) {
    const lab = (this.candidateLabs[index] ??= oklabOf(this.sequence(index)));
    let closest = this.closest[index] ?? Infinity;
    let scanned = this.scanned[index] ?? 0;
    for (; scanned < this.labs.length && closest > floor; scanned++) closest = Math.min(closest, labDistance(lab, this.labs[scanned]));
    this.closest[index] = closest;
    this.scanned[index] = scanned;
    return closest;
  }

  /** A fresh copy of candidate `index`, taken. */
  take(index) {
    const color = this.sequence(index);
    this.labs.push(this.candidateLabs[index]);
    return /** @type {[number, number, number]} */ ([color[0], color[1], color[2]]);
  }

  /**
   * `preferred` when it can be told apart from every taken color, else the
   * sequence's choice (`distinctColor`); taken.
   *
   * @param {ArrayLike<number>|null} preferred
   * @returns {[number, number, number]}
   */
  choose(preferred) {
    if (preferred !== null) {
      const lab = oklabOf(preferred);
      if (nearest(lab, this.labs) >= MIN_DISTINCT_COLOR_DISTANCE) {
        this.labs.push(lab);
        return [preferred[0], preferred[1], preferred[2]];
      }
    }
    return this.fromSequence();
  }

  /**
   * The sequence's color of `place` when it can be told apart from every
   * taken color, else the sequence's choice; taken.
   *
   * @param {number} place
   * @returns {[number, number, number]}
   */
  chooseAt(place) {
    return this.candidateDistance(place) >= MIN_DISTINCT_COLOR_DISTANCE ? this.take(place) : this.fromSequence();
  }

  /** The first candidate told apart from every taken color, else the farthest; taken. */
  fromSequence() {
    const count = this.designed + 2 * this.labs.length + 2;
    let best = 0;
    let bestDistance = -1;
    for (let index = 0; index < count; index++) {
      // A candidate as near as the best so far to some taken color can be
      // neither told apart nor the farthest: its scan stops there.
      const distance = this.candidateDistance(index, bestDistance);
      if (distance >= MIN_DISTINCT_COLOR_DISTANCE) return this.take(index);
      if (distance > bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    return this.take(best);
  }
}

/**
 * The color a category (or page) takes beside `taken`: `preferred` (the one
 * it inherits, or the palette's of its place) when it can be told apart from
 * every taken color, else the first color of `sequence` that can, in the
 * sequence's order. The sequence is searched through its designed colors and
 * as many of the colors after them as there are taken ones and more; when
 * none of those can be told apart (more colors than the eye separates), the
 * one farthest from the taken colors. A fresh `[r, g, b]` the caller owns.
 * A batch of choices, each beside the ones before it, is
 * `fillDistinctColors` or `settleDistinctCategoryColors`, which compare each
 * color with each candidate once for the whole batch.
 *
 * @param {ReadonlyArray<ArrayLike<number>>} taken - Colors in use, channels 0 to 1
 * @param {ArrayLike<number>|null} preferred
 * @param {(index: number) => ArrayLike<number>} [sequence] - Cellucid's category colors by default
 * @param {number} [designed] - How many of `sequence`'s colors are designed (searched first)
 * @returns {[number, number, number]}
 */
export function distinctColor(taken, preferred, sequence = getCategoryColor, designed = getCategoryColorSeedCount()) {
  return new DistinctChooser(taken, sequence, designed).choose(preferred);
}

/**
 * Colors for categories in order, some given: each given color stays, and
 * each missing one (null) takes, in order, its place's color in `sequence`
 * (Cellucid's category sequence unless a palette was chosen) when that can
 * be told apart from every given color and the ones taken before it, else
 * `distinctColor`'s. A category's color thus depends only on the given
 * colors and the categories before it.
 *
 * @param {ReadonlyArray<[number, number, number]|null>} given - Channels 0 to 1, a category each
 * @param {(index: number) => ArrayLike<number>} [sequence]
 * @param {number} [designed] - How many of `sequence`'s colors are designed (searched first)
 * @returns {Array<[number, number, number]>}
 */
export function fillDistinctColors(given, sequence = getCategoryColor, designed = getCategoryColorSeedCount()) {
  const chooser = new DistinctChooser(given.filter(color => color !== null), sequence, designed);
  return given.map((color, place) => (color !== null ? color : chooser.chooseAt(place)));
}

/**
 * Give every category `settle(index)` marks a color that can be told apart
 * from the others, in place: the categories it does not mark keep theirs
 * (a person's or a file's choice); each marked one, in index order, keeps
 * its color when it can be told apart from the kept ones and the marked ones
 * before it, else takes `distinctColor`'s from `sequence` (the palette the
 * field is drawn in: `category-state.js` `carriedCategoryState`).
 *
 * @param {Uint8Array} colors - RGB bytes, three a category
 * @param {(index: number) => boolean} settle
 * @param {(index: number) => ArrayLike<number>} [sequence]
 * @param {number} [designed] - How many of `sequence`'s colors are designed (searched first)
 * @returns {Uint8Array} `colors`
 */
export function settleDistinctCategoryColors(colors, settle, sequence = getCategoryColor, designed = getCategoryColorSeedCount()) {
  const count = colors.length / 3;
  const rgbAt = index => [colors[index * 3] / 255, colors[index * 3 + 1] / 255, colors[index * 3 + 2] / 255];
  const kept = [];
  const settled = [];
  for (let index = 0; index < count; index++) {
    if (settle(index)) settled.push(index);
    else kept.push(rgbAt(index));
  }
  const chooser = new DistinctChooser(kept, sequence, designed);
  for (const index of settled) {
    const color = chooser.choose(rgbAt(index));
    colors[index * 3] = Math.round(color[0] * 255);
    colors[index * 3 + 1] = Math.round(color[1] * 255);
    colors[index * 3 + 2] = Math.round(color[2] * 255);
  }
  return colors;
}
