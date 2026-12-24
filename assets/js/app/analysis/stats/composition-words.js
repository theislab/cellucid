/**
 * @fileoverview What Composition says of its test (`composition-tests.js`) to
 * a person and an agent alike: the test and what it adjusted for, the model
 * as R writes it, what was asked and is not in it, and which types were not
 * tested and why.
 *
 * @module analysis/stats/composition-words
 */

import { formatCount, formatCountOf, formatNamesTogether, formatSignificant } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { againstReference } from '../../../words/over-reference.js';
import { MOST_MOVERS } from './composition-closure.js';
import { MIN_PAIRS_WITH_CELLS, NO_CELLS, NO_VARIATION, ONLY_TYPE, PRIOR_COUNT, TOO_FEW_PAIRS, comparisonsOf } from './composition-tests.js';
import { LEAST_SAMPLES } from './sample-design.js';
import { atSeveralValues, designFormula, designLeftOutWords, takenAlikeWords, tooFewWords } from './sample-design-words.js';

/** What the linear model is of, by the method. */
const MODELED = Object.freeze({ logit: 'logit proportions', clr: 'centered log-ratios' });

/** What the logarithm of a share is taken with (`composition-tests.js` `transformedProportions`), wherever shares are compared. */
export const priorCountWords = () => `prior count ${PRIOR_COUNT} in a sample of the average size, in proportion to its size in the others`;

/** Whether any type was tested. */
const testedAny = test => test.pValue.some(p => !Number.isNaN(p));

/**
 * Which cells a sample's shares are of, said after the word for them: ` without NK cells`, or where more types are left
 * out ` of 3 of 9 cell types`; nothing where none is.
 *
 * @param {{types: string[], without: string[]}} composition
 * @returns {string}
 */
export function amongWords({ types, without }) {
  if (without.length === 0) return '';
  return without.length <= MOST_MOVERS ? ` without ${formatNamesTogether(without)}` : ` of ${formatCount(types.length)} of ${formatCountOf(types.length + without.length, 'cell type')}`;
}

/** The label of what is said of a type that moves the shares of the others. */
export const SHARES_SUM = 'Shares sum to 100%';

/**
 * That a type that changes moves the shares of the others, a sentence.
 *
 * @param {ReadonlyArray<{name: string, rises: boolean}>} movers
 * @param {string} [where] - Of which comparison, or along what: ` with age`
 * @returns {string}
 */
export function sharesSumWords(movers, where = '') {
  const [up, down] = [true, false].map(way => movers.filter(({ rises }) => rises === way).map(({ name }) => name));
  const change = (names, of, one, many) => (names.length === 0 ? [] : [`${of} of ${formatNamesTogether(names)} ${names.length === 1 ? one : many}`]);
  const changes = [
    ...change(up, up.length === 1 ? 'the share' : 'the shares', 'rises', 'rise'),
    ...change(down, up.length > 0 ? 'that' : down.length === 1 ? 'the share' : 'the shares', 'falls', 'fall'),
  ];
  return `A sample's shares sum to 100%: as ${changes.join(' and ')}${where}, ${changes.length === 2 ? 'the others move with them' : up.length > 0 ? 'the others fall' : 'the others rise'}.`;
}

/**
 * The types called only because another changed (`composition-closure.js`),
 * and the run that tests the others alone: a caution for all the comparisons
 * the same types moved.
 *
 * @param {{types: string[], conditions: string[], number: {name: string}|null, fields: {cellTypes: string}, moved: import('./composition-closure.js').Moved[], test: import('./composition-tests.js').CompositionTest|null}} composition
 * @returns {import('./replicate-words.js').ReplicateCaution[]}
 */
export function movedCautions({ types, conditions, number, fields, moved, test }) {
  /** @type {Map<string, import('./composition-closure.js').Moved[]>} */
  const byMovers = new Map();
  for (const found of moved) {
    const key = JSON.stringify([...found.movers].sort((a, b) => a.type - b.type));
    byMovers.set(key, [...(byMovers.get(key) ?? []), found]);
  }
  const several = (test?.against?.length ?? 1) > 1;
  return [...byMovers.values()].map(of => {
    const movers = of[0].movers.map(({ type, rises }) => ({ name: types[type], rises }));
    const names = movers.map(({ name }) => name);
    const inCondition = ({ condition }) => (several ? `in ${conditions[condition]} ` : '');
    const left = of.map(found => `${inCondition(found)}for ${found.moved.map(type => types[type]).join(', ')}`);
    const where = number !== null ? ` with ${number.name}` : several ? ` in ${formatNamesTogether(of.map(({ condition }) => conditions[condition]))}` : '';
    return {
      label: SHARES_SUM,
      value: `${sharesSumWords(movers, where)} Among the other cells alone, no ${number === null ? 'difference' : 'change'} is found ${left.join('; ')}.`,
      tone: /** @type {'info'} */ ('info'),
      use: { label: `Test without ${formatNamesTogether(names)}`, options: { cellTypes: fields.cellTypes, onlyTypes: { mode: 'subset', ids: types.filter(name => !names.includes(name)) } } },
    };
  });
}

/** What a result followed along: the number's name, or null of conditions. @param {{number: {name: string}|null}} composition */
const followed = ({ number }) => number?.name ?? null;

/** Where the samples compared with themselves have their cells. */
export const inSeveral = composition => (composition.number !== null ? atSeveralValues(composition.number.name)
  : composition.conditions.length === 2 ? 'in both conditions' : 'in two conditions or more');

/**
 * The test in a clause: `Moderated t-test of logit proportions, adjusted for
 * sex and age`; of more than two conditions, what one test of them all asks:
 * `Moderated F-test of logit proportions, any difference`; of a number, what
 * it is followed along: `Moderated t-test of logit proportions along age`.
 *
 * @param {{method: string, conditions: string[], number: {name: string}|null, test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string}
 */
export function compositionTestWords({ method, conditions, number, test }) {
  const adjusted = test.model?.adjusted ?? [];
  return [
    test.model === null ? test.test : `${test.test} of ${MODELED[method]}${number === null ? '' : ` along ${number.name}`}`,
    ...(conditions.length > 2 && test.test !== 'none' ? ['any difference'] : []),
    ...(adjusted.length === 0 ? [] : [`adjusted for ${formatNamesTogether(adjusted)}`]),
  ].join(', ');
}

/**
 * The conditions compared, as they are named: two against each other, several each against the reference, or among
 * themselves; the reference, where there is one, first of them.
 *
 * @param {ReadonlyArray<string>} names
 * @param {{reference: string|null}} composition
 * @returns {string}
 */
export function sidesWords(names, { reference }) {
  if (reference === null) return `any difference among ${formatNamesTogether(names)}`;
  const [first, ...others] = names;
  return others.length === 1 ? againstReference(others[0], first) : `${formatNamesTogether(others)}, each against ${first}`;
}

/**
 * How each condition is compared with the reference, in a clause; null where
 * the test is of two conditions or there is no reference.
 *
 * @param {{method: string, conditions: string[], test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string|null}
 */
export function againstWords({ conditions, test }) {
  if (test.against === null) return null;
  const how = test.model === null ? test.against[0].test : `${test.against[0].test} in the same model`;
  return `each against ${conditions[0]} by itself: ${how}, corrected within each comparison`;
}

/**
 * What a person needs of the model to read its p-values, a sentence; null of
 * a test without one.
 *
 * @param {{method: string, test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string|null}
 */
export function sharedVarianceWords({ test }) {
  if (test.model === null || !testedAny(test)) return null;
  return test.model.shared === null
    ? 'With fewer than three cell types that vary there is no variance to share: each is judged by its own.'
    : 'How much samples differ is judged for each cell type with what the others say of it (propeller).';
}

/**
 * The model as limma writes it, for the Statistics and an agent; null of a
 * test without one.
 *
 * @param {{method: string, conditions: string[], number: {name: string}|null, fields: {samples: string, condition: string}, test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string|null}
 */
export function describeShareModel(composition) {
  const { method, fields, test } = composition;
  if (test.model === null) return null;
  const { adjusted, shared } = test.model;
  const samples = test.unitsPerCondition.reduce((sum, count) => sum + count, 0);
  const over = test.pairs === null ? `${formatCountOf(samples, 'sample')} of ${fields.samples}` : `the ${formatCountOf(test.pairs, 'sample')} of ${fields.samples} ${inSeveral(composition)} (each its own level, blocked)`;
  const formula = designFormula({ pairs: test.pairs ?? 0, kept: 0, adjusted }, fields.condition);
  const prior = shared === null ? 'no moderation (fewer than three types that vary)'
    : `eBayes(robust = TRUE): prior df d0 ${shared.priorDf === null ? 'infinite (the types vary alike, as far as chance tells)' : `= ${formatSignificant(shared.priorDf, 4)}`} from ${formatCountOf(shared.types, 'type')}`;
  return `propeller (speckle): limma lmFit of ${MODELED[method]} ${formula} over ${over}, then ${prior}; ${priorCountWords()}${composition.number === null || test.pairs === null ? '' : `; ${takenAlikeWords(composition.number.name, fields.samples)}`}`;
}

/**
 * What was asked and is not in the test, each a sentence: conditions of one
 * sample, of any test; fields that say nothing more, samples without a value
 * of one.
 *
 * @param {{conditions: string[], number: {name: string}|null, asked: string[], test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string[]}
 */
export function compositionLeftOut(composition) {
  const { conditions, asked, test } = composition;
  const { leftOut, model } = test;
  return [
    ...(leftOut.length === 0 ? [] : [tooFewWords(formatNamesTogether(leftOut.map(condition => conditions[condition])), formatCountOf(LEAST_SAMPLES, 'sample'))]),
    ...(model === null ? [] : designLeftOutWords({ ...model, pairs: test.pairs ?? 0, kept: 0 }, asked, followed(composition))),
  ].map(upperFirst);
}

/**
 * The types that were not tested, by why, each reason with its types: those
 * with cells that say nothing of a difference, and those without cells there.
 *
 * @param {{types: string[], samples: string[]|null, number: {name: string}|null, test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {Array<{label: string, value: string}>}
 */
export function typesNotTested({ types, samples, number, test }) {
  const { pairs, typeTest, model } = test;
  const adjusted = model?.adjusted ?? [];
  const untested = 'so not tested and not counted in the multiple-testing correction';
  const alike = number !== null ? 'A share the line passes through in every sample'
    : pairs === null ? `The same share in every sample${model === null ? '' : ' of a condition'}` : 'The same difference between the conditions in every pair';
  // Paired, what a type is judged by: a sample in two conditions, or at two values of the number.
  const [pair, side] = number === null ? ['pair', 'on either side'] : ['sample', `at any value of ${number.name}`];
  /** @type {Array<[string, (types: string) => string, string]>} */
  const reasons = [
    [ONLY_TYPE, () => 'Only one cell type', 'Every cell tested is of it, so it has no share to compare'],
    [NO_VARIATION, counted => `${counted} without variation`,
      `${alike}${adjusted.length === 0 ? '' : `, ${formatNamesTogether(adjusted)} taken out`}: nothing to tell a ${number === null ? 'difference' : 'change'} from chance by, ${untested}`],
    [NO_CELLS, counted => `${counted} without cells`, `No cells in the ${pairs !== null && number === null ? 'pairs' : samples === null ? 'conditions' : 'samples tested'}, ${untested}`],
    [TOO_FEW_PAIRS, counted => `${counted} in too few ${pair}s`,
      `Cells in fewer than ${MIN_PAIRS_WITH_CELLS} ${pair}s${adjusted.length === 0 ? '' : ', or in too few for what is adjusted for'}, ${untested} (a ${pair} without the type ${side} says nothing about it)`],
  ];
  return reasons.flatMap(([reason, label, value]) => {
    const names = types.filter((_, type) => typeTest[type] === reason);
    return names.length === 0 ? [] : [{ label: label(formatCountOf(names.length, 'type')), value: `${value}: ${names.join(', ')}` }];
  });
}

/**
 * That the model leaves a single number to judge chance by, and what the
 * p-values then rest on; null where it leaves more. A variance of one number
 * says next to nothing of itself: it leans on what the types share, which with
 * few types makes a change of chance look sure too often, and without a share
 * only a very large change is found.
 *
 * @param {{test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string|null}
 */
export function fewLeftWords({ test }) {
  if (test.model === null || test.model.left > 1) return null;
  const samples = test.unitsPerCondition.reduce((sum, count) => sum + count, 0);
  return `The model takes ${formatCount(samples - test.model.left)} numbers to say what the ${formatCountOf(samples, 'sample')} hold, which leaves 1 to judge chance by: ${test.model.shared === null ? 'only a very large change can be found' : 'the p-values rest on how much the other cell types vary'}. Test more samples.`;
}

/**
 * Why the samples have no test, in a sentence: too few of them in the
 * conditions, or with a value of what was asked.
 *
 * @param {{conditions: string[], number: {name: string}|null, reference: string|null, asked: string[], test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string}
 */
export function noTestWords(composition) {
  const { conditions, reference, asked, test } = composition;
  const known = asked.length === 0 ? '' : ` with a value of ${formatNamesTogether(asked)}`;
  const thereAre = count => `there ${count === 1 ? 'is 1' : `are ${formatCount(count)}`}`;
  if (test.refusal?.code === 'few-pairs') return `A paired test needs at least 2 samples ${inSeveral(composition)}${composition.number === null ? known : ''}: ${thereAre(test.refusal.pairs)}.`;
  if (test.refusal?.code === 'few-of-number') return `A number is followed over at least 3 samples${known}: ${thereAre(test.refusal.units)}.`;
  const units = test.refusal !== null && 'units' in test.refusal && Array.isArray(test.refusal.units) ? test.refusal.units : test.unitsPerCondition;
  const held = conditions.map((name, condition) => `${name} has ${formatCount(units[condition])}`).join(', ');
  return `A test across samples needs at least ${LEAST_SAMPLES} of them${known} in ${conditions.length === 2 ? 'both conditions' : reference === null ? 'two conditions' : `${reference}, the reference, and in another condition`}: ${held}.`;
}

/** What the model's number of a type is the log2 ratio of, by the method. */
const RATIO_OF = Object.freeze({ logit: 'the odds', clr: 'the proportion over the geometric mean of the types' });

/** Beside the line where it is pointed at: that it is no line through the points, where something is adjusted for; else nothing. */
export const lineBeside = ({ test }) => ((test.model?.adjusted.length ?? 0) === 0 ? '' : `At the average of ${formatNamesTogether(test.model.adjusted)}: it may pass beside the points`);

/**
 * What the line of a type over the number is, where a person may take it for
 * one through the points: these are the shares as they are.
 *
 * @param {{asked: string[], number: {name: string}|null, test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string}
 */
export function lineWords({ test }) {
  const { adjusted = [] } = test.model ?? {};
  if (adjusted.length === 0) return test.pairs === null ? 'The test\'s line' : 'The test\'s line, at the average of the samples paired';
  return `The test's line, at the average of ${formatNamesTogether(adjusted)}: the points are not adjusted, so it may pass beside them`;
}

/**
 * Which of two conditions compared a number over 0 is more of, or that a
 * share rises along a number, for an agent.
 *
 * @param {{method: string, conditions: string[], number: {name: string}|null, test: import('./composition-tests.js').CompositionTest}} composition
 * @returns {string}
 */
export function directionWords({ method, conditions, number, test }) {
  const modeled = test.model !== null;
  const ratio = RATIO_OF[method];
  if (number !== null) return `the model's difference is the log2 ratio of ${ratio} for 1 more of ${number.name}, what it adjusts for taken out; it and the statistic are over 0 where a type's share rises with ${number.name}. A steady change is tested: a share that rises and falls again can be missed`;
  const quoted = conditions.map(name => `"${name}"`);
  const compared = comparisonsOf(test, conditions.length).map(({ condition }) => quoted[condition]);
  const second = compared.length === 1 ? compared[0] : 'the condition compared';
  return `${againstReference(compared.join(', '), quoted[0])}: the log2 ratio${modeled ? ', the model\'s difference' : ''}, and a t-test's statistic, are over 0 where ${second} holds more`
    + (modeled ? `; the model's difference is the change it finds, what it adjusts for taken out: the log2 ratio of ${ratio}` : '');
}
