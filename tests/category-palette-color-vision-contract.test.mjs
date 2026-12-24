/**
 * What the category palette is to a colorblind reader, measured: the first
 * 24 category colors do not "stay distinct for red–green color blindness",
 * so no page says they do. Simulated with Machado et al. (2009), the model the export
 * preview uses, vivid cerulean and iris purple (categories 2 and 10) differ by
 * ΔE2000 1.0 under deuteranopia: the same color. The preview simulates in
 * linear light; the "Coblis" matrices on encoded sRGB showed those two as
 * plainly different, so a figure a colorblind reader cannot read passed it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { CATEGORY_PALETTES, categoryPaletteColor, getCategoryColor } from '../assets/js/data/palettes.js';
import { applyColorblindSimulationToImageData } from '../assets/js/app/exports/figure/colorblindness.js';

/** One sRGB color as a reader with `mode` sees it, as the figure export simulates a picture: one pixel. */
function simulateColorVision(rgb, mode) {
  const image = { data: new Uint8ClampedArray([...rgb, 255]) };
  applyColorblindSimulationToImageData(image, mode);
  return [...image.data.subarray(0, 3)];
}

/** CIELAB of an sRGB byte triple (D65). */
function lab([r, g, b]) {
  const lin = v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}

/** CIEDE2000 between two CIELAB colors. */
function deltaE2000([L1, a1, b1], [L2, a2, b2]) {
  const rad = d => (d * Math.PI) / 180;
  const deg = r => (r * 180) / Math.PI;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1 = (deg(Math.atan2(b1, a1p)) + 360) % 360;
  const h2 = (deg(Math.atan2(b2, a2p)) + 360) % 360;
  let dh = h2 - h1;
  if (C1p * C2p === 0) dh = 0;
  else if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dL = L2 - L1;
  const dC = C2p - C1p;
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dh / 2));
  const Lb = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hb = Math.abs(h1 - h2) <= 180 ? (h1 + h2) / 2 : (h1 + h2 < 360 ? (h1 + h2 + 360) / 2 : (h1 + h2 - 360) / 2);
  if (C1p * C2p === 0) hb = h1 + h2;
  const T = 1 - 0.17 * Math.cos(rad(hb - 30)) + 0.24 * Math.cos(rad(2 * hb))
    + 0.32 * Math.cos(rad(3 * hb + 6)) - 0.2 * Math.cos(rad(4 * hb - 63));
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2);
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;
  const RT = -2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7)) * Math.sin(rad(60 * Math.exp(-(((hb - 275) / 25) ** 2))));
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}

const bytes = rgb01 => rgb01.slice(0, 3).map(v => Math.round(v * 255));
const seen = (rgb, mode) => lab(simulateColorVision(rgb, mode));

/** Two colors a reader tells apart at a glance in small marks. */
const DISTINCT_DELTA_E = 10;

/** How many of the first colors of palette `paletteId` stay distinct for a red–green colorblind reader. */
function distinctRedGreenPrefix(limit = 24, paletteId = 'cellucid') {
  const colors = Array.from({ length: limit }, (_, index) => bytes(categoryPaletteColor(paletteId, index)));
  for (let n = 2; n <= limit; n++) {
    for (const mode of ['deuteranopia', 'protanopia']) {
      for (let i = 0; i < n - 1; i++) {
        if (deltaE2000(seen(colors[i], mode), seen(colors[n - 1], mode)) < DISTINCT_DELTA_E) return n - 1;
      }
    }
  }
  return limit;
}

test('the preview simulates Machado et al. (2009) in linear light: the palette\'s known confusion shows', () => {
  const cerulean = bytes(getCategoryColor(1));
  const irisPurple = bytes(getCategoryColor(9));
  assert.deepEqual(cerulean, [0, 119, 200]);
  assert.deepEqual(irisPurple, [125, 87, 194]);
  // Plainly different to normal vision…
  assert.ok(deltaE2000(lab(cerulean), lab(irisPurple)) > 20);
  // …the same color to a deuteranope (the old matrices showed ΔE2000 ≈ 30 here).
  assert.ok(deltaE2000(seen(cerulean, 'deuteranopia'), seen(irisPurple, 'deuteranopia')) < 2.3);
  // A dichromat model keeps grays gray and white white.
  for (const mode of ['deuteranopia', 'protanopia', 'tritanopia']) {
    for (const gray of [0, 64, 128, 200, 255]) {
      const [r, g, b] = simulateColorVision([gray, gray, gray], mode);
      assert.ok(Math.abs(r - gray) <= 1 && Math.abs(g - gray) <= 1 && Math.abs(b - gray) <= 1, `${mode} keeps ${gray}`);
    }
  }
  // 'none' changes nothing, and alpha is never changed.
  assert.deepEqual(simulateColorVision([12, 34, 56], 'none'), [12, 34, 56]);
  const image = { data: new Uint8ClampedArray([...cerulean, 255, ...irisPurple, 128]) };
  applyColorblindSimulationToImageData(image, 'protanopia');
  assert.deepEqual([image.data[3], image.data[7]], [255, 128]);
});

test('of the category colors, a red–green colorblind reader tells only the first two apart', () => {
  // Measured: only the first two colors stay ΔE2000 ≥ 10 apart for both
  // deficiencies, so no page may call the palette colorblind-safe. A palette
  // chosen for color blindness changes this number.
  assert.equal(distinctRedGreenPrefix(), 2);
});

test('the palettes a legend offers for color blindness keep every two of their colors apart for a red–green colorblind reader', () => {
  const palette = id => CATEGORY_PALETTES.find(each => each.id === id);
  // Each of the three, every color of it: what the legend and the agent's
  // action say of them (`color.category.palette`).
  for (const id of ['okabe-ito', 'tol-bright', 'tol-muted']) {
    const { length } = palette(id).colors;
    assert.equal(distinctRedGreenPrefix(length, id), length, id);
  }
  // Tableau 10 is not one of them: its orange and green look alike to a protanope.
  assert.ok(distinctRedGreenPrefix(palette('tableau10').colors.length, 'tableau10') < 10);
  // Cellucid's palette is the one every field opens in.
  assert.deepEqual(categoryPaletteColor('cellucid', 30), getCategoryColor(30));
  // Past its last color a palette goes on around the color wheel, no two of the next 40 alike.
  const okabe = palette('okabe-ito').colors.length;
  const fanned = Array.from({ length: 40 }, (_, index) => bytes(categoryPaletteColor('okabe-ito', okabe + index)).join());
  assert.equal(new Set(fanned).size, 40);
  assert.throws(() => categoryPaletteColor('viridis', 0), { code: 'category-palette' });
});
