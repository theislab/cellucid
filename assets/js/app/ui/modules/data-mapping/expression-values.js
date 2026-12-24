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
 * take them (not counts, or `log1p` already).
 *
 * A dataset with proteins beside its genes has a row of their own, **Proteins:
 * Raw counts | CLR** (`data-expression-proteins`), whichever is mapped, since a
 * protein is shown beside the genes; the genes' controls are there while genes
 * are mapped. Nested controls, so quiet:
 * compact switches and muted lines (the control standard,
 * `assets/css/README.md`).
 *
 * Markup only: the controller (`../data-mapping-controls.js`) gives the
 * model and dispatches the change.
 *
 * @module ui/modules/data-mapping/expression-values
 */

import { createButton, createDisclosure, createInfoTip, createSegmented, createStatusLine, createSwitch } from '../../components/controls.js';
import { writeText } from '../../../utils/dom-utils.js';
import { PROTEIN_VALUES } from '../../../../data/expression-transform.js';
import { PROTEIN_WORDS, targetSumWords } from '../../../../data/expression-words.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { PLACES } from '../../../../words/place-names.js';

/** The section id the panel and the tests find it by. */
const EXPRESSION_VALUES_SECTION = 'expression-values';

/**
 * Build the section once.
 *
 * @param {{onChange: (change: {normalize?: boolean, log1p?: boolean, target?: 'fixed'|'median', proteins?: import('../../../../data/expression-transform.js').ProteinValues}) => void, onOpen: () => void}} options -
 *   `onOpen`: the person opened the section
 * @returns {{root: HTMLDivElement, disclosure: Object, isOpen: () => boolean, render: (model: ExpressionValuesModel) => void}}
 */
export function buildExpressionValuesSection({ onChange, onOpen }) {
  if (typeof onChange !== 'function' || typeof onOpen !== 'function') throw new TypeError('The expression values section needs onChange() and onOpen().');
  const disclosure = createDisclosure({
    title: PLACES.expressionValues.name,
    description: 'Raw values',
    tip: 'data-mapping-expression-values',
    expanded: false,
    onToggle: expanded => {
      if (expanded) onOpen();
    },
  });
  disclosure.root.classList.add('data-mapping-group', 'data-mapping-expression-values');
  disclosure.root.dataset.mappingSection = EXPRESSION_VALUES_SECTION;
  const description = disclosure.header.querySelector('.disclosure-desc');
  const normalize = createSwitch({ label: 'Normalize to library size', onChange: next => onChange({ normalize: next }) });
  const log1p = createSwitch({ label: 'Log transform (log1p)', onChange: next => onChange({ log1p: next }) });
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
  const proteins = createSegmented({
    label: 'Proteins',
    options: PROTEIN_VALUES.map(value => ({ value, label: upperFirst(PROTEIN_WORDS[value]) })),
    value: PROTEIN_VALUES[0],
    onChange: next => onChange({ proteins: /** @type {import('../../../../data/expression-transform.js').ProteinValues} */ (next) }),
  });
  proteins.root.dataset.expressionProteins = '';
  // A labelled control as the forms' segmented options are: its label and (i) on one line, the control under it.
  const proteinsInfo = createInfoTip({ tip: 'data-mapping-protein-values', label: 'About the values of proteins' });
  const proteinsLabel = document.createElement('span');
  proteinsLabel.className = 'field-label';
  proteinsLabel.textContent = 'Proteins';
  const proteinsLabelRow = document.createElement('div');
  proteinsLabelRow.className = 'field-label-row';
  proteinsLabelRow.append(proteinsLabel, proteinsInfo.button);
  const proteinsRow = document.createElement('div');
  proteinsRow.className = 'control-block expression-values-proteins';
  proteinsRow.append(proteinsLabelRow, proteinsInfo.popover, proteins.root);
  const status = createStatusLine({ tone: 'muted' });
  status.root.classList.add('data-mapping-hint', 'expression-values-status');
  disclosure.content.append(normalize.root, target.root, source.root, medianRow, log1p.root, proteinsRow, status.root);

  /**
   * @typedef {Object} ExpressionValuesModel
   * @property {boolean} shown - Whether the dataset has genes (the section shows)
   * @property {string} summary - The header's status ("Raw values", "Normalized · log1p")
   * @property {import('../../../../data/expression-transform.js').ExpressionSetting} asked
   * @property {boolean} genes - Whether genes are mapped (their controls show)
   * @property {{offered: boolean, reason: string|null, now: import('../../../../data/expression-transform.js').ProteinValues, dsb: string|null}|null} proteins -
   *   Whether the proteins take the values made of their counts, the values they are in now, and why those of dsb are not there; null for a dataset of none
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
    const busy = model.busy ? 'Applying the data mapping…' : null;
    for (const control of [normalize, target, log1p]) control.root.hidden = !model.genes;
    proteinsRow.hidden = model.proteins === null;
    if (model.proteins !== null) {
      const { offered, reason, now, dsb } = model.proteins;
      proteins.setValue(now);
      [...proteins.root.querySelectorAll('button')].forEach((button, at) => {
        setControlAvailability(button, (PROTEIN_VALUES[at] === 'dsb' ? dsb : offered ? null : reason) ?? busy);
      });
    }
    normalize.setChecked(model.asked.normalize);
    log1p.setChecked(model.asked.log1p);
    const reason = !model.offered
      ? model.reason ?? 'this dataset offers no expression values to change'
      : busy;
    target.setValue(model.asked.target.rule);
    for (const control of [normalize.root, ...target.root.querySelectorAll('button'), log1p.root]) setControlAvailability(control, reason);
    const taken = model.genes && model.asked.target.rule === 'median' ? model.asked.target : null;
    median.set(model.offered && taken !== null ? `Median ${targetSumWords(taken.sum)} of ${formatCountOf(/** @type {number} */ (taken.cells), 'cell')}` : '', 'muted');
    median.root.title = taken === null ? '' : 'The median of the cells\' totals above 0 (cells with no count left out), taken when chosen and kept as this number: a subsample or more cells read later do not move it.';
    retake.hidden = !(model.offered && taken !== null && model.medianCells > /** @type {number} */ (taken.cells));
    setControlAvailability(retake, busy);
    // Status lines stay in the tree while empty (a live region must be).
    source.set(model.offered ? model.source : '', 'muted');
    if (model.sourceDetail === '') source.root.removeAttribute('title');
    else source.root.title = model.sourceDetail;
    const said = !model.offered ? { text: model.reason ?? '', tone: 'muted' } : model.status ?? { text: '', tone: 'muted' };
    status.set(said.text, said.tone);
  }

  return { root: disclosure.root, disclosure, isOpen: () => !disclosure.content.hidden, render };
}
