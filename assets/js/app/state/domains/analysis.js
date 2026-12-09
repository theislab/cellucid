/**
 * @fileoverview The `analysis` state domain: the analyses themselves, in the
 * analysis windows and the panel docked in the sidebar: which analysis each
 * shows, its settings and its result.
 *
 * Value:
 *
 *     {windows: [{modeId, headerTitle, settings, result}, …],
 *                              // floating analysis windows, in the order they
 *                              // opened (window 1 first)
 *      docked: {openMode, modes: {[mode]: {settings, result}}} | null}
 *
 * Where each window stands, its size, whether it is folded, and the sizes
 * remembered per analysis are page layout: the `layout` domain holds them
 * (`layout.analysis`), so "Panels, windows and theme"
 * covers them as every other panel's geometry.
 *
 * Each `result` is null or `{kind, version, payload}`: JSON values and typed
 * arrays, as the analysis exports it (`analysis/shared/analysis-result-session.js`);
 * a result is restored as it was, never computed again, or
 * `{kind, leftOut: true, provenance}`, a result a shared session left out
 * (restored as no result, and captured as the same record until the
 * analysis has a result again; opening the file runs it again,
 * `session/recompute-results.js`). `docked: null` with no window is the
 * analyses with nothing opened: before their code has arrived, on a page
 * where it could not load, and where it has and no analysis was opened, which
 * is one value, so the code's arrival changes nothing the history holds.
 *
 * A result's typed arrays are kept by reference (an analysis makes a new
 * result each run and never writes one in place), so capturing an unchanged
 * result again hashes nothing new; the settings around them are copied.
 *
 * Capture never waits for the analysis code: the history starts, and records
 * every change, while it loads. Restore waits for it only to show analyses.
 *
 * A step that ran an analysis is compared by the result it made
 * (`analysisPartMade`, `analysisPart`), not by the whole value: its result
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
 * differs; a mode of the docked panel first opened after the value was taken
 * is unmade there (`AnalysisUIManager.releaseMode`), so it opens with its
 * opening settings again.
 *
 * @module app/state/domains/analysis
 */

import { sameValue } from './same-value.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { analysisModeNamed } from '../../analysis/options/analysis-modes.js';
import { writeOutResultRefs } from '../../analysis/shared/analysis-result-codec.js';

/**
 * What a result records about its run, not about the data: how long it took
 * (the differential's `summary.duration`, the marker genes' `metadata.durationMs`
 * and `stats.computeDuration`), when (the marker genes' `stats.computedAt`),
 * how this device's reads were tuned for it (`metadata.tuning`) and whether it
 * came from this page's cache (`metadata.cached`). A replay or a run elsewhere
 * computes the same result with other values of these, so a comparison of
 * analyses leaves them out (`canonicalAnalyses`): otherwise Verify would
 * call every branch with an analysis "not reproduced".
 */
export const RUN_RECORD_KEYS = Object.freeze(['duration', 'durationMs', 'cached', 'computedAt', 'computeDuration', 'tuning']);

/** An encoded result node (`analysis-result-codec.js`) without its run records, at any depth. */
function withoutRunRecords(node) {
  if (node === null || typeof node !== 'object' || ArrayBuffer.isView(node)) return node;
  if (Array.isArray(node)) return node.map(withoutRunRecords);
  if (node.$ === 'object' && Array.isArray(node.keys) && Array.isArray(node.values)) {
    const kept = node.keys.flatMap((key, index) => (RUN_RECORD_KEYS.includes(key) ? [] : [[key, node.values[index]]]));
    return { ...node, keys: kept.map(([key]) => key), values: kept.map(([, value]) => withoutRunRecords(value)) };
  }
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, withoutRunRecords(value)]));
}

/**
 * The analyses as a comparison sees them (`app/actions/domains.js`
 * `canonical`): every result without its run records; the value itself is
 * what a restore puts back.
 */
export function canonicalAnalyses(value) {
  const result = record => (record?.result?.payload === undefined ? record
    : { ...record, result: { ...record.result, payload: withoutRunRecords(record.result.payload) } });
  return {
    windows: value.windows.map(result),
    docked: value.docked === null ? null : {
      ...value.docked,
      modes: Object.fromEntries(Object.entries(value.docked.modes ?? {}).map(([mode, record]) => [mode, result(record)])),
    },
  };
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

/**
 * The record of the analysis `which` names where it is (a value, or its
 * shape): a window's while it shows that analysis, or the docked panel's
 * for it; undefined where there is none.
 *
 * @param {any} value
 * @param {{analysis: string, in: 'panel'|number}} which
 */
function heldRecord(value, which) {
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
  return held === undefined ? undefined : { settings: held.settings ?? null, result: held.result ?? null };
}

/**
 * That part of any value of the analyses (a value, or its shape): what the
 * result there computed. The keys of its payload its analysis says hold
 * that (`ANALYSIS_MODES` `computed`), without the run's records
 * (`RUN_RECORD_KEYS`) and with every shared value written out, so a display
 * option changed since leaves the part the same, and a run on other groups,
 * other cells or other values does not. Undefined when the value has no
 * such result: none, one a shared session left out, a window that shows
 * another analysis now.
 *
 * @param {any} value
 * @param {{analysis: string, in: 'panel'|number}} which
 */
export function analysisPart(value, which) {
  const mode = analysisModeNamed(which.analysis);
  if (mode === undefined || mode.options === null) return undefined;
  const held = heldRecord(value, which);
  if (held === undefined) return undefined;
  const payload = held.result?.payload;
  if (payload === undefined) return undefined;
  const whole = withoutRunRecords(writeOutResultRefs(payload));
  if (mode.computed === null || whole?.$ !== 'object') return { kind: held.result.kind, computed: whole };
  return {
    kind: held.result.kind,
    computed: whole.keys.flatMap((key, index) => (mode.computed.includes(key) ? [[key, whole.values[index]]] : [])),
  };
}

/** A deep copy of plain data that keeps typed arrays (immutable results) by reference. */
function clonePlain(value) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map(clonePlain);
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = clonePlain(item);
  return out;
}

/** The docked panel with nothing opened, as it exports itself. */
const NOTHING_DOCKED = Object.freeze({ openMode: null, modes: Object.freeze({}) });

/** Whether two values show the same analyses (`docked: null` is the panel with nothing opened). */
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
   * highlight change (their page selections follow the pages,
   * `DERIVED_DOMAINS`), and a value object hashed once is never hashed again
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
    partMade: analysisPartMade,
    part: analysisPart,
    async restore(value) {
      // Checked whole before anything closes: a refusal changes nothing.
      if (value === null || typeof value !== 'object' || Object.keys(value).length !== 2 || !Array.isArray(value.windows)
        || !Object.hasOwn(value, 'docked') || (value.docked !== null && typeof value.docked !== 'object')) {
        throw new TypeError('The analyses to restore must be exactly their windows and the docked analysis.');
      }
      let current = await capture();
      if (sameAnalyses(current, value)) return;
      // Analyses to show while their code is still loading are shown once it has arrived.
      if (analysis() === null) {
        if (await analysisArrived() === null) {
          throw new Error('The analysis tools could not load on this page, so its analyses cannot be shown.');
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
      const dockedA = a.docked ?? { openMode: null, modes: {} };
      const dockedB = b.docked ?? { openMode: null, modes: {} };
      if (dockedA.openMode !== dockedB.openMode) lines.push(dockedB.openMode === null ? 'Analysis panel closed' : `Analysis ${dockedB.openMode} opened`);
      for (const [mode, record] of Object.entries(dockedB.modes)) {
        const before = dockedA.modes[mode];
        if (before === undefined || sameValue(before, record)) continue;
        lines.push(`Analysis ${mode}: ${sameValue(before.result, record.result) ? 'settings' : 'result'} changed`);
      }
      return lines;
    },
  };
}
