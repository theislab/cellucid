// Color utilities and predefined palettes for categorical and continuous fields.
import { ContractError } from '../utils/errors.js';
import { rgb01OfHex } from '../utils/hex-color.js';
import { COLORMAP_STOPS } from './colormap-stops.js';

export function rgbToCss(color) {
  const r = Math.round(color[0] * 255);
  const g = Math.round(color[1] * 255);
  const b = Math.round(color[2] * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Sample a colormap into a caller-owned `[r, g, b]`, allocating nothing:
 * coloring samples once per cell, millions of times per field switch.
 */
function makeColormapSamplerInto(stops) {
  return (t, out) => {
    const clamped = Math.max(0, Math.min(1, t));
    const n = stops.length - 1;
    const x = clamped * n;
    const i0 = Math.floor(x);
    const i1 = Math.min(n, i0 + 1);
    const f = x - i0;
    const c0 = stops[i0];
    const c1 = stops[i1];
    out[0] = c0[0] + (c1[0] - c0[0]) * f;
    out[1] = c0[1] + (c1[1] - c0[1]) * f;
    out[2] = c0[2] + (c1[2] - c0[2]) * f;
    return out;
  };
}

/** The colors of a map of `colormap-stops.js`: six hexadecimal digits a stop. */
function stopsOf(id) {
  const digits = COLORMAP_STOPS[id];
  return Array.from({ length: digits.length / 6 }, (_, i) => (
    rgb01OfHex(`#${digits.slice(i * 6, i * 6 + 6)}`)
  ));
}

// Cellucid's own two, of no published name.
const BLUE_RED_COLORS = [
  [0.000, 0.000, 0.500],
  [0.000, 0.000, 1.000],
  [1.000, 1.000, 1.000],
  [1.000, 0.000, 0.000],
  [0.500, 0.000, 0.000]
];

const HEAT_COLORS = [
  [0.000, 0.000, 0.000],
  [0.500, 0.000, 0.000],
  [0.900, 0.400, 0.000],
  [1.000, 0.800, 0.000],
  [1.000, 1.000, 1.000]
];

/**
 * Buckets of a colormap's byte table: `t` in `[b / B, (b + 1) / B)` reads
 * bucket `b`, and bucket `B` holds `t >= 1`. A power of two, so `t * B` is
 * exact and the bucket of a `t` is exactly `floor(t * B)`.
 */
export const COLORMAP_TABLE_BUCKETS = 65536;

const COLORMAP_BYTE_TABLES = new WeakMap();

/**
 * The colormap's exact RGB bytes per bucket of `t`, four bytes a bucket:
 * `[r, g, b, 0]` when every `t` of the bucket rounds to those bytes, and
 * `[r, g, b, 1]` when the bytes change inside it (the caller samples that `t`
 * itself).
 *
 * Exactness: inside one segment between two stops, each channel the sampler
 * computes (`c0 + (c1 - c0) * f` with `f = t * n - i0`) is a composition of
 * correctly rounded, monotone operations, so the rounded byte is monotone in
 * `t`. A bucket whose closed range stays inside one segment and whose two ends
 * round to the same bytes therefore rounds to them everywhere in between. A
 * bucket that crosses a stop or a byte boundary is marked; about 600 of 65,537
 * buckets are, whatever the colormap. Clamping makes every `t <= 0` the bytes
 * of `t = 0` and every `t >= 1` those of `t = 1`, which buckets 0 and `B` hold
 * (bucket 0 is used for `t < 0` only when it is not marked).
 *
 * Built once per colormap: 65,537 samples.
 *
 * @param {{colors: number[][], sampleInto: Function}} colormap
 * @returns {Uint8Array} `(COLORMAP_TABLE_BUCKETS + 1) * 4` bytes.
 */
export function getColormapByteTable(colormap) {
  let table = COLORMAP_BYTE_TABLES.get(colormap);
  if (table !== undefined) return table;
  const buckets = COLORMAP_TABLE_BUCKETS;
  const segments = colormap.colors.length - 1;
  table = new Uint8Array((COLORMAP_TABLE_BUCKETS + 1) * 4);
  const sample = [0, 0, 0];
  colormap.sampleInto(0, sample);
  let r = Math.round(sample[0] * 255);
  let g = Math.round(sample[1] * 255);
  let b = Math.round(sample[2] * 255);
  let segment = 0;
  for (let bucket = 0; bucket <= buckets; bucket++) {
    const j = bucket * 4;
    table[j] = r;
    table[j + 1] = g;
    table[j + 2] = b;
    if (bucket === buckets) break;
    const next = (bucket + 1) / buckets;
    colormap.sampleInto(next, sample);
    const nextR = Math.round(sample[0] * 255);
    const nextG = Math.round(sample[1] * 255);
    const nextB = Math.round(sample[2] * 255);
    const nextSegment = Math.floor(next * segments);
    table[j + 3] = (
      nextSegment !== segment || nextR !== r || nextG !== g || nextB !== b
    ) ? 1 : 0;
    r = nextR;
    g = nextG;
    b = nextB;
    segment = nextSegment;
  }
  COLORMAP_BYTE_TABLES.set(colormap, table);
  return table;
}

/**
 * @param {string} id
 * @param {string} label
 * @param {number[][]} colors
 * @param {{diverging?: boolean}} [kind] - `diverging`: its middle is a
 *   neutral center, so data spanning 0 is drawn with 0 there
 *   (`color-manager.js` `computeContinuousDomain`)
 */
function buildColormap(id, label, colors, { diverging = false } = {}) {
  const sampleInto = makeColormapSamplerInto(colors);
  return {
    id,
    label,
    diverging,
    colors,
    cssStops: colors.map(rgbToCss),
    sampleInto,
    sample: t => sampleInto(t, [0, 0, 0])
  };
}

/** The least steps a colormap can be cut in: about one in a hundred of it each. */
const LEAST_COLORMAP_STEPS = 100;

/** How many equal steps `colormapPart` cuts a colormap in: every stop of it lies between two of them. */
export function colormapSteps(colormap) {
  const segments = colormap.colors.length - 1;
  return segments * Math.ceil(LEAST_COLORMAP_STEPS / segments);
}

/** @type {WeakMap<object, Map<number, object>>} */
const COLORMAP_PARTS = new WeakMap();

/**
 * The part of a colormap from step `from` to step `to` (`colormapSteps`) as
 * a colormap: exactly its colors between them, whose lowest value is drawn
 * in the color at `from` and whose highest in the one at `to`. The same part
 * is the same object, and the whole of a colormap is itself.
 *
 * @param {(typeof CONTINUOUS_COLORMAPS)[number]} colormap
 * @param {number} from
 * @param {number} to
 * @returns {(typeof CONTINUOUS_COLORMAPS)[number]}
 */
export function colormapPart(colormap, from, to) {
  const steps = colormapSteps(colormap);
  if (!(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from < to && to <= steps)) {
    throw new ContractError('colormap-part', `A colormap whose last color is ${steps} has no part from ${from} to ${to}.`);
  }
  if (from === 0 && to === steps) return colormap;
  let parts = COLORMAP_PARTS.get(colormap);
  if (parts === undefined) {
    parts = new Map();
    COLORMAP_PARTS.set(colormap, parts);
  }
  const key = from * (steps + 1) + to;
  let part = parts.get(key);
  if (part === undefined) {
    const colors = Array.from({ length: to - from + 1 }, (_, i) => colormap.sample((from + i) / steps));
    part = buildColormap(colormap.id, colormap.label, colors, { diverging: colormap.diverging });
    parts.set(key, part);
  }
  return part;
}

/**
 * The colormaps the menus offer. One under matplotlib's name is that map: its
 * stops are read from matplotlib's table (`scripts/generate-colormaps.py`).
 */
export const CONTINUOUS_COLORMAPS = [
  // Perceptually uniform (scientific)
  buildColormap('viridis', 'Viridis', stopsOf('viridis')),
  buildColormap('plasma', 'Plasma', stopsOf('plasma')),
  buildColormap('inferno', 'Inferno', stopsOf('inferno')),
  buildColormap('magma', 'Magma', stopsOf('magma')),
  buildColormap('cividis', 'Cividis', stopsOf('cividis')),
  buildColormap('turbo', 'Turbo', stopsOf('turbo')),
  buildColormap('twilight', 'Twilight', stopsOf('twilight')),
  // Diverging
  buildColormap('coolwarm', 'Coolwarm', stopsOf('coolwarm'), { diverging: true }),
  buildColormap('bluered', 'Blue-Red', BLUE_RED_COLORS, { diverging: true }),
  buildColormap('spectral', 'Spectral', stopsOf('spectral'), { diverging: true }),
  buildColormap('rdylbu', 'RdYlBu', stopsOf('rdylbu'), { diverging: true }),
  buildColormap('rdbu', 'RdBu', stopsOf('rdbu'), { diverging: true }),
  buildColormap('piyg', 'PiYG', stopsOf('piyg'), { diverging: true }),
  buildColormap('prgn', 'PRGn', stopsOf('prgn'), { diverging: true }),
  buildColormap('brbg', 'BrBG', stopsOf('brbg'), { diverging: true }),
  buildColormap('seismic', 'Seismic', stopsOf('seismic'), { diverging: true }),
  // Sequential (multi-hue)
  buildColormap('ylgnbu', 'YlGnBu', stopsOf('ylgnbu')),
  buildColormap('ylorrd', 'YlOrRd', stopsOf('ylorrd')),
  buildColormap('ylorbr', 'YlOrBr', stopsOf('ylorbr')),
  buildColormap('gnbu', 'GnBu', stopsOf('gnbu')),
  buildColormap('bupu', 'BuPu', stopsOf('bupu')),
  buildColormap('rdpu', 'RdPu', stopsOf('rdpu')),
  buildColormap('purd', 'PuRd', stopsOf('purd')),
  buildColormap('orrd', 'OrRd', stopsOf('orrd')),
  // Sequential (single-hue)
  buildColormap('blues', 'Blues', stopsOf('blues')),
  buildColormap('greens', 'Greens', stopsOf('greens')),
  buildColormap('reds', 'Reds', stopsOf('reds')),
  buildColormap('purples', 'Purples', stopsOf('purples')),
  buildColormap('oranges', 'Oranges', stopsOf('oranges')),
  buildColormap('greys', 'Greys', stopsOf('greys')),
  // Classic/Misc
  buildColormap('heat', 'Heat', HEAT_COLORS),
  buildColormap('hot', 'Hot', stopsOf('hot')),
  buildColormap('cool', 'Cool', stopsOf('cool')),
  buildColormap('jet', 'Jet', stopsOf('jet')),
  buildColormap('rainbow', 'Rainbow', stopsOf('rainbow')),
  buildColormap('ocean', 'Ocean', stopsOf('ocean')),
  buildColormap('terrain', 'Terrain', stopsOf('terrain')),
  // Seasonal
  buildColormap('spring', 'Spring', stopsOf('spring')),
  buildColormap('summer', 'Summer', stopsOf('summer')),
  buildColormap('autumn', 'Autumn', stopsOf('autumn')),
  buildColormap('winter', 'Winter', stopsOf('winter')),
  // Special
  buildColormap('bone', 'Bone', stopsOf('bone')),
  buildColormap('copper', 'Copper', stopsOf('copper')),
  buildColormap('pink', 'Pink', stopsOf('pink'))
];

const COLORMAP_LOOKUP = new Map(CONTINUOUS_COLORMAPS.map((m) => [m.id, m]));
export const DEFAULT_COLORMAP_ID = 'viridis';
/** The one a column whose sign says something opens in: 0 is its pale middle, less is blue, more is red. */
export const SIGNED_COLORMAP_ID = 'coolwarm';

export function getColormap(id) {
  return COLORMAP_LOOKUP.get(id) || COLORMAP_LOOKUP.get(DEFAULT_COLORMAP_ID);
}

// Vibrant palette, tuned for distinct hues to normal vision: NOT colorblind-safe
// (simulated deuteranopia/protanopia makes several pairs look alike, e.g. #0077C8
// and #7D57C2; `category-palette-color-vision-contract.test.mjs` measures it).
// Optimized for 3D visualization: high saturation, max adjacent contrast.
// Sources: Okabe-Ito (boosted), IBM Design, Paul Tol bright.
const CATEGORY_PALETTE = [
  [1.000, 0.600, 0.000],  // #FF9900 - Bright orange
  [0.000, 0.467, 0.784],  // #0077C8 - Vivid cerulean
  [0.678, 0.314, 0.878],  // #AD50E0 - Electric violet
  [1.000, 0.898, 0.000],  // #FFE500 - Bright yellow
  [0.000, 0.718, 0.514],  // #00B783 - Vibrant teal
  [0.902, 0.098, 0.467],  // #E61977 - Hot magenta
  [0.298, 0.686, 0.933],  // #4CAFEE - Sky blue
  [0.820, 0.373, 0.000],  // #D15F00 - Burnt orange
  [0.000, 0.620, 0.620],  // #009E9E - Deep cyan
  [0.490, 0.341, 0.761],  // #7D57C2 - Iris purple
  [0.980, 0.502, 0.196],  // #FA8032 - Tangerine
  [0.361, 0.424, 0.820],  // #5C6CD1 - Cornflower
  [0.000, 0.545, 0.431],  // #008B6E - Sea green
  [0.867, 0.180, 0.357],  // #DD2E5B - Raspberry
  [0.455, 0.678, 0.882],  // #74ADE1 - Periwinkle
  [0.925, 0.694, 0.000],  // #ECB100 - Amber
  [0.576, 0.224, 0.655],  // #9339A7 - Plum
  [0.204, 0.592, 0.718],  // #3497B7 - Steel blue
  [0.796, 0.294, 0.180],  // #CB4B2E - Vermilion
  [0.439, 0.502, 0.753],  // #7080C0 - Slate violet
  [0.000, 0.659, 0.569],  // #00A891 - Jade
  [0.573, 0.580, 0.890],  // #9294E3 - Lavender
  [0.761, 0.580, 0.067],  // #C29411 - Old gold
  [0.204, 0.467, 0.537],  // #347789 - Teal blue
];

/** The grays and black of the color picker, for a person to choose; no category is given one unasked (`EXTENDED_CATEGORY_SEEDS`). */
const PICKER_GRAYS = [
  [0.498, 0.498, 0.498],  // Gray
  [0.663, 0.663, 0.663],  // Dark Gray
  [0.827, 0.827, 0.827],  // Light Gray
  [0.412, 0.412, 0.412],  // Dim Gray
  [0.184, 0.310, 0.310],  // Dark Slate Gray
  [0.000, 0.000, 0.000]   // Black
];

export const COLOR_PICKER_PALETTE = [
  // Blues
  [0.121, 0.466, 0.705],  // Blue
  [0.255, 0.412, 0.882],  // Royal Blue
  [0.000, 0.749, 1.000],  // Deep Sky Blue
  [0.529, 0.808, 0.922],  // Sky Blue
  [0.000, 0.000, 0.804],  // Medium Blue
  [0.098, 0.098, 0.439],  // Midnight Blue
  // Greens
  [0.172, 0.627, 0.172],  // Forest Green
  [0.000, 0.502, 0.000],  // Green
  [0.196, 0.804, 0.196],  // Lime Green
  [0.565, 0.933, 0.565],  // Light Green
  [0.000, 0.392, 0.000],  // Dark Green
  [0.180, 0.545, 0.341],  // Sea Green
  // Reds/Oranges
  [0.839, 0.152, 0.156],  // Crimson
  [1.000, 0.000, 0.000],  // Red
  [1.000, 0.388, 0.278],  // Tomato
  [1.000, 0.498, 0.314],  // Coral
  [0.863, 0.078, 0.235],  // Crimson
  [0.698, 0.133, 0.133],  // Fire Brick
  // Oranges/Yellows
  [1.000, 0.498, 0.054],  // Orange
  [1.000, 0.647, 0.000],  // Orange
  [1.000, 0.843, 0.000],  // Gold
  [1.000, 1.000, 0.000],  // Yellow
  [0.741, 0.718, 0.420],  // Dark Khaki
  [1.000, 0.894, 0.710],  // Moccasin
  // Purples/Pinks
  [0.580, 0.404, 0.741],  // Medium Purple
  [0.502, 0.000, 0.502],  // Purple
  [0.541, 0.169, 0.886],  // Blue Violet
  [0.933, 0.510, 0.933],  // Violet
  [0.890, 0.467, 0.761],  // Orchid
  [1.000, 0.412, 0.706],  // Hot Pink
  // Browns
  [0.549, 0.337, 0.294],  // Sienna
  [0.824, 0.412, 0.118],  // Chocolate
  [0.627, 0.322, 0.176],  // Sienna
  [0.545, 0.271, 0.075],  // Saddle Brown
  [0.871, 0.722, 0.529],  // Burly Wood
  [0.961, 0.871, 0.702],  // Wheat
  ...PICKER_GRAYS,
  // Cyans/Teals
  [0.090, 0.745, 0.811],  // Dark Turquoise
  [0.000, 0.808, 0.820],  // Dark Cyan
  [0.251, 0.878, 0.816],  // Turquoise
  [0.000, 1.000, 1.000],  // Cyan
  [0.282, 0.820, 0.800],  // Medium Turquoise
  [0.373, 0.620, 0.627]   // Cadet Blue
];

const GOLDEN_ANGLE_DEGREES = 137.50776405003785;
// Without the grays: a gray category reads as cells with no value (`rendering/neutral-gray.js`), a black one is lost on a dark background.
const EXTENDED_CATEGORY_SEEDS = [...CATEGORY_PALETTE, ...COLOR_PICKER_PALETTE.filter(color => !PICKER_GRAYS.includes(color))];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function hslToRgb01(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (h % 1) * 6;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hp < 1) {
    r1 = c; g1 = x; b1 = 0;
  } else if (hp < 2) {
    r1 = x; g1 = c; b1 = 0;
  } else if (hp < 3) {
    r1 = 0; g1 = c; b1 = x;
  } else if (hp < 4) {
    r1 = 0; g1 = x; b1 = c;
  } else if (hp < 5) {
    r1 = x; g1 = 0; b1 = c;
  } else {
    r1 = c; g1 = 0; b1 = x;
  }

  const m = l - c / 2;
  return [r1 + m, g1 + m, b1 + m];
}

/**
 * The colors a Scanpy palette gives the categories of one field.
 *
 * `stored` is `uns['<key>_colors']` as the file holds it: one color per
 * category, in category order, as `sc.pl.*` writes it. Read as Scanpy reads
 * it: a palette shorter than the categories is not used (Scanpy draws its own
 * colors then), and a longer one gives its first colors. Scanpy writes hex
 * colors; a palette holding anything else among the colors it gives is not
 * used, rather than mixing its colors with Cellucid's. Null when there is no
 * palette to use.
 *
 * @param {unknown} stored
 * @param {number} categoryCount
 * @returns {Array<[number, number, number]>|null}
 */
export function scanpyCategoryPalette(stored, categoryCount) {
  if (!Number.isSafeInteger(categoryCount) || categoryCount < 0) {
    throw Object.assign(new RangeError('A palette colors a non-negative whole number of categories.'), { code: 'palette-category-count' });
  }
  if (!Array.isArray(stored) || categoryCount === 0 || stored.length < categoryCount) return null;
  const colors = [];
  for (let index = 0; index < categoryCount; index++) {
    const rgb = rgb01OfHex(stored[index]);
    if (rgb === null) return null;
    colors.push(rgb);
  }
  return colors;
}

/**
 * The colors of a categorical's categories when it is coded by the ones its
 * open cells hold (`AnnDataReader._readPresentCategorical`): `stored` the
 * stored position of each, `colors` the file's colors of them
 * (`uns['<key>_colors']` at those positions, or null). Each category takes
 * the color it has with every category open -- the file's, when each of
 * the categories found has a hex color (`scanpyCategoryPalette`), else
 * Cellucid's at its stored position (`getCategoryColor`) -- so a share of
 * the cells, or more of them opened later, shows each category in the same
 * color. A fresh array the caller owns.
 *
 * @param {ReadonlyArray<string>|null} colors
 * @param {ArrayLike<number>} stored
 * @returns {Array<[number, number, number]>}
 */
export function presentCategoryPalette(colors, stored) {
  const file = scanpyCategoryPalette(colors, stored.length);
  if (file !== null) return file;
  return Array.from(stored, position => {
    const color = getCategoryColor(position);
    return [color[0], color[1], color[2]];
  });
}

/**
 * The color category `idx` of a categorical field opens with: its file's
 * palette (`field.palette`, `scanpyCategoryPalette`) while that still has one
 * color per category, else Cellucid's own (`getCategoryColor`). Merging
 * categories changes their count, and a palette written for the file's
 * categories no longer says which color each one has. A fresh array the
 * caller owns.
 *
 * @param {{categories: ReadonlyArray<unknown>, palette?: ReadonlyArray<ReadonlyArray<number>>|null}} field
 * @param {number} idx
 * @returns {number[]}
 */
export function defaultCategoryColor(field, idx) {
  const palette = field.palette;
  const color = Array.isArray(palette) && palette.length === field.categories?.length
    ? palette[idx]
    : getCategoryColor(idx);
  return [color[0], color[1], color[2]];
}

/**
 * How many colors of the category sequence (`getCategoryColor`) are the
 * designed palettes, before the sequence fans out around the color wheel.
 *
 * @returns {number}
 */
export function getCategoryColorSeedCount() {
  return EXTENDED_CATEGORY_SEEDS.length;
}

/** A palette's colors as drawn, from `#rrggbb`. */
function paletteOfHex(colors) {
  return Object.freeze(colors.map(hex => Object.freeze(rgb01OfHex(hex))));
}

/**
 * The palettes a categorical field can be drawn in, chosen in its legend
 * (`DataState.setCategoryPalette`, the action `color.category.palette`).
 * Cellucid's own is the sequence every field opens in when its file brings
 * no colors; every two colors of Okabe–Ito (without its black, which a dark
 * background hides) and of Paul Tol's bright and muted stay apart for a
 * red–green colorblind reader; Tableau 10 is matplotlib's `tab10`. Past its last color a palette
 * goes on around the color wheel as Cellucid's does (`categoryPaletteColor`).
 */
export const CATEGORY_PALETTES = Object.freeze([
  Object.freeze({ id: 'cellucid', label: 'Cellucid', colors: Object.freeze(EXTENDED_CATEGORY_SEEDS) }),
  Object.freeze({ id: 'okabe-ito', label: 'Okabe–Ito', colors: paletteOfHex(['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7']) }),
  Object.freeze({ id: 'tol-bright', label: 'Tol bright', colors: paletteOfHex(['#4477AA', '#EE6677', '#228833', '#CCBB44', '#66CCEE', '#AA3377', '#BBBBBB']) }),
  Object.freeze({ id: 'tol-muted', label: 'Tol muted', colors: paletteOfHex(['#CC6677', '#332288', '#DDCC77', '#117733', '#88CCEE', '#882255', '#44AA99', '#999933', '#AA4499']) }),
  Object.freeze({ id: 'tableau10', label: 'Tableau 10', colors: paletteOfHex(['#1F77B4', '#FF7F0E', '#2CA02C', '#D62728', '#9467BD', '#8C564B', '#E377C2', '#7F7F7F', '#BCBD22', '#17BECF']) }),
]);

const CATEGORY_PALETTE_LOOKUP = new Map(CATEGORY_PALETTES.map(palette => [palette.id, palette]));

/**
 * A category palette by its id; a name no palette has is refused.
 *
 * @param {string} id
 */
export function requireCategoryPalette(id) {
  const palette = CATEGORY_PALETTE_LOOKUP.get(id);
  if (palette === undefined) {
    throw new ContractError('category-palette', `${JSON.stringify(id)} is not a category palette (${CATEGORY_PALETTES.map(each => each.id).join(', ')}).`);
  }
  return palette;
}

/**
 * Category `idx`'s color in palette `paletteId`: the palette's own colors
 * first, then hues fanned out around the color wheel by the golden angle,
 * so no two of the first hundreds of categories look alike.
 *
 * @param {string} paletteId
 * @param {number} idx
 * @returns {ReadonlyArray<number>}
 */
export function categoryPaletteColor(paletteId, idx) {
  const { colors } = requireCategoryPalette(paletteId);
  if (idx < colors.length) return colors[idx];
  const offset = idx - colors.length;
  const hue = ((offset * GOLDEN_ANGLE_DEGREES) % 360) / 360;
  const sat = clamp(0.62 + 0.1 * Math.sin(offset * 0.8), 0.45, 0.82);
  const light = clamp(0.54 + 0.12 * Math.cos(offset * 0.6), 0.38, 0.72);
  return hslToRgb01(hue, sat, light);
}

/**
 * The color Cellucid gives category `idx` of a field that brings none: its
 * own palette's (`categoryPaletteColor('cellucid', idx)`).
 *
 * @param {number} idx
 * @returns {ReadonlyArray<number>}
 */
export function getCategoryColor(idx) {
  return categoryPaletteColor('cellucid', idx);
}

/**
 * The colors a field drawn in palette `paletteId` gives a category it gains,
 * by the category's index (`colorAt`), and how many of them are the
 * palette's own (`designed`, which `distinct-colors.js` searches first):
 * the palette chosen for the field, or, for `'default'`, Cellucid's.
 *
 * @param {string} paletteId - An id of `CATEGORY_PALETTES`, or `'default'`
 * @returns {{colorAt: (index: number) => ReadonlyArray<number>, designed: number}}
 */
export function categoryColorSequence(paletteId) {
  const { id, colors } = requireCategoryPalette(paletteId === 'default' ? 'cellucid' : paletteId);
  return { colorAt: index => categoryPaletteColor(id, index), designed: colors.length };
}
