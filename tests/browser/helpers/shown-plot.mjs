// The plot a person sees in a place, while a redraw is under way too.
//
// A plot drawn again is drawn into a hidden candidate beside the one shown,
// which stays until the new one is whole (`analysis/shared/plot-render-slot.js`:
// no flash of an empty box): for that moment the place holds two plots, the
// new one `visibility: hidden` and `aria-hidden`. What a person reads is the
// one shown.
//
// What a plot holds (`data`, `layout`) while it may be drawn again is read in one
// step from the element around it (`scope.evaluate(node => node.querySelector(…))`):
// a locator finds the plot in one step and reads it in the next, and a plot
// retired in between holds nothing.

import { expect } from './test.mjs';
import { stands } from './standing-presses.mjs';

/**
 * The Plotly plot shown in `scope`: the one committed, never a candidate
 * still being drawn.
 *
 * @param {import('@playwright/test').Locator|import('@playwright/test').Page} scope
 * @returns {import('@playwright/test').Locator}
 */
export const shownPlot = scope => scope.locator('.js-plotly-plot').filter({ visible: true });

/**
 * The middle of a mark of the plot shown in `scope`, in the window, once the plot stands: found and measured in one
 * step, for a draw takes a mark away and puts another in its place. For the marks under Plotly's own layer, which takes the pointer for them;
 * what takes the pointer itself (an annotation) has `hover()` and `click()`, which wait for it.
 *
 * @param {import('@playwright/test').Locator} scope - The element around the plot, which no draw replaces
 * @param {string} marks - The selector of the marks, inside the plot
 * @param {number} [at] - Which of them; from the last where negative
 * @returns {Promise<{x: number, y: number}>}
 */
export async function middleOfMark(scope, marks, at = 0) {
  await expect(shownPlot(scope).locator(marks).nth(at)).toBeAttached();
  await stands(shownPlot(scope));
  return scope.evaluate((node, [selector, index]) => {
    const plot = node.querySelector('.js-plotly-plot:not([aria-hidden])');
    const { left, top, width, height } = [...plot.querySelectorAll(selector)].at(index).getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  }, /** @type {const} */ ([marks, at]));
}

/**
 * What a heatmap's label says when a person points at the square in its
 * middle, a line each: the one label Plotly draws there. The pointer goes to
 * the center of the square, for the middle of the plot itself can be the
 * border of two, where a part of a pixel says which of them answers.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} plot - `shownPlot`'s
 * @returns {Promise<string[]>}
 */
export async function labelOfTheMiddleSquare(page, plot) {
  const label = plot.locator('.hoverlayer .hovertext');
  await page.mouse.move(1, 1);
  await expect(label).toHaveCount(0);
  await plot.scrollIntoViewIfNeeded();
  await stands(plot);
  const square = await plot.evaluate(graph => {
    const { x, y, xaxis, yaxis } = graph._fullData.find(({ type }) => type === 'heatmap');
    const middleOf = (places, name) => {
      const axis = graph._fullLayout[name.replace(/^[xy]/, '$&axis')];
      return axis._offset + axis.d2p(places[Math.floor(places.length / 2)]);
    };
    const { left, top } = graph.getBoundingClientRect();
    return { x: left + middleOf(x, xaxis), y: top + middleOf(y, yaxis) };
  });
  await page.mouse.move(square.x - 1, square.y);
  await page.mouse.move(square.x, square.y);
  await expect(label).toHaveCount(1);
  const lines = label.locator('text.nums .line');
  const lefts = await lines.evaluateAll(each => each.map(line => Math.round(line.getBoundingClientRect().left)));
  expect(new Set(lefts).size, `its lines stand under each other: ${lefts}`).toBe(1);
  return lines.allTextContents();
}
