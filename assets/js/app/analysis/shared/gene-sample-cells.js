/**
 * @fileoverview The cells an analysis that reads genes computes on, when
 * genes are read for a sample of the open cells (`data/anndata/subsample-plan.js`,
 * `genes`: the first `cells` open cells in priority order).
 *
 * A gene has no value on the other open cells: a dense column holds NaN
 * there, a sparse one no entry (which elsewhere means 0). So every analysis
 * that reads genes takes its cells -- its groups, pages, the visible cells
 * -- below the sample's count (`run-cells.js` `cellsReadFor`, `maskReadFor`),
 * never a cell past it as a zero; and the result says so, in the words here
 * (`geneSampleUse`, the chip beside it, `shared/open-cell-choice.js`). Genes read for (Session › Open data) reads
 * the rest; an analysis run after it uses every cell.
 *
 * The first cells of a file in its own order are whole blocks of it, so a
 * file stored by donor or by cell type has donors and types none of whose
 * cells are among them. A run that compares samples is then of other samples
 * than the file's, and one that compares groups of fewer groups, which no
 * number of cells says: what a run is without is counted against what it
 * would have with every open cell read (`samplesRead`, a group's cells `used` of `of`), named
 * here in one way, and said by the form before Run and by the result.
 *
 * @module shared/gene-sample-cells
 */

import { countNoun, formatCount, formatCountOf, formatNames, formatNamesTogether } from '../../../utils/format-units.js';
import { GENES_READ_PLACE } from '../../../data/gene-read-plan.js';
import { quoteName } from '../../actions/targets/names.js';

/**
 * What a result says about the gene sample it was computed on: the sample,
 * and for each group the cells it used of the cells it holds. Null when
 * genes are read for every open cell.
 *
 * @param {{cells: number, of: number}|null} sample
 * @param {Array<{name: string, used: number, of: number}>} [groups]
 * @returns {Readonly<{cells: number, of: number, groups: ReadonlyArray<{name: string, used: number, of: number}>}>|null}
 */
export function geneSampleUse(sample, groups = []) {
  if (sample === null || sample === undefined) return null;
  return Object.freeze({
    cells: sample.cells,
    of: sample.of,
    groups: Object.freeze(groups.map(group => Object.freeze({ name: group.name, used: group.used, of: group.of }))),
  });
}

/** What reads genes for more cells, as a sentence begins with it. */
export const READ_MORE = `Read genes for more cells (${GENES_READ_PLACE})`;

/**
 * Why groups large enough are too small once cut to the gene sample, and the
 * way out: "Genes are read for 40,000 open cells: 1 of the 35 of A and 12 of
 * the 90 of B. Read genes for more cells (…)."
 *
 * @param {ReadonlyArray<{name: string, used: number, of: number}>} groups
 * @param {{cells: number}} sample
 * @returns {string}
 */
export const describeGroupsInGeneSample = (groups, sample) =>
  `Genes are read for ${formatCountOf(sample.cells, 'open cell')}: ${formatNamesTogether(groups.map(({ name, used, of }) => `${formatCount(used)} of the ${formatCount(of)} of ${quoteName(name)}`))}. ${READ_MORE}.`;

/**
 * A group's samples, those a run on the gene sample compares against those
 * the same run would with every open cell read.
 *
 * @typedef {Object} SamplesRead
 * @property {number} used
 * @property {number} of
 * @property {string[]} unread - Those with enough open cells and too few of them read, by name
 * @property {number[]|null} at - Of samples followed along a number, each a donor at a value of it: the value of each of those; else null
 */

/**
 * Each group's samples among the cells genes are read for, against its every
 * open cell.
 *
 * @typedef {{units: import('../stats/sample-units.js').SampleUnits, designs?: ReadonlyArray<{design: {samples: number[]}|null}>}} LaidOut -
 *   The samples of some cells (`stats/sample-design.js` `layOutSamples`), or their units alone where no design is fit
 * @param {LaidOut} read - Of the cells read
 * @param {LaidOut} open - Of every open cell of the groups, asked the same
 * @param {ReadonlyArray<string>} names - The samples', by code
 * @param {number} [category] - The category tested by itself
 * @returns {SamplesRead[]} By group
 */
export function samplesRead(read, open, names, category = 0) {
  // What the designs hold is compared only where there are two: one refused holds none.
  const [held, whole] = [read, open].map(({ designs }) => designs?.[category]?.design?.samples ?? null);
  const counted = held !== null && whole !== null;
  const { atValues } = open.units;
  /** A group's units by the sample each is, or the sample at a value; one with no value of the number is followed by none. */
  const samplesOf = ({ units: { firstUnit, unitGroup, unitSample, atValues: placed } }, group) => {
    const unitOf = new Map();
    for (let unit = firstUnit[category]; unit < firstUnit[category + 1]; unit++) {
      if (unitGroup[unit] !== group) continue;
      if (placed === undefined) unitOf.set(unitSample[unit], unit);
      else if (!Number.isNaN(placed.valueOf[placed.ofUnit[unit]])) unitOf.set(placed.ofUnit[unit], unit);
    }
    return unitOf;
  };
  return open.units.groups[category].map(({ units }, group) => {
    const among = samplesOf(read, group);
    const unread = [...samplesOf(open, group)].filter(([place]) => !among.has(place));
    return {
      used: counted ? held[group] : read.units.groups[category][group].units,
      of: counted ? whole[group] : units,
      unread: unread.map(([, unit]) => names[open.units.unitSample[unit]]),
      at: atValues === undefined ? null : unread.map(([place]) => atValues.valueOf[place]),
    };
  });
}

/** Whether a run is without some of the samples it would have. @param {ReadonlyArray<{used: number, of: number}>} samples */
export const lacksSamples = samples => samples.some(({ used, of }) => used < of);

/**
 * How many samples of each side a run has: "4 vs 14", or, where it is
 * without some, of how many: "2 of 4 vs 10 of 14".
 *
 * @param {ReadonlyArray<{used: number, of: number}>} sides
 * @param {string} [between]
 * @returns {string}
 */
export function samplesCounted(sides, between = ' vs ') {
  const lacks = lacksSamples(sides);
  return sides.map(({ used, of }) => (lacks ? `${formatCount(used)} of ${formatCount(of)}` : formatCount(used))).join(between);
}

/** `samplesCounted` with what is counted: "2 of 4 vs 10 of 14 samples". */
export function samplesText(sides, { noun = 'sample', between = ' vs ' } = {}) {
  const last = sides.at(-1);
  return `${samplesCounted(sides, between)} ${countNoun(lacksSamples(sides) ? last.of : last.used, noun)}`;
}

/** Every group's samples as one side. @param {ReadonlyArray<{used: number, of: number}>} samples */
export const samplesTogether = samples => samples.reduce((sum, { used, of }) => ({ used: sum.used + used, of: sum.of + of }), { used: 0, of: 0 });

/**
 * The samples a run is without, a sentence, or null where it has every one:
 * how many of each group, which, and why.
 *
 * @param {ReadonlyArray<SamplesRead>} samples - By group
 * @param {Object} of
 * @param {ReadonlyArray<string>} of.groups - Their names; none: the cells are of one, unnamed
 * @param {string} of.field - The field that names the samples
 * @param {number} of.least - The fewest cells a sample is taken with
 * @param {{cells: number}} of.sample - The cells genes are read for
 * @param {(names: string[]) => string} [of.listed] - How the samples are named: the first few, or every one
 * @returns {string|null}
 */
export function describeSamplesUnread(samples, { groups, field, least, sample, listed = formatNames }) {
  const cut = samples.flatMap(({ unread, at }, group) => (unread.length === 0 ? []
    : [`${formatCount(unread.length)}${groups.length === 0 ? '' : ` of ${groups[group]}`} (${listed(at === null ? unread : unread.map((name, place) => `${name} at ${at[place]}`))})`]));
  if (cut.length === 0 || !lacksSamples(samples)) return null;
  return `Samples of ${field} not read: ${cut.join(', ')}. Each has ${formatCountOf(least, 'cell')} or more open, and fewer among the ${formatCountOf(sample.cells, 'cell')} that genes are read for.`;
}

/**
 * The groups with open cells and none read, a sentence: they are in no
 * number of the run, and no group of its picture.
 *
 * @param {ReadonlyArray<string>} names
 * @param {{cells: number}} sample
 * @param {{listed?: (names: string[]) => string, noun?: string, nouns?: string}} [as] - How they are named, and what they are called
 * @returns {string}
 */
export const describeGroupsUnread = (names, sample, { listed = formatNames, noun = 'group', nouns } = {}) =>
  `${formatCountOf(names.length, noun, nouns)} not read: ${listed([...names])}. ${names.length === 1 ? 'It has' : 'They have'} open cells, and none among the ${formatCountOf(sample.cells, 'cell')} that genes are read for.`;

/**
 * The categories with open cells in a scope of which none is read, by code.
 *
 * @param {ArrayLike<number>} open - Each category's cells in the scope (`run-cells.js` `countCategories`)
 * @param {ArrayLike<number>} read - Those genes are read for among them
 * @returns {number[]}
 */
export const categoriesUnread = (open, read) => Array.from(open, (count, code) => (count > 0 && read[code] === 0 ? code : -1)).filter(code => code >= 0);
