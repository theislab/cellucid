/**
 * The cases of `tests/fixtures/analysis/pseudobulk-limma-reference.json`, each
 * as the analysis fits it (`app/analysis/stats/pseudobulk.js`): for the test
 * that holds them to R's numbers, and the browsers' that they are the same
 * bits in every engine.
 */
import { pseudobulkLimma } from '../../assets/js/app/analysis/stats/pseudobulk.js';
import { sampleDesign } from '../../assets/js/app/analysis/stats/sample-design.js';
import { unitsGiven } from './sample-units.mjs';

/** A number as the fixture writes it: null is R's NA. */
export const number = value => (value === null ? NaN : value === 'Infinity' ? Infinity : value === '-Infinity' ? -Infinity : value);
export const numbers = values => Float64Array.from(values, number);

const fit = (input, { units, design, question = 'groups', groupCount = 2, change = 0 }) => pseudobulkLimma({
  sums: numbers(input.sums), measured: numbers(input.measured), expressing: numbers(input.expressing),
  geneCount: input.genes, unitGroup: units.unitGroup, groupCount, question, design, change,
  counts: input.counts, unitLibraries: input.unitLibraries === null ? null : numbers(input.unitLibraries),
  minCellsPerSample: input.minCellsPerSample, filterByExpression: input.filterByExpression,
  foldChange: { mode: 'stored', base: null }
});

/** A case of two groups (`cases`): its Group A is side 1, its Group B side 2. */
export function fitOfCase(input) {
  const units = unitsGiven(input.sides.map(side => side - 1), input.samples, 2);
  const { design, refusal } = sampleDesign({ question: 'groups', units, paired: input.paired });
  if (refusal !== null) throw new Error(`the reference's case has a design: ${refusal.code}`);
  return fit(input, { units, design });
}

/** A case of a design (`designs`): its question, its fields and its smallest change. */
export function fitOfDesign(input) {
  const { question, change } = input;
  const field = ({ name, number: isNumber, ofUnit }) => ({ name, ofUnit: isNumber ? numbers(ofUnit) : Int32Array.from(ofUnit, code => code ?? -1) });
  const units = unitsGiven(input.unitGroup, input.samples, input.groups.length);
  const { design, refusal } = sampleDesign({
    question, units, paired: input.paired, keepUnpaired: input.alone === 'kept',
    number: input.number === null ? null : field({ name: 'age', number: true, ofUnit: input.number }),
    covariates: input.covariates.map(field),
  });
  if (refusal !== null) throw new Error(`the reference's design is one: ${refusal.code}`);
  const sums = { ...input, counts: true, unitLibraries: null, minCellsPerSample: 10, measured: new Array(input.sums.length).fill(input.measured) };
  return { design, ...fit(sums, { units, design, question, groupCount: input.groups.length, change }) };
}
