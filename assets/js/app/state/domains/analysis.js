/**
 * @fileoverview The `analysis` state domain: the analyses themselves, in the
 * analysis windows and the panel docked in the sidebar: what was chosen in
 * each and its result.
 *
 * Value:
 *
 *     {windows: [{modeId, headerTitle, settings, result}, …],
 *                              // floating analysis windows, in the order they
 *                              // opened (window 1 first)
 *      docked: {modes: {[mode]: {settings, result}}} | null}
 *                              // the docked panel: every analysis something was
 *                              // chosen or computed in
 *
 * An analysis of the docked panel that is as it opened is not in the value
 * (`ComparisonModule.exportSessionState`), so opening a row to look at it
 * changes nothing here and makes no step. Which row is open, where each
 * window stands, its size, whether it is folded, and the sizes remembered
 * per analysis are page layout: the `layout` domain holds them
 * (`layout.analysis`), so "Panels and theme" covers them as every other
 * panel's.
 *
 * Each `result` is null or `{kind, version, payload}`: JSON values and typed
 * arrays, as the analysis exports it (`analysis/shared/analysis-result-session.js`);
 * a result is restored as it was, never computed again, or
 * `{kind, leftOut: true, provenance}`, a result a shared session left out
 * (restored as no result, and captured as the same record until the
 * analysis has a result again; opening the file runs it again,
 * `session/recompute-results.js`). `docked: null` with no window is the
 * analyses with nothing chosen: before their code has arrived, on a page
 * where it could not load, and where it has and nothing was chosen in one,
 * which is one value, so the code's arrival changes nothing the history holds.
 *
 * A result's typed arrays are kept by reference (an analysis makes a new
 * result each run and never writes one in place), so capturing an unchanged
 * result again hashes nothing new; the settings around them are copied.
 *
 * Capture never waits for the analysis code: the history starts, and records
 * every change, while it loads. Restore waits for it only to show analyses.
 *
 * A step that ran an analysis is compared by the result it made, and by the
 * result of another analysis it read (`analysisPartMade`,
 * `analysisPartRead`, `analysisPart`), not by the whole value: its result
 * stays looked at while it is the result shown there, whatever other
 * analysis was opened, set or run since and however it is drawn, so the
 * history still says it is out of date once what it was computed on changes.
 *
 * Restore closes the windows and opens the value's again, from their
 * descriptors (`createFromSessionDescriptor`), when the windows differ: the
 * n-th window opens at the place the n-th open one had (the `layout` domain,
 * restored after this one, puts each at its recorded place when it is
 * restored too), and a window beyond them where a new window of its analysis
 * opens. It hands the docked panel its record (`importSessionState`) when it
 * differs; a mode of the docked panel the value leaves out is put back as it
 * opens there (`AnalysisUIManager.resetMode`), and the open row stays open.
 *
 * @module app/state/domains/analysis
 */

import { categoryIdentity, fieldNamedIn, refId } from './fields.js';
import { sameValue } from './same-value.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { listFiltersOf } from '../../analysis/enrichment/enrichment-source.js';
import { analysisModeNamed, analysisModeOfId, pagesChosen } from '../../analysis/options/analysis-modes.js';
import { enrichmentReadsLists } from '../../analysis/options/enrichment-options.js';
import { followed } from '../../analysis/options/followed-names.js';
import { writeOutResultRefs } from '../../analysis/shared/analysis-result-codec.js';
import { getBasePageIdFromRestOf, getRestOfPageName } from '../../analysis/shared/page-derivation-utils.js';
import { cellsNamedBy } from '../../compute/methods/define-method.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * What a result records about its run, not about the data: how long it took
 * (the differential's `summary.duration`, the marker genes' `metadata.durationMs`
 * and `stats.computeDuration`), when (the marker genes' `stats.computedAt`),
 * how this device's reads were tuned for it (`metadata.tuning`), whether it
 * came from this page's cache (`metadata.cached`), and where and for how long a
 * kernel ran (`_compute`, `analysis/operations/compute-manager.js`). A replay or a run elsewhere
 * computes the same result with other values of these, so a comparison of
 * analyses leaves them out (`canonicalAnalyses`): otherwise Verify would
 * call every branch with an analysis "not reproduced".
 */
export const RUN_RECORD_KEYS = Object.freeze(['duration', 'durationMs', 'cached', 'computedAt', 'computeDuration', 'tuning', '_compute']);

/**
 * What a result keeps of how its groups and pages looked, to draw those that
 * are gone since: their colors, and the key of a plot colored by a field, in
 * its legend's order. They are drawn as they look now (`DataLayer.colorsOf`),
 * so two results that differ in these alone are the same.
 */
const LOOK_KEYS = Object.freeze(['color', 'colors', 'pageColor', 'typeColors', 'conditionColors', 'categoryKey']);

const LEFT_OUT = new Set([...RUN_RECORD_KEYS, ...LOOK_KEYS]);

/** An encoded result node (`analysis-result-codec.js`) without its run records and its looks, at any depth. */
function resultAlone(node) {
  if (node === null || typeof node !== 'object' || ArrayBuffer.isView(node)) return node;
  if (Array.isArray(node)) return node.map(resultAlone);
  if (node.$ === 'records' && Array.isArray(node.keys) && Array.isArray(node.columns)) {
    const kept = node.keys.flatMap((key, index) => (LEFT_OUT.has(key) ? [] : [index]));
    return { ...node, keys: kept.map(index => node.keys[index]), present: kept.map(index => node.present[index]), columns: kept.map(index => resultAlone(node.columns[index])) };
  }
  if (node.$ === 'object' && Array.isArray(node.keys) && Array.isArray(node.values)) {
    const kept = node.keys.flatMap((key, index) => (LEFT_OUT.has(key) ? [] : [[key, node.values[index]]]));
    return { ...node, keys: kept.map(([key]) => key), values: kept.map(([, value]) => resultAlone(value)) };
  }
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resultAlone(value)]));
}

/**
 * The settings of an analysis as they are read: pages chosen in it while it
 * compares none now (`pagesChosen`) are held for when it does, and are no
 * difference to anything.
 */
function settingsRead(settings, modeId) {
  return (settings?.selectedPages ?? null) === null || pagesChosen(analysisModeOfId(modeId), settings) !== undefined
    ? settings : { ...settings, selectedPages: null };
}

/**
 * The analyses as a comparison sees them (`app/actions/domains.js`
 * `canonical`): every one with its settings as they are read
 * (`settingsRead`), every result without its run records, without how its
 * groups looked (`LOOK_KEYS`) and without what its run called what was renamed
 * since (`provenance.names`), which is no name of it, and with a code behind
 * its numbers that says nothing (null), since they are compared themselves;
 * the value itself is what a restore puts back.
 */
export function canonicalAnalyses(value) {
  const compared = (record, modeId) => {
    const settings = settingsRead(record?.settings, modeId);
    const read = settings === record?.settings ? record : { ...record, settings };
    if (record?.result?.payload === undefined) return read;
    const { names: _, ...provenance } = record.result.provenance ?? {};
    return { ...read, result: { ...record.result, payload: resultAlone(record.result.payload), provenance: { ...provenance, code: null } } };
  };
  return {
    windows: value.windows.map(window => compared(window, window.modeId)),
    docked: value.docked === null ? null : {
      ...value.docked,
      modes: Object.fromEntries(Object.entries(value.docked.modes ?? {}).map(([mode, record]) => [mode, compared(record, mode)])),
    },
  };
}

/**
 * The results an `analysis` value holds, those of its windows first: each
 * with its analysis (`modeId`) and where it is as `analysis.run` names it,
 * a window's number (in the order the windows opened) or `'panel'` (the
 * docked mode). One a shared session left out is among them, as its record.
 *
 * @param {{windows: object[], docked: {modes: Object<string, {result: unknown}>}|null}|null|undefined} value
 * @returns {Array<{modeId: string, in: number|'panel', result: object}>}
 */
export function resultsHeld(value) {
  if (value === null || typeof value !== 'object') return [];
  return [
    ...(Array.isArray(value.windows) ? value.windows : []).map((window, index) => ({ modeId: window?.modeId, in: index + 1, result: window?.result })),
    ...Object.entries(value.docked?.modes ?? {}).map(([modeId, mode]) => ({ modeId, in: 'panel', result: mode?.result })),
  ].filter(({ result }) => result !== null && result !== undefined);
}

/**
 * Which part of the analyses a step made (`history/parts.js`): the result
 * of the analysis it ran, where it ran it (the panel, or a window by its
 * number). Only a run makes a result, which stands on its own among the
 * analyses; every other step is compared whole.
 *
 * @param {{type: string|null, params: any}} of
 * @returns {{analysis: string, in: 'panel'|number}|undefined}
 */
export function analysisPartMade(of) {
  if (of.type !== 'analysis.run' || typeof of.params?.analysis !== 'string') return undefined;
  return { analysis: of.params.analysis, in: of.params.in ?? 'panel' };
}

/** The part of a run that reads no other analysis: nothing, whatever the value. */
const NOTHING_READ = Object.freeze({ part: 'none' });

/**
 * Which part of the analyses a step read (`history/parts.js`): for a run of
 * an analysis that reads another one's result (`ANALYSIS_MODES` `takes`,
 * Enrichment's), that result, the panel's, as the options the run found
 * name it (as it left them, where it was the analysis's first step). With
 * the gene lists of that result (`lists`) where the run took them, so a
 * filter that changes a list is a change of what it read, and one that only
 * redraws the result is not. A run that reads a result of Compute names it
 * by its array, and reads no analysis. For any other run nothing: its own
 * settings are what it was made with, and one changed since makes its result
 * no other.
 *
 * @param {{type: string|null, params: any, found: (domain: string) => any, after: any}} of
 * @returns {{analysis: string, in: 'panel', lists: {maxAdjP: number|null, minLog2FC: number|null}|null}|{part: 'none'}|undefined}
 */
function analysisPartRead(of) {
  const made = analysisPartMade(of);
  if (made === undefined) return undefined;
  const read = readFrom(of);
  if (read === undefined) return undefined;
  if (read === null) return NOTHING_READ;
  const { maxAdjP, minLog2FC } = read.options;
  return { ...read.params, lists: enrichmentReadsLists(read.options) ? { maxAdjP, minLog2FC } : null };
}

/**
 * The analysis whose result a run read, the panel's (`ANALYSIS_MODES`
 * `takes`), as a run of it is named, with the options of the run that say
 * so: what was made of that result was made of all it was made of, its
 * columns, its pages and its gene values. Null for a step that read none (a
 * result of Compute is none); undefined where the step's record does not say.
 *
 * @param {{type: string|null, params: any, found: (domain: string) => any, left?: (domain: string) => any}} of
 * @returns {{params: {analysis: string, in: 'panel'}, options: any}|null|undefined}
 */
function readFrom(of) {
  const made = analysisPartMade(of);
  const mode = made === undefined ? undefined : analysisModeNamed(made.analysis);
  if (mode?.takes === undefined) return null;
  const options = (heldRecord(of.found('analysis'), made) ?? heldRecord(of.left?.('analysis'), made))?.settings?.options;
  if (options === undefined) return undefined;
  const analysis = mode.takes(options);
  return analysis === null ? null : { params: { analysis, in: 'panel' }, options };
}

/**
 * What a run took from its start on (`history/parts.js`): the part it read
 * and its own settings, those that decide its result (the ones the result
 * says it was computed with, `provenance.options`) and its pages where it
 * was computed on pages. One of them changed while it ran is not what it
 * ran with. The settings of a window are left out when a window opened
 * before it closed meanwhile: its number is another analysis's by then.
 *
 * @param {{type: string|null, params: any, found: (domain: string) => any, before: any, after: any}} of
 */
function analysisPartTaken(of) {
  const read = analysisPartRead(of);
  const made = analysisPartMade(of);
  if (read === undefined || made === undefined) return read;
  const provenance = heldRecord(of.after, made)?.result?.provenance;
  const numbered = made.in === 'panel' || of.found('analysis')?.windows?.length === of.before?.windows?.length;
  if (provenance?.options === undefined || !numbered) return read;
  return { ...read, settings: { ...made, keys: Object.keys(provenance.options).sort(), pages: (provenance.pages ?? []).length > 0 } };
}

/**
 * In which values a step of an analysis with options read its genes
 * (`ANALYSIS_MODES` `values`): for a run, as the options it found say (as it
 * left them, where it was the analysis's first step); null, no gene read, for
 * opening one, copying its window and choosing its pages, which compute
 * nothing; of a run that reads another's result, that one's. Undefined for
 * any other step.
 *
 * @param {{type: string|null, params?: any, found: (domain: string) => any, left?: (domain: string) => any}} of
 * @returns {'test'|'stored'|'shown'|null|undefined}
 */
export function genesValuesRead(of) {
  const read = optionsOfGenes(of);
  return read == null ? read : read.mode.values(read.options);
}

/**
 * The genes such a step chose one by one (`ANALYSIS_MODES` `chosen`), each
 * of any modality (`prot:CD3`); none for an analysis over a list of genes,
 * which reads the mapped matrix.
 *
 * @param {Parameters<typeof genesValuesRead>[0]} of
 * @returns {string[]}
 */
export function genesChosen(of) {
  const read = optionsOfGenes(of) ?? null;
  return read === null ? [] : read.mode.chosen?.(read.options) ?? [];
}

/** The analysis a step ran and its options, null for a step of one that computes nothing, undefined for any other (`genesValuesRead`). */
function optionsOfGenes(of) {
  if (of.type === 'analysis.open' || of.type === 'analysis.pages.set' || of.type === 'analysis.window.copy') {
    const mode = of.type === 'analysis.window.copy' ? analysisModeOfId(of.found('analysis')?.windows?.[of.params?.window - 1]?.modeId) : analysisModeNamed(of.params?.analysis);
    return (mode?.options ?? null) === null ? undefined : null;
  }
  const made = analysisPartMade(of);
  if (made === undefined) return undefined;
  const from = readFrom(of) ?? null;
  if (from !== null) return optionsOfGenes({ ...of, params: from.params });
  const mode = analysisModeNamed(made.analysis);
  const options = (heldRecord(of.found('analysis'), made) ?? heldRecord(of.left?.('analysis'), made))?.settings?.options;
  return mode?.values === undefined || options === undefined ? undefined : { mode, options };
}

/**
 * The highlight pages a step of the analyses took, and whether it took their
 * cells: what `highlights` compares of the step (`highlights.js`
 * `highlightsPartRead`). The step's analysis is read as the step left it:
 * - with a result that says what it was computed on (`provenance`,
 *   `analysis/shared/result-provenance.js`), the pages named there, as the
 *   analysis itself compares them, so the two never disagree on whether a
 *   result is up to date;
 * - else the pages its settings name. An analysis that follows its settings
 *   computes on their cells, and compares pages none of which it was given:
 *   Quick the active one, Detailed every one with cells. One with options
 *   computed nothing yet, so its settings follow which pages there are and
 *   never what they hold.
 * With those the result it was read from was computed on, where it was read
 * from one. Undefined where the step's record does not say (every page), as
 * a result without its provenance does not.
 *
 * @param {{type: string|null, params: any, outcome: any, found: (domain: string) => any, left: (domain: string) => any}} of
 * @returns {{pages: string[], cells: boolean}|undefined}
 */
export function pagesTaken(of) {
  const own = pagesOfStep(of);
  const from = readFrom(of) ?? null;
  if (from === null || own === undefined) return own;
  const read = pagesOfStep({ type: of.type, params: from.params, outcome: null, found: of.found, left: of.found });
  return read === undefined ? undefined : { pages: distinct([...own.pages, ...read.pages]), cells: own.cells || read.cells };
}

/** The pages the step's own analysis took (`pagesTaken`). */
function pagesOfStep({ type, params, outcome, found, left }) {
  const value = left('analysis');
  const name = params?.analysis ?? /^analysis\.(.+)\.set$/.exec(type ?? '')?.[1];
  const held = Number.isInteger(outcome?.window) ? value?.windows?.[outcome.window - 1]
    : typeof name === 'string' ? heldRecord(value, { analysis: name, in: params.in ?? 'panel' }) : undefined;
  if (held === undefined || held === null) return undefined;
  const computedOn = held.result?.provenance?.pages;
  if (Array.isArray(computedOn)) {
    const there = found('highlights')?.pages ?? [];
    const named = computedOn.map(({ name: said }) => there.filter(page => page.name === said || getRestOfPageName(page.name) === said));
    return named.some(pages => pages.length === 0) ? undefined : { pages: distinct(named.flat().map(page => page.id)), cells: true };
  }
  if ((held.result ?? null) !== null) return undefined;
  const mode = analysisModeOfId(held.modeId ?? analysisModeNamed(name)?.id);
  const compared = pagesChosen(mode, held.settings);
  const entries = mode?.options?.entries ?? null;
  const asOffered = compared === null && entries === null;
  if (asOffered && mode.name !== 'quick') return undefined;
  const options = held.settings?.options;
  const chosen = [
    ...(asOffered ? [found('highlights')?.active] : compared ?? []),
    ...(entries ?? []).filter(entry => entry.pages === true).map(entry => options?.[entry.key]),
    ...Object.values(options ?? {}).map(option => cellsNamedBy(option).page),
  ].filter(id => typeof id === 'string' && id !== '');
  return { pages: distinct(chosen.map(id => getBasePageIdFromRestOf(id) ?? id)), cells: entries === null };
}

/** Each of `ids` once, in order of their names, so the same pages make the same part. */
function distinct(ids) {
  return [...new Set(ids)].sort();
}

/**
 * The record of the analysis `which` names where it is (a value, or its
 * shape): a window's while it shows that analysis, or the docked panel's
 * for it; undefined where there is none.
 *
 * @param {any} value
 * @param {{analysis: string, in: 'panel'|number}} which
 */
export function heldRecord(value, which) {
  const mode = analysisModeNamed(which.analysis);
  if (mode === undefined) return undefined;
  const held = which.in === 'panel' ? value?.docked?.modes?.[mode.id] : value?.windows?.[which.in - 1];
  return held === undefined || held === null || (which.in !== 'panel' && held.modeId !== mode.id) ? undefined : held;
}

/**
 * The entry of the analysis `which` names where it is (a value, or its
 * shape): its settings and its result, what its plot is drawn from (a
 * window's title, which no plot draws, left out); undefined where it has
 * none. A picture of that plot is compared by this part
 * (`agent/chat/figures.js`), so another window, or another analysis of the
 * panel, changing leaves it the same.
 *
 * @param {any} value
 * @param {{analysis: string, in: 'panel'|number}} which
 */
export function analysisEntryPart(value, which) {
  const held = heldRecord(value, which);
  return held === undefined ? undefined : { settings: settingsRead(held.settings, analysisModeNamed(which.analysis).id) ?? null, result: held.result ?? null };
}

/**
 * An encoded result node with its texts left blank, at any depth: which
 * places hold a text, and which a number. A result follows the names of the
 * groups, the fields and the genes it is of (`analysis/shared/result-names.js`),
 * so the same result holds other texts once one of them is renamed.
 */
function withoutTexts(node) {
  if (typeof node === 'string') return '';
  if (node === null || typeof node !== 'object' || ArrayBuffer.isView(node)) return node;
  switch (node.$) {
    case 'object': return { ...node, values: node.values.map(withoutTexts) };
    case 'records': return { ...node, columns: node.columns.map(withoutTexts) };
    case 'array': return { ...node, items: node.items.map(withoutTexts) };
    case 'labels': return { ...node, labels: node.labels.length };
    default: return node;
  }
}

/**
 * Each result payload's encoded tree written out, without its run records
 * and its texts, by the payload: a captured value is never changed
 * (`app/history/value-pool.js` `valueHashes`) and an analysis makes a new
 * result each run, so a payload's part is made once however many steps
 * compare it, while its value, or its shape, is held.
 * @type {WeakMap<object, unknown>}
 */
const comparedPayloads = new WeakMap();

/** `payload` (an encoded result) as `analysisPart` compares it: written out, without its run records and its texts. */
function comparedPayload(payload) {
  if (payload === null || typeof payload !== 'object') return withoutTexts(writeOutResultRefs(payload));
  let compared = comparedPayloads.get(payload);
  if (compared === undefined) {
    compared = withoutTexts(resultAlone(writeOutResultRefs(payload)));
    comparedPayloads.set(payload, compared);
  }
  return compared;
}

/** An analysis's options, each field and category, and a gene chosen as a variable, by what no rename changes in the names of the same state (`fields.js` `fieldNamedIn`, `categoryIdentity`). */
function optionsByIdentity(analysis, options, names) {
  const schema = analysisModeNamed(analysis)?.options ?? null;
  const known = Array.isArray(names?.userFields) && Array.isArray(names.renamedFields) && Array.isArray(names.renamedCategories);
  return schema === null || !known ? options : followed(schema, options, {
    field: (source, name) => refId(fieldNamedIn(names, source, name)),
    lastingField: name => /** @type {any} */ (fieldNamedIn(names, 'obs', name)),
    category: (field, label) => JSON.stringify(categoryIdentity(/** @type {any} */ (field), label, names)),
  });
}

/**
 * That part of any value of the analyses (a value, or its shape): what the
 * result there computed. The keys of its payload its analysis says hold
 * that (`ANALYSIS_MODES` `computed`), without the run's records
 * (`RUN_RECORD_KEYS`), with every shared value written out and by its numbers
 * alone, so a display option changed or a group renamed since leaves the
 * part the same, and a run on other groups, other cells or other values does
 * not. Undefined when the value has no such result: none, one a shared
 * session left out, a window that shows another analysis now.
 *
 * A part read for its gene lists (`analysisPartRead`) holds the filters
 * they pass, too; what a run took (`analysisPartTaken`) its own settings, the
 * fields and categories they name by what no rename changes.
 *
 * @param {any} value
 * @param {any} which - What `analysisPartMade`, `analysisPartRead` or `analysisPartTaken` answered
 * @param {any} [names] - The `field-overlays` value of the state `value` is in
 */
export function analysisPart(value, which, names = undefined) {
  if (which.settings !== undefined) {
    const { settings, ...read } = which;
    const held = heldRecord(value, settings)?.settings;
    const options = held?.options == null || names === undefined ? held?.options : optionsByIdentity(settings.analysis, held.options, names);
    return {
      read: analysisPart(value, read, names),
      set: held === undefined ? null : [settings.keys.map(key => [key, options?.[key] ?? null]), settings.pages ? held.selectedPages ?? null : null],
    };
  }
  if (which.part === 'none') return null;
  const mode = analysisModeNamed(which.analysis);
  if (mode === undefined || mode.options === null) return undefined;
  const held = heldRecord(value, which);
  if (held === undefined) return undefined;
  const payload = held.result?.payload;
  if (payload === undefined) return undefined;
  const whole = comparedPayload(payload);
  const lists = which.lists == null ? {} : { filters: listFiltersOf(/** @type {'markers'|'differential'} */ (which.analysis), held.settings?.options, which.lists) };
  if (mode.computed === null || whole?.$ !== 'object') return { kind: held.result.kind, computed: whole, ...lists };
  return {
    kind: held.result.kind,
    computed: whole.keys.flatMap((key, index) => (mode.computed.includes(key) ? [[key, whole.values[index]]] : [])),
    ...lists,
  };
}

/** What the analyses' owner says of the parts of their value (`app/actions/domains.js`). */
export const ANALYSIS_PARTS = Object.freeze({
  partMade: analysisPartMade, partRead: analysisPartRead, partTaken: analysisPartTaken, part: analysisPart, named: true,
});

/** A deep copy of plain data that keeps typed arrays (immutable results) by reference. */
function clonePlain(value) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map(clonePlain);
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = clonePlain(item);
  return out;
}

/** The docked panel with nothing chosen, as it exports itself. */
const NOTHING_DOCKED = Object.freeze({ modes: Object.freeze({}) });

/** Whether two values hold the same analyses (`docked: null` is the panel with nothing chosen). */
function sameAnalyses(a, b) {
  return sameValue(a.windows, b.windows) && sameValue(a.docked ?? NOTHING_DOCKED, b.docked ?? NOTHING_DOCKED);
}

/**
 * @param {{analysis: () => {comparisonModule: object, analysisWindowManager: object}|null,
 *   analysisArrived: () => Promise<{comparisonModule: object, analysisWindowManager: object}|null>}} options -
 *   `analysis`: the analyses now, null before their code has arrived and when
 *   it could not load; `analysisArrived`: settles with them once the code has
 *   arrived, or with null once it could not load.
 */
export function createAnalysisDomain({ analysis, analysisArrived }) {
  /** The value captured last: given back as the same object while the analyses are unchanged (see `capture`). */
  let previous = null;

  /**
   * The analyses now. While nothing about them changed, the value captured
   * last is given back itself: the history captures the analyses with every
   * change of the pages and of the fields (`DERIVED_DOMAINS`), and a value object hashed once is never hashed again
   * (`value-pool.js`), so an unchanged analysis costs a comparison, not a
   * hash of its results.
   */
  async function capture() {
    const refs = analysis();
    if (refs === null) return { windows: [], docked: null };
    const { comparisonModule, analysisWindowManager } = refs;
    const docked = clonePlain(comparisonModule.exportSessionState());
    const value = {
      windows: clonePlain(analysisWindowManager.exportSessionWindows()),
      docked: sameValue(docked, NOTHING_DOCKED) ? null : docked,
    };
    if (previous !== null && sameValue(previous, value)) return previous;
    previous = value;
    return value;
  }

  return {
    capture,
    canonical: canonicalAnalyses,
    // Settings and results name the pages compared by id.
    namesPages: true,
    ...ANALYSIS_PARTS,
    async restore(value) {
      // Checked whole before anything closes: a refusal changes nothing.
      if (value === null || typeof value !== 'object' || Object.keys(value).length !== 2 || !Array.isArray(value.windows)
        || !Object.hasOwn(value, 'docked') || (value.docked !== null && typeof value.docked !== 'object')) {
        throw new ContractError('analyses-to-restore', 'The analyses to restore must be exactly their windows and the docked analysis.');
      }
      let current = await capture();
      if (sameAnalyses(current, value)) return;
      // Analyses to show while their code is still loading are shown once it has arrived.
      if (analysis() === null) {
        if (await analysisArrived() === null) {
          throw Object.assign(new Error('The analysis tools could not load on this page, so its analyses cannot be shown.'), { code: 'analysis-tools-not-loaded' });
        }
        current = await capture();
        if (sameAnalyses(current, value)) return;
      }
      const { comparisonModule, analysisWindowManager } = analysis();
      if (!sameValue(current.windows, value.windows)) {
        const places = analysisWindowManager.exportWindowPlaces();
        await analysisWindowManager.closeAll();
        for (const [index, descriptor] of value.windows.entries()) {
          await analysisWindowManager.createFromSessionDescriptor(clonePlain(descriptor), places[index] ?? null);
        }
      }
      const docked = value.docked ?? NOTHING_DOCKED;
      if (!sameValue(current.docked ?? NOTHING_DOCKED, docked)) {
        await comparisonModule.importSessionState(clonePlain(docked));
      }
    },
    describe(a, b) {
      const lines = [];
      if (a.windows.length !== b.windows.length) {
        lines.push(`${formatCountOf(b.windows.length, 'analysis window')} (was ${a.windows.length})`);
      } else {
        b.windows.forEach((window, index) => {
          const before = a.windows[index];
          if (sameValue(before, window)) return;
          if (!sameValue(before.result, window.result)) lines.push(`${window.headerTitle}: result changed`);
          else if (!sameValue(before.settings, window.settings)) lines.push(`${window.headerTitle}: settings changed`);
          else lines.push(`Window ${index + 1}: ${window.headerTitle}`);
        });
      }
      // One side without a mode has it as it opens: no result, and settings nobody chose.
      const dockedA = (a.docked ?? NOTHING_DOCKED).modes;
      const dockedB = (b.docked ?? NOTHING_DOCKED).modes;
      for (const mode of new Set([...Object.keys(dockedB), ...Object.keys(dockedA)])) {
        const [before, after] = [dockedA[mode], dockedB[mode]];
        if (sameValue(before, after)) continue;
        lines.push(`Analysis ${mode}: ${sameValue(before?.result ?? null, after?.result ?? null) ? 'settings' : 'result'} changed`);
      }
      return lines;
    },
  };
}
