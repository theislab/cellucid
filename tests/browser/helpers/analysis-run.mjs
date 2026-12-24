/**
 * Run an analysis from its panel and wait for that run's own result.
 *
 * A result shown before a run stays on screen until the run's result lands:
 * its plot, its header and its line, which is marked stale (`data-stale`)
 * once the options moved. So none of them says that a run which follows
 * another has ended, and neither does the Run button's word: it reads "Run"
 * before the run takes it as well as after. Nor does the result object: a
 * display option's redraw (`_redrawForDisplay`) publishes a new one without
 * a run. What only a run makes (or a restore, which a Run press never
 * starts) is what its result was computed on (`_resultInputs`), a new object
 * every run, a run answered from memory too, assigned once the result is
 * published; a display redraw changes its options in place. Then the run's
 * job ends (the button is given back) and the line is current. Developer
 * doc 38 has the decision.
 *
 * @module tests/browser/helpers/analysis-run
 */
import { expect } from './test.mjs';
import { resultLine } from './result-line.mjs';

const PANEL_ID = /^analysis-panel-(.+)$/;

/**
 * Press the panel's Run and wait until this run's result is published with
 * what it was computed on, its job has ended and its line is current.
 *
 * @param {import('@playwright/test').Locator} panel - `#analysis-panel-<analysis>`
 * @param {string} runName - The Run button's accessible name ("Run composition")
 * @param {{timeout?: number, press?: () => Promise<void>}} [how] - `timeout`: how long the run may take, where it is
 *   longer than the suite's bound; `press`: what starts the run in place of the Run button (a button of the result's (i))
 */
export async function runForItsResult(panel, runName, { press = null, ...bound } = {}) {
  const page = panel.page();
  const analysis = (await panel.getAttribute('id'))?.match(PANEL_ID)?.[1] ?? null;
  if (analysis === null) throw new Error('runForItsResult: the panel is an `#analysis-panel-<analysis>` element');
  const button = panel.getByRole('button', { name: runName });
  await expect(button).toBeEnabled();
  const before = await page.evaluateHandle(id => window._comparisonModule.getUI(id)._resultInputs ?? null, analysis);
  await (press === null ? button.click() : press());
  await expect.poll(() => page.evaluate(([id, earlier]) => {
    const inputs = window._comparisonModule.getUI(id)._resultInputs ?? null;
    return inputs !== null && inputs !== earlier;
  }, [analysis, before]), { message: `${runName} publishes its own result`, ...bound }).toBe(true);
  await before.dispose();
  await expect(button).not.toHaveAttribute('data-running', 'true', bound);
  await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false', bound);
}
