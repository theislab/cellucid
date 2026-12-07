/**
 * Pancreas (`cellucid-datasets/anndata/pancreas.zarr`) read by the app's
 * reader for the validation of the score methods, and a score method's
 * kernel run on it in this thread: its gene lists placed as a run's plan
 * places them (`app/compute/resolve.js`: the one name rule over the axis's
 * names), its chain (`kernel.chain`) run step by step (`runInline`), each
 * stream the pass over every gene or over a list's genes alone, ascending,
 * as the kernel's step names it, a list handed as the run hands it
 * (`run.js`: its `listed` var positions, or each gene's `order` among them),
 * and its elements and summary made by the kernel from what the steps made.
 *
 * @module tests/helpers/score-pancreas
 */
import { createGeneIndex, resolveGenes } from '../../assets/js/app/analysis/shared/gene-sets.js';
import { runInline } from '../../assets/js/numerics/engine/inline.js';
import { MATRIX_TOTALS } from '../../assets/js/numerics/programs/matrix-totals.js';
import { openReader, releaseTargets } from './compute-reads.mjs';
import { datasetSource, readPass } from './dataset-folder.mjs';

/** The reference the scores are held to (`scripts/generate-score-genes-reference.py`). */
export const SCORE_REFERENCE_URL = new URL('../fixtures/compute/score-genes-reference.json', import.meta.url);

let pancreasRead = null;

/**
 * Pancreas read once: its genes' names, the pass over every gene, each
 * cell's total over every gene, and a pass over some genes alone (`passOf`,
 * read once a set of genes). Null where it is not checked out.
 *
 * @returns {Promise<{names: string[], cells: number, entries: number, every: Object, totals: Float64Array,
 *   passOf: (genes: Int32Array) => Promise<Object>}|null>}
 */
export function pancreas() {
  pancreasRead ??= (async () => {
    const source = datasetSource('pancreas.zarr');
    if (source === null) return null;
    const reader = await openReader(source);
    const names = [...(await reader.readVarNames('X', null)).index];
    const every = await readPass(reader, null);
    const totals = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: every.source, scopeRow: every.scopeRow, genes: new Int32Array(0) } }).outputs.total;
    const passes = new Map();
    const passOf = genes => {
      const key = Array.from(genes).join(',');
      if (!passes.has(key)) passes.set(key, readPass(reader, Array.from(genes)));
      return passes.get(key);
    };
    releaseTargets();
    return { names, cells: every.majors.rows, entries: every.majors.majorEntries.reduce((sum, entries) => sum + entries, 0), every, totals, passOf, reader };
  })();
  return pancreasRead;
}

/**
 * A gene list placed on `names` as a run's plan places it: the genes found
 * in the list's order, their var positions, and those none answers.
 *
 * @param {string[]} names
 * @param {string[]} asked
 */
export function placeList(names, asked) {
  const { resolved, unmatched, ambiguous } = resolveGenes(asked, createGeneIndex(names));
  const unfound = new Set([...unmatched, ...ambiguous.map(entry => entry.requested)]);
  const position = new Map(names.map((name, at) => [name, at]));
  return { genes: resolved, missing: [...new Set(asked.filter(gene => unfound.has(gene)))], positions: Int32Array.from(resolved, gene => position.get(gene)) };
}

/** The entries the genes at `positions` hold over every cell: a pass over them alone, each of its majors' entries. */
async function entriesOf(read, positions) {
  const { majors } = await read.passOf(Int32Array.from(positions).sort());
  return majors.majorEntries.reduce((sum, entries) => sum + entries, 0);
}

/**
 * A score method's kernel run on Pancreas: `asked` over the method's
 * defaults, its gene lists (by input role) placed on the dataset's names,
 * the values' transform switches and the target the plan reads.
 *
 * @param {Object} method - `score-genes` or `score-genes-cell-cycle`
 * @param {Object} asked
 * @param {Awaited<ReturnType<typeof pancreas>>} read
 * @param {{transform?: {normalize: boolean, log1p: boolean}}} [how]
 */
export async function scoreOnPancreas(method, asked, read, { transform = { normalize: true, log1p: true } } = {}) {
  const params = { ...method.options.defaults(), ...asked };
  // A list left to Automatic is the set its option reads then (`automatic`), as the plan places it.
  const listOf = input => params[input.option] ?? method.options.entry(input.option).automatic;
  const placed = Object.fromEntries(method.inputs.filter(input => input.kind === 'geneList').map(input => [input.role, placeList(read.names, listOf(input).genes)]));
  const shape = {
    cells: read.cells, target_sum: 1e4, totals: { source: 'summed' }, transform,
    expression: { genes: read.names.length, selected: read.names.length, entries: read.entries, orientation: read.every.majors.orientation, holdsCounts: true, varAxis: 'var' },
    geneLists: Object.fromEntries(await Promise.all(Object.entries(placed).map(async ([role, list]) => [role, { genes: list.genes, missing: list.missing, entries: await entriesOf(read, list.positions) }]))),
  };
  const resolved = method.kernel.resolve(params, shape);
  const chain = method.kernel.chain(resolved, shape);
  const made = [];
  for (const [at, step] of chain.steps.entries()) {
    const inputs = {};
    for (const [input, link] of Object.entries(step.links)) inputs[input] = made[link.step].outputs[link.output];
    for (const [name, stream] of Object.entries(step.streams ?? {})) {
      const listed = stream.genes === undefined ? null : Int32Array.from(placed[stream.genes].positions).sort();
      const pass = listed === null ? read.every : await read.passOf(listed);
      inputs[name] = pass.source;
      inputs.scopeRow = pass.scopeRow;
    }
    for (const [role, takes] of Object.entries(chain.takes)) {
      for (const take of [takes].flat().filter(each => each.step === at)) {
        for (const [part, input] of Object.entries(take.parts)) {
          if (role === 'matrix') throw new Error(`The scores of Pancreas read its totals summed: no part '${part}' of the matrix is handed over.`);
          const { positions } = placed[role];
          const ascending = Int32Array.from(positions).sort();
          inputs[input] = part === 'listed' ? positions : Int32Array.from(positions, gene => ascending.indexOf(gene));
        }
      }
    }
    // An input of no element is handed over empty: totals of values not normalised, the genes whose sums are not asked.
    for (const [input, length] of Object.entries(step.inputLengths)) {
      if (length === 0 && inputs[input] === undefined) inputs[input] = input === 'totals' ? new Float64Array(0) : new Int32Array(0);
    }
    made[at] = runInline(step.program, { params: step.params, inputs });
  }
  const outputs = (link => made[link.step].outputs[link.output]);
  const arrays = Object.fromEntries(Object.entries(chain.gives).map(([role, { step, parts }]) => [role, Object.fromEntries(Object.entries(parts).map(([part, output]) => [part, made[step].outputs[output]]))]));
  const readArrays = Object.fromEntries(Object.entries(chain.reads).map(([name, link]) => [name, outputs(link)]));
  const filled = Object.fromEntries(Object.keys(placed).map(role => [role, { listed: { names: read.names } }]));
  const summaries = made.map(each => each.summary);
  const context = { resolved, shape, arrays, read: readArrays, filled, summaries };
  return { resolved, placed, elements: method.kernel.elements(context), summary: method.kernel.summary(context), made };
}
