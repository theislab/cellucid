/**
 * @fileoverview The computed results of the dataset shown, as a list a
 * person and an agent read: each result by its name, with the state it is
 * in and why.
 *
 * A result is **named** by an element it presents, as the page calls it
 * (`computed-value.js` `pageKey`: `obs/leiden`, a modality's
 * `obs/rna:total_counts` or `rna:var/highly_variable`); its row's own name
 * is the element that lands (a neighbors result is its connectivities, the
 * neighbor graph). Its **state** is one
 * word:
 *
 * - `not-made`: its values are not in this browser (never computed here,
 *   removed for room, written by other code, found damaged); they are
 *   computed when first read.
 * - `values-changed`: other code made it again and its values are not the
 *   ones the state names (an element's digest differs).
 * - `out-of-date`: an input its step recorded changed since (the history's
 *   staleness, joined by the results the step's outcome names,
 *   `resultsMadeBy`: a ladder's step by every rung), with the history's
 *   sentences as the reasons.
 * - `input-changed`: a result it was computed from, directly or through
 *   another, is in one of the last two states.
 * - `ready`: none of these.
 *
 * Nothing here reads an array or hashes a value: a row is made from the
 * `computed` value, what the reader said at the last mount and the
 * history's stale steps, so the list can be asked for on every change.
 *
 * @module app/compute/results
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { staleReasons } from '../history/provenance.js';
import { dependantsOf, elementKey, indexOf, pageKey, resultsMadeBy } from './computed-value.js';
import { resultMethodOf } from './methods/index.js';
import { STRUCTURES, namingElement } from './structures.js';

/** The states a result is in (the action catalog's enum of `compute.list`'s `state`). */
export const STATES = Object.freeze({ ready: 'ready', notMade: 'not-made', outOfDate: 'out-of-date', valuesChanged: 'values-changed', inputChanged: 'input-changed' });

/**
 * The codes of a refusal over whether a result's values are in this
 * browser: not (`analysis.picture` of a diagnostic, its state's word), or
 * already (`compute.make`).
 */
export const VALUES_REFUSALS = Object.freeze({ notMade: STATES.notMade, alreadyMade: 'already-made' });

/**
 * The name of a result: the element it is named by (`structures.js` `namingElement`), as the page calls it.
 *
 * @param {{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null, structure: string}>}} result
 */
export const resultName = result => pageKey(namingElement(result.elements));

/**
 * @param {{
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   getHistory: () => (object|null),
 * }} owners - `getHistory()`: the history of the dataset shown, or null before one records
 */
export function createResultReads({ computed, getHistory }) {
  /**
   * The stale entries of the history by the result each step made; `withheld`: for an agent while the dataset is set
   * to names and summaries only, the steps they quote as the data guard lets them out (`history.js` `stale`).
   */
  function staleByResult(withheld) {
    const history = getHistory();
    /** @type {Map<string, string[]>} */
    const out = new Map();
    if (history === null || typeof history.stale !== 'function') return out;
    for (const entry of history.stale(null, { withheld })) {
      for (const id of resultsMadeBy(entry.step?.outcome)) out.set(id, staleReasons(entry));
    }
    return out;
  }

  /** Whether an element of `result` holds other values here than the state names. */
  function valuesChanged(result, status) {
    if (status === null || status.made !== true) return false;
    return result.elements.some(element => {
      const here = status.digests[elementKey(element)];
      // An element landed before it was ever computed names no values to differ from.
      return typeof here === 'string' && element.digest !== '' && here !== element.digest;
    });
  }

  /** The state of every mounted result, by id, with the reasons of the stale ones (`withheld`: `staleByResult`). */
  function states(withheld = false) {
    const value = computed.value();
    const stale = staleByResult(withheld);
    /** @type {Map<string, {state: string, reasons: string[]}>} */
    const out = new Map();
    for (const result of value.results) {
      const status = computed.statusOf(result.id);
      const reasons = stale.get(result.id) ?? [];
      const state = status !== null && status.made === false ? STATES.notMade
        : valuesChanged(result, status) ? STATES.valuesChanged
          : reasons.length > 0 ? STATES.outOfDate : STATES.ready;
      out.set(result.id, { state, reasons });
    }
    // What was computed from a result that changed, or that is out of date, is to be computed again too.
    const moved = [...out].filter(([, { state }]) => state === STATES.valuesChanged || state === STATES.outOfDate).map(([id]) => id);
    for (const id of dependantsOf(value, moved)) {
      const held = out.get(id);
      if (held.state === STATES.ready) out.set(id, { state: STATES.inputChanged, reasons: held.reasons });
    }
    return out;
  }

  function rowOf(result, value, held) {
    const method = resultMethodOf(result.method);
    return {
      id: result.id,
      result: resultName(result),
      method: method.id,
      title: method.title,
      family: method.family,
      keys: result.elements.map(pageKey),
      cells: result.recipe.scope.n,
      state: held.state,
      stale: held.state !== STATES.ready && held.state !== STATES.notMade,
      staleReasons: held.reasons,
      // What Run again dispatches; null for an array a notebook pushed (its arrays are the step's, not the result's).
      asked: method.kernel === null ? null : { type: result.asked.type, params: result.asked.params },
      dependants: dependantsOf(value, [result.id]).map(id => resultName(indexOf(value).byId.get(id))),
      elements: result.elements.map(element => ({
        slot: element.slot, key: element.key, modality: element.modality ?? null, structure: element.structure,
        final: element.role === 'final', lands: STRUCTURES[element.structure]?.lands ?? null,
      })),
    };
  }

  /** The mounted result an element name (`slot/key`, as the page calls it) is of. */
  function named(name) {
    const value = computed.value();
    const held = indexOf(value).byKey.get(name);
    if (held === undefined) {
      const names = value.results.map(resultName);
      throw new ActionRefused(names.length === 0
        ? `There is no computed result ${quoteName(name)}: nothing was computed on this dataset.`
        : `There is no computed result ${quoteName(name)}; the computed results are ${listNames(names)}.`,
      { code: 'no-target', missing: { kind: 'result', name, field: null } });
    }
    return held.result;
  }

  return Object.freeze({
    /**
     * Every mounted result as a row, in mount order; `withheld`: its reasons for an agent while the dataset is set to
     * names and summaries only (`staleByResult`).
     */
    rows({ withheld = false } = {}) {
      const value = computed.value();
      const held = states(withheld);
      return value.results.map(result => rowOf(result, value, held.get(result.id)));
    },
    /** The row of the result an element name is of; refused when there is none (`withheld`: as `rows`). */
    row(name, { withheld = false } = {}) {
      const result = named(name);
      return rowOf(result, computed.value(), states(withheld).get(result.id));
    },
    named,
    /** The state of the mounted result `id`, or null when it is not mounted. */
    stateOf: id => states().get(id)?.state ?? null,
  });
}
