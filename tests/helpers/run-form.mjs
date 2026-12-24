import { inputsNow } from '../../assets/js/app/analysis/shared/held-cells.js';

/**
 * Run a form analysis as `analysis.run` does (`app/analysis/actions.js`):
 * what it is of is taken, it is computed, its result lands. Resolves once it
 * ended: null with a result, else why it has none (canceled, or failed, which
 * its job says). A stand-in of a data layer holds nothing for a run: it is
 * read as it is.
 *
 * @param {any} ui - A `FormBasedAnalysisUI`
 * @param {{signal?: AbortSignal, again?: object|null, onTaken?: () => void}} [how] - `onTaken`: once what it is of is taken
 * @returns {Promise<any>}
 */
export async function runForm(ui, { signal = new AbortController().signal, again = null, onTaken = () => {} } = {}) {
  if (typeof ui.dataLayer?.holdInputs !== 'function') ui._inputsHeld = () => inputsNow(ui.dataLayer);
  const ends = [];
  try {
    const taken = await ui.takeRun({ signal, again });
    onTaken();
    await ui.landRun(await ui.computeRun(taken, { signal, onEnd: end => { ends.push(end); } }));
    return null;
  } catch (error) {
    return error;
  } finally {
    for (const end of ends) end();
  }
}

/**
 * The stages of a run for a stand-in of an analysis, as `analysis.run` asks
 * for them.
 *
 * @param {(how: {signal: AbortSignal, again: object|null, given: object|null}) => unknown} run - Its work
 * @param {() => unknown} [land] - What its result does to the page
 * @param {() => {pages: object[], visible: object|null}} [cellsSaid] - The cells its result says it is of
 */
export const runStages = (run, land = () => {}, cellsSaid = () => ({ pages: [], visible: null })) => ({
  readyToRun: async () => null,
  takeRun: async ({ again = null, given = null } = {}) => ({ again, given, cellsSaid: cellsSaid() }),
  computeRun: async ({ again, given }, { signal }) => { await run({ signal, again, given }); return {}; },
  landRun: async () => { await land(); },
  exportSettings: () => ({}),
});
