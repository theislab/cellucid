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
 *   sentences as the reasons; or the values here are of another version of
 *   a method behind them, its own or that of a result it read, which its
 *   reason names (`other-version.js`). They are shown as they are, never
 *   made again unasked: a dataset may be too large to compute on here, and
 *   a saved state shows what it was saved with. One whose groups were
 *   clusters another run put its own in place of says so as well.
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
import { PLAIN_QUOTE, listNames, plainSentence, quoteName } from '../actions/targets/names.js';
import { staleReasons } from '../history/provenance.js';
import { askedNow, clustersReplaced, columnsReplaced } from './candidates.js';
import { ELEMENT_SLOTS } from '../../data/anndata/element-slots.js';
import { methodsOf, resultCode } from '../../data/kept/result-code.js';
import { CATEGORY_NOUN, goneSentence } from '../analysis/options/named-groups.js';
import { cellScopeParts } from '../analysis/shared/cell-scope.js';
import { resultCellsApart } from '../analysis/shared/cells-taken.js';
import { namedCellsNow } from './named-cells.js';
import { otherVersionOf } from './other-version.js';
import { columnsNow } from './own-groups.js';
import { heldForTheVisit } from './describe.js';
import { dependantsOf, elementKey, indexOf, inputIdsOf, outputOfElement, pageKey, resultsMadeBy, valuesDiffer } from './computed-value.js';
import { inputOfRole } from './methods/define-method.js';
import { PUSHED_METHOD, resultMethodOf } from './methods/index.js';
import { STRUCTURES, namingElement } from './structures.js';

/** The states a result is in (the action catalog's enum of `compute.list`'s `state`). */
export const STATES = Object.freeze({ ready: 'ready', notMade: 'not-made', outOfDate: 'out-of-date', valuesChanged: 'values-changed', inputChanged: 'input-changed' });

/** What is said of the result another was computed from, by its state. */
const INPUT_NOW = Object.freeze({
  [STATES.outOfDate]: 'is out of date',
  [STATES.valuesChanged]: 'holds other values now',
  [STATES.inputChanged]: 'is itself computed from one that changed',
});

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
 * An array of the dataset shown that something reads, as it is now.
 * @typedef {object} ReadArray
 * @property {string} key - As the page calls it (`computed-value.js` `pageKey`: `obs/leiden`)
 * @property {string} name - The mounted result it is of, by its name; its key where no result presents it
 * @property {string|null} result - The id of that result
 * @property {boolean} made - Whether its values are here (those of a result may be made only when first read)
 * @property {string|null} digest - Of its values, of a result; `DIGEST_FILE` of a column the open file holds, `DIGEST_GONE`
 *   of one no field shows any more; null where it is not known, and of a field of the person's own, whose values say it
 * @property {import('./own-fields.js').OwnLabels|null} own - What a field of the person's own says of the cells
 * @property {ReadonlyArray<string>|null} among - The categories of it alone that are read; null: all of it
 * @property {string} code - The code behind its values (`data/kept/result-code.js`): of a result, that of the ones
 *   here, or of making them now; of an element of the file, what the file records of it
 */

/** In place of a digest: a column as the open file holds it, which the dataset names; and one no field shows any more. */
const DIGEST_FILE = 'file';
export const DIGEST_GONE = 'gone';

/**
 * The arrays `refs` name, each as the dataset shown holds it now: of a result where one is mounted under that key.
 * `X` and `raw.X`, which no result writes, are none of them.
 *
 * `columnOf`: what the page has under the name of a column of the cells (`own-fields.js` `columnNow`), where the refs are
 * of what it shows: one renamed, a field the person made, one deleted since. By default each is the dataset's, by its key.
 *
 * @param {Pick<ReturnType<typeof import('./computed-data.js').createComputedData>, 'value'|'statusOf'|'codeInFile'>} computed
 * @param {ReadonlyArray<{slot: string, key: string, modality?: string|null, among?: ReadonlyArray<string>}>} refs - `among`: the
 *   categories of a column read alone
 * @param {(name: string) => import('./own-fields.js').ColumnNow} [columnOf]
 * @returns {ReadArray[]}
 */
export function arraysShown(computed, refs, columnOf = key => ({ stored: key })) {
  const { byKey } = indexOf(computed.value());
  const byName = new Map(refs.filter(({ slot }) => Object.hasOwn(ELEMENT_SLOTS, slot)).map(({ slot, key, modality = null, among = null }) => [pageKey({ slot, key, modality }), { slot, key, modality, among }]));
  return [...byName].map(([key, { among, ...ref }]) => {
    /** @type {any} */
    const column = ref.slot === 'obs' ? columnOf(ref.key) : { stored: ref.key };
    const there = { key, name: key, result: null, made: true, own: null, among: null };
    if (column.own !== undefined) return { ...there, digest: null, own: column.own, among: column.own.categories === null ? null : among, code: '' };
    if (column.gene !== undefined) return { ...there, digest: column.gene, code: '' };
    const at = { ...ref, key: column.stored ?? ref.key };
    const held = column.gone === true ? undefined : byKey.get(pageKey(at));
    if (held === undefined) return { ...there, digest: column.gone === true ? DIGEST_GONE : DIGEST_FILE, code: computed.codeInFile(at) };
    const { result, element } = held;
    const status = computed.statusOf(result.id);
    const made = status?.made === true;
    return {
      ...there, name: resultName(result), result: result.id, made,
      digest: (made ? status.digests?.[elementKey(element)] : undefined) ?? element.digest,
      code: made ? status.code : resultCode(result.method, methodsOf(result.code).map(method => resultCode(method))),
    };
  });
}

/**
 * @param {{
 *   state: any,
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   getHistory: () => (object|null),
 * }} owners - `state`: the page's; `getHistory()`: the history of the dataset shown, or null before one records
 */
export function createResultReads({ state, computed, getHistory }) {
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

  /**
   * What is said of the values here of `result` where a method behind them is another version now
   * (`other-version.js`); null for values of today's code, and while none are here.
   */
  function otherVersion(result) {
    const method = resultMethodOf(result.method);
    const read = result.recipe.inputs.filter(({ role, key, from }) => ('result' in from || 'file' in from)
      && typeof key === 'string' && inputOfRole(method, role)?.source !== 'reference');
    return otherVersionOf(computed.statusOf(result.id)?.code ?? '', arraysShown(computed, read), computed.partsMissing());
  }

  /** What is said of a result whose groups' column shows other groups than it read, a sentence a column (`candidates.js` `columnsReplaced`). */
  const groupsReplaced = result => columnsReplaced(state, result)
    .map(name => `The groups of ${PLAIN_QUOTE(name)} it read were replaced since: a group of this result is not the one of that name there now.`);

  /**
   * The state of every mounted result, by id, with the reasons of the stale ones (`withheld`: `staleByResult`), and what
   * is said of values of another version.
   */
  function states(withheld = false) {
    const value = computed.value();
    const stale = staleByResult(withheld);
    /** @type {Map<string, {state: string, reasons: string[], otherVersion: {words: string, reason: string}|null}>} */
    const out = new Map();
    for (const result of value.results) {
      const status = computed.statusOf(result.id);
      const other = otherVersion(result);
      const differ = valuesDiffer(result, status);
      const reasons = [
        ...(other === null ? [] : [other.reason]), ...(stale.get(result.id) ?? []),
        ...groupsReplaced(result),
        ...(differ ? ['Its values here are not those it was recorded with.'] : []),
      ];
      const state = status !== null && status.made === false ? STATES.notMade
        : differ ? STATES.valuesChanged
          : reasons.length > 0 ? STATES.outOfDate : STATES.ready;
      out.set(result.id, { state, reasons, otherVersion: other });
    }
    // What was computed from a result that changed, or that is out of date, is to be computed again too.
    const moved = [...out].filter(([, { state }]) => state === STATES.valuesChanged || state === STATES.outOfDate).map(([id]) => id);
    const { byId } = indexOf(value);
    const again = dependantsOf(value, moved).filter(id => out.get(id).state === STATES.ready);
    for (const id of again) out.set(id, { ...out.get(id), state: STATES.inputChanged });
    for (const id of again) {
      const changed = [...new Set(inputIdsOf(byId.get(id).recipe))].filter(input => INPUT_NOW[out.get(input)?.state] !== undefined);
      out.set(id, { ...out.get(id), reasons: changed.map(input => `It was computed from ${resultName(byId.get(input))}, which ${INPUT_NOW[out.get(input).state]}.`) });
    }
    return out;
  }

  /** What the numbered columns of a result are called now, in their order; null for a result of none. */
  function numberedColumns(result) {
    const named = columnsNow(state, result);
    return named === null ? null : [...named.values()];
  }

  /**
   * What is said of a mounted result asked of the visible cells, all of them
   * or those of a page or of categories, where the view shows others now
   * (`analysis/shared/cells-taken.js` `resultCellsApart`): it is of the
   * cells it ran on, up to date, and Run again takes those shown. Null for a
   * result asked of every cell of what it names, and while which cells the
   * view shows of it is not known.
   */
  function otherCells(result) {
    if (cellScopeParts(result.asked.params?.cells).among !== 'visible') return null;
    const { cells } = askedNow(state, result);
    const { cells: digest, n } = result.cellsShown ?? result.recipe.scope;
    return resultCellsApart({ made: cells, asked: cells, visible: { n, digest }, every: null }, state, () => namedCellsNow(state, cells));
  }

  /**
   * Why a result cannot be run again as it was asked: its step named clusters
   * (a root's, those its cells are of) that others stand in place of, and
   * would run on those. Null where it can.
   */
  function notAgain(method, result) {
    const [replaced] = method === PUSHED_METHOD ? [] : clustersReplaced(state, result);
    if (replaced === undefined) return null;
    const { names, field, option } = replaced;
    return plainSentence(goneSentence(method.options.entry(option).label, { names, other: true, listed: { names: null, of: null, field, owner: quoteName(field), noun: CATEGORY_NOUN } }));
  }

  function rowOf(result, value, held) {
    const method = resultMethodOf(result.method);
    const here = computed.statusOf(result.id);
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
      // Why its values, which are here, go with the visit (`describe.js` `heldForTheVisit`); null where they are kept or not here.
      visitOnly: here?.made === true ? heldForTheVisit(here)?.sentence ?? null : null,
      otherVersion: held.otherVersion,
      otherCells: otherCells(result),
      // What Run again dispatches; null for an array a notebook pushed (its arrays are the step's, not the result's).
      asked: method === PUSHED_METHOD ? null : { type: result.asked.type, params: askedNow(state, result) },
      notAgain: notAgain(method, result),
      dependants: dependantsOf(value, [result.id]).map(id => resultName(indexOf(value).byId.get(id))),
      // What its numbered columns are called now (its gene programs); null for a result of none.
      columns: numberedColumns(result),
      elements: result.elements.map(element => ({
        slot: element.slot, key: element.key, modality: element.modality ?? null, structure: element.structure,
        final: element.role === 'final', lands: STRUCTURES[element.structure]?.lands ?? null,
        // From which value a cell is sure, where the element is a confidence that says so (`define-method.js` `sureFrom`).
        sureFrom: outputOfElement(method, result, element)?.sureFrom ?? null,
        // Whether it flags cells to leave out, and flagged any (`marksOut`).
        marksOut: (result.summary?.[outputOfElement(method, result, element)?.marksOut] ?? 0) > 0,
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
      { code: 'no-such-result', missing: { kind: 'result', name, field: null } });
    }
    return held.result;
  }

  return Object.freeze({
    /**
     * What a step of the history asks of its method now, for its Run again: as the result it made is asked again from the
     * list (`askedNow`), and why it cannot be (`notAgain`). A step whose results are not here asks what it asked.
     *
     * @param {{outcome: unknown}} step
     * @param {Record<string, any>} params - What it asked (`history.paramsOf`)
     * @returns {{params: Record<string, any>, notAgain: string|null}}
     */
    stepAgain(step, params) {
      const { byId } = indexOf(computed.value());
      const made = resultsMadeBy(step.outcome).map(id => byId.get(id)).find(result => result !== undefined);
      const method = made === undefined ? null : resultMethodOf(made.method);
      if (method === null || method === PUSHED_METHOD) return { params, notAgain: null };
      const result = { ...made, asked: { ...made.asked, params } };
      return { params: askedNow(state, result), notAgain: notAgain(method, result) };
    },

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
    /** What is said of the mounted result `id` where it is of other cells than are shown (a row's `otherCells`); null when it is not mounted. */
    otherCells: id => {
      const result = indexOf(computed.value()).byId.get(id);
      return result === undefined ? null : otherCells(result);
    },
    /** The state of the mounted result `id`, or null when it is not mounted. */
    stateOf: id => states().get(id)?.state ?? null,
  });
}
