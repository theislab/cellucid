/**
 * @fileoverview Session › Data mapping › Expression values: the disclosure of
 * the expression transform (`data/expression-transform.js`), collapsed, its
 * header saying the values shown ("Raw values", "Normalized · log1p").
 *
 * Two switches and the total normalizing scales to, each a change made at
 * once (`expression.transform.set`, not staged with the mapping's Apply):
 * **Normalize to library size**, under it **To 10,000 | To the median**
 * (the target, `data-expression-target`) and **Log transform (log1p)**.
 * Under the target, where each cell's total comes from: an obs column
 * (free), or every gene summed once, with what that reads at the link as
 * measured; for a median, the number and the cells it was taken over, with
 * **Retake** when the cells' totals now reach more cells than it was taken
 * over. The target is the session's one setting: Compute's Prepare form
 * offers the same choice and dispatches the same action, so neither seat has
 * a stable id of its own (the generic input recording would record it a
 * second time). It stays enabled while Normalize is off: the computations
 * that normalize use it whatever the switch shows. The switches are off by
 * default, and disabled with the reason when the mapped matrix does not
 * take them (not counts, or `log1p` already). Nested controls, so quiet:
 * compact switches and muted lines (the control standard,
 * `assets/css/README.md`).
 *
 * Markup only: the controller (`../data-mapping-controls.js`) gives the
 * model and dispatches the change.
 *
 * @module ui/modules/data-mapping/expression-values
 */

import { createButton, createDisclosure, createSegmented, createStatusLine, createSwitch } from '../../components/controls.js';
import { writeText } from '../../../utils/dom-utils.js';
import { targetSumWords } from '../../../../data/expression-transform.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { PLACES } from '../../../../words/place-names.js';

/** The section id the panel and the tests find it by. */
const EXPRESSION_VALUES_SECTION = 'expression-values';

/**
 * Build the section once.
 *
 * @param {{onChange: (change: {normalize?: boolean, log1p?: boolean, target?: 'fixed'|'median'}) => void}} options
 * @returns {{root: HTMLDivElement, disclosure: Object, render: (model: ExpressionValuesModel) => void}}
 */
export function buildExpressionValuesSection({ onChange }) {
  if (typeof onChange !== 'function') throw new TypeError('The expression values section needs onChange().');
  const disclosure = createDisclosure({
    title: PLACES.expressionValues.name,
    description: 'Raw values',
    tip: 'data-mapping-expression-values',
    expanded: false,
  });
  disclosure.root.classList.add('data-mapping-group', 'data-mapping-expression-values');
  disclosure.root.dataset.mappingSection = EXPRESSION_VALUES_SECTION;
  const description = disclosure.header.querySelector('.disclosure-desc');
  const normalize = createSwitch({ label: 'Normalize to library size', onChange: next => onChange({ normalize: next }) });
  const log1p = createSwitch({ label: 'Log transform (log1p)', onChange: next => onChange({ log1p: next }) });
  for (const control of [normalize, log1p]) control.root.classList.add('switch-compact');
  normalize.root.dataset.expressionSwitch = 'normalize';
  log1p.root.dataset.expressionSwitch = 'log1p';
  const target = createSegmented({
    label: 'Normalized to',
    options: [{ value: 'fixed', label: 'To 10,000' }, { value: 'median', label: 'To the median' }],
    value: 'fixed',
    onChange: next => onChange({ target: /** @type {'fixed'|'median'} */ (next) }),
  });
  target.root.classList.add('expression-values-target');
  target.root.dataset.expressionTarget = '';
  // The median as taken, and taking it again over more cells.
  const median = createStatusLine({ tone: 'muted' });
  median.root.classList.add('data-mapping-hint', 'expression-values-median');
  const retake = createButton({
    label: 'Retake',
    variant: 'quiet',
    className: 'expression-values-retake',
    title: 'Take the median again, over every cell whose total is known now',
    onClick: () => onChange({ target: 'median' }),
  });
  const medianRow = document.createElement('div');
  medianRow.className = 'expression-values-median-row';
  medianRow.append(median.root, retake);
  const source = createStatusLine({ tone: 'muted' });
  source.root.classList.add('data-mapping-hint', 'expression-values-source');
  const status = createStatusLine({ tone: 'muted' });
  status.root.classList.add('data-mapping-hint', 'expression-values-status');
  disclosure.content.append(normalize.root, target.root, source.root, medianRow, log1p.root, status.root);

  /**
   * @typedef {Object} ExpressionValuesModel
   * @property {boolean} shown - Whether the dataset has genes (the section shows)
   * @property {string} summary - The header's status ("Raw values", "Normalized · log1p")
   * @property {import('../../../../data/expression-transform.js').ExpressionTransform} asked
   * @property {number} medianCells - The cells a median taken now would be over (`DataState.medianCellsNow`)
   * @property {boolean} offered - Whether the mapped matrix takes the transform
   * @property {string|null} reason - Why it does not
   * @property {string} source - Where each cell's total comes from, one line
   * @property {string} sourceDetail - Its details (the line's tooltip)
   * @property {boolean} busy - A change is being made
   * @property {{text: string, tone: string}|null} status - What the last change said
   */
  function render(model) {
    disclosure.root.hidden = !model.shown;
    if (!model.shown) return;
    writeText(description, model.summary);
    normalize.setChecked(model.asked.normalize);
    log1p.setChecked(model.asked.log1p);
    const reason = !model.offered
      ? model.reason ?? 'this dataset offers no expression values to change'
      : model.busy ? 'Applying the data mapping…' : null;
    target.setValue(model.asked.target.rule);
    for (const control of [normalize.root, ...target.root.querySelectorAll('button'), log1p.root]) setControlAvailability(control, reason);
    const taken = model.asked.target.rule === 'median' ? model.asked.target : null;
    median.set(model.offered && taken !== null ? `Median ${targetSumWords(taken.sum)} of ${formatCountOf(/** @type {number} */ (taken.cells), 'cell')}` : '', 'muted');
    median.root.title = taken === null ? '' : 'The median of the cells\' totals above 0 (cells with no count left out), taken when chosen and kept as this number: a subsample or more cells read later do not move it.';
    retake.hidden = !(model.offered && taken !== null && model.medianCells > /** @type {number} */ (taken.cells));
    setControlAvailability(retake, model.busy ? 'Applying the data mapping…' : null);
    // Status lines stay in the tree while empty (a live region must be).
    source.set(model.offered ? model.source : '', 'muted');
    if (model.sourceDetail === '') source.root.removeAttribute('title');
    else source.root.title = model.sourceDetail;
    const said = !model.offered ? { text: model.reason ?? '', tone: 'muted' } : model.status ?? { text: '', tone: 'muted' };
    status.set(said.text, said.tone);
  }

  return { root: disclosure.root, disclosure, render };
}
