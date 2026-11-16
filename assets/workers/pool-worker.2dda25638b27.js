// assets/js/app/analysis/operations/operations.js
var OperationType = {
  COMPUTE_CORRELATION: "COMPUTE_CORRELATION",
  COMPUTE_DIFFERENTIAL: "COMPUTE_DIFFERENTIAL",
  SET_TWO_GROUP_CONTEXT: "SET_TWO_GROUP_CONTEXT",
  COMPUTE_DIFFERENTIAL_OF_COLUMNS: "COMPUTE_DIFFERENTIAL_OF_COLUMNS",
  CLEAR_TWO_GROUP_CONTEXT: "CLEAR_TWO_GROUP_CONTEXT",
  COMPUTE_DIFFERENTIAL_OF_SUBSET: "COMPUTE_DIFFERENTIAL_OF_SUBSET",
  COMPUTE_KERNEL_DENSITY: "COMPUTE_KERNEL_DENSITY",
  COMPUTE_BOX_STATISTICS: "COMPUTE_BOX_STATISTICS",
  COMPUTE_VIOLIN_DENSITY: "COMPUTE_VIOLIN_DENSITY",
  COMPUTE_SUMMARY_STATISTICS: "COMPUTE_SUMMARY_STATISTICS",
  COMPUTE_STATISTICAL_TESTS: "COMPUTE_STATISTICAL_TESTS",
  COMPUTE_ORDER_STATISTICS: "COMPUTE_ORDER_STATISTICS",
  COMPUTE_HISTOGRAM_SAMPLES: "COMPUTE_HISTOGRAM_SAMPLES",
  COMPUTE_DENSITY_PLAN: "COMPUTE_DENSITY_PLAN",
  COMPUTE_PAIRWISE_DISTANCES: "COMPUTE_PAIRWISE_DISTANCES",
  COMPUTE_AGGLOMERATION: "COMPUTE_AGGLOMERATION",
  COMPUTE_CSV_EXPORT: "COMPUTE_CSV_EXPORT",
  COMPUTE_GENE_MOMENTS: "COMPUTE_GENE_MOMENTS",
  // --- composition and dot plot ---
  COMPOSITION_COUNTS: "COMPOSITION_COUNTS",
  GROUP_SUMMARY_SET_CONTEXT: "GROUP_SUMMARY_SET_CONTEXT",
  GROUP_SUMMARY_COMPUTE_GENES: "GROUP_SUMMARY_COMPUTE_GENES",
  GROUP_SUMMARY_CLEAR_CONTEXT: "GROUP_SUMMARY_CLEAR_CONTEXT",
  // --- a run's values: its cells' factors (task-values.js) ---
  SET_CELL_SCALE: "SET_CELL_SCALE",
  CLEAR_CELL_SCALE: "CLEAR_CELL_SCALE"
};
var Operations = {
  [OperationType.COMPUTE_CORRELATION]: {
    id: OperationType.COMPUTE_CORRELATION,
    name: "Compute Correlation",
    description: "Compute Pearson or Spearman correlation coefficient with p-value",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_DIFFERENTIAL]: {
    id: OperationType.COMPUTE_DIFFERENTIAL,
    name: "Compute Differential Expression",
    description: "Compute differential expression statistics (Mann-Whitney U or Welch t-test)",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.SET_TWO_GROUP_CONTEXT]: {
    id: OperationType.SET_TWO_GROUP_CONTEXT,
    name: "Set Two-Group Context",
    description: "Hold the two groups of a differential expression run, cell by cell, for its genes",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS]: {
    id: OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS,
    name: "Compute Differential Expression of Gene Columns",
    description: "Differential expression of a batch of whole gene columns between the two held groups",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.CLEAR_TWO_GROUP_CONTEXT]: {
    id: OperationType.CLEAR_TWO_GROUP_CONTEXT,
    name: "Clear Two-Group Context",
    description: "Release the two groups held for a differential expression run",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET]: {
    id: OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET,
    name: "Compute Differential Expression of a Cell Subset",
    description: "Differential expression of a run of genes read in the cells of the two held groups",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_KERNEL_DENSITY]: {
    id: OperationType.COMPUTE_KERNEL_DENSITY,
    name: "Compute Kernel Density",
    description: "Evaluate a Gaussian kernel density at a slice of evaluation points",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_BOX_STATISTICS]: {
    id: OperationType.COMPUTE_BOX_STATISTICS,
    name: "Compute Box Statistics",
    description: "Box-plot statistics and drawn points, as Plotly computes them from raw values",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_VIOLIN_DENSITY]: {
    id: OperationType.COMPUTE_VIOLIN_DENSITY,
    name: "Compute Violin Density",
    description: "A slice of the kernel density grid a violin draws, as Plotly computes it",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_SUMMARY_STATISTICS]: {
    id: OperationType.COMPUTE_SUMMARY_STATISTICS,
    name: "Compute Summary Statistics",
    description: "Count, mean, median, standard deviation, minimum and maximum of one page",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_STATISTICAL_TESTS]: {
    id: OperationType.COMPUTE_STATISTICAL_TESTS,
    name: "Compute Statistical Tests",
    description: "The two-group or multi-group tests of continuous pages",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_ORDER_STATISTICS]: {
    id: OperationType.COMPUTE_ORDER_STATISTICS,
    name: "Compute Order Statistics",
    description: "Values at given positions of the ascending order of finite values",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_HISTOGRAM_SAMPLES]: {
    id: OperationType.COMPUTE_HISTOGRAM_SAMPLES,
    name: "Compute Histogram Samples",
    description: "Shared histogram bins and each page's representative sample",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_DENSITY_PLAN]: {
    id: OperationType.COMPUTE_DENSITY_PLAN,
    name: "Compute Density Plan",
    description: "A page's density curve, or the plan its kernel sum is split by",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_PAIRWISE_DISTANCES]: {
    id: OperationType.COMPUTE_PAIRWISE_DISTANCES,
    name: "Compute Pairwise Distances",
    description: "A block of rows of the condensed distance matrix of a clustering",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_AGGLOMERATION]: {
    id: OperationType.COMPUTE_AGGLOMERATION,
    name: "Compute Agglomeration",
    description: "Hierarchical clustering merges and leaf order from condensed distance blocks",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_CSV_EXPORT]: {
    id: OperationType.COMPUTE_CSV_EXPORT,
    name: "Compute CSV Export",
    description: "The lines of a range of rows of a per-cell CSV file, as a Blob",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COMPUTE_GENE_MOMENTS]: {
    id: OperationType.COMPUTE_GENE_MOMENTS,
    name: "Compute Gene Moments",
    description: "Sum, sum of squares and non-zero count of each of a batch of gene columns over every cell",
    workerCapable: true,
    cpuCapable: true
  },
  // --- composition and dot plot ---
  [OperationType.COMPOSITION_COUNTS]: {
    id: OperationType.COMPOSITION_COUNTS,
    name: "Composition Counts",
    description: "Cells of each cell type in each sample or condition, in one pass over the cells",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.GROUP_SUMMARY_SET_CONTEXT]: {
    id: OperationType.GROUP_SUMMARY_SET_CONTEXT,
    name: "Set Group Summary Context",
    description: "Hold the group of every cell for a dot plot run",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.GROUP_SUMMARY_COMPUTE_GENES]: {
    id: OperationType.GROUP_SUMMARY_COMPUTE_GENES,
    name: "Group Summary of Genes",
    description: "Per-group cells with a value, sum, cells above the expression cutoff and their sum, for a run of genes",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.GROUP_SUMMARY_CLEAR_CONTEXT]: {
    id: OperationType.GROUP_SUMMARY_CLEAR_CONTEXT,
    name: "Clear Group Summary Context",
    description: "Release the groups of a dot plot run",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.SET_CELL_SCALE]: {
    id: OperationType.SET_CELL_SCALE,
    name: "Set Cell Scale",
    description: "Hold a run's per-cell library-size factors, which its tasks that name them normalize their delivered genes by",
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.CLEAR_CELL_SCALE]: {
    id: OperationType.CLEAR_CELL_SCALE,
    name: "Clear Cell Scale",
    description: "Release a run's per-cell library-size factors",
    workerCapable: true,
    cpuCapable: true
  }
};
var WORKER_CAPABLE_OPERATIONS = new Set(
  Object.values(Operations).filter((op) => op.workerCapable).map((op) => op.id)
);
var CPU_CAPABLE_OPERATIONS = new Set(
  Object.values(Operations).filter((op) => op.cpuCapable).map((op) => op.id)
);

// assets/js/app/analysis/operations/math-utils.js
function compensatedMean(values, pivot) {
  const n = values.length;
  if (n === 0) return NaN;
  let sum = 0;
  let compensation = 0;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < n; i++) {
    const raw = values[i];
    const value = raw - pivot;
    const total = sum + value;
    compensation += Math.abs(sum) >= Math.abs(value) ? sum - total + value : value - total + sum;
    sum = total;
    if (raw < low) low = raw;
    if (raw > high) high = raw;
  }
  return low === high ? low - pivot + 0 : (sum + compensation) / n;
}
function centredMoments(values, pivot = 0) {
  const n = values.length;
  if (n === 0) return { n, mean: NaN, shifted: NaN, m2: NaN };
  const shifted = compensatedMean(values, pivot);
  let m2 = 0;
  for (let i = 0; i < n; i++) m2 += (values[i] - pivot - shifted) ** 2;
  return { n, mean: pivot + shifted, shifted, m2 };
}
function mean(arr) {
  if (!arr || arr.length === 0) return NaN;
  return compensatedMean(arr, 0);
}
function variance(arr, ddof = 0) {
  if (!arr || arr.length <= ddof) return NaN;
  return centredMoments(arr).m2 / (arr.length - ddof);
}
function std(arr, ddof = 0) {
  return Math.sqrt(variance(arr, ddof));
}
function sampleMoments(values, pivot = 0) {
  const n = values.length;
  if (n < 2) return { mean: n === 1 ? values[0] : NaN, shifted: n === 1 ? values[0] - pivot : NaN, variance: NaN, n };
  const moments = centredMoments(values, pivot);
  return { mean: moments.mean, shifted: moments.shifted, variance: moments.m2 / (n - 1), n };
}
function normalSurvival(z) {
  if (Number.isNaN(z)) return NaN;
  if (z === Infinity) return 0;
  if (z === -Infinity) return 1;
  const positiveTail = 0.5 * regularizedGammaQ(0.5, z * z / 2);
  return z >= 0 ? positiveTail : 1 - positiveTail;
}
function normalCDF(z) {
  return normalSurvival(-z);
}
function tCDF(t, df) {
  if (Number.isNaN(t) || df <= 0 || Number.isNaN(df)) return NaN;
  if (t === -Infinity) return 0;
  if (t === Infinity) return 1;
  if (df === Infinity) return normalCDF(t);
  if (!Number.isFinite(t) || !Number.isFinite(df)) return NaN;
  const x = df / (df + t * t);
  const lowerTail = 0.5 * incompleteBeta(x, df / 2, 0.5);
  return t < 0 ? lowerTail : 1 - lowerTail;
}
function tTwoSidedPValue(t, df) {
  if (Number.isNaN(t)) return NaN;
  const pValue = 2 * tCDF(-Math.abs(t), df);
  return Number.isNaN(pValue) ? NaN : Math.min(1, Math.max(0, pValue));
}
function incompleteBeta(x, a, b) {
  if (x === 0) return 0;
  if (x === 1) return 1;
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - incompleteBeta(1 - x, b, a);
  }
  const bt = Math.exp(
    gammaLn(a + b) - gammaLn(a) - gammaLn(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  let c = 1;
  let d = 1 - (a + b) * x / (a + 1);
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 100; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-10) break;
  }
  return bt * h / a;
}
function gammaLn(z) {
  const g = 7;
  const c = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9984369578019572e-21,
    15056327351493116e-23
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - gammaLn(1 - z);
  }
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) {
    x += c[i] / (z + i);
  }
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
var GAMMA_EPSILON = 1e-14;
var GAMMA_MIN_ITERATIONS = 1e3;
var GAMMA_MAX_ITERATIONS = 1e5;
var GAMMA_FPMIN = 1e-300;
function regularizedGammaSeries(a, x) {
  let sum = 1 / a;
  let term = sum;
  let ap = a;
  const maxIterations = Math.min(
    GAMMA_MAX_ITERATIONS,
    Math.max(GAMMA_MIN_ITERATIONS, Math.ceil(16 * Math.sqrt(a)))
  );
  for (let n = 1; n <= maxIterations; n++) {
    ap += 1;
    term *= x / ap;
    sum += term;
    if (Math.abs(term) <= Math.abs(sum) * GAMMA_EPSILON) {
      return sum * Math.exp(-x + a * Math.log(x) - gammaLn(a));
    }
  }
  return NaN;
}
function regularizedGammaContinuedFraction(a, x) {
  let b = x + 1 - a;
  if (Math.abs(b) < GAMMA_FPMIN) b = GAMMA_FPMIN;
  let c = 1 / GAMMA_FPMIN;
  let d = 1 / b;
  let h = d;
  const maxIterations = Math.min(
    GAMMA_MAX_ITERATIONS,
    Math.max(GAMMA_MIN_ITERATIONS, Math.ceil(16 * Math.sqrt(a)))
  );
  for (let i = 1; i <= maxIterations; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < GAMMA_FPMIN) d = GAMMA_FPMIN;
    c = b + an / c;
    if (Math.abs(c) < GAMMA_FPMIN) c = GAMMA_FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) <= GAMMA_EPSILON) {
      return Math.exp(-x + a * Math.log(x) - gammaLn(a)) * h;
    }
  }
  return NaN;
}
function regularizedGammaQ(a, x) {
  if (!(a > 0) || x < 0 || Number.isNaN(x)) return NaN;
  if (x === 0) return 1;
  if (x === Infinity) return 0;
  if (!Number.isFinite(a) || !Number.isFinite(x)) return NaN;
  const value = x < a + 1 ? 1 - regularizedGammaSeries(a, x) : regularizedGammaContinuedFraction(a, x);
  return Math.min(1, Math.max(0, value));
}
function chiSquaredPValue(statistic, df) {
  if (!Number.isFinite(df) || df <= 0 || Number.isNaN(statistic)) return NaN;
  if (statistic <= 0) return 1;
  if (statistic === Infinity) return 0;
  const probability = regularizedGammaQ(df / 2, statistic / 2);
  if (!Number.isNaN(probability)) return probability;
  const z = (Math.cbrt(statistic / df) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
  return normalSurvival(z);
}
function fDistributionPValue(f, df1, df2) {
  if (!Number.isFinite(df1) || !Number.isFinite(df2) || df1 <= 0 || df2 <= 0) {
    return NaN;
  }
  if (Number.isNaN(f)) return NaN;
  if (f <= 0) return 1;
  if (f === Infinity) return 0;
  const x = df2 / (df2 + df1 * f);
  return incompleteBeta(x, df2 / 2, df1 / 2);
}
var RADIX_MIN_LENGTH = 1024;
var NATIVE_SORT_MAX_LENGTH = 131072;
var SIGN_BIT = 2147483648;
var LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
function holdsFloat32Values(values) {
  if (values instanceof Float32Array || values instanceof Int8Array || values instanceof Uint8Array || values instanceof Uint8ClampedArray || values instanceof Int16Array || values instanceof Uint16Array) {
    return true;
  }
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (Math.fround(value) !== value && value === value) return false;
  }
  return true;
}
function float32Keys(values) {
  const n = values.length;
  const floats = new Float32Array(n);
  if (values instanceof Float32Array) floats.set(values);
  else for (let i = 0; i < n; i++) floats[i] = values[i];
  const keys = new Uint32Array(floats.buffer);
  for (let i = 0; i < n; i++) {
    let bits = keys[i];
    if ((bits & 2147483647) > 2139095040) bits = 2143289344;
    keys[i] = bits & SIGN_BIT ? ~bits : bits | SIGN_BIT;
  }
  return keys;
}
function float64Keys(values) {
  const n = values.length;
  const doubles = new Float64Array(n);
  if (values instanceof Float64Array) doubles.set(values);
  else for (let i = 0; i < n; i++) doubles[i] = values[i];
  const words = new Uint32Array(doubles.buffer);
  const lo = new Uint32Array(n);
  const hi = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let low = words[2 * i];
    let high = words[2 * i + 1];
    const magnitude = high & 2147483647;
    if (magnitude > 2146435072 || magnitude === 2146435072 && low !== 0) {
      high = 2146959360;
      low = 0;
    }
    if (high & SIGN_BIT) {
      hi[i] = ~high;
      lo[i] = ~low;
    } else {
      hi[i] = high | SIGN_BIT;
      lo[i] = low;
    }
  }
  return { lo, hi };
}
function radixSort32(keys, payload, scratch = null) {
  const n = keys.length;
  let fromKeys = keys;
  let toKeys = scratch ?? new Uint32Array(n);
  let fromPayload = payload;
  let toPayload = payload === null ? null : new Uint32Array(n);
  const counts = new Uint32Array(2048);
  for (let shift = 0; shift < 32; shift += 11) {
    const mask = shift === 22 ? 1023 : 2047;
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[fromKeys[i] >>> shift & mask]++;
    if (counts[fromKeys[0] >>> shift & mask] === n) continue;
    let total = 0;
    for (let digit = 0; digit <= mask; digit++) {
      const count2 = counts[digit];
      counts[digit] = total;
      total += count2;
    }
    if (fromPayload === null) {
      for (let i = 0; i < n; i++) {
        const key = fromKeys[i];
        toKeys[counts[key >>> shift & mask]++] = key;
      }
    } else {
      for (let i = 0; i < n; i++) {
        const key = fromKeys[i];
        const at = counts[key >>> shift & mask]++;
        toKeys[at] = key;
        toPayload[at] = fromPayload[i];
      }
      const swapPayload = fromPayload;
      fromPayload = toPayload;
      toPayload = swapPayload;
    }
    const swapKeys = fromKeys;
    fromKeys = toKeys;
    toKeys = swapKeys;
  }
  return { keys: fromKeys, payload: fromPayload };
}
function radixSort64(lo, hi, payload) {
  const n = lo.length;
  const counts = new Uint32Array(4 * 65536);
  for (let i = 0; i < n; i++) {
    const low = lo[i];
    const high = hi[i];
    counts[low & 65535]++;
    counts[65536 + (low >>> 16)]++;
    counts[131072 + (high & 65535)]++;
    counts[196608 + (high >>> 16)]++;
  }
  let fromLo = lo;
  let fromHi = hi;
  let fromPayload = payload;
  let toLo = new Uint32Array(n);
  let toHi = new Uint32Array(n);
  let toPayload = payload === null ? null : new Uint32Array(n);
  for (let pass = 0; pass < 4; pass++) {
    const base = pass * 65536;
    const digitWord = pass < 2 ? fromLo : fromHi;
    const shift = pass % 2 === 0 ? 0 : 16;
    if (counts[base + (digitWord[0] >>> shift & 65535)] === n) continue;
    let total = 0;
    for (let digit = 0; digit < 65536; digit++) {
      const count2 = counts[base + digit];
      counts[base + digit] = total;
      total += count2;
    }
    for (let i = 0; i < n; i++) {
      const at = counts[base + (digitWord[i] >>> shift & 65535)]++;
      toLo[at] = fromLo[i];
      toHi[at] = fromHi[i];
      if (fromPayload !== null) toPayload[at] = fromPayload[i];
    }
    let swap = fromLo;
    fromLo = toLo;
    toLo = swap;
    swap = fromHi;
    fromHi = toHi;
    toHi = swap;
    if (fromPayload !== null) {
      swap = fromPayload;
      fromPayload = toPayload;
      toPayload = swap;
    }
  }
  return { lo: fromLo, hi: fromHi, payload: fromPayload };
}
function sortedAscending(values) {
  const n = values.length;
  if (n < NATIVE_SORT_MAX_LENGTH || !LITTLE_ENDIAN) {
    const copy = new Float64Array(n);
    for (let i = 0; i < n; i++) copy[i] = values[i];
    return copy.sort();
  }
  const sorted = new Float64Array(n);
  if (holdsFloat32Values(values)) {
    const scratch = new Uint32Array(sorted.buffer, 0, n);
    const keys = radixSort32(float32Keys(values), null, scratch).keys;
    const bits = new Uint32Array(1);
    const float = new Float32Array(bits.buffer);
    if (keys === scratch) {
      for (let i = n - 1; i >= 0; i--) {
        const key = keys[i];
        bits[0] = key & SIGN_BIT ? key ^ SIGN_BIT : ~key;
        sorted[i] = float[0];
      }
    } else {
      for (let i = 0; i < n; i++) {
        const key = keys[i];
        bits[0] = key & SIGN_BIT ? key ^ SIGN_BIT : ~key;
        sorted[i] = float[0];
      }
    }
    return sorted;
  }
  const { lo, hi } = float64Keys(values);
  const ordered = radixSort64(lo, hi, null);
  const words = new Uint32Array(sorted.buffer);
  for (let i = 0; i < n; i++) {
    const high = ordered.hi[i];
    if (high & SIGN_BIT) {
      words[2 * i] = ordered.lo[i];
      words[2 * i + 1] = high ^ SIGN_BIT;
    } else {
      words[2 * i] = ~ordered.lo[i];
      words[2 * i + 1] = ~high;
    }
  }
  return sorted;
}
var selectScratch = new Float64Array(1);
var selectScratchWords = new Uint32Array(selectScratch.buffer);
var selectScratch32 = new Float32Array(1);
var selectScratch32Bits = new Uint32Array(selectScratch32.buffer);
function radixSelect(values, positions) {
  const n = values.length;
  const requested = positions.length;
  const float32 = holdsFloat32Values(values);
  const bits32 = values instanceof Float32Array ? new Uint32Array(values.buffer, values.byteOffset, n) : null;
  const passes = float32 ? 2 : 4;
  const keyDigits = new Uint32Array(4);
  const digitsOf = (i) => {
    if (float32) {
      let bits;
      if (bits32 !== null) bits = bits32[i];
      else {
        selectScratch32[0] = values[i];
        bits = selectScratch32Bits[0];
      }
      const key = bits & SIGN_BIT ? ~bits : bits | SIGN_BIT;
      keyDigits[0] = key >>> 16;
      keyDigits[1] = key & 65535;
      return;
    }
    selectScratch[0] = values[i];
    let low = selectScratchWords[LITTLE_ENDIAN ? 0 : 1];
    let high = selectScratchWords[LITTLE_ENDIAN ? 1 : 0];
    if (high & SIGN_BIT) {
      high = ~high;
      low = ~low;
    } else {
      high |= SIGN_BIT;
    }
    keyDigits[0] = high >>> 16;
    keyDigits[1] = high & 65535;
    keyDigits[2] = low >>> 16;
    keyDigits[3] = low & 65535;
  };
  const rank = Float64Array.from(positions);
  const chosen = new Uint32Array(requested * 4);
  const groupOf = new Int32Array(requested);
  for (let pass = 0; pass < passes; pass++) {
    const leaders = [];
    for (let j = 0; j < requested; j++) {
      let group = -1;
      for (let g = 0; g < leaders.length && group === -1; g++) {
        const leader = leaders[g];
        let same = true;
        for (let d = 0; d < pass && same; d++) {
          same = chosen[leader * 4 + d] === chosen[j * 4 + d];
        }
        if (same) group = g;
      }
      if (group === -1) {
        group = leaders.length;
        leaders.push(j);
      }
      groupOf[j] = group;
    }
    const histograms = leaders.map(() => new Float64Array(65536));
    if (bits32 !== null) {
      const tops = leaders.map((leader) => chosen[leader * 4]);
      for (let i = 0; i < n; i++) {
        const bits = bits32[i];
        const key = bits & SIGN_BIT ? ~bits : bits | SIGN_BIT;
        if (pass === 0) {
          histograms[0][key >>> 16]++;
          continue;
        }
        const top = key >>> 16;
        for (let g = 0; g < tops.length; g++) {
          if (tops[g] === top) {
            histograms[g][key & 65535]++;
            break;
          }
        }
      }
    } else for (let i = 0; i < n; i++) {
      digitsOf(i);
      for (let g = 0; g < leaders.length; g++) {
        const base = leaders[g] * 4;
        let same = true;
        for (let d = 0; d < pass && same; d++) same = keyDigits[d] === chosen[base + d];
        if (same) {
          histograms[g][keyDigits[pass]]++;
          break;
        }
      }
    }
    for (let j = 0; j < requested; j++) {
      const histogram = histograms[groupOf[j]];
      let digit = 0;
      while (rank[j] >= histogram[digit]) {
        rank[j] -= histogram[digit];
        digit++;
      }
      chosen[j * 4 + pass] = digit;
    }
  }
  const selected = new Array(requested);
  for (let j = 0; j < requested; j++) {
    const high = (chosen[j * 4] << 16 | chosen[j * 4 + 1]) >>> 0;
    if (float32) {
      selectScratch32Bits[0] = high & SIGN_BIT ? high ^ SIGN_BIT : ~high;
      selected[j] = selectScratch32[0];
    } else {
      const low = (chosen[j * 4 + 2] << 16 | chosen[j * 4 + 3]) >>> 0;
      const positive2 = (high & SIGN_BIT) !== 0;
      selectScratchWords[LITTLE_ENDIAN ? 0 : 1] = positive2 ? low : ~low;
      selectScratchWords[LITTLE_ENDIAN ? 1 : 0] = positive2 ? high ^ SIGN_BIT : ~high;
      selected[j] = selectScratch[0];
    }
  }
  return selected;
}
function ascendingOrder(values) {
  const n = values.length;
  const indices = new Uint32Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;
  if (n < RADIX_MIN_LENGTH || !LITTLE_ENDIAN) {
    return indices.sort((a, b) => {
      const x = values[a];
      const y = values[b];
      if (x < y) return -1;
      if (x > y) return 1;
      if (x !== x) return y !== y ? a - b : 1;
      if (y !== y) return -1;
      if (x === 0) {
        const negativeX = Object.is(x, -0);
        if (negativeX !== Object.is(y, -0)) return negativeX ? -1 : 1;
      }
      return a - b;
    });
  }
  if (holdsFloat32Values(values)) {
    return radixSort32(float32Keys(values), indices).payload;
  }
  const { lo, hi } = float64Keys(values);
  return radixSort64(lo, hi, indices).payload;
}
var MAX_TABULATED_DISTINCT_VALUES = 4096;
var DISTINCT_INDEX_SLOTS = 8192;
var DISTINCT_INDEX_MASK = DISTINCT_INDEX_SLOTS - 1;
var hashScratch = new Float64Array(1);
var hashWords = new Uint32Array(hashScratch.buffer);
var DistinctValueIndex = class {
  constructor() {
    this._keys = new Float64Array(DISTINCT_INDEX_SLOTS);
    this._numbers = new Int32Array(DISTINCT_INDEX_SLOTS).fill(-1);
    this._slots = new Uint16Array(MAX_TABULATED_DISTINCT_VALUES);
    this.values = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
    this.size = 0;
  }
  /**
   * Forget every value, in time proportional to how many were numbered: a
   * kernel that tabulates a handful of values per gene reuses one index
   * instead of allocating and clearing its 8,192 slots for every gene.
   */
  clear() {
    const numbers = this._numbers;
    const slots = this._slots;
    for (let number = 0; number < this.size; number++) numbers[slots[number]] = -1;
    this.size = 0;
  }
  /**
   * The value's number, assigning the next one on first sight, or -1 when a
   * new value would exceed `MAX_TABULATED_DISTINCT_VALUES`.
   * @param {number} value
   * @returns {number}
   */
  numberOf(value) {
    hashScratch[0] = value + 0;
    let slot = Math.imul(hashWords[0] ^ Math.imul(hashWords[1], 2654435761), 2246822519) >>> 19 & DISTINCT_INDEX_MASK;
    const keys = this._keys;
    const numbers = this._numbers;
    for (; ; ) {
      const number = numbers[slot];
      if (number === -1) {
        if (this.size === MAX_TABULATED_DISTINCT_VALUES) return -1;
        const assigned = this.size++;
        keys[slot] = value;
        numbers[slot] = assigned;
        this._slots[assigned] = slot;
        this.values[assigned] = value;
        return assigned;
      }
      if (keys[slot] === value) return number;
      slot = slot + 1 & DISTINCT_INDEX_MASK;
    }
  }
  /**
   * Value numbers in ascending order of the values they stand for.
   * @returns {Uint16Array}
   */
  ascendingNumbers() {
    const order = new Uint16Array(this.size);
    for (let i = 0; i < order.length; i++) order[i] = i;
    const values = this.values;
    order.sort((left, right) => values[left] - values[right]);
    return order;
  }
};
function tabulateValueNumbers(values) {
  const index = new DistinctValueIndex();
  const numbers = new Uint16Array(values.length);
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < values.length; i++) {
    const number = index.numberOf(values[i]);
    if (number === -1) return null;
    numbers[i] = number;
    counts[number] += 1;
  }
  return { index, numbers, counts };
}
function tabulateValueCounts(values) {
  const index = new DistinctValueIndex();
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < values.length; i++) {
    const number = index.numberOf(values[i]);
    if (number === -1) return null;
    counts[number] += 1;
  }
  return { index, counts };
}
function selectSorted(values, positions) {
  const requested = positions.length;
  const selected = new Array(requested);
  if (requested === 0) return selected;
  const tabulated = tabulateValueCounts(values);
  if (tabulated === null) {
    if (values.length >= NATIVE_SORT_MAX_LENGTH && LITTLE_ENDIAN) {
      return radixSelect(values, positions);
    }
    const sorted = sortedAscending(values);
    for (let i = 0; i < requested; i++) selected[i] = sorted[positions[i]];
    return selected;
  }
  const { index, counts } = tabulated;
  const ascending = index.ascendingNumbers();
  const cumulative = new Float64Array(ascending.length);
  let running = 0;
  for (let i = 0; i < ascending.length; i++) {
    running += counts[ascending[i]];
    cumulative[i] = running;
  }
  let negativeZeros = -1;
  for (let i = 0; i < requested; i++) {
    const position = positions[i];
    let low = 0;
    let high = ascending.length - 1;
    while (low < high) {
      const mid = low + high >>> 1;
      if (cumulative[mid] <= position) low = mid + 1;
      else high = mid;
    }
    let value = index.values[ascending[low]];
    if (value === 0) {
      if (negativeZeros === -1) {
        negativeZeros = 0;
        for (let k = 0; k < values.length; k++) {
          if (values[k] === 0 && 1 / values[k] < 0) negativeZeros++;
        }
      }
      const blockStart = low === 0 ? 0 : cumulative[low - 1];
      value = position < blockStart + negativeZeros ? -0 : 0;
    }
    selected[i] = value;
  }
  return selected;
}
function computeRanks(values) {
  return computeRanksWithTies(values).ranks;
}
function computeRanksWithTies(values) {
  const n = values.length;
  if (n === 0) return { ranks: new Float64Array(0), tieTerm: 0 };
  const tabulated = tabulateValueNumbers(values);
  if (tabulated !== null) {
    const { index, numbers, counts } = tabulated;
    const ascending = index.ascendingNumbers();
    const averageRank = new Float64Array(ascending.length);
    let ranked = 0;
    for (let i2 = 0; i2 < ascending.length; i2++) {
      const number = ascending[i2];
      const count2 = counts[number];
      averageRank[number] = ranked + (count2 + 1) / 2;
      ranked += count2;
    }
    const ranks2 = new Float64Array(n);
    for (let i2 = 0; i2 < n; i2++) ranks2[i2] = averageRank[numbers[i2]];
    let tieTerm2 = 0;
    for (let number = 0; number < index.size; number++) {
      const count2 = counts[number];
      if (count2 > 1) tieTerm2 += count2 ** 3 - count2;
    }
    return { ranks: ranks2, tieTerm: tieTerm2 };
  }
  const order = ascendingOrder(values);
  const ranks = new Float64Array(n);
  const blockFirst = [];
  const blockSize = [];
  let tieTerm = 0;
  let orderIndependent = true;
  let i = 0;
  while (i < n) {
    const v = values[order[i]];
    let first = order[i];
    let j = i + 1;
    while (j < n && values[order[j]] === v) {
      if (order[j] < first) first = order[j];
      j++;
    }
    const avgRank = (i + j + 1) / 2;
    for (let k = i; k < j; k++) ranks[order[k]] = avgRank;
    const count2 = j - i;
    if (count2 > 1) {
      const term = count2 ** 3 - count2;
      tieTerm += term;
      if (term > Number.MAX_SAFE_INTEGER) orderIndependent = false;
      blockFirst.push(first);
      blockSize.push(count2);
    }
    i = j;
  }
  if (orderIndependent && tieTerm <= Number.MAX_SAFE_INTEGER) {
    return { ranks, tieTerm };
  }
  const blocks = Array.from(blockFirst.keys());
  blocks.sort((a, b) => blockFirst[a] - blockFirst[b]);
  tieTerm = 0;
  for (const block of blocks) {
    const count2 = blockSize[block];
    tieTerm += count2 ** 3 - count2;
  }
  return { ranks, tieTerm };
}
var exactMannWhitneyCache = /* @__PURE__ */ new Map();
function getExactMannWhitneyDistribution(nSmall, nLarge) {
  const key = `${nSmall}:${nLarge}`;
  const cached = exactMannWhitneyCache.get(key);
  if (cached) return cached;
  const n = nSmall + nLarge;
  const minRankSum = nSmall * (nSmall + 1) / 2;
  const maxRankSum = nSmall * (2 * n - nSmall + 1) / 2;
  const maxU = nSmall * nLarge;
  const rankSumCounts = Array.from(
    { length: nSmall + 1 },
    () => new Float64Array(maxRankSum + 1)
  );
  rankSumCounts[0][0] = 1;
  for (let rank = 1; rank <= n; rank++) {
    for (let selected = Math.min(rank, nSmall); selected >= 1; selected--) {
      for (let sum = maxRankSum; sum >= rank; sum--) {
        rankSumCounts[selected][sum] += rankSumCounts[selected - 1][sum - rank];
      }
    }
  }
  const cumulative = new Float64Array(maxU + 1);
  let running = 0;
  for (let u = 0; u <= maxU; u++) {
    running += rankSumCounts[nSmall][minRankSum + u];
    cumulative[u] = running;
  }
  const distribution = { cumulative, total: running };
  exactMannWhitneyCache.set(key, distribution);
  return distribution;
}
function mannWhitneyPValue(n1, n2, statistic, options = {}) {
  const { tieTerm = 0, allowExact = true } = options;
  const n = n1 + n2;
  const hasTies = tieTerm > 0;
  const canUseExact = allowExact && !hasTies && n1 < 50 && n2 < 50;
  if (canUseExact) {
    const nSmall = Math.min(n1, n2);
    const nLarge = Math.max(n1, n2);
    const maxU = nSmall * nLarge;
    const observedU = Math.max(0, Math.min(maxU, Math.round(statistic)));
    const lowerU = Math.min(observedU, maxU - observedU);
    const { cumulative, total } = getExactMannWhitneyDistribution(nSmall, nLarge);
    const pValue2 = Math.min(1, 2 * cumulative[lowerU] / total);
    return { pValue: pValue2, pValueMethod: "exact" };
  }
  const mu = n1 * n2 / 2;
  const tieAdjustment = n > 1 ? tieTerm / (n * (n - 1)) : 0;
  const variance2 = n1 * n2 / 12 * (n + 1 - tieAdjustment);
  if (!(variance2 > 0)) {
    if (statistic === mu) {
      return { pValue: 1, pValueMethod: "asymptotic" };
    }
    throw new RangeError(
      "Mann-Whitney variance is zero for a non-null statistic"
    );
  }
  const z = Math.max(0, (Math.abs(statistic - mu) - 0.5) / Math.sqrt(variance2));
  const pValue = Math.min(1, Math.max(0, 2 * normalSurvival(z)));
  return { pValue, pValueMethod: "asymptotic" };
}
function mannWhitneyPValueScanpy(z) {
  if (Number.isNaN(z)) return NaN;
  return Math.min(1, 2 * normalSurvival(Math.abs(z)));
}
var TwoSampleRankSum = class {
  constructor() {
    this.rankSumA = 0;
    this.tieTerm = 0;
    this.ranked = 0;
  }
  /**
   * @param {number} countA - Copies of the block's value in the first sample
   * @param {number} countB - Copies in the second sample
   */
  addBlock(countA, countB) {
    const tieCount = countA + countB;
    if (tieCount > 1) {
      this.tieTerm += tieCount ** 3 - tieCount;
    }
    this.rankSumA += countA * (this.ranked + (tieCount + 1) / 2);
    this.ranked += tieCount;
  }
};
function tabulateTwoSampleBlocks(group1, group2, sums) {
  const index = new DistinctValueIndex();
  const countA = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  const countB = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < group1.length; i++) {
    const number = index.numberOf(group1[i]);
    if (number === -1) return false;
    countA[number] += 1;
  }
  for (let i = 0; i < group2.length; i++) {
    const number = index.numberOf(group2[i]);
    if (number === -1) return false;
    countB[number] += 1;
  }
  const ascending = index.ascendingNumbers();
  for (let block = 0; block < ascending.length; block++) {
    sums.addBlock(countA[ascending[block]], countB[ascending[block]]);
  }
  return true;
}
function mergeTwoSampleBlocks(group1, group2, sums) {
  const n1 = group1.length;
  const n2 = group2.length;
  const sortedA = sortedAscending(group1);
  const sortedB = sortedAscending(group2);
  let indexA = 0;
  let indexB = 0;
  while (indexA < n1 || indexB < n2) {
    const value = indexA < n1 && (indexB >= n2 || sortedA[indexA] <= sortedB[indexB]) ? sortedA[indexA] : sortedB[indexB];
    let blockA = 0;
    while (indexA < n1 && sortedA[indexA] === value) {
      blockA++;
      indexA++;
    }
    let blockB = 0;
    while (indexB < n2 && sortedB[indexB] === value) {
      blockB++;
      indexB++;
    }
    sums.addBlock(blockA, blockB);
  }
}
function mannWhitneyU(group1, group2) {
  const n1 = group1.length;
  const n2 = group2.length;
  if (n1 === 0 || n2 === 0) {
    return {
      statistic: NaN,
      pValue: NaN,
      pValueMethod: "asymptotic",
      u1: NaN,
      u2: NaN
    };
  }
  const sums = new TwoSampleRankSum();
  if (!tabulateTwoSampleBlocks(group1, group2, sums)) {
    mergeTwoSampleBlocks(group1, group2, sums);
  }
  const R1 = sums.rankSumA;
  const tieTerm = sums.tieTerm;
  const U1 = R1 - n1 * (n1 + 1) / 2;
  const U2 = n1 * n2 - U1;
  const U = Math.min(U1, U2);
  const { pValue, pValueMethod } = mannWhitneyPValue(n1, n2, U, { tieTerm });
  return { statistic: U, pValue, pValueMethod, u1: U1, u2: U2 };
}
function welchTTestFromMoments(mean1, variance1, n1, mean22, variance2, n2) {
  if (n1 < 2 || n2 < 2 || !Number.isFinite(mean1) || !Number.isFinite(mean22) || !Number.isFinite(variance1) || !Number.isFinite(variance2) || variance1 < 0 || variance2 < 0) {
    return { statistic: NaN, pValue: NaN, df: NaN };
  }
  const se = Math.sqrt(variance1 / n1 + variance2 / n2);
  if (se === 0) {
    const difference = mean1 - mean22;
    if (difference === 0) {
      return {
        statistic: 0,
        pValue: 1,
        df: n1 + n2 - 2
      };
    }
    return {
      statistic: difference < 0 ? -Infinity : Infinity,
      pValue: 0,
      df: n1 + n2 - 2
    };
  }
  const t = (mean1 - mean22) / se;
  const num = Math.pow(variance1 / n1 + variance2 / n2, 2);
  const denom = Math.pow(variance1 / n1, 2) / (n1 - 1) + Math.pow(variance2 / n2, 2) / (n2 - 1);
  const df = num / denom;
  const pValue = tTwoSidedPValue(t, df);
  return { statistic: t, pValue, df };
}
function isValidNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
function pairedCentredMoments(xs, ys) {
  const length = Math.min(xs.length, ys.length);
  let n = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (!isValidNumber(x) || !isValidNumber(y)) continue;
    n++;
    sumX += x;
    sumY += y;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (n === 0) {
    return { n: 0, meanX: NaN, meanY: NaN, sxx: 0, syy: 0, sxy: 0 };
  }
  const xConstant = minX === maxX;
  const yConstant = minY === maxY;
  const meanX = xConstant ? minX : sumX / n;
  const meanY = yConstant ? minY : sumY / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  if (!xConstant || !yConstant) {
    for (let i = 0; i < length; i++) {
      const x = xs[i];
      const y = ys[i];
      if (!isValidNumber(x) || !isValidNumber(y)) continue;
      const dx = xConstant ? 0 : x - meanX;
      const dy = yConstant ? 0 : y - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
  }
  return { n, meanX, meanY, sxx, syy, sxy };
}
function pearsonFromCentredMoments({ sxx, syy, sxy }) {
  if (!(sxx > 0) || !(syy > 0)) return NaN;
  const r = sxy / Math.sqrt(sxx * syy);
  return Math.max(-1, Math.min(1, r));
}
function pearsonCorrelation(xs, ys) {
  return pearsonFromCentredMoments(pairedCentredMoments(xs, ys));
}
var LOG2_FOLD_CHANGE_PSEUDOCOUNT = 0.01;
function log2FoldChangeOfMeans(meanA, meanB, minimum, pseudocount = LOG2_FOLD_CHANGE_PSEUDOCOUNT) {
  if (!Number.isFinite(meanA) || !Number.isFinite(meanB) || !Number.isFinite(minimum)) {
    throw new RangeError("Fold change requires finite means and minimum");
  }
  if (!Number.isFinite(pseudocount) || pseudocount <= 0) {
    throw new RangeError("Fold change pseudocount must be a positive finite number");
  }
  const shift = minimum < 0 ? -minimum : 0;
  return Math.log2(
    (meanA + shift + pseudocount) / (meanB + shift + pseudocount)
  );
}
function kernelDensityAt(support, weights, xs, bandwidth, count2) {
  const density = new Float64Array(xs.length);
  for (let i = 0; i < xs.length; i++) {
    const xi = xs[i];
    let sum = 0;
    if (weights === null) {
      for (let k = 0; k < support.length; k++) {
        const u = (xi - support[k]) / bandwidth;
        sum += Math.exp(-0.5 * u * u) / Math.sqrt(2 * Math.PI);
      }
    } else {
      for (let k = 0; k < support.length; k++) {
        const u = (xi - support[k]) / bandwidth;
        sum += weights[k] * (Math.exp(-0.5 * u * u) / Math.sqrt(2 * Math.PI));
      }
    }
    density[i] = sum / (count2 * bandwidth);
  }
  return density;
}

// assets/js/utils/format-units.js
var BYTE_UNITS = Object.freeze(["B", "KB", "MB", "GB", "TB", "PB"]);
var GROUPED_INTEGER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0
});
function formatCount(value) {
  requireCount(value);
  return GROUPED_INTEGER.format(value);
}
function requireCount(value) {
  if (typeof value === "bigint") return;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("Count must be a finite number");
  }
}
function formatCountOf(value, singular, plural = `${singular}s`) {
  return `${formatCount(value)} ${countNoun(value, singular, plural)}`;
}
function countNoun(value, singular, plural = `${singular}s`) {
  if (typeof singular !== "string" || singular.length === 0) {
    throw new TypeError("A counted noun must be non-empty text");
  }
  requireCount(value);
  return Number(value) === 1 ? singular : plural;
}

// assets/js/app/analysis/operations/gene-statistics.js
function isGeneSample(value) {
  return value !== null && typeof value === "object" && !ArrayBuffer.isView(value) && !Array.isArray(value) && value.indices instanceof Uint32Array && (value.values instanceof Float32Array || value.values instanceof Float64Array) && value.indices.length === value.values.length && Number.isSafeInteger(value.length) && value.length >= value.indices.length;
}
var SampleScratch = class {
  constructor() {
    this.indices = new Uint32Array(0);
    this.values32 = new Float32Array(0);
    this.values64 = new Float64Array(0);
  }
  /** @param {number} capacity */
  reserve(capacity, wide) {
    if (this.indices.length < capacity) {
      const size = Math.max(capacity, this.indices.length * 2);
      this.indices = new Uint32Array(size);
    }
    if (wide) {
      if (this.values64.length < capacity) {
        this.values64 = new Float64Array(Math.max(capacity, this.values64.length * 2));
      }
      return this.values64;
    }
    if (this.values32.length < capacity) {
      this.values32 = new Float32Array(Math.max(capacity, this.values32.length * 2));
    }
    return this.values32;
  }
};
var scratchSlots = [new SampleScratch(), new SampleScratch(), new SampleScratch()];
function geneSampleOf(values, slot = 0) {
  if (isGeneSample(values)) return values;
  if (values === null || typeof values !== "object" || !Array.isArray(values) && !ArrayBuffer.isView(values) || values instanceof DataView || values instanceof BigInt64Array || values instanceof BigUint64Array) {
    throw new TypeError("A gene must be a numeric array or a sample {length, indices, values}");
  }
  const scratch = scratchSlots[slot];
  const length = values.length;
  const out = scratch.reserve(length, !(values instanceof Float32Array));
  const indices = scratch.indices;
  let count2 = 0;
  if (values instanceof Float32Array) {
    const bits = new Uint32Array(values.buffer, values.byteOffset, length);
    const blocked = length & ~7;
    let i = 0;
    for (; i < blocked; i += 8) {
      if ((bits[i] | bits[i + 1] | bits[i + 2] | bits[i + 3] | bits[i + 4] | bits[i + 5] | bits[i + 6] | bits[i + 7]) << 1 === 0) {
        continue;
      }
      for (let j = i; j < i + 8; j++) {
        if (bits[j] << 1 === 0) continue;
        indices[count2] = j;
        out[count2++] = values[j];
      }
    }
    for (; i < length; i++) {
      if (bits[i] << 1 === 0) continue;
      indices[count2] = i;
      out[count2++] = values[i];
    }
  } else if (Array.isArray(values)) {
    for (let i = 0; i < length; i++) {
      const value = values[i];
      if (value === 0) continue;
      indices[count2] = i;
      out[count2++] = typeof value === "number" ? value : NaN;
    }
  } else {
    for (let i = 0; i < length; i++) {
      const value = values[i];
      if (value === 0) continue;
      indices[count2] = i;
      out[count2++] = value;
    }
  }
  return { length, indices: indices.subarray(0, count2), values: out.subarray(0, count2) };
}
function sampleOrderError(owner) {
  return new RangeError(`${owner}: sample indices must be strictly ascending and within its length`);
}
function describeSample(sample, owner) {
  const { length, indices, values } = sample;
  let nonFinite = 0;
  let nonZero = 0;
  let sum = 0;
  let compensation = 0;
  let minimum = Infinity;
  let maximum = -Infinity;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const position = indices[k];
    if (position <= previous || position >= length) throw sampleOrderError(owner);
    previous = position;
    const value = values[k];
    if (!Number.isFinite(value)) {
      nonFinite++;
      continue;
    }
    if (value === 0) continue;
    nonZero++;
    const total = sum + value;
    compensation += Math.abs(sum) >= Math.abs(value) ? sum - total + value : value - total + sum;
    sum = total;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  const n = length - nonFinite;
  const zeros = n - nonZero;
  const constant = zeros === n || zeros === 0 && minimum === maximum;
  const mean3 = n === 0 ? NaN : constant ? zeros === n ? 0 : minimum : (sum + compensation) / n;
  if (zeros > 0 && minimum > 0) minimum = 0;
  return { n, zeros, nonZero, mean: mean3, constant, minimum };
}
function nonZeroValues(sample, count2) {
  const out = new Float64Array(count2);
  const values = sample.values;
  let k = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value !== 0 && Number.isFinite(value)) out[k++] = value;
  }
  return out;
}
function sampleSumOfSquares(sample, described) {
  return described.constant ? 0 : sumOfSquaresAbout(sample.values, described.zeros, described.mean);
}
function sumOfSquaresAbout(values, zeros, mean3) {
  let squares = 0;
  for (let k = 0; k < values.length; k++) {
    const value = values[k];
    if (value === 0 || !Number.isFinite(value)) continue;
    squares += (value - mean3) ** 2;
  }
  return squares + zeros * (mean3 * mean3);
}
function columnMoments(sample) {
  const described = describeSample(sample, "Gene column");
  return { mean: described.mean, m2: sampleSumOfSquares(sample, described), nonZero: described.nonZero, n: described.n };
}
var twoSampleIndex = new DistinctValueIndex();
var twoSampleCountA = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
var twoSampleCountB = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
function feedTwoSampleBlocks(sampleA, sampleB, a, b, sums) {
  const zeroBlock = a.zeros + b.zeros;
  const index = twoSampleIndex;
  index.clear();
  const tabulate = (values, counts) => {
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value === 0 || !Number.isFinite(value)) continue;
      const number = index.numberOf(value);
      if (number === -1) return false;
      counts[number] += 1;
    }
    return true;
  };
  const tabulated = tabulate(sampleA.values, twoSampleCountA) && tabulate(sampleB.values, twoSampleCountB);
  if (tabulated) {
    const ascending = index.ascendingNumbers();
    let zeroFed2 = zeroBlock === 0;
    for (let block = 0; block < ascending.length; block++) {
      const number = ascending[block];
      if (!zeroFed2 && index.values[number] > 0) {
        sums.addBlock(a.zeros, b.zeros);
        zeroFed2 = true;
      }
      sums.addBlock(twoSampleCountA[number], twoSampleCountB[number]);
    }
    if (!zeroFed2) sums.addBlock(a.zeros, b.zeros);
  }
  twoSampleCountA.fill(0, 0, index.size);
  twoSampleCountB.fill(0, 0, index.size);
  if (tabulated) return;
  const sortedA = sortedAscending(nonZeroValues(sampleA, a.nonZero));
  const sortedB = sortedAscending(nonZeroValues(sampleB, b.nonZero));
  let indexA = 0;
  let indexB = 0;
  let zeroFed = zeroBlock === 0;
  while (indexA < sortedA.length || indexB < sortedB.length) {
    const value = indexA < sortedA.length && (indexB >= sortedB.length || sortedA[indexA] <= sortedB[indexB]) ? sortedA[indexA] : sortedB[indexB];
    if (!zeroFed && value > 0) {
      sums.addBlock(a.zeros, b.zeros);
      zeroFed = true;
    }
    let blockA = 0;
    while (indexA < sortedA.length && sortedA[indexA] === value) {
      blockA++;
      indexA++;
    }
    let blockB = 0;
    while (indexB < sortedB.length && sortedB[indexB] === value) {
      blockB++;
      indexB++;
    }
    sums.addBlock(blockA, blockB);
  }
  if (!zeroFed) sums.addBlock(a.zeros, b.zeros);
}
function twoSampleDifferential(sampleA, sampleB, method, options = {}) {
  if (!TEST_METHODS.includes(method)) {
    throw new RangeError("Differential expression method must be wilcox, ttest or ttest_overestim_var");
  }
  const { pConvention = "exact", foldChange = { mode: "stored" } } = options;
  if (!P_CONVENTIONS.includes(pConvention)) throw new RangeError(`Unknown p-value convention ${pConvention}`);
  const a = describeSample(sampleA, "Group A");
  const b = describeSample(sampleB, "Group B");
  const nA = a.n;
  const nB = b.n;
  const pctA = nA > 0 ? a.nonZero / nA * 100 : NaN;
  const pctB = nB > 0 ? b.nonZero / nB * 100 : NaN;
  if (nA < 2 || nB < 2) {
    return {
      meanA: NaN,
      meanB: NaN,
      pctA,
      pctB,
      log2FoldChange: NaN,
      pValue: NaN,
      statistic: NaN,
      score: NaN,
      auroc: NaN,
      nA,
      nB
    };
  }
  const meanA = a.mean;
  const meanB = b.mean;
  const log2FoldChange = foldChangeOfMeans(meanA, meanB, Math.min(a.minimum, b.minimum), foldChange);
  let pValue;
  let statistic;
  let score;
  let auroc = NaN;
  if (method === "wilcox") {
    const sums = new TwoSampleRankSum();
    feedTwoSampleBlocks(sampleA, sampleB, a, b, sums);
    const U1 = sums.rankSumA - nA * (nA + 1) / 2;
    const U2 = nA * nB - U1;
    statistic = Math.min(U1, U2);
    const comparison = rankSumComparison(sums.rankSumA, nA, nB, sums.tieTerm, pConvention);
    ({ pValue, score, auroc } = comparison);
  } else {
    const test = welchComparison(meanA, sampleSumOfSquares(sampleA, a), nA, meanB, sampleSumOfSquares(sampleB, b), nB, method);
    statistic = test.score;
    score = test.score;
    pValue = test.pValue;
  }
  return { meanA, meanB, pctA, pctB, log2FoldChange, pValue, statistic, score, auroc, nA, nB, method };
}
function createTwoGroupContext(groupOfCell) {
  if (!(groupOfCell instanceof Uint8Array) || groupOfCell.length === 0) {
    throw new TypeError("Two-group context needs a non-empty Uint8Array of group memberships");
  }
  const length = groupOfCell.length;
  const positionInGroup = new Uint32Array(length);
  let sizeA = 0;
  let sizeB = 0;
  for (let cell = 0; cell < length; cell++) {
    const group = groupOfCell[cell];
    if (group === 1) positionInGroup[cell] = sizeA++;
    else if (group === 2) positionInGroup[cell] = sizeB++;
    else if (group !== 0) {
      throw new RangeError(`Cell ${cell} has group ${group}; memberships are 0, 1 or 2`);
    }
  }
  return { length, groupOfCell, positionInGroup, sizeA, sizeB };
}
function splitTwoGroups(column, context) {
  const sample = geneSampleOf(column, 2);
  if (sample.length !== context.length) {
    throw new RangeError(
      `Gene column has ${formatCountOf(sample.length, "value")}; the groups were defined over ${formatCountOf(context.length, "cell")}`
    );
  }
  const { indices, values } = sample;
  const { groupOfCell, positionInGroup } = context;
  const wide = values instanceof Float64Array;
  let countA = 0;
  let countB = 0;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    if (cell <= previous || cell >= sample.length) throw sampleOrderError("Gene column");
    previous = cell;
    const group = groupOfCell[cell];
    if (group === 1) countA++;
    else if (group === 2) countB++;
  }
  const outA = scratchSlots[0].reserve(countA, wide);
  const outB = scratchSlots[1].reserve(countB, wide);
  const indicesA = scratchSlots[0].indices;
  const indicesB = scratchSlots[1].indices;
  let a = 0;
  let b = 0;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    const group = groupOfCell[cell];
    if (group === 1) {
      indicesA[a] = positionInGroup[cell];
      outA[a++] = values[k];
    } else if (group === 2) {
      indicesB[b] = positionInGroup[cell];
      outB[b++] = values[k];
    }
  }
  return {
    sampleA: { length: context.sizeA, indices: indicesA.subarray(0, a), values: outA.subarray(0, a) },
    sampleB: { length: context.sizeB, indices: indicesB.subarray(0, b), values: outB.subarray(0, b) }
  };
}
var LOG1P_FOLD_CHANGE_EPSILON = 1e-9;
function foldChangeOfMeans(meanA, meanB, minimum, foldChange) {
  if (foldChange.mode === "log1p") {
    const scale = foldChange.base == null ? 1 : Math.log(foldChange.base);
    const a = meanA * scale;
    const b = meanB * scale;
    const termA = Math.expm1(a) + LOG1P_FOLD_CHANGE_EPSILON;
    const termB = Math.expm1(b) + LOG1P_FOLD_CHANGE_EPSILON;
    const ratio = termA / termB;
    if (ratio > 0 && ratio < Infinity) return Math.log2(ratio);
    if (!(termA > 0) || !(termB > 0)) return NaN;
    return (logExpm1PlusEpsilon(a, termA) - logExpm1PlusEpsilon(b, termB)) / Math.LN2;
  }
  return log2FoldChangeOfMeans(meanA, meanB, minimum, foldChange.pseudocount);
}
function logExpm1PlusEpsilon(y, term) {
  if (term < Infinity) return Math.log(term);
  return y + Math.log1p((LOG1P_FOLD_CHANGE_EPSILON - 1) * Math.exp(-y));
}
var P_CONVENTIONS = Object.freeze(["exact", "normal", "normal_tie"]);
var TEST_METHODS = Object.freeze(["wilcox", "ttest", "ttest_overestim_var"]);
function rankSumComparison(rankSum, n, m, tieTerm, convention) {
  const total = n + m;
  const u = rankSum - n * (n + 1) / 2;
  const auroc = u / (n * m);
  const tieFactor = convention === "normal" || total < 2 ? 1 : 1 - tieTerm / (total ** 3 - total);
  const sd = Math.sqrt(n * m * (total + 1) / 12 * tieFactor);
  const score = sd > 0 ? (rankSum - n * (total + 1) / 2) / sd : 0;
  let pValue;
  if (convention === "exact") {
    ({ pValue } = mannWhitneyPValue(n, m, Math.min(u, n * m - u), { tieTerm, allowExact: true }));
  } else {
    pValue = sd > 0 ? mannWhitneyPValueScanpy(score) : 1;
  }
  return { score, auroc, pValue: Number.isFinite(pValue) ? pValue : NaN };
}
function welchComparison(meanA, m2A, nA, meanB, m2B, nB, method) {
  const nForB = method === "ttest_overestim_var" ? nA : nB;
  const test = welchTTestFromMoments(meanA, m2A / (nA - 1), nA, meanB, m2B / (nB - 1), nForB);
  return {
    score: test.statistic,
    pValue: Number.isFinite(test.pValue) ? test.pValue : NaN
  };
}
function createGroupingContext(cellGroupIndex, groupCount, { tested = null, reference = -1 } = {}) {
  const groupSize = new Uint32Array(groupCount);
  for (let cell = 0; cell < cellGroupIndex.length; cell++) {
    const group = cellGroupIndex[cell];
    if (group >= 0) groupSize[group]++;
  }
  const testedMask = tested ?? new Uint8Array(groupCount).fill(1);
  if (!(testedMask instanceof Uint8Array) || testedMask.length !== groupCount) {
    throw new TypeError("Tested groups must be a Uint8Array of one flag per group");
  }
  if (!Number.isSafeInteger(reference) || reference < -1 || reference >= groupCount) {
    throw new RangeError("The reference must be -1 (the rest) or a group index");
  }
  return {
    groupCount,
    cellGroupIndex,
    groupSize,
    tested: testedMask,
    reference,
    valueIndex: new DistinctValueIndex(),
    /** Rows of per-group counts, one row per distinct non-zero value. */
    countsByValue: new Uint32Array(64 * groupCount)
  };
}
function groupMarkers(sample, context, { method, minCells, pConvention = "exact", foldChange }) {
  const { groupCount, cellGroupIndex, groupSize, tested, reference } = context;
  if (sample.length !== cellGroupIndex.length) {
    throw new RangeError("Marker gene values must cover exactly the grouped cells");
  }
  if (!TEST_METHODS.includes(method)) throw new RangeError(`Unknown marker method ${method}`);
  if (!P_CONVENTIONS.includes(pConvention)) throw new RangeError(`Unknown p-value convention ${pConvention}`);
  const { indices, values } = sample;
  const wilcox = method === "wilcox";
  const nonFinite = new Uint32Array(groupCount);
  const nonZero = new Uint32Array(groupCount);
  const sumIn = new Float64Array(groupCount);
  const compensationIn = new Float64Array(groupCount);
  const minimumIn = new Float64Array(groupCount).fill(Infinity);
  let nonZeroAll = 0;
  let minimumNonZero = Infinity;
  const valueIndex = wilcox ? context.valueIndex : null;
  valueIndex?.clear();
  let tabulated = wilcox;
  let counts = context.countsByValue;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    if (cell <= previous || cell >= sample.length) throw sampleOrderError("Marker gene");
    previous = cell;
    const value = values[k];
    const group = cellGroupIndex[cell];
    if (group < 0) continue;
    if (!Number.isFinite(value)) {
      nonFinite[group]++;
      continue;
    }
    if (value === 0) continue;
    nonZero[group]++;
    nonZeroAll++;
    const running = sumIn[group];
    const total = running + value;
    compensationIn[group] += Math.abs(running) >= Math.abs(value) ? running - total + value : value - total + running;
    sumIn[group] = total;
    if (value < minimumNonZero) minimumNonZero = value;
    if (value < minimumIn[group]) minimumIn[group] = value;
    if (tabulated) {
      const row = valueIndex.numberOf(value);
      if (row === -1) {
        tabulated = false;
      } else {
        const at = row * groupCount + group;
        if (at >= counts.length) {
          const grown = new Uint32Array(Math.max(counts.length * 2, (row + 1) * groupCount));
          grown.set(counts);
          counts = grown;
          context.countsByValue = grown;
        }
        counts[at]++;
      }
    }
  }
  const nIn = new Uint32Array(groupCount);
  const nOut = new Uint32Array(groupCount);
  const zeros = new Float64Array(groupCount);
  let nAll = 0;
  let zerosAll = 0;
  for (let g = 0; g < groupCount; g++) {
    nIn[g] = groupSize[g] - nonFinite[g];
    zeros[g] = nIn[g] - nonZero[g];
    nAll += nIn[g];
    zerosAll += zeros[g];
  }
  const restMode = reference < 0;
  for (let g = 0; g < groupCount; g++) nOut[g] = restMode ? nAll - nIn[g] : nIn[reference];
  const minAll = zerosAll > 0 ? Math.min(minimumNonZero, 0) : minimumNonZero;
  const minimumOf = (g) => zeros[g] > 0 ? Math.min(minimumIn[g], 0) : minimumIn[g];
  const pValues = new Float64Array(groupCount).fill(NaN);
  const scores = new Float32Array(groupCount).fill(NaN);
  const auroc = new Float32Array(groupCount).fill(NaN);
  const log2FoldChange = new Float32Array(groupCount).fill(NaN);
  const meanInGroup = new Float32Array(groupCount).fill(NaN);
  const meanOutGroup = new Float32Array(groupCount).fill(NaN);
  const percentInGroup = new Float32Array(groupCount);
  const percentOutGroup = new Float32Array(groupCount);
  const meanIn = new Float64Array(groupCount).fill(NaN);
  const meanOut = new Float64Array(groupCount).fill(NaN);
  for (let g = 0; g < groupCount; g++) {
    if (nIn[g] > 0) meanIn[g] = (sumIn[g] + compensationIn[g]) / nIn[g];
  }
  const rest = restMode ? restMoments(nIn, meanIn, null) : null;
  for (let g = 0; g < groupCount; g++) {
    const nA = nIn[g];
    const nB = nOut[g];
    if (nA > 0) {
      meanInGroup[g] = meanIn[g];
      percentInGroup[g] = nonZero[g] / nA * 100;
    }
    if (nB > 0) {
      meanOut[g] = restMode ? rest.mean[g] : meanIn[reference];
      meanOutGroup[g] = meanOut[g];
      percentOutGroup[g] = restMode ? (nonZeroAll - nonZero[g]) / nB * 100 : percentInGroup[reference];
    }
    if (nA > 0 && nB > 0) {
      const minimum = restMode ? minAll : Math.min(minimumOf(g), minimumOf(reference));
      log2FoldChange[g] = foldChangeOfMeans(meanIn[g], meanOut[g], minimum, foldChange);
    }
  }
  const result = {
    nAll,
    // The whole column's moments over every cell, grouped or not
    // (`shared/gene-moments-cache.js`), for the module score.
    column: columnMoments(sample),
    pValues,
    scores,
    auroc,
    log2FoldChange,
    meanInGroup,
    meanOutGroup,
    percentInGroup,
    percentOutGroup,
    nIn,
    nOut
  };
  const minPerSide = Math.max(2, minCells);
  const testable = (g) => tested[g] === 1 && g !== reference && nIn[g] >= minPerSide && nOut[g] >= minPerSide;
  if (!wilcox) {
    const m2In = new Float64Array(groupCount);
    for (let k = 0; k < indices.length; k++) {
      const group = cellGroupIndex[indices[k]];
      if (group < 0) continue;
      const value = values[k];
      if (value === 0 || !Number.isFinite(value)) continue;
      m2In[group] += (value - meanIn[group]) ** 2;
    }
    for (let g = 0; g < groupCount; g++) {
      if (nIn[g] > 0) m2In[g] += zeros[g] * meanIn[g] ** 2;
    }
    const restM2 = restMode ? restMoments(nIn, meanIn, m2In).m2 : null;
    for (let g = 0; g < groupCount; g++) {
      if (!testable(g)) continue;
      const m2Out = restMode ? restM2[g] : m2In[reference];
      const test = welchComparison(meanIn[g], m2In[g], nIn[g], meanOut[g], m2Out, nOut[g], method);
      scores[g] = test.score;
      pValues[g] = test.pValue;
    }
    return result;
  }
  if (restMode) {
    const rankSum2 = new Float64Array(groupCount);
    let tieTerm2 = 0;
    let ranked2 = 0;
    const addZeroBlock2 = () => {
      if (zerosAll === 0) return;
      if (zerosAll > 1) tieTerm2 += zerosAll ** 3 - zerosAll;
      const averageRank = ranked2 + (zerosAll + 1) / 2;
      for (let g = 0; g < groupCount; g++) rankSum2[g] += zeros[g] * averageRank;
      ranked2 += zerosAll;
    };
    walkTieBlocks(context, counts, valueIndex, tabulated, sample, nonZero, addZeroBlock2, (rowCounts, rowStart, owner, from, to, order) => {
      let tieCount;
      if (rowCounts !== null) {
        tieCount = 0;
        for (let g = 0; g < groupCount; g++) tieCount += rowCounts[rowStart + g];
      } else {
        tieCount = to - from;
      }
      if (tieCount > 1) tieTerm2 += tieCount ** 3 - tieCount;
      const averageRank = ranked2 + (tieCount + 1) / 2;
      if (rowCounts !== null) {
        for (let g = 0; g < groupCount; g++) rankSum2[g] += rowCounts[rowStart + g] * averageRank;
      } else {
        for (let k = from; k < to; k++) rankSum2[owner[order[k]]] += averageRank;
      }
      ranked2 += tieCount;
    });
    for (let g = 0; g < groupCount; g++) {
      if (!testable(g)) continue;
      const comparison = rankSumComparison(rankSum2[g], nIn[g], nOut[g], tieTerm2, pConvention);
      scores[g] = comparison.score;
      auroc[g] = comparison.auroc;
      pValues[g] = comparison.pValue;
    }
    return result;
  }
  const r = reference;
  const pairs = [];
  for (let g = 0; g < groupCount; g++) if (testable(g)) pairs.push(g);
  const rankSum = new Float64Array(groupCount);
  const tieTerm = new Float64Array(groupCount);
  const ranked = new Float64Array(groupCount);
  const addZeroBlock = () => {
    for (const g of pairs) {
      const block = zeros[g] + zeros[r];
      if (block === 0) continue;
      if (block > 1) tieTerm[g] += block ** 3 - block;
      rankSum[g] += zeros[g] * (ranked[g] + (block + 1) / 2);
      ranked[g] += block;
    }
  };
  walkTieBlocks(context, counts, valueIndex, tabulated, sample, nonZero, addZeroBlock, (rowCounts, rowStart, owner, from, to, order) => {
    for (const g of pairs) {
      let inG;
      let inR;
      if (rowCounts !== null) {
        inG = rowCounts[rowStart + g];
        inR = rowCounts[rowStart + r];
      } else {
        inG = 0;
        inR = 0;
        for (let k = from; k < to; k++) {
          const group = owner[order[k]];
          if (group === g) inG++;
          else if (group === r) inR++;
        }
      }
      const block = inG + inR;
      if (block === 0) continue;
      if (block > 1) tieTerm[g] += block ** 3 - block;
      rankSum[g] += inG * (ranked[g] + (block + 1) / 2);
      ranked[g] += block;
    }
  });
  for (const g of pairs) {
    const comparison = rankSumComparison(rankSum[g], nIn[g], nOut[g], tieTerm[g], pConvention);
    scores[g] = comparison.score;
    auroc[g] = comparison.auroc;
    pValues[g] = comparison.pValue;
  }
  return result;
}
function restMoments(n, mean3, m2) {
  const groupCount = n.length;
  const withSquares = m2 !== null;
  const beforeN = new Float64Array(groupCount + 1);
  const beforeMean = new Float64Array(groupCount + 1);
  const beforeM2 = new Float64Array(groupCount + 1);
  const afterN = new Float64Array(groupCount + 1);
  const afterMean = new Float64Array(groupCount + 1);
  const afterM2 = new Float64Array(groupCount + 1);
  const merge = (nA, meanA, m2A, nB, meanB, m2B, into, at) => {
    if (nB === 0) {
      into[0][at] = nA;
      into[1][at] = meanA;
      into[2][at] = m2A;
      return;
    }
    if (nA === 0) {
      into[0][at] = nB;
      into[1][at] = meanB;
      into[2][at] = m2B;
      return;
    }
    const total = nA + nB;
    const delta = meanB - meanA;
    into[0][at] = total;
    into[1][at] = meanA + delta * (nB / total);
    into[2][at] = withSquares ? m2A + m2B + delta * delta * (nA * nB / total) : 0;
  };
  const before = [beforeN, beforeMean, beforeM2];
  const after = [afterN, afterMean, afterM2];
  for (let g = 0; g < groupCount; g++) {
    merge(beforeN[g], beforeMean[g], beforeM2[g], n[g], mean3[g], withSquares ? m2[g] : 0, before, g + 1);
  }
  for (let g = groupCount - 1; g >= 0; g--) {
    merge(n[g], mean3[g], withSquares ? m2[g] : 0, afterN[g + 1], afterMean[g + 1], afterM2[g + 1], after, g);
  }
  const restMean = new Float64Array(groupCount).fill(NaN);
  const restM2 = new Float64Array(groupCount).fill(NaN);
  const out = [new Float64Array(1), new Float64Array(1), new Float64Array(1)];
  for (let g = 0; g < groupCount; g++) {
    merge(beforeN[g], beforeMean[g], beforeM2[g], afterN[g + 1], afterMean[g + 1], afterM2[g + 1], out, 0);
    if (out[0][0] === 0) continue;
    restMean[g] = out[1][0];
    restM2[g] = out[2][0];
  }
  return { mean: restMean, m2: restM2 };
}
function walkTieBlocks(context, counts, valueIndex, tabulated, sample, nonZero, addZeroBlock, visit) {
  const { groupCount, cellGroupIndex } = context;
  let zeroFed = false;
  if (tabulated) {
    const ascending = valueIndex.ascendingNumbers();
    for (let k = 0; k < ascending.length; k++) {
      const number = ascending[k];
      if (!zeroFed && valueIndex.values[number] > 0) {
        addZeroBlock();
        zeroFed = true;
      }
      visit(counts, number * groupCount, null, 0, 0, null);
    }
    clearCounts(context, counts, valueIndex);
  } else {
    clearCounts(context, counts, valueIndex);
    const { indices, values } = sample;
    let measuredCount = 0;
    for (let g = 0; g < groupCount; g++) measuredCount += nonZero[g];
    const measured = values instanceof Float32Array ? new Float32Array(measuredCount) : new Float64Array(measuredCount);
    const owner = new Int32Array(measuredCount);
    let m = 0;
    for (let k = 0; k < indices.length; k++) {
      const group = cellGroupIndex[indices[k]];
      if (group < 0) continue;
      const value = values[k];
      if (value === 0 || !Number.isFinite(value)) continue;
      measured[m] = value;
      owner[m++] = group;
    }
    const order = ascendingOrder(measured);
    let i = 0;
    while (i < measuredCount) {
      const value = measured[order[i]];
      if (!zeroFed && value > 0) {
        addZeroBlock();
        zeroFed = true;
      }
      let j = i + 1;
      while (j < measuredCount && measured[order[j]] === value) j++;
      visit(null, 0, owner, i, j, order);
      i = j;
    }
  }
  if (!zeroFed) addZeroBlock();
}
function clearCounts(context, counts, valueIndex) {
  counts.fill(0, 0, valueIndex.size * context.groupCount);
  valueIndex.clear();
}

// assets/js/app/utils/number-utils.js
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

// assets/js/app/analysis/shared/number-utils.js
var mean2 = mean;
var std2 = std;
function computeStats(values) {
  const valid = finiteNumbers(values);
  const n = valid.length;
  if (n === 0) {
    return { count: 0, mean: NaN, median: NaN, std: NaN, min: NaN, max: NaN };
  }
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = valid[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const meanVal = sum / n;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    sumSq += (valid[i] - meanVal) ** 2;
  }
  const stdVal = Math.sqrt(sumSq / n);
  const mid = Math.floor(n / 2);
  const [lower, upper] = selectSorted(valid, [mid > 0 ? mid - 1 : 0, mid]);
  const medianVal = n % 2 === 0 ? (lower + upper) / 2 : upper;
  return {
    count: n,
    mean: meanVal,
    median: medianVal,
    std: stdVal,
    min,
    max
  };
}
var finiteNumbersByValues = /* @__PURE__ */ new WeakMap();
function finiteNumbers(values) {
  if (!values) return new Float64Array(0);
  const cached = finiteNumbersByValues.get(values);
  if (cached !== void 0) return cached;
  let finiteCount = 0;
  for (let i = 0; i < values.length; i++) {
    if (isFiniteNumber(values[i])) finiteCount++;
  }
  let finite2 = values;
  if (finiteCount !== values.length) {
    finite2 = values instanceof Float32Array ? new Float32Array(finiteCount) : new Float64Array(finiteCount);
    let write = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (isFiniteNumber(v)) finite2[write++] = v;
    }
  }
  finiteNumbersByValues.set(values, finite2);
  if (finite2 !== values) finiteNumbersByValues.set(finite2, finite2);
  return finite2;
}
function finiteNumbersReport(values) {
  const finite2 = finiteNumbers(values);
  return { finiteCount: finite2.length, finite: finite2 === values ? null : finite2 };
}
function getFiniteMinMax(values) {
  let min = Infinity;
  let max = -Infinity;
  let count2 = 0;
  if (!values) return { min: NaN, max: NaN, count: 0 };
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isFiniteNumber(v)) continue;
    count2++;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (count2 === 0) return { min: NaN, max: NaN, count: 0 };
  return { min, max, count: count2 };
}

// assets/js/app/analysis/stats/categorical-tests.js
var FISHER_RELATIVE_TOLERANCE = 1e-7;
function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return gammaLn(n + 1) - gammaLn(k + 1) - gammaLn(n - k + 1);
}
function fisherExact2x2(a, b, c, d) {
  for (const count2 of [a, b, c, d]) {
    if (!Number.isSafeInteger(count2) || count2 < 0) throw new RangeError("Fisher table counts must be whole numbers");
  }
  const oddsRatio = b * c > 0 ? a * d / (b * c) : a * d > 0 ? Infinity : NaN;
  const row1 = a + b;
  const row2 = c + d;
  const col1 = a + c;
  const total = row1 + row2;
  if (total === 0) return { oddsRatio, pValue: 1 };
  const lowest = Math.max(0, col1 - row2);
  const highest = Math.min(row1, col1);
  const threshold = Math.log1p(FISHER_RELATIVE_TOLERANCE);
  let scaled = 1;
  let log2 = 0;
  for (let x = a; x < highest; x++) {
    log2 += Math.log((row1 - x) * (col1 - x)) - Math.log((x + 1) * (row2 - col1 + x + 1));
    if (log2 <= threshold) scaled += Math.exp(log2);
  }
  log2 = 0;
  for (let x = a; x > lowest; x--) {
    log2 += Math.log(x * (row2 - col1 + x)) - Math.log((row1 - x + 1) * (col1 - x + 1));
    if (log2 <= threshold) scaled += Math.exp(log2);
  }
  const observed = logChoose(row1, a) + logChoose(row2, c) - logChoose(total, col1);
  return { oddsRatio, pValue: Math.min(1, Math.exp(observed + Math.log(scaled))) };
}
function chiSquaredIndependence(table) {
  const rows = table.filter((row) => row.some((value) => value > 0));
  const columnCount = rows[0]?.length ?? 0;
  const keep = [];
  for (let column = 0; column < columnCount; column++) {
    if (rows.some((row) => row[column] > 0)) keep.push(column);
  }
  const observed = rows.map((row) => keep.map((column) => row[column]));
  const r = observed.length;
  const c = keep.length;
  const rowTotals = observed.map((row) => row.reduce((sum, value) => sum + value, 0));
  const columnTotals = keep.map((_, j) => observed.reduce((sum, row) => sum + row[j], 0));
  const total = rowTotals.reduce((sum, value) => sum + value, 0);
  if (r < 2 || c < 2) {
    return { statistic: NaN, pearson: NaN, corrected: false, df: 0, pValue: NaN, minExpected: NaN, rows: r, columns: c, total };
  }
  const df = (r - 1) * (c - 1);
  const corrected = df === 1;
  let statistic = 0;
  let pearson = 0;
  let minExpected = Infinity;
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      const expected = rowTotals[i] * columnTotals[j] / total;
      minExpected = Math.min(minExpected, expected);
      const difference = Math.abs(observed[i][j] - expected);
      pearson += difference * difference / expected;
      const yates = corrected ? Math.max(0, difference - 0.5) : difference;
      statistic += yates * yates / expected;
    }
  }
  return { statistic, pearson, corrected, df, pValue: chiSquaredPValue(statistic, df), minExpected, rows: r, columns: c, total };
}

// assets/js/app/analysis/shared/category-counts.js
var countsByValues = /* @__PURE__ */ new WeakMap();
function categoryCounts(values) {
  let counts = countsByValues.get(values);
  if (counts === void 0) {
    counts = /* @__PURE__ */ new Map();
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    countsByValues.set(values, counts);
  }
  return counts;
}

// assets/js/utils/exact-record.js
var EMPTY_KEYS = Object.freeze([]);
function typeFailure(message) {
  return new TypeError(message);
}
function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function requireClonedRecord(value, label, fail = typeFailure) {
  if (isPlainRecord(value) && Object.getPrototypeOf(value) === Object.prototype) {
    return (
      /** @type {T & Record<string, unknown>} */
      value
    );
  }
  throw fail(`${label} must be a plain object; got ${describeValue(value)}.`, {
    reason: "type",
    missing: [],
    unexpected: []
  });
}
function describeValue(value) {
  if (value === null || value === void 0) return String(value);
  if (Array.isArray(value)) return "an array";
  if (typeof value === "object") {
    const name = Object.getPrototypeOf(value)?.constructor?.name;
    return name ? `a ${name}` : "an object";
  }
  return `a ${typeof value}`;
}

// assets/js/app/analysis/stats/statistical-tests.js
function getSignificance(pValue) {
  if (!isFiniteNumber(pValue)) return "N/A";
  if (pValue < 1e-3) return "***";
  if (pValue < 0.01) return "**";
  if (pValue < 0.05) return "*";
  return "ns";
}
function requireNumericArrayLike(values, label) {
  const isTypedArray = ArrayBuffer.isView(values) && !(values instanceof DataView);
  const supported = Array.isArray(values) || isTypedArray;
  if (!supported || !Number.isSafeInteger(values.length)) {
    throw new TypeError(`${label} must be an Array or TypedArray`);
  }
  if (isTypedArray) {
    if (values instanceof BigInt64Array || values instanceof BigUint64Array) {
      throw new TypeError(`${label} must contain a numeric value at every index`);
    }
    return values;
  }
  for (let index = 0; index < values.length; index++) {
    if (!Object.hasOwn(values, index) || typeof values[index] !== "number") {
      throw new TypeError(`${label} must contain a numeric value at every index`);
    }
  }
  return values;
}
function finiteValues(values, label = "Statistical values") {
  requireNumericArrayLike(values, label);
  let filtered = null;
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (isFiniteNumber(value)) {
      if (filtered) filtered.push(value);
    } else if (!filtered) {
      filtered = [];
      for (let prior = 0; prior < index; prior++) filtered.push(values[prior]);
    }
  }
  return filtered ?? values;
}
var CATEGORY_TYPE_ORDER = /* @__PURE__ */ new Map([
  ["boolean", 0],
  ["number", 1],
  ["string", 2]
]);
function requireCategoricalValue(value, groupIndex = null, valueIndex = null) {
  const type = typeof value;
  if (type !== "string" && type !== "number" && type !== "boolean" || type === "number" && !Number.isFinite(value)) {
    const location = groupIndex === null ? "" : ` at group ${groupIndex + 1}, value ${valueIndex + 1}`;
    throw new TypeError(
      `Categorical statistical value${location} must be a string, finite number, or boolean`
    );
  }
  return type;
}
function categoryText(value) {
  requireCategoricalValue(value);
  return String(value);
}
function compareCategoryValues(left, right) {
  const leftType = requireCategoricalValue(left);
  const rightType = requireCategoricalValue(right);
  const typeDifference = CATEGORY_TYPE_ORDER.get(leftType) - CATEGORY_TYPE_ORDER.get(rightType);
  if (typeDifference !== 0) return typeDifference;
  if (leftType === "boolean") return Number(left) - Number(right);
  if (leftType === "number") {
    return left - right;
  }
  return left < right ? -1 : left > right ? 1 : 0;
}
function buildCategoricalTable(pageData) {
  if (!Array.isArray(pageData)) {
    throw new TypeError("Categorical statistical page data must be an array");
  }
  const pageCounts = [];
  for (let groupIndex = 0; groupIndex < pageData.length; groupIndex++) {
    const page = pageData[groupIndex];
    if (page === null || typeof page !== "object" || Array.isArray(page) || Object.getPrototypeOf(page) !== Object.prototype || typeof page.pageName !== "string" || page.pageName.length === 0 || page.pageName !== page.pageName.trim() || !Array.isArray(page.values) && !(ArrayBuffer.isView(page.values) && !(page.values instanceof DataView))) {
      throw new TypeError(
        `Categorical statistical group ${groupIndex + 1} requires a trimmed pageName and array-like values`
      );
    }
    const values = page.values;
    const counts = categoryCounts(values);
    for (const value of counts.keys()) {
      try {
        requireCategoricalValue(value);
      } catch {
        for (let valueIndex = 0; valueIndex < values.length; valueIndex++) {
          requireCategoricalValue(values[valueIndex], groupIndex, valueIndex);
        }
      }
    }
    pageCounts.push(counts);
  }
  const nonEmptyPageIndices = [];
  for (let index = 0; index < pageData.length; index++) {
    if (pageData[index].values.length > 0) nonEmptyPageIndices.push(index);
  }
  const categories = /* @__PURE__ */ new Set();
  for (const index of nonEmptyPageIndices) {
    for (const value of pageCounts[index].keys()) categories.add(value);
  }
  const categoryValues = Array.from(categories).sort(compareCategoryValues);
  const rowLabels = nonEmptyPageIndices.map((index) => pageData[index].pageName);
  const observed = nonEmptyPageIndices.map((index) => {
    const counts = pageCounts[index];
    return categoryValues.map((category) => counts.get(category) ?? 0);
  });
  const rowTotals = observed.map((row) => row.reduce((sum, count2) => sum + count2, 0));
  const colTotals = categoryValues.map(
    (_, column) => observed.reduce((sum, row) => sum + row[column], 0)
  );
  const grandTotal = rowTotals.reduce((sum, count2) => sum + count2, 0);
  return { categoryValues, rowLabels, observed, rowTotals, colTotals, grandTotal };
}
function invalidCategoricalResult(testName, interpretation) {
  return {
    testName,
    statistic: NaN,
    pValue: NaN,
    significance: "N/A",
    effectSize: null,
    effectSizeType: null,
    interpretation
  };
}
function chiSquaredTestFromTable(table) {
  const { categoryValues, observed, grandTotal } = table;
  if (grandTotal === 0) {
    return invalidCategoricalResult("Chi-squared test", "No data available");
  }
  if (observed.length < 2) {
    return invalidCategoricalResult(
      "Chi-squared test",
      "Need at least 2 non-empty groups for comparison"
    );
  }
  if (categoryValues.length < 2) {
    return invalidCategoricalResult(
      "Chi-squared test",
      "Need at least 2 observed categories for comparison"
    );
  }
  const test = chiSquaredIndependence(observed);
  if (test.minExpected < 5) {
    return invalidCategoricalResult(
      "Chi-squared test",
      "Pearson chi-squared inference is unavailable because an expected count is below 5; use an exact test or combine sparse categories"
    );
  }
  const { statistic: chiSq, df, pValue } = test;
  const testName = test.corrected ? "Chi-squared test (Yates's correction)" : "Chi-squared test";
  const k = Math.min(observed.length, categoryValues.length);
  const cramersV = k > 1 ? Math.sqrt(test.pearson / (grandTotal * (k - 1))) : 0;
  let effectInterpretation = "";
  if (cramersV < 0.1) effectInterpretation = "negligible";
  else if (cramersV < 0.2) effectInterpretation = "small";
  else if (cramersV < 0.4) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName,
    statistic: chiSq,
    pValue,
    significance,
    effectSize: cramersV,
    effectSizeType: "Cramér's V",
    df,
    interpretation: pValue < 0.05 ? `Significant difference in distributions (${effectInterpretation} effect)` : "No significant difference in distributions"
  };
}
function fisherExactTestFromTable(table) {
  const { categoryValues, rowLabels, observed, grandTotal } = table;
  if (grandTotal === 0) {
    return invalidCategoricalResult("Fisher's exact test", "No data available");
  }
  if (observed.length !== 2 || categoryValues.length !== 2) {
    return invalidCategoricalResult(
      "Fisher's exact test",
      "Fisher's exact test requires exactly 2 groups and 2 categories"
    );
  }
  const [[a, b], [c, d]] = observed;
  const { oddsRatio, pValue } = fisherExact2x2(a, b, c, d);
  const significance = getSignificance(pValue);
  const oddsRatioContrast = `${rowLabels[0]} vs ${rowLabels[1]}; ${categoryText(categoryValues[0])} vs ${categoryText(categoryValues[1])}`;
  return {
    testName: "Fisher's exact test",
    statistic: oddsRatio,
    pValue,
    significance,
    effectSize: Number.isNaN(oddsRatio) ? null : oddsRatio,
    effectSizeType: `sample OR (${oddsRatioContrast})`,
    pValueMethod: "Exact (two-sided)",
    interpretation: pValue < 0.05 ? "Significant association between group and category" : "No significant association between group and category"
  };
}
function shouldUseFisherExact(table) {
  const { categoryValues, observed, grandTotal } = table;
  if (observed.length !== 2 || categoryValues.length !== 2 || grandTotal === 0) {
    return false;
  }
  return chiSquaredIndependence(observed).minExpected < 5;
}
function tTest(group1, group2) {
  const values1 = finiteValues(group1);
  const values2 = finiteValues(group2);
  const n1 = values1.length;
  const n2 = values2.length;
  if (n1 < 2 || n2 < 2) {
    return {
      testName: "Welch's t-test",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 samples in each group"
    };
  }
  const pivot = values1[0];
  const momentsA = sampleMoments(values1, pivot);
  const momentsB = sampleMoments(values2, pivot);
  const m1 = momentsA.shifted;
  const m2 = momentsB.shifted;
  const v1 = momentsA.variance;
  const v2 = momentsB.variance;
  const {
    statistic: t,
    pValue,
    df
  } = welchTTestFromMoments(m1, v1, n1, m2, v2, n2);
  if (!isFiniteNumber(pValue)) {
    return {
      testName: "Welch's t-test",
      statistic: t,
      pValue,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      df,
      interpretation: "Welch inference is undefined because the sample moments are not finite"
    };
  }
  const pooledStd = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  const cohensD = pooledStd > 0 ? (m1 - m2) / pooledStd : m1 === m2 ? 0 : null;
  let effectInterpretation = "";
  if (cohensD === null) {
    effectInterpretation = "effect size undefined because within-group variance is zero";
  } else {
    const absD = Math.abs(cohensD);
    if (absD < 0.2) effectInterpretation = "negligible effect";
    else if (absD < 0.5) effectInterpretation = "small effect";
    else if (absD < 0.8) effectInterpretation = "medium effect";
    else effectInterpretation = "large effect";
  }
  const significance = getSignificance(pValue);
  return {
    testName: "Welch's t-test",
    statistic: t,
    pValue,
    significance,
    effectSize: cohensD,
    effectSizeType: "Cohen's d",
    df,
    interpretation: pValue < 0.05 ? `Significant difference between means (${effectInterpretation})` : `No significant difference between means`
  };
}
function mannWhitneyU2(group1, group2) {
  const values1 = finiteValues(group1);
  const values2 = finiteValues(group2);
  const n1 = values1.length;
  const n2 = values2.length;
  if (n1 < 1 || n2 < 1) {
    return {
      testName: "Mann-Whitney U",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 1 sample in each group"
    };
  }
  const {
    statistic: U,
    pValue,
    pValueMethod,
    u1
  } = mannWhitneyU(values1, values2);
  const rbc = 2 * u1 / (n1 * n2) - 1;
  let effectInterpretation = "";
  const absR = Math.abs(rbc);
  if (absR < 0.1) effectInterpretation = "negligible";
  else if (absR < 0.3) effectInterpretation = "small";
  else if (absR < 0.5) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName: "Mann-Whitney U",
    statistic: U,
    pValue,
    significance,
    effectSize: rbc,
    effectSizeType: "rank-biserial r (group 1 vs 2)",
    pValueMethod: pValueMethod === "exact" ? "Exact" : "Asymptotic (tie/continuity corrected)",
    interpretation: pValue < 0.05 ? `Significant difference in distributions (${effectInterpretation} effect)` : `No significant difference in distributions`
  };
}
function oneWayANOVA(groups) {
  if (!Array.isArray(groups)) {
    throw new TypeError("One-way ANOVA groups must be an array");
  }
  const k = groups.length;
  if (k < 2) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 groups"
    };
  }
  const validGroups = groups.map((group, index) => finiteValues(group, `ANOVA group ${index + 1}`)).filter((group) => group.length > 0);
  if (validGroups.length < 2) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 non-empty groups"
    };
  }
  const pivot = validGroups[0][0];
  const groupMoments = validGroups.map((g) => centredMoments(g, pivot));
  const groupMeans = groupMoments.map((moments) => moments.shifted);
  const groupSizes = validGroups.map((g) => g.length);
  const N = groupSizes.reduce((a, b) => a + b, 0);
  const firstValue = validGroups[0][0];
  let allValuesIdentical = true;
  for (const group of validGroups) {
    for (const value of group) {
      if (value !== firstValue) {
        allValuesIdentical = false;
        break;
      }
    }
    if (!allValuesIdentical) break;
  }
  let weighted = 0;
  for (let i = 0; i < validGroups.length; i++) weighted += groupSizes[i] * groupMeans[i];
  const grandMean = weighted / N;
  let SSB = 0;
  for (let i = 0; i < validGroups.length; i++) {
    SSB += groupSizes[i] * Math.pow(groupMeans[i] - grandMean, 2);
  }
  let SSW = 0;
  for (const moments of groupMoments) SSW += moments.m2;
  const dfB = validGroups.length - 1;
  const dfW = N - validGroups.length;
  if (dfW <= 0) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Insufficient degrees of freedom"
    };
  }
  const MSB = SSB / dfB;
  const MSW = SSW / dfW;
  if (allValuesIdentical || MSW === 0 && MSB === 0) {
    return {
      testName: "One-way ANOVA",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      df: [dfB, dfW],
      interpretation: "ANOVA is undefined because all groups have identical constant values"
    };
  }
  const F = MSW > 0 ? MSB / MSW : Infinity;
  const pValue = fDistributionPValue(F, dfB, dfW);
  const SST = SSB + SSW;
  const etaSquared = SST > 0 ? SSB / SST : 0;
  let effectInterpretation = "";
  if (etaSquared < 0.01) effectInterpretation = "negligible";
  else if (etaSquared < 0.06) effectInterpretation = "small";
  else if (etaSquared < 0.14) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName: "One-way ANOVA",
    statistic: F,
    pValue,
    significance,
    effectSize: etaSquared,
    effectSizeType: "η²",
    df: [dfB, dfW],
    interpretation: pValue < 0.05 ? `Significant difference among group means (${effectInterpretation} effect)` : `No significant difference among group means`
  };
}
function kruskalWallis(groups) {
  if (!Array.isArray(groups)) {
    throw new TypeError("Kruskal-Wallis groups must be an array");
  }
  const k = groups.length;
  if (k < 2) {
    return {
      testName: "Kruskal-Wallis H",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 groups"
    };
  }
  const validGroups = groups.map((group, index) => finiteValues(group, `Kruskal-Wallis group ${index + 1}`)).filter((group) => group.length > 0);
  if (validGroups.length < 2) {
    return {
      testName: "Kruskal-Wallis H",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Need at least 2 non-empty groups"
    };
  }
  const groupSizes = validGroups.map((g) => g.length);
  let N = 0;
  for (const size of groupSizes) N += size;
  const values = new Float64Array(N);
  let write = 0;
  for (let i = 0; i < validGroups.length; i++) {
    const group = validGroups[i];
    for (let j = 0; j < group.length; j++) values[write++] = group[j];
  }
  const { ranks, tieTerm } = computeRanksWithTies(values);
  const rankSums = new Array(validGroups.length).fill(0);
  let read = 0;
  for (let i = 0; i < validGroups.length; i++) {
    const size = groupSizes[i];
    let sum = 0;
    for (let j = 0; j < size; j++) sum += ranks[read++];
    rankSums[i] = sum;
  }
  let H = 0;
  for (let i = 0; i < validGroups.length; i++) {
    if (groupSizes[i] > 0) {
      H += Math.pow(rankSums[i], 2) / groupSizes[i];
    }
  }
  H = 12 / (N * (N + 1)) * H - 3 * (N + 1);
  const tieCorrection = 1 - tieTerm / (N ** 3 - N);
  if (!(tieCorrection > 0)) {
    return {
      testName: "Kruskal-Wallis H",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      df: validGroups.length - 1,
      interpretation: "Kruskal-Wallis is undefined because all values are tied"
    };
  }
  H /= tieCorrection;
  H = Math.max(0, H);
  const df = validGroups.length - 1;
  const pValue = chiSquaredPValue(H, df);
  const epsilonSquared = Math.min(1, Math.max(0, H / (N - 1)));
  let effectInterpretation = "";
  if (epsilonSquared < 0.01) effectInterpretation = "negligible";
  else if (epsilonSquared < 0.06) effectInterpretation = "small";
  else if (epsilonSquared < 0.14) effectInterpretation = "medium";
  else effectInterpretation = "large";
  const significance = getSignificance(pValue);
  return {
    testName: "Kruskal-Wallis H",
    statistic: H,
    pValue,
    significance,
    effectSize: epsilonSquared,
    effectSizeType: "ε²",
    df,
    interpretation: pValue < 0.05 ? `Significant difference among group distributions (${effectInterpretation} effect)` : `No significant difference among group distributions`
  };
}
var CATEGORICAL_DATA_TYPES = /* @__PURE__ */ new Set(["categorical", "categorical_obs"]);
var CONTINUOUS_DATA_TYPES = /* @__PURE__ */ new Set([
  "continuous",
  "continuous_obs",
  "gene_expression"
]);
function requireContinuousPageData(pageData) {
  if (!Array.isArray(pageData)) {
    throw new TypeError("Continuous statistical page data must be an array");
  }
  for (let index = 0; index < pageData.length; index++) {
    const page = requireClonedRecord(
      pageData[index],
      `Continuous statistical group ${index + 1}`
    );
    if (typeof page.pageName !== "string" || page.pageName.length === 0 || page.pageName !== page.pageName.trim()) {
      throw new TypeError(
        `Continuous statistical group ${index + 1} requires a trimmed pageName`
      );
    }
    requireNumericArrayLike(
      page.values,
      `Continuous statistical group ${index + 1} values`
    );
  }
  return pageData;
}
function runStatisticalTests(pageData, dataType) {
  if (!CATEGORICAL_DATA_TYPES.has(dataType) && !CONTINUOUS_DATA_TYPES.has(dataType)) {
    throw new TypeError(`Unsupported statistical data type: ${String(dataType)}`);
  }
  const categoricalTable = CATEGORICAL_DATA_TYPES.has(dataType) ? buildCategoricalTable(pageData) : null;
  if (categoricalTable === null) {
    requireContinuousPageData(pageData);
  }
  const results = [];
  if (pageData.length < 2) {
    return [{
      testName: "Statistical Analysis",
      statistic: NaN,
      pValue: NaN,
      significance: "N/A",
      effectSize: null,
      effectSizeType: null,
      interpretation: "Select at least 2 pages to compare"
    }];
  }
  if (categoricalTable !== null) {
    results.push(
      shouldUseFisherExact(categoricalTable) ? fisherExactTestFromTable(categoricalTable) : chiSquaredTestFromTable(categoricalTable)
    );
  } else {
    const groups = pageData.map(
      (page, index) => finiteValues(page.values, `Continuous statistical group ${index + 1} values`)
    );
    if (groups.length === 2) {
      results.push(tTest(groups[0], groups[1]));
      results.push(mannWhitneyU2(groups[0], groups[1]));
    } else {
      results.push(oneWayANOVA(groups));
      results.push(kruskalWallis(groups));
    }
  }
  return results;
}

// assets/js/app/analysis/plots/plotly-box-statistics.js
var FIND_BIN_ROUNDING = 1e-9;
function interp(sorted, fraction) {
  const n = fraction * sorted.length - 0.5;
  if (n < 0) return sorted[0];
  if (n > sorted.length - 1) return sorted[sorted.length - 1];
  const frac = n % 1;
  return frac * sorted[Math.ceil(n)] + (1 - frac) * sorted[Math.floor(n)];
}
function findBin(value, edges, strict = false) {
  let low = 0;
  let high = edges.length;
  let steps = 0;
  const slope = high > 1 ? (edges[high - 1] - edges[0]) / (high - 1) : 1;
  let compare;
  if (slope >= 0) compare = strict ? (a, b) => a < b : (a, b) => a <= b;
  else compare = strict ? (a, b) => a >= b : (a, b) => a > b;
  const target = value + slope * FIND_BIN_ROUNDING * (strict ? -1 : 1) * (slope >= 0 ? 1 : -1);
  while (low < high && steps++ < 100) {
    const middle = Math.floor((low + high) / 2);
    if (compare(edges[middle], target)) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
function sortLikePlotly(values) {
  const sorted = sortedAscending(values);
  let zeroStart = -1;
  let zeroEnd = -1;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i] === 0) {
      if (zeroStart === -1) zeroStart = i;
      zeroEnd = i + 1;
    } else if (zeroStart !== -1) {
      break;
    }
  }
  if (zeroStart !== -1) {
    let write = zeroStart;
    for (let i = 0; i < values.length && write < zeroEnd; i++) {
      if (values[i] === 0) sorted[write++] = values[i];
    }
  }
  return sorted;
}
function plotlyBoxStatistics(values) {
  if (values.length === 0) {
    throw new RangeError("Box statistics require at least one value");
  }
  return statisticsOfSorted(sortLikePlotly(values));
}
function statisticsOfSorted(sorted) {
  const count2 = sorted.length;
  const median = interp(sorted, 0.5);
  const q1 = interp(sorted, 0.25);
  const q3 = interp(sorted, 0.75);
  let sum = 0;
  for (let i = 0; i < count2; i++) sum = sum + sorted[i];
  const mean3 = sum / count2;
  let squares = 0;
  for (let i = 0; i < count2; i++) squares = squares + Math.pow(sorted[i] - mean3, 2);
  const sd = Math.sqrt(squares / count2);
  const sampleSd = Math.sqrt(squares / (count2 - 1 || count2));
  const lowerfence = Math.min(
    q1,
    sorted[Math.min(findBin(2.5 * q1 - 1.5 * q3, sorted, true) + 1, count2 - 1)]
  );
  const upperfence = Math.max(
    q3,
    sorted[Math.max(findBin(2.5 * q3 - 1.5 * q1, sorted), 0)]
  );
  const notchspan = 1.57 * (q3 - q1) / Math.sqrt(count2);
  return { q1, median, q3, lowerfence, upperfence, mean: mean3, sd, sampleSd, notchspan, sorted };
}
var COINCIDENT_OUTLIER_COPIES = 16;
function plotlyBoxPoints(statistics, points) {
  const { sorted, lowerfence, upperfence } = statistics;
  if (points === "all") return sorted;
  let below2 = 0;
  while (below2 < sorted.length && sorted[below2] < lowerfence) below2++;
  let above = sorted.length;
  while (above > below2 && sorted[above - 1] > upperfence) above--;
  const outliers = new Float64Array(below2 + sorted.length - above);
  let count2 = 0;
  const keep = (from, to) => {
    let run = 0;
    for (let i = from; i < to; i++) {
      run = i > from && sorted[i] === sorted[i - 1] ? run + 1 : 0;
      if (run < COINCIDENT_OUTLIER_COPIES) outliers[count2++] = sorted[i];
    }
  };
  keep(0, below2);
  keep(above, sorted.length);
  return count2 === outliers.length ? outliers : outliers.slice(0, count2);
}
function plotlyBoxSummary(values, points) {
  const statistics = plotlyBoxStatistics(values);
  return {
    q1: statistics.q1,
    median: statistics.median,
    q3: statistics.q3,
    lowerfence: statistics.lowerfence,
    upperfence: statistics.upperfence,
    mean: statistics.mean,
    sd: statistics.sd,
    notchspan: statistics.notchspan,
    points: plotlyBoxPoints(statistics, points)
  };
}
function plotlyViolinBox(sorted, points) {
  if (!(sorted instanceof Float64Array) || sorted.length === 0) {
    throw new RangeError("A violin box needs at least one value in Plotly order");
  }
  if (points !== "outliers" && points !== "none") {
    throw new RangeError("A precomputed violin draws outliers or no points");
  }
  const statistics = statisticsOfSorted(sorted);
  const { q1, q3, median: med, lowerfence: lf, upperfence: uf } = statistics;
  const pts = [];
  if (points === "outliers") {
    const keep = (from, to) => {
      let run = 0;
      for (let i = from; i < to; i++) {
        run = i > from && sorted[i] === sorted[i - 1] ? run + 1 : 0;
        if (run < COINCIDENT_OUTLIER_COPIES) pts.push({ v: sorted[i], i });
      }
    };
    let below2 = 0;
    while (below2 < sorted.length && sorted[below2] < lf) below2++;
    let above = sorted.length;
    while (above > below2 && sorted[above - 1] > uf) above--;
    keep(0, below2);
    keep(above, sorted.length);
  }
  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: statistics.mean,
    sd: statistics.sd,
    sampleSd: statistics.sampleSd,
    med,
    q1,
    q3,
    lf,
    uf,
    lo: 4 * q1 - 3 * q3,
    uo: 4 * q3 - 3 * q1,
    ln: med - statistics.notchspan,
    un: med + statistics.notchspan,
    pts
  };
}

// assets/js/app/analysis/plots/plotly-histogram-bins.js
var FIND_BIN_ROUNDING2 = 1e-9;
var DIRECT_BINS = 1024;
function plotlyHistogramSample(values, bins) {
  const { start, size } = bins;
  if (!Number.isFinite(start) || !(size > 0) || !Number.isFinite(size)) {
    throw new RangeError("Histogram bins need a finite start and a positive finite size");
  }
  const count2 = new Float64Array(DIRECT_BINS);
  const first = new Float64Array(DIRECT_BINS);
  const min = new Float64Array(DIRECT_BINS);
  const max = new Float64Array(DIRECT_BINS);
  const others = /* @__PURE__ */ new Map();
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const bin = Math.floor((value - start) / size + FIND_BIN_ROUNDING2);
    if (bin >= 0 && bin < DIRECT_BINS) {
      if (count2[bin] === 0) {
        first[bin] = value;
        min[bin] = value;
        max[bin] = value;
      } else {
        if (value < min[bin]) min[bin] = value;
        if (value > max[bin]) max[bin] = value;
      }
      count2[bin]++;
      continue;
    }
    const group = others.get(bin);
    if (group === void 0) {
      others.set(bin, { first: value, min: value, max: value, count: 1 });
    } else {
      group.count++;
      if (value < group.min) group.min = value;
      if (value > group.max) group.max = value;
    }
  }
  const x = [];
  const y = [];
  const emit = (binFirst, binMin, binMax, binCount) => {
    x.push(binFirst);
    y.push(binCount);
    if (!Object.is(binMin, binFirst)) {
      x.push(binMin);
      y.push(0);
    }
    if (!Object.is(binMax, binFirst) && !Object.is(binMax, binMin)) {
      x.push(binMax);
      y.push(0);
    }
  };
  for (let bin = 0; bin < DIRECT_BINS; bin++) {
    if (count2[bin] > 0) emit(first[bin], min[bin], max[bin], count2[bin]);
  }
  for (const group of others.values()) {
    emit(group.first, group.min, group.max, group.count);
  }
  return { x: Float64Array.from(x), y: Float64Array.from(y) };
}
function histogramSamples(pages, nbins) {
  let min = Infinity;
  let max = -Infinity;
  const finitePages = pages.map(finiteNumbers);
  for (const values of finitePages) {
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    throw new RangeError("Plot range requires at least one finite numeric value");
  }
  const size = (max - min) / nbins;
  const binned = size > 0 && Number.isFinite(size);
  const samples = finitePages.map((values) => values.length > 0 && binned ? plotlyHistogramSample(values, { start: min, size }) : null);
  return { min, max, size, samples };
}

// assets/js/app/analysis/plots/density-curve.js
function densityPlan(data, bandwidth = "auto", nPoints = 100) {
  if (!data || data.length === 0) return { curve: { x: [], y: [] } };
  const validData = finiteNumbers(data);
  if (validData.length === 0) return { curve: { x: [], y: [] } };
  const n = validData.length;
  const { min, max } = getFiniteMinMax(validData);
  const range = max - min;
  if (range === 0) return { curve: { x: [min], y: [1] } };
  let h = bandwidth;
  if (bandwidth === "auto") {
    const stdVal = std2(validData);
    h = 1.06 * stdVal * Math.pow(n, -0.2);
    if (h <= 0 || !Number.isFinite(h)) h = range / 10;
  }
  const padding = h * 3;
  const x = [];
  const step = (range + 2 * padding) / (nPoints - 1);
  for (let i = 0; i < nPoints; i++) x.push(min - padding + i * step);
  const { values: support, weights } = weightedSupport(validData);
  return { x, support, weights, h, n };
}
function weightedSupport(data) {
  const index = new DistinctValueIndex();
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < data.length; i++) {
    const number = index.numberOf(data[i]);
    if (number === -1) {
      return {
        values: data instanceof Float32Array || data instanceof Float64Array ? data : Float64Array.from(data),
        weights: null
      };
    }
    counts[number] += 1;
  }
  return {
    values: index.values.subarray(0, index.size),
    weights: counts.subarray(0, index.size)
  };
}
function planDensity(values, bandwidthMult) {
  if (bandwidthMult === 1 || values.length === 0) {
    return densityPlan(values, "auto");
  }
  const h = 1.06 * std2(values) * Math.pow(values.length, -0.2) * bandwidthMult;
  return densityPlan(values, h);
}
function curveOf(plan, density) {
  return { x: plan.x, y: Array.from(density) };
}
function densityCurveOrPlan(pageValues, bandwidthMult, maxKernelTerms) {
  const finite2 = finiteNumbers(pageValues);
  const pageMean = finite2.length === 0 ? NaN : mean2(finite2);
  const plan = planDensity(finite2, bandwidthMult);
  if (plan.curve !== void 0) return { mean: pageMean, curve: plan.curve };
  if (plan.support.length * plan.x.length < maxKernelTerms) {
    return {
      mean: pageMean,
      curve: curveOf(plan, kernelDensityAt(plan.support, plan.weights, plan.x, plan.h, plan.n))
    };
  }
  return { mean: pageMean, plan };
}

// assets/js/app/analysis/operations/hierarchical-clustering.js
var DISTANCE_METRICS = Object.freeze(["correlation", "euclidean", "cosine"]);
var LINKAGE_METHODS = Object.freeze(["average", "complete", "single"]);
function pairsBefore(n, row) {
  return row * n - row * (row + 1) / 2;
}
function itemTerms(values, nItems, nFeatures, metric, fromItem) {
  const terms = new Float64Array((nItems - fromItem) * nFeatures);
  const squares = new Float64Array(nItems - fromItem);
  for (let item = fromItem; item < nItems; item++) {
    const source = item * nFeatures;
    const target = (item - fromItem) * nFeatures;
    if (metric === "correlation") {
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      for (let k = 0; k < nFeatures; k++) {
        const x = values[source + k];
        sum += x;
        if (x < min) min = x;
        if (x > max) max = x;
      }
      if (min === max) continue;
      const mean3 = sum / nFeatures;
      let sxx = 0;
      for (let k = 0; k < nFeatures; k++) {
        const dx = values[source + k] - mean3;
        terms[target + k] = dx;
        sxx += dx * dx;
      }
      squares[item - fromItem] = sxx;
    } else {
      let sxx = 0;
      for (let k = 0; k < nFeatures; k++) {
        const x = values[source + k];
        terms[target + k] = x;
        sxx += x * x;
      }
      squares[item - fromItem] = sxx;
    }
  }
  return { terms, squares };
}
function distanceOfDot(metric, dot, squaresA, squaresB) {
  if (metric === "correlation") {
    if (!(squaresA > 0) || !(squaresB > 0)) return 1;
    const r = dot / Math.sqrt(squaresA * squaresB);
    return 1 - Math.max(-1, Math.min(1, r));
  }
  const denominator = Math.sqrt(squaresA) * Math.sqrt(squaresB);
  if (denominator === 0) return 1;
  return 1 - dot / denominator;
}
function requireDistanceInputs(values, nItems, nFeatures, metric) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new TypeError("Clustering values must be a typed array");
  }
  if (!Number.isSafeInteger(nItems) || nItems < 2) {
    throw new RangeError("Clustering needs at least two items");
  }
  if (!Number.isSafeInteger(nFeatures) || nFeatures < 1) {
    throw new RangeError("Clustering items need at least one feature");
  }
  if (values.length !== nItems * nFeatures) {
    throw new RangeError("Clustering value count must equal items × features");
  }
  if (!DISTANCE_METRICS.includes(metric)) {
    throw new RangeError(`Unknown distance metric: ${String(metric)}`);
  }
}
function pairwiseDistanceRows(values, nItems, nFeatures, metric, rowFrom, rowTo) {
  requireDistanceInputs(values, nItems, nFeatures, metric);
  if (!Number.isSafeInteger(rowFrom) || !Number.isSafeInteger(rowTo) || rowFrom < 0 || rowFrom >= rowTo || rowTo > nItems - 1) {
    throw new RangeError("Distance rows must be a non-empty range of the items that own pairs");
  }
  const m = nFeatures;
  const { terms: c, squares } = itemTerms(values, nItems, nFeatures, metric, rowFrom);
  const out = new Float64Array(pairsBefore(nItems, rowTo) - pairsBefore(nItems, rowFrom));
  const euclidean = metric === "euclidean";
  let p = 0;
  for (let i = rowFrom; i < rowTo; i++) {
    const oi = (i - rowFrom) * m;
    const si = squares[i - rowFrom];
    let j = i + 1;
    for (; j + 3 < nItems; j += 4) {
      const o0 = (j - rowFrom) * m;
      const o1 = o0 + m;
      const o2 = o1 + m;
      const o3 = o2 + m;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      if (euclidean) {
        for (let k = 0; k < m; k++) {
          const x = c[oi + k];
          let d = x - c[o0 + k];
          s0 += d * d;
          d = x - c[o1 + k];
          s1 += d * d;
          d = x - c[o2 + k];
          s2 += d * d;
          d = x - c[o3 + k];
          s3 += d * d;
        }
        out[p++] = Math.sqrt(s0);
        out[p++] = Math.sqrt(s1);
        out[p++] = Math.sqrt(s2);
        out[p++] = Math.sqrt(s3);
      } else {
        for (let k = 0; k < m; k++) {
          const x = c[oi + k];
          s0 += x * c[o0 + k];
          s1 += x * c[o1 + k];
          s2 += x * c[o2 + k];
          s3 += x * c[o3 + k];
        }
        const base = j - rowFrom;
        out[p++] = distanceOfDot(metric, s0, si, squares[base]);
        out[p++] = distanceOfDot(metric, s1, si, squares[base + 1]);
        out[p++] = distanceOfDot(metric, s2, si, squares[base + 2]);
        out[p++] = distanceOfDot(metric, s3, si, squares[base + 3]);
      }
    }
    for (; j < nItems; j++) {
      const oj = (j - rowFrom) * m;
      let s = 0;
      if (euclidean) {
        for (let k = 0; k < m; k++) {
          const d = c[oi + k] - c[oj + k];
          s += d * d;
        }
        out[p++] = Math.sqrt(s);
      } else {
        for (let k = 0; k < m; k++) s += c[oi + k] * c[oj + k];
        out[p++] = distanceOfDot(metric, s, si, squares[j - rowFrom]);
      }
    }
  }
  return out;
}
function agglomerate(blocks, ranges, n, linkage) {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new RangeError("Agglomeration needs at least two items");
  }
  if (!LINKAGE_METHODS.includes(linkage)) {
    throw new RangeError(`Unknown linkage method: ${String(linkage)}`);
  }
  if (!Array.isArray(blocks) || !Array.isArray(ranges) || blocks.length !== ranges.length) {
    throw new TypeError("Agglomeration needs one distance block per row range");
  }
  const rows = new Array(n);
  const base = new Float64Array(n);
  let expectedFrom = 0;
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b];
    const range = ranges[b];
    if (!(block instanceof Float64Array) || !Array.isArray(range) || range.length !== 2) {
      throw new TypeError("Agglomeration blocks must be Float64Array with [rowFrom, rowTo) ranges");
    }
    const [from, to] = range;
    if (from !== expectedFrom || !(to > from) || to > n - 1) {
      throw new RangeError("Agglomeration row ranges must be contiguous from the first item");
    }
    if (block.length !== pairsBefore(n, to) - pairsBefore(n, from)) {
      throw new RangeError("Agglomeration block length does not match its row range");
    }
    const offset = pairsBefore(n, from);
    for (let k = from; k < to; k++) {
      rows[k] = block;
      base[k] = pairsBefore(n, k) - offset - k - 1;
    }
    expectedFrom = to;
  }
  if (expectedFrom !== n - 1) {
    throw new RangeError("Agglomeration row ranges must cover every item that owns pairs");
  }
  for (const block of blocks) {
    for (let index = 0; index < block.length; index++) {
      if (!Number.isFinite(block[index])) {
        throw new TypeError("Agglomeration distances must be finite");
      }
    }
  }
  const active = new Uint8Array(n).fill(1);
  const size = new Float64Array(n).fill(1);
  const node = new Int32Array(n);
  for (let k = 0; k < n; k++) node[k] = k;
  const nearest = new Int32Array(n).fill(-1);
  const nearestDistance = new Float64Array(n).fill(Infinity);
  const rescan = (k) => {
    const row = rows[k];
    const b = base[k];
    let best = -1;
    let bestDistance = Infinity;
    for (let m = k + 1; m < n; m++) {
      const d = row[b + m];
      if (d < bestDistance) {
        bestDistance = d;
        best = m;
      }
    }
    nearest[k] = best;
    nearestDistance[k] = bestDistance;
  };
  for (let k = 0; k < n - 1; k++) rescan(k);
  const average = linkage === "average";
  const single = linkage === "single";
  const left = new Int32Array(n - 1);
  const right = new Int32Array(n - 1);
  const height = new Float64Array(n - 1);
  for (let step = 0; step < n - 1; step++) {
    let i = -1;
    let best = Infinity;
    for (let k = 0; k < n; k++) {
      const d = nearestDistance[k];
      if (d < best) {
        best = d;
        i = k;
      }
    }
    if (i < 0) {
      throw new Error("Agglomeration found no pair to merge");
    }
    const j = nearest[i];
    left[step] = node[i];
    right[step] = node[j];
    height[step] = best;
    const sizeI = size[i];
    const sizeJ = size[j];
    const merged = sizeI + sizeJ;
    active[j] = 0;
    nearest[j] = -1;
    nearestDistance[j] = Infinity;
    const rowI = rows[i];
    const baseI = base[i];
    const rowJ = rows[j];
    const baseJ = base[j];
    for (let k = 0; k < i; k++) {
      if (!active[k]) continue;
      const row = rows[k];
      const a = base[k] + i;
      const bj = base[k] + j;
      const x = row[a];
      const y = row[bj];
      const d = average ? (x * sizeI + y * sizeJ) / merged : single ? x < y ? x : y : x > y ? x : y;
      row[a] = d;
      row[bj] = Infinity;
      const neighbour = nearest[k];
      if (neighbour === i || neighbour === j) {
        rescan(k);
      } else if (d < nearestDistance[k] || d === nearestDistance[k] && i < neighbour) {
        nearest[k] = i;
        nearestDistance[k] = d;
      }
    }
    for (let k = i + 1; k < j; k++) {
      if (!active[k]) continue;
      const a = baseI + k;
      const bj = base[k] + j;
      const x = rowI[a];
      const y = rows[k][bj];
      rowI[a] = average ? (x * sizeI + y * sizeJ) / merged : single ? x < y ? x : y : x > y ? x : y;
      rows[k][bj] = Infinity;
      if (nearest[k] === j) rescan(k);
    }
    rowI[baseI + j] = Infinity;
    for (let k = j + 1; k < n; k++) {
      if (!active[k]) continue;
      const a = baseI + k;
      const x = rowI[a];
      const y = rowJ[baseJ + k];
      rowI[a] = average ? (x * sizeI + y * sizeJ) / merged : single ? x < y ? x : y : x > y ? x : y;
    }
    size[i] = merged;
    node[i] = n + step;
    if (i < n - 1) rescan(i);
  }
  return { left, right, height };
}
function dendrogramLeafOrder(left, right, n) {
  const order = new Int32Array(n);
  if (n === 1) return order;
  let position = 0;
  const stack = [2 * n - 2];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id < n) {
      order[position++] = id;
    } else {
      stack.push(right[id - n], left[id - n]);
    }
  }
  if (position !== n) {
    throw new Error("Dendrogram leaf order is not a permutation of the leaves");
  }
  return order;
}

// assets/js/app/analysis/operations/csv-export.js
function toCSVCell(value) {
  if (value === null || value === void 0) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  return csvText(String(value));
}
function csvText(text) {
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
var BATCH_CHARACTERS = 1 << 20;
var CsvBlobWriter = class {
  constructor() {
    this._encoder = new TextEncoder();
    this._parts = [];
    this._pending = [];
    this._pendingCharacters = 0;
  }
  line(text) {
    this._pending.push(text);
    this._pendingCharacters += text.length + 1;
    if (this._pendingCharacters >= BATCH_CHARACTERS) this._flush();
  }
  _flush() {
    if (this._pending.length === 0) return;
    const text = (this._parts.length === 0 ? "" : "\n") + this._pending.join("\n");
    this._parts.push(this._encoder.encode(text));
    this._pending = [];
    this._pendingCharacters = 0;
  }
  blob() {
    this._flush();
    return new Blob(this._parts, { type: "text/csv" });
  }
};
function pageValueReader(page) {
  const { values, categories = null, missingCode = null } = page;
  if (categories === null) return (i) => values[i];
  return (i) => {
    const code = values[i];
    return code === missingCode ? null : categories[code];
  };
}
function requirePages(pages) {
  if (!Array.isArray(pages)) {
    throw new TypeError("CSV export pages must be an array");
  }
  for (const page of pages) {
    if (page === null || typeof page !== "object" || typeof page.pageName !== "string" || !page.values || !Number.isSafeInteger(page.values.length)) {
      throw new TypeError("Each CSV export page needs a name and values");
    }
    if (page.categories !== void 0 && page.categories !== null && !Array.isArray(page.categories)) {
      throw new TypeError("CSV export page categories must be an array of labels");
    }
  }
}
function perCellCSVRows(layout, pages) {
  requirePages(pages);
  const writer = new CsvBlobWriter();
  if (layout === "page-data") {
    for (const page of pages) {
      const pageName = toCSVCell(page.pageName);
      const valueAt = pageValueReader(page);
      const cells = page.cellIndices ?? null;
      const firstRow = page.firstRow ?? 0;
      for (let i = 0; i < page.values.length; i++) {
        const cell = cells?.[i] ?? firstRow + i;
        writer.line(`${pageName},${toCSVCell(cell)},${toCSVCell(valueAt(i))}`);
      }
    }
  } else if (layout === "signature-scores") {
    for (const page of pages) {
      const prefix = `${toCSVCell(page.pageName)},${toCSVCell(page.setName ?? "")}`;
      const { values } = page;
      const cells = page.cellIndices ?? null;
      const firstRow = page.firstRow ?? 0;
      for (let i = 0; i < values.length; i++) {
        const value = values[i];
        if (!Number.isFinite(value)) continue;
        const cell = cells?.[i] ?? firstRow + i;
        writer.line(`${prefix},${toCSVCell(cell)},${String(value)}`);
      }
    }
  } else {
    throw new RangeError(`Unknown CSV export layout: ${String(layout)}`);
  }
  return writer.blob();
}
function geneNameColumns(genes, ids) {
  if (ids.length !== genes.length) throw new RangeError("Every gene of an analysis table needs its identifier");
  const symbols = ids.some((id, i) => String(id) !== String(genes[i]));
  return {
    header: symbols ? "names,symbols" : "names",
    cells: (index) => symbols ? `${toCSVCell(ids[index])},${toCSVCell(genes[index])}` : toCSVCell(ids[index])
  };
}
function markerStatisticsCSV(markers) {
  const { genes, ids, groups, scores, logfoldchanges, pvals, pvalsAdj, pctIn, pctRef, auroc } = markers;
  const writer = new CsvBlobWriter();
  const columns = geneNameColumns(genes, ids);
  writer.line(`group,${columns.header},scores,logfoldchanges,pvals,pvals_adj,pct_nz_group,pct_nz_reference,auroc,small_group,tested`);
  const names = genes.map((_, i) => columns.cells(i));
  groups.forEach((group, g) => {
    const groupCell = toCSVCell(group.name);
    const small = group.small ? "true" : "false";
    const tested = group.tested ? "true" : "false";
    for (let i = 0; i < genes.length; i++) {
      writer.line([
        groupCell,
        names[i],
        toCSVCell(scores[g][i]),
        toCSVCell(logfoldchanges[g][i]),
        toCSVCell(pvals[g][i]),
        toCSVCell(pvalsAdj[g][i]),
        toCSVCell(pctIn[g][i] / 100),
        toCSVCell(pctRef[g][i] / 100),
        toCSVCell(auroc[g][i]),
        small,
        tested
      ].join(","));
    }
  });
  return writer.blob();
}

// assets/js/numerics/det-math.js
var WORD = new Float64Array(1);
var HALVES = new Uint32Array(WORD.buffer);
var HIGH = new Uint8Array(new Float64Array([1]).buffer)[7] === 63 ? 1 : 0;
var LOW = 1 - HIGH;
function highWord(x) {
  WORD[0] = x;
  return HALVES[HIGH] | 0;
}
function lowWord(x) {
  WORD[0] = x;
  return HALVES[LOW];
}
function withHighWord(x, high) {
  WORD[0] = x;
  HALVES[HIGH] = high;
  return WORD[0];
}
function fromWords(high, low) {
  HALVES[HIGH] = high;
  HALVES[LOW] = low;
  return WORD[0];
}
var LN2_HI = 0.6931471803691238;
var LN2_LO = 19082149292705877e-26;
var INV_LN2 = 1.4426950408889634;
var TWO_54 = 18014398509481984;
var EXP_OVERFLOW = 709.782712893384;
var EXP_UNDERFLOW = -745.1332191019411;
var TWO_M1000 = 9332636185032189e-317;
var TWO_1023 = 898846567431158e293;
var P1 = 0.16666666666666602;
var P2 = -0.0027777777777015593;
var P3 = 6613756321437934e-20;
var P4 = -16533902205465252e-22;
var P5 = 41381367970572385e-24;
function exp(x) {
  let hx = highWord(x);
  const negative = hx >>> 31 & 1;
  hx &= 2147483647;
  let k = 0;
  let hi = 0;
  let lo = 0;
  if (hx >= 1082535490) {
    if (hx >= 2146435072) {
      if ((hx & 1048575 | lowWord(x)) !== 0) return x + x;
      return negative === 0 ? x : 0;
    }
    if (x > EXP_OVERFLOW) return Infinity;
    if (x < EXP_UNDERFLOW) return 0;
  }
  if (hx > 1071001154) {
    if (hx < 1072734898) {
      hi = negative === 0 ? x - LN2_HI : x + LN2_HI;
      lo = negative === 0 ? LN2_LO : -LN2_LO;
      k = 1 - negative - negative;
    } else {
      k = Math.trunc(INV_LN2 * x + (negative === 0 ? 0.5 : -0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
  } else if (hx < 1043333120) {
    return 1 + x;
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - (x * c / (c - 2) - x);
  const y = 1 - (lo - x * c / (2 - c) - hi);
  if (k >= -1021) {
    if (k === 1024) return y * 2 * TWO_1023;
    return y * fromWords(1023 + k << 20, 0);
  }
  return y * fromWords(1023 + (k + 1e3) << 20, 0) * TWO_M1000;
}
var LG1 = 0.6666666666666735;
var LG2 = 0.3999999999940942;
var LG3 = 0.2857142874366239;
var LG4 = 0.22222198432149784;
var LG5 = 0.1818357216161805;
var LG6 = 0.15313837699209373;
var LG7 = 0.14798198605116586;
function log(x) {
  let hx = highWord(x);
  let k = 0;
  if (hx < 1048576) {
    if ((hx & 2147483647 | lowWord(x)) === 0) return -Infinity;
    if (hx < 0) return NaN;
    k -= 54;
    x *= TWO_54;
    hx = highWord(x);
  }
  if (hx >= 2146435072) return x + x;
  k += (hx >> 20) - 1023;
  hx &= 1048575;
  let i = hx + 614244 & 1048576;
  x = withHighWord(x, hx | i ^ 1072693248);
  k += i >> 20;
  const f = x - 1;
  if ((1048575 & 2 + hx) < 3) {
    if (f === 0) {
      if (k === 0) return 0;
      return k * LN2_HI + k * LN2_LO;
    }
    const R2 = f * f * (0.5 - 0.3333333333333333 * f);
    if (k === 0) return f - R2;
    return k * LN2_HI - (R2 - k * LN2_LO - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  i = hx - 398458;
  const w = z * z;
  const j = 440401 - hx;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  i |= j;
  const R = t2 + t1;
  if (i > 0) {
    const hfsq = 0.5 * f * f;
    if (k === 0) return f - (hfsq - s * (hfsq + R));
    return k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
  }
  if (k === 0) return f - s * (f - R);
  return k * LN2_HI - (s * (f - R) - k * LN2_LO - f);
}
function log1p(x) {
  const hx = highWord(x);
  const ax = hx & 2147483647;
  let k = 1;
  let f = 0;
  let hu = 0;
  let c = 0;
  if (hx < 1071284858) {
    if (ax >= 1072693248) {
      if (x === -1) return -Infinity;
      return NaN;
    }
    if (ax < 1042284544) {
      if (ax < 1016070144) return x;
      return x - x * x * 0.5;
    }
    if (hx > 0 || hx <= (3218259652 | 0)) {
      k = 0;
      f = x;
      hu = 1;
    }
  }
  if (hx >= 2146435072) return x + x;
  if (k !== 0) {
    let u;
    if (hx < 1128267776) {
      u = 1 + x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      c = k > 0 ? 1 - (u - x) : x - (u - 1);
      c /= u;
    } else {
      u = x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      c = 0;
    }
    hu &= 1048575;
    if (hu < 434334) {
      u = withHighWord(u, hu | 1072693248);
    } else {
      k += 1;
      u = withHighWord(u, hu | 1071644672);
      hu = 1048576 - hu >> 2;
    }
    f = u - 1;
  }
  const hfsq = 0.5 * f * f;
  if (hu === 0) {
    if (f === 0) {
      if (k === 0) return 0;
      c += k * LN2_LO;
      return k * LN2_HI + c;
    }
    const R2 = hfsq * (1 - 0.6666666666666666 * f);
    if (k === 0) return f - R2;
    return k * LN2_HI - (R2 - (k * LN2_LO + c) - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  const R = z * (LG1 + z * (LG2 + z * (LG3 + z * (LG4 + z * (LG5 + z * (LG6 + z * LG7))))));
  if (k === 0) return f - (hfsq - s * (hfsq + R));
  return k * LN2_HI - (hfsq - (s * (hfsq + R) + (k * LN2_LO + c)) - f);
}
var LOG_STEPS = 128;
var EXP_STEPS = 64;
var POW_TABLE = Object.freeze((() => {
  const TWO_POW3 = new Float64Array(2048);
  for (let q = -1024; q <= 1023; q++) {
    TWO_POW3[1024 + q] = q >= -1022 ? fromWords(q + 1023 << 20, 0) : fromWords(524288 >> -1023 - q, 0);
  }
  const INV_C3 = new Float64Array(LOG_STEPS);
  const LOG_INV_C3 = new Float64Array(LOG_STEPS);
  for (let j = 0; j < LOG_STEPS; j++) {
    INV_C3[j] = 1 / (1 + (j + 0.5) / LOG_STEPS);
    LOG_INV_C3[j] = log(INV_C3[j]);
  }
  const LN2_64_HI3 = LN2_HI / EXP_STEPS;
  const LN2_64_LO3 = LN2_LO / EXP_STEPS;
  const EXP_PART3 = new Float64Array(EXP_STEPS);
  for (let i = 0; i < EXP_STEPS; i++) EXP_PART3[i] = exp(i * LN2_64_HI3 + i * LN2_64_LO3);
  return { TWO_POW: TWO_POW3, INV_C: INV_C3, LOG_INV_C: LOG_INV_C3, EXP_PART: EXP_PART3, LN2_HI, LN2_LO, LN2_64_HI: LN2_64_HI3, LN2_64_LO: LN2_64_LO3, INV_LN2_64: EXP_STEPS * INV_LN2 };
})());
var { TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_64_HI, LN2_64_LO, INV_LN2_64 } = POW_TABLE;

// assets/js/formats/io/byte-order.js
var HOST_LITTLE_ENDIAN = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;

// assets/js/formats/zip/crc32.js
var TABLES = (() => {
  const tables = new Uint32Array(16 * 256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    tables[n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) {
    let c = tables[n];
    for (let t = 1; t < 16; t++) {
      c = tables[c & 255] ^ c >>> 8;
      tables[t * 256 + n] = c >>> 0;
    }
  }
  return tables;
})();

// assets/js/formats/io/read-witness.js
var WITNESS_BYTES = 64 * 1024;

// assets/js/utils/listener-set.js
function reportListenerFailure(name, error) {
  console.error(`[cellucid] A listener of ${name} failed:`, error);
}
function createListenerSet(name) {
  if (typeof name !== "string" || name.trim() === "") throw new TypeError("A listener set has a name.");
  const listeners = /* @__PURE__ */ new Map();
  function tell(isCurrent, args) {
    if (listeners.size === 0) return true;
    for (const [listener, subscription] of [...listeners]) {
      if (listeners.get(listener) !== subscription) continue;
      try {
        listener(...args);
      } catch (error) {
        reportListenerFailure(name, error);
      }
      if (isCurrent !== null && !isCurrent()) return false;
    }
    return true;
  }
  return Object.freeze({
    add(listener) {
      if (typeof listener !== "function") throw new TypeError(`A listener of ${name} is a function.`);
      let subscription = listeners.get(listener);
      if (subscription === void 0) {
        subscription = {};
        listeners.set(listener, subscription);
      }
      const own = subscription;
      return () => {
        if (listeners.get(listener) === own) listeners.delete(listener);
      };
    },
    delete(listener) {
      return listeners.delete(listener);
    },
    notify(...args) {
      tell(null, args);
    },
    notifyWhile(isCurrent, ...args) {
      if (typeof isCurrent !== "function") throw new TypeError(`What keeps a notice of ${name} current is a function.`);
      return tell(isCurrent, args) && isCurrent();
    },
    clear() {
      listeners.clear();
    },
    get size() {
      return listeners.size;
    }
  });
}

// assets/js/utils/abort.js
var CANCEL_KINDS = Object.freeze(["user", "superseded", "closed", "released", "page-left"]);
var KINDS = new Set(CANCEL_KINDS);
function cancelled(kind, words, cause = void 0) {
  if (!KINDS.has(kind)) throw new RangeError(`Unknown cancellation kind '${String(kind)}'.`);
  if (typeof words !== "string" || words.length === 0) throw new TypeError("A cancellation says what stopped.");
  const error = new DOMException(words, "AbortError");
  Object.defineProperty(error, "kind", { value: kind, enumerable: true, configurable: true });
  if (cause !== void 0) Object.defineProperty(error, "cause", { value: cause, configurable: true, writable: true });
  return error;
}
function isCancellation(error) {
  return error?.name === "AbortError";
}
function cancellationKind(error) {
  if (!isCancellation(error)) return null;
  return KINDS.has(error.kind) ? error.kind : "user";
}
function abortReason(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error || typeof reason?.name === "string" && typeof reason?.message === "string") return reason;
  return cancelled("user", "The work was canceled.", reason);
}
function throwIfAborted(signal) {
  if (signal?.aborted) throw abortReason(signal);
}
var SIGNAL_ABORTED = typeof AbortSignal === "function" ? Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get ?? null : null;
var registries = /* @__PURE__ */ new WeakMap();
var NOTHING = () => {
};
function onAbort(signal, callback) {
  if (signal === null || signal === void 0) return NOTHING;
  if (signal.aborted) {
    callback();
    return NOTHING;
  }
  let registry = registries.get(signal);
  if (registry === void 0) {
    const entries = /* @__PURE__ */ new Set();
    const fire = () => {
      if (registries.get(signal) === registry) registries.delete(signal);
      for (const entry2 of [...entries]) {
        try {
          entry2.callback();
        } catch (error) {
          reportListenerFailure("a signal aborting", error);
        }
      }
      entries.clear();
    };
    registry = { entries, fire };
    registries.set(signal, registry);
    signal.addEventListener("abort", fire, { once: true });
  }
  const entry = { callback };
  const owner = registry;
  owner.entries.add(entry);
  return () => {
    if (!owner.entries.delete(entry) || owner.entries.size > 0) return;
    if (registries.get(signal) === owner) registries.delete(signal);
    signal.removeEventListener("abort", owner.fire);
  };
}

// assets/js/utils/byte-text.js
var HEX = Array.from({ length: 256 }, (_unused, byte) => byte.toString(16).padStart(2, "0"));

// assets/js/utils/sha256.js
var ROUND_CONSTANTS = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var INITIAL_STATE = new Uint32Array([
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
]);

// assets/js/workers/worker-script.js
var THIS_MACHINE_HOSTS = Object.freeze(["localhost", "127.0.0.1", "[::1]"]);
var THIS_MACHINE = new Set(THIS_MACHINE_HOSTS);
var failureListeners = createListenerSet("a worker's script failing");
var handed = /* @__PURE__ */ new Map();
var HANDED_MARK = "#handed=";
function handToWorkers(key, read) {
  if (typeof key !== "string" || key === "") throw new TypeError("What is handed to workers has a key.");
  if (typeof read !== "function") throw new TypeError("What is handed to workers is read when one starts: a function.");
  handed.set(key, read);
}
function handedByStarter(key, scope = globalThis) {
  const Scope = scope.DedicatedWorkerGlobalScope;
  if (typeof Scope !== "function" || !(scope instanceof Scope)) return void 0;
  const fragment = scope.location?.hash;
  if (typeof fragment !== "string" || !fragment.startsWith(HANDED_MARK)) return void 0;
  const record = JSON.parse(decodeURIComponent(fragment.slice(HANDED_MARK.length)));
  return Object.hasOwn(record, key) ? record[key] : void 0;
}

// assets/js/utils/machine.js
var finite = (value) => typeof value === "number" && Number.isFinite(value);
var positive = (value) => finite(value) && value > 0;
var notNegative = (value) => finite(value) && value >= 0;
var INDEX_PASS_KINDS = Object.freeze(["index", "view", "placeWhole", "placeOwn"]);
var MEASURES = Object.freeze({
  link: Object.freeze({
    holds: (value) => value !== null && typeof value === "object" && Object.keys(value).every((key) => key === "latencyMs" || key === "bytesPerMs") && notNegative(value.latencyMs) && positive(value.bytesPerMs),
    is: "{latencyMs, bytesPerMs}: a round trip of 0 or more milliseconds and a rate above 0 bytes a millisecond"
  }),
  decodeBytesPerMs: Object.freeze({ holds: positive, is: "a number of bytes a millisecond above 0" }),
  orderMadeMs: Object.freeze({ holds: notNegative, is: "0 or more milliseconds" }),
  keptReadBytesPerMs: Object.freeze({ holds: (value) => value === null || positive(value), is: "a number of bytes a millisecond above 0, or null" }),
  indexPassMs: Object.freeze({
    holds: (value) => value === null || typeof value === "object" && Object.keys(value).every((key) => INDEX_PASS_KINDS.includes(key) && positive(value[key])),
    is: `null, or milliseconds an entry above 0 under any of ${INDEX_PASS_KINDS.join(", ")}`
  }),
  shownCellMs: Object.freeze({ holds: (value) => value === null || notNegative(value), is: "0 or more milliseconds a cell, or null" }),
  gangWorkers: Object.freeze({ holds: (value) => value === null || Number.isInteger(value) && value >= 1, is: "a whole number of workers, 1 or more, or null" }),
  kernelNs: Object.freeze({
    holds: (value) => value === null || typeof value === "object" && Object.values(value).every(positive),
    is: "null, or nanoseconds above 0 by program, phase and workers"
  }),
  cores: Object.freeze({ holds: (value) => Number.isInteger(value) && value >= 1, is: "a whole number of cores, 1 or more" })
});
var MACHINE_MEASURES = Object.freeze(Object.keys(MEASURES));
var HANDED_KEY = "machine";
function checked(measures) {
  if (measures === null || measures === void 0) return null;
  if (typeof measures !== "object" || Array.isArray(measures)) throw new TypeError("A held machine is an object of measures, or null.");
  const held2 = {};
  for (const [name, value] of Object.entries(measures)) {
    const measure = MEASURES[name];
    if (measure === void 0) throw new TypeError(`Unknown machine measure "${name}" (the measures: ${MACHINE_MEASURES.join(", ")}).`);
    if (!measure.holds(value)) throw new RangeError(`A held ${name} is ${measure.is} (got ${JSON.stringify(value) ?? String(value)}).`);
    held2[name] = value !== null && typeof value === "object" ? Object.freeze({ ...value }) : value;
  }
  return Object.keys(held2).length === 0 ? null : Object.freeze(held2);
}
var holds = checked(handedByStarter(HANDED_KEY) ?? null);
handToWorkers(HANDED_KEY, () => holds ?? void 0);

// assets/js/formats/io/link.js
var READ_AHEAD_BYTES_PER_MS = 64 * 1e3;
var MIN_STALL_TIMEOUT_MS = 1e3;

// assets/js/utils/loopback.js
function bareHost(hostname) {
  return String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
}
function isSecureContextLoopbackHost(hostname) {
  const host = bareHost(hostname);
  return host === "localhost" || host.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(host) || host === "::1";
}
function isLoopbackHostname(hostname) {
  return isSecureContextLoopbackHost(hostname) || bareHost(hostname) === "0.0.0.0";
}
function isLoopbackUrl(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  return (url.protocol === "http:" || url.protocol === "https:") && isLoopbackHostname(url.hostname);
}

// assets/js/formats/io/hosts.js
var DELIVERY_TOLD_EVERY_MS = MIN_STALL_TIMEOUT_MS / 2;
var MAX_QUIET_MS = 6e4;
var PACE_WINDOW_MS = 6e4;
var PACE_RELAX_ANSWERS = 6;
var PACE_LEAST_MS = 1;
var RESET_RESOLUTION_MS = 1e3;
var EPOCH_SECONDS_FROM = 1e9;
var HostNotAnswering = class extends Error {
  /** @param {string} host */
  constructor(host) {
    super(`${host} gave no answer to the requests before this one; it was not sent.`);
    this.name = "HostNotAnswering";
    this.host = host;
  }
};
var HOSTS_CHANNEL = "cellucid-hosts";
function addressOf(url) {
  const at = String(url).indexOf("#");
  return at === -1 ? String(url) : String(url).slice(0, at);
}
function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
function siteOf(origin) {
  const name = new URL(origin).hostname;
  if (/^[\d.]+$/.test(name) || name.includes(":")) return name;
  return name.split(".").slice(-2).join(".");
}
function count(value) {
  if (typeof value !== "string" || !/^\s*\d+\s*$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}
function structuredItems(value) {
  if (typeof value !== "string" || value.trim() === "") return [];
  return value.split(",").map((item) => {
    const parameters = {};
    for (const match of item.matchAll(/;\s*([a-z][a-z0-9_-]*)\s*=\s*(\d+)/gi)) parameters[match[1].toLowerCase()] = Number(match[2]);
    return parameters;
  });
}
function budgetOf(headers, epochNow = Date.now()) {
  const get = (name) => headers?.get?.(name) ?? null;
  let limit = count(get("X-RateLimit-Limit")) ?? count(get("RateLimit-Limit"));
  let remaining = count(get("X-RateLimit-Remaining")) ?? count(get("RateLimit-Remaining"));
  let resetInMs = null;
  const legacyReset = count(get("X-RateLimit-Reset"));
  if (legacyReset !== null) {
    resetInMs = legacyReset >= EPOCH_SECONDS_FROM ? Math.max(0, legacyReset * 1e3 - epochNow) : legacyReset * 1e3;
  } else {
    const reset = count(get("RateLimit-Reset"));
    if (reset !== null) resetInMs = reset * 1e3;
  }
  if (remaining === null) {
    const items = structuredItems(get("RateLimit")).filter((item) => Number.isSafeInteger(item.r));
    if (items.length > 0) {
      const tightest = items.reduce((left, right) => right.r < left.r ? right : left);
      remaining = tightest.r;
      if (Number.isSafeInteger(tightest.t)) resetInMs = tightest.t * 1e3;
      const policies = structuredItems(get("RateLimit-Policy")).filter((item) => Number.isSafeInteger(item.q));
      if (limit === null && policies.length > 0) limit = Math.min(...policies.map((item) => item.q));
    }
  }
  if (limit === null && remaining === null && resetInMs === null) return null;
  return { limit, remaining, resetInMs };
}
function createHostBook({
  now = () => performance.now(),
  after = (ms, callback) => {
    const timer = setTimeout(callback, ms);
    return () => clearTimeout(timer);
  },
  epoch = () => Date.now(),
  channel: channel2 = null,
  online = () => globalThis.navigator?.onLine !== false
} = {}) {
  const hosts = /* @__PURE__ */ new Map();
  const lostAt = /* @__PURE__ */ new Map();
  let answeredAt = -Infinity;
  const paceWatchers = createListenerSet("a host's pace");
  function hostOf(origin) {
    let host = hosts.get(origin);
    if (host === void 0) {
      host = {
        origin,
        answeredMs: null,
        deliveries: 0,
        toldAt: -Infinity,
        limit: null,
        remaining: null,
        resetAt: null,
        windowAsked: false,
        holdUntil: -Infinity,
        // The window a budget is counted over, as far as it is known (the
        // longest reset stated with a window's whole count), and whether a
        // request has waited for the budget (`requestCostMs`).
        windowMs: null,
        bound: false,
        // What each address of the host lost (`lose`), by address: an
        // address it answers again is forgotten.
        losses: /* @__PURE__ */ new Map(),
        inFlight: 0,
        cap: Infinity,
        capCeiling: Infinity,
        queue: [],
        wake: null,
        wakeAt: Infinity,
        // When each recent request was sent (the latest `PACE_WINDOW_MS`),
        // the least time between two requests the host was found to bear
        // (`learnPace`; 0: none known), and when the last one was sent.
        sentAt: [],
        answeredAt: [],
        paceMs: 0,
        lastSentAt: -Infinity,
        // The pace's life in this visit (the module doc): whether it is kept
        // across visits, holds (no longer relaxes), has relaxed since it was
        // learnt or seeded, and came from an earlier visit; the requests
        // answered in a row at it; how many times it changed (what tells a
        // newer change from an older one between realms); whether this realm
        // knows anything of it yet (a seed is taken only by one that does
        // not); and whether the host stated a limit a page can read.
        paceKept: false,
        paceHolds: false,
        paceRelaxed: false,
        paceEarlier: false,
        paceAnswers: 0,
        paceVersion: 0,
        paceKnown: false,
        statesLimit: false,
        // The quickest answer it gave (from its request sent to the answer):
        // no answer of it comes sooner, so a request lost sooner than half of
        // it never reached it (`lostOnThisSide`).
        fastestAnswerMs: Infinity
      };
      hosts.set(origin, host);
    }
    return host;
  }
  function tell(message) {
    if (channel2 === null) return;
    try {
      channel2.postMessage(message);
    } catch {
    }
  }
  function pacedUntil(host) {
    const at = now();
    if (at < host.holdUntil) return null;
    return host.paceMs > 0 && at < host.lastSentAt + host.paceMs ? host.lastSentAt + host.paceMs : null;
  }
  function nextFree(host) {
    const at = now();
    if (at < host.holdUntil) return host.holdUntil;
    const paced = pacedUntil(host);
    if (paced !== null) return paced;
    if (host.resetAt !== null && at >= host.resetAt) {
      host.remaining = host.limit === null ? null : 1;
      host.windowAsked = host.limit !== null;
      host.resetAt = null;
    }
    if (host.inFlight >= Math.floor(host.cap)) return Infinity;
    if (host.remaining !== null && host.remaining - host.inFlight <= 0) {
      if (host.inFlight > 0) return Infinity;
      if (host.resetAt !== null) return host.resetAt;
    }
    return at;
  }
  function pump(host) {
    host.wake?.();
    host.wake = null;
    host.wakeAt = Infinity;
    while (host.queue.length > 0) {
      const free = nextFree(host);
      if (free > now()) {
        if (Number.isFinite(free)) {
          host.wakeAt = free;
          host.wake = after(free - now(), () => {
            host.wake = null;
            pump(host);
          });
        }
        const paced = free === pacedUntil(host);
        if (!paced) for (const waiter2 of host.queue) waiter2.waiting(free);
        if (host.remaining !== null && host.remaining - host.inFlight <= 0) host.bound = true;
        return;
      }
      const waiter = host.queue.shift();
      waiter.admitted();
    }
  }
  function learnBudget(host, said, { limiting = false, waitMs = null } = {}) {
    const at = now();
    if (host.windowAsked && (said === null || said.remaining === null)) {
      host.windowAsked = false;
      host.remaining = host.limit;
    }
    if (said !== null && (said.limit !== null || said.remaining !== null) || limiting || waitMs !== null && waitMs > 0) host.statesLimit = true;
    if (said !== null) {
      if (said.limit !== null) host.limit = said.limit;
      if (said.remaining !== null) {
        const resetAt = said.resetInMs === null ? null : at + said.resetInMs;
        const sameWindow = !host.windowAsked && host.remaining !== null && (resetAt === null || host.resetAt === null || resetAt <= host.resetAt + RESET_RESOLUTION_MS);
        host.windowAsked = false;
        if (sameWindow) {
          host.remaining = Math.min(host.remaining, said.remaining);
          if (resetAt !== null) host.resetAt = host.resetAt === null ? resetAt : Math.max(host.resetAt, resetAt);
        } else {
          host.remaining = said.remaining;
          host.resetAt = resetAt;
          if (said.resetInMs !== null && said.resetInMs > 0) host.windowMs = Math.max(host.windowMs ?? 0, said.resetInMs);
        }
      }
    }
    if (waitMs !== null && waitMs > 0) host.holdUntil = Math.max(host.holdUntil, at + waitMs);
    if (limiting && said?.remaining === 0 && said.resetInMs !== null && said.resetInMs < RESET_RESOLUTION_MS) {
      host.holdUntil = Math.max(host.holdUntil, at + RESET_RESOLUTION_MS);
    }
    if (limiting) slowDown(host);
  }
  function lossesOf(host, address) {
    let loss = host.losses.get(address);
    if (loss === void 0) {
      loss = { streak: 0, round: 0, quietUntil: -Infinity };
      host.losses.set(address, loss);
    }
    return loss;
  }
  function lose(host, address, onThisSide = false) {
    const loss = lossesOf(host, address);
    loss.thisSide = loss.streak === 0 ? onThisSide : loss.thisSide || onThisSide;
    const offline = !online();
    loss.offline = loss.streak === 0 ? offline : loss.offline && offline;
    loss.round++;
    loss.streak++;
    if (loss.streak < 2) return;
    loss.quietUntil = now() + Math.min(MAX_QUIET_MS, MIN_STALL_TIMEOUT_MS * 2 ** (loss.streak - 2));
    if (loss.streak === 2 && host.deliveries > 0 && !loss.thisSide) learnPace(host);
    const refused = host.queue.filter((waiter) => waiter.address === address);
    host.queue = host.queue.filter((waiter) => waiter.address !== address);
    for (const waiter of refused) waiter.refused();
  }
  function lostOnThisSide(host, elapsedMs) {
    if (!online()) return true;
    return elapsedMs !== null && Number.isFinite(host.fastestAnswerMs) && elapsedMs < host.fastestAnswerMs / 2;
  }
  function sent(host) {
    const at = now();
    host.inFlight++;
    host.lastSentAt = at;
    host.sentAt.push(at);
    let old = 0;
    while (old < host.sentAt.length && host.sentAt[old] < at - PACE_WINDOW_MS) old++;
    if (old > 0) host.sentAt.splice(0, old);
  }
  function learnPace(host) {
    if (isLoopbackUrl(host.origin)) return;
    const at = now();
    const recent = host.sentAt.filter((time) => time >= at - PACE_WINDOW_MS).length;
    const answered = host.answeredAt.filter((time) => time >= at - PACE_WINDOW_MS).length;
    if (recent < 2 || answered * 2 <= recent) return;
    const refusedMs = PACE_WINDOW_MS / recent;
    const recurred = host.paceRelaxed || host.paceEarlier;
    host.paceKept = host.paceKept || recurred || host.statesLimit;
    host.paceHolds = host.paceHolds || recurred;
    host.paceRelaxed = false;
    setPace(host, Math.max(2 * refusedMs, 2 * host.paceMs), true);
  }
  function paceStateOf(host) {
    return {
      paceMs: host.paceMs,
      kept: host.paceKept,
      holds: host.paceHolds,
      relaxed: host.paceRelaxed,
      earlier: host.paceEarlier,
      version: host.paceVersion
    };
  }
  function setPace(host, paceMs, here, { forgotten = false, counting = false } = {}) {
    host.paceMs = paceMs;
    if (!counting) host.paceAnswers = 0;
    host.paceKnown = true;
    if (here) host.paceVersion++;
    const state = { ...paceStateOf(host), ...forgotten ? { forgotten: true } : {} };
    if (paceMs === 0) {
      host.paceKept = false;
      host.paceHolds = false;
      host.paceEarlier = false;
    }
    if (here) tell({ pace: { origin: host.origin, ...state } });
    paceWatchers.notify(host.origin, state);
    pump(host);
  }
  function paceAnswered(host, bears) {
    if (host.paceMs === 0 || host.paceHolds) return;
    if (!bears) {
      host.paceAnswers = 0;
      return;
    }
    for (const loss of host.losses.values()) if (loss.streak >= 2) return;
    host.paceAnswers++;
    if (host.paceAnswers < PACE_RELAX_ANSWERS) return;
    host.paceRelaxed = true;
    const paceMs = host.paceMs / 2;
    setPace(host, paceMs < PACE_LEAST_MS ? 0 : paceMs, true);
  }
  function adoptPace(host, told) {
    const paceMs = Number(told?.paceMs);
    if (!(paceMs >= 0) || !Number.isFinite(paceMs)) return;
    const version = Number.isSafeInteger(told.version) ? told.version : 0;
    const forgotten = told.forgotten === true;
    if (!forgotten && (version < host.paceVersion || version === host.paceVersion && !(paceMs > host.paceMs))) return;
    host.paceVersion = Math.max(host.paceVersion, version);
    host.paceKept = told.kept === true;
    host.paceHolds = told.holds === true;
    host.paceRelaxed = told.relaxed === true;
    host.paceEarlier = told.earlier === true;
    setPace(host, paceMs, false, { forgotten, counting: !forgotten && paceMs > 0 && paceMs < host.paceMs });
  }
  function slowDown(host) {
    host.capCeiling = Math.max(1, host.inFlight + 1);
    host.cap = Math.max(1, Math.floor((host.inFlight + 1) / 2));
  }
  function tellBudget(host) {
    const at = now();
    const wall = epoch();
    tell({
      budget: {
        origin: host.origin,
        limit: host.limit,
        remaining: host.remaining,
        resetEpoch: host.resetAt === null ? null : wall + (host.resetAt - at),
        holdEpoch: host.holdUntil > at ? wall + (host.holdUntil - at) : null
      }
    });
  }
  if (channel2 !== null) {
    channel2.onmessage = (event) => {
      const message = event?.data ?? {};
      const origin = message.delivered ?? message.budget?.origin ?? message.pace?.origin ?? null;
      if (typeof origin !== "string") return;
      const host = hostOf(origin);
      if (typeof message.delivered === "string") {
        host.deliveries++;
        return;
      }
      if (message.pace !== void 0) {
        adoptPace(host, message.pace);
        return;
      }
      const { limit, remaining, resetEpoch, holdEpoch } = message.budget;
      const wall = epoch();
      learnBudget(host, {
        limit: Number.isSafeInteger(limit) ? limit : null,
        remaining: Number.isSafeInteger(remaining) ? remaining : null,
        resetInMs: Number.isFinite(resetEpoch) ? Math.max(0, resetEpoch - wall) : null
      }, { waitMs: Number.isFinite(holdEpoch) ? holdEpoch - wall : null });
      pump(host);
    };
  }
  return Object.freeze({
    /** Remember that the host of `url` answered a request in `waitedMs`. */
    rememberAnswer(url, waitedMs) {
      const origin = originOf(url);
      if (origin === null || !(waitedMs >= 0)) return;
      hostOf(origin).answeredMs = waitedMs;
    },
    /** How long the host of `url` last took to answer here, or null. */
    rememberedAnswer(url) {
      const origin = originOf(url);
      return origin === null ? null : hosts.get(origin)?.answeredMs ?? null;
    },
    /** Something arrived from the host of `url` (an answer, or a piece of a body). */
    delivered(url) {
      const origin = originOf(url);
      if (origin === null) return;
      const host = hostOf(origin);
      host.deliveries++;
      host.deliveredUrl = String(url);
      const at = now();
      if (at - host.toldAt >= DELIVERY_TOLD_EVERY_MS) {
        host.toldAt = at;
        tell({ delivered: origin });
      }
    },
    /**
     * Whether the host of `url` answered this site so a page could read it
     * (a delivery of any realm of this site): a request to it that gets no
     * such answer now is not refused for CORS.
     */
    answeredBefore(url) {
      const origin = originOf(url);
      return origin !== null && (hosts.get(origin)?.deliveries ?? 0) > 0;
    },
    /**
     * The address of the host of `url` that last delivered to this realm, or
     * null: asked again, it tells a host that still serves this site (and
     * lets it read some of its files, not `url`) from one refusing it.
     */
    deliveredAddress(url) {
      const origin = originOf(url);
      return origin === null ? null : hosts.get(origin)?.deliveredUrl ?? null;
    },
    /**
     * Whether the connection on this side, not the host of `url`, is the
     * likely reason it gave no answer: at least two unrelated sites
     * (`siteOf`) that had answered this site before (so neither CORS nor a
     * mistyped name is why) lost a request within one maximum
     * retransmission timeout (`MAX_QUIET_MS`, RFC 6298 2.5: a request not
     * answered within it is lost by TCP's own measure), and no host has
     * answered since the earliest of those losses. One host's outage leaves
     * the others answering; a dropped connection silences every host at once.
     */
    connectionDown(url) {
      if (originOf(url) === null) return false;
      const at = now();
      const recent = [...lostAt.values()].filter((when) => at - when <= MAX_QUIET_MS);
      return recent.length >= 2 && answeredAt < Math.min(...recent);
    },
    /** Whether this computer says it is online (`navigator.onLine`; the book's `online`). */
    online() {
      return online();
    },
    /** How many deliveries of the host of `url` this realm knows of: a watch compares two counts. */
    deliveries(url) {
      const origin = originOf(url);
      return origin === null ? 0 : hosts.get(origin)?.deliveries ?? 0;
    },
    /**
     * Wait until the host of `url` may be sent one more request
     * (`signal` ends the wait), then count it as on its way. Answers what to
     * call once it is answered -- at once when the host may be asked now
     * (nothing waits, so a request goes out in the task that asked for it),
     * else a promise of it: `answered(response, {limiting,
     * waitMs, lost})` with the answer (null: none came), `limiting` when it
     * refused the request for the host's limit, `waitMs` the wait it named
     * for the whole host, `lost` when no answer a page may read came (not
     * a request canceled or ended as stalled). `onWait(info)` hears when the request waits
     * (`{host, untilMs}`, `untilMs` from now, null: until an answer) and
     * `onWait(null)` when it no longer does.
     *
     * `waits` false: a request whose answer is optional (GitHub's commit of a
     * file, without which it is read at its branch) is not held for the
     * budget: null when the host may not be asked now.
     *
     * `burst`: one of many requests to its address, sent without a person
     * asking each: `true`, a file's range reads, whose address is the URL;
     * a URL, the address the request is one of (a store folder's root, for
     * each of its objects). Its losses are counted by address, and while
     * the address is left unasked it fails unsent (`HostNotAnswering`). A
     * provider's request (a record, a file's details) is asked as the
     * person asked (`withRetries`: twice).
     *
     * @param {string} url
     * @param {{signal?: AbortSignal|null, onWait?: ((info: {host: string, untilMs: number|null, limit: number|null}|null) => void)|null,
     *   waits?: boolean, burst?: boolean|string}} [options]
     * @returns {Answered|Promise<Answered>|null}
     */
    admit(url, { signal = null, onWait = null, waits = true, burst = false } = {}) {
      const origin = originOf(url);
      if (signal?.aborted) return Promise.reject(abortReason(signal));
      if (origin === null) return () => {
      };
      const host = hostOf(origin);
      const address = addressOf(typeof burst === "string" ? burst : url);
      let round = null;
      let sentMs = null;
      let probe = false;
      const answered = (response, { limiting = false, waitMs = null, lost = false } = {}) => {
        host.inFlight = Math.max(0, host.inFlight - 1);
        const elapsedMs = sentMs === null ? null : now() - sentMs;
        if (probe) {
          const loss2 = host.losses.get(address);
          if (loss2 !== void 0) loss2.probing = false;
        }
        if (response === null && lost) {
          if (burst && round === (host.losses.get(address)?.round ?? 0)) lose(host, address, lostOnThisSide(host, elapsedMs));
          if (host.deliveries > 0) lostAt.set(siteOf(origin), now());
          host.paceAnswers = 0;
        } else if (response !== null) {
          answeredAt = now();
          lostAt.delete(siteOf(origin));
          host.losses.delete(address);
          if (elapsedMs !== null) host.fastestAnswerMs = Math.min(host.fastestAnswerMs, elapsedMs);
          const at = now();
          host.answeredAt.push(at);
          let old = 0;
          while (old < host.answeredAt.length && host.answeredAt[old] < at - PACE_WINDOW_MS) old++;
          if (old > 0) host.answeredAt.splice(0, old);
        }
        const said = response === null ? null : budgetOf(response.headers, epoch());
        if (response !== null && !limiting && host.cap !== Infinity) {
          host.cap += 1 / host.cap;
          if (host.cap >= host.capCeiling) {
            host.cap = Infinity;
            host.capCeiling = Infinity;
          }
        }
        learnBudget(host, said, { limiting, waitMs });
        if (said !== null || limiting || (waitMs ?? 0) > 0) tellBudget(host);
        if (response !== null) paceAnswered(host, !limiting && !(response.status >= 500));
        pump(host);
      };
      const loss = burst ? host.losses.get(address) : void 0;
      if (loss !== void 0 && loss.offline && online() && loss.quietUntil > now()) {
        loss.quietUntil = -Infinity;
        loss.probing = false;
      }
      if (loss !== void 0 && (now() < (loss.quietUntil ?? -Infinity) || loss.streak >= 2 && loss.probing === true)) {
        return waits ? Promise.reject(new HostNotAnswering(new URL(origin).host)) : null;
      }
      if (loss !== void 0 && loss.streak >= 2) {
        loss.probing = true;
        probe = true;
      }
      const free = nextFree(host);
      if (host.queue.length === 0 && free <= now()) {
        sent(host);
        sentMs = now();
        round = host.losses.get(address)?.round ?? 0;
        return answered;
      }
      if (!waits) return null;
      return new Promise((resolve, reject) => {
        let told = false;
        const waiter = {
          admitted: () => {
            stopWaiting();
            if (told) onWait?.(null);
            sent(host);
            sentMs = now();
            round = host.losses.get(address)?.round ?? 0;
            resolve(answered);
          },
          address: burst ? address : null,
          refused: () => {
            stopWaiting();
            if (told) onWait?.(null);
            reject(new HostNotAnswering(new URL(origin).host));
          },
          waiting: (untilAt) => {
            if (told) return;
            told = true;
            onWait?.({ host: new URL(origin).host, untilMs: Number.isFinite(untilAt) ? Math.max(0, untilAt - now()) : null, limit: host.limit });
          }
        };
        host.queue.push(waiter);
        const stopWaiting = onAbort(signal, () => {
          const at = host.queue.indexOf(waiter);
          if (at >= 0) host.queue.splice(at, 1);
          if (told) onWait?.(null);
          reject(abortReason(signal));
        });
        pump(host);
      });
    },
    /**
     * What one more request to the host of `url` costs in time, as its
     * request budget prices it: 0 while the host has stated no budget (or
     * no window). Otherwise the budget's interval, its window over its limit
     * (Zenodo: 60 s / 133, 0.45 s; the window learned from the longest reset
     * stated whole), in the share of this window already spent: a request
     * is nearly free while most of the window remains, so early reads stay
     * exact, and costs the whole interval once nothing remains for what is
     * asked, or once a request has waited for the budget. Readers price a
     * request at no less (`link.js` `requestCostMs`, which `requestMs` and the
     * byte reader's `planMergeGap` read): as the budget runs down
     * they read through larger gaps, so an opening fits the window in fewer,
     * larger requests instead of waiting for the next one.
     */
    requestCostMs(url) {
      const origin = originOf(url);
      const host = origin === null ? void 0 : hosts.get(origin);
      if (host === void 0) return 0;
      if (!(host.limit > 0) || !(host.windowMs > 0)) return host.paceMs;
      const interval = host.windowMs / host.limit;
      const left = host.remaining === null ? host.limit : host.remaining - host.inFlight - host.queue.length;
      if (host.bound || left <= 0) return Math.max(interval, host.paceMs);
      return Math.max(host.paceMs, interval * Math.min(1, Math.max(0, 1 - left / host.limit)));
    },
    /** The least time between two requests to the host of `url` now (0: none). */
    pace(url) {
      const origin = originOf(url);
      return origin === null ? 0 : hosts.get(origin)?.paceMs ?? 0;
    },
    /**
     * The pace of the host of `url` (a URL or an origin) in this visit, with
     * its life (`{paceMs, kept, holds, relaxed, earlier, version}`: what
     * `seedPace` takes and `watchPace` tells), or null when this realm knows
     * nothing of it.
     */
    paceState(url) {
      const origin = originOf(url);
      const host = origin === null ? void 0 : hosts.get(origin);
      return host === void 0 || !host.paceKnown ? null : paceStateOf(host);
    },
    /**
     * Start the host of `url` (a URL or an origin) at a pace: one an earlier
     * visit kept (`data/host-link-memory.js`: `{paceMs, kept: true, earlier:
     * true}`), or the pace of this visit as another realm knows it
     * (`paceState`: a reader worker is seeded with the page's). Taken only by
     * a realm that knows nothing of the host's pace yet: what it learnt or
     * was told since is the visit's.
     *
     * @param {string} url
     * @param {{paceMs: number, kept?: boolean, holds?: boolean, relaxed?: boolean, earlier?: boolean, version?: number}|null} seed
     */
    seedPace(url, seed) {
      const origin = originOf(url);
      if (origin === null || seed === null || typeof seed !== "object" || !(seed.paceMs >= 0) || !Number.isFinite(seed.paceMs)) return;
      if (isLoopbackUrl(origin)) return;
      const host = hostOf(origin);
      if (host.paceKnown) return;
      host.paceKept = seed.kept === true;
      host.paceHolds = seed.holds === true;
      host.paceRelaxed = seed.relaxed === true;
      host.paceEarlier = seed.earlier === true;
      host.paceVersion = Number.isSafeInteger(seed.version) ? seed.version : 0;
      setPace(host, seed.paceMs, false);
    },
    /**
     * Forget the pace of the host of `url` (a URL or an origin), in every
     * realm of this site: its requests go out unspaced again, and a block
     * after this is a first one. A person's Forget.
     */
    forgetPace(url) {
      const origin = originOf(url);
      if (origin === null) return;
      const host = hostOf(origin);
      host.paceKept = false;
      host.paceHolds = false;
      host.paceRelaxed = false;
      host.paceEarlier = false;
      setPace(host, 0, true, { forgotten: true });
    },
    /**
     * Hear every change of a host's pace, made here or told by another
     * realm (`(origin, state) => void`, `state` as `paceState` answers it,
     * `forgotten: true` for a person's Forget); returns what stops it.
     */
    watchPace(listener) {
      return paceWatchers.add(listener);
    },
    /**
     * How long the host of `url` is held now (milliseconds; 0 when it may be
     * asked): a wait it named, or, with nothing of its budget left and
     * nothing on its way, its reset.
     */
    heldForMs(url) {
      const origin = originOf(url);
      const host = origin === null ? void 0 : hosts.get(origin);
      if (host === void 0) return 0;
      const at = now();
      let until = host.holdUntil;
      if (host.remaining !== null && host.remaining - host.inFlight <= 0 && host.inFlight === 0 && host.resetAt !== null) {
        until = Math.max(until, host.resetAt);
      }
      return Math.max(0, until - at);
    },
    /** What this realm knows of the host of `url`'s budget (tests, the Transfers log). */
    budget(url) {
      const origin = originOf(url);
      const host = origin === null ? void 0 : hosts.get(origin);
      if (host === void 0) return null;
      const at = now();
      return {
        limit: host.limit,
        remaining: host.remaining,
        resetInMs: host.resetAt === null ? null : Math.max(0, host.resetAt - at),
        heldForMs: Math.max(0, host.holdUntil - at),
        inFlight: host.inFlight,
        cap: host.cap,
        waiting: host.queue.length
      };
    }
  });
}
function realmChannel() {
  if (typeof BroadcastChannel !== "function") return null;
  try {
    const channel2 = new BroadcastChannel(HOSTS_CHANNEL);
    channel2.unref?.();
    return channel2;
  } catch {
    return null;
  }
}
var realmHosts = createHostBook({ channel: realmChannel() });

// assets/js/formats/io/page-checks.js
var CHECK_PAGE_BYTES = 16 * 1024;

// assets/js/formats/io/byte-source.js
var BYTE_SOURCE_FAILURES = Object.freeze({
  NETWORK: "network",
  STALLED: "stalled",
  RANGE_IGNORED: "range-ignored",
  RATE_LIMITED: "rate-limited",
  UNAVAILABLE: "unavailable",
  HTTP: "http",
  SHORT_READ: "short-read",
  CHANGED: "changed",
  UNREADABLE: "unreadable",
  SIZE_UNKNOWN: "size-unknown",
  /** A copy kept in this browser whose bytes do not match their checksums (`page-checks.js`). */
  DAMAGED: "damaged"
});
var KiB = 1024;
var MiB = 1024 * KiB;
var REMOTE_POLICY = Object.freeze({
  blockBytes: 16 * KiB,
  mergeGapBytes: 64 * KiB,
  maxRequestBytes: 8 * MiB,
  concurrency: 6,
  streams: 100,
  cacheBytes: 64 * MiB,
  // Nothing is assumed of a web host: it is read ahead only once measured.
  bytesPerMs: 0
});
var LOCAL_POLICY = Object.freeze({
  blockBytes: 64 * KiB,
  mergeGapBytes: 4 * KiB,
  maxRequestBytes: 32 * MiB,
  concurrency: 4,
  cacheBytes: 32 * MiB,
  // A disk (1 GB/s), read ahead from the start.
  bytesPerMs: 1e6
});
var HEAD_BYTES = 512 * KiB;
var HOST_FAULTS = Object.freeze(["failing", "limiting", "refusing", "silent", "refused", "missing", "offline", "connection"]);
var TRANSIENT_FAILURES = /* @__PURE__ */ new Set([
  BYTE_SOURCE_FAILURES.NETWORK,
  BYTE_SOURCE_FAILURES.STALLED,
  BYTE_SOURCE_FAILURES.RATE_LIMITED,
  BYTE_SOURCE_FAILURES.UNAVAILABLE
]);

// assets/js/data/memory-budget.js
var GIB = 1024 ** 3;
var DEVICE_MEMORY_TOP_BUCKET_GIB = 8;
var HEAP_TO_PHYSICAL_RATIO = 4;
var UNREPORTED_DEVICE_BYTES = DEVICE_MEMORY_TOP_BUCKET_GIB * GIB;
var ALLOWANCE_OF_DEVICE = 1 / 2;
var RESIDENCY_SHARES = Object.freeze({
  /**
   * A gene-column index held in memory before it spills to disk (8 bytes per
   * stored entry), with the row pointers of the cell-major matrices it is
   * built from (8 bytes a stored row).
   */
  columnIndex: 11 / 32,
  /** Decoded embedding positions of layouts no view shows. */
  positions: 1 / 8,
  /** Loaded but unused field arrays kept for fast re-selection. */
  inactiveFields: 1 / 8,
  /**
   * An analysis run's memory: the genes it buffers (marker discovery,
   * differential expression, dot plots), the per-cell context each analysis
   * worker keeps for it (its groups), and the marker results kept for the
   * next look.
   */
  analysis: 1 / 16,
  /**
   * The values analysis windows read for their pages, kept for the next read
   * (`app/analysis/data/data-layer.js`), with the page cell lists made for
   * them (unions of groups, "rest of" pages, first-pass samples).
   */
  analysisPages: 1 / 16,
  /**
   * The AnnData adapter's cached copies: normalized coordinates, obs field
   * payloads not handed to a view, and the neighbor graph read last while
   * no view shows its edges.
   */
  adapterCache: 1 / 16,
  /** A latent space the reader worker holds for outlier quantiles. */
  latentHold: 1 / 16,
  /**
   * Decoded chunks of the open store, every cache of them together (`formats/io/decoded-budget.js`):
   * the store's own (dense strips shared by their genes, chunks read in part) and the whole chunks a
   * subsample is read through (`anndata/decoded-chunks.js`), every open store together.
   */
  decodedBlocks: 1 / 32,
  /**
   * Bytes of remote files kept for the reader workers: the page's byte-range cache (`byte-range-cache.js`), whichever
   * worker fetched them, and each worker's own held reads (`heldReaderBytes`, registered by `anndata-reader-worker.js`).
   */
  fetchedRanges: 1 / 32,
  /** Decode workers while they decompress chunks (`formats/io/decode-pool.js`). */
  decodeWorkers: 1 / 32,
  /** Earlier selection steps a highlight tool can undo to (every tool together). */
  undoHistory: 1 / 32,
  /**
   * The typed arrays of the action history's steps that no shown state uses
   * (`app/history/value-pool.js`): beyond this they live in the browser's
   * storage, least recently used first, and are read back when a move needs
   * them. Where storage takes none (no storage, no room, a refused write)
   * they stay in memory, counted here, over the budget.
   */
  history: 1 / 32
});
var RELEASE_ORDER = Object.freeze([
  "decodedBlocks",
  "fetchedRanges",
  "decodeWorkers",
  "adapterCache",
  "inactiveFields",
  "analysisPages",
  "analysis",
  "positions",
  "latentHold",
  "columnIndex",
  "undoHistory",
  "history"
]);
var RELEASE_LEVELS = Object.freeze({
  caches: Object.freeze(RELEASE_ORDER.filter((name) => name !== "columnIndex" && name !== "undoHistory" && name !== "history")),
  all: Object.freeze(RELEASE_ORDER.filter((name) => name !== "undoHistory" && name !== "history"))
});
if (RELEASE_ORDER.length !== Object.keys(RESIDENCY_SHARES).length || !RELEASE_ORDER.every((name) => Object.hasOwn(RESIDENCY_SHARES, name))) {
  throw new Error("Every residency share has one place in the release order.");
}
function requireShare(name) {
  if (!Object.hasOwn(RESIDENCY_SHARES, name)) throw new TypeError(`Unknown residency budget '${String(name)}'`);
  return name;
}
var handed2 = null;
var allowanceScale = 1;
var refusedBytes = 0;
var otherInstances = { count: 0, heldBytes: 0 };
var workingSet = /* @__PURE__ */ new Map();
var openCells = 0;
function estimatedDeviceMemory(environment = globalThis) {
  if (handed2 !== null && environment === globalThis) return { bytes: handed2.deviceBytes, source: handed2.deviceSource };
  const deviceMemory = environment?.navigator?.deviceMemory;
  const reported = typeof deviceMemory === "number" && Number.isFinite(deviceMemory) && deviceMemory > 0 ? Math.floor(deviceMemory * GIB) : null;
  const heapLimit = environment?.performance?.memory?.jsHeapSizeLimit;
  const fromHeap = typeof heapLimit === "number" && Number.isFinite(heapLimit) && heapLimit > 0 ? Math.floor(heapLimit * HEAP_TO_PHYSICAL_RATIO) : null;
  if (reported !== null && (reported < DEVICE_MEMORY_TOP_BUCKET_GIB * GIB || fromHeap === null || fromHeap <= reported)) {
    return { bytes: reported, source: "deviceMemory" };
  }
  if (fromHeap !== null) return { bytes: fromHeap, source: "jsHeapSizeLimit" };
  return { bytes: UNREPORTED_DEVICE_BYTES, source: "unreported" };
}
function currentScale() {
  return handed2 === null ? allowanceScale : handed2.scale;
}
function currentOthers() {
  return handed2 === null ? otherInstances : handed2.otherInstances;
}
function memoryAllowanceBytes(environment = globalThis) {
  const device = estimatedDeviceMemory(environment).bytes * ALLOWANCE_OF_DEVICE * currentScale();
  const others = currentOthers();
  const shared = others.count === 0 ? device : Math.max(device / (others.count + 1), device - others.heldBytes);
  return Math.floor(shared);
}
function workingSetBytes() {
  if (handed2 !== null) return handed2.workingSetBytes;
  let total = 0;
  for (const bytes of workingSet.values()) total += bytes;
  return total;
}
function cacheRoomBytes({ workingSetBytes: drawn = workingSetBytes(), environment = globalThis } = {}) {
  return Math.max(0, memoryAllowanceBytes(environment) - drawn);
}
function residencyBudgetBytes(name, environment = globalThis, { workingSetBytes: drawn = workingSetBytes() } = {}) {
  requireShare(name);
  return Math.floor(cacheRoomBytes({ workingSetBytes: drawn, environment }) * RESIDENCY_SHARES[name]);
}
var holders = /* @__PURE__ */ new Set();
var workerHeld = /* @__PURE__ */ new Map();
function holderBytes(entry) {
  const bytes = entry.bytes();
  return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
}
function localHeld(share) {
  let total = 0;
  for (const entry of holders) if (entry.share === share) total += holderBytes(entry);
  return total;
}
function heldByShare() {
  const shares = {};
  for (const name of RELEASE_ORDER) shares[name] = localHeld(name);
  for (const report2 of workerHeld.values()) {
    for (const [name, bytes] of Object.entries(report2)) if (Object.hasOwn(shares, name)) shares[name] += bytes;
  }
  return shares;
}
function heldBytes() {
  let total = 0;
  for (const bytes of Object.values(heldByShare())) total += bytes;
  return total;
}
function wordsOf(result) {
  if (typeof result === "string") return result.length > 0 ? [result] : [];
  if (Array.isArray(result)) return result.filter((item) => typeof item === "string" && item.length > 0);
  return [];
}
function trimShare(share, budget, released) {
  const entries = [...holders].filter((entry) => entry.share === share);
  let held2 = entries.reduce((sum, entry) => sum + holderBytes(entry), 0);
  if (held2 <= budget) return;
  for (const entry of entries) {
    if (held2 <= budget) break;
    const own = holderBytes(entry);
    released.push(...wordsOf(entry.trim(Math.max(0, budget - (held2 - own)))));
    held2 += holderBytes(entry) - own;
  }
}
function settleMemory(reason = "settle") {
  const released = [];
  for (const share of RELEASE_ORDER) trimShare(share, residencyBudgetBytes(share), released);
  announceRelease(reason, released);
  return released;
}
function recordAllocationFailure(bytes, environment = globalThis) {
  if (!(bytes > 0) || bytes >= memoryAllowanceBytes(environment)) return false;
  if (handed2 !== null) {
    handed2 = Object.freeze({ ...handed2, scale: handed2.scale / 2, refusedBytes: bytes });
    report({ refused: bytes });
    settleMemory("refused");
    return true;
  }
  allowanceScale /= 2;
  refusedBytes = bytes;
  stateChanged("refused");
  return true;
}
function recordAllocationSuccess(bytes) {
  const refused = handed2 === null ? refusedBytes : handed2.refusedBytes;
  if (refused === 0 || !(bytes >= refused)) return;
  if (handed2 !== null) {
    report({ granted: bytes });
    return;
  }
  if (workingSetBytes() + heldBytes() + bytes < memoryAllowanceBytes()) return;
  raiseAllowance("granted");
}
function raiseAllowance(reason) {
  allowanceScale = Math.min(1, allowanceScale * 2);
  if (allowanceScale === 1) refusedBytes = 0;
  stateChanged(reason);
}
var changeListeners = createListenerSet("the memory budgets");
var releaseListeners = createListenerSet("memory released");
function announceRelease(reason, released) {
  if (released.length === 0) return;
  if (handed2 !== null) report({ released, reason });
  releaseListeners.notify({ reason, released: [...released] });
}
function stateChanged(reason) {
  settleMemory(reason);
  const state = memoryState();
  for (const connection of connections) connection.post({ memoryState: state, reason });
  changeListeners.notify(reason);
  noteMemoryChanged();
}
function memoryState() {
  const device = estimatedDeviceMemory();
  return Object.freeze({
    deviceBytes: device.bytes,
    deviceSource: device.source,
    scale: allowanceScale,
    refusedBytes,
    otherInstances,
    workingSetBytes: workingSetBytes(),
    openCells
  });
}
var connections = /* @__PURE__ */ new Set();
var reporter = null;
var reportScheduled = false;
function report(extra) {
  if (reporter === null) return;
  if (extra !== void 0) {
    reporter({ event: "memory", held: localHeldByShare(), ...extra });
    return;
  }
  reporter({ event: "memory", held: localHeldByShare() });
}
function localHeldByShare() {
  const shares = {};
  for (const name of RELEASE_ORDER) {
    const bytes = localHeld(name);
    if (bytes > 0) shares[name] = bytes;
  }
  return shares;
}
var heldListeners = createListenerSet("the memory this page holds");
function noteMemoryChanged() {
  if (reportScheduled) return;
  reportScheduled = true;
  setTimeout(() => {
    reportScheduled = false;
    if (reporter !== null) report();
    else if (heldListeners.size > 0) heldListeners.notify(workingSetBytes() + heldBytes());
  }, 0);
}

// assets/js/utils/large-arrays.js
var MEMORY_PAGE_BYTES = 65536;
var MEMORY_MAX_BYTES = 2 ** 32;
function makeMemory(pages, { shared = false, wide = false } = {}) {
  if (!wide) return new WebAssembly.Memory({ initial: pages, maximum: pages, shared });
  const descriptor = { initial: BigInt(pages), maximum: BigInt(pages), shared };
  try {
    return new WebAssembly.Memory(
      /** @type {any} */
      { ...descriptor, address: "i64" }
    );
  } catch (refused) {
    try {
      return new WebAssembly.Memory(
        /** @type {any} */
        { ...descriptor, index: "i64" }
      );
    } catch {
      throw refused;
    }
  }
}
var wideMemories = null;
function wideMemoryAvailable() {
  if (wideMemories === null) {
    try {
      wideMemories = typeof /** @type {any} */
      makeMemory(1, { wide: true }).grow(0n) === "bigint";
    } catch {
      wideMemories = false;
    }
  }
  return wideMemories;
}
var ARRAY_PIECE_BYTES = 2 ** 24 * 3 * 4;
var TYPED_ARRAYS = Object.freeze({
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array
});
var memoryBuffers = /* @__PURE__ */ new WeakSet();
function allocateInMemory(ArrayType, length) {
  const bytes = length * ArrayType.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new RangeError(`A typed array holds a non-negative whole number of elements, not ${length}.`);
  }
  const wide = bytes > MEMORY_MAX_BYTES;
  if (wide && !wideMemoryAvailable()) {
    throw new RangeError(
      `${formatCountOf(bytes, "byte")} is more than one 32-bit WebAssembly memory holds (${formatCountOf(MEMORY_MAX_BYTES, "byte")}), and this browser makes no 64-bit one.`
    );
  }
  const memory = makeMemory(Math.ceil(bytes / MEMORY_PAGE_BYTES), { wide });
  memoryBuffers.add(memory.buffer);
  return new ArrayType(memory.buffer, 0, length);
}
function allocateLargeArray(ArrayType, length) {
  try {
    return new ArrayType(length);
  } catch (refused) {
    if (!(refused instanceof RangeError) || typeof WebAssembly?.Memory !== "function") throw refused;
    try {
      return allocateInMemory(ArrayType, length);
    } catch {
      throw refused;
    }
  }
}

// assets/js/formats/store.js
var INTEGER_NAMES = Object.freeze({
  int: Object.freeze({ 1: "int8", 2: "int16", 4: "int32", 8: "int64" }),
  uint: Object.freeze({ 1: "uint8", 2: "uint16", 4: "uint32", 8: "uint64" })
});
var FLOAT_NAMES = Object.freeze({ 2: "float16", 4: "float32", 8: "float64" });
var INTEGER_ARRAYS = Object.freeze({
  int: Object.freeze({ 1: Int8Array, 2: Int16Array, 4: Int32Array, 8: BigInt64Array }),
  uint: Object.freeze({ 1: Uint8Array, 2: Uint16Array, 4: Uint32Array, 8: BigUint64Array })
});
var BOOL_DTYPE = Object.freeze({ kind: "bool", name: "bool", bytes: 1, littleEndian: null });

// assets/js/data/anndata/elements.js
var H5AD_FORMAT = Object.freeze({ storage: "HDF5", file: "H5AD" });
var ZARR_FORMAT = Object.freeze({ storage: "Zarr", file: "AnnData Zarr" });
var ANNDATA_OPENING_PATHS = Object.freeze([
  Object.freeze({ path: "", depth: 2 }),
  Object.freeze({ path: "X", depth: Infinity }),
  Object.freeze({ path: "layers", depth: Infinity }),
  Object.freeze({ path: "raw", depth: 2 }),
  Object.freeze({ path: "raw/X", depth: Infinity }),
  Object.freeze({ path: "uns/cellucid", depth: Infinity })
]);
var NULLABLE_ENCODINGS = Object.freeze(/* @__PURE__ */ new Set([
  "nullable-integer",
  "nullable-boolean",
  "nullable-string-array"
]));

// assets/js/utils/yield-macrotask.js
var channel = null;
var waiting = [];
function sharedChannel() {
  if (channel !== null) return channel;
  channel = new MessageChannel();
  channel.port1.onmessage = () => {
    const next = waiting.shift();
    next?.();
  };
  return channel;
}
function onNextMacrotask(callback) {
  if (typeof setImmediate === "function") {
    setImmediate(callback);
    return;
  }
  if (typeof MessageChannel !== "function") {
    setTimeout(callback, 0);
    return;
  }
  const { port2 } = sharedChannel();
  waiting.push(callback);
  port2.postMessage(null);
}
function yieldToMacrotask() {
  return new Promise((resolve) => onNextMacrotask(resolve));
}

// assets/js/utils/promise-resolvers.js
function promiseWithResolvers() {
  let resolve;
  let reject;
  const promise = (
    /** @type {Promise<T>} */
    new Promise((settle, fail) => {
      resolve = settle;
      reject = fail;
    })
  );
  return { promise, resolve, reject };
}

// assets/js/data/sparse-column-index.js
var SEGMENT_ELEMENTS = 2 ** 27;
function allocateTypedArray(ArrayType, length, label) {
  let array;
  try {
    array = allocateLargeArray(ArrayType, length);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const bytes = length * ArrayType.BYTES_PER_ELEMENT;
    recordAllocationFailure(bytes);
    const failure = new RangeError(
      `${label} needs ${formatCountOf(bytes, "byte")}, more memory than the browser could allocate.`
    );
    failure.code = "TOO_LARGE";
    failure.bytes = bytes;
    throw failure;
  }
  recordAllocationSuccess(length * ArrayType.BYTES_PER_ELEMENT);
  return array;
}
var PRIOR_COSTS = Object.freeze({
  mergeGapBytes: REMOTE_POLICY.mergeGapBytes,
  roundTripBytes: null,
  shapingConcurrency: REMOTE_POLICY.concurrency
});
var WHOLE_VALUES_STEP = 1 << 20;
var DISK_GROUP_BUFFER_ENTRIES = 1 << 18;
var DISK_BUFFER_BUDGET_ENTRIES = 1 << 24;
var KEPT_PIECE_BYTES = 16 * 1024 * 1024;
var KEPT_TYPES = Object.freeze({ f64: Float64Array, u32: Uint32Array, f32: Float32Array });
var KEPT_READ_GAP_BYTES = 1 << 20;

// assets/js/data/expression-transform.js
var RAW_VALUES = Object.freeze({ normalize: false, log1p: false });
var TRANSFORM_KEYS = Object.freeze(["log1p", "normalize"]);
function transformValue(value, factor, log1p2) {
  if (value === 0 || !Number.isFinite(value)) return value;
  const scaled = factor === null ? value : value * factor;
  return Math.fround(log1p2 ? log1p(scaled) : scaled);
}
function requireFactors(factors, length, what) {
  if (factors === null) return;
  if (!(factors instanceof Float32Array)) throw new TypeError("Cell factors are a Float32Array of one factor a position");
  if (length > factors.length) {
    throw new RangeError(`A transformed ${what} has ${formatCountOf(length, "position")}; the factors cover ${factors.length}`);
  }
}
function isEntries(column) {
  return column !== null && typeof column === "object" && !ArrayBuffer.isView(column) && !Array.isArray(column) && Number.isSafeInteger(column.length) && column.indices instanceof Uint32Array && ArrayBuffer.isView(column.values);
}
function transformColumn(column, factors, log1p2) {
  if (isEntries(column)) {
    requireFactors(factors, column.length, "gene");
    const { indices, values } = column;
    const out2 = allocateTypedArray(Float32Array, values.length, "A transformed gene");
    for (let k = 0; k < values.length; k++) out2[k] = transformValue(values[k], factors === null ? null : factors[indices[k]], log1p2);
    return { length: column.length, indices, values: out2 };
  }
  if (!ArrayBuffer.isView(column) && !Array.isArray(column)) {
    throw new TypeError("A transformed gene is a numeric array or its entries {length, indices, values}");
  }
  requireFactors(factors, column.length, "gene");
  const out = allocateTypedArray(Float32Array, column.length, "A transformed gene");
  for (let p = 0; p < column.length; p++) out[p] = transformValue(column[p], factors === null ? null : factors[p], log1p2);
  return out;
}
function transformBlock(block, factors, log1p2) {
  const positions = block.positions ?? block.cellIndex;
  const { values } = block;
  const out = allocateTypedArray(Float32Array, values.length, "A transformed gene");
  for (let k = 0; k < values.length; k++) {
    const position = positions[k];
    if (factors !== null && position >= factors.length) {
      throw new RangeError(`A transformed block names position ${position}; the factors cover ${factors.length}`);
    }
    out[k] = transformValue(values[k], factors === null ? null : factors[position], log1p2);
  }
  return { ...block, values: out };
}

// assets/js/app/analysis/operations/task-values.js
var heldScales = /* @__PURE__ */ new Map();
function requireScaleId(scaleId) {
  if (typeof scaleId !== "string" || scaleId.length === 0) {
    throw new TypeError("A cell scale id must be a non-empty string");
  }
  return scaleId;
}
function setCellScale(payload) {
  const scaleId = requireScaleId(payload?.scaleId);
  if (!(payload.scale instanceof Float32Array)) throw new TypeError("A cell scale is a Float32Array of one factor a position");
  heldScales.set(scaleId, payload.scale);
  return { positions: payload.scale.length };
}
function clearCellScale(payload) {
  return { released: heldScales.delete(requireScaleId(payload?.scaleId)) };
}
function transformedTask(payload) {
  if (payload === null || typeof payload !== "object" || payload.transform === void 0) return payload;
  const { transform, ...rest } = payload;
  if (transform === null) return rest;
  if (typeof transform !== "object" || typeof transform.log1p !== "boolean" || transform.scale !== null && typeof transform.scale !== "string") {
    throw new TypeError("A task's transform is {scale: string|null, log1p: boolean}");
  }
  let factors = null;
  if (transform.scale !== null) {
    factors = heldScales.get(requireScaleId(transform.scale)) ?? null;
    if (factors === null) throw new Error(`Cell scale "${transform.scale}" is not held`);
  }
  if (Array.isArray(rest.columns)) return { ...rest, columns: rest.columns.map((column) => transformColumn(column, factors, transform.log1p)) };
  if (rest.block !== void 0 && rest.block !== null) return { ...rest, block: transformBlock(rest.block, factors, transform.log1p) };
  throw new TypeError("A transformed task carries its genes as columns or a block");
}

// assets/js/app/analysis/plots/plotly-violin-density.js
var FP_SAFE = 1e-4 * Number.MAX_VALUE;
function kernel(t) {
  return 1 / Math.sqrt(2 * Math.PI) * Math.exp(-0.5 * t * t);
}
function interp2(sorted, fraction) {
  const n = fraction * sorted.length - 0.5;
  if (n < 0) return sorted[0];
  if (n > sorted.length - 1) return sorted[sorted.length - 1];
  const frac = n % 1;
  return frac * sorted[Math.ceil(n)] + (1 - frac) * sorted[Math.floor(n)];
}
function plotlyViolinPlan(values) {
  if (values.length === 0) {
    throw new RangeError("A violin density needs at least one value");
  }
  const sorted = sortLikePlotly(values);
  const n = sorted.length;
  const min = sorted[0];
  const max = sorted[n - 1];
  const spread = max - min;
  if (!spread) return { sorted, bandwidth: 0, count: 0, start: min, step: 0 };
  let sum = 0;
  for (let i = 0; i < n; i++) sum = sum + sorted[i];
  const mean3 = sum / n;
  let squares = 0;
  for (let i = 0; i < n; i++) squares = squares + Math.pow(sorted[i] - mean3, 2);
  const stdev = Math.sqrt(squares / (n - 1 || n));
  const q1 = interp2(sorted, 0.25);
  const q3 = interp2(sorted, 0.75);
  const bandwidth = Math.max(
    1.059 * Math.min(stdev, (q3 - q1) / 1.349) * Math.pow(n, -0.2),
    spread / 100
  );
  const span = [min - 2 * bandwidth, max + 2 * bandwidth];
  for (let i = 0; i < 2; i++) {
    if (span[i] < -FP_SAFE) span[i] = -FP_SAFE;
    else if (span[i] > FP_SAFE) span[i] = FP_SAFE;
  }
  if (span[0] === span[1]) {
    const widen = Math.max(1, Math.abs(1e-6 * span[0]));
    span[0] -= widen;
    span[1] += widen;
  }
  const width = span[1] - span[0];
  const slots = Math.ceil(width / (bandwidth / 3));
  const step = width / slots;
  if (!Number.isFinite(step) || !Number.isFinite(slots)) {
    throw new RangeError("The violin span is not finite");
  }
  let count2 = 0;
  for (let t = span[0]; t < span[1] + step / 2; t += step) count2++;
  return { sorted, bandwidth, count: count2, start: span[0], step, end: span[1] };
}
function plotlyViolinKernelDensity(sorted, bandwidth) {
  const n = sorted.length;
  const scale = 1 / (n * bandwidth);
  let runs = 0;
  for (let j = 0, k; j < n; j = k) {
    const v = sorted[j];
    for (k = j + 1; k < n && sorted[k] === v; ) k++;
    runs++;
  }
  if (2 * runs > n) {
    return (t) => {
      let e = 0;
      for (let i = 0; i < n; i++) e += kernel((t - sorted[i]) / bandwidth);
      return scale * e;
    };
  }
  let windowed = bandwidth > 0 && bandwidth < Infinity;
  const runValues = new Float64Array(runs);
  const runCounts = new Float64Array(runs);
  runs = 0;
  for (let j = 0, k; j < n; j = k) {
    const v = sorted[j];
    for (k = j + 1; k < n && sorted[k] === v; ) k++;
    if (runs > 0 && !(v > runValues[runs - 1])) windowed = false;
    runValues[runs] = v;
    runCounts[runs++] = k - j;
  }
  return (t) => {
    let e = 0;
    let l = 0;
    let h = runs;
    if (windowed) {
      for (let m = runs; l < m; ) {
        const x2 = l + m >> 1;
        if ((t - runValues[x2]) / bandwidth < 39) m = x2;
        else l = x2 + 1;
      }
      let x = l;
      for (let m = runs; x < m; ) {
        const y = x + m >> 1;
        if ((t - runValues[y]) / bandwidth > -39) x = y + 1;
        else m = y;
      }
      h = x;
    }
    for (; l < h; l++) {
      const term = kernel((t - runValues[l]) / bandwidth);
      if (term !== 0) for (let y = runCounts[l]; y > 0; y--) e += term;
    }
    return scale * e;
  };
}
function plotlyViolinDensitySlice(plan, from, to) {
  const end = Math.min(to, plan.count);
  const size = Math.max(0, end - from);
  const t = new Float64Array(size);
  const v = new Float64Array(size);
  if (size === 0) return { t, v };
  const density = plotlyViolinKernelDensity(plan.sorted, plan.bandwidth);
  let point = plan.start;
  for (let k = 0; k < end; k++, point += plan.step) {
    if (k >= from) {
      t[k - from] = point;
      v[k - from] = density(point);
    }
  }
  return { t, v };
}

// assets/js/data/categorical-storage-contract.js
var STORAGE_BY_DTYPE = Object.freeze({
  uint8: Object.freeze({
    dtype: "uint8",
    TypedArrayClass: Uint8Array,
    missingValue: 255,
    maxCategories: 255
  }),
  uint16: Object.freeze({
    dtype: "uint16",
    TypedArrayClass: Uint16Array,
    missingValue: 65535,
    maxCategories: 65535
  }),
  uint32: Object.freeze({
    dtype: "uint32",
    TypedArrayClass: Uint32Array,
    missingValue: 4294967295,
    maxCategories: 4294967295
  })
});
var CATEGORICAL_CODE_DTYPES = Object.freeze(["uint8", "uint16", "uint32"]);
var MAX_CATEGORICAL_CATEGORIES = STORAGE_BY_DTYPE.uint32.maxCategories;
function categoricalStorageForCodes(codes, label) {
  if (typeof label !== "string" || label.length === 0) {
    throw new TypeError("Categorical storage label must be a non-empty string");
  }
  if (codes instanceof Uint8Array) return STORAGE_BY_DTYPE.uint8;
  if (codes instanceof Uint16Array) return STORAGE_BY_DTYPE.uint16;
  if (codes instanceof Uint32Array) return STORAGE_BY_DTYPE.uint32;
  throw new TypeError(
    `${label} codes must be one of the exact categorical code widths ${CATEGORICAL_CODE_DTYPES.join(", ")}`
  );
}
function isCategoricalCodes(codes) {
  return codes instanceof Uint8Array || codes instanceof Uint16Array || codes instanceof Uint32Array;
}
function missingCategoryCode(codes) {
  return categoricalStorageForCodes(codes, "Categorical codes").missingValue;
}

// assets/js/app/analysis/operations/composition-counts.js
function requireCodeMap(map, label) {
  if (!(map instanceof Int32Array) || map.length === 0) {
    throw new TypeError(`${label} must be a non-empty Int32Array (code to index, -1 to leave out)`);
  }
  return map;
}
function requireCodes(codes, cellCount, label) {
  if (!isCategoricalCodes(codes) || codes.length !== cellCount) {
    throw new TypeError(`${label} must be categorical codes of one per cell`);
  }
  return codes;
}
function compositionCounts(payload) {
  if (payload === null || typeof payload !== "object") {
    throw new TypeError("Composition counts need a payload object");
  }
  const { typeCount, sampleCount, conditionCount, scope } = payload;
  for (const [name, value] of [
    ["typeCount", typeCount],
    ["sampleCount", sampleCount],
    ["conditionCount", conditionCount]
  ]) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`Composition ${name} must be a positive integer`);
    }
  }
  const typeCodes = payload.typeCodes;
  if (!isCategoricalCodes(typeCodes)) {
    throw new TypeError("Composition type codes must be categorical codes");
  }
  const cellCount = typeCodes.length;
  const typeIndexOfCode = requireCodeMap(payload.typeIndexOfCode, "Composition type map");
  const hasSamples = payload.sampleCodes !== null;
  const hasConditions = payload.conditionCodes !== null;
  const sampleCodes = hasSamples ? requireCodes(payload.sampleCodes, cellCount, "Composition sample codes") : null;
  const conditionCodes = hasConditions ? requireCodes(payload.conditionCodes, cellCount, "Composition condition codes") : null;
  const sampleIndexOfCode = hasSamples ? requireCodeMap(payload.sampleIndexOfCode, "Composition sample map") : null;
  const conditionIndexOfCode = hasConditions ? requireCodeMap(payload.conditionIndexOfCode, "Composition condition map") : null;
  if (!hasSamples && sampleCount !== 1) throw new RangeError("Composition without samples has one sample");
  if (!hasConditions && conditionCount !== 1) throw new RangeError("Composition without a condition has one condition");
  if (scope !== null && (!(scope instanceof Uint8Array) || scope.length !== cellCount)) {
    throw new TypeError("Composition scope must be null or one byte a cell");
  }
  const unitCount = sampleCount * conditionCount;
  if (!Number.isSafeInteger(typeCount * unitCount)) {
    throw new RangeError("Composition table is too large to address");
  }
  const counts = new Uint32Array(typeCount * unitCount);
  const missingType = missingCategoryCode(typeCodes);
  const missingSample = hasSamples ? missingCategoryCode(sampleCodes) : -1;
  const missingCondition = hasConditions ? missingCategoryCode(conditionCodes) : -1;
  const typeMapLength = typeIndexOfCode.length;
  const sampleMapLength = hasSamples ? sampleIndexOfCode.length : 0;
  const conditionMapLength = hasConditions ? conditionIndexOfCode.length : 0;
  for (let cell = 0; cell < cellCount; cell++) {
    if (scope !== null && scope[cell] === 0) continue;
    const typeCode = typeCodes[cell];
    if (typeCode === missingType || typeCode >= typeMapLength) continue;
    const type = typeIndexOfCode[typeCode];
    if (type < 0) continue;
    let sample = 0;
    if (hasSamples) {
      const code = sampleCodes[cell];
      if (code === missingSample || code >= sampleMapLength) continue;
      sample = sampleIndexOfCode[code];
      if (sample < 0) continue;
    }
    let condition = 0;
    if (hasConditions) {
      const code = conditionCodes[cell];
      if (code === missingCondition || code >= conditionMapLength) continue;
      condition = conditionIndexOfCode[code];
      if (condition < 0) continue;
    }
    counts[type * unitCount + sample * conditionCount + condition] += 1;
  }
  return { counts, typeCount, unitCount };
}

// assets/js/app/analysis/operations/group-expression-summary.js
function createGroupSummaryContext(cellGroup, groupCount) {
  if (!(cellGroup instanceof Int16Array) && !(cellGroup instanceof Int32Array)) {
    throw new TypeError("Group summary cell groups must be an Int16Array or Int32Array");
  }
  if (!Number.isSafeInteger(groupCount) || groupCount < 1) {
    throw new RangeError("Group summary needs at least one group");
  }
  const sizes = new Uint32Array(groupCount);
  for (let cell = 0; cell < cellGroup.length; cell++) {
    const group = cellGroup[cell];
    if (group < -1 || group >= groupCount) {
      throw new RangeError(`Group summary cell ${cell} names group ${group} of ${groupCount}`);
    }
    if (group >= 0) sizes[group] += 1;
  }
  return { cellGroup, groupCount, sizes };
}
function summarizeGenesByGroup(context, genes, cutoff, bins = 0) {
  if (!Array.isArray(genes)) throw new TypeError("Group summary genes must be an array");
  if (!Number.isFinite(cutoff)) throw new TypeError("Group summary cutoff must be finite");
  if (!Number.isSafeInteger(bins) || bins < 0) throw new RangeError("Group summary bins must be a whole number");
  const { cellGroup, groupCount, sizes } = context;
  const geneCount = genes.length;
  const sum = new Float64Array(geneCount * groupCount);
  const expressing = new Uint32Array(geneCount * groupCount);
  const sumExpressing = new Float64Array(geneCount * groupCount);
  const measured = new Uint32Array(geneCount * groupCount);
  const nonZero = new Uint32Array(groupCount);
  const missing = new Uint32Array(groupCount);
  const zeroExpressed = 0 > cutoff;
  const range = new Float64Array(bins > 0 ? geneCount * 2 : 0);
  const histogram = new Uint32Array(bins > 0 ? geneCount * groupCount * bins : 0);
  for (let gene = 0; gene < geneCount; gene++) {
    const sample = geneSampleOf(genes[gene], 0);
    if (sample.length !== cellGroup.length) {
      throw new RangeError(`Group summary gene ${gene} has ${formatCountOf(sample.length, "cell")}, not ${cellGroup.length}`);
    }
    const base = gene * groupCount;
    nonZero.fill(0);
    missing.fill(0);
    const { indices, values } = sample;
    for (let entry = 0; entry < indices.length; entry++) {
      const group = cellGroup[indices[entry]];
      if (group < 0) continue;
      const value = values[entry];
      if (value === 0) continue;
      if (!Number.isFinite(value)) {
        missing[group] += 1;
        continue;
      }
      nonZero[group] += 1;
      sum[base + group] += value;
      if (value > cutoff) {
        expressing[base + group] += 1;
        sumExpressing[base + group] += value;
      }
    }
    let measuredCells = 0;
    for (let group = 0; group < groupCount; group++) {
      measured[base + group] = sizes[group] - missing[group];
      measuredCells += measured[base + group];
      if (zeroExpressed) expressing[base + group] += measured[base + group] - nonZero[group];
    }
    if (bins > 0) binGene(gene, measuredCells);
  }
  function binGene(gene, measuredCells) {
    const sample = geneSampleOf(genes[gene], 0);
    const { indices, values } = sample;
    let stored = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let entry = 0; entry < indices.length; entry++) {
      if (cellGroup[indices[entry]] < 0) continue;
      const value = values[entry];
      if (value === 0 || !Number.isFinite(value)) continue;
      stored += 1;
      if (value < low) low = value;
      if (value > high) high = value;
    }
    if (stored < measuredCells) {
      low = Math.min(low, 0);
      high = Math.max(high, 0);
    }
    if (!(high > low)) {
      low = Number.isFinite(low) ? low : 0;
      high = low + 1;
    }
    range[2 * gene] = low;
    range[2 * gene + 1] = high;
    const scale = bins / (high - low);
    const binOf = (value) => Math.min(bins - 1, Math.max(0, Math.floor((value - low) * scale)));
    const zeroBin = binOf(0);
    const base = gene * groupCount;
    const counted = new Uint32Array(groupCount);
    for (let entry = 0; entry < indices.length; entry++) {
      const group = cellGroup[indices[entry]];
      if (group < 0) continue;
      const value = values[entry];
      if (value === 0 || !Number.isFinite(value)) continue;
      counted[group] += 1;
      histogram[(base + group) * bins + binOf(value)] += 1;
    }
    for (let group = 0; group < groupCount; group++) {
      histogram[(base + group) * bins + zeroBin] += measured[base + group] - counted[group];
    }
  }
  return {
    sum,
    expressing,
    sumExpressing,
    measured,
    sizes: sizes.slice(),
    geneCount,
    groupCount,
    bins,
    range,
    histogram
  };
}

// assets/js/app/analysis/operations/operation-handlers.js
function computeCorrelation(payload) {
  const { xValues, yValues, method = "pearson" } = payload;
  const len = Math.min(xValues?.length || 0, yValues?.length || 0);
  if (len === 0) {
    return { r: NaN, pValue: NaN, n: 0, method };
  }
  const moments = pairedCentredMoments(xValues, yValues);
  const { n } = moments;
  if (n < 3) {
    return { r: NaN, pValue: NaN, n, method };
  }
  const slope = moments.sxx > 0 ? moments.sxy / moments.sxx : 0;
  const intercept = moments.meanY - slope * moments.meanX;
  const constant = !(moments.sxx > 0) && !(moments.syy > 0) ? "both" : !(moments.sxx > 0) ? "x" : !(moments.syy > 0) ? "y" : null;
  if (constant !== null) {
    return { r: NaN, rSquared: NaN, pValue: NaN, n, method, slope, intercept, constant };
  }
  let r;
  if (method === "spearman") {
    if (n === len) {
      r = pearsonCorrelation(computeRanks(xValues), computeRanks(yValues));
    } else {
      const xValid = new Float64Array(n);
      const yValid = new Float64Array(n);
      let k = 0;
      for (let i = 0; i < len; i++) {
        const x = xValues[i];
        const y = yValues[i];
        if (!isValidNumber(x) || !isValidNumber(y)) continue;
        xValid[k] = x;
        yValid[k] = y;
        k++;
      }
      r = pearsonCorrelation(computeRanks(xValid), computeRanks(yValid));
    }
  } else {
    r = pearsonFromCentredMoments(moments);
  }
  if (!Number.isFinite(r)) {
    throw new RangeError("Correlation coefficient must be finite.");
  }
  const rSquared = r * r;
  const denomT = 1 - rSquared;
  const pValue = denomT <= 0 ? 0 : tTwoSidedPValue(r * Math.sqrt((n - 2) / denomT), n - 2);
  return {
    r,
    rSquared,
    pValue,
    n,
    method,
    slope,
    intercept
  };
}
function computeDifferential(payload) {
  const { groupAValues, groupBValues, method = "wilcox" } = payload;
  return twoSampleDifferential(
    geneSampleOf(groupAValues, 0),
    geneSampleOf(groupBValues, 1),
    method,
    differentialOptions(payload)
  );
}
function differentialOptions(payload) {
  const options = {};
  if (payload.pConvention !== void 0) options.pConvention = payload.pConvention;
  if (payload.foldChange !== void 0) options.foldChange = payload.foldChange;
  return options;
}
var twoGroupContexts = /* @__PURE__ */ new Map();
function requireContextId(contextId) {
  if (typeof contextId !== "string" || contextId.length === 0) {
    throw new TypeError("Two-group context id must be a non-empty string");
  }
  return contextId;
}
function setTwoGroupContext(payload) {
  const contextId = requireContextId(payload.contextId);
  if (twoGroupContexts.has(contextId)) {
    throw new Error(`Two-group context "${contextId}" is already held`);
  }
  const context = createTwoGroupContext(payload.groupOfCell);
  twoGroupContexts.set(contextId, context);
  return { sizeA: context.sizeA, sizeB: context.sizeB };
}
function heldTwoGroupContext(contextId) {
  const context = twoGroupContexts.get(requireContextId(contextId));
  if (context === void 0) {
    throw new Error(`Two-group context "${contextId}" is not held`);
  }
  return context;
}
function differentialBatch(genes, method) {
  return {
    meanA: new Float64Array(genes),
    meanB: new Float64Array(genes),
    pctA: new Float64Array(genes),
    pctB: new Float64Array(genes),
    log2FoldChange: new Float64Array(genes),
    pValue: new Float64Array(genes),
    statistic: new Float64Array(genes),
    score: new Float64Array(genes),
    auroc: new Float64Array(genes),
    nA: new Uint32Array(genes),
    nB: new Uint32Array(genes),
    method
  };
}
function storeDifferential(out, gene, result) {
  out.meanA[gene] = result.meanA;
  out.meanB[gene] = result.meanB;
  out.pctA[gene] = result.pctA;
  out.pctB[gene] = result.pctB;
  out.log2FoldChange[gene] = result.log2FoldChange;
  out.pValue[gene] = result.pValue;
  out.statistic[gene] = result.statistic;
  out.score[gene] = result.score;
  out.auroc[gene] = result.auroc;
  out.nA[gene] = result.nA;
  out.nB[gene] = result.nB;
}
function computeDifferentialOfColumns(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { columns, method } = payload;
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new TypeError("Differential expression columns must be a non-empty array");
  }
  const options = differentialOptions(payload);
  const out = differentialBatch(columns.length, method);
  columns.forEach((values, gene) => {
    const { sampleA, sampleB } = splitTwoGroups(values, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  });
  return out;
}
function computeDifferentialOfSubset(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { block, method } = payload;
  const { pointers, positions, values } = block ?? {};
  if (!(pointers instanceof Float64Array) || pointers.length < 1 || pointers[0] !== 0) {
    throw new TypeError("Subset pointers must be a Float64Array starting at 0");
  }
  if (!(positions instanceof Uint32Array) || !(values instanceof Float32Array) || positions.length !== values.length || pointers[pointers.length - 1] !== values.length) {
    throw new TypeError("Subset entries must be matching Uint32Array positions and Float32Array values");
  }
  const genes = pointers.length - 1;
  const options = differentialOptions(payload);
  const out = differentialBatch(genes, method);
  for (let gene = 0; gene < genes; gene++) {
    const from = pointers[gene];
    const to = pointers[gene + 1];
    const { sampleA, sampleB } = splitTwoGroups({
      length: context.length,
      indices: positions.subarray(from, to),
      values: values.subarray(from, to)
    }, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  }
  return out;
}
function clearTwoGroupContext(payload) {
  return { released: twoGroupContexts.delete(requireContextId(payload.contextId)) };
}
function computeKernelDensity(payload) {
  const { support, weights, xs, bandwidth, count: count2 } = payload;
  if (!(support instanceof Float64Array) && !(support instanceof Float32Array)) {
    throw new TypeError("Kernel density support must be a Float64Array or Float32Array");
  }
  if (weights !== null && !(weights instanceof Float64Array)) {
    throw new TypeError("Kernel density weights must be a Float64Array or null (unit weights)");
  }
  if (!(xs instanceof Float64Array)) {
    throw new TypeError("Kernel density xs must be a Float64Array");
  }
  if (weights !== null && weights.length !== support.length) {
    throw new RangeError("Kernel density weights must align with the support");
  }
  if (!(bandwidth > 0) || !Number.isFinite(bandwidth)) {
    throw new RangeError("Kernel density bandwidth must be a positive finite number");
  }
  if (!Number.isSafeInteger(count2) || count2 <= 0) {
    throw new RangeError("Kernel density count must be a positive safe integer");
  }
  return { density: kernelDensityAt(support, weights, xs, bandwidth, count2) };
}
function computeBoxStatistics(payload) {
  const { values, points } = payload;
  if (!(values instanceof Float32Array) && !(values instanceof Float64Array)) {
    throw new TypeError("Box statistics values must be a Float32Array or Float64Array");
  }
  if (points !== "outliers" && points !== "all") {
    throw new RangeError('Box statistics points must be "outliers" or "all"');
  }
  const report2 = finiteNumbersReport(values);
  if (report2.finiteCount === 0) return { summary: null, ...report2 };
  return { summary: plotlyBoxSummary(finiteNumbers(values), points), ...report2 };
}
function computeViolinDensity(payload) {
  const { values, from, to, includeSorted } = payload;
  if (!(values instanceof Float32Array) && !(values instanceof Float64Array)) {
    throw new TypeError("Violin density values must be a Float32Array or Float64Array");
  }
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new RangeError("Violin density slice bounds must be ordered non-negative integers");
  }
  if (typeof includeSorted !== "boolean") {
    throw new TypeError("Violin density includeSorted must be exactly boolean");
  }
  const finite2 = finiteNumbers(values);
  if (finite2.length === 0) {
    return { bandwidth: 0, count: 0, t: new Float64Array(0), v: new Float64Array(0), empty: true };
  }
  const plan = plotlyViolinPlan(finite2);
  const { t, v } = plotlyViolinDensitySlice(plan, from, to);
  const result = { bandwidth: plan.bandwidth, count: plan.count, t, v };
  if (includeSorted) {
    Object.assign(
      result,
      { sorted: plan.sorted, box: plotlyViolinBox(plan.sorted, "outliers") },
      finiteNumbersReport(values)
    );
  }
  return result;
}
function requireTypedValues(values, label) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new TypeError(`${label} values must be a typed array`);
  }
  return values;
}
function computeSummaryStatistics(payload) {
  return computeStats(requireTypedValues(payload.values, "Summary statistics"));
}
function computeStatisticalTests(payload) {
  const { pages, dataType } = payload;
  if (!Array.isArray(pages)) {
    throw new TypeError("Statistical tests need an array of pages");
  }
  for (const page of pages) requireTypedValues(page.values, "Statistical test");
  return { results: runStatisticalTests(pages, dataType) };
}
function computeOrderStatistics(payload) {
  const values = requireTypedValues(payload.values, "Order statistics");
  const { positions } = payload;
  if (!Array.isArray(positions) || positions.some((p) => !Number.isSafeInteger(p) || p < 0 || p >= values.length)) {
    throw new RangeError("Order statistic positions must lie within the values");
  }
  return { selected: selectSorted(values, positions) };
}
function computeHistogramSamples(payload) {
  const { pages, nbins } = payload;
  if (!Array.isArray(pages)) throw new TypeError("Histogram samples need an array of pages");
  for (const values of pages) requireTypedValues(values, "Histogram");
  if (!Number.isSafeInteger(nbins) || nbins <= 0) {
    throw new RangeError("Histogram bin count must be a positive integer");
  }
  return { ...histogramSamples(pages, nbins), finite: pages.map(finiteNumbersReport) };
}
function computeDensityPlan(payload) {
  const { values, bandwidthMult, maxKernelTerms } = payload;
  requireTypedValues(values, "Density");
  if (!(bandwidthMult > 0) || !Number.isFinite(bandwidthMult)) {
    throw new RangeError("Density bandwidth multiplier must be a positive finite number");
  }
  if (!Number.isSafeInteger(maxKernelTerms) || maxKernelTerms <= 0) {
    throw new RangeError("Density kernel-term bound must be a positive integer");
  }
  return {
    ...densityCurveOrPlan(values, bandwidthMult, maxKernelTerms),
    ...finiteNumbersReport(values)
  };
}
function computePairwiseDistances(payload) {
  const { values, nItems, nFeatures, metric, rowFrom, rowTo } = payload;
  return { distances: pairwiseDistanceRows(values, nItems, nFeatures, metric, rowFrom, rowTo) };
}
function computeAgglomeration(payload) {
  const { blocks, ranges, nItems, linkage } = payload;
  const { left, right, height } = agglomerate(blocks, ranges, nItems, linkage);
  return { left, right, height, order: dendrogramLeafOrder(left, right, nItems) };
}
function computeCsvExport(payload) {
  const { layout, pages } = payload;
  if (layout === "marker-statistics") return { rows: markerStatisticsCSV(payload.markers) };
  return { rows: perCellCSVRows(layout, pages) };
}
function geneMomentsOf(column, readCells = null) {
  const sample = geneSampleOf(column, 0);
  if (readCells === null || readCells >= sample.length) return columnMoments(sample);
  const indices = sample.indices;
  let count2 = indices.length;
  while (count2 > 0 && indices[count2 - 1] >= readCells) count2--;
  return columnMoments({ length: readCells, indices: indices.subarray(0, count2), values: sample.values.subarray(0, count2) });
}
function computeGeneMoments(payload) {
  const { columns, readCells = null } = payload;
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new TypeError("Gene moment columns must be a non-empty array");
  }
  if (readCells !== null && !(Number.isSafeInteger(readCells) && readCells >= 0)) {
    throw new TypeError("Gene moments read cells must be a count of open cells or null");
  }
  const moments = new Float64Array(columns.length * 4);
  columns.forEach((column, gene) => {
    const { mean: mean3, m2, nonZero, n } = geneMomentsOf(column, readCells);
    moments.set([mean3, m2, nonZero, n], gene * 4);
  });
  return { moments };
}
function executeOperation(operationType, payload) {
  switch (operationType) {
    case OperationType.COMPUTE_CORRELATION:
      return computeCorrelation(payload);
    case OperationType.COMPUTE_DIFFERENTIAL:
      return computeDifferential(payload);
    case OperationType.SET_TWO_GROUP_CONTEXT:
      return setTwoGroupContext(payload);
    case OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS:
      return computeDifferentialOfColumns(payload);
    case OperationType.CLEAR_TWO_GROUP_CONTEXT:
      return clearTwoGroupContext(payload);
    case OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET:
      return computeDifferentialOfSubset(payload);
    case OperationType.COMPUTE_KERNEL_DENSITY:
      return computeKernelDensity(payload);
    case OperationType.COMPUTE_BOX_STATISTICS:
      return computeBoxStatistics(payload);
    case OperationType.COMPUTE_VIOLIN_DENSITY:
      return computeViolinDensity(payload);
    case OperationType.COMPUTE_SUMMARY_STATISTICS:
      return computeSummaryStatistics(payload);
    case OperationType.COMPUTE_STATISTICAL_TESTS:
      return computeStatisticalTests(payload);
    case OperationType.COMPUTE_ORDER_STATISTICS:
      return computeOrderStatistics(payload);
    case OperationType.COMPUTE_HISTOGRAM_SAMPLES:
      return computeHistogramSamples(payload);
    case OperationType.COMPUTE_DENSITY_PLAN:
      return computeDensityPlan(payload);
    case OperationType.COMPUTE_PAIRWISE_DISTANCES:
      return computePairwiseDistances(payload);
    case OperationType.COMPUTE_AGGLOMERATION:
      return computeAgglomeration(payload);
    case OperationType.COMPUTE_CSV_EXPORT:
      return computeCsvExport(payload);
    case OperationType.COMPUTE_GENE_MOMENTS:
      return computeGeneMoments(payload);
    // --- composition and dot plot ---
    case OperationType.COMPOSITION_COUNTS:
      return compositionCounts(payload);
    case OperationType.GROUP_SUMMARY_SET_CONTEXT:
      return setGroupSummaryContext(payload);
    case OperationType.GROUP_SUMMARY_COMPUTE_GENES:
      return computeGroupSummaryOfGenes(payload);
    case OperationType.GROUP_SUMMARY_CLEAR_CONTEXT:
      return clearGroupSummaryContext(payload);
    case OperationType.SET_CELL_SCALE:
      return setCellScale(payload);
    case OperationType.CLEAR_CELL_SCALE:
      return clearCellScale(payload);
    default:
      throw new Error(`Unknown operation type: ${operationType}`);
  }
}
var groupSummaryContexts = /* @__PURE__ */ new Map();
function requireGroupSummaryId(contextId) {
  if (typeof contextId !== "string" || contextId.length === 0) {
    throw new TypeError("Group summary context id must be a non-empty string");
  }
  return contextId;
}
function setGroupSummaryContext(payload) {
  const contextId = requireGroupSummaryId(payload?.contextId);
  const context = createGroupSummaryContext(payload.cellGroup, payload.groupCount);
  groupSummaryContexts.set(contextId, context);
  return { groups: context.groupCount, cells: context.cellGroup.length };
}
function computeGroupSummaryOfGenes(payload) {
  const contextId = requireGroupSummaryId(payload?.contextId);
  const context = groupSummaryContexts.get(contextId);
  if (context === void 0) throw new Error(`Group summary context "${contextId}" is not held`);
  return summarizeGenesByGroup(context, payload.columns, payload.cutoff, payload.bins);
}
function clearGroupSummaryContext(payload) {
  return { released: groupSummaryContexts.delete(requireGroupSummaryId(payload?.contextId)) };
}

// assets/js/app/analysis/operations/ucell.js
function ucellSetValues(cellCount, S, parts) {
  const setValues = new Float32Array(cellCount * S);
  for (const { slots, ranges } of parts) {
    const { pointers, cells, values } = ranges;
    if (pointers.length - 1 !== slots.length) {
      throw new RangeError("UCell set gene entries must name one set slot per gene");
    }
    for (let gene = 0; gene < slots.length; gene++) {
      const slot = slots[gene];
      if (!Number.isSafeInteger(slot) || slot < 0 || slot >= S) throw new RangeError("UCell set slot outside the set genes");
      for (let k = pointers[gene]; k < pointers[gene + 1]; k++) {
        const cell = cells[k];
        if (cell >= cellCount) throw new RangeError("UCell entry outside the cell range");
        setValues[cell * S + slot] = values[k];
      }
    }
  }
  return setValues;
}
function createUcellContext({ cellCount, setValues, setGeneCount, geneCount, sets, maxRank }) {
  const S = setGeneCount;
  if (!(setValues instanceof Float32Array) || setValues.length !== cellCount * S) {
    throw new TypeError("UCell set values must be a Float32Array of cells × set genes");
  }
  const rankCap = Math.min(maxRank, geneCount);
  for (const members of sets) {
    if (!(rankCap > (members.length + 1) / 2)) {
      throw new RangeError(`UCell's max rank (${rankCap}) must exceed half of one more than a set's ${formatCountOf(members.length, "gene")}`);
    }
  }
  const sorted = new Float32Array(cellCount * S);
  const slotOf = new Uint16Array(cellCount * S);
  const order = new Array(S);
  for (let c = 0; c < cellCount; c++) {
    const base = c * S;
    for (let s = 0; s < S; s++) order[s] = s;
    order.sort((x, y) => {
      const vx = setValues[base + x];
      const vy = setValues[base + y];
      const missingX = vx !== vx;
      const missingY = vy !== vy;
      if (missingX || missingY) return missingX - missingY || x - y;
      return vx - vy || x - y;
    });
    for (let k = 0; k < S; k++) {
      sorted[base + k] = setValues[base + order[k]];
      slotOf[base + order[k]] = k;
    }
  }
  return {
    cellCount,
    S,
    geneCount,
    sets,
    maxRank: rankCap,
    sorted,
    slotOf,
    setValues,
    greaterDiff: new Int32Array(cellCount * (S + 1)),
    equalDiff: new Int32Array(cellCount * (S + 1)),
    stored: new Uint32Array(cellCount)
  };
}
function bound(sorted, base, S, v, strict) {
  let lo = 0;
  let hi = S;
  while (lo < hi) {
    const mid = lo + hi >> 1;
    const u = sorted[base + mid];
    if (strict ? u < v : u <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function ucellAddGenes(context, { pointers, cells, values }) {
  const { S, sorted, greaterDiff, equalDiff, stored, cellCount } = context;
  const width = S + 1;
  const last = pointers[pointers.length - 1];
  for (let e = 0; e < last; e++) {
    const c = cells[e];
    if (c >= cellCount) throw new RangeError("UCell entry outside the cell range");
    const v = values[e];
    stored[c]++;
    if (!Number.isFinite(v)) continue;
    const base = c * S;
    const a = bound(sorted, base, S, v, true);
    const b = a === S || sorted[base + a] !== v ? a : bound(sorted, base, S, v, false);
    const row = c * width;
    if (a > 0) {
      greaterDiff[row]++;
      greaterDiff[row + a]--;
    }
    if (b > a) {
      equalDiff[row + a]++;
      equalDiff[row + b]--;
    }
  }
}
function ucellFinish(context) {
  const { S, sorted, slotOf, greaterDiff, equalDiff, stored, cellCount, geneCount, sets, maxRank, setValues } = context;
  const width = S + 1;
  const scores = new Float32Array(cellCount * sets.length);
  const greater = new Float64Array(S);
  const equal = new Float64Array(S);
  for (let c = 0; c < cellCount; c++) {
    const base = c * S;
    const row = c * width;
    const zeros = geneCount - stored[c];
    const a0 = bound(sorted, base, S, 0, true);
    const b0 = bound(sorted, base, S, 0, false);
    let runningGreater = 0;
    let runningEqual = 0;
    for (let k = 0; k < S; k++) {
      runningGreater += greaterDiff[row + k] + (k < a0 ? zeros : 0);
      runningEqual += equalDiff[row + k];
      greater[k] = runningGreater;
      equal[k] = runningEqual + (k >= a0 && k < b0 ? zeros : 0);
    }
    for (let set = 0; set < sets.length; set++) {
      const members = sets[set];
      let rankSum = 0;
      let missing = false;
      for (const s of members) {
        if (!Number.isFinite(setValues[base + s])) {
          missing = true;
          break;
        }
        const k = slotOf[base + s];
        const rank = greater[k] + (equal[k] + 1) / 2;
        rankSum += rank >= maxRank ? maxRank : rank;
      }
      const size = members.length;
      const fewest = size * (size + 1) / 2;
      scores[c * sets.length + set] = missing ? NaN : 1 - (rankSum - fewest) / (size * maxRank - fewest);
    }
  }
  return scores;
}

// assets/js/app/analysis/operations/worker-tasks.js
function createWorkerTasks() {
  const geneRoutes = /* @__PURE__ */ new Map();
  function openGeneRoute(payload) {
    const { route, generation, port } = payload ?? {};
    if (typeof route !== "string" || route.length === 0 || !Number.isSafeInteger(generation) || generation < 0 || !(port instanceof MessagePort)) {
      throw new TypeError("GENE_ROUTE_OPEN: payload must be {route, generation, port}");
    }
    closeGeneRoute({ route });
    const inbox = { generation, port, delivered: /* @__PURE__ */ new Map(), waiting: /* @__PURE__ */ new Map() };
    port.onmessage = (event) => {
      const { id, generation: sentFor, ...data } = event.data;
      if (geneRoutes.get(route) !== inbox || sentFor !== inbox.generation) return;
      const waiter = inbox.waiting.get(id);
      if (waiter === void 0) {
        inbox.delivered.set(id, data);
      } else {
        inbox.waiting.delete(id);
        waiter.resolve(data);
      }
    };
    geneRoutes.set(route, inbox);
    return { route, generation };
  }
  function closeGeneRoute(payload) {
    const route = payload?.route;
    const inbox = geneRoutes.get(route);
    if (inbox === void 0) return { released: false };
    geneRoutes.delete(route);
    inbox.port.close();
    for (const { reject } of inbox.waiting.values()) {
      reject(new Error(`The gene route '${route}' was closed before its genes arrived`));
    }
    return { released: true };
  }
  function takeDelivery2(delivery) {
    const { route, id, generation } = delivery ?? {};
    const inbox = geneRoutes.get(route);
    if (inbox === void 0) {
      return Promise.reject(new Error(`No gene route '${String(route)}' is open in this worker`));
    }
    if (generation !== inbox.generation) return Promise.resolve(null);
    const data = inbox.delivered.get(id);
    if (data !== void 0) {
      inbox.delivered.delete(id);
      return Promise.resolve(data);
    }
    return new Promise((resolve, reject) => inbox.waiting.set(id, { resolve, reject }));
  }
  let markerContext = null;
  function setMarkerContext(payload) {
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("MARKERS_SET_CONTEXT: payload must be an object");
    }
    const { codes, codeToGroupIndex, groupCount, tested, reference } = payload;
    if (!(tested instanceof Uint8Array) || tested.length !== groupCount) {
      throw new TypeError("MARKERS_SET_CONTEXT: tested must be a Uint8Array of one flag per group");
    }
    if (!Number.isSafeInteger(reference) || reference < -1 || reference >= groupCount) {
      throw new RangeError("MARKERS_SET_CONTEXT: reference must be -1 or a group index");
    }
    if (!isCategoricalCodes(codes) || codes.length === 0) {
      throw new TypeError(
        "MARKERS_SET_CONTEXT: codes must be non-empty categorical codes"
      );
    }
    if (!(codeToGroupIndex instanceof Int32Array) || codeToGroupIndex.length === 0) {
      throw new TypeError(
        "MARKERS_SET_CONTEXT: codeToGroupIndex must be a non-empty Int32Array"
      );
    }
    if (!Number.isSafeInteger(groupCount) || groupCount <= 0) {
      throw new RangeError(
        "MARKERS_SET_CONTEXT: groupCount must be a positive integer"
      );
    }
    for (let i = 0; i < codeToGroupIndex.length; i++) {
      const groupIndex = codeToGroupIndex[i];
      if (groupIndex < -1 || groupIndex >= groupCount) {
        throw new RangeError(
          `MARKERS_SET_CONTEXT: code ${i} maps outside groupCount`
        );
      }
    }
    const nCells = codes.length;
    const cellGroupIndex = groupCount <= 32767 ? new Int16Array(nCells) : new Int32Array(nCells);
    cellGroupIndex.fill(-1);
    const missingCode = missingCategoryCode(codes);
    const mapLen = codeToGroupIndex.length;
    for (let i = 0; i < nCells; i++) {
      const code = codes[i];
      if (code !== missingCode && code < mapLen) {
        const gi = codeToGroupIndex[code];
        cellGroupIndex[i] = gi;
      }
    }
    markerContext = createGroupingContext(cellGroupIndex, groupCount, { tested, reference });
    return { ok: true, cells: nCells, groups: groupCount };
  }
  function computeMarkerGenes(payload) {
    if (!markerContext?.cellGroupIndex) {
      throw new Error("MARKERS_COMPUTE_GENES: marker context not set");
    }
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("MARKERS_COMPUTE_GENES: payload must be an object");
    }
    const {
      columns,
      method,
      minCells,
      pConvention,
      foldChange
    } = payload;
    if (!Array.isArray(columns) || columns.length === 0) {
      throw new TypeError("MARKERS_COMPUTE_GENES: columns must be a non-empty array");
    }
    for (const values of columns) {
      if (!(values instanceof Float32Array) && !isGeneSample(values)) {
        throw new TypeError(
          "MARKERS_COMPUTE_GENES: each column must be a Float32Array or a sample {length, indices, values}"
        );
      }
      if (values.length !== markerContext.cellGroupIndex.length) {
        throw new RangeError(
          "MARKERS_COMPUTE_GENES: column length must exactly match marker context"
        );
      }
    }
    if (!TEST_METHODS.includes(method)) {
      throw new RangeError(
        `MARKERS_COMPUTE_GENES: method must be one of ${TEST_METHODS.join(", ")}`
      );
    }
    if (!P_CONVENTIONS.includes(pConvention)) {
      throw new RangeError(
        `MARKERS_COMPUTE_GENES: pConvention must be one of ${P_CONVENTIONS.join(", ")}`
      );
    }
    if (foldChange === null || typeof foldChange !== "object" || foldChange.mode !== "stored" && foldChange.mode !== "log1p") {
      throw new TypeError("MARKERS_COMPUTE_GENES: foldChange must name a mode, stored or log1p");
    }
    if (!Number.isSafeInteger(minCells) || minCells <= 0) {
      throw new RangeError(
        "MARKERS_COMPUTE_GENES: minCells must be a positive integer"
      );
    }
    const genes = columns.length;
    const { groupCount } = markerContext;
    const packed = {
      genes,
      groupCount,
      pValues: new Float64Array(genes * groupCount),
      scores: new Float32Array(genes * groupCount),
      auroc: new Float32Array(genes * groupCount),
      log2FoldChange: new Float32Array(genes * groupCount),
      meanInGroup: new Float32Array(genes * groupCount),
      meanOutGroup: new Float32Array(genes * groupCount),
      percentInGroup: new Float32Array(genes * groupCount),
      percentOutGroup: new Float32Array(genes * groupCount),
      nIn: new Uint32Array(genes * groupCount),
      nOut: new Uint32Array(genes * groupCount),
      nAll: new Uint32Array(genes),
      moments: new Float64Array(genes * 4)
    };
    const options = {
      method,
      minCells,
      pConvention,
      foldChange: { pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT, ...foldChange }
    };
    for (let gene = 0; gene < genes; gene++) {
      const result = groupMarkers(geneSampleOf(columns[gene], 0), markerContext, options);
      const at = gene * groupCount;
      packed.pValues.set(result.pValues, at);
      packed.scores.set(result.scores, at);
      packed.auroc.set(result.auroc, at);
      packed.log2FoldChange.set(result.log2FoldChange, at);
      packed.meanInGroup.set(result.meanInGroup, at);
      packed.meanOutGroup.set(result.meanOutGroup, at);
      packed.percentInGroup.set(result.percentInGroup, at);
      packed.percentOutGroup.set(result.percentOutGroup, at);
      packed.nIn.set(result.nIn, at);
      packed.nOut.set(result.nOut, at);
      packed.nAll[gene] = result.nAll;
      const { mean: mean3, m2, nonZero, n } = result.column;
      packed.moments.set([mean3, m2, nonZero, n], gene * 4);
    }
    return packed;
  }
  let ucellContext = null;
  function requireUcellContext(type) {
    if (ucellContext === null) throw new Error(`${type}: no UCell context is held`);
    return ucellContext;
  }
  function runTask2(type, task) {
    const payload = transformedTask(task);
    switch (type) {
      case "GENE_ROUTE_OPEN":
        return openGeneRoute(payload);
      case "GENE_ROUTE_CLOSE":
        return closeGeneRoute(payload);
      // Genes Panel (marker genes) specialized operations (stateful per worker)
      case "MARKERS_SET_CONTEXT":
        return setMarkerContext(payload);
      case "MARKERS_CLEAR_CONTEXT": {
        const released = markerContext !== null;
        markerContext = null;
        return { released };
      }
      case "MARKERS_COMPUTE_GENES":
        return computeMarkerGenes(payload);
      case "UCELL_SET_CONTEXT": {
        const { cellCount, setGeneCount, geneCount, sets, maxRank, slots = null, ranges = null, inline = null } = payload;
        const parts = [];
        if (ranges !== null) parts.push({ slots, ranges });
        if (inline !== null) parts.push(inline);
        ucellContext = createUcellContext({
          cellCount,
          setValues: ucellSetValues(cellCount, setGeneCount, parts),
          setGeneCount,
          geneCount,
          sets,
          maxRank
        });
        return { cells: ucellContext.cellCount };
      }
      case "UCELL_ADD_GENES":
        ucellAddGenes(requireUcellContext(type), payload.ranges);
        return { added: payload.ranges.pointers.length - 1 };
      case "UCELL_CLEAR": {
        const released = ucellContext !== null;
        ucellContext = null;
        return { released };
      }
      case "UCELL_FINISH": {
        const scores = ucellFinish(requireUcellContext(type));
        ucellContext = null;
        return { scores };
      }
      default:
        return executeOperation(type, payload);
    }
  }
  return { runTask: runTask2, takeDelivery: takeDelivery2 };
}

// assets/js/numerics/program.js
var ELEMENTS = Object.freeze({
  f32: Object.freeze({ Type: Float32Array, dtype: "<f4" }),
  f64: Object.freeze({ Type: Float64Array, dtype: "<f8" }),
  i32: Object.freeze({ Type: Int32Array, dtype: "<i4" }),
  u32: Object.freeze({ Type: Uint32Array, dtype: "<u4" }),
  u8: Object.freeze({ Type: Uint8Array, dtype: "|u1" })
});
var BUFFER_ROLES = Object.freeze(["input", "state", "output", "scratch"]);
var TRANSPORTS = Object.freeze(["shared", "handed"]);
var PROGRAM_KEYS = /* @__PURE__ */ new Set(["id", "wasm", "shape", "buffers", "phases", "plan", "workers", "work", "rates", "examples"]);
var PHASE_KEYS = /* @__PURE__ */ new Set(["units", "weight", "writes", "partial", "merged", "run", "merge"]);
var BUFFER_KEYS = /* @__PURE__ */ new Set(["type", "length", "role", "row", "consumed", "over"]);
var EXAMPLE_KEYS = /* @__PURE__ */ new Set(["name", "params", "inputs"]);
var isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var isCount = (value) => Number.isSafeInteger(value) && value >= 0;
var isName = (value) => typeof value === "string" && value.length > 0;
function refuse(id, words) {
  throw new TypeError(`Program '${id}': ${words}`);
}
function requireKnownKeys(id, record, known, what) {
  for (const key of Object.keys(record)) {
    if (!known.has(key)) refuse(id, `${what} has no part named '${key}' (its parts: ${[...known].join(", ")}).`);
  }
}
function requireFunction(id, value, what) {
  if (typeof value !== "function") refuse(id, `${what} must be a function.`);
}
function definedPhase(id, name, phase) {
  const what = `phase '${name}'`;
  if (!isRecord(phase)) refuse(id, `${what} must be a record of units, writes, partial and run.`);
  requireKnownKeys(id, phase, PHASE_KEYS, what);
  requireFunction(id, phase.units, `${what}: units`);
  requireFunction(id, phase.writes, `${what}: writes`);
  requireFunction(id, phase.run, `${what}: run`);
  if (phase.weight !== void 0) requireFunction(id, phase.weight, `${what}: weight`);
  if (phase.merge !== void 0) requireFunction(id, phase.merge, `${what}: merge`);
  const partial = phase.partial ?? 0;
  if (!isCount(partial)) refuse(id, `${what}: partial is how many float64 numbers a unit hands back, 0 or more.`);
  if (phase.merged !== void 0 && phase.merge === void 0) {
    refuse(id, `${what}: merged is the length of what its own merge answers; without a merge a call answers the column sums of its partials.`);
  }
  const merged = phase.merged ?? partial;
  if (!isCount(merged)) refuse(id, `${what}: merged is how many float64 numbers a call answers, 0 or more.`);
  return Object.freeze({ ...phase, partial, merged });
}
function defineProgram(definition) {
  if (!isRecord(definition) || !isName(definition.id)) throw new TypeError("A program has an id: a non-empty string.");
  const { id } = definition;
  requireKnownKeys(id, definition, PROGRAM_KEYS, "a program");
  if (typeof definition.wasm !== "boolean") refuse(id, "wasm says whether its units call the WebAssembly kernels: true or false.");
  requireFunction(id, definition.shape, "shape");
  requireFunction(id, definition.buffers, "buffers");
  requireFunction(id, definition.work, "work");
  if (definition.workers !== void 0) requireFunction(id, definition.workers, "workers");
  if (typeof definition.plan !== "function" || definition.plan.constructor?.name !== "GeneratorFunction") {
    refuse(id, "plan must be a generator function: it yields each phase call and is answered the merged partials.");
  }
  if (!isRecord(definition.phases) || Object.keys(definition.phases).length === 0) refuse(id, "phases must name at least one phase.");
  const phases = {};
  for (const [name, phase] of Object.entries(definition.phases)) phases[name] = definedPhase(id, name, phase);
  const stated = definition.rates ?? Object.fromEntries(TRANSPORTS.map((transport) => [transport, {}]));
  if (!isRecord(stated) || Object.keys(stated).length !== TRANSPORTS.length || TRANSPORTS.some((transport) => !isRecord(stated[transport]))) {
    refuse(id, `rates says, for each of ${TRANSPORTS.join(" and ")} and by phase, the nanoseconds one worker takes for one count of its work.`);
  }
  for (const transport of TRANSPORTS) {
    for (const [name, ns] of Object.entries(stated[transport])) {
      if (!Object.hasOwn(phases, name)) refuse(id, `rates names '${name}', which is not one of its phases.`);
      if (typeof ns !== "number" || !(ns > 0) || !Number.isFinite(ns)) refuse(id, `rates: '${name}' takes ${String(ns)} on ${transport}, not a number of nanoseconds above 0.`);
      if (TRANSPORTS.some((other) => !Object.hasOwn(stated[other], name))) refuse(id, `rates states '${name}' for ${transport} and not for the other transport.`);
    }
  }
  const rates = Object.freeze({ shared: Object.freeze({ ...stated.shared }), handed: Object.freeze({ ...stated.handed }) });
  const examples = definition.examples ?? [];
  if (!Array.isArray(examples)) refuse(id, "examples must be a list of small cases.");
  const names = /* @__PURE__ */ new Set();
  for (const example of examples) {
    if (!isRecord(example) || !isName(example.name)) refuse(id, "each example has a name.");
    requireKnownKeys(id, example, EXAMPLE_KEYS, `example '${example.name}'`);
    if (names.has(example.name)) refuse(id, `two examples are named '${example.name}'.`);
    names.add(example.name);
    if (!isRecord(example.params)) refuse(id, `example '${example.name}': params must be a record.`);
    requireFunction(id, example.inputs, `example '${example.name}': inputs`);
  }
  return Object.freeze({
    id,
    wasm: definition.wasm,
    shape: definition.shape,
    buffers: definition.buffers,
    phases: Object.freeze(phases),
    plan: definition.plan,
    workers: definition.workers,
    work: definition.work,
    rates,
    examples: Object.freeze(examples.map((example) => Object.freeze({ ...example })))
  });
}
function buffersOf(program, S) {
  const { id } = program;
  const declared = program.buffers(S);
  if (!isRecord(declared) || Object.keys(declared).length === 0) refuse(id, "buffers must declare at least one buffer.");
  const specs = {};
  for (const [name, buffer] of Object.entries(declared)) {
    const what = `buffer '${name}'`;
    if (!isRecord(buffer)) refuse(id, `${what} must be a record of type, length and role.`);
    requireKnownKeys(id, buffer, BUFFER_KEYS, what);
    const Type = Object.hasOwn(ELEMENTS, buffer.type) ? ELEMENTS[buffer.type].Type : void 0;
    if (Type === void 0) refuse(id, `${what}: type is one of ${Object.keys(ELEMENTS).join(", ")}, not '${String(buffer.type)}'.`);
    if (!isCount(buffer.length)) refuse(id, `${what}: length is ${String(buffer.length)}, not a whole number of elements.`);
    if (!BUFFER_ROLES.includes(buffer.role)) refuse(id, `${what}: role is one of ${BUFFER_ROLES.join(", ")}, not '${String(buffer.role)}'.`);
    if (buffer.consumed !== void 0 && (buffer.consumed !== true || buffer.role !== "input")) {
      refuse(id, `${what}: consumed is true, and only an input can be consumed.`);
    }
    if (buffer.over !== void 0 && !isName(buffer.over)) refuse(id, `${what}: over names another buffer.`);
    const row = buffer.row ?? 1;
    if (!Number.isSafeInteger(row) || row < 1 || buffer.length % row !== 0) {
      refuse(id, `${what}: row is the elements of one of its rows, a whole number its length (${buffer.length}) is a multiple of, not ${String(row)}.`);
    }
    specs[name] = Object.freeze({
      name,
      type: buffer.type,
      Type,
      length: buffer.length,
      row,
      bytes: buffer.length * Type.BYTES_PER_ELEMENT,
      role: buffer.role,
      consumed: buffer.consumed === true,
      over: buffer.over ?? null
    });
  }
  for (const spec of Object.values(specs)) {
    if (spec.over === null) continue;
    const what = `buffer '${spec.name}'`;
    const under = specs[spec.over];
    if (under === void 0) refuse(id, `${what} is laid over '${spec.over}', which is not a buffer.`);
    if (spec.role === "scratch" || spec.role === "input") refuse(id, `${what}: only a state or an output buffer can be laid over another.`);
    if (under.role === "scratch") refuse(id, `${what} is laid over '${spec.over}', a scratch buffer: every worker has its own.`);
    if (under.over !== null) refuse(id, `${what} is laid over '${spec.over}', which is itself laid over '${under.over}': name that buffer.`);
    if (spec.bytes > under.bytes) refuse(id, `${what} (${formatCountOf(spec.bytes, "byte")}) does not fit over '${spec.over}' (${formatCountOf(under.bytes, "byte")}).`);
  }
  return Object.freeze(specs);
}
function unitsOf(program, name, S) {
  const units = program.phases[name].units(S);
  if (!isCount(units)) refuse(program.id, `phase '${name}': units is ${String(units)}, not a whole number.`);
  return units;
}
function mergeParts(phase, parts, units, out) {
  out.fill(0);
  if (phase.merge !== void 0) {
    phase.merge(parts, units, out);
    return;
  }
  const width = phase.partial;
  for (let u = 0; u < units; u++) {
    const row = u * width;
    for (let column = 0; column < width; column++) out[column] += parts[row + column];
  }
}
function startPlan(program, S, params) {
  const { id } = program;
  const steps = program.plan(S, params);
  return {
    next(merged) {
      const step = merged === void 0 ? steps.next() : steps.next(merged);
      if (step.done) {
        const result = step.value;
        if (!isRecord(result) || !isRecord(result.summary)) refuse(id, "plan must end with { summary, lengths? }: the numbers a person reads of the run.");
        for (const [name2, value] of Object.entries(result.summary)) {
          if (typeof value !== "number") refuse(id, `plan: the summary's '${name2}' is not a number.`);
        }
        const lengths = result.lengths ?? {};
        if (!isRecord(lengths)) refuse(id, "plan: lengths says how many elements of an output were made, by its name.");
        return { done: { summary: { ...result.summary }, lengths: { ...lengths } } };
      }
      const call = step.value;
      if (!Array.isArray(call) || !isName(call[0])) refuse(id, "plan yields a phase call: [phase name, ...numbers].");
      const [name, ...a] = call;
      const phase = Object.hasOwn(program.phases, name) ? program.phases[name] : void 0;
      if (phase === void 0) refuse(id, `plan calls '${name}', which is not one of its phases (${Object.keys(program.phases).join(", ")}).`);
      for (const value of a) {
        if (typeof value !== "number" || !Number.isFinite(value)) refuse(id, `plan calls '${name}' with ${String(value)}: a call's arguments are finite numbers.`);
      }
      return { call: { name, phase, a: Object.freeze(a) } };
    }
  };
}
function outputLengths(program, specs, lengths) {
  const made = {};
  for (const [name, length] of Object.entries(lengths)) {
    const spec = specs[name];
    if (spec === void 0 || spec.role !== "output") refuse(program.id, `plan: lengths names '${name}', which is not an output.`);
    if (!isCount(length) || length > spec.length) refuse(program.id, `plan: output '${name}' is said to hold ${String(length)} of the ${formatCountOf(spec.length, "element")} declared.`);
  }
  for (const spec of Object.values(specs)) {
    if (spec.role === "output") made[spec.name] = lengths[spec.name] ?? spec.length;
  }
  return made;
}
function programOf(programs, id) {
  for (const program of programs) if (program.id === id) return program;
  throw new RangeError(`No program is named '${String(id)}'.`);
}

// assets/js/numerics/engine/control.js
var GENERATION = 0;
var ARRIVED = 1;
var NEXT_UNIT = 2;
var STOP = 3;
var LEAVE = 4;
var HEADER_WORDS = 8;
var STOP_FAILED = 2;
var BARRIER_LOOK_MS = 20;
var wordsBytes = (members) => Math.ceil((HEADER_WORDS + members) / 2) * 8;
function widthsOf(program, S) {
  let parts = 0;
  let merged = 0;
  for (const [name, phase] of Object.entries(program.phases)) {
    parts = Math.max(parts, unitsOf(program, name, S) * phase.partial);
    merged = Math.max(merged, phase.merged);
  }
  return { parts, merged };
}
var Control = class {
  /**
   * @param {SharedArrayBuffer} control
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {number} members - Workers of the gang
   * @param {number} member - This worker
   */
  constructor(control, program, S, members, member) {
    const { parts, merged } = widthsOf(program, S);
    const start = wordsBytes(members);
    this.words = new Int32Array(control, 0, HEADER_WORDS + members);
    this.parts = new Float64Array(control, start, parts);
    this.merged = new Float64Array(control, start + parts * 8, merged);
    this.members = members;
    this.lent = HEADER_WORDS + member;
  }
  /** Whether a stop was asked or a unit failed. */
  stopAsked() {
    return Atomics.load(this.words, STOP) !== 0;
  }
  /** Whether this worker has other work waiting in its message queue. */
  lendAsked() {
    return Atomics.load(this.words, this.lent) !== 0;
  }
  /** This worker's unit threw. */
  fail() {
    Atomics.compareExchange(this.words, STOP, 0, STOP_FAILED);
  }
  /**
   * The next unit of a call of `units`, or -1: none is left, or the gang is
   * stopping.
   *
   * @param {number} units
   * @returns {number}
   */
  take(units) {
    if (this.stopAsked()) return -1;
    const u = Atomics.add(this.words, NEXT_UNIT, 1);
    return u < units ? u : -1;
  }
  /**
   * Arrive at the barrier of a call and wait for every worker, going back
   * to this worker's messages while it is lent. Answers 0 when the gang goes
   * on (`this.merged` then holds the call's answer), else why it leaves
   * (`STOP_ASKED`, `STOP_FAILED`).
   *
   * @param {Readonly<import('../program.js').Phase>|null} phase - Null: a call that answers nothing
   * @param {number} units
   * @returns {Promise<number>}
   */
  async arrive(phase, units) {
    const { words } = this;
    const generation = Atomics.load(words, GENERATION);
    if (Atomics.add(words, ARRIVED, 1) === this.members - 1) {
      let leave = Atomics.load(words, STOP);
      let failure = null;
      if (leave === 0 && phase !== null) {
        try {
          mergeParts(phase, this.parts.subarray(0, units * phase.partial), units, this.merged.subarray(0, phase.merged));
        } catch (error) {
          failure = error;
          this.fail();
          leave = STOP_FAILED;
        }
      }
      Atomics.store(words, LEAVE, leave);
      Atomics.store(words, ARRIVED, 0);
      Atomics.store(words, NEXT_UNIT, 0);
      Atomics.add(words, GENERATION, 1);
      Atomics.notify(words, GENERATION);
      if (failure !== null) throw failure;
      return leave;
    }
    while (Atomics.load(words, GENERATION) === generation) {
      Atomics.wait(words, GENERATION, generation, BARRIER_LOOK_MS);
      if (this.lendAsked()) await yieldToMacrotask();
    }
    return Atomics.load(words, LEAVE);
  }
};

// assets/js/numerics/engine/handoff.js
var HANDOFF_WINDOW = 2;
var HANDOFF_PIECE_BYTES = 2 ** 24;
var crossing = /* @__PURE__ */ new Set();
function pieceLength(Type, row) {
  return Math.max(1, Math.floor(HANDOFF_PIECE_BYTES / Type.BYTES_PER_ELEMENT / row)) * row;
}
function openSender(port, signal = null) {
  let credit = 0;
  let done = false;
  let waiting2 = null;
  let closed = false;
  const settle = (how, reason) => {
    if (waiting2 === null) return;
    const settled = waiting2;
    waiting2 = null;
    settled[how](reason);
  };
  const wait = () => {
    throwIfAborted(signal);
    if (closed) throw new Error("The handed array's port was closed before the array was whole.");
    const next = (
      /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */
      promiseWithResolvers()
    );
    waiting2 = next;
    return next.promise;
  };
  crossing.add(port);
  port.onmessage = (event) => {
    if (event.data?.done === true) done = true;
    else if (Number.isSafeInteger(event.data?.credit) && event.data.credit >= 1) credit += event.data.credit;
    else return;
    settle("resolve");
  };
  const stopWaiting = onAbort(signal, () => settle("reject", abortReason(signal)));
  const close = () => {
    if (closed) return;
    closed = true;
    stopWaiting();
    crossing.delete(port);
    port.onmessage = null;
    port.close();
    settle("reject", new Error("The handed array's port was closed before the array was whole."));
  };
  return {
    async send(offset, values, rows) {
      while (credit === 0) await wait();
      credit--;
      const piece = rows === void 0 ? { offset, values } : { offset, values, rows };
      port.postMessage(piece, rows === void 0 ? [values.buffer] : [values.buffer, rows.buffer]);
    },
    async end(length) {
      port.postMessage({ end: true, length });
      while (!done) await wait();
      close();
    },
    close
  };
}
async function sendArray(port, view, { row = 1, signal = null } = {}) {
  const sender = openSender(port, signal);
  try {
    const step = pieceLength(view.constructor, row);
    for (let offset = 0; offset < view.length; offset += step) {
      await sender.send(offset, view.slice(offset, Math.min(view.length, offset + step)));
    }
    await sender.end(view.length);
  } finally {
    sender.close();
  }
}
function receiveArray(port, onPiece, signal = null) {
  const { promise, resolve, reject } = (
    /** @type {{promise: Promise<number>, resolve: (length: number) => void, reject: (reason: unknown) => void}} */
    promiseWithResolvers()
  );
  let handled = Promise.resolve();
  const close = () => {
    stopWaiting();
    crossing.delete(port);
    port.onmessage = null;
    port.close();
  };
  let stopWaiting = () => {
  };
  crossing.add(port);
  stopWaiting = onAbort(signal, () => {
    close();
    reject(abortReason(signal));
  });
  if (signal?.aborted) return promise;
  port.onmessage = (event) => {
    const piece = event.data;
    handled = handled.then(async () => {
      if (piece.end === true) {
        port.postMessage({ done: true });
        close();
        resolve(piece.length);
        return;
      }
      await onPiece(piece);
      port.postMessage({ credit: 1 });
    }).catch((error) => {
      close();
      reject(error);
    });
  };
  port.postMessage({ credit: HANDOFF_WINDOW });
  return promise;
}

// assets/js/numerics/engine/layout.js
var ARENA_PAGE_BYTES = 65536;
var MEMORY32_BYTES = 65535 * ARENA_PAGE_BYTES;
function makeArena(bytes, { shared, memory, wide = false }) {
  if (memory) {
    const made = makeMemory(Math.ceil(bytes / ARENA_PAGE_BYTES), { shared: true, wide });
    return { buffer: made.buffer, memory: made, wide };
  }
  return { buffer: shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes), memory: null, wide: false };
}
function viewsOf(specs, layout, arena, slot) {
  const v = {};
  const at = {};
  const inArena = layout.scratch.length > 0;
  for (const spec of Object.values(specs)) {
    let offset;
    if (spec.role !== "scratch") {
      offset = layout.at[spec.name];
    } else if (inArena) {
      offset = layout.scratch[slot][spec.name];
    } else {
      v[spec.name] = new spec.Type(spec.length);
      continue;
    }
    at[spec.name] = arena.wide ? BigInt(offset) : offset;
    v[spec.name] = new spec.Type(
      /** @type {ArrayBuffer} */
      arena.buffer,
      offset,
      spec.length
    );
  }
  return { v, at };
}
function joinedRanges(ranges) {
  const sorted = ranges.filter(([from, to]) => to > from).sort((left, right) => left[0] - right[0]);
  const joined = [];
  for (const [from, to] of sorted) {
    const last = joined.at(-1);
    if (last !== void 0 && from <= last[1]) {
      if (to > last[1]) last[1] = to;
    } else {
      joined.push([from, to]);
    }
  }
  return joined;
}
function unitWrites(program, specs, layout, call, S, u) {
  const declared = call.phase.writes(S, call.a, u);
  const where = `Program '${program.id}', phase '${call.name}', unit ${u}`;
  const state = [];
  const output = [];
  if (declared === "scattered") {
    for (const spec of Object.values(specs)) {
      if (spec.role === "output") output.push([layout.at[spec.name], layout.at[spec.name] + spec.bytes]);
    }
    return { scattered: true, state, output: joinedRanges(output) };
  }
  if (!Array.isArray(declared)) throw new TypeError(`${where}: writes must answer a list of [buffer, from, to], or 'scattered'.`);
  for (const entry of declared) {
    if (!Array.isArray(entry) || entry.length !== 3) throw new TypeError(`${where}: a write is [buffer, from, to].`);
    const [name, from, to] = entry;
    const spec = Object.hasOwn(specs, name) ? specs[name] : void 0;
    if (spec === void 0) throw new TypeError(`${where}: writes names '${String(name)}', which is not a buffer.`);
    if (spec.role === "scratch") throw new TypeError(`${where}: writes names scratch '${name}'; a worker's scratch is its own and is not declared.`);
    if (spec.role === "input" && !spec.consumed) throw new TypeError(`${where}: writes names input '${name}', which is not declared consumed.`);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > spec.length) {
      throw new RangeError(`${where}: writes [${from}, ${to}) of '${name}', which holds ${formatCountOf(spec.length, "element")}.`);
    }
    const start = layout.at[name];
    const size = spec.Type.BYTES_PER_ELEMENT;
    (spec.role === "output" ? output : state).push([start + from * size, start + to * size]);
  }
  return { scattered: false, state: joinedRanges(state), output: joinedRanges(output) };
}
function assignedRuns(weights, members) {
  const units = weights.length;
  let total = 0;
  for (let u2 = 0; u2 < units; u2++) total += weights[u2];
  const bounds = new Uint32Array(members + 1);
  let u = 0;
  let before = 0;
  for (let m = 1; m < members; m++) {
    const target = total * m / members;
    while (u < units && before + weights[u] / 2 < target) before += weights[u++];
    bounds[m] = u;
  }
  bounds[members] = units;
  return bounds;
}

// assets/js/numerics/engine/member.js
var PROGRESS_EVERY_MS = 100;
var LEND_EVERY_MS = 50;
var ZERO_UNIT_BYTES = 2 ** 25;
var held = /* @__PURE__ */ new Map();
function releaseMember(chain) {
  const home = held.get(chain);
  if (home === void 0) return false;
  for (const drain of home.drains.values()) drain.abort();
  held.delete(chain);
  return true;
}
var receiving = /* @__PURE__ */ new Map();
function deliverToMember(run, from, message) {
  const to = receiving.get(run);
  if (to === void 0) return;
  if (Array.isArray(to)) to.push([from, message]);
  else to.receive(from, message);
}
var GO_ON = 0;
var LEAVE2 = 1;
var LEND = 2;
async function runUnit(call, c, u, checkpoint) {
  c.part.fill(0);
  const steps = (
    /** @type {any} */
    call.phase.run(c, u, call.a)
  );
  if (steps === void 0 || steps === null || typeof steps.next !== "function") return true;
  for (; ; ) {
    if (steps.next().done) return true;
    const at = checkpoint();
    if (at === LEAVE2) {
      steps.return?.();
      return false;
    }
    if (at === LEND) await yieldToMacrotask();
  }
}
var Mesh = class {
  /**
   * @param {Object} start - The member's start message
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Record<string, any>} v - The member's buffers
   * @param {Uint8Array} bytes - Its arena
   * @param {(peer: number, message: Object, transfer: Transferable[]) => void} toPeer - Posts a message for a peer
   */
  constructor(start, specs, v, bytes, toPeer) {
    this.member = start.member;
    this.members = start.members;
    this.toPeer = toPeer;
    this.specs = specs;
    this.v = v;
    this.bytes = bytes;
    this.arrived = /* @__PURE__ */ new Map();
    this.waiting = null;
    this.spare = Array.from({ length: this.members }, () => []);
    this.owed = Array.from({ length: this.members }, () => []);
    this.missing = /* @__PURE__ */ new Set();
    for (const spec of Object.values(specs)) if (spec.role === "input") this.missing.add(spec.name);
    this.inputs = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */
    promiseWithResolvers();
    if (this.missing.size === 0) this.inputs.resolve();
    if (this.member === 0) this.feed(start.feeds ?? {}, start.links ?? []);
  }
  /** Whether a member comes after this one: the last member passes nothing on. */
  get hasNext() {
    return this.member + 1 < this.members;
  }
  /** Post the next member of the gang a message of an input. */
  toNext(message, transfer = []) {
    this.toPeer(this.member + 1, message, transfer);
  }
  /**
   * Member 0 takes every input: from its port, or from this arena, where an
   * earlier run of the chain left it.
   */
  feed(feeds, links) {
    for (const name of this.missing) {
      const spec = this.specs[name];
      if (Object.hasOwn(feeds, name)) {
        receiveArray(feeds[name], (piece) => this.place(name, piece)).then(() => this.whole(name), (error) => this.inputs.reject(error));
      } else if (links.includes(name)) {
        if (this.hasNext) {
          const step = pieceLength(spec.Type, spec.row);
          for (let offset = 0; offset < spec.length; offset += step) {
            const values = this.v[name].slice(offset, Math.min(spec.length, offset + step));
            this.toNext({ feed: name, offset, values }, [values.buffer]);
          }
        }
        this.whole(name);
      } else {
        this.inputs.reject(new TypeError(`Input '${name}' of the run is neither handed over nor made by an earlier run.`));
      }
    }
  }
  receive(peer, message) {
    if (message.feed !== void 0) {
      if (message.whole === true) this.whole(message.feed);
      else {
        try {
          this.place(message.feed, message);
        } catch (error) {
          this.inputs.reject(error);
        }
      }
      return;
    }
    this.spare[peer].push(...message.back);
    const of = this.arrived.get(message.seq) ?? [];
    of.push(message);
    this.arrived.set(message.seq, of);
    const { waiting: waiting2 } = this;
    if (waiting2 !== null && waiting2.seq === message.seq && of.length === this.members - 1) {
      this.waiting = null;
      this.arrived.delete(message.seq);
      waiting2.resolve(of);
    }
  }
  /**
   * A piece of an input: into this member's arena, then on to the next
   * member. A piece with `rows` holds whole rows, each for the row named.
   *
   * @param {string} name
   * @param {{offset: number, values: any, rows?: Uint32Array}} piece
   */
  place(name, { offset, values, rows }) {
    const spec = this.specs[name];
    if (spec?.role !== "input" || !(values instanceof spec.Type)) throw new TypeError(`A piece of '${String(name)}' is not a piece of one of the run's inputs.`);
    const target = this.v[name];
    if (rows === void 0) {
      target.set(values, offset);
    } else {
      const { row } = spec;
      for (let at = 0; at < rows.length; at++) target.set(values.subarray(at * row, (at + 1) * row), rows[at] * row);
    }
    if (!this.hasNext) return;
    if (rows === void 0) this.toNext({ feed: name, offset, values }, [values.buffer]);
    else this.toNext({ feed: name, offset, values, rows }, [values.buffer, rows.buffer]);
  }
  /** An input is whole here; the next member is told. */
  whole(name) {
    if (this.hasNext) this.toNext({ feed: name, whole: true });
    this.missing.delete(name);
    if (this.missing.size === 0) this.inputs.resolve();
  }
  /** Post `peer` this member's message of call `seq`: the bytes of `ranges`, and its units' partials from unit `first`. */
  send(peer, seq, ranges, first, parts) {
    let total = 0;
    for (const [from, to] of ranges) total += to - from;
    let bytes = null;
    if (total > 0) {
      const spare = this.spare[peer];
      const at = spare.findIndex((buffer2) => buffer2.byteLength >= total);
      const buffer = at >= 0 ? spare.splice(at, 1)[0] : new ArrayBuffer(total);
      bytes = new Uint8Array(buffer, 0, total);
      let filled = 0;
      for (const [from, to] of ranges) {
        bytes.set(this.bytes.subarray(from, to), filled);
        filled += to - from;
      }
    }
    const back = this.owed[peer];
    this.owed[peer] = [];
    const transfer = [parts.buffer, ...back];
    if (bytes !== null) transfer.push(bytes.buffer);
    this.toPeer(peer, { seq, from: this.member, ranges, bytes, first, parts, back }, transfer);
  }
  /**
   * Every peer's message of call `seq`, once all have arrived.
   *
   * @param {number} seq
   * @returns {Promise<Object[]>}
   */
  collect(seq) {
    if (this.members === 1) return Promise.resolve([]);
    const of = this.arrived.get(seq) ?? [];
    if (of.length === this.members - 1) {
      this.arrived.delete(seq);
      return Promise.resolve(of);
    }
    const { promise, resolve } = (
      /** @type {{promise: Promise<Object[]>, resolve: (messages: Object[]) => void}} */
      promiseWithResolvers()
    );
    this.waiting = { seq, resolve };
    return promise;
  }
  /** What a peer wrote into this member's arena; its buffer is owed back to it. */
  apply(message) {
    if (message.bytes === null) return;
    let read = 0;
    for (const [from, to] of message.ranges) {
      this.bytes.set(message.bytes.subarray(read, read + to - from), from);
      read += to - from;
    }
    this.owed[message.from].push(message.bytes.buffer);
  }
};
function weightOf(program, call, S, u) {
  if (call.phase.weight === void 0) return 1;
  const weight = call.phase.weight(S, call.a, u);
  if (typeof weight !== "number" || !(weight >= 0) || !Number.isFinite(weight)) {
    throw new TypeError(`Program '${program.id}', phase '${call.name}', unit ${u}: its weight is ${String(weight)}, not a number of 0 or more.`);
  }
  return weight;
}
function zeroUnits(ranges) {
  const units = [];
  for (const [from, to] of ranges) {
    for (let at = from; at < to; at += ZERO_UNIT_BYTES) units.push([at, Math.min(to, at + ZERO_UNIT_BYTES)]);
  }
  return units;
}
async function runMember(start, { programs, post }) {
  const shared = start.transport === "shared";
  if (shared) return runStarted(start, { programs, post });
  receiving.set(start.run, []);
  try {
    return await runStarted(start, { programs, post });
  } finally {
    receiving.delete(start.run);
  }
}
async function runStarted(start, { programs, post }) {
  const program = programOf(programs, start.program);
  const { params, S, member, members, layout } = start;
  const shared = start.transport === "shared";
  const specs = buffersOf(program, S);
  let home = null;
  if (!shared) {
    home = start.chain === void 0 ? void 0 : held.get(start.chain);
    if (home === void 0) {
      home = { arena: makeArena(layout.bytes, { shared: false, memory: start.memory, wide: start.wide }), drains: /* @__PURE__ */ new Map() };
      if (start.chain !== void 0) held.set(start.chain, home);
    }
    for (const [key, drain] of home.drains) {
      if (!(start.keep ?? []).includes(key)) {
        drain.abort();
        home.drains.delete(key);
      }
    }
  }
  const arena = shared ? start.arena : home.arena;
  const bytes = new Uint8Array(arena.buffer);
  const slot = shared ? member : 0;
  const { v, at } = viewsOf(specs, layout, arena, slot);
  const instance = program.wasm ? (
    /** @type {WebAssembly.Instance} */
    /** @type {unknown} */
    await WebAssembly.instantiate(start.module, { env: { memory: arena.memory } })
  ) : null;
  const x = instance === null ? null : (
    /** @type {Record<string, Function>} */
    instance.exports
  );
  const c = { S, params, a: [], v, x, at, part: new Float64Array(0), member };
  const control = shared ? new Control(start.control, program, S, members, member) : null;
  const mesh = shared ? null : new Mesh(start, specs, v, bytes, (to, message, transfer) => post({ to, message, transfer }, transfer));
  if (mesh !== null) {
    const early = (
      /** @type {Array<[number, Object]>} */
      receiving.get(start.run)
    );
    receiving.set(start.run, mesh);
    for (const [from, message] of early) mesh.receive(from, message);
  }
  {
    if (start.zero) {
      const scratchAt = layout.scratch[slot];
      if (scratchAt !== void 0) {
        for (const spec of Object.values(specs)) {
          if (spec.role === "scratch") bytes.fill(0, scratchAt[spec.name], scratchAt[spec.name] + spec.bytes);
        }
      }
      if (control === null) {
        for (const [from, to] of layout.zero) bytes.fill(0, from, to);
      } else {
        const units = zeroUnits(layout.zero);
        for (let u = control.take(units.length); u >= 0; u = control.take(units.length)) bytes.fill(0, units[u][0], units[u][1]);
        if (await control.arrive(null, 0) !== 0) return { stopped: true };
      }
    }
    if (mesh !== null) await mesh.inputs.promise;
    const phaseMs = {};
    let calls = 0;
    let lastProgress = -Infinity;
    let lastLent = performance.now();
    const sharedCheckpoint = () => control.stopAsked() ? LEAVE2 : control.lendAsked() ? LEND : GO_ON;
    const handedCheckpoint = () => {
      const now = performance.now();
      if (now - lastLent < LEND_EVERY_MS) return GO_ON;
      lastLent = now;
      return LEND;
    };
    const steps = startPlan(program, S, params);
    let step = steps.next();
    while (step.call !== void 0) {
      const { call } = step;
      const startedAt = performance.now();
      const units = unitsOf(program, call.name, S);
      const width = call.phase.partial;
      c.a = call.a;
      c.part = new Float64Array(width);
      const merged = new Float64Array(call.phase.merged);
      if (control !== null) {
        let failure = null;
        for (let u = control.take(units); u >= 0; u = control.take(units)) {
          try {
            if (!await runUnit(call, c, u, sharedCheckpoint)) break;
          } catch (error) {
            failure = error;
            control.fail();
            break;
          }
          control.parts.set(c.part, u * width);
          if (control.lendAsked()) await yieldToMacrotask();
        }
        const leave = await control.arrive(call.phase, units);
        if (failure !== null) throw failure;
        if (leave !== 0) return { stopped: true };
        merged.set(control.merged.subarray(0, merged.length));
      } else {
        const scattered = units > 0 && call.phase.writes(S, call.a, 0) === "scattered";
        const bounds = scattered ? Uint32Array.from({ length: members + 1 }, (_, m) => m === 0 ? 0 : units) : assignedRuns(Float64Array.from({ length: units }, (_, u) => weightOf(program, call, S, u)), members);
        const first = bounds[member];
        const end = bounds[member + 1];
        const parts = new Float64Array(units * width);
        const state = [];
        const output = [];
        for (let u = first; u < end; u++) {
          await runUnit(call, c, u, handedCheckpoint);
          parts.set(c.part, u * width);
          const writes = unitWrites(program, specs, layout, call, S, u);
          state.push(...writes.state);
          if (!writes.scattered) output.push(...writes.output);
          if (handedCheckpoint() === LEND) await yieldToMacrotask();
        }
        const toPeers = joinedRanges(state);
        const toKeeper = joinedRanges([...state, ...output]);
        for (let peer = 0; peer < members; peer++) {
          if (peer !== member) mesh.send(peer, calls, peer === 0 ? toKeeper : toPeers, first, parts.slice(first * width, end * width));
        }
        for (const message of await mesh.collect(calls)) {
          mesh.apply(message);
          parts.set(message.parts, message.first * width);
        }
        mergeParts(call.phase, parts, units, merged);
      }
      const now = performance.now();
      phaseMs[call.name] = (phaseMs[call.name] ?? 0) + (now - startedAt);
      calls++;
      if (member === 0 && now - lastProgress >= PROGRESS_EVERY_MS) {
        lastProgress = now;
        post({ progress: { phase: call.name, a: [...call.a], calls } });
      }
      step = steps.next(merged);
    }
    const lengths = outputLengths(program, specs, step.done.lengths);
    if (mesh !== null && member === 0) {
      for (const [name, port] of Object.entries(start.drains ?? {})) {
        const drain = new AbortController();
        home.drains.set(`${start.step ?? 0}:${name}`, drain);
        sendArray(port, v[name].subarray(0, lengths[name]), { row: specs[name].row, signal: drain.signal }).catch((error) => {
          if (!isCancellation(error)) post({ failure: String(error?.message ?? error) });
        });
      }
    }
    return { summary: step.done.summary, lengths, phaseMs };
  }
}

// assets/js/numerics/programs/neighbor-exact.js
var ROW_UNIT_MOST = 2 ** 14;
var ROW_UNIT_LEAST = 2 ** 8;
var ROW_UNITS_WANTED = 64;
var EXACT_BLOCK = 256;
var EXACT_CALL_DISTANCES = 2 ** 22;
function refuse2(words) {
  throw new RangeError(`Program 'neighbor-exact': ${words}`);
}
function rowUnitOf(n) {
  let rows = ROW_UNIT_LEAST;
  while (rows < ROW_UNIT_MOST && rows * ROW_UNITS_WANTED < n) rows *= 2;
  return rows;
}
var rowsOf = (S, u) => [u * S.rowUnit, Math.min(S.n, (u + 1) * S.rowUnit)];
var nonePointer = (at) => at.latent - at.latent;
function exampleLatent(rng, n, d) {
  const centres = Float32Array.from({ length: 5 * d }, () => rng.unit() * 12);
  const latent = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    const centre = rng.below(5) * d;
    for (let t = 0; t < d; t++) latent[i * d + t] = centres[centre + t] + rng.unit() + rng.unit() - 1;
  }
  return latent;
}
var FINITE_PHASE = Object.freeze({
  units: (S) => S.rowUnits,
  writes: (S, a, u) => [["finite", ...rowsOf(S, u)]],
  partial: 1,
  run(c, u) {
    const [from, to] = rowsOf(c.S, u);
    c.part[0] = c.x.finite_rows(c.at.latent, c.S.d, from, to, c.at.finite);
  }
});
var NEIGHBOR_EXACT = defineProgram({
  id: "neighbor-exact",
  wasm: true,
  shape(params, lengths) {
    const { d, k } = params;
    for (
      const [name, value] of
      /** @type {const} */
      [["d", d], ["k", k]]
    ) {
      if (!Number.isSafeInteger(value) || value < 1) refuse2(`${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    if (lengths.latent % d !== 0) refuse2(`the latent holds ${formatCountOf(lengths.latent, "value")}, which is no whole number of rows of ${d}.`);
    const n = lengths.latent / d;
    const rowUnit = rowUnitOf(n);
    return { n, d, k, rowUnit, rowUnits: Math.ceil(n / rowUnit) };
  },
  buffers: (S) => ({
    latent: { type: "f32", length: S.n * S.d, role: "input", row: S.d },
    finite: { type: "u8", length: S.n, role: "state" },
    knnIndices: { type: "i32", length: S.n * S.k, role: "output", row: S.k },
    knnDistances: { type: "f32", length: S.n * S.k, role: "output", row: S.k },
    // A unit's rows as they fill: an output is written once, never read.
    rowsI: { type: "i32", length: S.rowUnit * S.k, role: "scratch" },
    rowsD: { type: "f32", length: S.rowUnit * S.k, role: "scratch" },
    count: { type: "i32", length: S.rowUnit, role: "scratch" },
    head: { type: "f32", length: EXACT_BLOCK, role: "scratch" }
  }),
  phases: {
    finite: FINITE_PHASE,
    // The rows of a unit against every row, a stretch of rows a kernel call.
    search: {
      units: (S) => S.rowUnits,
      weight: (S, a, u) => rowsOf(S, u)[1] - rowsOf(S, u)[0],
      writes: (S, a, u) => {
        const [from, to] = rowsOf(S, u);
        return [["knnIndices", from * S.k, to * S.k], ["knnDistances", from * S.k, to * S.k]];
      },
      *run(c, u) {
        const { n, d, k } = c.S;
        const { count: count2, rowsI, rowsD, knnIndices, knnDistances } = c.v;
        const [from, to] = rowsOf(c.S, u);
        const queries = to - from;
        count2.fill(0, 0, queries);
        const step = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
        const none = nonePointer(c.at);
        for (let j0 = 0; j0 < n; j0 += step) {
          c.x.exact_rows(
            c.at.latent,
            d,
            k,
            none,
            c.at.finite,
            none,
            from,
            queries,
            j0,
            Math.min(n, j0 + step),
            none,
            c.at.rowsI,
            c.at.rowsD,
            0,
            c.at.count,
            c.at.head
          );
          yield;
        }
        for (let t = 0; t < queries; t++) {
          const held2 = count2[t];
          const out = (from + t) * k;
          knnIndices.set(rowsI.subarray(t * k, t * k + held2), out);
          knnDistances.set(rowsD.subarray(t * k, t * k + held2), out);
          knnIndices.fill(-1, out + held2, out + k);
          knnDistances.fill(Infinity, out + held2, out + k);
        }
      }
    }
  },
  *plan(S) {
    const m = (yield ["finite"])[0];
    yield ["search"];
    return {
      summary: {
        cells: m,
        nonFinite: S.n - m,
        rounds: 0,
        evaluations: m * Math.max(0, m - 1),
        recallMean: 1,
        recallP1: 1,
        recallSampled: 0,
        distanceRatioMean: 1,
        distanceRatioMost: 1
      }
    };
  },
  work: (S) => [{ phase: "search", count: S.n * S.n * S.d }],
  // One worker's nanoseconds for one count, as the slowest engine ran it (measured: developer doc 40); the few
  // cells it searches cross threads in no time on either transport.
  rates: {
    shared: { search: 0.29 },
    handed: { search: 0.29 }
  },
  examples: [
    {
      name: "clusters, duplicate cells, rows that are not finite",
      params: { d: 13, k: 6 },
      inputs: (rng) => {
        const latent = exampleLatent(rng, 600, 13);
        for (let copy = 0; copy < 12; copy++) latent.copyWithin((30 + 40 * copy) * 13, 0, 13);
        latent[77 * 13 + 12] = NaN;
        latent[599 * 13] = -Infinity;
        return { latent };
      }
    },
    {
      name: "two dimensions",
      params: { d: 2, k: 4 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 260, 2) })
    },
    {
      name: "fewer cells than neighbours",
      params: { d: 3, k: 8 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 5, 3) })
    },
    {
      name: "one cell",
      params: { d: 4, k: 3 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 1, 4) })
    },
    {
      name: "no cell",
      params: { d: 4, k: 3 },
      inputs: () => ({ latent: new Float32Array(0) })
    }
  ]
});

// assets/js/numerics/programs/fuzzy-graph.js
var ROW_RANGES = 256;
var TARGET_RANGES = 16;
var SCAN_ENTRIES = 2 ** 22;
var SIGMA_STEPS = 64;
var SIGMA_TOLERANCE = 1e-5;
var SIGMA_MEAN_SHARE = 1e-3;
var LARGEST_FLOAT32 = 34028234663852886e22;
var LN2 = log(2);
function refuse3(words) {
  throw new RangeError(`Program 'fuzzy-graph': ${words}`);
}
var rangeOf = (n, parts, u) => [Math.floor(u * n / parts), Math.floor((u + 1) * n / parts)];
function boundsOf(counts, units) {
  const bounds = [0];
  for (let u = 0; u < units; u++) bounds.push(bounds[u] + counts[u]);
  return bounds;
}
function countsThenSums(width) {
  return (parts, units, out) => {
    for (let u = 0; u < units; u++) {
      out[u] = parts[u * width];
      for (let column = 1; column < width; column++) out[units + column - 1] += parts[u * width + column];
    }
  };
}
function unionRow(i, k, v, write, out) {
  const { knnIndices, strength, inStart, inEntry, ownIndex, ownValue, indices, data } = v;
  const row = i * k;
  let own = 0;
  for (let column = 0; column < k; column++) {
    const j = knnIndices[row + column];
    if (j < 0) break;
    const value = strength[row + column];
    let at = own++;
    for (; at > 0 && ownIndex[at - 1] > j; at--) {
      ownIndex[at] = ownIndex[at - 1];
      ownValue[at] = ownValue[at - 1];
    }
    ownIndex[at] = j;
    ownValue[at] = value;
  }
  let next = 0;
  for (let p = inStart[i], end = inStart[i + 1]; p < end; p++) {
    const entry = inEntry[p];
    const source = entry / k | 0;
    for (; next < own && ownIndex[next] < source; next++) {
      if (ownValue[next] === 0) continue;
      if (write) {
        indices[out] = ownIndex[next];
        data[out] = ownValue[next];
      }
      out++;
    }
    let value = strength[entry];
    if (next < own && ownIndex[next] === source) {
      const mine = ownValue[next++];
      value = Math.fround(Math.fround(mine + value) - Math.fround(mine * value));
    }
    if (value === 0) continue;
    if (write) {
      indices[out] = source;
      data[out] = value;
    }
    out++;
  }
  for (; next < own; next++) {
    if (ownValue[next] === 0) continue;
    if (write) {
      indices[out] = ownIndex[next];
      data[out] = ownValue[next];
    }
    out++;
  }
  return out;
}
function rowWrites(pointers, entries) {
  return (S, a, u) => {
    const [from, to] = rangeOf(S.n, ROW_RANGES, u);
    return [
      [pointers, from, u === ROW_RANGES - 1 ? S.n + 1 : to],
      ...entries.map((name) => (
        /** @type {[string, number, number]} */
        [name, a[u], a[u + 1]]
      ))
    ];
  };
}
function exampleLists(rng, { n, d, k, duplicates = 0, fewer = 0, empty = 0 }) {
  const latent = exampleLatent(rng, n, d);
  for (let copy = 1; copy <= duplicates && copy < n; copy++) latent.copyWithin(copy * d, 0, d);
  const knnIndices = new Int32Array(n * k).fill(-1);
  const knnDistances = new Float32Array(n * k).fill(Infinity);
  const distance = new Float32Array(n);
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let t = 0; t < d; t++) {
        const difference = Math.fround(latent[i * d + t] - latent[j * d + t]);
        sum = Math.fround(sum + Math.fround(difference * difference));
      }
      distance[j] = sum;
      order[j] = j;
    }
    const nearest = Array.from(order).filter((j) => j !== i).sort((left, right) => distance[left] - distance[right] || left - right);
    for (let column = 0; column < k && column < nearest.length; column++) {
      knnIndices[i * k + column] = nearest[column];
      knnDistances[i * k + column] = distance[nearest[column]];
    }
  }
  for (let cut = 0; cut < fewer && n > 0; cut++) {
    const i = rng.below(n);
    const kept = rng.below(k);
    knnIndices.fill(-1, i * k + kept, (i + 1) * k);
    knnDistances.fill(Infinity, i * k + kept, (i + 1) * k);
  }
  for (let gone = 0; gone < empty && n > 0; gone++) {
    const i = rng.below(n);
    knnIndices.fill(-1, i * k, (i + 1) * k);
    knnDistances.fill(Infinity, i * k, (i + 1) * k);
    for (let row = 0; row < n; row++) {
      let kept = 0;
      for (let column = 0; column < k; column++) {
        const j = knnIndices[row * k + column];
        if (j < 0 || j === i) continue;
        knnIndices[row * k + kept] = j;
        knnDistances[row * k + kept++] = knnDistances[row * k + column];
      }
      knnIndices.fill(-1, row * k + kept, (row + 1) * k);
      knnDistances.fill(Infinity, row * k + kept, (row + 1) * k);
    }
  }
  return { knnIndices, knnDistances };
}
var FUZZY_GRAPH = defineProgram({
  id: "fuzzy-graph",
  wasm: false,
  shape(params, lengths) {
    const { nNeighbors } = params;
    if (!Number.isSafeInteger(nNeighbors) || nNeighbors < 2) refuse3(`nNeighbors is ${String(nNeighbors)}, not a whole number of 2 or more (it counts the cell itself).`);
    const k = nNeighbors - 1;
    if (lengths.knnIndices % k !== 0 || lengths.knnDistances !== lengths.knnIndices) {
      refuse3(`the lists hold ${formatCountOf(lengths.knnIndices, "index", "indices")} and ${formatCountOf(lengths.knnDistances, "distance")}, which are not rows of ${k} of each.`);
    }
    const n = lengths.knnIndices / k;
    if (2 * n * k > 2 ** 31 - 1) refuse3(`${formatCountOf(n, "cell")} with ${formatCountOf(k, "neighbour")} each can make more entries than a 32-bit row pointer counts.`);
    return { n, k, targets: Math.ceil(n / TARGET_RANGES) };
  },
  buffers: (S) => ({
    knnIndices: { type: "i32", length: S.n * S.k, role: "input", row: S.k },
    knnDistances: { type: "f32", length: S.n * S.k, role: "input", row: S.k },
    // Each list entry's directed strength.
    strength: { type: "f32", length: S.n * S.k, role: "state" },
    // The entries that list each cell: cell j's are inEntry[inStart[j] … inStart[j + 1]), ascending.
    inStart: { type: "i32", length: S.n + 1, role: "state" },
    inEntry: { type: "i32", length: S.n * S.k, role: "state" },
    indptr: { type: "i32", length: S.n + 1, role: "output" },
    indices: { type: "i32", length: 2 * S.n * S.k, role: "output" },
    data: { type: "f32", length: 2 * S.n * S.k, role: "output" },
    distancesIndptr: { type: "i32", length: S.n + 1, role: "output" },
    // Written last, where the strengths and the incoming entries were: both are dead by then.
    distancesIndices: { type: "i32", length: S.n * S.k, role: "output", over: "inEntry" },
    distancesData: { type: "f32", length: S.n * S.k, role: "output", over: "strength" },
    distance: { type: "f32", length: S.k, role: "scratch" },
    cursor: { type: "i32", length: S.targets, role: "scratch" },
    ownIndex: { type: "i32", length: S.k, role: "scratch" },
    ownValue: { type: "f32", length: S.k, role: "scratch" }
  }),
  phases: {
    // Each row's rho and sigma, and from them the strength of each of its entries.
    sigma: {
      units: () => ROW_RANGES,
      writes: (S, a, u) => {
        const [from, to] = rangeOf(S.n, ROW_RANGES, u);
        return [["strength", from * S.k, to * S.k]];
      },
      partial: 3,
      merged: ROW_RANGES + 2,
      merge: countsThenSums(3),
      run(c, u) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, strength, distance } = c.v;
        const [from, to] = rangeOf(n, ROW_RANGES, u);
        const target = log(k + 1) / LN2;
        let entries = 0;
        let steps = 0;
        let atLimit = 0;
        for (let i = from; i < to; i++) {
          const row = i * k;
          let count2 = 0;
          let sum = 0;
          let rho = 0;
          for (; count2 < k && knnIndices[row + count2] >= 0; count2++) {
            const d = Math.fround(Math.sqrt(knnDistances[row + count2]));
            distance[count2] = d;
            sum += d;
            if (rho === 0 && d > 0) rho = d;
          }
          entries += count2;
          if (rho === 0) {
            strength.fill(1, row, row + count2);
            continue;
          }
          let low = 0;
          let high = LARGEST_FLOAT32;
          let middle = 1;
          let step = 0;
          for (; step < SIGMA_STEPS; step++) {
            let total = 0;
            for (let column = 0; column < count2; column++) {
              const beyond = Math.fround(distance[column] - rho);
              total += beyond > 0 ? exp(-(beyond / middle)) : 1;
            }
            if (Math.abs(total - target) < SIGMA_TOLERANCE) break;
            if (total > target) {
              high = middle;
              middle = (low + high) / 2;
            } else {
              low = middle;
              if (high >= LARGEST_FLOAT32) middle *= 2;
              else middle = (low + high) / 2;
            }
          }
          steps += step;
          if (step === SIGMA_STEPS) atLimit++;
          let sigma = Math.fround(middle);
          const floor = SIGMA_MEAN_SHARE * Math.fround(sum / (count2 + 1));
          if (sigma < floor) sigma = Math.fround(floor);
          for (let column = 0; column < count2; column++) {
            const beyond = Math.fround(distance[column] - rho);
            strength[row + column] = beyond > 0 ? Math.fround(exp(-Math.fround(beyond / sigma))) : 1;
          }
        }
        c.part[0] = entries;
        c.part[1] = steps;
        c.part[2] = atLimit;
      }
    },
    // How many entries list each cell of a range of cells, left at inStart[cell + 1].
    inCount: {
      units: () => TARGET_RANGES,
      writes: (S, a, u) => {
        const [from, to] = rangeOf(S.n, TARGET_RANGES, u);
        return [["inStart", from + 1, to + 1]];
      },
      partial: 1,
      merged: TARGET_RANGES,
      merge: countsThenSums(1),
      *run(c, u) {
        const { n, k } = c.S;
        const { knnIndices, inStart, cursor } = c.v;
        const [from, to] = rangeOf(n, TARGET_RANGES, u);
        cursor.fill(0, 0, to - from);
        const entries = n * k;
        for (let start = 0; start < entries; start += SCAN_ENTRIES) {
          const end = Math.min(entries, start + SCAN_ENTRIES);
          for (let entry = start; entry < end; entry++) {
            const j = knnIndices[entry];
            if (j >= from && j < to) cursor[j - from]++;
          }
          yield;
        }
        let total = 0;
        for (let j = from; j < to; j++) {
          inStart[j + 1] = cursor[j - from];
          total += cursor[j - from];
        }
        c.part[0] = total;
      }
    },
    // The entries themselves, by the cell they list; a range's begin at the call's argument of its unit.
    inFill: {
      units: () => TARGET_RANGES,
      writes: (S, a, u) => {
        const [from, to] = rangeOf(S.n, TARGET_RANGES, u);
        return [["inStart", from + 1, to + 1], ["inEntry", a[u], a[u + 1]]];
      },
      *run(c, u, a) {
        const { n, k } = c.S;
        const { knnIndices, inStart, inEntry, cursor } = c.v;
        const [from, to] = rangeOf(n, TARGET_RANGES, u);
        let running = a[u];
        for (let j = from; j < to; j++) {
          cursor[j - from] = running;
          running += inStart[j + 1];
          inStart[j + 1] = running;
        }
        const entries = n * k;
        for (let start = 0; start < entries; start += SCAN_ENTRIES) {
          const end = Math.min(entries, start + SCAN_ENTRIES);
          for (let entry = start; entry < end; entry++) {
            const j = knnIndices[entry];
            if (j >= from && j < to) inEntry[cursor[j - from]++] = entry;
          }
          yield;
        }
      }
    },
    // How many entries the union rows of a range of rows hold.
    degree: {
      units: () => ROW_RANGES,
      writes: () => [],
      partial: 1,
      merged: ROW_RANGES,
      merge: countsThenSums(1),
      run(c, u) {
        const [from, to] = rangeOf(c.S.n, ROW_RANGES, u);
        let entries = 0;
        for (let i = from; i < to; i++) entries = unionRow(i, c.S.k, c.v, false, entries);
        c.part[0] = entries;
      }
    },
    // The union rows, each range from the call's argument of its unit.
    fill: {
      units: () => ROW_RANGES,
      writes: rowWrites("indptr", ["indices", "data"]),
      run(c, u, a) {
        const { n, k } = c.S;
        const { indptr } = c.v;
        const [from, to] = rangeOf(n, ROW_RANGES, u);
        let out = a[u];
        for (let i = from; i < to; i++) {
          indptr[i] = out;
          out = unionRow(i, k, c.v, true, out);
        }
        if (u === ROW_RANGES - 1) indptr[n] = out;
      }
    },
    // The lists as a matrix of distances, each range from the call's argument of its unit.
    distances: {
      units: () => ROW_RANGES,
      writes: rowWrites("distancesIndptr", ["distancesIndices", "distancesData"]),
      run(c, u, a) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, distancesIndptr, distancesIndices, distancesData } = c.v;
        const [from, to] = rangeOf(n, ROW_RANGES, u);
        let out = a[u];
        for (let i = from; i < to; i++) {
          distancesIndptr[i] = out;
          for (let entry = i * k, end = entry + k; entry < end && knnIndices[entry] >= 0; entry++) {
            distancesIndices[out] = knnIndices[entry];
            distancesData[out++] = Math.fround(Math.sqrt(knnDistances[entry]));
          }
        }
        if (u === ROW_RANGES - 1) distancesIndptr[n] = out;
      }
    }
  },
  *plan(S) {
    const sigma = yield ["sigma"];
    const listed = boundsOf(sigma, ROW_RANGES);
    yield ["inFill", ...boundsOf(yield ["inCount"], TARGET_RANGES)];
    const union = boundsOf(yield ["degree"], ROW_RANGES);
    yield ["fill", ...union];
    yield ["distances", ...listed];
    const entries = union[ROW_RANGES];
    const distances = listed[ROW_RANGES];
    return {
      summary: { cells: S.n, entries, distances, sigmaSteps: sigma[ROW_RANGES], cellsAtStepLimit: sigma[ROW_RANGES + 1] },
      lengths: { indices: entries, data: entries, distancesIndices: distances, distancesData: distances }
    };
  },
  // Each in list entries: the bisection's exponentials, the two scans of every list a range, the two walks of the union.
  work: (S) => {
    const entries = S.n * S.k;
    return [
      { phase: "sigma", count: entries },
      { phase: "inCount", count: entries * TARGET_RANGES },
      { phase: "inFill", count: entries * TARGET_RANGES },
      { phase: "degree", count: entries },
      { phase: "fill", count: entries },
      { phase: "distances", count: entries }
    ];
  },
  // One worker's nanoseconds for one count of each phase's work, by how a run's arrays cross threads, for a price
  // before this machine has run the program: the middle of the three engines (measured: developer doc 40). The
  // first run's own rates take their place.
  rates: {
    shared: { sigma: 740, inCount: 6.9, inFill: 6.7, degree: 76, fill: 120, distances: 17 },
    handed: { sigma: 940, inCount: 8.7, inFill: 8.5, degree: 96, fill: 150, distances: 22 }
  },
  examples: [
    {
      name: "clusters with copies of a cell, short rows and cells no row lists",
      params: { nNeighbors: 9 },
      inputs: (rng) => exampleLists(rng, { n: 330, d: 6, k: 8, duplicates: 12, fewer: 9, empty: 3 })
    },
    {
      name: "fewer cells than row ranges",
      params: { nNeighbors: 5 },
      inputs: (rng) => exampleLists(rng, { n: 41, d: 3, k: 4, fewer: 2 })
    },
    {
      name: "every cell a copy of one",
      params: { nNeighbors: 4 },
      inputs: (rng) => exampleLists(rng, { n: 9, d: 2, k: 3, duplicates: 8 })
    },
    {
      name: "fewer cells than neighbours",
      params: { nNeighbors: 8 },
      inputs: (rng) => exampleLists(rng, { n: 4, d: 2, k: 7 })
    },
    {
      name: "one cell",
      params: { nNeighbors: 3 },
      inputs: (rng) => exampleLists(rng, { n: 1, d: 2, k: 2 })
    },
    {
      name: "no cell",
      params: { nNeighbors: 3 },
      inputs: () => ({ knnIndices: new Int32Array(0), knnDistances: new Float32Array(0) })
    }
  ]
});

// assets/js/numerics/rng.js
var TWO_32 = 4294967296;
function fmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}
function key3(seed, a, b) {
  return fmix32(fmix32((fmix32(seed ^ 2654435769) ^ a) + 2135587861) ^ Math.imul(b, 374761393) ^ 668265263);
}
function draw(key, i) {
  return fmix32(key + Math.imul(i, 2654435769) | 0);
}
function below(u32, n) {
  return Math.floor(u32 * n / TWO_32);
}
function unit(u32) {
  return u32 / TWO_32;
}
function makeStream(seed) {
  let state = fmix32(seed >>> 0) | 0;
  const next = () => {
    state = state + 2654435769 | 0;
    return fmix32(state);
  };
  return {
    u32: next,
    below: (n) => below(next(), n),
    unit: () => unit(next())
  };
}

// assets/js/numerics/programs/graph-input.js
function graphShapeOf(id, lengths) {
  if (!(lengths.indptr >= 1)) throw new RangeError(`Program '${id}': the graph has ${formatCountOf(lengths.indptr ?? 0, "row pointer")}; a graph of n vertices has n + 1.`);
  if (lengths.indices !== lengths.data) {
    throw new RangeError(`Program '${id}': the graph holds ${formatCountOf(lengths.indices, "column")} and ${formatCountOf(lengths.data, "weight")}, not one of each an entry.`);
  }
  return { n: lengths.indptr - 1, entriesMost: lengths.indices };
}
var graphBuffers = (S) => ({
  indptr: { type: "i32", length: S.n + 1, role: "input" },
  indices: { type: "i32", length: S.entriesMost, role: "input" },
  data: { type: "f32", length: S.entriesMost, role: "input" }
});
function exampleGraph(rng, { n, groups = 4, degree = 6, alone = 0, spare = 0, weightMost = 1 }) {
  const rows = Array.from({ length: n }, () => /* @__PURE__ */ new Map());
  const connected = n - Math.min(alone, n);
  for (let i = 0; i < connected; i++) {
    for (let edge = 0; edge < degree && connected > 1; edge++) {
      const inside = rng.below(8) > 0;
      let j = inside ? i % groups + groups * rng.below(Math.ceil(connected / groups)) : rng.below(connected);
      if (j >= connected) j = i % groups;
      if (j === i || j >= connected) continue;
      const kind = rng.below(10);
      const weight = Math.fround(weightMost * (kind === 0 ? 1 : kind === 1 ? 1e-4 * (1 + rng.unit()) : 0.05 + 0.95 * rng.unit()));
      rows[i].set(j, weight);
      rows[j].set(i, weight);
    }
  }
  const indptr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) indptr[i + 1] = indptr[i] + rows[i].size;
  const indices = new Int32Array(indptr[n] + spare).fill(-7);
  const data = new Float32Array(indptr[n] + spare).fill(NaN);
  for (let i = 0; i < n; i++) {
    const columns = [...rows[i].keys()].sort((left, right) => left - right);
    columns.forEach((j, at) => {
      indices[indptr[i] + at] = j;
      data[indptr[i] + at] = /** @type {number} */
      rows[i].get(j);
    });
  }
  return { indptr, indices, data };
}

// assets/js/numerics/programs/leiden.js
var STATS = 3;
function refuse4(words) {
  throw new RangeError(`Program 'leiden': ${words}`);
}
var BITS = new DataView(new ArrayBuffer(8));
function streamOf(seed, resolution, iteration) {
  BITS.setFloat64(0, resolution, true);
  return makeStream(key3(seed ^ BITS.getUint32(0, true), BITS.getUint32(4, true), iteration));
}
function shuffled(into, list, count2, rng) {
  for (let i = 0; i < count2; i++) into[i] = list === null ? i : list[i];
  for (let i = count2 - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    const kept = into[i];
    into[i] = into[j];
    into[j] = kept;
  }
}
function renumbered(of, list, count2, range, seen) {
  seen.fill(-1, 0, range);
  let ids = 0;
  for (let i = 0; i < count2; i++) {
    const vertex = list === null ? i : list[i];
    const id = of[vertex];
    if (seen[id] < 0) seen[id] = ids++;
    of[vertex] = seen[id];
  }
  return ids;
}
function levelLoops() {
  function move(count2, range, start, index, weight, strength, s, perStrength) {
    const { queue, cluster, groupWeight, groupSize, spare: unused, stable, edgeWeight, neighbour } = s;
    groupWeight.fill(0, 0, range);
    groupSize.fill(0, 0, range);
    stable.fill(0, 0, range);
    for (let i = 0; i < count2; i++) {
      const vertex = queue[i];
      groupWeight[cluster[vertex]] += strength[vertex];
      groupSize[cluster[vertex]]++;
    }
    let free = 0;
    for (let id = range - 1; id >= 0; id--) {
      if (groupSize[id] === 0) unused[free++] = id;
    }
    let head = 0;
    let waiting2 = count2;
    while (waiting2 > 0) {
      const vertex = queue[head];
      head = head + 1 === count2 ? 0 : head + 1;
      waiting2--;
      const from = cluster[vertex];
      const own = strength[vertex];
      groupWeight[from] -= own;
      groupSize[from]--;
      if (groupSize[from] === 0) unused[free++] = from;
      let found = 0;
      neighbour[found++] = unused[free - 1];
      const rowEnd = start[vertex + 1];
      for (let e = start[vertex]; e < rowEnd; e++) {
        const id = cluster[index[e]];
        if (id < 0) continue;
        if (edgeWeight[id] === 0) neighbour[found++] = id;
        edgeWeight[id] += weight[e];
      }
      let best = from;
      let gain = edgeWeight[from] - own * groupWeight[from] * perStrength;
      for (let i = 0; i < found; i++) {
        const id = neighbour[i];
        const there = edgeWeight[id] - own * groupWeight[id] * perStrength;
        if (there > gain) {
          best = id;
          gain = there;
        }
        edgeWeight[id] = 0;
      }
      edgeWeight[from] = 0;
      groupWeight[best] += own;
      groupSize[best]++;
      if (best === unused[free - 1]) free--;
      stable[vertex] = 1;
      if (best === from) continue;
      cluster[vertex] = best;
      for (let e = start[vertex]; e < rowEnd; e++) {
        const other = index[e];
        if (stable[other] === 1 && cluster[other] !== best) {
          stable[other] = 0;
          let at = head + waiting2;
          if (at >= count2) at -= count2;
          queue[at] = other;
          waiting2++;
        }
      }
    }
  }
  function refine(count2, clusters, start, index, weight, strength, s, perStrength, randomness, rng) {
    const { queue, cluster, refined, refinedWeight, groupWeight: clusterWeight, toOwn, toRest, joined, edgeWeight, neighbour, chance, cumulative } = s;
    clusterWeight.fill(0, 0, clusters);
    for (let i = 0; i < count2; i++) {
      const vertex = queue[i];
      const own = cluster[vertex];
      refined[vertex] = vertex;
      refinedWeight[vertex] = strength[vertex];
      clusterWeight[own] += strength[vertex];
      joined[vertex] = 0;
      let sum = 0;
      for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
        if (cluster[index[e]] === own) sum += weight[e];
      }
      toOwn[vertex] = sum;
      toRest[vertex] = sum;
    }
    for (let i = 0; i < count2; i++) {
      const vertex = queue[i];
      if (joined[vertex] === 1) continue;
      const own = cluster[vertex];
      const mine = strength[vertex];
      const whole = clusterWeight[own];
      if (toRest[vertex] < mine * (whole - mine) * perStrength) continue;
      refinedWeight[vertex] = 0;
      toRest[vertex] = 0;
      let found = 0;
      neighbour[found++] = vertex;
      for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
        const other = index[e];
        if (cluster[other] !== own) continue;
        const group2 = refined[other];
        if (edgeWeight[group2] === 0) neighbour[found++] = group2;
        edgeWeight[group2] += weight[e];
      }
      let most = 0;
      for (let at = 0; at < found; at++) {
        const group2 = neighbour[at];
        if (toRest[group2] >= refinedWeight[group2] * (whole - refinedWeight[group2]) * perStrength) {
          const gain = edgeWeight[group2] - mine * refinedWeight[group2] * perStrength;
          chance[at] = gain;
          if (gain > most) most = gain;
        } else {
          chance[at] = -1;
        }
      }
      let total = 0;
      for (let at = 0; at < found; at++) {
        if (chance[at] >= 0) total += exp((chance[at] - most) / randomness);
        cumulative[at] = total;
      }
      const drawn = rng.unit() * total;
      let chosen = 0;
      while (chosen < found - 1 && !(chance[chosen] >= 0 && cumulative[chosen] > drawn)) chosen++;
      const group = neighbour[chosen];
      refined[vertex] = group;
      refinedWeight[group] += mine;
      toRest[group] = toRest[group] + toOwn[vertex] - 2 * edgeWeight[group];
      if (group !== vertex) joined[group] = 1;
      for (let at = 0; at < found; at++) edgeWeight[neighbour[at]] = 0;
    }
  }
  function gather(count2, list, groupOf, groups, start, index, weight, strength, s, intoStart, intoStrength, out) {
    const { spare: memberStart, queue: members, neighbour: lastRow, carry: slot, netIndex, netWeight } = s;
    memberStart.fill(0, 0, groups + 1);
    for (let i = 0; i < count2; i++) memberStart[groupOf[list === null ? i : list[i]] + 1]++;
    for (let group = 0; group < groups; group++) memberStart[group + 1] += memberStart[group];
    for (let i = 0; i < count2; i++) {
      const vertex = list === null ? i : list[i];
      members[memberStart[groupOf[vertex]]++] = vertex;
    }
    lastRow.fill(-1, 0, groups);
    for (let group = 0; group < groups; group++) {
      intoStart[group] = out;
      let sum = 0;
      for (let at = group === 0 ? 0 : memberStart[group - 1], end = memberStart[group]; at < end; at++) {
        const vertex = members[at];
        sum += strength[vertex];
        for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
          const other = groupOf[index[e]];
          if (other < 0 || other === group) continue;
          if (lastRow[other] !== group) {
            lastRow[other] = group;
            slot[other] = out;
            netIndex[out] = other;
            netWeight[out++] = 0;
          }
          netWeight[slot[other]] += weight[e];
        }
      }
      intoStrength[group] = sum;
    }
    intoStart[groups] = out;
    return out;
  }
  return { move, refine, gather };
}
var FIRST_LEVEL = levelLoops();
var UPPER_LEVELS = levelLoops();
function scopeOf(c, labels, base) {
  const { n, m, restricted, self: self2 } = c.S;
  const { indptr, indices, data, selfWeight, subset } = c.v;
  const { cluster, active, strength } = c.v;
  cluster.fill(-1, 0, n);
  for (let p = 0; p < m; p++) cluster[restricted === 1 ? subset[p] : p] = 0;
  let count2 = 0;
  let total = 0;
  for (let p = 0; p < m; p++) {
    const vertex = restricted === 1 ? subset[p] : p;
    let sum = 0;
    let edges = 0;
    for (let e = indptr[vertex], rowEnd = indptr[vertex + 1]; e < rowEnd; e++) {
      if (cluster[indices[e]] < 0) continue;
      sum += data[e];
      edges++;
    }
    if (edges === 0) {
      cluster[vertex] = -1;
      labels[base + p] = -1;
      continue;
    }
    if (self2 === 1) sum += selfWeight[vertex];
    strength[vertex] = sum;
    total += sum;
    active[count2++] = vertex;
  }
  return [count2, total];
}
var LEIDEN = defineProgram({
  id: "leiden",
  wasm: false,
  shape(params, lengths) {
    const { resolutions, iterations, randomness, seed, subset } = params;
    if (!Array.isArray(resolutions) || resolutions.length === 0 || !resolutions.every((value) => value > 0 && Number.isFinite(value))) {
      refuse4("resolutions is a list of one or more numbers above 0.");
    }
    if (!Number.isSafeInteger(iterations) || iterations < 1) refuse4(`iterations is ${String(iterations)}, not a whole number of 1 or more.`);
    if (!(randomness > 0) || !Number.isFinite(randomness)) refuse4(`randomness is ${String(randomness)}, not a number above 0.`);
    if (!Number.isSafeInteger(seed) || seed < 0) refuse4(`seed is ${String(seed)}, not a whole number of 0 or more.`);
    if (typeof subset !== "boolean") refuse4("subset says whether the clusters are of a subset of the vertices: true or false.");
    const { n, entriesMost } = graphShapeOf("leiden", lengths);
    if (lengths.selfWeight !== 0 && lengths.selfWeight !== n) refuse4(`selfWeight holds ${formatCountOf(lengths.selfWeight, "value")}: one a vertex (${n}), or none.`);
    if (!subset && lengths.subset !== 0) refuse4(`subset holds ${formatCountOf(lengths.subset, "vertex", "vertices")}, and the parameters say every vertex is clustered.`);
    if (lengths.subset > n) refuse4(`subset holds ${formatCountOf(lengths.subset, "vertex", "vertices")} of a graph of ${n}.`);
    return {
      n,
      entriesMost,
      iterations,
      resolutions: resolutions.length,
      restricted: subset ? 1 : 0,
      self: lengths.selfWeight === 0 ? 0 : 1,
      m: subset ? lengths.subset : n
    };
  },
  buffers: (S) => ({
    ...graphBuffers(S),
    selfWeight: { type: "f32", length: S.self * S.n, role: "input" },
    subset: { type: "i32", length: S.restricted * S.m, role: "input" },
    // Each resolution's clusters of the scope's vertices, between iterations; in the end their labels.
    membership: { type: "i32", length: S.resolutions * S.m, role: "state" },
    stats: { type: "f64", length: S.resolutions * STATS, role: "state" },
    labels: { type: "i32", length: S.resolutions * S.m, role: "output", over: "membership" },
    // One worker's working memory, for whichever resolution it runs. By vertex of the graph or of a level:
    cluster: { type: "i32", length: S.n, role: "scratch" },
    active: { type: "i32", length: S.n, role: "scratch" },
    queue: { type: "i32", length: S.n, role: "scratch" },
    spare: { type: "i32", length: S.n + 1, role: "scratch" },
    neighbour: { type: "i32", length: S.n + 1, role: "scratch" },
    refined: { type: "i32", length: S.n, role: "scratch" },
    top: { type: "i32", length: S.n, role: "scratch" },
    carry: { type: "i32", length: S.n, role: "scratch" },
    groupSize: { type: "i32", length: S.n, role: "scratch" },
    stable: { type: "u8", length: S.n, role: "scratch" },
    joined: { type: "u8", length: S.n, role: "scratch" },
    strength: { type: "f64", length: S.n, role: "scratch" },
    groupWeight: { type: "f64", length: S.n, role: "scratch" },
    edgeWeight: { type: "f64", length: S.n, role: "scratch" },
    refinedWeight: { type: "f64", length: S.n, role: "scratch" },
    toOwn: { type: "f64", length: S.n, role: "scratch" },
    toRest: { type: "f64", length: S.n, role: "scratch" },
    chance: { type: "f64", length: S.n + 1, role: "scratch" },
    cumulative: { type: "f64", length: S.n + 1, role: "scratch" },
    // The levels above the graph. A level has fewer vertices and no more entries than the one under it, so
    // the entries of two levels at once (the one being summed and the one it is summed from) fit where the
    // graph's would, or the new one is summed from the graph instead; their pointers and strengths take turns.
    netStart0: { type: "i32", length: S.n + 1, role: "scratch" },
    netStart1: { type: "i32", length: S.n + 1, role: "scratch" },
    netStrength0: { type: "f64", length: S.n, role: "scratch" },
    netStrength1: { type: "f64", length: S.n, role: "scratch" },
    netIndex: { type: "i32", length: S.entriesMost, role: "scratch" },
    netWeight: { type: "f64", length: S.entriesMost, role: "scratch" }
  }),
  phases: {
    // One iteration of one resolution: `a` is the iteration.
    iterate: {
      units: (S) => S.resolutions,
      writes: (S, a, u) => [["membership", u * S.m, (u + 1) * S.m]],
      *run(c, u, a) {
        const iteration = a[0];
        const { n, m, restricted } = c.S;
        const s = c.v;
        const { indptr, indices, data, subset, membership, cluster, active, queue, spare, refined, top, carry, strength, netIndex, netWeight } = s;
        const resolution = c.params.resolutions[u];
        const base = u * m;
        const [count2, total] = scopeOf(c, membership, base);
        if (count2 === 0) return;
        for (let p = 0; p < m; p++) {
          const vertex = restricted === 1 ? subset[p] : p;
          if (cluster[vertex] >= 0) cluster[vertex] = iteration === 0 ? vertex : membership[base + p];
        }
        top.fill(-1, 0, n);
        const perStrength = resolution / total;
        const rng = streamOf(c.params.seed, resolution, iteration);
        let loops = FIRST_LEVEL;
        let list = active;
        let vertices = count2;
        let range = n;
        let start = indptr;
        let index = indices;
        let weight = data;
        let strengths = strength;
        let netAt = 0;
        let netEntries = 0;
        let turn = 0;
        for (; ; ) {
          shuffled(queue, list, vertices, rng);
          loops.move(vertices, range, start, index, weight, strengths, s, perStrength);
          yield;
          const clusters = renumbered(cluster, list, vertices, range, spare);
          if (clusters === vertices) break;
          shuffled(queue, list, vertices, rng);
          loops.refine(vertices, clusters, start, index, weight, strengths, s, perStrength, c.params.randomness, rng);
          let groups = renumbered(refined, list, vertices, range, spare);
          yield;
          if (groups === vertices) {
            for (let i = 0; i < vertices; i++) {
              const vertex = list === null ? i : list[i];
              refined[vertex] = cluster[vertex];
            }
            groups = clusters;
          }
          for (let i = 0; i < vertices; i++) {
            const vertex = list === null ? i : list[i];
            carry[refined[vertex]] = cluster[vertex];
          }
          for (let i = 0; i < count2; i++) top[active[i]] = refined[list === null ? top[active[i]] : active[i]];
          cluster.set(carry.subarray(0, groups));
          const intoStart = turn === 0 ? s.netStart0 : s.netStart1;
          const intoStrength = turn === 0 ? s.netStrength0 : s.netStrength1;
          const beside = list === null && (netAt > 0 || 2 * netEntries <= netIndex.length);
          const into = beside && netAt === 0 ? netEntries : 0;
          const end = beside ? loops.gather(vertices, null, refined, groups, start, index, weight, strengths, s, intoStart, intoStrength, into) : FIRST_LEVEL.gather(count2, active, top, groups, indptr, indices, data, strength, s, intoStart, intoStrength, into);
          yield;
          loops = UPPER_LEVELS;
          list = null;
          vertices = groups;
          range = groups;
          start = intoStart;
          index = netIndex;
          weight = netWeight;
          strengths = intoStrength;
          netAt = into;
          netEntries = end - into;
          turn = 1 - turn;
        }
        for (let p = 0; p < m; p++) {
          if (membership[base + p] < 0) continue;
          const vertex = restricted === 1 ? subset[p] : p;
          membership[base + p] = list === null ? cluster[top[vertex]] : cluster[vertex];
        }
      }
    },
    // A resolution's clusters named by falling size, and their quality.
    finish: {
      units: (S) => S.resolutions,
      writes: (S, a, u) => [["membership", u * S.m, (u + 1) * S.m], ["stats", u * STATS, (u + 1) * STATS]],
      run(c, u) {
        const { m, restricted, self: self2 } = c.S;
        const { indptr, indices, data, selfWeight, subset, membership, stats, cluster, strength, groupSize, spare: first, groupWeight } = c.v;
        const base = u * m;
        const [count2, total] = scopeOf(c, membership, base);
        let clusters = 0;
        for (let p = 0; p < m; p++) clusters = Math.max(clusters, membership[base + p] + 1);
        groupSize.fill(0, 0, clusters);
        first.fill(m, 0, clusters);
        for (let p = m - 1; p >= 0; p--) {
          const id = membership[base + p];
          if (id < 0) continue;
          groupSize[id]++;
          first[id] = p;
        }
        const order = Int32Array.from({ length: clusters }, (_, id) => id).sort((left, right) => groupSize[right] - groupSize[left] || first[left] - first[right]);
        const label = new Int32Array(clusters);
        order.forEach((id, rank) => {
          label[id] = rank;
        });
        groupWeight.fill(0, 0, clusters);
        let inside = 0;
        for (let p = 0; p < m; p++) {
          if (membership[base + p] < 0) continue;
          const vertex = restricted === 1 ? subset[p] : p;
          const own = label[membership[base + p]];
          membership[base + p] = own;
          cluster[vertex] = own;
          groupWeight[own] += strength[vertex];
          if (self2 === 1) inside += selfWeight[vertex];
        }
        for (let p = 0; p < m; p++) {
          const own = membership[base + p];
          if (own < 0) continue;
          const vertex = restricted === 1 ? subset[p] : p;
          for (let e = indptr[vertex], rowEnd = indptr[vertex + 1]; e < rowEnd; e++) {
            if (cluster[indices[e]] === own) inside += data[e];
          }
        }
        let byChance = 0;
        for (let id = 0; id < clusters; id++) byChance += groupWeight[id] * groupWeight[id];
        stats[u * STATS] = clusters;
        stats[u * STATS + 1] = total > 0 ? (inside - c.params.resolutions[u] * byChance / total) / total : 0;
        stats[u * STATS + 2] = m - count2;
      }
    },
    // One unit: resolution `a`'s numbers, for the plan.
    report: {
      units: () => 1,
      writes: () => [],
      partial: STATS,
      run(c, u, a) {
        c.part.set(c.v.stats.subarray(a[0] * STATS, (a[0] + 1) * STATS));
      }
    }
  },
  *plan(S) {
    for (let iteration = 0; iteration < S.iterations; iteration++) yield ["iterate", iteration];
    yield ["finish"];
    const summary = { vertices: S.m, iterations: S.iterations, resolutions: S.resolutions, edgeless: 0 };
    for (let resolution = 0; resolution < S.resolutions; resolution++) {
      const [clusters, quality, edgeless] = yield ["report", resolution];
      summary[`clusters${resolution}`] = clusters;
      summary[`quality${resolution}`] = quality;
      summary.edgeless = edgeless;
    }
    return { summary };
  },
  // A resolution is one worker's work from its first move to its last: more workers than resolutions would wait.
  workers: (transport, poolSize, S) => Math.min(poolSize, S.resolutions),
  // In graph entries: each iteration of each resolution walks those of its scope a few times. How many
  // entries a subset holds is known only once it is read: its share of the vertices is taken for it.
  work: (S) => {
    const entries = S.n === 0 ? 0 : S.entriesMost * S.m / S.n;
    return [
      { phase: "iterate", count: S.iterations * S.resolutions * entries },
      { phase: "finish", count: S.resolutions * entries }
    ];
  },
  // One worker's nanoseconds for one count of each phase's work, by how a run's arrays cross threads, for a price
  // before this machine has run the program: the middle of the three engines (measured: developer doc 40). The
  // first run's own rates take their place.
  // A resolution runs on one worker, so the transport changes nothing of it.
  rates: {
    shared: { iterate: 360, finish: 9.3 },
    handed: { iterate: 360, finish: 9.3 }
  },
  examples: [
    {
      name: "a ladder of three resolutions on groups, spare room after the entries",
      params: { resolutions: [0.3, 1, 2.5], iterations: 2, randomness: 0.01, seed: 0, subset: false },
      inputs: (rng) => ({ ...exampleGraph(rng, { n: 420, groups: 5, degree: 6, spare: 9 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
    },
    {
      name: "a subset, with vertices of it that have no edge inside it, and weights of their own",
      params: { resolutions: [1, 0.5], iterations: 2, randomness: 0.01, seed: 3, subset: true },
      inputs: (rng) => {
        const graph = exampleGraph(rng, { n: 300, groups: 3, degree: 3, alone: 4 });
        const subset = Int32Array.from({ length: 300 }, (_, vertex) => vertex).filter((vertex) => vertex % 3 !== 1 || vertex > 280);
        return { ...graph, selfWeight: Float32Array.from({ length: 300 }, () => rng.below(4) === 0 ? rng.unit() * 3 : 0), subset };
      }
    },
    {
      name: "vertices with no edge, three iterations, one resolution",
      params: { resolutions: [1], iterations: 3, randomness: 0.01, seed: 11, subset: false },
      inputs: (rng) => ({ ...exampleGraph(rng, { n: 150, groups: 2, degree: 4, alone: 9, weightMost: 12 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
    },
    {
      name: "a subset of no vertex",
      params: { resolutions: [1], iterations: 2, randomness: 0.01, seed: 0, subset: true },
      inputs: (rng) => ({ ...exampleGraph(rng, { n: 20, groups: 2, degree: 3 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
    },
    {
      name: "one vertex",
      params: { resolutions: [1, 2], iterations: 2, randomness: 0.01, seed: 0, subset: false },
      inputs: () => ({ indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0), selfWeight: Float32Array.of(2), subset: new Int32Array(0) })
    },
    {
      name: "no vertex",
      params: { resolutions: [1], iterations: 2, randomness: 0.01, seed: 0, subset: false },
      inputs: () => ({ indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0), selfWeight: new Float32Array(0), subset: new Int32Array(0) })
    }
  ]
});

// assets/js/numerics/programs/neighbor-search.js
var TREE_BATCH = 16;
var TREE_TOP_LEVELS = 6;
var ORDER_SUBTREES = 2 ** TREE_TOP_LEVELS;
var CALL_ROWS = 2 ** 7;
var REVERSE_CALL_ENTRIES = 2 ** 23;
var REVERSE_RANGES = 16;
var RECALL_SAMPLE = 2e3;
var SAMPLE_UNIT = 40;
var HANDED_WORKERS_MOST = 6;
var ROUNDS_EXPECTED = 5;
var RECALL_BAR = Object.freeze({ mean: 0.95, firstPercentile: 0.8 });
var DRAWS = Object.freeze({ orderTree: 0, forest: 1, sample: 2 });
function refuse5(words) {
  throw new RangeError(`Program 'neighbor-search': ${words}`);
}
var rowsUnder = (S, u, m) => [Math.min(m, u * S.rowUnit), Math.min(m, (u + 1) * S.rowUnit)];
var reverseRowsOf = (S, u) => [Math.floor(u * S.n / REVERSE_RANGES), Math.floor((u + 1) * S.n / REVERSE_RANGES)];
var rowWrites2 = (names, [from, to], width) => names.map((name) => [name, from * width, to * width]);
function* topLevels(c, perm, tree, m, rootKey) {
  const { n, d, leafSize } = c.S;
  let nodes = [{ lo: 0, hi: m, key: rootKey }];
  for (let level = 0; level < TREE_TOP_LEVELS; level++) {
    const under = [];
    for (const { lo, hi, key } of nodes) {
      const mid = hi - lo > leafSize ? lo + c.x.tree_split(c.at.latent, d, perm, tree, n, lo, hi, key, c.at.vector) : hi;
      under.push({ lo, hi: mid, key: c.x.tree_child_key(key, 0) }, { lo: mid, hi, key: c.x.tree_child_key(key, 1) });
    }
    nodes = under;
    yield;
  }
  return nodes;
}
function mergeSample(parts, units, out) {
  const recalls = parts.filter((value, at) => at % 2 === 0 && value >= 0).sort();
  const ratios = parts.filter((value, at) => at % 2 === 1 && value >= 0);
  const meanOf = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  out[0] = recalls.length > 0 ? meanOf(recalls) : 1;
  out[1] = recalls.length > 0 ? recalls[Math.floor(recalls.length / 100)] : 1;
  out[2] = recalls.length;
  out[3] = ratios.length > 0 ? meanOf(ratios) : 1;
  out[4] = ratios.reduce((most, value) => Math.max(most, value), 1);
}
var NEIGHBOR_SEARCH = defineProgram({
  id: "neighbor-search",
  wasm: true,
  shape(params, lengths) {
    const { d, k, kappa, trees, leafSize, rounds, seed } = params;
    for (
      const [name, value, least] of
      /** @type {const} */
      [["d", d, 1], ["k", k, 1], ["kappa", kappa, 1], ["trees", trees, 1], ["leafSize", leafSize, 2], ["rounds", rounds, 0], ["seed", seed, 0]]
    ) {
      if (!Number.isSafeInteger(value) || value < least) refuse5(`${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (kappa < k) refuse5(`kappa (${kappa}) is the columns searched and cannot be under k (${k}), the columns returned.`);
    if (!(params.delta >= 0)) refuse5(`delta is ${String(params.delta)}, not a share of 0 or more.`);
    if (lengths.latent % d !== 0) refuse5(`the latent holds ${formatCountOf(lengths.latent, "value")}, which is no whole number of rows of ${d}.`);
    const n = lengths.latent / d;
    const rowUnit = rowUnitOf(n);
    const batch = Math.min(trees, TREE_BATCH);
    const meets = 1 + kappa + Math.max(batch * leafSize, 4 * kappa * kappa);
    let setSlots = 64;
    while (setSlots < 2 * meets) setSlots *= 2;
    const sample = Math.min(RECALL_SAMPLE, n);
    return {
      n,
      d,
      k,
      kappa,
      trees,
      batch,
      leafSize,
      rounds,
      seed,
      rowUnit,
      rowUnits: Math.ceil(n / rowUnit),
      reverseRows: Math.ceil(n / REVERSE_RANGES),
      setSlots,
      sample,
      sampleUnits: Math.ceil(sample / SAMPLE_UNIT),
      // Columns of the forest's two arrays: a batch of trees, and the second snapshot that later lies over them.
      width: Math.max(batch, kappa)
    };
  },
  buffers: (S) => ({
    latent: { type: "f32", length: S.n * S.d, role: "input", row: S.d, consumed: true },
    // Position p of the locality order holds cell pi[p]; the finite rows come first.
    pi: { type: "i32", length: S.n, role: "state" },
    perm: { type: "i32", length: S.n * S.width, role: "state" },
    leafOf: { type: "i32", length: S.n * S.width, role: "state" },
    indices0: { type: "i32", length: S.n * S.kappa, role: "state" },
    distances0: { type: "f32", length: S.n * S.kappa, role: "state" },
    flags0: { type: "u8", length: S.n * S.kappa, role: "state" },
    // Dead before the first lists are written.
    finite: { type: "u8", length: S.n, role: "state", over: "flags0" },
    // The forest is dead once the first lists exist: the second snapshot lies where it was.
    indices1: { type: "i32", length: S.n * S.kappa, role: "state", over: "perm" },
    distances1: { type: "f32", length: S.n * S.kappa, role: "state", over: "leafOf" },
    flags1: { type: "u8", length: S.n * S.kappa, role: "state" },
    reverseIndices: { type: "i32", length: S.n * S.kappa, role: "state" },
    reverseFlags: { type: "u8", length: S.n * S.kappa, role: "state" },
    // The last lists end in the first snapshot (`settle`), so the result is written over the second.
    knnIndices: { type: "i32", length: S.n * S.k, role: "output", row: S.k, over: "perm" },
    knnDistances: { type: "f32", length: S.n * S.k, role: "output", row: S.k, over: "leafOf" },
    set: { type: "i32", length: 2 * S.setSlots, role: "scratch" },
    rowD: { type: "f32", length: S.kappa, role: "scratch" },
    rowI: { type: "i32", length: S.kappa, role: "scratch" },
    rowF: { type: "u8", length: S.kappa, role: "scratch" },
    general: { type: "i32", length: 2 * S.kappa, role: "scratch" },
    generalF: { type: "u8", length: 2 * S.kappa, role: "scratch" },
    vector: { type: "f32", length: S.d, role: "scratch" },
    stack: { type: "i32", length: 96, role: "scratch" },
    reverseCount: { type: "i32", length: S.reverseRows, role: "scratch" },
    reverseD: { type: "f32", length: S.reverseRows * S.kappa, role: "scratch" },
    result: { type: "f64", length: 2, role: "scratch" },
    sampleRows: { type: "i32", length: SAMPLE_UNIT, role: "scratch" },
    sampleLimit: { type: "f32", length: SAMPLE_UNIT, role: "scratch" },
    exactI: { type: "i32", length: SAMPLE_UNIT * S.k, role: "scratch" },
    exactD: { type: "f32", length: SAMPLE_UNIT * S.k, role: "scratch" },
    exactCount: { type: "i32", length: SAMPLE_UNIT, role: "scratch" },
    head: { type: "f32", length: EXACT_BLOCK, role: "scratch" }
  }),
  phases: {
    finite: FINITE_PHASE,
    // The locality order's start (the finite rows, then the others) and the order tree's top
    // levels. Answers where each of the subtrees under them starts, and the end of the last.
    orderTop: {
      units: () => 1,
      writes: (S) => [["pi", 0, S.n]],
      partial: ORDER_SUBTREES + 1,
      *run(c, u, [m]) {
        const { n, seed } = c.S;
        const { pi, finite: finite2 } = c.v;
        let at = 0;
        for (let i = 0; i < n; i++) if (finite2[i] === 1) pi[at++] = i;
        for (let i = 0; i < n; i++) if (finite2[i] === 0) pi[at++] = i;
        const nodes = yield* topLevels(c, c.at.pi, 0, m, key3(seed, DRAWS.orderTree, 0));
        nodes.forEach(({ lo }, subtree) => {
          c.part[subtree] = lo;
        });
        c.part[ORDER_SUBTREES] = m;
      }
    },
    // One subtree of the order tree: its range of the order, as the call's arguments name it.
    orderSub: {
      units: () => ORDER_SUBTREES,
      weight: (S, cuts, u) => cuts[u + 1] - cuts[u],
      writes: (S, cuts, u) => [["pi", cuts[u], cuts[u + 1]]],
      run(c, u, cuts) {
        const { n, d, leafSize, seed } = c.S;
        let key = key3(seed, DRAWS.orderTree, 0);
        for (let level = TREE_TOP_LEVELS - 1; level >= 0; level--) key = c.x.tree_child_key(key, u >> level & 1);
        c.x.tree_build(c.at.latent, d, c.at.pi, nonePointer(c.at), 0, n, cuts[u], cuts[u + 1], key, leafSize, c.at.vector, c.at.stack);
      }
    },
    permute: {
      units: () => 1,
      writes: (S) => [["latent", 0, S.n * S.d], ["pi", 0, S.n]],
      run(c) {
        c.x.permute_rows(c.at.latent, c.S.n, c.S.d, c.at.pi, c.at.vector);
      }
    },
    // A batch of the forest: unit u builds tree `first + u` over the m cells, in the batch's place u.
    trees: {
      units: (S) => S.batch,
      writes: (S, a, u) => rowWrites2(["perm", "leafOf"], [u, u + 1], S.n),
      *run(c, u, [first, count2, m]) {
        if (u >= count2) return;
        const { n, d, leafSize, seed } = c.S;
        c.x.tree_identity(c.at.perm, u, n, m);
        for (const { lo, hi, key } of yield* topLevels(c, c.at.perm, u, m, key3(seed, DRAWS.forest, first + u))) {
          c.x.tree_build(c.at.latent, d, c.at.perm, c.at.leafOf, u, n, lo, hi, key, leafSize, c.at.vector, c.at.stack);
          yield;
        }
      }
    },
    // The batch's leaves into the first snapshot. Answers the distances evaluated.
    init: {
      units: (S) => S.rowUnits,
      writes: (S, a, u) => rowWrites2(["indices0", "distances0", "flags0"], rowsOf(S, u), S.kappa),
      partial: 1,
      *run(c, u, [first, count2, m]) {
        const { n, d, kappa, setSlots } = c.S;
        const [from, to] = rowsUnder(c.S, u, m);
        for (let row = from; row < to; row += CALL_ROWS) {
          c.part[0] += c.x.init_range(
            c.at.latent,
            d,
            kappa,
            c.at.pi,
            c.at.perm,
            c.at.leafOf,
            n,
            m,
            count2,
            first > 0 ? 1 : 0,
            row,
            Math.min(to, row + CALL_ROWS),
            c.at.indices0,
            c.at.distances0,
            c.at.flags0,
            c.at.set,
            setSlots,
            c.at.rowD,
            c.at.rowI,
            c.at.rowF
          );
          yield;
        }
      }
    },
    // The reverse lists of a round, from the snapshot the round reads.
    reverse: {
      units: () => REVERSE_RANGES,
      writes: (S, a, u) => rowWrites2(["reverseIndices", "reverseFlags"], reverseRowsOf(S, u), S.kappa),
      *run(c, u, [round, m]) {
        const { kappa } = c.S;
        const [start, end] = reverseRowsOf(c.S, u);
        const from = Math.min(start, m);
        const to = Math.min(end, m);
        if (to === from) return;
        const s = round & 1;
        c.v.reverseCount.fill(0, 0, to - from);
        const step = Math.ceil(REVERSE_CALL_ENTRIES / kappa);
        for (let s0 = 0; s0 < m; s0 += step) {
          c.x.reverse_scan(
            kappa,
            kappa,
            c.at.pi,
            c.at[`indices${s}`],
            c.at[`distances${s}`],
            c.at[`flags${s}`],
            s0,
            Math.min(m, s0 + step),
            from,
            to,
            c.at.reverseIndices,
            c.at.reverseFlags,
            c.at.reverseCount,
            c.at.reverseD
          );
          yield;
        }
        c.x.reverse_end(kappa, from, to, c.at.reverseIndices, c.at.reverseFlags, c.at.reverseCount);
      }
    },
    // A round: reads snapshot `round & 1`, writes the other. Answers the new entries and the distances evaluated.
    join: {
      units: (S) => S.rowUnits,
      writes: (S, [round], u) => {
        const t = 1 - (round & 1);
        return rowWrites2([`indices${t}`, `distances${t}`, `flags${t}`], rowsOf(S, u), S.kappa);
      },
      partial: 2,
      *run(c, u, [round, m]) {
        const { d, kappa, setSlots } = c.S;
        const [from, to] = rowsUnder(c.S, u, m);
        const s = round & 1;
        const t = 1 - s;
        for (let row = from; row < to; row += CALL_ROWS) {
          c.x.join_range(
            c.at.latent,
            d,
            kappa,
            kappa,
            c.at.pi,
            c.at[`indices${s}`],
            c.at[`distances${s}`],
            c.at[`flags${s}`],
            c.at.reverseIndices,
            c.at.reverseFlags,
            row,
            Math.min(to, row + CALL_ROWS),
            c.at[`indices${t}`],
            c.at[`distances${t}`],
            c.at[`flags${t}`],
            c.at.set,
            setSlots,
            c.at.rowD,
            c.at.rowI,
            c.at.rowF,
            c.at.general,
            c.at.generalF,
            c.at.result
          );
          c.part[0] += c.v.result[0];
          c.part[1] += c.v.result[1];
          yield;
        }
      }
    },
    // The lists of an odd number of rounds, from the second snapshot into the first.
    settle: {
      units: (S) => S.rowUnits,
      writes: (S, a, u) => rowWrites2(["indices0", "distances0"], rowsOf(S, u), S.kappa),
      run(c, u, [m]) {
        const [from, to] = rowsUnder(c.S, u, m);
        const { kappa } = c.S;
        c.v.indices0.set(c.v.indices1.subarray(from * kappa, to * kappa), from * kappa);
        c.v.distances0.set(c.v.distances1.subarray(from * kappa, to * kappa), from * kappa);
      }
    },
    // The exact neighbours of the sample's cells against the lists. For each cell: its recall
    // (the share of its true neighbours its row holds) and its distance ratio (the sum of its
    // row's distances over the sum of its true neighbours': 1 when the row is as near as the
    // truth, whichever cells it holds).
    recall: {
      units: (S) => S.sampleUnits,
      writes: () => [],
      partial: 2 * SAMPLE_UNIT,
      merged: 5,
      merge: mergeSample,
      *run(c, u, [m]) {
        const { d, k, kappa, seed } = c.S;
        const { sampleRows, sampleLimit, exactI, exactD, exactCount, indices0, distances0 } = c.v;
        c.part.fill(-1);
        const sampled = Math.min(c.S.sample, m);
        const first = u * SAMPLE_UNIT;
        const queries = Math.min(sampled, first + SAMPLE_UNIT) - first;
        if (queries <= 0 || m < 2) return;
        const wanted = Math.min(k, m - 1);
        const key = key3(seed, DRAWS.sample, 0);
        for (let t = 0; t < queries; t++) {
          const lo = Math.floor((first + t) * m / sampled);
          const hi = Math.floor((first + t + 1) * m / sampled);
          const row = lo + below(draw(key, first + t), hi - lo);
          sampleRows[t] = row;
          const last = row * kappa + k - 1;
          sampleLimit[t] = indices0[last] >= 0 ? distances0[last] : Infinity;
          exactCount[t] = 0;
        }
        const step = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
        for (let from = 0; from < m; from += step) {
          c.x.exact_rows(
            c.at.latent,
            d,
            k,
            c.at.pi,
            nonePointer(c.at),
            c.at.sampleRows,
            0,
            queries,
            from,
            Math.min(m, from + step),
            c.at.sampleLimit,
            c.at.exactI,
            c.at.exactD,
            0,
            c.at.exactCount,
            c.at.head
          );
          yield;
        }
        for (let t = 0; t < queries; t++) {
          const row = sampleRows[t] * kappa;
          const held2 = indices0.subarray(row, row + k);
          let hits = 0;
          let found = 0;
          let exact = 0;
          for (let e = 0; e < exactCount[t]; e++) {
            if (held2.includes(exactI[t * k + e])) hits++;
            if (held2[e] < 0) continue;
            found += Math.sqrt(distances0[row + e]);
            exact += Math.sqrt(exactD[t * k + e]);
          }
          c.part[2 * t] = hits / wanted;
          c.part[2 * t + 1] = exact > 0 ? found / exact : -1;
        }
      }
    },
    // The lists back in the cells' own order: row pi[p] from row p, its cells renamed by pi.
    remap: {
      units: (S) => S.rowUnits,
      writes: () => "scattered",
      run(c, u, [m]) {
        const { k, kappa } = c.S;
        const { pi, indices0, distances0, knnIndices, knnDistances } = c.v;
        const [from, to] = rowsOf(c.S, u);
        for (let p = from; p < to; p++) {
          const out = pi[p] * k;
          const row = p * kappa;
          for (let e = 0; e < k; e++) {
            const j = p < m ? indices0[row + e] : -1;
            knnIndices[out + e] = j < 0 ? -1 : pi[j];
            knnDistances[out + e] = j < 0 ? Infinity : distances0[row + e];
          }
        }
      }
    }
  },
  *plan(S, params) {
    const m = (yield ["finite"])[0];
    const cuts = yield ["orderTop", m];
    yield ["orderSub", ...cuts];
    yield ["permute"];
    let evaluations = 0;
    for (let first = 0; first < S.trees; first += S.batch) {
      const count2 = Math.min(S.batch, S.trees - first);
      yield ["trees", first, count2, m];
      evaluations += (yield ["init", first, count2, m])[0];
    }
    let rounds = 0;
    while (rounds < S.rounds) {
      yield ["reverse", rounds, m];
      const [updates, evaluated] = yield ["join", rounds, m];
      rounds++;
      evaluations += evaluated;
      if (updates < params.delta * m * S.kappa) break;
    }
    if (rounds & 1) yield ["settle", m];
    const [recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost] = yield ["recall", m];
    yield ["remap", m];
    return { summary: { cells: m, nonFinite: S.n - m, rounds, evaluations, recallMean, recallP1, recallSampled, distanceRatioMean, distanceRatioMost } };
  },
  // Shared memory: every worker the pool has. Handed over, each worker holds the whole run and
  // sends the rows it wrote to every other: past six the sending outweighs the computing in the
  // engine that hands buffers over slowest, and the count is one for every engine.
  workers: (transport, poolSize) => transport === "shared" ? poolSize : Math.min(poolSize, HANDED_WORKERS_MOST),
  // Coordinates read, about: a distance or a projection is d of them. The rounds a latent takes
  // and what a round evaluates follow the data, so `reverse` and `join` are what the measured
  // latents took; a price is corrected by the rates of the runs a machine has made.
  work(S) {
    const { n, d, k, kappa, trees, leafSize, sample } = S;
    let depth = 0;
    for (let size = n; size > leafSize; size = Math.ceil(size / 2)) depth++;
    return [
      { phase: "finite", count: n * d },
      { phase: "orderTop", count: n * d * Math.min(depth, TREE_TOP_LEVELS) },
      { phase: "orderSub", count: n * d * Math.max(0, depth - TREE_TOP_LEVELS) },
      { phase: "permute", count: n * d },
      { phase: "trees", count: trees * n * d * depth },
      { phase: "init", count: trees * n * leafSize * d },
      { phase: "reverse", count: ROUNDS_EXPECTED * REVERSE_RANGES * n * kappa },
      { phase: "join", count: 8 * n * d * kappa * Math.sqrt(kappa) },
      { phase: "recall", count: sample * n * d },
      { phase: "remap", count: n * k }
    ];
  },
  // One worker's nanoseconds for one count of each phase's work, by how a run's arrays cross threads, for a price
  // before this machine has run the program: the middle of the three engines (measured: developer doc 40). The
  // first run's own rates take their place.
  rates: {
    shared: { finite: 3.3, orderTop: 0.95, orderSub: 1.8, permute: 3.8, trees: 0.71, init: 0.63, reverse: 4.7, join: 1.8, recall: 0.14, remap: 16 },
    handed: { finite: 4.2, orderTop: 1.2, orderSub: 2.3, permute: 4.8, trees: 0.9, init: 0.8, reverse: 5.9, join: 2.3, recall: 0.18, remap: 20 }
  },
  examples: [
    {
      name: "clusters, two batches of trees, rounds that end by themselves",
      params: { d: 13, k: 6, kappa: 9, trees: 20, leafSize: 12, rounds: 12, delta: 1e-3, seed: 7 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 700, 13) })
    },
    {
      name: "duplicate cells, rows that are not finite, one round",
      params: { d: 7, k: 5, kappa: 5, trees: 3, leafSize: 8, rounds: 1, delta: 1e-3, seed: 1 },
      inputs: (rng) => {
        const latent = exampleLatent(rng, 300, 7);
        for (let copy = 0; copy < 40; copy++) latent.copyWithin((20 + 6 * copy) * 7, 0, 7);
        latent[11 * 7 + 2] = NaN;
        latent[150 * 7] = Infinity;
        latent[299 * 7 + 6] = -Infinity;
        return { latent };
      }
    },
    {
      name: "the forest alone, two dimensions, a last unit of four rows",
      params: { d: 2, k: 4, kappa: 6, trees: 2, leafSize: 5, rounds: 0, delta: 1e-3, seed: 3 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 260, 2) })
    },
    {
      name: "fewer cells than neighbours",
      params: { d: 3, k: 8, kappa: 8, trees: 2, leafSize: 2, rounds: 2, delta: 1e-3, seed: 5 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 5, 3) })
    },
    {
      name: "one cell",
      params: { d: 4, k: 3, kappa: 3, trees: 1, leafSize: 30, rounds: 12, delta: 1e-3, seed: 0 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 1, 4) })
    },
    {
      name: "no cell",
      params: { d: 4, k: 3, kappa: 3, trees: 1, leafSize: 30, rounds: 12, delta: 1e-3, seed: 0 },
      inputs: () => ({ latent: new Float32Array(0) })
    }
  ]
});

// assets/js/numerics/linalg/sym-eigen.js
var CONVERGED_SHARE = 2 ** -104;
var SWEEPS_MOST = 64;
function symmetricEigen(matrix, n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`A matrix's rows are a whole number of 0 or more, not ${String(n)}.`);
  if (matrix.length !== n * n) {
    throw new RangeError(`A symmetric matrix of ${formatCountOf(n, "row")} holds ${formatCountOf(n * n, "value")}, not ${matrix.length}.`);
  }
  const a = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      a[i * n + j] = matrix[i * n + j];
      a[j * n + i] = matrix[i * n + j];
    }
  }
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  let total = 0;
  for (let i = 0; i < n * n; i++) total += a[i] * a[i];
  for (let sweep = 0; sweep < SWEEPS_MOST; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) off += a[i * n + j] * a[i * n + j];
    }
    if (!(2 * off > CONVERGED_SHARE * total)) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (apq === 0) continue;
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        a[p * n + q] = 0;
        a[q * n + p] = 0;
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, k) => k).sort((left, right) => a[right * n + right] - a[left * n + left] || left - right);
  const values = new Float64Array(n);
  const vectors = new Float64Array(n * n);
  order.forEach((column, k) => {
    values[k] = a[column * n + column];
    let largest = 0;
    for (let i = 0; i < n; i++) {
      if (Math.abs(v[i * n + column]) > Math.abs(largest)) largest = v[i * n + column];
    }
    const sign = largest < 0 ? -1 : 1;
    for (let i = 0; i < n; i++) vectors[k * n + i] = sign * v[i * n + column];
  });
  return { values, vectors };
}

// assets/js/numerics/programs/umap-layout.js
var { TWO_POW: TWO_POW2, INV_C: INV_C2, LOG_INV_C: LOG_INV_C2, EXP_PART: EXP_PART2, LN2_HI: LN2_HI2, LN2_LO: LN2_LO2, LN2_64_HI: LN2_64_HI2, LN2_64_LO: LN2_64_LO2, INV_LN2_64: INV_LN2_642 } = POW_TABLE;
var VERTEX_UNIT_MOST = 2 ** 12;
var VERTEX_UNIT_LEAST = 2 ** 6;
var VERTEX_UNITS_WANTED = 64;
var STEP_MOST = 4;
var START_SPAN = 10;
var D2_LEAST = 2 ** -298;
var B_MOST = 3.4;
var TWO_M32 = 2 ** -32;
function refuse6(words) {
  throw new RangeError(`Program 'umap-layout': ${words}`);
}
function vertexUnitOf(n) {
  let vertices = VERTEX_UNIT_LEAST;
  while (vertices < VERTEX_UNIT_MOST && vertices * VERTEX_UNITS_WANTED < n) vertices *= 2;
  return vertices;
}
var verticesOf = (S, u) => [u * S.vertexUnit, Math.min(S.n, (u + 1) * S.vertexUnit)];
var UMAP_LAYOUT = defineProgram({
  id: "umap-layout",
  wasm: false,
  shape(params, lengths) {
    const { d, dim, epochs, a, b, alpha, gamma, negatives, seed } = params;
    for (
      const [name, value, least] of
      /** @type {const} */
      [["d", d, 1], ["epochs", epochs, 1], ["negatives", negatives, 0], ["seed", seed, 0]]
    ) {
      if (!Number.isSafeInteger(value) || value < least) refuse6(`${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (dim !== 2 && dim !== 3) refuse6(`a layout has 2 or 3 dimensions, not ${String(dim)}.`);
    if (!(a > 0) || !Number.isFinite(a) || !(b > 0) || !(b <= B_MOST)) refuse6(`the curve's a is ${String(a)} and b ${String(b)}: a is above 0, b above 0 and at most ${B_MOST}.`);
    if (!(alpha > 0) || !Number.isFinite(alpha)) refuse6(`alpha is ${String(alpha)}, not a learning rate above 0.`);
    if (!(gamma >= 0) || !Number.isFinite(gamma)) refuse6(`gamma is ${String(gamma)}, not a number of 0 or more.`);
    const { n, entriesMost } = graphShapeOf("umap-layout", lengths);
    if (lengths.latent !== n * d) refuse6(`the latent holds ${formatCountOf(lengths.latent, "value")}, not ${d} for each of the graph's ${formatCountOf(n, "vertex", "vertices")}.`);
    const rowUnit = rowUnitOf(n);
    const vertexUnit = vertexUnitOf(n);
    return {
      n,
      d,
      dim,
      epochs,
      entriesMost,
      rowUnit,
      rowUnits: Math.ceil(n / rowUnit),
      vertexUnit,
      vertexUnits: Math.ceil(n / vertexUnit),
      // A range's sums: its rows, their values, and the upper triangle of their products.
      moments: 1 + d + d * (d + 1) / 2
    };
  },
  buffers: (S) => ({
    latent: { type: "f32", length: S.n * S.d, role: "input", row: S.d },
    ...graphBuffers(S),
    moments: { type: "f64", length: S.rowUnits * S.moments, role: "state" },
    // The latent's mean, then one component a dimension.
    basis: { type: "f64", length: S.d * (1 + S.dim), role: "state" },
    pos0: { type: "f32", length: S.n * S.dim, role: "state" },
    pos1: { type: "f32", length: S.n * S.dim, role: "state" },
    // The snapshot the last epoch wrote: epoch e writes pos1 when e is odd.
    positions: { type: "f32", length: S.n * S.dim, role: "output", row: S.dim, over: S.epochs - 1 & 1 ? "pos1" : "pos0" }
  }),
  phases: {
    // A range of rows: how many are finite, their sums and the sums of their products.
    moments: {
      units: (S) => S.rowUnits,
      writes: (S, a, u) => [["moments", u * S.moments, (u + 1) * S.moments]],
      run(c, u) {
        const { d } = c.S;
        const { latent, moments } = c.v;
        const [from, to] = rowsOf(c.S, u);
        const count2 = u * c.S.moments;
        const sums = count2 + 1;
        const products = sums + d;
        for (let i = from; i < to; i++) {
          const row = i * d;
          let finite2 = 0;
          for (let t = 0; t < d; t++) finite2 += latent[row + t] - latent[row + t];
          if (finite2 !== 0) continue;
          moments[count2]++;
          let pair = products;
          for (let t = 0; t < d; t++) {
            const value = latent[row + t];
            moments[sums + t] += value;
            for (let other = t; other < d; other++) moments[pair++] += value * latent[row + other];
          }
        }
      }
    },
    // One unit: the ranges' sums added in range order, the covariance, its leading eigenvectors.
    solve: {
      units: () => 1,
      writes: (S) => [["basis", 0, S.d * (1 + S.dim)]],
      partial: 1,
      run(c) {
        const { d, dim, rowUnits } = c.S;
        const { moments, basis } = c.v;
        const total = new Float64Array(c.S.moments);
        for (let u = 0; u < rowUnits; u++) {
          for (let at = 0; at < total.length; at++) total[at] += moments[u * total.length + at];
        }
        const placed = total[0];
        c.part[0] = placed;
        if (placed === 0) return;
        for (let t = 0; t < d; t++) basis[t] = total[1 + t] / placed;
        const covariance = new Float64Array(d * d);
        let pair = 1 + d;
        for (let t = 0; t < d; t++) {
          for (let other = t; other < d; other++) {
            covariance[t * d + other] = placed > 1 ? (total[pair] - placed * basis[t] * basis[other]) / (placed - 1) : 0;
            pair++;
          }
        }
        const { vectors } = symmetricEigen(covariance, d);
        basis.set(vectors.subarray(0, Math.min(dim, d) * d), d);
      }
    },
    // A range of rows onto the components, in float32; and the extremes of each dimension.
    project: {
      units: (S) => S.rowUnits,
      writes: (S, a, u) => {
        const [from, to] = rowsOf(S, u);
        return [["pos0", from * S.dim, to * S.dim]];
      },
      partial: 7,
      merged: 7,
      merge(parts, units, out) {
        for (let t = 1; t < 7; t += 2) {
          out[t] = Infinity;
          out[t + 1] = -Infinity;
        }
        for (let u = 0; u < units; u++) {
          if (parts[u * 7] === 0) continue;
          out[0] += parts[u * 7];
          for (let t = 1; t < 7; t += 2) {
            out[t] = Math.min(out[t], parts[u * 7 + t]);
            out[t + 1] = Math.max(out[t + 1], parts[u * 7 + t + 1]);
          }
        }
      },
      run(c, u) {
        const { d, dim } = c.S;
        const { latent, basis, pos0 } = c.v;
        const [from, to] = rowsOf(c.S, u);
        const { part } = c;
        for (let t = 1; t < 7; t += 2) {
          part[t] = Infinity;
          part[t + 1] = -Infinity;
        }
        for (let i = from; i < to; i++) {
          const row = i * d;
          let finite2 = 0;
          for (let t = 0; t < d; t++) finite2 += latent[row + t] - latent[row + t];
          if (finite2 !== 0) {
            pos0.fill(NaN, i * dim, (i + 1) * dim);
            continue;
          }
          part[0]++;
          for (let axis = 0; axis < dim; axis++) {
            const component = d * (1 + axis);
            let sum = 0;
            for (let t = 0; t < d; t++) sum += (latent[row + t] - basis[t]) * basis[component + t];
            const value = Math.fround(sum);
            pos0[i * dim + axis] = value;
            if (value < part[1 + 2 * axis]) part[1 + 2 * axis] = value;
            if (value > part[2 + 2 * axis]) part[2 + 2 * axis] = value;
          }
        }
      }
    },
    // Each dimension stretched to [0, START_SPAN], in place: the call's arguments are its least and its span's factor.
    stretch: {
      units: (S) => S.rowUnits,
      writes: (S, a, u) => {
        const [from, to] = rowsOf(S, u);
        return [["pos0", from * S.dim, to * S.dim]];
      },
      run(c, u, a) {
        const { dim } = c.S;
        const { pos0 } = c.v;
        const [from, to] = rowsOf(c.S, u);
        for (let i = from; i < to; i++) {
          for (let axis = 0; axis < dim; axis++) pos0[i * dim + axis] = (pos0[i * dim + axis] - a[2 * axis]) * a[2 * axis + 1];
        }
      }
    },
    // The graph's largest weight.
    weightMost: {
      units: (S) => S.vertexUnits,
      writes: () => [],
      partial: 1,
      merged: 1,
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[0] = Math.max(out[0], parts[u]);
      },
      run(c, u) {
        const { indptr, data } = c.v;
        const [from, to] = verticesOf(c.S, u);
        let most = 0;
        for (let e = indptr[from], end = indptr[to]; e < end; e++) {
          if (data[e] > most) most = data[e];
        }
        c.part[0] = most;
      }
    },
    // One epoch of a range of vertices: `a` is the epoch and the graph's largest weight.
    epoch: {
      units: (S) => S.vertexUnits,
      weight: (S, a, u) => verticesOf(S, u)[1] - verticesOf(S, u)[0],
      writes: (S, a, u) => {
        const [from, to] = verticesOf(S, u);
        return [[a[0] & 1 ? "pos1" : "pos0", from * S.dim, to * S.dim]];
      },
      partial: 1,
      run(c, u, call) {
        const epoch = call[0];
        const weightMost = call[1];
        const { n, dim, epochs } = c.S;
        const { a, b, alpha, gamma, negatives, seed } = c.params;
        const { indptr, indices, data } = c.v;
        const before = epoch & 1 ? c.v.pos0 : c.v.pos1;
        const after = epoch & 1 ? c.v.pos1 : c.v.pos0;
        const [from, to] = verticesOf(c.S, u);
        const three = dim === 3;
        const rate = alpha * (1 - epoch / epochs);
        const perWeight = weightMost > 0 ? 1 / weightMost : 0;
        const least = 1 / epochs;
        const pull = -2 * a * b;
        const push = 2 * gamma * b;
        const earlier = epoch - 1;
        let fired = 0;
        for (let v = from; v < to; v++) {
          const own = v * dim;
          let x = before[own];
          let y = before[own + 1];
          let z = three ? before[own + 2] : 0;
          const key = key3(seed, v, epoch);
          let drawn = 0;
          for (let e = indptr[v], end = indptr[v + 1]; e < end; e++) {
            const w = data[e] * perWeight;
            if (w < least || Math.floor(epoch * w) <= Math.floor(earlier * w)) continue;
            fired++;
            let sx = 0;
            let sy = 0;
            let sz = 0;
            for (let step = 0; step <= negatives; step++) {
              let other = indices[e];
              if (step > 0) {
                let h = key + Math.imul(drawn++, 2654435769) | 0;
                h ^= h >>> 16;
                h = Math.imul(h, 2246822507);
                h ^= h >>> 13;
                h = Math.imul(h, 3266489909);
                h ^= h >>> 16;
                other = Math.floor((h >>> 0) * n * TWO_M32);
                if (other === v) continue;
              }
              const there = other * dim;
              const dx = x - before[there];
              const dy = y - before[there + 1];
              const dz = three ? z - before[there + 2] : 0;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (!(d2 >= D2_LEAST)) continue;
              const high = highWord(d2);
              const pe = (high >>> 20 & 2047) - 1023;
              const pj = high >>> 13 & 127;
              const pt = d2 * TWO_POW2[1024 - pe] * INV_C2[pj] - 1;
              const pl = pt * (1 + pt * (-0.5 + pt * (0.3333333333333333 - pt * 0.25)));
              const py = b * (pe * LN2_HI2 + (pl - LOG_INV_C2[pj] + pe * LN2_LO2));
              const pk = Math.floor(py * INV_LN2_642 + 0.5);
              const pr = py - pk * LN2_64_HI2 - pk * LN2_64_LO2;
              const pi = pk & 63;
              const power = (1 + pr * (1 + pr * (0.5 + pr * 0.16666666666666666))) * EXP_PART2[pi] * TWO_POW2[(pk - pi) / 64 + 1024];
              let force;
              let size;
              if (step === 0) {
                force = pull * power / (d2 * (a * power + 1));
                size = 2 * rate;
              } else {
                force = push / ((1e-3 + d2) * (a * power + 1));
                size = rate;
              }
              const gx = force * dx;
              const gy = force * dy;
              sx += (gx > STEP_MOST ? STEP_MOST : gx < -STEP_MOST ? -STEP_MOST : gx) * size;
              sy += (gy > STEP_MOST ? STEP_MOST : gy < -STEP_MOST ? -STEP_MOST : gy) * size;
              if (three) {
                const gz = force * dz;
                sz += (gz > STEP_MOST ? STEP_MOST : gz < -STEP_MOST ? -STEP_MOST : gz) * size;
              }
            }
            x += sx;
            y += sy;
            z += sz;
          }
          after[own] = x;
          after[own + 1] = y;
          if (three) after[own + 2] = z;
        }
        c.part[0] = fired;
      }
    }
  },
  *plan(S) {
    yield ["moments"];
    const placed = (yield ["solve"])[0];
    const extremes = yield ["project"];
    const stretch = [];
    for (let axis = 0; axis < 3; axis++) {
      const low = extremes[1 + 2 * axis];
      const high = extremes[2 + 2 * axis];
      stretch.push(high > low ? low : 0, high > low ? START_SPAN / (high - low) : 0);
    }
    yield ["stretch", ...stretch];
    const weightMost = (yield ["weightMost"])[0];
    let firings = 0;
    for (let epoch = 1; epoch < S.epochs; epoch++) firings += (yield ["epoch", epoch, weightMost])[0];
    return { summary: { vertices: S.n, placed, nonFinite: S.n - placed, epochs: S.epochs, firings, weightMost } };
  },
  // The start in latent values (each read with its row's others, then once more); the epochs in entries scanned.
  work: (S) => [
    { phase: "moments", count: S.n * S.d * (S.d + 1) / 2 },
    { phase: "project", count: S.n * S.d * S.dim },
    { phase: "epoch", count: (S.epochs - 1) * S.entriesMost }
  ],
  // One worker's nanoseconds for one count of each phase's work, by how a run's arrays cross threads, for a price
  // before this machine has run the program: the middle of the three engines (measured: developer doc 40). The
  // first run's own rates take their place.
  // Handed over, an epoch also costs what its positions take to reach the other workers.
  rates: {
    shared: { moments: 3, project: 5.2, epoch: 55 },
    handed: { moments: 3, project: 5.2, epoch: 100 }
  },
  examples: [
    {
      name: "groups in two dimensions, vertices with no edge, spare room after the entries",
      params: { d: 5, dim: 2, epochs: 14, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 420, 5), ...exampleGraph(rng, { n: 420, degree: 5, alone: 6, spare: 11 }) })
    },
    {
      name: "three dimensions, a tighter curve, weights that are not of [0, 1], rows that are not finite",
      params: { d: 4, dim: 3, epochs: 9, a: 1.5769434601962196, b: 0.8950608779914887, alpha: 1, gamma: 1, negatives: 3, seed: 7 },
      inputs: (rng) => {
        const latent = exampleLatent(rng, 300, 4);
        latent[17 * 4 + 2] = NaN;
        latent[299 * 4] = Infinity;
        return { latent, ...exampleGraph(rng, { n: 300, degree: 4, weightMost: 37.5 }) };
      }
    },
    {
      name: "a latent of fewer dimensions than the layout",
      params: { d: 2, dim: 3, epochs: 6, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 1 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 90, 2), ...exampleGraph(rng, { n: 90, degree: 3 }) })
    },
    {
      name: "a learning rate that starts under 1",
      params: { d: 5, dim: 2, epochs: 11, a: 0.5830300205483709, b: 1.334166992455648, alpha: 0.25, gamma: 1, negatives: 5, seed: 3 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 260, 5), ...exampleGraph(rng, { n: 260, degree: 5 }) })
    },
    {
      name: "fewer vertices than a unit, one epoch: the start itself",
      params: { d: 3, dim: 2, epochs: 1, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 5, 3), ...exampleGraph(rng, { n: 5, groups: 1, degree: 2 }) })
    },
    {
      name: "every cell at one place",
      params: { d: 3, dim: 2, epochs: 4, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: (rng) => ({ latent: new Float32Array(12 * 3).fill(2.5), ...exampleGraph(rng, { n: 12, groups: 2, degree: 3 }) })
    },
    {
      name: "one vertex",
      params: { d: 3, dim: 2, epochs: 5, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: (rng) => ({ latent: exampleLatent(rng, 1, 3), indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0) })
    },
    {
      name: "no vertex",
      params: { d: 3, dim: 2, epochs: 5, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: () => ({ latent: new Float32Array(0), indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0) })
    }
  ]
});

// assets/js/numerics/programs/index.js
var PROGRAMS = Object.freeze([
  NEIGHBOR_SEARCH,
  NEIGHBOR_EXACT,
  FUZZY_GRAPH,
  UMAP_LAYOUT,
  LEIDEN
]);

// assets/js/utils/errors.js
var REPORTED = /* @__PURE__ */ Symbol.for("cellucid.failureReported");
function isReported(error) {
  return error !== null && typeof error === "object" && error[REPORTED] === true;
}

// assets/js/utils/error-wire.js
var KEPT = ["code", "key", "reason", "bytes", "details", "columns", "feature", "offset", "status", "url"];
function toWire(error, seen = /* @__PURE__ */ new Set()) {
  if (error === null || typeof error !== "object" || typeof error.message !== "string") {
    return { name: "Error", message: String(error) };
  }
  const record = { name: typeof error.name === "string" ? error.name : "Error", message: error.message };
  seen.add(error);
  const kind = cancellationKind(error);
  if (kind !== null) record.kind = kind;
  if (isReported(error)) record.reported = true;
  if (typeof error.source === "string") record.sourceType = error.source;
  for (const key of KEPT) {
    if (key === "code" && typeof DOMException === "function" && error instanceof DOMException) continue;
    if (error[key] === void 0) continue;
    try {
      record[key] = structuredClone(error[key]);
    } catch {
      record[key] = String(error[key]);
    }
  }
  if (error.cause !== void 0 && !seen.has(error.cause)) record.cause = toWire(error.cause, seen);
  if (Array.isArray(error.errors)) record.errors = error.errors.filter((item) => !seen.has(item)).map((item) => toWire(item, seen));
  return record;
}

// assets/js/app/worker-pool/task-types.js
var KERNEL_RUN = "KERNEL_RUN";
var KERNEL_PASS = "KERNEL_PASS";
var KERNEL_RELEASE = "KERNEL_RELEASE";

// assets/js/app/worker-pool/pool-worker.js
var workerId = null;
var { runTask, takeDelivery } = createWorkerTasks();
function resultBuffers(result) {
  const buffers = [];
  const collect = (value, depth) => {
    if (ArrayBuffer.isView(value)) {
      if (value.buffer instanceof ArrayBuffer && !buffers.includes(value.buffer)) {
        buffers.push(value.buffer);
      }
      return;
    }
    if (depth === 0 || value === null || typeof value !== "object") return;
    for (const item of Array.isArray(value) ? value : Object.values(value)) {
      collect(item, depth - 1);
    }
  };
  collect(result, 3);
  return buffers;
}
function answer(requestId, run) {
  let result;
  try {
    result = run();
  } catch (error) {
    self.postMessage({ requestId, success: false, error: toWire(error) });
    return;
  }
  self.postMessage({ requestId, success: true, result }, resultBuffers(result));
}
self.onmessage = function(e) {
  const { type, payload, requestId } = e.data;
  if (type === "INIT") {
    if (payload === null || typeof payload !== "object" || !Number.isSafeInteger(payload.id) || payload.id < 0) {
      throw new TypeError("A pool worker's INIT requires an exact non-negative id");
    }
    workerId = payload.id;
    self.postMessage({ type: "INIT_ACK", workerId });
    return;
  }
  if (type === KERNEL_PASS) {
    deliverToMember(payload.run, payload.from, payload.message);
    return;
  }
  if (type === KERNEL_RUN) {
    runMember(payload, { programs: PROGRAMS, post: (event, transfer = []) => self.postMessage({ requestId, event }, transfer) }).then(
      (result) => self.postMessage({ requestId, success: true, result }),
      (error) => self.postMessage({ requestId, success: false, error: toWire(error) })
    );
    return;
  }
  if (type === KERNEL_RELEASE) {
    answer(requestId, () => ({ released: releaseMember(payload.chain) }));
    return;
  }
  if (payload !== null && typeof payload === "object" && payload.delivery !== void 0) {
    const { delivery, ...rest } = payload;
    takeDelivery(delivery).then(
      (delivered) => answer(requestId, () => delivered === null ? { lost: true } : runTask(type, { ...rest, ...delivered })),
      (error) => self.postMessage({ requestId, success: false, error: toWire(error) })
    );
    return;
  }
  answer(requestId, () => runTask(type, payload));
};
self.onerror = function(error) {
  console.error("[PoolWorker] Unhandled error:", error);
};
//# sourceMappingURL=pool-worker.2dda25638b27.js.map
