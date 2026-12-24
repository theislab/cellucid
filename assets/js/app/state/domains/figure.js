/**
 * @fileoverview The `figure` state domain: the figure page, its panels in
 * rows with the picture each keeps (`app/figure-page/page.js`
 * `FigurePage`).
 *
 * Value: `{width, letters, rows: [{height, panels: [{id, share, of, title,
 * text, picture, drawn, reads, data}, …]}, …]}`, sizes in millimetres. A
 * picture is an SVG's bytes, a typed array of the value as a field's values
 * are: kept once by its content, whatever steps hold it. A view is named as
 * it was when it was drawn, and what of the data was read by the names and
 * hashes the history compares with (`app/figure-page/data-record.js`), so a
 * page is read on any machine; nothing of it is looked up to put it back.
 *
 * Two values are compared without their pictures: one drawn twice of the
 * same thing holds other names for its clips and another time. What it was
 * drawn of, from which data and for which size says whether it is the same.
 *
 * @module app/state/domains/figure
 */

import { EMPTY_PAGE, lettersOf, panelsOf } from '../../figure-page/page.js';
import { sameValue } from './same-value.js';
import { ContractError } from '../../../utils/errors.js';

/** A panel in which what a second drawing of it writes otherwise says nothing. */
function comparedPanel(panel) {
  return { ...panel, drawn: null, picture: panel.picture === null ? null : { ...panel.picture, svg: null, notes: [] } };
}

/** Whether two panels say the same: of the same thing, from the same data. Their size follows the page's, which is said of it. */
function sameContent(a, b) {
  return ['text', 'title', 'of', 'reads', 'data'].every(key => sameValue(a[key], b[key]));
}

/** A panel as a line names it: its letter, else what it is called. */
const wordsOf = (page, panel) => lettersOf(page).get(panel.id) ?? `"${panel.title}"`;

/**
 * @typedef {{value: () => import('../../figure-page/page.js').FigurePage,
 *   restore: (value: import('../../figure-page/page.js').FigurePage) => void}} FigurePageHolder - The page's figure page (`app/figure-page/`)
 */

/**
 * @param {{figurePage: FigurePageHolder}} options
 */
export function createFigureDomain({ figurePage }) {
  return {
    capture: () => figurePage.value(),
    restore(value) {
      if (value === null || typeof value !== 'object' || !Array.isArray(value.rows)) {
        throw new ContractError('figure-page-to-restore', 'The figure page to restore must list its rows.');
      }
      figurePage.restore(value);
    },
    /** A saved state of before the page, or of a dataset no figure was made of. */
    absent: () => EMPTY_PAGE,
    canonical: value => ({ ...value, rows: value.rows.map(row => ({ ...row, panels: row.panels.map(comparedPanel) })) }),
    describe(a, b) {
      const lines = [];
      const before = new Map(panelsOf(a).map(panel => [panel.id, panel]));
      const after = new Map(panelsOf(b).map(panel => [panel.id, panel]));
      for (const [id, panel] of after) {
        const was = before.get(id);
        if (was === undefined) lines.push(`Figure page: ${wordsOf(b, panel)} added (${panel.title})`);
        else if (was.drawn !== panel.drawn && panel.text === null) lines.push(`Figure page: ${wordsOf(b, panel)} drawn again`);
        else if (!sameContent(was, panel)) lines.push(`Figure page: ${wordsOf(b, panel)} changed`);
      }
      for (const [id, panel] of before) if (!after.has(id)) lines.push(`Figure page: ${wordsOf(a, panel)} removed (${panel.title})`);
      if (a.width !== b.width) lines.push(`Figure page: ${b.width} mm wide (was ${a.width})`);
      if (a.letters !== b.letters) lines.push(`Figure page: letters ${b.letters === 'none' ? 'off' : `${b.letters}-case`}`);
      const kept = page => page.rows.map(row => ({ height: row.height, panels: row.panels.filter(({ id }) => before.has(id) && after.has(id)).map(({ id, share }) => ({ id, share })) }))
        .filter(row => row.panels.length > 0);
      if (!sameValue(kept(a), kept(b))) lines.push('Figure page: its rows changed');
      return lines;
    },
  };
}
