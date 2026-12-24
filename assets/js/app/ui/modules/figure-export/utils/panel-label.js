/**
 * @fileoverview Panel letters for multi-panel figure exports.
 *
 * The drawn panel label ("A. Live") and the embedded provenance record must
 * name the same panel with the same letter, otherwise a reader cannot map a
 * metadata entry back to the panel it describes. One function owns the
 * sequence so the figure and its metadata can never disagree, and so a figure
 * with more than 26 panels keeps producing letters (AA, AB, …) instead of the
 * punctuation `String.fromCharCode(65 + index)` runs into past 'Z'.
 *
 * @module ui/modules/figure-export/utils/panel-label
 */

const ALPHABET_LENGTH = 26;

/**
 * The spreadsheet-style letter for a zero-based panel index.
 *
 * @param {number} index
 * @returns {string} 'A'…'Z', 'AA', 'AB', …
 */
export function panelLetter(index) {
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new RangeError('Figure export panel index must be a non-negative integer.');
  }
  let remaining = index;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (remaining % ALPHABET_LENGTH)) + letters;
    remaining = Math.floor(remaining / ALPHABET_LENGTH) - 1;
  } while (remaining >= 0);
  return letters;
}

/** The representation a panel shows and its dimension ("PCA 1,2 2D"), as the screen's pane label names it. */
function shownRepresentation(view) {
  const scientific = view?.scientificState;
  return scientific?.embedding === undefined ? null : `${scientific.embedding.name} ${scientific.dimensionLevel}D`;
}

/**
 * A panel's title in a multi-panel figure: its letter and its view's name
 * (`view.rename`), else its label ("B. Day 7"). When the panels show
 * different representations, each title names its own first ("C. PCA 1,2
 * 2D · Pyy"), as the screen's pane labels do; panels of one representation
 * leave it to the axes' titles. The grid composition (`layout.js`) measures
 * it and both renderers draw it, so a column is as wide as its titles and no
 * title is cut off.
 *
 * @param {{ id?: string, name?: string|null, label?: string, scientificState?: { dimensionLevel: number, embedding: { name: string } } }|null|undefined} view
 * @param {number} index
 * @param {ReadonlyArray<{ scientificState?: { dimensionLevel: number, embedding: { name: string } } }>} views - every panel of the figure
 * @returns {string}
 */
export function panelTitle(view, index, views) {
  const own = String(view?.name ?? (view?.label || String(view?.id || 'live')));
  const shown = shownRepresentation(view);
  const differ = shown !== null && views.some(other => shownRepresentation(other) !== shown);
  return `${panelLetter(index)}. ${differ ? `${shown} · ${own}` : own}`;
}
