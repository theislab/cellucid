/**
 * @fileoverview What is said of a design of samples (`sample-design.js`):
 * the model it is, as R writes one, what it left out, and why one cannot be
 * fit: the sentences that hold wherever samples are tested (`DESIGN_SENTENCES`,
 * an analysis's and Compute's), and the facts of an analysis's own
 * (`shared/run-refusals.js`, the same for the line above Run, a category's
 * line of a result, and an agent).
 *
 * @module analysis/stats/sample-design-words
 */

import { countNoun, formatCount, formatCountOf, formatNamesTogether } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { listNames, quoteName } from '../../actions/targets/names.js';
import { LEAST_SAMPLES } from './sample-design.js';

/**
 * @typedef {Object} DesignNames
 * @property {string} replicates - The field the samples are read from
 * @property {number} minCells - The fewest cells a sample is tested with
 * @property {ReadonlyArray<string>} groups - The groups compared, by place (of a number: the one it is followed in; of two responses to one: the two categories)
 * @property {string|null} compared - The field compared: the groups', or the number's; null of pages
 * @property {ReadonlyArray<string>} asked - The fields a value was asked of
 * @property {string} [label] - What the form calls the option that names the samples (Replicates when omitted)
 */

/**
 * Why samples cannot be tested, whichever test asks: each a sentence of its
 * facts, a name out of the data marked. The first few words, with no name,
 * are what a line has room for (`utils/sentences.js`).
 *
 * @type {Readonly<Record<'confounded'|'number-of-donors'|'number-of-cells'|'saturated'|'field-differs', (facts: Record<string, any>) => string>>}
 */
export const DESIGN_SENTENCES = Object.freeze({
  confounded: ({ fields, compared, one }) => {
    const [out, others] = [listNames(fields), compared === null ? 'the groups' : quoteName(compared)];
    return `Cannot be told apart. ${one === null ? `Over the samples ${out} and ${others} change together` : `Every sample of ${quoteName(one.group)} is ${quoteName(one.category)} in ${quoteName(one.field)}`}, so what ${out} ${fields.length === 1 ? 'does' : 'do'} looks the same as what ${others} ${compared === null ? 'do' : 'does'}: take ${out} out of Adjust for.`;
  },
  'number-of-donors': ({ field, compared }) =>
    `Cannot be told apart. ${quoteName(compared)} is the same in all cells of each ${quoteName(field)}, so what it does looks the same as what those paired do: turn Pair samples off.`,
  'number-of-cells': ({ name }) =>
    `Not a number of the samples. ${quoteName(name)} changes from one cell to the next: choose one of the samples, such as age, dose or days.`,
  saturated: ({ samples, columns }) =>
    `Too few samples. ${formatCountOf(samples, 'sample')} for the ${formatCountOf(columns, 'column')} of the model leave nothing to judge by: adjust for fewer fields, or compare more samples.`,
  'field-differs': ({ name, sample, compared, responses = false }) =>
    `It differs within a sample. The cells of ${quoteName(sample)} hold several values of ${quoteName(name)}, ${responses ? 'and two responses to a number are compared over samples of one value each: choose another number, or another field (Replicates)'
      : compared ? 'which Pair samples follows within each: turn it on, or choose another number'
        : 'and only a field of the samples can be adjusted for: take it out of Adjust for'}.`,
});

/**
 * Why a field of the cells is none of the samples, as a run refuses it: its
 * code and what its sentence says.
 *
 * @param {{name: string, use: 'adjusted for'|'compared'|'in responses'|'of cells'}} differs - `sample-design.js` `layOutSamples`'s
 * @param {string} sample - The sample whose cells hold several values, by name
 * @returns {{code: string, facts: Record<string, any>}}
 */
export const differsRefusal = ({ name, use }, sample) => (use === 'of cells' ? { code: 'samples-number-of-cells', facts: { name } }
  : { code: 'samples-field-differs', facts: { name, sample, compared: use !== 'adjusted for', ...(use === 'in responses' ? { responses: true } : {}) } });

/** Of samples paired along a number: which of them the test follows. */
export const atSeveralValues = number => `with two values of ${number} or more`;

/**
 * What a number followed within samples takes for granted: one change for all
 * of them. Samples that each change at a rate of their own look like a change
 * of all more often than the p-value says.
 *
 * @param {string} number
 * @param {string} field - The field the samples are read from
 * @returns {string} A clause, for a sentence or the model's words
 */
export const takenAlikeWords = (number, field) => `the change along ${number} is taken to be alike in every ${field}; where they change at different rates, the test finds too much`;

/** `2 samples with no value of age`, or of one of several fields. */
const samplesWithoutValue = (count, fields) => `${formatCountOf(count, 'sample')} with no value of ${fields.length === 1 ? fields[0] : `one of ${formatNamesTogether(fields)}`}`;

/**
 * Of too few samples, those left out because a field asked for has no value
 * in them, a sentence after a space; '' for none.
 *
 * @param {{count: number, fields: ReadonlyArray<string>}|null} [without]
 * @returns {string}
 */
export const withoutValueSaid = (without = null) => (without === null ? '' : ` ${samplesWithoutValue(without.count, without.fields.map(quoteName))} ${without.count === 1 ? 'is' : 'are'} left out.`);

/**
 * Who is left out for having too few of something, a clause:
 * `Spleen left out: fewer than 2 samples`.
 *
 * @param {string} who
 * @param {string} least - What they would need: `2 samples`
 * @returns {string}
 */
export const tooFewWords = (who, least) => `${who} left out: fewer than ${least}`;

/** What a refusal knows of the samples left out for having no value (`withoutValueSaid`). */
const withoutValueOf = ({ withoutValue = 0 }, fields) => (withoutValue === 0 ? {} : { without: { count: withoutValue, fields: [...fields] } });

/**
 * Why a design cannot be fit, as the run refuses it: its code and what its
 * sentence says.
 *
 * @param {import('./sample-design.js').DesignRefusal} refusal
 * @param {DesignNames} names
 * @param {{groups: Array<{name: string, used: number, of: number}>, sample: {cells: number}}|null} [read] - The groups
 *   genes are read for fewer cells of than were asked
 * @returns {{code: string, facts: Record<string, any>}}
 */
export function designRefusal(refusal, { replicates, minCells, groups, compared, asked, label }, read = null) {
  const samples = { field: replicates, least: minCells, read, ...(label === undefined ? {} : { label }), ...withoutValueOf(/** @type {any} */ (refusal), asked) };
  /** @type {Record<string, (refusal: any) => Record<string, any>>} */
  const facts = {
    'few-samples': ({ units, needs }) => ({ ...samples, needs, groups: groups.map((name, group) => ({ name, samples: units[group] })) }),
    'few-pairs': ({ pairs }) => ({ ...samples, pairs, groups: groups.length, number: groups.length === 1 ? compared : null }),
    'few-groups': ({ groups: held }) => ({ ...samples, groups: held }),
    'few-of-reference': ({ units }) => ({ ...samples, reference: groups[0], samples: units[0] }),
    'few-of-number': ({ units }) => ({ ...samples, samples: units, compared }),
    'one-number': ({ group }) => ({ compared, group: group === null ? null : groups[group] }),
    'number-of-donors': () => ({ field: replicates, compared }),
    confounded: ({ fields, one }) => ({ fields, compared, one: one === null ? null : { ...one, group: groups[one.group] } }),
    saturated: ({ units, columns }) => ({ samples: units, columns }),
  };
  return { code: `samples-${refusal.code}`, facts: facts[refusal.code](refusal) };
}

/**
 * Why a category's samples cannot be tested on the cells genes are read
 * for, as the run refuses it; null where they can. What their every open
 * cell lacks too is said as if all were read: reading genes for more would
 * not mend it.
 *
 * @param {{read: LaidOut, open: LaidOut}} laidOut - The same groups over the cells read, and over every open one
 * @param {DesignNames} names
 * @param {{cells: number}|null} sample - The cells genes are read for; null: every one
 * @param {number} [category]
 * @param {ReadonlyArray<number>|null} [of] - The places of two of the groups: why they are not compared in a design that is fit,
 *   which left one of them out for its few samples; null: why no design is fit
 * @typedef {{designs: ReadonlyArray<{design: {offered: number[]}|null, refusal: import('./sample-design.js').DesignRefusal|null}>, units: import('./sample-units.js').SampleUnits}} LaidOut
 */
export function refusalOfRead({ read, open }, names, sample, category = 0, of = null) {
  const whyNot = ({ designs }) => (of === null ? designs[category]?.refusal ?? null : fewOffered(designs[category]?.design ?? null, of));
  const refusal = whyNot(read);
  if (refusal === null) return null;
  const places = of ?? names.groups.map((_, group) => group);
  const said = { ...names, groups: places.map(group => names.groups[group]) };
  const whole = whyNot(open);
  if (whole !== null) return designRefusal(whole, said);
  const cut = places.map(group => ({ name: names.groups[group], used: read.units.groups[category][group].cells, of: open.units.groups[category][group].cells })).filter(each => each.used < each.of);
  return designRefusal(refusal, said, sample === null || cut.length === 0 ? null : { groups: cut, sample: { cells: sample.cells } });
}

/** The refusal of a comparison of some groups of a design, one of which had too few samples to be in it; null where each had enough. */
function fewOffered(design, of) {
  const units = design === null ? [] : of.map(group => design.offered[group]);
  return units.some(count => count < LEAST_SAMPLES) ? { code: 'few-samples', units, needs: LEAST_SAMPLES } : null;
}

/**
 * The model as R writes its formula: `~ donor + sex + group`. With samples in
 * one group kept, the donor is no term of it.
 *
 * @param {{pairs: number, kept: number, adjusted: ReadonlyArray<string>}} design
 * @param {string} tested - `group`, or the number's field
 * @returns {string}
 */
export const designFormula = ({ pairs, kept, adjusted }, tested) => `~ ${[...(pairs > 0 && kept === 0 ? ['donor'] : []), ...adjusted, tested].join(' + ')}`;

/**
 * The model of two responses: `~ donor:category + donor:group + category:group`
 * where every donor is compared with itself.
 *
 * @param {{donors: {whole: number, part: number}|null, adjusted: ReadonlyArray<string>}} design
 * @param {string} followed - `group`, or the number's field
 * @returns {string}
 */
export function responsesFormula({ donors, adjusted }, followed) {
  const itself = `donor:category + donor:${followed}`;
  const [whole, part] = donors === null ? [0, 0] : [donors.whole, donors.part];
  const terms = whole > 0 && part === 0 ? [itself, ...adjusted] : [...(part > 0 ? ['donor'] : []), ...adjusted, 'category', followed];
  return `~ ${[...terms, `category:${followed}`].join(' + ')}${whole > 0 && part > 0 ? ` (and ${itself} for the donors with all four)` : ''}`;
}

/**
 * How a test of two responses took its donors, a clause: which form a run
 * takes follows from the samples alone.
 *
 * @param {{donors: {whole: number, part: number}|null, samples: ReadonlyArray<number>}} design
 * @returns {string}
 */
export function donorsWords({ donors, samples }) {
  if (donors === null) return `${formatCountOf(samples.reduce((sum, count) => sum + count, 0), 'sample')}, each by itself`;
  const { whole, part } = donors;
  if (part === 0) return `${formatCountOf(whole, 'donor')}, each compared with itself`;
  return whole === 0 ? `${formatCountOf(part, 'donor')}, each with a level of its own` : `${formatCountOf(whole, 'donor')} compared with ${countNoun(whole, 'itself', 'themselves')}, ${formatCount(part)} with ${countNoun(part, 'a level of its own', 'a level of their own')}`;
}

/**
 * With few donors more of the genes found are wrong than an adjusted p says:
 * one in so many at an adjusted p of 0.05, by how many samples there are
 * beyond the model's columns. From five beyond, it is about one in 20, as it
 * should be (developer doc 37, `analysis-responses-measured`).
 */
const ONE_WRONG_IN = Object.freeze({ 1: 3, 2: 5, 3: 12, 4: 12 });

/** Who is compared, in a word or two: the donors, or samples no donor is told of. */
const comparedIn = ({ donors, samples }) => (donors === null ? formatCountOf(samples.reduce((sum, count) => sum + count, 0), 'sample') : formatCountOf(donors.whole + donors.part, 'donor'));

/**
 * What few donors make of the genes found where two responses are compared:
 * the line, and why. Null where an adjusted p keeps what it says, and where
 * no donor is told of, which finds next to nothing (`donorsSaid`).
 *
 * @param {{donors: {whole: number, part: number}|null, samples: ReadonlyArray<number>}} design
 * @param {{samples: number, columns: number}} fit
 * @returns {{line: string, words: string}|null}
 */
export function fewDonorsDoubt(design, fit) {
  const oneIn = design.donors === null ? undefined : ONE_WRONG_IN[fit.samples - fit.columns];
  if (oneIn === undefined) return null;
  return {
    line: `${comparedIn(design)}: 1 in ${formatCountOf(oneIn, 'gene')} found may be wrong`,
    words: `In simulated data with as few, about 1 in ${oneIn} of the genes found at an adjusted p of 0.05 was wrong, where 1 in 20 should be, and more where donors differ much in this difference itself. Take the genes as candidates.`,
  };
}

/**
 * How a test of two responses took its donors, in a sentence, and what it
 * means where it could tell of none.
 *
 * @param {{donors: {whole: number, part: number}|null, samples: ReadonlyArray<number>}} design
 * @returns {string}
 */
export const donorsSaid = design => `${upperFirst(donorsWords(design))}.${design.donors !== null ? '' : ' No donor gave enough samples to be compared with itself, so only large differences are found: in simulated data of twofold ones next to none was, and many of the few genes named were wrong.'}`;

/**
 * What the form says of two responses before a run: how many donors are
 * compared and what it takes, or, of few, how many of the genes found may be
 * wrong. The first sentence is the line.
 *
 * @param {{donors: {whole: number, part: number}|null, samples: ReadonlyArray<number>, fitUnits: Int32Array, columns: number}} design
 * @param {{line: string, words: string}} time - What the fits take (`compute/price-said.js` `timeSaid`)
 * @returns {string}
 */
export function responsesNotice(design, time) {
  const doubt = fewDonorsDoubt(design, { samples: design.fitUnits.length, columns: design.columns });
  return [
    `${doubt === null ? `${comparedIn(design)} · ${time.line}` : doubt.line}.`,
    ...(doubt === null ? [] : [doubt.words]),
    donorsSaid(design),
    ...(design.donors === null ? [] : ['The difference of two changes carries the error of both, so more genes may differ than it finds: of twofold differences, simulated, 3 donors found 6%, 5 half and 8 four in five.']),
    `Each gene is fit as counts, ${time.words} on this device.`,
  ].join(' ');
}

/**
 * What a design left out of what was asked, each a clause: fields that say
 * nothing more, samples with no value of one, samples with no pair (of a
 * number followed within each: with one value of it), and of two responses
 * the donors that say nothing beside the others, by name.
 *
 * @param {{adjusted: ReadonlyArray<string>, saysNothing: ReadonlyArray<string>, withoutValue: number, unpaired: number, pairs: number, kept: number, donors?: {leftOut: string[]}|null}} design
 * @param {ReadonlyArray<string>} fields - The fields a value was asked of
 * @param {string|null} [number] - The number followed
 * @returns {string[]}
 */
export function designLeftOutWords({ saysNothing, withoutValue, unpaired, pairs, kept, donors = null }, fields, number = null) {
  const alone = donors?.leftOut ?? [];
  return [
    ...(saysNothing.length === 0 ? [] : [`${formatNamesTogether(saysNothing)} ${countNoun(saysNothing.length, 'says', 'say')} nothing the ${pairs > 0 && kept === 0 ? 'pairs do' : 'rest of the model does'} not say already, and ${countNoun(saysNothing.length, 'is', 'are')} left out`]),
    ...(withoutValue === 0 ? [] : [`${samplesWithoutValue(withoutValue, fields)} left out`]),
    ...(alone.length > 0 ? [`${alone.join(', ')} left out: ${countNoun(alone.length, 'a donor', 'donors')} with one sample here ${countNoun(alone.length, 'says', 'say')} nothing beside those with several`]
      : unpaired === 0 ? [] : [`${formatCountOf(unpaired, 'sample')} ${number === null ? 'in one group' : `with one value of ${number}`} only left out`]),
  ];
}
