import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COLORMAP_TABLE_BUCKETS,
  CONTINUOUS_COLORMAPS,
  getColormapByteTable,
} from '../assets/js/data/palettes.js';
import { NEUTRAL_GRAY_UINT8 } from '../assets/js/rendering/neutral-gray.js';
import {
  scanContinuousColumn,
  writeContinuousColors,
} from '../assets/js/app/state/managers/continuous-colors.js';
import { BENEATH_ALPHA_BYTE } from '../assets/js/rendering/alpha-visibility.js';
import { log10 } from '../assets/js/numerics/det-math.js';

/**
 * The per-cell rule the table-driven kernel must reproduce byte for byte.
 * The alpha byte carries no visibility (the transparency does): 255, and
 * BENEATH_ALPHA_BYTE for the no-value gray, drawn beneath the colored cells.
 */
function referenceColors(values, domain, colormap) {
  const n = values.length;
  const colors = new Uint8Array(n * 4);
  const useLog = domain.scale === 'log';
  const logMin = useLog ? log10(domain.min) : 0;
  const denom = useLog ? log10(domain.max) - logMin : domain.max - domain.min;
  const sample = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const v = values[i];
    let rgb;
    let layer = 255;
    if (Number.isNaN(v) || (useLog && v <= 0)) {
      rgb = [NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8];
      layer = BENEATH_ALPHA_BYTE;
    } else {
      const t = denom === 0
        ? 0.5
        : useLog ? (log10(v) - logMin) / denom : (v - domain.min) / denom;
      colormap.sampleInto(t, sample);
      rgb = sample.map(channel => Math.round(channel * 255));
    }
    colors.set([...rgb, layer], i * 4);
  }
  return colors;
}

function seededValues(n, seed, scale) {
  const values = new Float64Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    values[i] = (x / 2 ** 32) * scale - scale * 0.1;
  }
  return values;
}

/** matplotlib's own table, entries 0, 64, 128, 191 and 255 of 256, of every map the menus offer under its name. */
const MATPLOTLIB = {
  viridis: '440154 3b528b 21918c 5cc863 fde725',
  plasma: '0d0887 7e03a8 cc4778 f89441 f0f921',
  inferno: '000004 57106e bc3754 f98c0a fcffa4',
  magma: '000004 51127c b73779 fb8761 fcfdbf',
  cividis: '00224e 434e6c 7d7c78 bbad6d fee838',
  turbo: '30123b 28bceb a4fc3c fb8122 7a0403',
  twilight: 'e2d9e2 6275ba 301437 b25652 e2d9e2',
  coolwarm: '3b4cc0 8db0fe dddcdc f49a7b b40426',
  spectral: '9e0142 f98e52 ffffbe 89d0a4 5e4fa2',
  rdylbu: 'a50026 f98e52 feffc0 90c3dd 313695',
  rdbu: '67001f e58368 f6f7f7 6bacd1 053061',
  piyg: '8e0152 e897c4 f7f7f6 9ccf64 276419',
  prgn: '40004b ae8bbd f6f7f6 81c581 00441b',
  brbg: '543005 cfa256 f4f5f5 5bb3a8 003c30',
  seismic: '00004c 0101ff fffdfd ff0101 800000',
  ylgnbu: 'ffffd9 c6e9b4 40b5c4 225ea8 081d58',
  ylorrd: 'ffffcc fed976 fd8c3c e31a1c 800026',
  ylorbr: 'ffffe5 fee390 fe9829 cc4c02 662506',
  gnbu: 'f7fcf0 ccebc5 7accc4 2b8cbe 084081',
  bupu: 'f7fcfd bfd3e6 8c95c6 88419d 4d004b',
  rdpu: 'fff7f3 fcc5c0 f767a1 ae017e 49006a',
  purd: 'f7f4f9 d4b9da df64af ce1256 67001f',
  orrd: 'fff7ec fdd49e fc8c59 d7301f 7f0000',
  blues: 'f7fbff c6dbef 6aaed6 2171b5 08306b',
  greens: 'f7fcf5 c7e9c0 73c476 238b45 00441b',
  reds: 'fff5f0 fcbba1 fb694a cb181d 67000d',
  purples: 'fcfbfd dadaeb 9e9ac8 6a51a3 3f007d',
  oranges: 'fff5eb fdd0a2 fd8c3b d94801 7f2704',
  greys: 'ffffff d9d9d9 959595 525252 000000',
  hot: '0b0000 b30000 ff5c00 ffff03 ffffff',
  cool: '00ffff 40bfff 807fff bf40ff ff00ff',
  jet: '000080 0080ff 7dff7a ff9800 800000',
  rainbow: '8000ff 00b5eb 80ffb4 feb562 ff0000',
  ocean: '008000 002040 004080 3f9fbf ffffff',
  terrain: '333399 01cc66 fefe98 805c54 ffffff',
  spring: 'ff00ff ff40bf ff807f ffbf40 ffff00',
  summer: '008066 40a066 80c066 bfdf66 ffff66',
  autumn: 'ff0000 ff4000 ff8000 ffbf00 ffff00',
  winter: '0000ff 0040df 0080bf 00bfa0 00ff80',
  bone: '000000 38384e 707b90 a7c7c7 ffffff',
  copper: '000000 4f3220 9e6440 ec955f ffc77f',
  pink: '1e0000 a16868 d0ac94 e9e9b5 ffffff',
};

test('a colormap under matplotlib\'s name is that colormap, end to end', () => {
  for (const [id, entries] of Object.entries(MATPLOTLIB)) {
    const colormap = CONTINUOUS_COLORMAPS.find(map => map.id === id);
    assert.ok(colormap, id);
    entries.split(' ').forEach((hex, k) => {
      const entry = [0, 64, 128, 191, 255][k];
      const drawn = colormap.sample(entry / 255).map(channel => Math.round(channel * 255));
      const off = Math.max(...drawn.map((byte, channel) => Math.abs(byte - parseInt(hex.slice(channel * 2, channel * 2 + 2), 16))));
      assert.ok(off <= 1, `${id} at entry ${entry}: drawn ${drawn}, matplotlib ${hex}`);
    });
  }
  const own = CONTINUOUS_COLORMAPS.map(map => map.id).filter(id => !(id in MATPLOTLIB));
  assert.deepEqual(own, ['bluered', 'heat'], 'a map of Cellucid\'s own is not named as one of matplotlib\'s');
});

test('the byte table reproduces the sampler at every bucket edge of every colormap', () => {
  const sample = [0, 0, 0];
  const buckets = COLORMAP_TABLE_BUCKETS;
  for (const colormap of CONTINUOUS_COLORMAPS) {
    const table = getColormapByteTable(colormap);
    assert.equal(table.length, (buckets + 1) * 4);
    assert.strictEqual(getColormapByteTable(colormap), table, 'built once per colormap');
    for (let bucket = 0; bucket <= buckets; bucket++) {
      colormap.sampleInto(bucket / buckets, sample);
      const j = bucket * 4;
      assert.equal(table[j], Math.round(sample[0] * 255));
      assert.equal(table[j + 1], Math.round(sample[1] * 255));
      assert.equal(table[j + 2], Math.round(sample[2] * 255));
      assert.ok(table[j + 3] === 0 || table[j + 3] === 1);
    }
  }
});

test('continuous colors equal the per-cell rule for every colormap, scale and domain', () => {
  const n = 4096;
  const raw = seededValues(n, 7, 120);
  for (let i = 0; i < n; i += 97) raw[i] = Number.NaN;
  for (let i = 5; i < n; i += 31) raw[i] = raw[i - 1]; // repeated neighbors
  const domains = [
    { min: 0, max: 100, scale: 'linear' },
    { min: 20, max: 40, scale: 'linear' }, // most values outside: clamped
    { min: 3, max: 3, scale: 'linear' }, // constant domain samples 0.5
    { min: 0.5, max: 90, scale: 'log' }, // non-positive values are missing
  ];
  for (const Values of [Float32Array, Float64Array]) {
    const values = Values.from(raw);
    for (const colormap of CONTINUOUS_COLORMAPS) {
      for (const domain of domains) {
        const colors = new Uint8Array(n * 4);
        writeContinuousColors(colors, values, domain, colormap);
        assert.deepEqual(
          colors,
          referenceColors(values, domain, colormap),
          `${Values.name} ${colormap.id} ${domain.scale} [${domain.min}, ${domain.max}]`
        );
      }
    }
  }
});

test('counts on a log scale equal the per-cell rule, each number\'s color found once however many cells have it', () => {
  const colormap = CONTINUOUS_COLORMAPS[0];
  // Zeros, small counts over and over, the last number whose color is kept and the first that is not, and what is no count.
  const seen = [0, -0, 1, 2, 3, 1, 2, 7, 61, 1000, 65_535, 65_536, 65_537, 2 ** 31, 2 ** 40, 1.5, 0.25, -1, -65_535, Number.NaN];
  const cells = Array.from({ length: 6000 }, (_, cell) => seen[(cell * 7) % seen.length]);
  const domains = [{ min: 1, max: 61, scale: 'log' }, { min: 1, max: 2 ** 40, scale: 'log' }, { min: 2, max: 2, scale: 'log' }];
  for (const Values of [Float32Array, Float64Array]) {
    const values = Values.from(cells);
    const stored = cells.map((_, cell) => cell).filter(cell => values[cell] !== 0);
    const sparse = { length: cells.length, indices: Uint32Array.from(stored), values: Values.from(stored, cell => values[cell]) };
    for (const domain of domains) {
      const expected = referenceColors(values, domain, colormap);
      for (const [form, column] of Object.entries({ dense: values, sparse })) {
        const colors = new Uint8Array(cells.length * 4);
        writeContinuousColors(colors, column, domain, colormap);
        assert.deepEqual(colors, expected, `${Values.name} ${form} [${domain.min}, ${domain.max}]`);
      }
    }
  }
  // Found once: the colormap is sampled for a color no more often than there are different values.
  let samples = 0;
  const counted = {
    ...colormap,
    sampleInto: (t, into) => {
      samples += 1;
      colormap.sampleInto(t, into);
    },
  };
  const colors = new Uint8Array(cells.length * 4);
  writeContinuousColors(colors, Float32Array.from(cells), domains[0], counted);
  samples = 0;
  writeContinuousColors(colors, Float32Array.from(cells, (_, cell) => 1 + cell % 50), domains[0], counted);
  assert.ok(samples <= 50, `${samples} samples for 50 numbers in ${cells.length} cells`);
});

test('a sparse column colors and scans exactly like its dense equivalent', () => {
  const n = 5000;
  const dense = new Float32Array(n);
  const indices = [];
  const values = [];
  for (let cell = 3; cell < n; cell += 37) {
    const value = cell % 5 === 0 ? Number.NaN : (cell % 7) * 0.75 - 1;
    if (value === 0) continue;
    dense[cell] = value;
    indices.push(cell);
    values.push(value);
  }
  const sparse = {
    length: n,
    indices: Uint32Array.from(indices),
    values: Float32Array.from(values),
  };
  const colormap = CONTINUOUS_COLORMAPS[0];
  for (const domain of [
    { min: -1, max: 3.5, scale: 'linear' },
    { min: 0.5, max: 3.5, scale: 'log' },
  ]) {
    const fromDense = new Uint8Array(n * 4);
    const fromSparse = new Uint8Array(n * 4);
    writeContinuousColors(fromDense, dense, domain, colormap);
    writeContinuousColors(fromSparse, sparse, domain, colormap);
    assert.deepEqual(fromSparse, fromDense, domain.scale);
  }
  assert.deepEqual(scanContinuousColumn(sparse), scanContinuousColumn(dense));

  // Every stored value positive: the implicit zeros still count.
  const positive = { length: 4, indices: Uint32Array.of(1, 3), values: Float32Array.of(2, 5) };
  assert.deepEqual(
    scanContinuousColumn(positive),
    scanContinuousColumn(Float32Array.of(0, 2, 0, 5))
  );
});

test('malformed columns and colors are refused', () => {
  const colormap = CONTINUOUS_COLORMAPS[0];
  const domain = { min: 0, max: 1, scale: 'linear' };
  assert.throws(
    () => scanContinuousColumn({ length: 3, indices: Uint32Array.of(2, 1), values: Float32Array.of(1, 1) }),
    { code: 'continuous-column-index-order' }
  );
  assert.throws(
    () => scanContinuousColumn({ length: 2, indices: Uint32Array.of(2), values: Float32Array.of(1) }),
    { code: 'continuous-column-index-order' }
  );
  assert.throws(() => scanContinuousColumn([0, 1]), { code: 'continuous-column-form' });
  assert.throws(
    () => writeContinuousColors(new Uint8Array(4), Float32Array.of(0, 1), domain, colormap),
    { code: 'continuous-colors-alignment' }
  );
  const unaligned = new Uint8Array(new ArrayBuffer(9), 1, 8);
  assert.throws(
    () => writeContinuousColors(unaligned, Float32Array.of(0, 1), domain, colormap),
    { code: 'continuous-colors-alignment' }
  );
});

test('a gene\'s cells at the scale floor are drawn neutral; the rest keep the colormap', () => {
  const colormap = CONTINUOUS_COLORMAPS[0];
  const values = Float32Array.of(0, 0, 0.5, 3, 0, NaN);
  const domain = { min: 0, max: 3, scale: 'linear' };
  const plain = new Uint8Array(values.length * 4);
  writeContinuousColors(plain, values, domain, colormap);
  const floored = new Uint8Array(values.length * 4);
  writeContinuousColors(floored, values, { ...domain, neutralAtOrBelow: 0 }, colormap);
  // The no-value gray is drawn beneath the expressing cells (BENEATH_ALPHA_BYTE).
  const gray = [NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, BENEATH_ALPHA_BYTE];
  for (const cell of [0, 1, 4, 5]) assert.deepEqual([...floored.subarray(cell * 4, cell * 4 + 4)], gray, `cell ${cell}`);
  for (const cell of [2, 3]) assert.deepEqual([...floored.subarray(cell * 4, cell * 4 + 4)], [...plain.subarray(cell * 4, cell * 4 + 4)], `cell ${cell}`);
  // The sparse form: implicit zeros are at the floor too.
  const sparse = { length: 6, indices: Uint32Array.of(2, 3, 5), values: Float32Array.of(0.5, 3, NaN) };
  const fromSparse = new Uint8Array(values.length * 4);
  writeContinuousColors(fromSparse, sparse, { ...domain, neutralAtOrBelow: 0 }, colormap);
  assert.deepEqual([...fromSparse], [...floored]);
});
