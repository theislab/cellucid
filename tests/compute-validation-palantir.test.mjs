/**
 * The method `palantir` (`assets/js/app/compute/methods/palantir.js`,
 * `kernels/palantir.js`) and the programs it adds to Palantir's
 * (`numerics/programs/palantir-cells.js`, `codes-at.js`), held to what
 * Palantir 1.4.6's `core.run_palantir` computes, run as a black box, and
 * to the bars its references give:
 *
 * - On Pancreas (3,696 cells, read as the app reads it; skipped where
 *   `cellucid-datasets` is not checked out), Palantir's diffusion maps made
 *   by the method `palantir-diffmap` from the stored `X_pca`, then Palantir
 *   from the earliest Ductal cell by `numerics/trajectory-rules.js`: the reference's
 *   root; the share of cells whose RNA velocity points up the pseudotime's
 *   gradient at least 0.66 (Palantir's own 0.722 ± 0.028 over its roots);
 *   the clusters' medians in developmental order; the pseudotime's rank
 *   order Palantir's from the same root within Palantir's own spread over
 *   its seeds. With Alpha, Beta, Delta and Epsilon named, the method's own
 *   rule takes Palantir's four terminal cells, and at each of Palantir's
 *   five seeds (the method's diffusion maps and waypoints at that seed)
 *   the leading fate and the entropy agree with Palantir's run at it
 *   within Palantir's own spread from seed to seed, and the pseudotime is
 *   refined as many times as Palantir's run refines it; each endocrine type's
 *   mean fate is led by its own. With none named, the run lands whatever
 *   the chain finds, and says so when it is fewer than two.
 * - On a planted Y (Palantir's diffusion maps as a file stores them), its
 *   two ends found and each named by its arm, each arm's cells led by its
 *   own end, the entropy highest on the stem.
 * - The cells the pseudotime keeps to: a second connected part of the
 *   diffusion map, cells with no coordinates; the named categories' codes.
 * - A planted map of two parts (a chain of three blobs whose eigenvalues
 *   lead, and far from it a line): from the line's start, the pseudotime is
 *   the line's order, in the components the line's own eigenvalues choose;
 *   a line whose components the maps do not hold is refused, in words.
 * - Through the page's own run (`app/compute/run.js`, on the pool's
 *   threads and the computed store on disk): its diffusion maps made first
 *   on a chain of their own and their multiscale width read from what they
 *   stored, then its chain in two parts; a kernel graph of four parts, the
 *   root's alone reached, and ordered in its own components; a named
 *   category of another part reached by no cell; the same recipe made again
 *   from the store; gene trends along the pseudotime, its fates found its
 *   lineages.
 * - Its price, which plans the two parts as one chain at the most waypoints
 *   a run can have: where the room does not hold the distances there, it
 *   says what the run may keep aside, up to that, and never that it will;
 *   the run plans its second part at the waypoints it made.
 * - What the method records, writes, says and refuses.
 *
 * References: `tests/fixtures/compute/trajectory-reference/palantir.json`
 * (`scripts/generate-palantir-reference.py`, Palantir 1.4.6) and
 * `trajectory.json` (the velocity check).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { openingSteps, partSteps, runChain } from '../assets/js/app/compute/chain.js';
import { searchRecipe } from '../assets/js/app/compute/kernels/neighbors.js';
import { PALANTIR_KERNEL, fateNames } from '../assets/js/app/compute/kernels/palantir.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { COMPUTE_PART } from '../assets/js/app/worker-pool/kernel-run.js';
import { memoryReport, setWorkingSet } from '../assets/js/data/memory-budget.js';
import { planChain } from '../assets/js/numerics/engine/chain.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { CODES_AT } from '../assets/js/numerics/programs/codes-at.js';
import { PALANTIR_CELLS, exampleCells } from '../assets/js/numerics/programs/palantir-cells.js';
import { examplePlanted } from '../assets/js/numerics/programs/palantir-order.js';
import { ROOT_RULES } from '../assets/js/numerics/programs/root-of-category.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf } from './helpers/compute-run.mjs';
import { datasetReader, readRows, readVelocityInputs } from './helpers/dataset-folder.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { VELOCITY_BARS, velocityCheck } from './helpers/velocity-check.mjs';
import { GROUPS, openComputePage, readElement, removeForGood } from './helpers/compute-page.mjs';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { diffusionOf, palantirFrom } from './helpers/palantir-inline.mjs';
import { spearman } from './helpers/statistics.mjs';
import { PALANTIR_REFERENCE, TRAJECTORY_REFERENCE, referenceArray } from './helpers/trajectory-reference.mjs';

const METHOD = methodOf('palantir');
const PALANTIR = PALANTIR_REFERENCE.palantir;
const PANCREAS = TRAJECTORY_REFERENCE.datasets.pancreas;

/** Each category's mean of each fate: by category, the fate whose mean leads. */
function leadingFates(fates, codes, categories) {
  const [n, b] = fates.shape;
  const sums = categories.map(() => new Float64Array(b));
  const counts = new Float64Array(categories.length);
  for (let cell = 0; cell < n; cell++) {
    const code = codes[cell];
    if (code < 0 || !Number.isFinite(fates.values[cell * b])) continue;
    counts[code]++;
    for (let j = 0; j < b; j++) sums[code][j] += fates.values[cell * b + j];
  }
  return Object.fromEntries(categories.map((category, code) => {
    let lead = -1;
    for (let j = 0; j < b; j++) if (lead < 0 || sums[code][j] > sums[code][lead]) lead = j;
    return [category, { lead: fates.columns[lead], mean: sums[code][lead] / Math.max(1, counts[code]) }];
  }));
}

/** What the velocity check reads of Pancreas, and its X_pca, as the app reads them; null, the test skipped, where it is not checked out. */
async function pancreas(t) {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return null;
  const read = await readVelocityInputs(reader, PANCREAS);
  assert.deepEqual(read.categories, PANCREAS.groups.categories);
  return { ...read, latent: await readRows(reader, PALANTIR.latent, PANCREAS.cells, 50) };
}

test('palantir is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, PALANTIR_KERNEL);
  assert.deepEqual(PALANTIR_KERNEL.programs.map(program => program.id), [
    'palantir-cells', 'waypoints', 'latent-columns', 'neighbor-search', 'neighbor-exact', 'neighbor-weights', 'graph-order', 'ordered-graph', 'shortest-paths',
    'palantir-order', 'palantir-fates', 'codes-at',
  ]);
});

test('palantir: its recipe records the root and the named categories as the file stores them, and refuses the root\'s category as a terminal state', () => {
  const shape = {
    cells: 400, originals: null, result: { roles: ['components', 'multiscaled', 'evals'], widths: { components: 10, multiscaled: 5 } },
    cell: { field: 'clusters', category: 'Ductal', code: 0, row: -1, cells: 9 },
    categories: { field: 'clusters', categories: ['Beta', 'Alpha'], codes: [4, 5] },
  };
  const asked = { ...METHOD.options.defaults(), root: { field: 'clusters', category: 'Ductal (renamed)', cell: null }, terminal_states: { field: 'clusters', categories: ['Beta (shown)', 'Alpha'] } };
  const { params, seed } = PALANTIR_KERNEL.resolve(asked, shape);
  assert.deepEqual(params.root, { field: 'clusters', category: 'Ductal', cell: null });
  assert.deepEqual(params.terminal_states, { field: 'clusters', categories: ['Beta', 'Alpha'] });
  assert.deepEqual({ ...params, root: null, terminal_states: null }, {
    root: null, terminal_states: null, num_waypoints: 1200, knn: 30, max_iterations: 25, use_early_cell_as_start: false, metric: 'euclidean', exact: true, kernel: 'distance',
  });
  assert.equal(seed, 0);
  assert.throws(() => PALANTIR_KERNEL.resolve({ ...asked, terminal_states: { field: 'clusters', categories: ['Ductal', 'Beta'] } }, {
    ...shape, categories: { field: 'clusters', categories: ['Ductal', 'Beta'], codes: [0, 4] },
  }), error => {
    assert.ok(error instanceof KernelRefusal);
    assert.deepEqual([error.code, error.facts.category, error.facts.field], ['terminal-is-root', 'Ductal', 'clusters']);
    assert.ok(plainSentence(refusalSentence(METHOD, error)).startsWith('"Ductal" ("clusters") '), 'the refusal names the category and its field');
    return true;
  });
  // The root is required: the defaults are a draft, and a dispatch without one is refused with the option's words.
  assert.equal(METHOD.options.validate(METHOD.options.defaults(), undefined, null, { draft: true }).valid, true);
  assert.match(METHOD.options.validate(METHOD.options.defaults()).errors[0], /^Root is needed/);
});

/** Each cell's leading fate (−1 for none), of `b` fates a cell. */
function leadingOf(values, b) {
  return Array.from({ length: values.length / Math.max(1, b) }, (_, i) => {
    let lead = -1;
    for (let j = 0; j < b; j++) if (values[i * b + j] > (lead < 0 ? -Infinity : values[i * b + lead])) lead = j;
    return lead;
  });
}

test('palantir: on Pancreas from the earliest Ductal cell, the reference\'s root; velocity up the pseudotime for at least 0.66 of the cells; the clusters in order; with the endocrine types named, Palantir\'s terminal cells and its fates at each seed; each endocrine type led by its own fate', async t => {
  const read = await pancreas(t);
  if (read === null) return;
  const field = { codes: read.codes, categories: PANCREAS.groups.categories };
  const root = { field: PANCREAS.groups.key, category: PALANTIR.root.category, cell: null };
  const endocrine = Object.keys(PALANTIR.terminalStates);
  const maps = diffusionOf(read.latent, 50, {});
  const named = { field: PANCREAS.groups.key, categories: endocrine };
  const made = palantirFrom(maps, field, { root, terminal_states: named });
  assert.equal(made.summary.root_cell, PALANTIR.root.cell, 'the rule reads no sign: Cellucid\'s diffusion maps find Palantir\'s early cell');
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [
    ['obs', 'palantir_pseudotime', 'final'], ['obs', 'palantir_entropy', 'final'], ['obsm', 'palantir_fate_probabilities', 'final'], ['uns', 'palantir_waypoints', 'final'],
  ]);
  const pseudotime = elementOf(made, 'obs', 'palantir_pseudotime').column.values;
  const fates = elementOf(made, 'obsm', 'palantir_fate_probabilities').frame;
  assert.deepEqual(fates.columns, endocrine);
  assert.deepEqual(fates.shape, [read.n, endocrine.length]);
  assert.equal(made.summary.terminal_states, endocrine.length);
  assert.equal(made.summary.unreached, 0);
  assert.equal(made.summary.latest_terminals, 0, 'each endocrine type has a cell at an end of a diffusion component');
  assert.deepEqual(METHOD.notes(made.summary), []);
  // The waypoints are cells, the start first, each once.
  const waypoints = elementOf(made, 'uns', 'palantir_waypoints').cells;
  assert.equal(waypoints[0], made.summary.start_cell);
  assert.equal(new Set(waypoints).size, waypoints.length);

  const check = velocityCheck(pseudotime, read);
  assert.ok(check.ordered, `the clusters' medians ${JSON.stringify(check.medians)}`);
  assert.ok(check.share >= VELOCITY_BARS.palantir, `velocity up the gradient for ${check.share} of ${check.cells} cells`);
  // The pseudotime's rank order is Palantir's from the same root, within Palantir's own spread over its seeds.
  const agreement = PALANTIR.agreement.pseudotimeSpearman;
  const bar = agreement.mean - 2 * agreement.sd;
  const against = PALANTIR.runs.map(run => spearman(pseudotime, referenceArray(run.pseudotime)));
  for (const value of against) assert.ok(value >= bar, `Spearman ${value} against Palantir (its own spread ${agreement.mean} − 2 × ${agreement.sd})`);
  // Each endocrine type is led by its own fate.
  const leading = leadingFates(fates, read.codes, PANCREAS.groups.categories);
  for (const type of endocrine) assert.equal(leading[type].lead, type, `${type}'s cells: led by ${leading[type].lead} (${leading[type].mean})`);
  t.diagnostic(`Pancreas: velocity share ${check.share.toFixed(4)} of ${check.cells} cells; Spearman against Palantir's five seeds ${against.map(value => value.toFixed(6)).join(', ')}; `
    + `${made.summary.waypoints} waypoints, ${made.summary.iterations} refinements; leading fates ${endocrine.map(type => `${type} ${leading[type].mean.toFixed(3)}`).join(', ')}`);

  // The method's own fates, its rule on the categories (Palantir's find_terminal_states on Cellucid's own diffusion
  // maps, which takes Palantir's four cells), at each of Palantir's seeds (its diffusion maps and its
  // waypoints drawn at that seed) against Palantir's run at it, within Palantir's own spread from seed to seed.
  const bars = Object.fromEntries(['leadingFateAgreement', 'entropySpearman'].map(key => [key, PALANTIR.agreement[key].mean - 2 * PALANTIR.agreement[key].sd]));
  const rows = [];
  for (const run of PALANTIR.runs) {
    const atSeed = run.seed === 0 ? made : palantirFrom(diffusionOf(read.latent, 50, { random_state: run.seed }), field, { root, terminal_states: named, random_state: run.seed });
    assert.equal(atSeed.summary.latest_terminals, 0, `seed ${run.seed}: each endocrine type has a cell at an end`);
    assert.deepEqual([...atSeed.read.terminals], endocrine.map(type => PALANTIR.terminalStates[type]), `seed ${run.seed}: Palantir's terminal cells`);
    const ours = leadingOf(elementOf(atSeed, 'obsm', 'palantir_fate_probabilities').frame.values, endocrine.length);
    const theirs = leadingOf(referenceArray(run.fates), endocrine.length);
    const agrees = ours.filter((lead, i) => lead === theirs[i]).length / ours.length;
    const entropy = spearman(elementOf(atSeed, 'obs', 'palantir_entropy').column.values, referenceArray(run.entropy));
    assert.ok(agrees >= bars.leadingFateAgreement, `seed ${run.seed}: the leading fate agrees with Palantir's for ${agrees} of the cells (bar ${bars.leadingFateAgreement})`);
    assert.ok(entropy >= bars.entropySpearman, `seed ${run.seed}: the entropy's Spearman ${entropy} (bar ${bars.entropySpearman})`);
    // The refinement stops where Palantir's does: as many refinements as Palantir's run at the seed made.
    assert.deepEqual([atSeed.summary.iterations, atSeed.summary.converged], [run.refinements, true], `seed ${run.seed}: the refinements`);
    rows.push(`seed ${run.seed} ${agrees.toFixed(3)} / ${entropy.toFixed(3)} (cells ${[...atSeed.read.terminals].join(', ')})`);
  }
  t.diagnostic(`Pancreas, named: the leading fate / the entropy's Spearman against Palantir's run at each seed: ${rows.join('; ')}`);

  // With none named, the run lands whatever the chain finds, and says so where it is fewer than two.
  const found = palantirFrom(maps, field, { root });
  const names = elementOf(found, 'obsm', 'palantir_fate_probabilities').frame.columns;
  assert.equal(names.length, found.summary.terminal_states);
  for (const name of names) assert.ok(PANCREAS.groups.categories.includes(name.replace(/_\d+$/, '')), `a fate found is named by its category: ${name}`);
  const notes = METHOD.notes(found.summary);
  assert.equal(notes.some(note => /stood out/.test(note)), found.summary.terminal_states < 2);
  t.diagnostic(`Pancreas, terminal states found: ${names.join(', ') || 'none'}`);
});

/**
 * A planted Y as Palantir's diffusion maps a file stores (`palantir-order.js`
 * `examplePlanted`): its plane the multiscale space, the eigenvectors a
 * stationary column then the plane; each cell's category its place (the
 * stem's first tenth the start, its arm past the fork).
 */
function plantedY(n) {
  const { space, time } = examplePlanted(makeStream(11), { n, waypoints: 1 });
  const components = new Float32Array(3 * n);
  const codes = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    components[3 * i] = Math.fround(1 / Math.sqrt(n));
    components[3 * i + 1] = space[2 * i];
    components[3 * i + 2] = space[2 * i + 1];
    codes[i] = time[i] < 0.1 ? 0 : time[i] < 0.4 ? 1 : time[i] < 0.7 ? 4 : i % 2 === 0 ? 2 : 3;
  }
  const maps = { components: { values: components, shape: [n, 3] }, multiscaled: { values: space, shape: [n, 2] }, evals: Float64Array.of(1, 0.99, 0.98) };
  return { maps, field: { codes, categories: ['start', 'stem', 'up', 'down', 'fork'] } };
}

test('palantir on a planted Y: its two ends found, each named by its arm, each arm led by its own fate, the entropy highest on the stem; named, the same', () => {
  const { maps, field } = plantedY(1500);
  const { codes, categories } = field;
  const root = { field: 'place', category: 'start', cell: null };
  const options = { root, num_waypoints: 300, knn: 15 };
  const made = palantirFrom(maps, field, options);
  assert.equal(made.summary.terminal_states, 2, JSON.stringify(made.summary));
  const fates = elementOf(made, 'obsm', 'palantir_fate_probabilities').frame;
  assert.deepEqual([...fates.columns].sort(), ['down', 'up']);
  const leading = leadingFates(fates, codes, categories);
  assert.equal(leading.up.lead, 'up');
  assert.equal(leading.down.lead, 'down');
  assert.ok(leading.up.mean > 0.9 && leading.down.mean > 0.9, JSON.stringify(leading));
  const entropy = elementOf(made, 'obs', 'palantir_entropy').column.values;
  const meanOf = code => {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < codes.length; i++) if (codes[i] === code && Number.isFinite(entropy[i])) [sum, count] = [sum + entropy[i], count + 1];
    return sum / count;
  };
  assert.ok(meanOf(1) > meanOf(2) && meanOf(1) > meanOf(3), `stem ${meanOf(1)}, arms ${meanOf(2)}, ${meanOf(3)}`);
  assert.deepEqual(METHOD.notes(made.summary), []);

  const asked = { ...options, terminal_states: { field: 'place', categories: ['up', 'down'] } };
  const named = palantirFrom(maps, field, asked);
  const namedFates = elementOf(named, 'obsm', 'palantir_fate_probabilities').frame;
  assert.deepEqual(namedFates.columns, ['up', 'down']);
  const namedLeading = leadingFates(namedFates, codes, categories);
  assert.equal(namedLeading.up.lead, 'up');
  assert.equal(namedLeading.down.lead, 'down');
  // The step's line names the root's cell and category, the terminal categories and how many terminal states were found.
  const line = METHOD.describe({ ...METHOD.options.defaults(), ...asked }, named.summary);
  for (const fact of [`cell ${named.summary.root_cell}`, 'start (place)', 'up and down of place', '2 terminal states']) assert.ok(line.includes(fact), `${fact}: ${line}`);
});

test('palantir: fewer than two terminal states land with the outputs\' shape kept and say so', () => {
  // None found: one note, which says so and names the option that names them.
  const none = METHOD.notes({ cells: 10, terminal_states: 0, unreached: 0, outside: 0, unreached_terminals: 0, no_fate: 0, iterations: 1, converged: true, recall_mean: 1, recall_p01: 1 });
  assert.equal(none.length, 1);
  assert.ok(/^No terminal state stood out/.test(none[0]) && none[0].includes(`(${METHOD.options.entry('terminal_states').label})`), none[0]);
  // The kernel's first example finds one: a frame of one column, the entropy 0 wherever a fate is.
  const entry = exampleEntry(METHOD, PALANTIR_KERNEL.examples[0]);
  const [made] = computeInline([entry]);
  assert.equal(made.summary.terminal_states, 1);
  const fates = elementOf(made, 'obsm', 'palantir_fate_probabilities').frame;
  assert.equal(fates.shape[1], 1);
  const entropy = elementOf(made, 'obs', 'palantir_entropy').column.values;
  for (let cell = 0; cell < entry.shape.cells; cell++) {
    if (Number.isFinite(fates.values[cell])) assert.equal(entropy[cell], 0);
  }
  const one = METHOD.notes(made.summary)[0];
  assert.ok(/^One terminal state stood out/.test(one) && one.includes(`(${METHOD.options.entry('terminal_states').label})`), one);
  // Its second part, unreached, is counted and said.
  assert.equal(made.summary.outside, 60);
  assert.match(METHOD.notes(made.summary)[1], /^62 cells are not reached from the start along the neighbor graph, 60 of them in another connected part of the diffusion map than the root/);
});

/**
 * A latent of two parts far apart (`palantir-diffmap` makes them two parts of
 * its kernel graph): a chain of three Gaussian blobs `apart` from each other
 * on one axis, whose leading eigenvalues are its own two next to 1, and a
 * line of `line` cells, its place along it planted, its first twentieth the
 * category `start`.
 *
 * @param {{line: number, apart: number}} of
 */
function plantedParts({ line, apart }) {
  const rng = makeStream(5);
  const blob = 200;
  const width = 3;
  const n = 3 * blob + line;
  const latent = new Float32Array(n * width);
  const place = new Float64Array(n).fill(NaN);
  const codes = new Int32Array(n).fill(2);
  // A Gaussian draw of unit variance, from six uniform ones.
  const gauss = () => {
    let sum = 0;
    for (let k = 0; k < 6; k++) sum += rng.unit();
    return (sum - 3) / Math.sqrt(0.5);
  };
  for (let i = 0; i < n; i++) {
    const at = i * width;
    if (i < 3 * blob) {
      latent[at] = apart * Math.floor(i / blob) + gauss();
      latent[at + 1] = gauss();
      latent[at + 2] = 0.1 * gauss();
      continue;
    }
    place[i] = (i - 3 * blob) / (line - 1);
    latent[at] = 1000 + 0.2 * line * place[i];
    latent[at + 1] = 0.05 * gauss();
    latent[at + 2] = 0.05 * gauss();
    codes[i] = place[i] < 0.05 ? 0 : 1;
  }
  return { latent, width, place, line: 3 * blob, field: { codes, categories: ['start', 'line', 'blobs'] } };
}

test('palantir on a planted map of two parts: from the line\'s start, the line\'s order in the components its own eigenvalues choose; a line the maps hold none of is refused', t => {
  const planted = plantedParts({ line: 60, apart: 6 });
  const maps = diffusionOf(planted.latent, planted.width, {});
  const evals = Array.from(maps.evals);
  // Two parts; the blobs' two leading eigenvalues fall most before the rest: a rule over both parts at once keeps those
  // alone, and the line would vary on none of them. The line keeps its own component.
  const k = maps.components.shape[1];
  const onLine = j => {
    for (let i = planted.line; i < planted.place.length; i++) if (maps.components.values[i * k + j] !== 0) return true;
    return false;
  };
  const lineColumns = evals.map((value, j) => [value, j]).filter(([value, j]) => value < 1 && onLine(j));
  assert.ok(lineColumns.length >= 1 && lineColumns.every(([value]) => value < evals[3]), `the line's components lie below the blobs' two: ${JSON.stringify(evals)}`);
  assert.equal(maps.multiscaled.shape[1], 3, 'the blobs\' two components and the line\'s one');
  const root = { field: 'kind', category: 'start', cell: null };
  const made = palantirFrom(maps, planted.field, { root, num_waypoints: 100, knn: 15 });
  const pseudotime = elementOf(made, 'obs', 'palantir_pseudotime').column.values;
  assert.equal(made.summary.outside, planted.line, 'the blobs are outside the root\'s part');
  assert.equal(made.summary.reached, planted.place.length - planted.line);
  assert.equal(pseudotime[made.summary.start_cell], 0, 'the start, the boundary cell nearest the root');
  const along = spearman(pseudotime, planted.place);
  assert.ok(along > 0.99, `the pseudotime follows the line: Spearman ${along}`);
  t.diagnostic(`two parts: the line's pseudotime against its planted order, Spearman ${along.toFixed(6)}; eigenvalues ${evals.map(value => value.toFixed(4)).join(', ')}`);
  for (let i = 0; i < planted.line; i++) assert.ok(Number.isNaN(pseudotime[i]), `blob cell ${i}: no pseudotime`);
  // A shorter line whose component the maps do not hold at all lies at one point of the space: refused, saying so.
  const short = plantedParts({ line: 40, apart: 5 });
  const without = diffusionOf(short.latent, short.width, {});
  assert.throws(() => palantirFrom(without, short.field, { root, num_waypoints: 100, knn: 15 }), error => error instanceof KernelRefusal
    && error.code === 'root-part-at-one-point' && error.facts.cells === 40 && refusalSentence(METHOD, error).length > 0);
});

test('palantir on maps with rows of NaN (cells with no latent value), by the exact and the approximate neighbor search: those cells have no pseudotime or entropy, are counted and said, and the line keeps its order', () => {
  for (const [n, apart, exact] of [[700, 200, true], [6200, 6000, false]]) {
    const rng = makeStream(3);
    const width = 4;
    const line = n - apart;
    const latent = new Float32Array(n * width);
    const codes = new Int32Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      latent[i * width] = i < line ? 0.05 * i : 1e4 + rng.unit();
      for (let l = 1; l < width; l++) latent[i * width + l] = 0.3 * rng.unit();
      if (i < 0.05 * line) codes[i] = 0;
    }
    // Cells of the root's category, of its part and of the other part; and, in the space alone, one more of its part.
    const broken = [2, 50, 51, 120];
    for (const cell of [...broken, line + 3]) latent[cell * width + 1] = NaN;
    const maps = diffusionOf(latent, width, {});
    const dims = maps.multiscaled.shape[1];
    maps.multiscaled.values.fill(NaN, 77 * dims, 78 * dims);
    const made = palantirFrom(maps, { codes, categories: ['start', 'rest'] }, { root: { field: 'kind', category: 'start', cell: null }, num_waypoints: 60, knn: 15 });
    const pseudotime = elementOf(made, 'obs', 'palantir_pseudotime').column.values;
    const entropy = elementOf(made, 'obs', 'palantir_entropy').column.values;
    const without = [...broken, 77].sort((a, b) => a - b);
    assert.deepEqual(Array.from({ length: n }, (_, i) => i).filter(i => i < line && Number.isNaN(pseudotime[i])), without, `${n} cells`);
    for (let i = 0; i < n; i++) if (i >= line || without.includes(i)) assert.ok(Number.isNaN(pseudotime[i]) && Number.isNaN(entropy[i]), `cell ${i} has none`);
    assert.deepEqual([made.summary.reached, made.summary.unreached, made.summary.outside], [line - without.length, apart + without.length, apart - 1]);
    assert.ok(METHOD.notes(made.summary).some(note => note.startsWith(`${(apart + without.length).toLocaleString('en-US')} cells are not reached`)), 'said');
    assert.ok(spearman(pseudotime, Float64Array.from({ length: n }, (_, i) => i)) > 0.98, 'the line\'s order');
    assert.equal(searchRecipe({ cells: n, dimensions: dims, k: 14 }).exact, exact, 'the search this size takes');
  }
});

test('palantir on a scope of fewer cells than the diffusion components asked: the maps\' columns past their pairs are read as none, and every cell is ordered; one cell, with no edge, is refused in words', () => {
  for (const n of [1, 2, 3, 5]) {
    // Cells at distinct places of 3 columns; the first the root's category.
    const latent = Float32Array.from({ length: n * 3 }, (_, i) => ((i * 7919) % 13) / 13);
    const field = { codes: Int32Array.from({ length: n }, (_, cell) => (cell === 0 ? 0 : 1)), categories: ['start', 'rest'] };
    const maps = diffusionOf(latent, 3, {});
    const root = { field: 'kind', category: 'start', cell: null };
    if (n === 1) {
      assert.equal(maps.multiscaled.shape[1], 0, 'one cell: no pair, no column of the space');
      assert.throws(() => palantirFrom(maps, field, { root }), error => error instanceof KernelRefusal && error.code === 'no-space' && refusalSentence(METHOD, error).length > 0);
      continue;
    }
    assert.ok(Array.from(maps.evals).slice(n).every(Number.isNaN), `${n} cells: the columns past the pairs hold none`);
    const made = palantirFrom(maps, field, { root });
    const pseudotime = elementOf(made, 'obs', 'palantir_pseudotime').column.values;
    assert.deepEqual([made.summary.cells, made.summary.reached, made.summary.unreached], [n, n, 0], `${n} cells`);
    assert.deepEqual([Math.min(...pseudotime), Math.max(...pseudotime)], [0, 1], `${n} cells: the pseudotime spans its range`);
  }
  // Copies of one cell are no edge of Palantir's kernel: their maps hold no pair, as one cell's, and are refused so.
  const copies = diffusionOf(new Float32Array(4 * 3).fill(0.5), 3, {});
  assert.equal(copies.multiscaled.shape[1], 0);
  assert.throws(() => palantirFrom(copies, { codes: Int32Array.of(0, 1, 1, 1), categories: ['start', 'rest'] }, { root: { field: 'kind', category: 'start', cell: null } }),
    error => error instanceof KernelRefusal && error.code === 'no-space');
});

test('palantir-cells: the parts read off the stationary columns, the root\'s part kept, the named categories placed', () => {
  const rng = makeStream(3);
  const made = exampleCells(rng, { n: 300, width: 5, dims: 3, apart: 40, alone: 2, terminal: true });
  const run = runInline(PALANTIR_CELLS, { params: { category: 0, cell: -1, width: 5, dims: 3, named: [3, 1] }, inputs: made });
  assert.equal(run.summary.root, 0);
  assert.equal(run.summary.rule, ROOT_RULES.earliest);
  assert.equal(run.summary.parts, 2);
  assert.equal(run.summary.outside, 40);
  for (let cell = 0; cell < 342; cell++) {
    const kept = Number.isFinite(run.outputs.kept[cell * 3]);
    assert.equal(kept, cell < 300, `cell ${cell}`);
    if (kept) assert.deepEqual([...run.outputs.kept.subarray(cell * 3, cell * 3 + 3)], [...made.ms.subarray(cell * 3, cell * 3 + 3)]);
    assert.equal(run.outputs.terminal[cell], made.terminalCodes[cell] === 3 ? 0 : made.terminalCodes[cell] === 1 ? 1 : -1);
  }
  // A cell named outright in the second part keeps that part.
  const second = runInline(PALANTIR_CELLS, { params: { category: 1, cell: 310, width: 5, dims: 3, named: [] }, inputs: { ...made, terminalCodes: new Int32Array(0) } });
  assert.equal(second.summary.root, 310);
  assert.equal(second.summary.outside, 300);
  // A root with no coordinates is refused, by a code its method words.
  assert.throws(() => runInline(PALANTIR_CELLS, { params: { category: 0, cell: 341, width: 5, dims: 3, named: [] }, inputs: { ...made, terminalCodes: new Int32Array(0) } }),
    error => error instanceof KernelRefusal && error.code === 'root-unplaced' && refusalSentence(METHOD, error).length > 0);
  // The same map with two columns past its pairs (a scope of fewer cells than the components asked), each NaN in its
  // eigenvalue and its values: read as none, so every cell is placed as before.
  const pairs = 5;
  const wider = { ...made, diffmap: new Float32Array(342 * (pairs + 2)).fill(NaN), evals: Float64Array.of(...made.evals, NaN, NaN) };
  for (let cell = 0; cell < 342; cell++) wider.diffmap.set(made.diffmap.subarray(cell * pairs, (cell + 1) * pairs), cell * (pairs + 2));
  const past = runInline(PALANTIR_CELLS, { params: { category: 0, cell: -1, width: pairs + 2, dims: 3, named: [3, 1] }, inputs: wider });
  assert.deepEqual([past.summary.root, past.summary.parts, past.summary.outside, past.summary.inside], [run.summary.root, 2, 40, run.summary.inside]);
  assert.deepEqual([past.outputs.kept, past.outputs.terminal], [run.outputs.kept, run.outputs.terminal]);
  // A map that holds no pair places no cell.
  const none = { ...wider, evals: new Float64Array(pairs + 2).fill(NaN) };
  assert.throws(() => runInline(PALANTIR_CELLS, { params: { category: 0, cell: -1, width: pairs + 2, dims: 3, named: [] }, inputs: { ...none, terminalCodes: new Int32Array(0) } }),
    error => error instanceof KernelRefusal && error.code === 'root-unplaced');
  // Codes at cells: −1 for none.
  const at = runInline(CODES_AT, { params: {}, inputs: { codes: Int32Array.of(2, -1, 0), cells: Int32Array.of(2, 1, -1, 0) } });
  assert.deepEqual([...at.outputs.at], [0, -1, -1, 2]);
  assert.equal(at.summary.none, 2);
});

test('palantir: fates found are named by their cells\' categories in the root\'s field, twice-found ones numbered, one of no category by its cell', () => {
  const read = { terminals: Int32Array.of(40, 7, 12, 3), categories: Int32Array.of(2, 2, -1, 0) };
  const filled = { root: { codes: { categories: ['Ductal', 'Alpha', 'Beta'] } } };
  assert.deepEqual(fateNames({ terminal_states: null }, { originals: Uint32Array.of(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 100) }, read, filled), ['Beta', 'Beta_2', 'cell_100', 'Ductal']);
  assert.deepEqual(fateNames({ terminal_states: { field: 'clusters', categories: ['Beta', 'Alpha'] } }, {}, read, filled), ['Beta', 'Alpha']);
  // Each a column a store holds: a category's / or : is _, numbered past a name a store holds as it is (by letter case too).
  const odd = { root: { codes: { categories: ['NK/T', 'CD14: mono', 'nk_t'] } } };
  assert.deepEqual(fateNames({ terminal_states: null }, {}, { terminals: Int32Array.of(5, 6, 7), categories: Int32Array.of(0, 1, 2) }, odd), ['NK_T_2', 'CD14_ mono', 'nk_t']);
  assert.deepEqual(fateNames({ terminal_states: { field: 'clusters', categories: ['NK/T', '_index'] } }, {}, read, filled), ['NK_T', '_index_2']);
});

test('palantir: maps whose multiscale space has no column are refused in the method\'s words, as the plan reads them and as the run lays out the chain after making them', () => {
  const params = { ...METHOD.options.defaults(), root: { field: 'clusters', category: 'start', cell: null } };
  const shape = { cells: 100, originals: null, result: { roles: ['components', 'multiscaled', 'evals'], widths: { components: 4, multiscaled: 0 } }, cell: { field: 'clusters', category: 'start', code: 0, row: -1, cells: 10 }, categories: null };
  const refusal = error => error instanceof KernelRefusal && error.code === 'no-space' && error.facts.components === 4 && refusalSentence(METHOD, error).length > 0;
  assert.throws(() => PALANTIR_KERNEL.resolve(params, shape), refusal);
  // Made in the same run, the space's width is known once they are: the recipe resolves, its chain does not.
  const unsized = { ...shape, result: { ...shape.result, widths: { components: 4, multiscaled: null } } };
  const resolved = PALANTIR_KERNEL.resolve(params, unsized);
  assert.throws(() => PALANTIR_KERNEL.chain(resolved, shape), refusal);
});

test('palantir at half a million cells: the sampling holds none of what follows it, and the distances held with it fit the 3 GiB a shared chain may hold', () => {
  const cells = 561_947;
  const shape = {
    cells, originals: null, result: { roles: ['components', 'multiscaled', 'evals'], widths: { components: 10, multiscaled: 5 } },
    cell: { field: 'cell_type', category: 'start', code: 0, row: -1, cells: 1 }, categories: null,
  };
  const resolved = PALANTIR_KERNEL.resolve({ ...METHOD.options.defaults(), root: { field: 'cell_type', category: 'start', cell: null } }, shape);
  const planned = runChain([{ method: METHOD, resolved, shape }]);
  const [own] = planned.methods;
  const on = { transport: 'shared', workers: 8 };
  const whole = planChain(planned.steps, on).steps;
  const waypoints = 1200;
  const first = planChain(openingSteps(planned), on);
  const { steps } = partSteps(planned.steps, own, ({ step, output }) => (output === 'waypoints' ? waypoints : whole[step].specs[output].length));
  const paths = steps.findIndex(step => step.program.id === 'shortest-paths');
  const { blocks } = planChain(steps, on).steps[paths].streams.D.integers;
  const second = planChain(steps.map((step, at) => (at !== paths ? step : { ...step, streams: { D: { ...step.streams.D, slots: blocks } } })), on);
  assert.equal(second.steps[paths].outputStreams.D, true);
  assert.ok(second.heldBytes > 4 * cells * waypoints && second.heldBytes <= 3 * 2 ** 30, `${second.heldBytes} bytes with the distances held`);
  assert.ok(first.heldBytes < second.heldBytes / 10, `${first.heldBytes} bytes before they are`);
});

test('palantir through the page\'s run: its diffusion maps made first, its chain in two parts, the root\'s part of four reached and ordered, a named category of another part said; gene trends along its pseudotime', async t => {
  const page = await openComputePage(t);
  // The groups' field as the page holds a field it loaded.
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Int8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length), loaded: true });
  const root = { field: 'cell_type', category: GROUPS[0], cell: null };
  const price = await page.compute.priceRun('compute.palantir', { root, num_waypoints: 40, knn: 10 });
  assert.deepEqual(price.steps.map(step => step.method), ['palantir-diffmap', 'palantir']);
  // What the page counts for the chain while Palantir's step runs: the first part's, then the second's.
  const counted = [];
  const off = page.compute.queue.subscribe(({ run }) => {
    const bytes = memoryReport().workingSet[COMPUTE_PART];
    if (run.step !== null && run.steps[run.step].method === 'palantir' && bytes !== undefined && bytes !== counted.at(-1)) counted.push(bytes);
  });
  const ran = await page.act('compute.palantir', { root, num_waypoints: 40, knn: 10, terminal_states: { field: 'cell_type', categories: [GROUPS[1]] } });
  off();
  assert.ok(counted.at(-2) < counted.at(-1), `the first part holds less than the second: ${counted}`);
  assert.deepEqual(ran.arrays, [
    { slot: 'obs', key: 'palantir_pseudotime' }, { slot: 'obs', key: 'palantir_entropy' }, { slot: 'obsm', key: 'palantir_fate_probabilities' }, { slot: 'uns', key: 'palantir_waypoints' },
  ]);
  // The planted groups are four parts of the kernel graph: the root's is reached, the rest are outside it.
  const quarter = page.n / GROUPS.length;
  assert.equal(ran.reached, quarter);
  assert.equal(ran.outside, page.n - quarter);
  assert.equal(ran.unreached_terminals, 1);
  assert.equal(ran.terminal_states, 1);
  const pseudotime = (await readElement(page, ran.result, 'obs', 'palantir_pseudotime')).parts.values;
  for (let cell = 0; cell < page.n; cell++) assert.equal(Number.isFinite(pseudotime[cell]), cell % GROUPS.length === 0, `cell ${cell}`);
  const recipe = indexOf(page.computed.value()).byId.get(ran.result).recipe;
  assert.deepEqual(recipe.params.terminal_states, { field: 'cell_type', categories: [GROUPS[1]] });
  assert.deepEqual(recipe.inputs.map(input => [input.role, input.key]), [['root', 'cell_type'], ['terminals', 'cell_type'], ['diffusion', 'DM_EigenVectors']]);
  assert.ok(ran.notes.some(note => note.startsWith(`${page.n - quarter} cells are not reached`)), JSON.stringify(ran.notes));
  // Its pseudotime names its fates as its lineages: gene trends along it follow each (`resolve.js` `lineagesOf`).
  assert.equal(METHOD.outputs.find(output => output.role === 'pseudotime').lineages, 'fates');
  assert.deepEqual(indexOf(page.computed.value()).byId.get(ran.result).elements.find(element => element.key === 'palantir_fate_probabilities').about.columns, [GROUPS[1]]);

  // Automatic: found states in the root's part, named by their category; the same maps read again, nothing made first.
  const found = await page.act('compute.palantir', { root, num_waypoints: 40, knn: 10, key_added: 'again' });
  assert.equal(found.reached, quarter);
  // The fates' columns as the result's record holds them (a computed read answers the values).
  const lineages = indexOf(page.computed.value()).byId.get(found.result).elements.find(element => element.key === found.arrays[2].key).about.columns;
  assert.equal(lineages.length, found.terminal_states);
  for (const column of lineages) assert.match(column, new RegExp(`^${GROUPS[0]}(_\\d+)?$`));

  // The root's part varies in its own components of the multiscale space: its pseudotime orders its cells.
  const along = (await readElement(page, found.result, 'obs', found.arrays[0].key)).parts.values;
  const ordered = new Set();
  for (let cell = 0; cell < page.n; cell += GROUPS.length) ordered.add(along[cell]);
  assert.ok(ordered.size > quarter / 2, `${ordered.size} values of the pseudotime on the root's part of ${quarter} cells`);
  // Gene trends along it, end to end: its lineages are its fates found, and each lineage's trends land. The page reads
  // the pseudotime as it reads any field, its loading said to no card here.
  const notifications = getNotificationCenter();
  const kept = { loading: notifications.loading, complete: notifications.complete, fail: notifications.fail };
  Object.assign(notifications, { loading: () => 'loading', complete: () => {}, fail: () => {} });
  t.after(() => Object.assign(notifications, kept));
  page.state.setFieldLoader(async descriptor => {
    const read = await page.adapter.getObsFieldData(descriptor.key);
    return { values: new (read.dtype === 'float64' ? Float64Array : Float32Array)(read.data) };
  });
  const trends = await page.act('compute.gene-trends', { pseudotime: found.arrays[0].key, use_mask: false });
  await page.compute.queue.whenIdle();
  const trended = indexOf(page.computed.value()).byId.get(trends.result);
  assert.deepEqual(trended.recipe.params.lineages, lineages.length === 0 ? ['all'] : lineages);
  assert.deepEqual(trended.recipe.inputs.find(input => input.role === 'pseudotime').key, found.arrays[0].key);
  assert.equal(trends.binned, quarter, 'the cells the pseudotime reaches, and no other');
  for (const lineage of trended.recipe.params.lineages) {
    const frame = await readElement(page, trends.result, 'varm', `gene_trends_${lineage}`);
    assert.ok(frame.parts.values.some(Number.isFinite), `the trends of ${lineage} hold numbers`);
  }
});

test('palantir priced again on the page: its refinements up to their most until its result\'s recipe ran, then at those that run made; on other cells, with another seed or other waypoints, up to their most again', async t => {
  const page = await openComputePage(t);
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Int8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length), loaded: true });
  const asked = { root: { field: 'cell_type', category: GROUPS[0], cell: null }, num_waypoints: 40, knn: 10, terminal_states: { field: 'cell_type', categories: [GROUPS[1]] } };
  const priced = async (params = asked) => {
    const price = await page.compute.priceRun('compute.palantir', params);
    assert.equal(price.steps.find(step => step.method === 'palantir')?.reuse, false, 'Palantir is computed');
    return price.upTo;
  };
  assert.equal(await priced(), true, 'a first run is priced up to its most');
  const ran = await page.act('compute.palantir', asked);
  await page.compute.queue.whenIdle();
  // Another result is another run of it, whose refinements its data decide: another seed, other waypoints, other cells.
  assert.equal(await priced({ ...asked, random_state: 1 }), true, 'another seed');
  assert.equal(await priced({ ...asked, num_waypoints: 50 }), true, 'other waypoints');
  page.state.categoryTransparency = Uint8Array.from({ length: page.n }, (_, cell) => (cell < page.n / 2 ? 1 : 0));
  assert.equal(await priced({ ...asked, cells: 'visible' }), true, 'other cells');
  page.state.categoryTransparency = new Uint8Array(page.n).fill(1);
  // The same recipe, its result gone from the page and the browser, computed again: priced at the refinements its run made.
  await removeForGood(page, ran);
  assert.equal(await priced(), false, 'the same recipe');
});

test('palantir through the page\'s run, of categories no store names a column by: computed and stored, each fate a column a store holds, said; gene trends along it keyed so; maps with no diffusion component refused in words after they are made', async t => {
  const groups = ['alpha', 'NK/T', 'CD14: mono', 'delta'];
  const page = await openComputePage(t, { dataset: { groups } });
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...groups], codes: Int8Array.from({ length: page.n }, (_, cell) => cell % groups.length), loaded: true });
  const notifications = getNotificationCenter();
  const kept = { loading: notifications.loading, complete: notifications.complete, fail: notifications.fail };
  Object.assign(notifications, { loading: () => 'loading', complete: () => {}, fail: () => {} });
  t.after(() => Object.assign(notifications, kept));
  page.state.setFieldLoader(async descriptor => {
    const read = await page.adapter.getObsFieldData(descriptor.key);
    return { values: new (read.dtype === 'float64' ? Float64Array : Float32Array)(read.data) };
  });

  // Terminal states named by categories with / and :, from the root's part of NK/T: computed and stored, the columns
  // as a store names them, and the note says so.
  const root = { field: 'cell_type', category: 'NK/T', cell: null };
  const named = await page.act('compute.palantir', { root, num_waypoints: 40, knn: 10, terminal_states: { field: 'cell_type', categories: ['CD14: mono', 'delta'] } });
  const columns = result => indexOf(page.computed.value()).byId.get(result.result).elements.find(element => element.key === result.arrays[2].key).about.columns;
  assert.deepEqual(columns(named), ['CD14_ mono', 'delta']);
  assert.equal(named.renamed_fates, 1);
  for (const note of METHOD.notes(named)) assert.ok(named.notes.includes(note), note);
  // Found: each named by its category in the root's field, NK/T.
  const found = await page.act('compute.palantir', { root, num_waypoints: 40, knn: 10, key_added: 'found' });
  const lineages = columns(found);
  assert.equal(lineages.length, found.terminal_states);
  for (const column of lineages) assert.match(column, /^NK_T(_\d+)?$/);
  // Gene trends along it: one key a lineage, each a key a store holds.
  const trends = await page.act('compute.gene-trends', { pseudotime: found.arrays[0].key, use_mask: false });
  assert.deepEqual(trends.arrays.filter(array => array.slot === 'varm').map(array => array.key), (lineages.length === 0 ? ['all'] : lineages).map(lineage => `gene_trends_${lineage}`));

  // Maps of four parts in three components hold each part's stationary one alone: made first (a page that has none),
  // they land and say so; Palantir on them is refused in its words once the run knows their space has no column.
  const bare = await openComputePage(t);
  Object.assign(bare.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type'), {
    categories: [...GROUPS], codes: Int8Array.from({ length: bare.n }, (_, cell) => cell % GROUPS.length), loaded: true,
  });
  const flat = await bare.act('compute.palantir', { root: { field: 'cell_type', category: GROUPS[0], cell: null }, n_components: 3, num_waypoints: 40, knn: 10 }).then(() => null, error => error);
  assert.equal(flat?.name, 'ActionRefused', String(flat));
  assert.deepEqual([flat.code, flat.message], ['bad-params', refusalSentence(METHOD, new KernelRefusal('no-space', { components: 3 }))]);
  assert.deepEqual(bare.computed.value().results.map(result => result.method), ['palantir-diffmap']);
  assert.equal(bare.computed.value().results[0].elements.find(element => element.key === 'DM_EigenVectors_multiscaled').about.shape[1], 0);
});

test('palantir priced in a room that does not hold its distances at the most waypoints says what the run may keep aside, up to that; in a room that holds them, nothing', async t => {
  // Enough cells that the distances at the most waypoints are more blocks than the arena holds of a spilled stream:
  // those of fewer cells it holds whatever the room.
  const page = await openComputePage(t, { dataset: { n: 40_000 } });
  const codes = Int8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length);
  Object.assign(page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type'), { categories: [...GROUPS], codes, loaded: true });
  // A small room lets the page's fields go: the root's is loaded again, its loading said to no card here.
  const notifications = getNotificationCenter();
  const kept = { loading: notifications.loading, complete: notifications.complete, fail: notifications.fail };
  Object.assign(notifications, { loading: () => 'loading', complete: () => {}, fail: () => {} });
  t.after(() => Object.assign(notifications, kept));
  page.state.setFieldLoader(async () => ({ codes }));
  const params = { root: { field: 'cell_type', category: GROUPS[0], cell: null }, knn: 10 };
  t.after(() => setWorkingSet('elsewhere', 0));
  const priceIn = room => {
    setWorkingSet('elsewhere', 0);
    const { allowanceBytes, workingSetBytes } = memoryReport();
    setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - room));
    return page.compute.priceRun('compute.palantir', params);
  };
  const aside = /\b(keeps|may keep up to) [\d.]+ [KMG]?B aside in this browser's storage/;
  // Its own diffusion maps first: the price is then Palantir's chain alone, in its two parts.
  await page.act('compute.palantir-diffmap', {});
  const held = await priceIn(Number.MAX_SAFE_INTEGER);
  assert.equal(held.limit, null);
  assert.doesNotMatch(held.words, aside, 'a room that holds them keeps nothing aside');
  // The least room that holds them at the most waypoints; a byte less keeps them aside there, on the same workers.
  let low = 0;
  let high = held.peakBytes;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (aside.test((await priceIn(middle)).words)) low = middle;
    else high = middle;
  }
  const tight = await priceIn(low);
  assert.deepEqual([tight.workers, tight.limit], [held.workers, null]);
  // Planned beside the reader's fills: what its price says it holds at its peak is within the room.
  assert.ok(tight.peakBytes <= low, `${tight.peakBytes} bytes at its peak in ${low}`);
  // The run plans its second part at the waypoints its first made, which may be fewer: held in this room, then.
  assert.equal(tight.words.match(aside)?.[1], 'may keep up to', tight.words);
});
