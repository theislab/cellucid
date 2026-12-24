/**
 * An analysis that draws a table Compute made
 * (`ui/analysis-types/base/computed-result-analysis.js`), over a real
 * Compute (`compute-page.mjs` `openFieldsPage`) and without a page: its
 * drawings are noted, and so is the row its way out opens.
 */
import { installAnalysisActions } from '../../assets/js/app/analysis/actions.js';
import { createDataLayer } from '../../assets/js/app/analysis/data/data-layer.js';
import { analysisActions } from '../../assets/js/app/actions/definitions/analysis.js';
import { openFieldsPage } from './compute-page.mjs';
import { fieldsDataset } from './method-runs.mjs';

/**
 * @param {import('node:test').TestContext} t
 * @param {{UI: new (options: object) => any, modeId: string}} analysis
 * @returns {Promise<Object>} The page (`openFieldsPage`) with `ui`; `drawn`: the results drawn, the last one shown last;
 *   `opened`: the rows opened, with the method shown in one of several; `settled`: resolves once the analysis is at rest
 */
export async function openResultPage(t, { UI, modeId }) {
  const page = await openFieldsPage(t, { dataset: fieldsDataset(), extra: analysisActions });
  let link = null;
  const opened = [];
  const ui = { current: null };
  const comparisonModule = {
    dataLayer: createDataLayer(page.state),
    computedResults: () => link,
    announceResult() {},
    recordAnalysisChange() {},
    getAnalysisWindowManager: () => ({ listWindows: () => [] }),
    getPanelUI: () => ui.current,
    readPanelUI: (_id, read) => read(ui.current),
    listPanelUIs: () => [],
    getOpenMode: () => modeId,
    openMode: (id, method) => opened.push(method === undefined ? id : [id, method]),
    closeOpenMode() {},
    locateUI: () => ({ modeId, where: 'panel' }),
    setChangeRecorder() {},
    setRunRequester() {},
    setFigureAdder() {},
    setComputedResults: given => { link = given; },
    setOpenDatasetDescriber() {},
    setHistoryReader() {},
  };
  const remove = installAnalysisActions({
    actions: page.dispatcher, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null, computed: page.computed, getAdapter: () => page.adapter, compute: page.compute,
  });
  ui.current = new UI({ comparisonModule, dataLayer: comparisonModule.dataLayer });
  const drawn = [];
  ui.current._showResult = async result => { drawn.push(result); return {}; };
  ui.current.isShown = () => true;
  // Its form, which nothing builds here, asks for the options first.
  ui.current.getOptions();
  t.after(async () => {
    await ui.current.destroy();
    remove();
  });
  return { ...page, ui: ui.current, drawn, opened, settled: () => ui.current.whenSettled({}) };
}
