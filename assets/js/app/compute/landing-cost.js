/**
 * @fileoverview What landing a Compute result costs, by the landings this
 * page made: part of a run's price (`price.js`), and the whole of a recorded
 * step applied again in its place, which the page asks before the engine's
 * code is here.
 *
 * @module app/compute/landing-cost
 */

import { keepSample, SAMPLES_FITTED, sizedMs } from '../../utils/measured-times.js';

/**
 * What landing a result takes before this page landed one, in
 * milliseconds: a time a landing and a time an element it mounts (each a
 * field of the dataset, with what the page draws of it); and, for a result
 * asked to be shown, a time an element it shows (`landing.js`
 * `shownElements`: the embedding the view takes, the column it is colored
 * by, each loaded and drawn), measured (developer doc 40, the price).
 */
export const STATED_LANDING = Object.freeze({ landingMs: 8, elementMs: 0.8, shownElementMs: 12.6 });

/** The landings this page measured of results not shown, most recently, by kind (`landingKindOf`), each `[elements, ms]`. @type {Map<string, Array<[number, number]>>} */
const landed = new Map();
/**
 * The landings this page measured of results shown, most recently, by kind, each `[elements, shown, ms]` (`shown`: the
 * elements it showed). @type {Map<string, Array<[number, number, number]>>}
 */
const landedShown = new Map();

/**
 * What a landing does, by what its elements are (`structures.js`): each
 * structure it lands, and whether a labeling carries the categories of a
 * field it read (`carries`: its colors carried over, which reads its values
 * into the page). Landings of one kind do the same for each element; a
 * labeling whose colors are carried and a column of flags do not.
 *
 * @param {{outputs: ReadonlyArray<{role: string, carries?: string|null}>}} method
 * @param {ReadonlyArray<{role: string, structure: string}>} elements - Its outputs or elements, of one result or of
 *   several alike (a ladder's rungs)
 * @returns {string}
 */
export function landingKindOf(method, elements) {
  const carries = role => method.outputs.some(output => (output.role === role || role.startsWith(`${output.role}.`)) && typeof output.carries === 'string');
  return [...new Set(elements.map(({ role, structure }) => `${structure}${carries(role) ? ' carried' : ''}`))].sort().join(' ');
}

/**
 * A result of `elements` elements, of kind `kind` (`landingKindOf`), landed
 * in `ms` (its mount and what the page did with it), `shown` of them shown
 * (`shownElements`; 0 for a result not asked to be shown).
 */
export function noteLanded(kind, elements, ms, shown = 0) {
  if (shown > 0) {
    if (!(elements >= 0) || !(ms >= 0)) return;
    let samples = landedShown.get(kind);
    if (samples === undefined) landedShown.set(kind, samples = []);
    samples.push([elements, shown, ms]);
    if (samples.length > SAMPLES_FITTED) samples.shift();
  } else {
    let samples = landed.get(kind);
    if (samples === undefined) landed.set(kind, samples = []);
    keepSample(samples, elements, ms);
  }
}

/**
 * What landing a result of kind `kind` (`landingKindOf`) of `elements`
 * elements costs, `shown` of them shown (`shownElements`, for a result
 * asked to be shown; else 0): its mount, by the landings of results of its
 * kind not shown this page measured (`sizedMs`, as stated before any), and
 * a time an element shown, what this page's shown landings of its kind took
 * beyond their mount, an element shown (as stated before any). A landing of
 * another kind says nothing of it: a labeling whose colors are carried
 * reads its values to color them, a column of flags lands as it is. Also
 * what applying a recorded Compute step again in its place costs, its
 * result found under its recipe or mounted to be made on first need, never
 * computed there.
 *
 * @param {string} kind
 * @param {number} elements
 * @param {number} [shown]
 * @returns {number} Milliseconds
 */
export function landingMs(kind, elements, shown = 0) {
  const mounted = count => sizedMs(landed.get(kind) ?? [], count, STATED_LANDING.landingMs, STATED_LANDING.elementMs);
  if (shown === 0) return mounted(elements);
  const samples = landedShown.get(kind) ?? [];
  let shownMs = STATED_LANDING.shownElementMs;
  if (samples.length > 0) {
    shownMs = samples.reduce((sum, [count, each, ms]) => sum + Math.max(0, ms - mounted(count)) / each, 0) / samples.length;
  }
  return mounted(elements) + shown * shownMs;
}

/** Forget the landings measured (tests). */
export function forgetLandings() {
  landed.clear();
  landedShown.clear();
}
