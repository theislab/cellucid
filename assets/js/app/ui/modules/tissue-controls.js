/**
 * @fileoverview How a tissue is shown: the block under the representation
 * picker, the scale bars over the plot, the sections' images under the cells,
 * and the action all go through.
 *
 * The block shows while the selected view shows a tissue
 * (`data/tissue.js`): which way its y grows, the micrometers of one unit
 * (what the file says until the person writes one: an empty box means the
 * file's), the scale bar of every view, and, where the file has an image that
 * can lie under the cells, how strong it is drawn. Whether an array is a tissue at
 * all is said in its row of the data mapping
 * (`ui/modules/data-mapping-controls.js`). Every change is `view.tissue.set`,
 * implemented here. Its last button opens Compute's form that lays the
 * sections of the shown array side by side.
 *
 * What the file says of the unit and of its images is read the first time a
 * view shows a tissue, never by the opening.
 *
 * @module ui/modules/tissue-controls
 */

import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { createLatestDispatch, dispatchFromControl } from '../../actions/control-dispatch.js';
import { NO_DATASET_OPEN } from '../../../words/no-dataset.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { withTissueArray } from '../../../data/tissue.js';
import { focusComputeMethod } from '../../compute/ui/family-rows.js';
import { ARRANGE_SECTIONS_METHOD } from '../../compute/methods/arrange-sections.js';
import { defineControlReadout } from '../../utils/control-readout.js';
import { formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { quoteName } from '../../actions/targets/names.js';
import { readDecimalInput, writeDecimalInput } from '../components/controls.js';
import { keepsRefused, refuseEntry } from '../core/focus-field.js';

/**
 * @param {object} options
 * @param {import('../../state/core/data-state.js').DataState} options.state
 * @param {{setScaleBars: (lengths: ReadonlyMap<string, number>) => void, setTissueImages: (images: ReadonlyMap<string, import('../../../rendering/tissue-images.js').ShownImages>) => void}} options.viewer
 * @param {{controls: HTMLElement, y: HTMLSelectElement, micrometers: HTMLInputElement, scaleBar: HTMLInputElement, imageRow: HTMLElement, image: HTMLInputElement, imageDisplay: HTMLElement,
 *   imageNote: HTMLElement, sections: HTMLButtonElement}} options.dom
 */
export function initTissueControls({ state, viewer, dom }) {
  const { controls, y, micrometers, scaleBar, imageRow, image, imageDisplay, imageNote, sections } = dom;
  for (const [name, element] of Object.entries({ controls, y, micrometers, scaleBar, imageRow, image, imageDisplay, imageNote, sections })) {
    if (!(element instanceof HTMLElement)) throw new TypeError(`The tissue controls need their ${name} element.`);
  }
  const strengthOf = defineControlReadout(image, percent => formatPercent(Number(percent)));
  const listening = new AbortController();
  let destroyed = false;

  const shownTissue = () => state.getViewTissue(state.getActiveViewId());

  function render() {
    if (destroyed) return;
    viewer.setScaleBars(state.getScaleBarLengths());
    viewer.setTissueImages(state.getTissueImages());
    const tissue = shownTissue();
    controls.hidden = tissue === null;
    if (tissue === null) return;
    // Asked once a dataset; its answer renders again (`tissue:changed`).
    state.readTissue(tissue.key).catch(error => {
      if (!destroyed) console.warn('[tissue] What the file says of its tissue could not be read.', error);
    });
    const said = state.getTissueArray(tissue.key).micrometers;
    y.value = tissue.y;
    if (micrometers.ownerDocument.activeElement !== micrometers && !keepsRefused(micrometers, `${tissue.key} ${said}`)) writeDecimalInput(micrometers, said);
    micrometers.placeholder = said === null && tissue.micrometers !== null ? formatSignificant(tissue.micrometers, 4, { grouped: false }) : '?';
    const settings = state.getTissueSettings();
    scaleBar.checked = settings.scaleBar;
    const images = state.countTissueImages(tissue.key);
    imageRow.hidden = images.shown === 0;
    if (!strength.pending) image.value = String(Math.round(settings.image * 100));
    imageDisplay.textContent = strengthOf(image.value);
    // The images of sections that lie on top of each other would lie so too.
    imageNote.hidden = images.shown > 0 || images.stored === 0;
    imageNote.textContent = `${formatCountOf(images.stored, 'image')}: shown once side by side`;
  }

  /** Dispatch one change of the shown tissue; what was refused shows again as it is. */
  async function change(params) {
    await dispatchFromControl('view.tissue.set', params, { failure: 'Could not change how the tissue is shown', category: 'dimension' });
    render();
  }

  const strength = createLatestDispatch('view.tissue.set', { failure: 'Could not change how the tissue is shown', category: 'dimension', onSettled: render });

  function changeShown(params) {
    const tissue = shownTissue();
    if (tissue !== null) void change({ key: tissue.key, ...params });
  }

  y.addEventListener('change', () => changeShown({ y: y.value }), { signal: listening.signal });
  micrometers.addEventListener('change', () => {
    const empty = micrometers.value.trim() === '';
    const typed = readDecimalInput(micrometers);
    if (empty || (Number.isFinite(typed) && typed > 0)) changeShown({ micrometers: empty ? null : typed });
    else refuseEntry(micrometers, 'The length must be a number of micrometers over 0, or empty when it is not known.');
  }, { signal: listening.signal });
  micrometers.addEventListener('blur', render, { signal: listening.signal });
  scaleBar.addEventListener('change', () => void change({ scale_bar: scaleBar.checked }), { signal: listening.signal });
  image.addEventListener('input', () => {
    imageDisplay.textContent = strengthOf(image.value);
    strength.push({ image_strength: Number(image.value) / 100 });
  }, { signal: listening.signal });
  sections.addEventListener('click', () => {
    void dispatchFromControl('analysis.open', { analysis: ARRANGE_SECTIONS_METHOD.family }, { category: 'analysis' }).then(done => {
      if (done !== null) focusComputeMethod(ARRANGE_SECTIONS_METHOD.id);
    });
  }, { signal: listening.signal });

  const withdraw = getActions().provide('view.tissue.set', async ({ key, scale_bar: bar, image_strength: image, ...said }, { signal }) => {
    if (destroyed) throw new ActionRefused('The tissue controls are closed.', { code: 'controls-closed' });
    if (state.pointCount === 0) throw new ActionRefused(NO_DATASET_OPEN, { code: 'no-dataset-open' });
    const before = state.getTissueSettings();
    let next = { ...before, ...(bar === undefined ? {} : { scaleBar: bar }), ...(image === undefined ? {} : { image }) };
    let shown;
    if (key === undefined) {
      if (Object.keys(said).length > 0) throw new ActionRefused('Say which obsm array is meant: key.', { code: 'tissue-key-missing' });
      if (bar === undefined && image === undefined) throw new ActionRefused('Nothing was said to change.', { code: 'tissue-nothing-said' });
    } else {
      const now = state.getTissueArray(key);
      if (now === null) throw new ActionRefused(`${quoteName(key)} is no obsm array of two or more columns of this dataset.`, { code: 'no-such-embedding' });
      if (!(said.tissue ?? now.tissue) && (said.y !== undefined || said.micrometers !== undefined)) {
        throw new ActionRefused(`${quoteName(key)} is shown as an embedding, not as a tissue: say tissue: true with it, or mark it in ${placePath(PLACES.session, PLACES.dataMapping)}.`, { code: 'not-a-tissue' });
      }
      next = withTissueArray(next, { key, width: now.width }, said);
      shown = next.arrays.find(each => each.key === key);
    }
    await state.setTissueSettings(next, { signal });
    if (key === undefined) return {};
    const { tissue, y: way, micrometers: length } = shown ?? state.getTissueArray(key);
    return { shown: { tissue, y: way, micrometers: length } };
  });

  const unsubscribes = ['view:representation-changed', 'mapping:changed', 'tissue:changed'].map(event => state.on(event, render));
  render();

  return {
    render,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      listening.abort();
      for (const unsubscribe of unsubscribes) unsubscribe();
      withdraw();
    },
  };
}
