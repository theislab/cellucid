/**
 * @fileoverview The groups of a plot of one value a sample
 * (`sample-means.js`) compared two by two: what the brackets over its boxes
 * say. A pair is tested as the two are where they are the only groups
 * (`runSampleTests`), so a bracket has the p-value the table of two groups
 * has, corrected by Holm over the pairs asked for, as R's `pairwise.t.test`
 * and `pairwise.wilcox.test` do.
 *
 * Of a plot with series (a split), the pairs are those of the series within
 * each group: what the split is made to compare. Each group is a question of
 * its own, so they are corrected by Benjamini-Hochberg, and of two series the
 * pairs have the p-values the table of the groups has (`stats-display.js`).
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/sample-comparisons
 */

import { benjaminiHochbergAdjusted, holmAdjusted } from './corrected-p-values.js';
import { cellsOfPage } from './sample-means.js';
import { LEVELS } from './significance.js';
import { runSampleTests } from './statistical-tests.js';
import { cellsInSeveral } from '../shared/page-overlap.js';
import { formatCountOf } from '../../../utils/format-units.js';

/** Which of the two tests of two groups each choice is, in the order `runSampleTests` has them. */
const TESTS = Object.freeze({ t: 0, ranks: 1 });

/**
 * @typedef {Object} SampleComparison
 * @property {[number, number]} pages - The two pages' places in the list, ascending
 * @property {[string, string]} names - What the pair is named by: the pages' names, or their series'
 * @property {string|null} within - The group the two series are of; null without series
 * @property {string} testName
 * @property {number} pValue - NaN where the test could not be made
 * @property {number} adjustedP
 * @property {string} why - What the test found, or why it was not made
 * @property {number} samples - Those with a value in either
 * @property {number|null} paired - Those compared with themselves; null where the two share none
 */

/** How many cells two pages of a list have in common, for each two; of pages whose cells are not known, none. */
function cellsShared(pages) {
  const lists = pages.map(page => cellsOfPage(page) ?? []);
  return cellsInSeveral(lists) === 0 ? () => 0 : (a, b) => cellsInSeveral([lists[a], lists[b]]);
}

/** The least p-value the test of ranks can give for so many samples: every one of the one group over every one of the other. */
function leastOfRanks(paired, first, second) {
  if (paired !== null) return 2 / 2 ** paired;
  let arrangements = 1;
  for (let k = 1; k <= second; k++) arrangements *= (first + k) / k;
  return 2 / arrangements;
}

/** What a page is called in a pair. */
const nameInPair = ({ series, pageName }) => series ?? pageName;

/** Whether two pages answer one question together: of a split, the parts of one group; of several gene sets side by side, scores of one set. */
const isPair = (a, b) => (a.series === undefined || a.pageName === b.pageName) && a.setName === b.setName;

/** The pairs a plot of these pages has, as they are listed: of its groups, or of its series within each group. */
function pairsOf(pages) {
  const pairs = [];
  for (let a = 0; a < pages.length; a++) {
    for (let b = a + 1; b < pages.length; b++) if (isPair(pages[a], pages[b])) pairs.push([a, b]);
  }
  return pairs;
}

/**
 * The pairs that can be named, once each however many groups have them.
 *
 * @param {ReadonlyArray<{pageName: string, series?: string, setName?: string}>} pages
 * @returns {Array<[string, string]>}
 */
export function pairNames(pages) {
  const named = new Map(pairsOf(pages).map(([a, b]) => [nameInPair(pages[a]), nameInPair(pages[b])]).map(names => [JSON.stringify(names), names]));
  return /** @type {Array<[string, string]>} */ ([...named.values()]);
}

/**
 * The pairs a person chose, under other names of the same groups.
 *
 * @param {ReadonlyArray<[string, string]>} pairs
 * @param {(name: string) => string} nameOf - What a name is now; the name itself where it stands
 * @returns {ReadonlyArray<[string, string]>} The list given where no name changed
 */
export const pairsRenamed = (pairs, nameOf) => (
  pairs.some(pair => pair.some(name => nameOf(name) !== name)) ? pairs.map(([a, b]) => /** @type {[string, string]} */ ([nameOf(a), nameOf(b)])) : pairs
);

/** Whether two pairs are of the same two, whichever is named first. */
export const isSamePair = ([a, b], [c, d]) => (a === c && b === d) || (a === d && b === c);

/**
 * @param {ReadonlyArray<Object & {pageName: string, series?: string, setName?: string, values: ArrayLike<number>, samples: import('./sample-means.js').PageSamples}>} pages -
 *   As they are listed
 * @param {{test: 't'|'ranks', pairs?: ReadonlyArray<[string, string]>|null}} asked - `pairs`: those to compare, by name; null: every one
 * @returns {{comparisons: SampleComparison[], tested: number, correction: 'Holm'|'Benjamini-Hochberg', canPass: boolean}}
 *   `tested`: how many the correction is over; `canPass`: false where the samples are too few for any pair to pass, whatever
 *   their values are
 */
export function compareSamples(pages, { test, pairs = null }) {
  const sharedOf = cellsShared(pages);
  const compared = pairsOf(pages)
    .filter(([a, b]) => pairs === null || pairs.some(pair => isSamePair(pair, [nameInPair(pages[a]), nameInPair(pages[b])])))
    .map(([a, b]) => {
      const { results, samples, within } = runSampleTests([pages[a], pages[b]]);
      const { testName, ...found } = results[TESTS[test]];
      const shared = sharedOf(a, b);
      const [pValue, interpretation] = shared === 0 ? [found.pValue, found.interpretation] : [NaN, `Not tested: they share ${formatCountOf(shared, 'cell')}`];
      return {
        pages: /** @type {[number, number]} */ ([a, b]), names: /** @type {[string, string]} */ ([nameInPair(pages[a]), nameInPair(pages[b])]),
        within: pages[a].series === undefined ? null : pages[a].pageName, testName, pValue, why: interpretation, samples, paired: within,
      };
    });
  const split = pages.some(({ series }) => series !== undefined);
  const { adjustedPValues, testedCount: tested } = (split ? benjaminiHochbergAdjusted : holmAdjusted)(compared.map(({ pValue }) => pValue));
  // Benjamini and Hochberg leave p-values that are all the same as they are; Holm's smallest is taken times them all.
  const most = LEVELS[0].most / (split ? 1 : Math.max(1, tested));
  return {
    comparisons: compared.map((one, at) => ({ ...one, adjustedP: adjustedPValues[at] })),
    tested,
    correction: split ? 'Benjamini-Hochberg' : 'Holm',
    canPass: test !== 'ranks' || compared.some(({ pages: [a, b], paired }) => leastOfRanks(paired, pages[a].samples.names.length, pages[b].samples.names.length) <= most),
  };
}
