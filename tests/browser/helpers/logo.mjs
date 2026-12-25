/** What a person sees of the logo, read from its picture on the screen. */

import { expect } from './test.mjs';
import { decodePng } from './png-pixels.mjs';
import { WITHOUT_NOTICES } from './what-pages-said.mjs';

/** The relative luminance of `[r, g, b]` (WCAG). */
function luminance(color) {
  const [r, g, b] = color.map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * How far the cell and the letters of the drawn logo stand off the card they
 * are on (contrast ratios): the cell by the color most of the logo's left
 * quarter has that is neither the card's nor the white light's, the letters by
 * the strongest beyond its first third. The picture's corner is the card.
 */
async function logoContrast(logo) {
  const { width, height, channels, pixels } = decodePng(await logo.screenshot(WITHOUT_NOTICES));
  const at = (x, y) => [...pixels.subarray((y * width + x) * channels, (y * width + x) * channels + 3)];
  const ratio = (one, other) => {
    const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b);
    return (high + 0.05) / (low + 0.05);
  };
  const card = at(0, 0);
  const seen = new Map();
  let letters = 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = at(x, y);
      if (x > 0.3 * width) letters = Math.max(letters, ratio(card, color));
      else if (x < 0.25 * width && ratio(card, color) > 1.1 && ratio([255, 255, 255], color) > 1.1) seen.set(`${color}`, (seen.get(`${color}`) ?? 0) + 1);
    }
  }
  const [cell] = [...seen].sort((a, b) => b[1] - a[1])[0] ?? [`${card}`];
  return { cell: ratio(card, cell.split(',').map(Number)), letters };
}

/** The logo is drawn and stands off its card: its letters as text must, its cell as a picture must (WCAG 1.4.3, 1.4.11). */
export async function expectLogoLegible(logo) {
  await expect(logo).toBeVisible();
  await expect.poll(async () => (await logoContrast(logo)).letters, { message: 'the logo\'s letters on their card' }).toBeGreaterThan(7);
  expect((await logoContrast(logo)).cell, 'the logo\'s cell on its card').toBeGreaterThan(3);
}
