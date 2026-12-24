/**
 * The units of a test across samples (`app/analysis/stats/sample-units.js`
 * `sampleUnits`) stated by hand, for tests that begin at the units' sums.
 */

/**
 * @param {ArrayLike<number>} unitGroup - Each unit's group, 0-based
 * @param {ArrayLike<number>} unitSample - Each unit's sample
 * @param {number} groupCount
 * @returns {import('../../assets/js/app/analysis/stats/sample-units.js').SampleUnits} Units of 30 cells each, in one category
 */
export function unitsGiven(unitGroup, unitSample, groupCount) {
  return {
    cellUnit: new Int32Array(0), unitCount: unitGroup.length, unitGroup: Int32Array.from(unitGroup), unitSample: Int32Array.from(unitSample),
    unitCells: new Uint32Array(unitGroup.length).fill(30), firstUnit: Int32Array.of(0, unitGroup.length),
    groups: [Array.from({ length: groupCount }, (_, group) => ({ cells: 0, units: Array.from(unitGroup).filter(held => held === group).length, withoutSample: 0, smallUnits: 0, cellsInSmallUnits: 0 }))],
  };
}
