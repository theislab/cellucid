/**
 * @fileoverview The comparisons a history holds: every result of Marker
 * genes, Differential expression and Enrichment a step of it made, on any
 * branch, so one that is no longer shown (run again since, undone, its
 * window closed) can be compared with one that is.
 *
 * A comparison is named by the step that made its result, the analysis, and
 * its group in the result: `{step, analysis, group}`. That name stays when the
 * group is called otherwise; what the comparison is called follows
 * (`options/followed-names.js`), as every result does. A run made one result.
 * A step with no action of its own (where a history starts from what was
 * shown, or what was changed while it was paused) may hold several, one an
 * analysis, the panel's before a window's.
 *
 * The list is made from the values' shapes (`app/history/value-pool.js`), so
 * it reads no array back from storage; the numbers are read for the
 * results chosen alone (`resultHeld`).
 *
 * @module analysis/compare/held-comparisons
 */

import { heldRecord } from '../../state/domains/analysis.js';
import { pathTo } from '../../history/tree.js';
import { ContractError } from '../../../utils/errors.js';
import { decodeResultWords } from '../shared/analysis-result-codec.js';
import { restoredResultPayload } from '../shared/analysis-result-checks.js';
import { digestsOf, followedBy, resultAsNow } from '../shared/result-names.js';
import { analysisModeNamed } from '../options/analysis-modes.js';
import { COMPARED_ANALYSES } from '../options/compare-options.js';
import { namesLeft, renames } from '../options/followed-names.js';
import { comparisonsSaid, numbersOf, withoutGenes } from './comparison.js';

/** @typedef {{step: string, analysis: string, group: string|null}} ComparisonName - A comparison by the step that made its result */
/** @typedef {ComparisonName & import('./comparison.js').ComparisonSaid & {label: string, code: string}} HeldComparison - `label`: the step's; `code`: what made the numbers (`data/kept/result-code.js`) */

/**
 * The history as this module reads it (`app/history/history.js`).
 * @typedef {{active: any, shapeAt: (step: string, domain: string) => any, valueAt: (step: string, domain: string) => Promise<any>}} ReadHistory
 */

/** @typedef {import('../options/followed-names.js').NamesShown} NamesShown */

/** What was renamed since a step, null where nothing was. @param {ReadHistory} history @param {string} step @param {NamesShown} names - Those of now */
function renamedSince(history, step, names) {
  const [overlays, highlights] = ['field-overlays', 'highlights'].map(domain => history.shapeAt(step, domain));
  return overlays === undefined || highlights === undefined ? null : renames(namesLeft(overlays, highlights), names);
}

/**
 * Each result payload in words, by its shape, and what it says by the names
 * it was asked for: a captured value never changes, so it is read once, and
 * said once for the names of each form that lists it.
 * @type {WeakMap<object, {words: any, said: WeakMap<NamesShown, import('./comparison.js').ComparisonSaid[]>}>}
 */
const readPayloads = new WeakMap();

/** @param {string} analysis @param {{payload: object, provenance: any}} result @param {NamesShown} names @param {() => import('../options/followed-names.js').Renames|null} since */
function saidBy(analysis, { payload, provenance }, names, since) {
  let read = readPayloads.get(payload);
  if (read === undefined) {
    read = { words: decodeResultWords(payload), said: new WeakMap() };
    readPayloads.set(payload, read);
  }
  const { words: result, said } = read;
  const known = said.get(names);
  if (known !== undefined) return known;
  const renamed = since();
  const now = (renamed === null ? null : followedBy((words, say) => comparisonsSaid(analysis, words, say), result, {}, renamed, digestsOf(analysis, { result, provenance })))?.result ?? comparisonsSaid(analysis, result);
  said.set(names, now);
  return now;
}

/** Where a step holds a result it made of `analysis`, in a value or its shape: a run where it ran, any other step wherever one is; undefined: nowhere. */
function recordMade(step, value, analysis) {
  const places = step.type === 'analysis.run' ? [step.params.in ?? 'panel'] : ['panel', ...(value?.windows ?? []).keys()].map(place => (place === 'panel' ? place : place + 1));
  // One left out of a shared session has no payload to read.
  return places.map(place => heldRecord(value, { analysis, in: place })).find(held => held?.result?.payload !== undefined);
}

/** The analyses a step may have made a result of. */
const analysesOf = step => (step.type === 'analysis.run' ? COMPARED_ANALYSES.filter(name => name === step.params.analysis) : step.kind === 'action' ? [] : COMPARED_ANALYSES);

/**
 * Every comparison the history in use holds, the newest step's first, each
 * step's in the order its result has them.
 *
 * @param {ReadHistory} history
 * @param {NamesShown} names - The names of now, which they are said by
 * @returns {HeldComparison[]}
 */
export function comparisonsIn(history, names) {
  if (history.active === null) return [];
  return [...history.active.steps.values()].reverse().flatMap(step => {
    const analyses = analysesOf(step);
    if (analyses.length === 0) return [];
    const shape = history.shapeAt(step.id, 'analysis');
    return analyses.flatMap(analysis => {
      const held = recordMade(step, shape, analysis);
      return held === undefined ? [] : saidBy(analysis, held.result, names, () => renamedSince(history, step.id, names)).map(said => ({ step: step.id, analysis, label: step.label, code: held.result.provenance.code, ...said }));
    });
  });
}

/** @typedef {{step: string, analysis: string, of: 'genes'|'sets', code: string, comparisons: HeldComparison[]}} HeldResult - `code`: what made its numbers */

/**
 * The results the history in use holds, the newest step's first, each with
 * its comparisons (one at least).
 *
 * @param {ReadHistory} history
 * @param {NamesShown} names - The names of now
 * @returns {HeldResult[]}
 */
export function resultsIn(history, names) {
  const results = new Map();
  for (const held of comparisonsIn(history, names)) {
    const { step, analysis, of, code } = held;
    const key = `${step} ${analysis}`;
    if (!results.has(key)) results.set(key, { step, analysis, of, code, comparisons: [] });
    results.get(key).comparisons.push(held);
  }
  return [...results.values()];
}

/**
 * The result of `analysis` shown now in the panel or a window: the one the
 * nearest step before made there. Null where the history holds none.
 *
 * @param {ReadHistory} history
 * @param {{analysis: string, in: 'panel'|number}} place
 * @param {NamesShown} names - The names of now
 * @returns {HeldResult|null}
 */
export function resultShown(history, { analysis, in: place }, names) {
  if (history.active === null) return null;
  const held = resultsIn(history, names).filter(result => result.analysis === analysis);
  for (const step of pathTo(history.active, history.active.headId).reverse()) {
    if (step.type === 'analysis.run' && (step.params.analysis !== analysis || (step.params.in ?? 'panel') !== place)) continue;
    const made = held.find(result => result.step === step.id);
    if (made !== undefined) return made;
  }
  return null;
}

/** A result, with the newest other one of its kind where it is a single comparison, which alone is compared with nothing. @param {HeldResult[]} held @param {HeldResult} result */
export function withAnother(held, result) {
  if (result.comparisons.length > 1) return [result];
  const other = held.find(each => each.of === result.of && each !== result && (each.step !== result.step || each.analysis !== result.analysis));
  return other === undefined ? [result] : [result, other];
}

/**
 * The comparison a name is of, or undefined: its group as its step's result
 * calls it, else as it is called now, which is what an agent reads of a
 * result that is still shown.
 *
 * @template {{step: string, analysis: string, group: string|null, called: string|null}} T
 * @param {ReadonlyArray<T>} comparisons
 * @param {ComparisonName} name
 * @returns {T|undefined}
 */
export function comparisonNamed(comparisons, { step, analysis, group }) {
  const ofResult = comparisons.filter(comparison => comparison.step === step && comparison.analysis === analysis);
  return ofResult.find(comparison => comparison.group === group) ?? ofResult.find(({ called }) => called === group);
}

/** @typedef {{step: string, analysis: string}} ResultName */

/**
 * Why a run now would compare other results than those compared, a sentence,
 * or null: others are chosen, or a newer one is there where the newest is
 * read. One that is gone from the history since changes nothing.
 *
 * @param {ReadonlyArray<ResultName>} compared
 * @param {ReadonlyArray<ResultName>|null} chosen - Null: the newest
 * @param {ReadonlyArray<ResultName>} read - What a run would read
 * @returns {string|null}
 */
export function readsOthers(compared, chosen, read) {
  const keyOf = ({ step, analysis }) => `${step} ${analysis}`;
  const was = new Set(compared.map(keyOf));
  if (chosen === null) return read.length === 0 || was.has(keyOf(read[0])) ? null : 'There is a newer result than those compared.';
  return new Set(chosen.map(keyOf)).size === was.size && chosen.every(name => was.has(keyOf(name))) ? null : 'Other results are chosen than those compared.';
}

/**
 * A result to compare: the numbers of its comparisons, what it was computed
 * on, and what it says of itself, by the names of now.
 *
 * @param {ReadHistory} history
 * @param {{step: string, analysis: string}} name - One `resultsIn` lists
 * @param {NamesShown} names - The names of now
 * @returns {Promise<import('./compared-results.js').ReadResult>}
 */
export async function resultHeld(history, { step, analysis }, names) {
  const made = history.active?.steps.get(step);
  const held = made === undefined ? undefined : recordMade(made, await history.valueAt(step, 'analysis'), analysis);
  if (held === undefined) throw new ContractError('compare-result-gone', `Step ${step} holds no result of ${analysis}`);
  const result = restoredResultPayload(held.result, analysis);
  const groups = comparisonsSaid(analysis, result).map(({ group }) => group);
  const read = { step, analysis, label: made.label, provenance: held.result.provenance, result: withoutGenes(analysis, result), comparisons: numbersOf(analysis, result).map((numbers, at) => ({ group: groups[at], ...numbers })) };
  const renamed = renamedSince(history, step, names);
  return renamed === null ? read : resultAsNow(analysisModeNamed(analysis).options, read, renamed);
}
