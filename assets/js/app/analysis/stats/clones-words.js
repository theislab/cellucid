/**
 * @fileoverview What a Clones result says of itself: its numbers in words,
 * the tables of its groups and of its largest clones, and what a test of
 * theirs could not do. Whatever shows a result (the panel, the expanded view,
 * a CSV, an agent) reads its words and its rows here, so that all agree.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/clones-words
 */

import { exp, log } from '../../../numerics/det-math.js';
import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatNames, formatNamesTogether, formatPercent } from '../../../utils/format-units.js';
import { firstSentence } from '../../../utils/sentences.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { refusalSentence } from '../shared/run-refusals.js';
import { designFormula } from './sample-design-words.js';
import { LEAST_REPEATED, PRIOR, pairsIn } from './clones-run.js';

/** The two numbers of a group in a sample: what each is called, and what its change is. */
export const CLONE_NUMBERS = Object.freeze({
  same: Object.freeze({ title: 'Same clone', change: 'times the chance', column: 'same_clone' }),
  expanded: Object.freeze({ title: 'Expanded', change: 'the odds', column: 'expanded' }),
});

/** At or below it a group differs. */
export const DIFFERS_AT = 0.05;

/** `one of 2 cells or more` */
const ofSize = from => `of ${formatCountOf(from, 'cell')} or more`;

/** What each number is, a sentence or two. */
export const numberWords = {
  same: (/** @type {any} */ _full = null) => 'The chance that two of a group\'s cells in a sample are of one clone (Simpson 1949, the form without bias). It does not move with the number of cells read, and the largest clones rule it.',
  expanded: ({ expandedFrom, run }) =>
    `The share of a group's cells in a clone ${ofSize(expandedFrom)} in their sample, as expected were ${formatCountOf(run.readAt, 'cell')} read in every sample, the fewest any has (Hurlbert 1971). So samples read to different depths can be compared; at more cells every share would be higher.`,
  shared: ({ run, groups }) => `How alike the clones of two groups are, in each sample and averaged over them: 0 with none in common, about 1 for two parts of one population (Morisita 1959). It does not move with the number of cells read.${
    run.sharing === null || run.sharing.unsaid === 0 ? '' : ` ${formatCount(run.sharing.unsaid)} of ${formatCount(groups.length * (groups.length - 1) / 2)} pairs of groups have none: a sample says it from ${LEAST_REPEATED} clones with 2 cells or more in one of the two.`}`,
};

/** The groups a result has numbers of, by place. */
export const groupsCounted = ({ run }) => [...new Set(run.units.group)];

/** The units of a group in a condition. */
const unitsOf = ({ units }, group, condition) => Array.from(units.group.keys()).filter(at => units.group[at] === group && units.condition[at] === condition);

/** How a group stands over the samples of a condition: the geometric mean of the chance, as its test reads it, and the mean of the shares. NaN of none. */
export function groupIn({ run, conditions }, group, condition) {
  const units = unitsOf(run, group, conditions.length === 0 ? 0 : condition);
  if (units.length === 0) return { samples: 0, same: NaN, expanded: NaN };
  const mean = of => units.reduce((sum, at) => sum + of(at), 0) / units.length;
  return {
    samples: units.length,
    same: exp(mean(at => log((run.units.same[at] * pairsIn(run.units.cells[at]) + PRIOR) / pairsIn(run.units.cells[at])))),
    expanded: mean(at => run.units.expanded[at]),
  };
}

/** The cells of a group with a clone, over its samples, and how many clones they are of in each, added up. */
export function groupHolds({ run: { units } }, group) {
  const own = Array.from(units.group.keys()).filter(at => units.group[at] === group);
  const sum = of => own.reduce((total, at) => total + of[at], 0);
  return { units: own.length, cells: sum(units.cells), clones: sum(units.clones) };
}

/** The comparisons a test holds, each a condition over the first: of two that of the test, of more with a reference each. */
export function comparisonsIn({ conditions }, test) {
  if (test === null) return [];
  return conditions.length === 2 ? [{ condition: 1, ...test }] : test.against ?? [];
}

/** How many groups differ in a number, of those tested. */
const groupsThatDiffer = ({ adjustedP }) => ({ differ: adjustedP.filter(p => p <= DIFFERS_AT).length, tested: adjustedP.filter(Number.isFinite).length });

/** `2 of 8 groups differ`; `No group tested`. */
export function differWords(test) {
  const { differ, tested } = groupsThatDiffer(test);
  return tested === 0 ? 'No group tested' : `${formatCount(differ)} of ${formatCountOf(tested, 'group')} ${countNoun(tested, 'differs', 'differ')}`;
}

/** The samples each condition was tested with, over the groups: `5 to 8`. */
function samplesTested({ designs, conditions }) {
  return conditions.map((_, condition) => {
    const counts = designs.flatMap(design => (design === null || design.samples[condition] === 0 ? [] : [design.samples[condition]]));
    return counts.length === 0 ? '0' : Math.min(...counts) === Math.max(...counts) ? formatCount(counts[0]) : `${formatCount(Math.min(...counts))} to ${formatCount(Math.max(...counts))}`;
  });
}

/** What was compared, a sentence. */
export function comparedWords(full) {
  const { conditions, reference, fields, designs } = full;
  const counts = samplesTested(full);
  const named = conditions.map((name, at) => `${name} (${counts[at]} ${counts[at] === '1' ? 'sample' : 'samples'})`);
  const sides = reference !== null && conditions.length > 2 ? `${formatNamesTogether(named.slice(1))}, each against ${named[0]}`
    : conditions.length === 2 ? `${named[1]} against ${named[0]}` : `Any difference among ${formatNamesTogether(named)}`;
  const pairs = Math.max(0, ...designs.map(design => design?.pairs ?? 0));
  return `${sides}${fields.groups === '' ? '' : `, in each ${fields.groups}`}, by the samples (${fields.samples})${pairs === 0 ? '' : ', each compared with itself'}.`;
}

/** The test, as a methods section says it. */
export function testWords(full) {
  const { conditions, reference, designs, fields } = full;
  const design = designs.find(each => each !== null);
  if (design === undefined) return null;
  const statistic = conditions.length === 2 ? 't-test' : reference === null ? 'F-test' : 'F-test, and a t-test of each condition against the reference';
  return `linear model over the samples (${designFormula(design, fields.condition)}), ${statistic}, on the logarithm of the chance and on the logit of the expected share`;
}

/** Why a group has no test, or null. */
export const notTestedWords = ({ refusals }, group) => (refusals[group] === null ? null : refusalSentence(refusals[group].code, refusals[group].facts));

/** Who was left out for too few cells, each clause a group or a number of them. */
export function fewCellsWords({ run, groups, samples, minCells }) {
  if (run.few.length === 0) return null;
  const counted = new Set(run.units.group);
  const byGroup = new Map();
  for (const { group, sample } of run.few) byGroup.set(group, [...(byGroup.get(group) ?? []), sample]);
  const none = [...byGroup.keys()].filter(group => !counted.has(group)).map(group => groups[group]);
  const some = [...byGroup].filter(([group]) => counted.has(group)).map(([group, left]) =>
    `${groups.length === 1 ? '' : `${groups[group]} in `}${left.length <= 3 && samples !== null ? formatNames(left.map(sample => samples[sample])) : formatCountOf(left.length, 'sample')}`);
  return [
    `Fewer than ${formatCountOf(minCells, 'cell')} with a clone`,
    [...(none.length === 0 ? [] : [`${none.length <= 6 ? formatNames(none) : formatCountOf(none.length, 'group')} in every sample`]), ...(some.length <= 8 ? some : [`${formatCountOf(some.length, none.length === 0 ? 'group' : 'more group')} in some samples`])].join('; '),
  ].join(': ');
}

/** The cells the numbers are of: `12,576 of 19,967 cells have a clone, 6,393 clones.` */
export const cellsWords = ({ cellsOfClone, cellsCounted, clones }) =>
  `${formatCount(cellsOfClone)} of ${formatCountOf(cellsCounted, 'cell')} ${countNoun(cellsOfClone, 'has', 'have')} a clone, ${formatCountOf(clones, 'clone')} in all.`;

/** Cell Ranger numbers the clonotypes of every run anew: one name is then another clone in each. */
const NUMBERED_PER_RUN = /^(raw_)?clonotype_?\d+$/i;
export const isNumberedPerRun = names => names.length > 0 && names.every(name => NUMBERED_PER_RUN.test(name));

/**
 * The table of the groups: a row a group, in the order given.
 *
 * @param {Object} full - A Clones result
 * @param {ReadonlyArray<number>} order - The groups' places
 * @returns {{columns: string[], rows: Array<Array<string|number|null>>}} A number there is none of is NaN
 */
export function groupTable(full, order) {
  const { run, groups, conditions } = full;
  const several = conditions.length > 2;
  const [sides, numbers] = [conditions.length === 0 ? [['', 0]] : conditions.map((name, at) => [`_${name}`, at]), Object.entries(CLONE_NUMBERS)];
  const compared = Object.fromEntries(numbers.map(([key]) => [key, comparisonsIn(full, run.test?.[key] ?? null)]));
  const columns = ['group', 'cells', 'clones', ...sides.map(([ending]) => `samples${ending}`)];
  for (const [key, { column }] of numbers) {
    columns.push(...sides.map(([ending]) => `${column}${ending}`));
    if (run.test === null) continue;
    for (const { condition } of compared[key]) {
      const over = `${conditions[condition]}_over_${conditions[0]}`;
      columns.push(`${column}_${key === 'same' ? 'ratio' : 'odds_ratio'}_${over}`, ...(several ? [`${column}_p_value_${over}`, `${column}_p_adjusted_${over}`] : []));
    }
    columns.push(...['p_value', 'p_adjusted'].map(name => `${column}_${name}${several && compared[key].length > 0 ? '_any' : ''}`));
  }
  const rows = order.map(group => {
    const holds = groupHolds(full, group);
    const stands = sides.map(([, condition]) => groupIn(full, group, condition));
    return [
      groups[group], holds.cells, holds.clones, ...stands.map(({ samples }) => samples),
      ...numbers.flatMap(([key]) => [
        ...stands.map(stand => stand[key]),
        ...(run.test === null ? [] : [
          ...compared[key].flatMap(one => [one.change[group], ...(several ? [one.pValue[group], one.adjustedP[group]] : [])]),
          run.test[key].pValue[group], run.test[key].adjustedP[group],
        ]),
      ]),
    ];
  });
  return { columns, rows };
}

/** The samples of every group, a row each, for a file. */
export function samplesTable({ run, groups, samples, conditions }) {
  const { units, readAt } = run;
  return {
    columns: ['group', 'sample', ...(conditions.length === 0 ? [] : ['condition']), 'cells', 'clones', 'same_clone', `expanded_at_${readAt}_cells`, 'expanded_as_read'],
    rows: Array.from(units.group, (group, at) => [
      groups[group], samples === null ? '' : samples[units.sample[at]], ...(conditions.length === 0 ? [] : [conditions[units.condition[at]]]),
      units.cells[at], units.clones[at], units.same[at], units.expanded[at], units.asRead[at],
    ]),
  };
}

/** The largest clones, a row each: its cells, in how many samples, the most in one, the group most of them are of, its receptors. */
export function clonesTable({ largest, groups, receptors }, rows = largest.names.length) {
  return {
    columns: ['clone', 'cells', 'samples', 'most_in_a_sample', 'group', 'cells_of_group', ...receptors.map(({ name }) => name)],
    rows: largest.names.slice(0, rows).map((name, at) => [
      name, largest.cells[at], largest.samples[at], largest.largest[at], largest.group[at] < 0 ? '' : groups[largest.group[at]], largest.groupCells[at], ...receptors.map(({ of }) => of[at]),
    ]),
  };
}

/** Every two groups that share clones, the most alike first. */
export function sharingTable({ run, groups }) {
  const rows = [];
  if (run.sharing !== null) {
    const { shared, samples } = run.sharing;
    for (let one = 0; one < groups.length; one++) {
      for (let other = one + 1; other < groups.length; other++) {
        const at = one * groups.length + other;
        if (samples[at] > 0) rows.push([groups[one], groups[other], shared[at], samples[at]]);
      }
    }
  }
  return { columns: ['group', 'other_group', 'shared', 'samples'], rows: rows.sort((a, b) => b[2] - a[2]) };
}

/** What the note of the field of clones says beyond its short first sentence, or all of it. */
export const noteWords = note => note.slice(firstSentence(note).length).trim() || note;

/** What a run did, in the words of a methods section. */
export function clonesRunWords(full) {
  const { fields, conditions, run, expandedFrom, minCells } = full;
  const test = testWords(full);
  return [
    `clones of ${PLAIN_QUOTE(fields.clones)}, ${formatCountOf(full.cellsOfClone, 'cell')}${fields.groups === '' ? '' : `, in each ${PLAIN_QUOTE(fields.groups)}`}${full.samples === null ? '' : `, samples of ${PLAIN_QUOTE(fields.samples)} with ${formatCountOf(minCells, 'cell')} or more`}`,
    ...(full.note === null ? [] : [lowerFirst(noteWords(full.note)).replace(/\.$/, '')]),
    `the chance that two cells are of one clone (Simpson 1949, unbiased) and the share of cells in clones ${ofSize(expandedFrom)} expected at ${formatCountOf(run.readAt, 'cell')} a sample (Hurlbert 1971)`,
    ...(run.sharing === null ? [] : ['sharing between groups by Morisita\'s index (1959)']),
    ...(test === null ? [] : [`${conditions.map(PLAIN_QUOTE).join(' against ')}: ${test}`]),
  ].join('; ');
}

/** A share as a table writes it: two figures, however small it is, and no exponent. */
export function shareText(share) {
  const percent = share * 100;
  return formatPercent(percent, percent === 0 ? 0 : Math.max(0, Math.min(6, 1 - Math.floor(Math.log10(percent)))));
}
