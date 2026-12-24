/**
 * @fileoverview What an analysis takes from outside itself as it opens: the
 * options whose default its schema works out from what is there (the field
 * the cells are colored by, whether two pages hold cells, which other
 * analysis has a result). The rest of its options are the schema's own, the
 * same wherever it opens, and the pages it compares are the panel's until
 * others are chosen in it, which the state says.
 *
 * An analysis nobody chose anything in is not in the recorded state
 * (`ComparisonModule.exportSessionState`), and these options do not follow
 * what they came from after it opened, so no step before the first one that
 * acts on it says what it stands on. That step does
 * (`actions/definitions/analysis.js` `openedWith`), and a replay sets it
 * before it acts (`AnalysisUIManager.openAs`); an analysis put back as it
 * opened is set so too (`resetMode`). A page the form chose itself is held as
 * chosen by nobody, and follows the pages (`de-analysis-ui.js`).
 *
 * Read from the schemas, so an option that starts from outside is in it with
 * no line here.
 *
 * Pure (no DOM): importable in Node, where the action catalog is built.
 *
 * @module analysis/options/opened-settings
 */

/**
 * The options whose default is worked out from what is there as the analysis opens.
 * @param {{options: {entries: ReadonlyArray<object>}|null}} mode - An entry of `ANALYSIS_MODES`
 * @returns {object[]}
 */
export const optionsFromOutside = mode => (mode.options?.entries ?? []).filter(entry => typeof entry.default === 'function');

/**
 * Those options of a settings record (`exportSettings`), but a page nobody
 * chose, which follows the pages wherever the analysis opens; null for an
 * analysis that takes nothing from outside.
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES`
 * @param {any} settings
 * @returns {Record<string, unknown>|null}
 */
export function openedOptions(mode, settings) {
  const entries = optionsFromOutside(mode).filter(({ key, pages }) => pages !== true || settings.options[key] !== null);
  return entries.length === 0 ? null : Object.fromEntries(entries.map(({ key }) => [key, settings.options[key]]));
}
