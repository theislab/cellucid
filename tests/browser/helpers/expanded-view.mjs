/**
 * The expanded view (`app/analysis/ui/components/modal.js`) as laid out:
 * the areas it reserves that hold nothing. A view offers a pane only while
 * the pane holds something (`offerPanes`): an options pane with no option
 * stands as its Export row alone, not as a column beside the plot, and a
 * statistics or statistical-analysis pane with nothing in it is not shown.
 */

/**
 * Each empty area the open view reserves, in words (none: `[]`).
 *
 * @param {import('@playwright/test').Locator} modal - The open `.analysis-modal`
 * @returns {Promise<string[]>}
 */
export const emptyAreas = modal => modal.evaluate(view => {
  const out = [];
  const shown = element => element !== null && element.getClientRects().length > 0;
  const options = view.querySelector('.analysis-modal-options');
  const optionsContent = view.querySelector('.analysis-options-content');
  for (const button of view.querySelectorAll('.analysis-options-export-toolbar .btn')) {
    const past = button.getBoundingClientRect().right - options.getBoundingClientRect().right;
    if (shown(button) && past > 0) out.push(`the ${button.textContent} button is cut, ${Math.round(past)} px past the pane's end`);
    const words = document.createRange();
    words.selectNodeContents(button);
    const wide = words.getBoundingClientRect().width;
    if (shown(button) && wide > button.clientWidth) out.push(`the ${button.textContent} button's words are cut: ${Math.round(wide)} px in ${button.clientWidth}`);
  }
  if (shown(options) && !(shown(optionsContent) && optionsContent.childElementCount > 0)) {
    // Nothing to choose: the pane is no taller than its Export row, and the plot takes the view's width.
    const title = view.querySelector('.analysis-options-title').getBoundingClientRect().height;
    const height = options.getBoundingClientRect().height;
    if (height > title + 2) out.push(`an options pane of ${Math.round(height)} px holds only its ${Math.round(title)} px Export row`);
    const body = view.querySelector('.analysis-modal-body').getBoundingClientRect().width;
    const plot = view.querySelector('.analysis-modal-plot-section').getBoundingClientRect().width;
    if (plot < body - 1) out.push(`the plot takes ${Math.round(plot)} of the view's ${Math.round(body)} px with no option beside it`);
  }
  for (const [pane, content] of [['.analysis-modal-stats-panel', '.analysis-stats-content'], ['.analysis-modal-annotations-panel', '.analysis-annotations-content']]) {
    const element = view.querySelector(pane);
    if (shown(element) && view.querySelector(content).childElementCount === 0) out.push(`${pane} is shown with nothing in it`);
  }
  return out;
});
