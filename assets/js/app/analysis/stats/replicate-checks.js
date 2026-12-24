/**
 * @fileoverview What the samples of a test hold that its p-values take for
 * granted: whether several of them are of one donor, which a test counts as
 * so many people; and, of a test of cells, the donors its groups' cells are of.
 *
 * Pure (importable in Node): numbers and names, no sentence. What is said of
 * them to a person and to an agent is `replicate-words.js`'s; which fields
 * may name the donors is read from their names
 * (`app/utils/field-roles.js` `fieldsSamplesMayShare`).
 *
 * @module analysis/stats/replicate-checks
 */

import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { layOutSamples } from './sample-design.js';

/** A sample with no cell of a known donor: it stands for a donor of its own. */
const DONOR_UNKNOWN = -1;
/** A sample whose cells are of several donors: the field is not one of the samples' donors. */
const DONORS_SEVERAL = -2;

/** The two answers of a yes-or-no question, as the categories of a field write them. */
const YES_OR_NO = /^(true|false|yes|no|y|n|t|f)$/i;

/** Whether a field answers yes or no (`healthy_donor`), so its categories name nobody. */
const answersYesOrNo = categories => categories.length <= 2 && categories.every(category => YES_OR_NO.test(String(category)));

/**
 * The donor of each sample: the one category of `donorCodes` its cells hold.
 *
 * @param {ArrayLike<number>} sampleCodes - Each cell's sample
 * @param {number} sampleCount - A code from it on is no sample's
 * @param {ArrayLike<number>} donorCodes - Each cell's donor
 * @returns {Int32Array} By sample; `DONOR_UNKNOWN`, or `DONORS_SEVERAL`
 */
function donorOfSamples(sampleCodes, sampleCount, donorCodes) {
  const missing = missingCategoryCode(donorCodes);
  const donorOf = new Int32Array(sampleCount).fill(DONOR_UNKNOWN);
  for (let cell = 0; cell < sampleCodes.length; cell++) {
    const sample = sampleCodes[cell];
    const donor = donorCodes[cell];
    if (sample >= sampleCount || donor === missing) continue;
    if (donorOf[sample] === DONOR_UNKNOWN) donorOf[sample] = donor;
    else if (donorOf[sample] !== donor) donorOf[sample] = DONORS_SEVERAL;
  }
  return donorOf;
}

/**
 * @typedef {Object} SharedDonors - Samples of a test that are not each a donor of their own
 * @property {string} field - The field that names the donors
 * @property {'donor'|'sample'} of - What its categories are
 * @property {number} samples - The samples tested
 * @property {number} donors - The donors they are of
 * @property {number} mostInOneGroup - The most samples one donor has in one group: 2 or more are counted as so many donors
 * @property {number} fewestInAGroup - The donors of the group with the fewest
 * @property {number} pairedAcross - The groups, when there are several and every donor is in each of them; else 0
 * @property {{donor: string, samples: string[]}} example - The donor of the most samples in one group, with all of its samples
 * @property {{without: string[], follows: string|null, blocked: {number: string}|{design: true}|null}} [asSamples] - What a run
 *   of the donors would be, where the test that found them can say: the fields it cannot adjust for, each differing within a
 *   donor, the number it would follow within each, and what no such run gets past, a number no run can follow so or a model
 *   that cannot be fit
 */

/**
 * Whether the samples a test compares are of fewer donors than there are
 * samples, by the first field of `candidates` that says so. A field says so
 * when each sample's cells are all of one of its categories, and two samples
 * at least share one.
 *
 * @param {Object} input
 * @param {ArrayLike<number>} input.sampleCodes - Each cell's sample
 * @param {string[]} input.sampleNames - Each sample's name, by code
 * @param {ArrayLike<number>} input.unitSample - Each unit's sample: a unit is a sample's cells of one group
 * @param {ArrayLike<number>} input.unitGroup - Each unit's group
 * @param {Array<{field: string, of: 'donor'|'sample', codes: ArrayLike<number>, categories: string[]}>} input.candidates -
 *   The fields that may name the donors, best first
 * @returns {SharedDonors|null}
 */
export function sharedDonorsOf({ sampleCodes, sampleNames, unitSample, unitGroup, candidates }) {
  for (const candidate of candidates) {
    if (answersYesOrNo(candidate.categories)) continue;
    const donorOf = donorOfSamples(sampleCodes, sampleNames.length, candidate.codes);
    /** Each donor's samples, and how many of them in each group. @type {Map<number|string, {samples: Set<number>, inGroup: Map<number, number>}>} */
    const donors = new Map();
    const samples = new Set();
    const donorsInGroup = new Map();
    let several = false;
    for (let unit = 0; unit < unitSample.length; unit++) {
      const sample = unitSample[unit];
      const group = unitGroup[unit];
      const donor = donorOf[sample] === DONOR_UNKNOWN ? `sample ${sample}` : donorOf[sample];
      several ||= donor === DONORS_SEVERAL;
      if (!donors.has(donor)) donors.set(donor, { samples: new Set(), inGroup: new Map() });
      const held = donors.get(donor);
      held.samples.add(sample);
      held.inGroup.set(group, (held.inGroup.get(group) ?? 0) + 1);
      samples.add(sample);
      if (!donorsInGroup.has(group)) donorsInGroup.set(group, new Set());
      donorsInGroup.get(group).add(donor);
    }
    if (several || donors.size === samples.size) continue;
    const most = held => Math.max(...held.inGroup.values());
    const [example, held] = [...donors].reduce((best, entry) => (
      (most(entry[1]) - most(best[1]) || entry[1].samples.size - best[1].samples.size) > 0 ? entry : best
    ));
    return {
      field: candidate.field,
      of: candidate.of,
      samples: samples.size,
      donors: donors.size,
      mostInOneGroup: most(held),
      fewestInAGroup: Math.min(...[...donorsInGroup.values()].map(group => group.size)),
      pairedAcross: donorsInGroup.size >= 2 && [...donors.values()].every(({ inGroup }) => inGroup.size === donorsInGroup.size) ? donorsInGroup.size : 0,
      example: {
        donor: String(candidate.categories[example]),
        samples: [...held.samples].sort((a, b) => a - b).map(sample => String(sampleNames[sample]))
      }
    };
  }
  return null;
}

/** Each sample of each group once, whatever categories it has cells in. */
function samplesOfGroups({ unitSample, unitGroup, unitCount }) {
  const pairs = new Map();
  for (let unit = 0; unit < unitCount; unit++) pairs.set(`${unitGroup[unit]} ${unitSample[unit]}`, unit);
  const units = [...pairs.values()];
  return { unitSample: units.map(unit => unitSample[unit]), unitGroup: units.map(unit => unitGroup[unit]) };
}

/**
 * The donors that several samples tested are of, where another field of the
 * cells says so, with what a run of them as the samples would be: the fields
 * adjusted for that differ within a donor cannot be, and a number that does
 * is followed within each. Donors that are a term of the model already are
 * told apart by it.
 *
 * @param {Object} input
 * @param {import('./sample-design.js').Question} input.question
 * @param {boolean} input.reference - The first group is the one each other is compared with
 * @param {() => ReadonlyArray<Uint32Array>} input.cellsOfGroups - Each group's cells: asked for only where samples share a donor
 * @param {{codes: ArrayLike<number>, categories: string[], mayShare: Array<{field: string, of: 'donor'|'sample', codes: ArrayLike<number>, categories: string[]}>, minCellsPerSample: number}} input.replicates -
 *   The samples tested, and the fields that may name their donors
 * @param {{unitSample: ArrayLike<number>, unitGroup: ArrayLike<number>, unitCount: number}} input.units
 * @param {{name: string, values: ArrayLike<number>}|null} input.number
 * @param {ReadonlyArray<import('./sample-design.js').CellField>} input.covariates
 * @param {number} input.pointCount
 * @returns {SharedDonors|null}
 */
export function donorsOfSamples({ question, reference, cellsOfGroups, replicates, units, number, covariates, pointCount }) {
  const shared = sharedDonorsOf({ sampleCodes: replicates.codes, sampleNames: replicates.categories, ...samplesOfGroups(units), candidates: replicates.mayShare });
  if (shared === null || covariates.some(({ name }) => name === shared.field)) return null;
  const { codes } = replicates.mayShare.find(({ field }) => field === shared.field);
  const groups = cellsOfGroups();
  const without = [];
  let within = false;
  for (;;) {
    const { designs, differs } = layOutSamples({
      question, reference, groups, samples: { codes, missingCode: missingCategoryCode(codes) },
      number, covariates: covariates.filter(({ name }) => !without.includes(name)),
      // Two responses read which samples are of one donor themselves.
      paired: question === 'number' ? within : question !== 'responses' && shared.pairedAcross >= 2,
      pointCount, minCellsPerSample: replicates.minCellsPerSample
    });
    const follows = within ? number.name : null;
    if (differs === null) return { ...shared, asSamples: { without, follows, blocked: designs[0].design === null ? { design: true } : null } };
    if (differs.use === 'of cells' || differs.use === 'in responses') return { ...shared, asSamples: { without, follows, blocked: { number: differs.name } } };
    if (differs.use === 'compared') within = true;
    else without.push(differs.name);
  }
}

/**
 * @typedef {Object} GroupDonors - The donors the cells of a test's groups are of
 * @property {string} field - The field that names the donors
 * @property {'donor'|'sample'} of - What its categories are
 * @property {number} donors - The donors of all the groups
 * @property {number[]} inGroup - By group: its donors
 * @property {number} inSeveral - The donors with cells in two groups or more
 * @property {{donors: number, inGroup: number[]}} [whole] - The donors of the groups' every open cell, where they are more
 */

/** How many of a field's donors the cells of each group are of, those of all the groups, and of two or more. */
function donorsAmong(groups, codes, missing, categories) {
  /** By donor: the groups it has cells in. */
  const groupsOf = new Uint32Array(categories);
  const inGroup = groups.map(cells => {
    const seen = new Uint8Array(categories);
    let donors = 0;
    for (let at = 0; at < cells.length; at++) {
      const donor = codes[cells[at]];
      if (donor === missing || seen[donor] === 1) continue;
      seen[donor] = 1;
      groupsOf[donor] += 1;
      donors += 1;
    }
    return donors;
  });
  const over = least => groupsOf.reduce((sum, count) => sum + (count > least ? 1 : 0), 0);
  return { donors: over(0), inGroup, inSeveral: over(1) };
}

/**
 * The donors the cells of each group are of, by the first field of
 * `candidates` that names two or more of them and one at least in each group:
 * two or more over the groups' every open cell, where genes are read for a
 * sample of those.
 *
 * @param {Object} input
 * @param {ArrayLike<number>[]} input.groups - Each group's cells
 * @param {ArrayLike<number>[]} [input.open] - Each group's every open cell
 * @param {Array<{field: string, of: 'donor'|'sample', codes: ArrayLike<number>, categories: string[]}>} input.candidates -
 *   The fields that may name the donors, best first
 * @returns {GroupDonors|null} Null: one group, no field names them, or the cells are all of one donor
 */
export function donorsOfGroups({ groups, open = groups, candidates }) {
  if (groups.length < 2) return null;
  for (const { field, of, codes, categories } of candidates) {
    if (answersYesOrNo(categories)) continue;
    const missing = missingCategoryCode(codes);
    const read = donorsAmong(groups, codes, missing, categories.length);
    const whole = open.every((cells, group) => cells.length === groups[group].length) ? read : donorsAmong(open, codes, missing, categories.length);
    if (whole.donors < 2 || read.inGroup.includes(0)) continue;
    return { field, of, ...read, ...(whole.inGroup.every((donors, group) => donors === read.inGroup[group]) ? {} : { whole: { donors: whole.donors, inGroup: whole.inGroup } }) };
  }
  return null;
}
