/**
 * @fileoverview What a page's state answers of its cells where nothing hides
 * one, for a fake state: how many its view shows (`DataState.getFilteredCount`)
 * and which are open, every one. A form reads both to say which cells a run
 * takes and which a result is of (`app/analysis/shared/cells-taken.js`).
 */
import { createCellIdentity } from '../../assets/js/data/cell-identity.js';

/**
 * @param {number} [open] - How many cells are open
 * @returns {{getFilteredCount: () => {shown: number, total: number}, cellIdentity: ReturnType<typeof createCellIdentity>}}
 */
export const everyCellShown = (open = 10) => ({ getFilteredCount: () => ({ shown: open, total: open }), cellIdentity: createCellIdentity({ nObs: open }) });
