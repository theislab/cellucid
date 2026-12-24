/**
 * @fileoverview The layers that hold counts without their ambient RNA, told
 * by the name the tool that writes them gives them (`decontXcounts`, as
 * decontX and Cellucid write it; `soupX_counts`; `cellbender`): a matrix that
 * is corrected is counts whose values need not be whole numbers, is not
 * corrected twice, and has cells' totals of its own, which no total the file
 * keeps of its counts is: a run writes them beside the layer, by its name.
 *
 * Pure.
 *
 * @module data/anndata/corrected-layers
 */

import { presentedRef } from './element-slots.js';

/** What each tool's layers begin with, compared without case. */
const TOOLS = Object.freeze({ decontx: 'DecontX', soupx: 'SoupX', cellbender: 'CellBender' });

/**
 * The tool whose corrected counts a layer named `name` holds, or null.
 *
 * @param {string} name
 * @returns {string|null}
 */
export function correctingTool(name) {
  const lower = name.toLowerCase();
  const found = Object.keys(TOOLS).find(begin => lower.startsWith(begin));
  return found === undefined ? null : TOOLS[found];
}

/** What follows a corrected layer's name in the name of the obs column of its cells' totals (`decontXcounts_total`). */
export const TOTALS_ENDING = '_total';

/**
 * The obs column that holds each cell's total of the corrected layer `ref`,
 * by the name the page lists it under.
 *
 * @param {{key: string|null, modality: string|null}} ref
 * @returns {string}
 */
export const correctedTotalsKey = ({ key, modality }) => presentedRef({ slot: 'obs', key: `${key}${TOTALS_ENDING}`, modality }).key;
