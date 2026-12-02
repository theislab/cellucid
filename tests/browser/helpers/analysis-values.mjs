// The analyses' statistics on fixed inputs: every number they answer, labelled, in a fixed order, for the
// determinism witness across engines (`tests/browser/compute-determinism-*.spec.mjs`), which digests them by
// area in each engine. It calls only the analyses' entry points (markers, two samples, composition,
// pseudobulk with edgeR and limma, the Detailed view's tests, the density curve), on the scanpy fixture,
// the limma fixture and values drawn from an integer stream that is the same in every engine.
//
//   analysisValues(base, readJson) → [[label, value], ...]
//   base: the URL of a tree root holding assets/js and tests/fixtures/analysis ('' on the app's own origin);
//   readJson: url → Promise of the parsed file.

/** A small linear congruential stream, in integers only (the same values in every engine). */
function stream(seed) {
  let s = seed >>> 0;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
  return { int: n => next() % n, unit: () => next() / 4294967296 };
}

function collect(out, label, value) {
  if (typeof value === 'number') { out.push([label, value]); return; }
  if (value === null || value === undefined || typeof value !== 'object') return;
  if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) collect(out, `${label}[${i}]`, value[i]);
    return;
  }
  for (const key of Object.keys(value)) collect(out, `${label}.${key}`, value[key]);
}

export async function analysisValues(base, readJson) {
  const js = path => import(`${base}/assets/js/${path}`);
  const gs = await js('app/analysis/operations/gene-statistics.js');
  const st = await js('app/analysis/stats/statistical-tests.js');
  const cat = await js('app/analysis/stats/categorical-tests.js');
  const comp = await js('app/analysis/stats/composition-tests.js');
  const counts = await js('app/analysis/operations/composition-counts.js');
  const pb = await js('app/analysis/stats/pseudobulk.js');
  const dens = await js('app/analysis/plots/density-curve.js');
  const reference = await readJson(`${base}/tests/fixtures/analysis/scanpy-reference.json`);
  const limma = await readJson(`${base}/tests/fixtures/analysis/pseudobulk-limma-reference.json`);
  const out = [];

  // Markers (rank_genes_groups' cases of the scanpy fixture), every gene of every group.
  const { var_names: GENES, obs, X } = reference.data;
  const GROUPS = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5'];
  const groupOfCell = Int32Array.from(obs.group, name => GROUPS.indexOf(name));
  const column = (j, scaled) => Float32Array.from(X, row => (scaled ? row[j] - 1 : row[j]));
  const METHODS = { wilcoxon: 'wilcox', 't-test': 'ttest', 't-test_overestim_var': 'ttest_overestim_var' };
  const markerCases = Object.entries(reference.rank_genes_groups).map(([name, { options }]) => [name, options]);
  markerCases.push(['exact-stored', { method: 'wilcoxon', exact: true, foldChange: { mode: 'stored' } }]);
  markerCases.push(['ttest-log1p-base2', { method: 't-test', foldChange: { mode: 'log1p', base: 2 } }]);
  for (const [name, options] of markerCases) {
    const reference_ = options.reference === undefined ? -1 : GROUPS.indexOf(options.reference);
    const chosen = options.groups ?? GROUPS;
    const tested = Uint8Array.from(GROUPS, g => (chosen.includes(g) && g !== options.reference ? 1 : 0));
    const context = gs.createGroupingContext(groupOfCell, GROUPS.length, { tested, reference: reference_ });
    const pvals = GROUPS.map(() => new Float64Array(GENES.length));
    for (let j = 0; j < GENES.length; j++) {
      const r = gs.groupMarkers(gs.geneSampleOf(column(j, options.layer === 'scaled')), context, {
        method: METHODS[options.method],
        minCells: 2,
        pConvention: options.exact ? 'exact' : options.tie_correct === true ? 'normal_tie' : 'normal',
        foldChange: options.foldChange ?? { mode: 'log1p', base: null },
      });
      for (let g = 0; g < GROUPS.length; g++) {
        out.push([`markers ${name} ${GROUPS[g]} ${GENES[j]} score`, r.scores[g]]);
        out.push([`markers ${name} ${GROUPS[g]} ${GENES[j]} log2FC`, r.log2FoldChange[g]]);
        out.push([`markers ${name} ${GROUPS[g]} ${GENES[j]} p`, r.pValues[g]]);
        pvals[g][j] = r.pValues[g];
      }
    }
    for (let g = 0; g < GROUPS.length; g++) collect(out, `markers ${name} ${GROUPS[g]} BH`, st.benjaminiHochbergAdjusted(pvals[g]).adjustedPValues);
  }

  // Two samples (SciPy mannwhitneyu's cases), under each test.
  reference.mannwhitneyu.forEach((entry, k) => {
    const of = (gene, group) => {
      const j = GENES.indexOf(gene);
      return Float32Array.from(X.filter((_row, cell) => obs.group[cell] === group), row => row[j]);
    };
    const x = entry.x !== undefined ? Float64Array.from(entry.x) : of(entry.gene, entry.a);
    const y = entry.y !== undefined ? Float64Array.from(entry.y) : of(entry.gene, entry.b);
    for (const method of ['wilcox', 'ttest']) {
      collect(out, `two-sample ${k} ${method}`, gs.twoSampleDifferential(gs.geneSampleOf(x, 0), gs.geneSampleOf(y, 1), method));
    }
  });

  // Composition (the fixture's cases), every method and correction.
  const { composition } = reference;
  const codesOf = (values, names) => { const ix = new Map(names.map((n, i) => [n, i])); return Uint8Array.from(values, v => ix.get(v)); };
  const identity = n => Int32Array.from({ length: n }, (_, i) => i);
  for (const kase of composition.cases) {
    const counted = counts.compositionCounts({
      typeCodes: codesOf(reference.data.obs.group, composition.types),
      typeIndexOfCode: identity(composition.types.length),
      typeCount: composition.types.length,
      sampleCodes: kase.samples ? codesOf(reference.data.obs.sample, composition.samples) : null,
      sampleIndexOfCode: kase.samples ? identity(composition.samples.length) : null,
      sampleCount: kase.samples ? composition.samples.length : 1,
      conditionCodes: codesOf(kase.condition, kase.conditionNames),
      conditionIndexOfCode: identity(kase.conditionNames.length),
      conditionCount: kase.conditionNames.length,
      scope: null,
    });
    const present = counts.presentCompositionUnits(counted, kase.conditionNames.length);
    for (const method of kase.samples ? ['logit', 'clr', 'rank'] : ['logit']) {
      for (const correction of ['bh', 'bonferroni']) {
        collect(out, `composition ${kase.name} ${method} ${correction}`, comp.testComposition({
          counts: present.counts, typeCount: composition.types.length, unitCount: present.unitCount,
          conditionOfUnit: present.unitCondition, conditionCount: kase.conditionNames.length,
          samples: kase.samples, method, correction,
        }));
      }
    }
  }

  // Pseudobulk with edgeR's TMM and limma (the R fixture's cases).
  const number = v => (v === null ? NaN : v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v);
  const numbers = vs => Float64Array.from(vs, number);
  limma.cases.forEach((kase, k) => {
    const input = kase.input;
    const units = { unitCount: input.units, unitSide: Uint8Array.from(input.sides), unitSample: Int32Array.from(input.samples) };
    collect(out, `pseudobulk ${k}`, pb.pseudobulkLimma({
      sums: numbers(input.sums), measured: numbers(input.measured), expressing: numbers(input.expressing),
      geneCount: input.genes, units, pairOf: input.paired ? pb.pairedUnits(units).pairOf : null,
      counts: input.counts, unitLibraries: input.unitLibraries === null ? null : numbers(input.unitLibraries),
      minCellsPerSample: input.minCellsPerSample, foldChange: { mode: 'stored', base: null },
    }));
  });

  // The Detailed view's tests on drawn values: two groups, paired, k groups, tables.
  const rng = stream(20261117);
  const draw = (n, shift, spread) => Array.from({ length: n }, () => shift + spread * (rng.unit() + rng.unit() + rng.unit() - 1.5));
  for (let k = 0; k < 12; k++) {
    const n = 5 + rng.int(200);
    const a = draw(n, 0, 1 + rng.int(4));
    const b = draw(5 + rng.int(200), rng.unit() * 2, 1 + rng.int(4));
    collect(out, `t ${k}`, st.tTest(a, b));
    collect(out, `mann-whitney ${k}`, st.mannWhitneyU(a.map(v => Math.round(v * 4) / 4), b.map(v => Math.round(v * 4) / 4)));
    collect(out, `paired t ${k}`, st.pairedTTest(a, draw(n, 0.3, 1)));
    const groups = Array.from({ length: 2 + rng.int(5) }, () => draw(3 + rng.int(100), rng.unit(), 1));
    collect(out, `anova ${k}`, st.oneWayANOVA(groups));
    collect(out, `kruskal ${k}`, st.kruskalWallis(groups.map(g => g.map(v => Math.round(v * 2) / 2))));
    const rows = 2 + rng.int(3);
    const cols = 2 + rng.int(3);
    const table = Array.from({ length: rows }, () => Array.from({ length: cols }, () => 1 + rng.int(60)));
    collect(out, `chi-square ${k}`, cat.chiSquaredIndependence(table));
    collect(out, `fisher ${k}`, cat.fisherExact2x2(rng.int(30), rng.int(30), rng.int(30), rng.int(30)));
  }

  // The density curve (the KDE), each bandwidth.
  for (const bandwidth of ['narrow', 'auto', 'wide']) {
    const values = draw(400, 2, 3);
    collect(out, `density ${bandwidth}`, dens.densityCurveOrPlan(values, dens.getBandwidthMultiplier(bandwidth), Infinity));
  }
  return out;
}
