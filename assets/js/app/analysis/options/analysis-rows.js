/**
 * @fileoverview The rows of the Analysis panel's accordion, once: its
 * sections in order, each with its rows in order. The panel draws them
 * (`comparison-module.js`), and `analysis.open` names any of them
 * (`app/actions/definitions/analysis.js`), so a row added here is drawn,
 * opened, recorded and restored with no list of its own anywhere else.
 *
 * A row is an analysis (an `ANALYSIS_MODES` entry, drawn by the analysis's
 * own UI) or a row of the Compute section, which exists when the caller
 * passes the method families: one row a family, then the list of what was
 * computed. This module knows nothing of Compute beyond those rows' names:
 * the families arrive as data, and what a Compute row shows is drawn by the
 * renderer registered for it (`ComparisonModule.registerRowRenderer`).
 *
 * One row is open at a time, whatever its kind.
 *
 * Pure (no DOM): importable in Node, where the action catalog is built.
 *
 * @module analysis/options/analysis-rows
 */

import { ANALYSIS_MODES } from './analysis-modes.js';
import { PLACES } from '../../../words/place-names.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * @typedef {object} AnalysisRow
 * @property {string} id - The row's id in the panel (an analysis's mode id; a family's id; `computed`).
 * @property {string} name - What `analysis.open` calls it.
 * @property {string} title - Its header.
 * @property {string} stepName - Its name in a history step's label: its title, or a shorter
 *   name its registry row gives when the title is too wide for the history's narrowest row.
 * @property {string} tip - The tip its (i) opens (a key of `ui/components/info-tips.js`).
 * @property {'analysis'|'family'|'computed'} kind - `analysis`: drawn by the
 *   analysis's UI; any other kind: drawn by the renderer registered for the row.
 */

/**
 * @typedef {object} AnalysisRowSection
 * @property {string} id
 * @property {string} title - Its heading.
 * @property {readonly AnalysisRow[]} rows
 */

/** The sections the analyses stand in (`section` of an `ANALYSIS_MODES` entry), in order. */
const ANALYSIS_SECTIONS = Object.freeze([
  Object.freeze({ id: 'genes', title: 'Genes' }),
  Object.freeze({ id: 'cells', title: 'Cells' }),
  Object.freeze({ id: 'explore', title: 'Explore' }),
]);

const COMPUTE_SECTION = Object.freeze({ id: 'compute', title: 'Compute' });
const COMPUTED_ROW = Object.freeze({ id: 'computed', name: 'computed', title: PLACES.computed.name, stepName: PLACES.computed.name });

const isText = value => typeof value === 'string' && value.length > 0;

/**
 * The accordion's sections with their rows.
 *
 * @param {object} [options]
 * @param {ReadonlyArray<{id: string, title: string, tip: string}>} [options.families] -
 *   The method families that have a row, in order. Given (even empty), the
 *   Compute section follows the analyses: one row a family, then Computed.
 *   Left out, the accordion holds the analyses alone.
 * @param {string} [options.computedTip] - The tip of the Computed row; given with `families`.
 * @returns {readonly AnalysisRowSection[]}
 */
export function analysisRows({ families, computedTip } = {}) {
  for (const mode of ANALYSIS_MODES) {
    if (!ANALYSIS_SECTIONS.some(section => section.id === mode.section)) {
      throw Object.assign(new Error(`The analysis "${mode.id}" (${mode.title}) names the section "${mode.section}"; the sections are ${ANALYSIS_SECTIONS.map(section => section.id).join(', ')}`), { code: 'analysis-row-section' });
    }
    if (!isText(mode.tip)) throw Object.assign(new Error(`The analysis "${mode.id}" (${mode.title}) names no tip for its (i)`), { code: 'analysis-row-tip' });
  }
  /** @type {AnalysisRowSection[]} */
  const sections = ANALYSIS_SECTIONS.map(section => ({
    ...section,
    rows: ANALYSIS_MODES.filter(mode => mode.section === section.id)
      .map(({ id, name, title, stepName, tip }) => ({ id, name, title, stepName: stepName ?? title, tip, kind: 'analysis' })),
  }));
  if (families === undefined) {
    if (computedTip !== undefined) throw new ContractError('analysis-computed-tip-place', 'The Computed row\'s tip is given with the method families');
  } else {
    if (!Array.isArray(families)) throw new ContractError('analysis-method-families', 'The method families are a list of {id, title, tip}');
    if (!isText(computedTip)) throw new ContractError('analysis-computed-tip', 'The Compute section needs the tip of its Computed row (computedTip)');
    sections.push({
      ...COMPUTE_SECTION,
      rows: [
        ...families.map(/** @returns {AnalysisRow} */ (family, index) => {
          for (const key of ['id', 'title', 'tip']) {
            if (!isText(family?.[key])) throw new ContractError('analysis-method-family-key', `Method family ${isText(family?.id) ? `"${family.id}"` : index + 1} needs a ${key}`);
          }
          return { id: family.id, name: family.id, title: family.title, stepName: family.stepName ?? family.title, tip: family.tip, kind: 'family' };
        }),
        { ...COMPUTED_ROW, tip: computedTip, kind: 'computed' },
      ],
    });
  }
  // A row is found by its id in the page and by its name in an action: each names one row.
  const rows = sections.flatMap(section => section.rows);
  for (const key of ['id', 'name']) {
    const seen = new Set();
    for (const row of rows) {
      if (seen.has(row[key])) throw Object.assign(new Error(`Two rows of the Analysis accordion have the ${key} "${row[key]}"`), { code: 'analysis-row-key-twice' });
      seen.add(row[key]);
    }
  }
  return Object.freeze(sections.filter(section => section.rows.length > 0).map(section => Object.freeze({
    ...section,
    rows: Object.freeze(section.rows.map(row => Object.freeze(row))),
  })));
}

/**
 * Every row of the sections, in the order they are drawn.
 * @param {readonly AnalysisRowSection[]} sections
 * @returns {AnalysisRow[]}
 */
export function rowsOf(sections) {
  return sections.flatMap(section => section.rows);
}
