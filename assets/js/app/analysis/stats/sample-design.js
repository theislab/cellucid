/**
 * @fileoverview The design a category's units are fit with, or why they
 * cannot be: which units take part, the donor each pair shares, the fields
 * adjusted for and what is compared, last (`numerics/linear-models/design.js`).
 *
 * Four questions, one model:
 *
 * - `groups`: Group A against Group B, one column (A less B);
 * - `any`: whether any of several groups differs, a column for each but the first;
 *   with a reference, which stands first, each column is its group against it too (`against`);
 * - `number`: how much changes for one more of a number, one column;
 * - `responses`: whether what the groups differ by, or the change with the number,
 *   is another in one category than in a second, one column: their interaction.
 *
 * Paired, the sample (a donor with cells in several groups) is a term before
 * the others, so what each donor has of its own is taken out before the
 * groups are compared; one with cells in a single group says nothing of it
 * and is left out. A number is followed within each donor so: its units are
 * the donor's cells at each value. With those kept, the donor is no term: the samples of a
 * donor are taken to be alike, and what the fit reads of them is their
 * blocks (`numerics/linear-models/block-correlation.js`).
 *
 * Of two responses a donor is told by the samples it gave, and by nothing
 * else: one in both groups and both categories is compared with itself (a
 * term in each category and one in each group, so its own level in a category
 * and its own strength of response are taken out); one that gave several of
 * the four, a term; one that gave a single one says nothing beside them and is
 * left out. Where that leaves too few, each sample stands by itself (developer
 * docs 37, `analysis-responses-donors`).
 *
 * A field that says nothing the terms before it have not said (a donor's sex
 * beside the donor, a field with one value here) changes no number and is left
 * out by name. One that cannot be told from what is compared is refused with
 * its name.
 *
 * Every test of samples asks it: Differential expression, Composition, and
 * Milo's of the neighborhoods (`compute/kernels/condition-enrichment.js`).
 * Pure (importable in Node): the form asks it before a run and the run fits
 * what it answers; its refusals are codes (`sample-design-words.js` says them).
 *
 * @module analysis/stats/sample-design
 */

import { designOf, termsToTakeOut } from '../../../numerics/linear-models/design.js';
import { fieldOfUnits, sampleUnits, samplesAtValues } from './sample-units.js';

/** @typedef {'groups'|'any'|'number'|'responses'} Question */

/** The fewest samples a group is compared with, and the fewest pairs: one says nothing of how samples of its group, or the pairs' changes, differ. */
export const LEAST_SAMPLES = 2;
/** The fewest samples a number is followed over: two always lie on a line. */
const LEAST_SAMPLES_OF_A_NUMBER = 3;

/**
 * @typedef {Object} UnitField - A field of the samples, as `sample-units.js` `fieldOfUnits` reads it
 * @property {string} name
 * @property {Int32Array|Float64Array} ofUnit - Codes (-1: none) or numbers (NaN: none), a unit
 * @property {ReadonlyArray<string>} [categories] - The names of codes
 */

/**
 * @typedef {Object} SampleDesign
 * @property {Int32Array} fitUnits - The units fit, ascending
 * @property {number[]} samples - How many of them each group has
 * @property {number[]} offered - How many each had to be tested with: of `any`, more than none where a group was left out for too few
 * @property {Float64Array} matrix - Units fit × columns, row-major
 * @property {number} columns
 * @property {import('../../../numerics/linear-models/design.js').DesignColumn[]} columnsOf - What each is of, by its term: the sample where it
 *   is one (`pairs` with none kept), each field adjusted for, what is compared
 * @property {number} tested - How many of the last columns are what is compared
 * @property {number[]} comparedGroups - The groups compared, ascending: of `any`, those with enough samples
 * @property {number[]|null} against - With a reference: the groups each compared with it, in the order of the tested columns; null: no reference
 * @property {number} pairs - Paired: the samples each compared with itself; else 0
 * @property {number} kept - Paired: the samples in one group fit beside them
 * @property {Int32Array|null} blocks - With samples kept, each fit unit's sample by its place among them; null: a unit by itself
 * @property {string[]} adjusted - The fields adjusted for that are in the model
 * @property {string[]} saysNothing - Those left out of it: one value here, or told by the terms before them
 * @property {number} withoutValue - Units left out for having no value of a field asked for
 * @property {number} unpaired - Units left out for having no pair
 * @property {DonorsTold|null} donors - Of two responses: what the donors are terms by; null: none is a term, or another question
 * @property {{matrix: Float64Array, columns: number, tested: number}|null} changes - Of two responses: the model whose last two
 *   columns are the change in the first category and in the second, each of its own samples, a donor in both groups there a term
 */

/**
 * The donors of a test of two responses.
 *
 * @typedef {Object} DonorsTold
 * @property {number} whole - Those with a sample in each of the four, compared with themselves
 * @property {number} part - Those with several of the four, a term each
 * @property {number[]} leftOut - The samples' codes of those with one, which say nothing beside them
 */

/**
 * Why units cannot be fit. `withoutValue`: how many were left out for having
 * no value of a field asked for, where any was, which is part of why too few
 * are left. `number-of-donors`: the number is one value in each donor, so
 * nothing changes within them (`layOutSamples`).
 *
 * @typedef {{code: 'few-samples', units: number[], needs: number, withoutValue?: number}
 *   |{code: 'few-pairs', pairs: number, withoutValue?: number}
 *   |{code: 'few-groups', groups: number, units: number[], withoutValue?: number}
 *   |{code: 'few-of-reference', units: number[], withoutValue?: number}
 *   |{code: 'few-of-number', units: number, withoutValue?: number}
 *   |{code: 'one-number', group: number|null}
 *   |{code: 'number-of-donors'}
 *   |{code: 'confounded', fields: string[], one: {group: number, field: string, category: string}|null}
 *   |{code: 'saturated', units: number, columns: number}} DesignRefusal
 */

/**
 * @param {Object} input
 * @param {Question} input.question
 * @param {Pick<import('./sample-units.js').SampleUnits, 'unitGroup'|'unitSample'|'firstUnit'> & {groups: ReadonlyArray<ReadonlyArray<unknown>>}} input.units -
 *   Of `groups` only how many each category has
 * @param {number} [input.category] - Whose units
 * @param {UnitField|null} [input.number] - The number followed (`number`)
 * @param {ReadonlyArray<UnitField>} [input.covariates] - The fields adjusted for
 * @param {boolean} [input.paired]
 * @param {boolean} [input.keepUnpaired] - Paired: samples in one group take part too
 * @param {boolean} [input.reference] - `any`: the first group is the one each other is compared with, and must have enough samples
 * @returns {{design: SampleDesign, refusal: null}|{design: null, refusal: DesignRefusal}}
 */
export function sampleDesign({ question, units, category = 0, number = null, covariates = [], paired = false, keepUnpaired = false, reference = false }) {
  if (question === 'responses') return responsesDesign({ units, category, number, covariates });
  const { unitGroup, unitSample } = units;
  const { all, known } = unitsWithValues(units, category, number === null ? covariates : [number, ...covariates]);
  const tooFew = tooFewOf(all, known);
  let fit = known;
  let unpaired = 0;
  /** The groups still compared that each sample is in. */
  const groupsOfSamples = () => {
    const groupsOf = new Map();
    for (const unit of fit) groupsOf.set(unitSample[unit], (groupsOf.get(unitSample[unit]) ?? 0) + 1);
    return groupsOf;
  };
  /** The units of samples in several of the groups still compared. */
  const keepPairs = () => {
    if (!paired || keepUnpaired) return;
    const groupsOf = groupsOfSamples();
    const kept = fit.filter(unit => groupsOf.get(unitSample[unit]) >= 2);
    unpaired += fit.length - kept.length;
    fit = kept;
  };
  const unitsOfGroups = () => {
    const counts = units.groups[category].map(() => 0);
    for (const unit of fit) counts[unitGroup[unit]] += 1;
    return counts;
  };
  keepPairs();
  /** The samples each group has to be tested with, before a group with too few is left out. */
  const offered = unitsOfGroups();
  if (question === 'any') {
    // A group with too few samples says nothing of its own; without it a sample may lose its pair, and another group its samples.
    for (let counts = unitsOfGroups(); counts.some(count => count > 0 && count < LEAST_SAMPLES); counts = unitsOfGroups()) {
      fit = fit.filter(unit => counts[unitGroup[unit]] >= LEAST_SAMPLES);
      keepPairs();
    }
  }
  const counts = unitsOfGroups();
  const comparedGroups = counts.flatMap((count, group) => (count > 0 ? [group] : []));
  const groupsOf = paired ? [...groupsOfSamples().values()] : [];
  const pairs = groupsOf.filter(count => count >= 2).length;
  const kept = groupsOf.length - pairs;
  if (question === 'number') {
    if (paired && pairs < LEAST_SAMPLES) return tooFew({ code: 'few-pairs', pairs });
    if (fit.length < LEAST_SAMPLES_OF_A_NUMBER) return tooFew({ code: 'few-of-number', units: fit.length });
  } else if (question === 'any') {
    // Left out for its few samples, the reference has nothing to compare the others with.
    if (reference && counts[0] === 0) return tooFew({ code: 'few-of-reference', units: offered });
    if (comparedGroups.length < 2) return tooFew({ code: 'few-groups', groups: comparedGroups.length, units: offered });
    if (paired && pairs < LEAST_SAMPLES) return tooFew({ code: 'few-pairs', pairs });
  } else if (paired) {
    if (pairs < LEAST_SAMPLES) return tooFew({ code: 'few-pairs', pairs });
  } else if (counts.some(count => count < LEAST_SAMPLES)) {
    return tooFew({ code: 'few-samples', units: counts, needs: LEAST_SAMPLES });
  }
  const termOf = field => termOfUnits(field, fit);
  const donor = paired && kept === 0 ? [{ codes: fit.map(unit => unitSample[unit]) }] : [];
  const samplesFit = [...new Set(fit.map(unit => unitSample[unit]))];
  const tested = question === 'number' ? termOf(/** @type {UnitField} */ (number))
    // Of two groups the first is the one read against the other: its coefficient is Group A less Group B.
    : { codes: fit.map(unit => (question === 'groups' ? 1 - unitGroup[unit] : unitGroup[unit])) };
  const terms = [...donor, ...covariates.map(termOf), tested];
  const designed = designOf(fit.length, terms);
  if (!designed.estimable) {
    const out = termsToTakeOut(fit.length, terms);
    if (out === null) return refused({ code: 'one-number', group: null });
    const fields = out.map(place => covariates[place - donor.length]);
    return refused({ code: 'confounded', fields: fields.map(({ name }) => name), one: question === 'number' ? null : groupOfOneValue(fields[0], fit, unitGroup, comparedGroups) });
  }
  const columns = designed.columns.length;
  if (fit.length <= columns) return refused({ code: 'saturated', units: fit.length, columns });
  return {
    refusal: null,
    design: {
      fitUnits: Int32Array.from(fit),
      samples: unitsOfGroups(),
      offered,
      matrix: designed.matrix,
      columns,
      columnsOf: designed.columns,
      tested: designed.tested,
      comparedGroups,
      against: reference ? comparedGroups.slice(1) : null,
      pairs,
      kept,
      blocks: kept === 0 ? null : Int32Array.from(fit, unit => samplesFit.indexOf(unitSample[unit])),
      ...fieldsHeld(covariates, designed, donor.length),
      withoutValue: all.length - known.length,
      unpaired,
      donors: null,
      changes: null,
    },
  };
}

/** Units that cannot be fit. @param {DesignRefusal} refusal @returns {{design: null, refusal: DesignRefusal}} */
const refused = refusal => ({ design: null, refusal });

/** Units that are too few, with how many have no value of a field asked for. @param {number[]} all @param {number[]} known */
const tooFewOf = (all, known) => (/** @type {any} */ refusal) => refused(known.length === all.length ? refusal : { ...refusal, withoutValue: all.length - known.length });

/** The units of a category, and those of them with a value of every field asked for. */
function unitsWithValues({ firstUnit }, category, asked) {
  const all = Array.from({ length: firstUnit[category + 1] - firstUnit[category] }, (_, at) => firstUnit[category] + at);
  return { all, known: all.filter(unit => asked.every(({ ofUnit }) => (ofUnit instanceof Int32Array ? ofUnit[unit] >= 0 : Number.isFinite(ofUnit[unit])))) };
}

/** A field as a term over the units fit. @param {UnitField} field @param {number[]} fit */
function termOfUnits({ ofUnit }, fit) {
  const held = fit.map(unit => ofUnit[unit]);
  return ofUnit instanceof Int32Array ? { codes: held } : { values: held };
}

/** The fields adjusted for by name, those the model holds and those that say nothing in it; `before`: the terms before theirs. */
function fieldsHeld(covariates, { columns }, before) {
  const inModel = new Set(columns.map(({ term }) => term));
  const named = held => covariates.filter((_, place) => inModel.has(before + place) === held).map(({ name }) => name);
  return { adjusted: named(true), saysNothing: named(false) };
}

/**
 * The design of two responses: `category + group + category:group`, or of a
 * number `category + number + category:number`, the last tested, beside the
 * donors told as the module's header says and the fields adjusted for. The
 * coefficient is the first category's response less the second's.
 *
 * @param {Object} input
 * @param {Object} input.units - Its groups: Group A and Group B in the first category, then in the second; of a number, the two categories
 * @param {number} input.category
 * @param {UnitField|null} input.number
 * @param {ReadonlyArray<UnitField>} input.covariates
 * @returns {{design: SampleDesign, refusal: null}|{design: null, refusal: DesignRefusal}}
 */
function responsesDesign({ units, category, number, covariates }) {
  const { unitGroup, unitSample } = units;
  const { all, known } = unitsWithValues(units, category, number === null ? covariates : [number, ...covariates]);
  const groupCount = units.groups[category].length;
  const [ofCategory, needs] = number === null ? [2, LEAST_SAMPLES] : [1, LEAST_SAMPLES_OF_A_NUMBER];
  const categoryOf = unit => Math.floor(unitGroup[unit] / ofCategory);
  const countsOf = fit => {
    const counts = new Array(groupCount).fill(0);
    for (const unit of fit) counts[unitGroup[unit]] += 1;
    return counts;
  };
  const enough = fit => countsOf(fit).every(count => count >= needs);
  if (!enough(known)) return tooFewOf(all, known)({ code: 'few-samples', units: countsOf(known), needs });
  if (number !== null) {
    for (let group = 0; group < groupCount; group++) {
      if (new Set(known.filter(unit => unitGroup[unit] === group).map(unit => number.ofUnit[unit])).size === 1) return refused({ code: 'one-number', group });
    }
  }
  const samplesOf = new Map();
  for (const unit of known) samplesOf.set(unitSample[unit], (samplesOf.get(unitSample[unit]) ?? 0) + 1);
  const isWhole = unit => ofCategory === 2 && samplesOf.get(unitSample[unit]) === groupCount;
  /** What is compared, and the donors where they are terms, over the units fit. */
  const structureOf = (fit, byDonor) => {
    const first = fit.map(unit => 1 - categoryOf(unit));
    const mean = number === null ? 0 : fit.reduce((sum, unit) => sum + number.ofUnit[unit], 0) / fit.length;
    const value = fit.map(unit => (number === null ? 1 - (unitGroup[unit] % 2) : number.ofUnit[unit] - mean));
    return {
      donors: !byDonor ? [] : [
        { codes: fit.map(unit => 2 * unitSample[unit] + (isWhole(unit) ? categoryOf(unit) : 0)) },
        { codes: fit.map(unit => (isWhole(unit) ? 1 + 2 * unitSample[unit] + (unitGroup[unit] % 2) : 0)) },
      ],
      compared: [{ codes: first }, { values: value }],
      tested: { values: value.map((held, at) => held * first[at]) },
    };
  };
  const severalOf = known.filter(unit => samplesOf.get(unitSample[unit]) >= 2);
  const told = structureOf(severalOf, true);
  const byDonor = enough(severalOf) && designOf(severalOf.length, [...told.donors, ...told.compared, told.tested]).estimable;
  const fit = byDonor ? severalOf : known;
  const { donors, compared, tested } = byDonor ? told : structureOf(known, false);
  const adjustedFor = covariates.map(field => termOfUnits(field, fit));
  const designed = designOf(fit.length, [...donors, ...adjustedFor, ...compared, tested]);
  if (!designed.estimable) {
    const before = donors.length + compared.length;
    const fields = termsToTakeOut(fit.length, [...donors, ...compared, ...adjustedFor, tested]).map(place => covariates[place - before]);
    return refused({ code: 'confounded', fields: fields.map(({ name }) => name), one: groupOfOneValue(fields[0], fit, unitGroup, countsOf(fit).map((_, group) => group)) });
  }
  const columns = designed.columns.length;
  if (fit.length <= columns) return refused({ code: 'saturated', units: fit.length, columns });
  const [{ codes: first }, { values: value }] = compared;
  // A donor in both groups of a category is compared with itself there.
  const inCategory = fit.map(unit => 1 + 2 * unitSample[unit] + categoryOf(unit));
  const pairedThere = inCategory.map(code => (inCategory.indexOf(code) === inCategory.lastIndexOf(code) ? 0 : code));
  const changes = designOf(fit.length, [compared[0], { codes: pairedThere }, { values: value.map((held, at) => held * first[at]) }, { values: value.map((held, at) => held * (1 - first[at])) }]);
  const samplesFit = new Set(fit.map(unit => unitSample[unit]));
  const whole = new Set(fit.filter(isWhole).map(unit => unitSample[unit])).size;
  return {
    refusal: null,
    design: {
      fitUnits: Int32Array.from(fit),
      samples: countsOf(fit),
      offered: countsOf(known),
      matrix: designed.matrix,
      columns,
      columnsOf: designed.columns,
      tested: designed.tested,
      comparedGroups: countsOf(fit).map((_, group) => group),
      against: null,
      pairs: 0,
      kept: 0,
      blocks: null,
      ...fieldsHeld(covariates, designed, donors.length),
      withoutValue: all.length - known.length,
      unpaired: known.length - fit.length,
      donors: byDonor ? { whole, part: samplesFit.size - whole, leftOut: [...samplesOf.keys()].filter(sample => !samplesFit.has(sample)).sort((a, b) => a - b) } : null,
      changes: { matrix: changes.matrix, columns: changes.columns.length, tested: 2 },
    },
  };
}

/**
 * @typedef {{name: string, codes: ArrayLike<number>, missingCode: number, categories: ReadonlyArray<string>}
 *   |{name: string, values: ArrayLike<number>}} CellField - A field of the cells: categories, or numbers (NaN: none)
 */

/**
 * What a run across samples tests, before any gene is read: the units of the
 * groups' cells, and for each category tested by itself (or the one of every
 * cell) its design or why it has none.
 *
 * A field adjusted for, or the number followed, is one of the samples: each
 * unit's cells hold one value of it. One that differs within a unit is
 * answered in `differs`, and no design is made: a number `compared` is
 * followed within each sample by `paired`, which has a unit a donor and
 * value, and `in responses` by none; one `of cells` is no sample's.
 *
 * @param {Object} input
 * @param {Question} input.question
 * @param {ReadonlyArray<Uint32Array>} input.groups - Each group's cells, no cell in two
 * @param {{codes: ArrayLike<number>, missingCode: number}} input.samples - Each cell's sample
 * @param {{codes: ArrayLike<number>, count: number}|null} [input.categories] - Each cell's category, tested by itself
 * @param {{name: string, values: ArrayLike<number>}|null} [input.number] - The number followed, a cell
 * @param {ReadonlyArray<CellField>} [input.covariates]
 * @param {boolean} [input.paired]
 * @param {boolean} [input.keepUnpaired]
 * @param {boolean} [input.reference] - `any`: the first group is the one each other is compared with
 * @param {number} input.pointCount
 * @param {number} input.minCellsPerSample
 * @returns {{units: import('./sample-units.js').SampleUnits, differs: {name: string, sample: number, use: 'adjusted for'|'compared'|'in responses'|'of cells'}|null,
 *   designs: Array<{design: SampleDesign, refusal: null}|{design: null, refusal: DesignRefusal}>}}
 */
export function layOutSamples({ question, groups, samples, categories = null, number = null, covariates = [], paired = false, keepUnpaired = false, reference = false, pointCount, minCellsPerSample }) {
  const atValues = paired && number !== null ? samplesAtValues(samples, number.values) : undefined;
  let units = sampleUnits({ groups, samples: atValues ?? samples, categories, pointCount, minCellsPerSample });
  if (atValues === null) return { units, designs: [], differs: { name: number.name, sample: -1, use: 'of cells' } };
  if (atValues !== undefined) units = { ...units, unitSample: units.unitSample.map(place => atValues.sampleOf[place]), atValues: { ofUnit: units.unitSample, valueOf: atValues.valueOf } };
  const asked = [...(number === null ? [] : [number]), ...covariates];
  const read = [];
  for (const field of asked) {
    const { ofUnit, differsIn } = fieldOfUnits(units, field);
    if (differsIn >= 0) {
      const use = field !== number ? 'adjusted for' : samplesAtValues(samples, number.values) === null ? 'of cells' : question === 'responses' ? 'in responses' : 'compared';
      return { units, designs: [], differs: { name: field.name, sample: units.unitSample[differsIn], use } };
    }
    read.push({ name: field.name, ofUnit, ...('codes' in field ? { categories: field.categories } : {}) });
  }
  const followed = number === null ? null : read.shift();
  const designs = Array.from({ length: units.firstUnit.length - 1 }, (_, category) => sampleDesign({
    question, units, category, number: followed, covariates: read, paired, keepUnpaired, reference
  }));
  // No donor left with two values: too few cells at the others, or the number is one of the donors (their age).
  const noneFollowed = ({ refusal }) => refusal?.code === 'few-pairs' && refusal.pairs === 0;
  if (atValues === undefined || !designs.some(noneFollowed)) return { units, designs, differs: null };
  const oneInEach = categoriesOfOneValue({ groups, atValues, categories, pointCount });
  return {
    units, differs: null,
    designs: designs.map((answer, category) => (noneFollowed(answer) && oneInEach[category] ? { design: null, refusal: { code: 'number-of-donors' } } : answer)),
  };
}

/** By category: whether all cells of each sample hold one value of the number, however few of them there are. */
function categoriesOfOneValue({ groups, atValues, categories, pointCount }) {
  const { unitSample, firstUnit } = sampleUnits({ groups, samples: atValues, categories, pointCount, minCellsPerSample: 1 });
  return Array.from({ length: firstUnit.length - 1 }, (_, category) => {
    const held = [...unitSample.subarray(firstUnit[category], firstUnit[category + 1])].filter(place => !Number.isNaN(atValues.valueOf[place]));
    return held.length > 0 && new Set(held.map(place => atValues.sampleOf[place])).size === held.length;
  });
}

/** A group whose units all hold one category of a field: what a person sees when the two cannot be told apart. */
function groupOfOneValue(field, fit, unitGroup, comparedGroups) {
  if (field?.categories === undefined) return null;
  for (const group of comparedGroups) {
    const held = new Set(fit.filter(unit => unitGroup[unit] === group).map(unit => field.ofUnit[unit]));
    if (held.size === 1) return { group, field: field.name, category: String(field.categories[[...held][0]]) };
  }
  return null;
}
