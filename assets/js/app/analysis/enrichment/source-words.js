/**
 * @fileoverview The words of what Enrichment reads of a result of genes
 * (`enrichment-source.js`): what a contrast is called, where a gene is
 * higher, and what the result says of its cells that holds for an enrichment
 * of it too. Words only: no number of an enrichment depends on them, so the
 * code fingerprint of Enrichment leaves this module out
 * (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/enrichment/source-words
 */

import { markerGroupName } from '../genes-panel/expression-matrix-builder.js';
import { categoriesLacking, categoriesUnreadWords, groupNames, runTitle, samplesReadOf } from '../stats/differential-words.js';
import { describeGroupsUnread, describeSamplesUnread } from '../shared/gene-sample-cells.js';
import { formatCount, formatCountOf, formatNames, formatSignificant } from '../../../utils/format-units.js';

/** What a result made on a sample of the cells says of it, for a result made of it. */
const sampleNote = geneSample => (
  geneSample == null ? [] : [`Its genes were read for ${formatCount(geneSample.cells)} of ${formatCountOf(geneSample.of, 'cell')}.`]
);

/** Where a gene is higher: a group against the rest, or against the reference group. @param {string} name */
export const sidesOfGroup = name => ({ up: `Higher in ${name}`, down: `Lower in ${name}` });

/** Where a gene is higher: with a gene program, in the cells that use it more. @param {string} name */
export const sidesOfProgram = name => ({ up: `Higher with ${name}`, down: `Lower with ${name}` });

/** The genes a Differential expression's lists are of, by its question. */
export const LISTED_GENES = Object.freeze({ groups: 'the genes higher on each side', any: 'the genes that differ', number: 'the genes that rise and those that fall', responses: 'the genes that change more in each category' });

/**
 * What a Differential expression compared, and what a gene of a positive and
 * of a negative change does in it.
 *
 * @param {Object} summary - The comparison's, or of a run that compares each group with one, the run's with that `reference`
 * @param {string|null} each - The field each category of which was tested by itself
 * @returns {{name: string, up: string, down: string}}
 */
export function contrastWords(summary, each) {
  const { question, groupAName, groupBName, compared, number, reference = null, responses } = summary;
  const [up, down] = question === 'groups' ? [`Higher in ${groupAName}`, `Higher in ${groupBName}`]
    : question === 'responses' ? responses.categories.map(category => `Change higher in ${category}`)
    : question === 'number' ? [`Rises with ${number}`, `Falls with ${number}`] : [`Differs in ${compared}`, `Differs in ${compared}`];
  return { name: `${runTitle({ summary, reference: reference ?? undefined })}${each === null ? '' : `, within each ${each}`}`, up, down };
}

/** A group of a result, or one of several comparisons, by its names: "T cell", "Salmonella", "T cell · Salmonella". */
export const partName = ({ category, group }) => [category, group].filter(name => name !== null).join(' · ');

/**
 * One comparison of a run of several, in words: its name, as its column has
 * it, and where a gene of a positive and of a negative change is higher.
 *
 * @param {{category: string|null, group: string|null}} part - The category it was tested within, and the group compared with the reference
 * @param {{up: string, down: string}} contrast - Of the run's one comparison (`contrastWords`), where no group is
 * @returns {{name: string, up: string, down: string}}
 */
export function partWords(part, contrast) {
  const { category, group } = part;
  const { up, down } = group === null ? contrast : sidesOfGroup(group);
  const within = category === null ? '' : `${category}: `;
  return { name: partName(part), up: `${within}${up}`, down: `${within}${down}` };
}

/**
 * What the names in a source's words are of, kept with an enrichment so its
 * words can be said again when one is renamed (`shared/result-names.js`): of
 * marker genes the reference group, of a comparison what was compared; the
 * sample its genes were read for and what it is without because of that
 * (`unread`: groups by name, the samples of one test, or how many of the
 * categories tested); and by field the digest of the numbered groups they
 * are (`of`). The words of gene programs name nothing of the dataset.
 *
 * @param {'markers'|'differential'|'programs'} analysis
 * @param {any} result - As `enrichment-source.js` reads it
 * @param {ReadonlyArray<{key: string, digest: string|null}>} arrays - What that result read of the cells (its provenance's)
 * @returns {Record<string, any>|null} Null of programs
 */
export function comparedBy(analysis, result, arrays) {
  if (analysis === 'programs') return null;
  const of = Object.fromEntries(arrays.filter(({ key, digest }) => key.startsWith('obs/') && digest !== null).map(({ key, digest }) => [key.slice('obs/'.length), digest]));
  const sampleOf = sample => (sample == null ? null : { cells: sample.cells, of: sample.of });
  if (analysis === 'markers') {
    const reference = result.stats.groups.find(group => group.reference === true) ?? null;
    return { reference: reference === null ? null : markerGroupName(reference), geneSample: sampleOf(result.metadata.geneSample), unread: result.metadata.unreadGroups.map(({ name }) => name), of };
  }
  const { question, compared, number, within, replicates, geneSample } = result.summary;
  return {
    question, compared, number, reference: result.reference ?? null, within: structuredClone(within), geneSample: sampleOf(geneSample), of,
    replicates: replicates === null ? null : { field: replicates.field, asked: [...replicates.asked], least: replicates.minCellsPerSample },
    unread: replicates === null || geneSample == null ? null : result.categories === undefined ? { groups: groupNames(result.summary), samples: samplesReadOf(replicates) } : categoriesLacking(result.categories),
    ...(question === 'groups' ? { groupAName: result.summary.groupAName, groupBName: result.summary.groupBName, sides: structuredClone(result.summary.sides) } : {}),
    ...(question === 'responses' ? { responses: structuredClone(result.summary.responses) } : {}),
    // Which groups were compared with the reference: of one, it is named.
    ...(result.reference === undefined ? {} : { groups: structuredClone(result.summary.groups) }),
  };
}

/**
 * A Marker genes result's.
 * @param {Record<string, any>} compared - `comparedBy`'s: the group it compared with (null: the rest), and what genes were read for
 * @returns {string|null}
 */
export const markersNotes = ({ reference, geneSample, unread }) => [
  ...(reference === null ? [] : [`Each group was compared with ${reference}.`]),
  ...sampleNote(geneSample),
  ...(unread.length === 0 ? [] : [describeGroupsUnread(unread, geneSample)]),
].join(' ') || null;

/**
 * The samples a Differential expression, or a category of one, was tested without; null where it had every one.
 * @param {Record<string, any>} compared - `comparedBy`'s
 */
const unreadNote = ({ replicates, geneSample, unread }) => (unread === null ? null : 'samples' in unread
  ? describeSamplesUnread(unread.samples, { groups: unread.groups, field: replicates.field, least: replicates.least, sample: geneSample }) : categoriesUnreadWords(unread));

/**
 * A gene programs result's: how it was found, and what a small p-value of
 * its genes does not say.
 * @param {number} programs
 * @param {number} cells
 * @param {number|null} stability
 * @returns {string}
 */
export const programsNotes = (programs, cells, stability) => (
  `${formatCountOf(programs, 'program')} of ${formatCountOf(cells, 'cell')}${stability === null ? '' : `, stability ${formatSignificant(stability, 2)}`}. A small p-value says the genes of a program belong together, not that other donors have it.`
);

/**
 * A Differential expression result's.
 * @param {Record<string, any>} compared - `comparedBy`'s: what said which sample a cell is of (`replicates`; null: each cell counted),
 *   and what genes were read for
 * @returns {string|null}
 */
export function differentialNotes(compared) {
  const { replicates, geneSample } = compared;
  const without = unreadNote(compared);
  return [
    ...(replicates === null ? [] : [`The samples of ${replicates.field} were compared, not the cells${replicates.asked.length === 0 ? '' : `, adjusted for ${formatNames(replicates.asked)}`}.`]),
    ...sampleNote(geneSample),
    ...(without === null ? [] : [without]),
  ].join(' ') || null;
}
