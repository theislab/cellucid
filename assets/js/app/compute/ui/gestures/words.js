/**
 * @fileoverview The words of the drawing mode (`draw-mode.js`) and its
 * tools: the toggle, the tools' names, and what its one status line says.
 *
 * A status line holds only words of a known length, so it stays on one line
 * in the narrowest sidebar: a name the data gives (a category, a field) is
 * never on it, only in the sentence behind its (i) (`{line, detail}`). A
 * resolution is said with at most six significant figures, as a step's
 * label says it. What a stroke came to is also said as a key (`reason`),
 * beside the words: the outcome as data, which the words may change around.
 *
 * @module app/compute/ui/gestures/words
 */

import { formatCountOf, formatPercent, formatSignificant } from '../../../../utils/format-units.js';

/** The toggle that turns the drawing mode on and off. */
export const DRAW_TOGGLE = 'Draw on the plot';

/** The tools, as the radio group names them. */
export const TOOL_LABELS = Object.freeze({ cut: 'Cut', join: 'Join', separate: 'Separate', scrub: 'Scrub' });

/** The radio group's name. */
export const TOOLS_LABEL = 'Drawing tool';

/** The Scrub slider's label. */
export const SCRUB_LABEL = 'Resolution';

/** The button that computes the ladder the Scrub moves over. */
export const COMPUTE_LADDER = 'Compute the ladder';

/** A resolution as a person reads it. */
const resolutionWords = value => formatSignificant(value, 6);

/** The Scrub's readout of a rung: its resolution and its clusters ("0.6 · 14 clusters"). */
export const rungWords = (value, clusters) => (Number.isSafeInteger(clusters) ? `${resolutionWords(value)} · ${formatCountOf(clusters, 'cluster')}` : resolutionWords(value));

/** A ladder's span ("0.1 to 2"). */
const spanWords = ladder => (ladder.length === 1 ? resolutionWords(ladder[0]) : `${resolutionWords(ladder[0])} to ${resolutionWords(ladder.at(-1))}`);

/**
 * What a stroke came to (`Said.reason`): it found no labeling to act on (`no-labeling`), a labeling no run reads
 * (`not-refinable`); a cut's band holds no cell of a category (`no-cluster`) or its cluster on one side only
 * (`one-side`); no rung of a search splits it cleanly (`none-found`); a join's end is on no cluster (`off-cluster`) or
 * both are in one (`same-cluster`); a region holds no cell (`empty-region`); the second region is in another view
 * (`other-view`); no rung of a mounted ladder separates the regions (`no-rung`); a step landed: `split`, `joined`,
 * `colored`, `separated`; or the mode took no stroke while one was under way (`busy`), a run was refused or failed
 * (`refused`), or Cancel stopped it (`cancelled`). The Scrub with no ladder says what computing it would cost
 * (`priced`).
 *
 * @typedef {'no-labeling'|'not-refinable'|'no-cluster'|'one-side'|'none-found'|'off-cluster'|'same-cluster'
 *   |'empty-region'|'other-view'|'no-rung'|'split'|'joined'|'colored'|'separated'|'busy'|'refused'|'cancelled'
 *   |'priced'} StrokeReason
 */

/**
 * @typedef {{line: string, detail: string, tone?: 'muted'|'info'|'success'|'warning'|'danger', reason?: StrokeReason}} Said
 */

/** What each tool asks for first, while nothing is under way. @type {Readonly<Record<string, Said>>} */
export const NEXT = Object.freeze({
  cut: { line: 'Draw a line across a cluster', detail: 'The cells near the line, on each side, are the two sides the cluster is cut between.' },
  join: { line: 'Draw from one cluster into another', detail: 'The cluster the line starts in is merged into the one it ends in.' },
  separate: { line: 'Draw a region around some cells', detail: 'Then a second region: the two are separated at the lowest resolution that keeps them apart.' },
  secondRegion: { line: 'Draw the second region', detail: 'In the same view. Escape leaves drawing, which clears the first.' },
  scrub: { line: 'Move the slider to recolor', detail: 'Letting go colors the view by the resolution chosen, as one step. The arrow keys move it too.' },
  noLadder: { line: 'No ladder computed yet', detail: 'Compute the ladder: the clusters at each resolution of the ladder, in one step. The slider then moves over them.' },
});

/** The view a stroke was drawn in is colored by no labeling. @param {string} tool */
export const noLabeling = tool => ({
  line: 'Color this view by a labeling',
  detail: `Color the view by a categorical field to ${tool === 'join' ? 'join' : tool === 'cut' ? 'cut' : 'separate'} its clusters: the stroke acts on the labeling its view is colored by.`,
  tone: 'warning',
  reason: 'no-labeling',
});

/** A labeling the run cannot read (a column of an obsm table). @param {string} field */
export const notRefinable = field => ({
  line: 'Cannot refine this labeling',
  detail: `${field} is a column of an obsm table, which a run does not group the cells by. Duplicate it to make a field of your own, and color the view by that.`,
  tone: 'warning',
  reason: 'not-refinable',
});

/** A stroke while a search or a step of the mode is under way. */
export const BUSY = Object.freeze({ line: 'One at a time: wait or Cancel', detail: 'The mode takes the next stroke once this one is done. Cancel on the row above stops it.', tone: 'warning', reason: 'busy' });

/** A cut whose band holds no cell of one side of its cluster. @param {string|null} cluster */
export const cutMissed = cluster => ({
  line: 'Draw across the cluster',
  detail: cluster === null
    ? 'The line passed no cell of a labeled cluster. Draw it across a cluster, from one side of it to the other.'
    : `The line has cells of ${cluster} on one side only. Draw it across the cluster, from one side of it to the other.`,
  tone: 'warning',
  reason: cluster === null ? 'no-cluster' : 'one-side',
});

/** While a search runs. @param {string} what - What it searches, in words of the data */
export const searching = what => ({ line: 'Finding the resolution', detail: `Looking for the lowest resolution that ${what}. Its progress and Cancel are on the row above.`, tone: 'info' });

/**
 * No rung of a search split the sides cleanly.
 *
 * @param {string} what - What the resolution would do ("splits Ductal between the two sides of the line")
 * @param {ReadonlyArray<number>} ladder - The first ladder's resolutions
 * @param {number} share
 * @param {string} part - What a side is ("side", "region")
 */
export const noneFound = (what, ladder, share, part) => ({
  line: 'No resolution splits it cleanly',
  detail: `No resolution from ${spanWords(ladder)} ${what}, each ${part} with at least ${formatPercent(share * 100)} of its cells in one cluster. Nothing was recorded.`,
  tone: 'warning',
  reason: 'none-found',
});

/** The step a gesture found is running. @param {number} value */
export const running = value => ({ line: `Running at resolution ${resolutionWords(value)}`, detail: 'The step computes the clusters at that resolution; its progress is on the row above.', tone: 'info' });

/** The ladder the Scrub asked for is computing. */
export const COMPUTING_LADDER = Object.freeze({ line: 'Computing the ladder', detail: 'One step computes the clusters at each resolution of the ladder; its progress is on the row above. The slider appears when it lands.', tone: 'info' });

/** A cut's step landed. */
export const cutDone = ({ cluster, value, name, clusters }) => ({
  line: `Split at resolution ${resolutionWords(value)}`,
  detail: `${cluster} split${Number.isSafeInteger(clusters) ? ` into ${formatCountOf(clusters, 'cluster')}` : ''} at resolution ${resolutionWords(value)}: ${name}. Undo takes it back.`,
  tone: 'success',
  reason: 'split',
});

/** A join's ends: one end on no cell, or both in one cluster. */
export const joinMissed = same => ({
  line: same ? 'Both ends are in one cluster' : 'Start and end on a cluster',
  detail: same ? 'Draw from one cluster into another: the line starts and ends in the same one.' : 'An end of the line is on no cell of a labeled cluster. Start in one cluster and end in another.',
  tone: 'warning',
  reason: same ? 'same-cluster' : 'off-cluster',
});

/** A join's step landed. */
export const joinDone = ({ category, into, merged, field }) => ({
  line: 'Joined two clusters',
  detail: `${category} merged into ${into} in ${field}, as ${merged}. Undo takes it back.`,
  tone: 'success',
  reason: 'joined',
});

/** A region drawn around no cell (or around cells the other region holds too). */
export const REGION_EMPTY = Object.freeze({ line: 'A region holds no cell', detail: 'Draw each region around cells of the view; a cell inside both counts for neither.', tone: 'warning', reason: 'empty-region' });

/** The second region was drawn in another view than the first. */
export const OTHER_VIEW = Object.freeze({ line: 'Draw it in the same view', detail: 'Both regions are drawn in one view: the first is kept, dimmed, in its own. Escape leaves drawing, which clears it.', tone: 'warning', reason: 'other-view' });

/** No rung of a mounted ladder separates the regions. @param {ReadonlyArray<number>} ladder */
export const ladderNone = ladder => ({
  line: 'No rung of the ladder separates them',
  detail: `No resolution of the ladder (${spanWords(ladder)}) gives the two regions clusters of their own: compute finer resolutions (Resolutions), or draw again.`,
  tone: 'warning',
  reason: 'no-rung',
});

/** A separation colored by a rung of a mounted ladder. */
export const ladderFound = ({ value, name }) => ({ line: `Colored by resolution ${resolutionWords(value)}`, detail: `The lowest rung of the ladder that separates the two regions: ${name}.`, tone: 'success', reason: 'colored' });

/** A separation's step landed. */
export const separateDone = ({ value, name }) => ({ line: `Separated at resolution ${resolutionWords(value)}`, detail: `The lowest resolution of the ladder that separates the two regions: ${name}. Undo takes it back.`, tone: 'success', reason: 'separated' });

/** A search stopped by Cancel or the mode ending. */
export const CANCELLED = Object.freeze({ line: 'Stopped', detail: 'Nothing was recorded.', tone: 'muted', reason: 'cancelled' });

/** A run refused or failed: the line says so, the sentence why. @param {string} sentence */
export const refused = sentence => ({ line: 'Could not run this', detail: sentence, tone: 'danger', reason: 'refused' });

/** The rows of the (i) of a search: each rung tested, its clusters and whether it split cleanly. */
export function searchRows(rungs) {
  return rungs.map(rung => ({
    label: `Resolution ${resolutionWords(rung.resolution)}`,
    value: `${formatCountOf(rung.clusters, 'cluster')} · sides ${formatPercent(rung.left * 100)} and ${formatPercent(rung.right * 100)}${rung.clean ? ' · splits' : ''}`,
  }));
}
