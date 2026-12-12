// The plot a person sees in a place, while a redraw is under way too.
//
// A plot drawn again is drawn into a hidden candidate beside the one shown,
// which stays until the new one is whole (`analysis/shared/plot-render-slot.js`:
// no flash of an empty box): for that moment the place holds two plots, the
// new one `visibility: hidden` and `aria-hidden`. What a person reads is the
// one shown.

/**
 * The Plotly plot shown in `scope`: the one committed, never a candidate
 * still being drawn.
 *
 * @param {import('@playwright/test').Locator|import('@playwright/test').Page} scope
 * @returns {import('@playwright/test').Locator}
 */
export const shownPlot = scope => scope.locator('.js-plotly-plot').filter({ visible: true });
