/**
 * @fileoverview Legend renderer + field display controls.
 *
 * Renders the legend for the active field (continuous or categorical) and
 * wires user interactions to the DataState API (filters, category visibility,
 * color updates, category rename/delete/merge).
 *
 * Important: This module intentionally does not coordinate cross-module UI
 * refresh (filter summary, smoke rebuilds, highlight counts). The coordinator
 * listens to state visibility callbacks and triggers the appropriate re-renders.
 *
 * @module ui/modules/legend-renderer
 */

import { StyleManager } from '../../../utils/style-manager.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { writeText } from '../../utils/dom-utils.js';
import { initCategoricalLegend } from './legend/categorical-legend.js';
import { createGeneReadLink } from './gene-read-control.js';
import { geneSampleLayersNote } from '../../../data/gene-read-plan.js';
import { createVisibilityGatedRender } from '../core/visibility-gate.js';
import {
  coalesceToFrame,
  createButton,
  createDetailedStatusLine,
  createInfoRow,
  createInfoTip,
  createSwitch
} from '../components/controls.js';
import { SLIDER_STEPS, boundText, createRangeScale, parseBound } from './legend/range-bounds.js';
import { defineControlReadout } from '../../utils/control-readout.js';
import { createDomId } from '../../utils/dom-id.js';
import { initOutlierFilterControl } from './outlier-filter-control.js';
import { createLatestDispatch, dispatchFromControl } from '../../actions/control-dispatch.js';
import { getActions } from '../../actions/index.js';
import { watchEdits } from '../components/edits.js';
import { acceptField, keepsRefused, refuseEntry } from '../core/focus-field.js';
import { zeroBetween } from '../../../words/over-reference.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { throwCombined } from '../../../utils/errors.js';
import { isApplyingControls } from '../../state-serializer/ui-controls.js';
import { UNREAD_NUMBER, formatSignificant } from '../../../utils/format-units.js';
import { RAW_VALUES } from '../../../data/expression-transform.js';
import { transformUnits, transformWords, valuesNote } from '../../../data/expression-words.js';


export function initLegendRenderer({ state, viewer, dom, dataSourceManager = null, onChooseLatent = () => {}, onOrderCategories = () => {} }) {
  const displayOptionsContainer = dom?.optionsContainer || null;
  const legendEl = dom?.legendEl || null;
  const visibilityEl = dom?.legendVisibilityEl || null;
  const showAllBtn = dom?.legendShowAllBtn || null;
  const hideAllBtn = dom?.legendHideAllBtn || null;
  const outlierControl = initOutlierFilterControl({
    state,
    dom: {
      container: dom?.outlierFilterContainer || null,
      input: dom?.outlierFilterInput || null,
      display: dom?.outlierFilterDisplay || null,
      note: dom?.outlierFilterNote || null,
      progress: dom?.outlierFilterProgress || null,
      progressBar: dom?.outlierFilterProgressBar || null,
      action: dom?.outlierFilterAction || null,
    },
    onChooseLatent,
  });
  const centroidControls = dom?.centroidControls || null;
  const centroidPointsCheckbox = dom?.centroidPointsCheckbox || null;
  const centroidLabelsCheckbox = dom?.centroidLabelsCheckbox || null;
  const labelSizeBlock = dom?.labelSizeBlock || null;
  const labelSizeInput = dom?.labelSizeInput || null;

  const {
    refreshCategoryCounts,
    showCategoricalLegend,
    releaseCategoricalLegend,
    syncCategoryState,
    destroy: destroyCategoricalLegend
  } = initCategoricalLegend({ state, legendEl, visibilityEl, showAllBtn, hideAllBtn, dataSourceManager, onOrderCategories });
  /**
   * The continuous legend shows the field's state as it is now: its color
   * scale, switches and visible range (a change made by an undo, an agent or
   * a notebook reaches it here). Null while no continuous legend is drawn.
   * `another`: the field is another object now, in other values or of another view.
   * @type {((options?: {another?: boolean}) => void)|null}
   */
  let syncContinuous = null;
  /**
   * The continuous legend drawn: the field it shows, which fields that is of
   * (obs or genes) and in which dataset; null while none is drawn. A field
   * is one legend's by its key: a gene in other values (normalized), or in
   * another view, is another object.
   * @type {{field: object, source: unknown, dataset: unknown}|null}
   */
  let shownContinuous = null;
  // Counts change on every visibility frame; while the legend's panel is
  // collapsed (or the sidebar hidden) they are refreshed once it is shown.
  // Created at the first refresh.
  let countsGate = null;
  // Live filtering: how the range is applied while it is moved (each move,
  // or Filter). A way of working, chosen once for the page: it holds for
  // every continuous field, view and palette, and is not saved with the
  // data in a session. On at first.
  let liveFilteringEnabled = true;
  // The button of the values line pressed and not shown yet (Normalize + log,
  // CLR), by its class: it waits for cells being added or for the cells'
  // totals, and the legend may be drawn again meanwhile.
  let valuesAsked = null;
  const lifecycleController = new AbortController();
  let renderLifecycleController = new AbortController();
  let destroyed = false;

  function listen(
    target,
    eventName,
    listener,
    signal = lifecycleController.signal,
    options = {}
  ) {
    target.addEventListener(eventName, (...args) => {
      if (destroyed) return;
      listener(...args);
    }, { ...options, signal });
  }

  function setDisplayOptionsVisibility(field) {
    if (destroyed) return;
    if (!displayOptionsContainer) return;
    displayOptionsContainer.hidden = !field;
  }

  function render(field) {
    if (destroyed) return;
    if (!legendEl) return;
    const model = field ? state.getLegendModel(field) : null;
    if (
      field
      && (model === null
        || typeof model !== 'object'
        || (model.kind !== 'continuous' && model.kind !== 'category'))
    ) {
      throw new TypeError('Legend renderer requires an exact legend model');
    }
    // A continuous field chosen again keeps its legend and follows the
    // field's state in place, as after an undo, also in other values or in
    // another view: a legend made anew would take a press, the open list of
    // palettes and a bound half typed with it.
    if (model?.kind === 'continuous' && shownContinuous !== null && shownContinuous.field.key === field.key
      && shownContinuous.source === state.activeFieldSource && shownContinuous.dataset === state.getDatasetGeneration()) {
      const another = shownContinuous.field !== field;
      shownContinuous.field = field;
      setDisplayOptionsVisibility(field);
      syncContinuous?.({ another });
      return;
    }
    renderLifecycleController.abort();
    renderLifecycleController = new AbortController();
    const renderSignal = renderLifecycleController.signal;
    setDisplayOptionsVisibility(field);
    syncContinuous = null;
    shownContinuous = null;
    if (!field) {
      releaseCategoricalLegend();
      legendEl.replaceChildren();
      return;
    }
    if (model.kind === 'category') {
      // A field chosen again keeps the rows it shows (`showCategoricalLegend`).
      showCategoricalLegend(field, model);
      return;
    }
    releaseCategoricalLegend();
    legendEl.replaceChildren();

    if (model.kind === 'continuous') {
      // The field as the actions name it when one is sent (a rename keeps the
      // legend): every change below is dispatched (`app/actions/`), and the
      // legend follows the state (`syncContinuous`).
      const source = state.activeFieldSource;
      const drawn = { field, source, dataset: state.getDatasetGeneration() };
      const fieldRef = () => ({ source, key: drawn.field.key });
      // How the range sliders map onto values, re-drawn when the log switch
      // changes it (set with the range filter below).
      let remapSliders = null;
      const colorSection = document.createElement('div');
      colorSection.className = 'legend-section';
      const colorHeader = document.createElement('h3');
      colorHeader.className = 'section-title';
      const colormapLabel = model.colormap?.label || 'Viridis';
      colorHeader.textContent = `Color scale (${colormapLabel})`;

      const colorBarWrapper = document.createElement('div');
      colorBarWrapper.className = 'colorbar-wrapper';

      const gradientBar = document.createElement('button');
      gradientBar.type = 'button';
      gradientBar.className = 'colorbar-gradient';
      StyleManager.setVariable(gradientBar, '--colorbar-stops', model.colorStops.join(', '));
      gradientBar.title = 'Click to change color palette';
      // The bar is a disclosure button for the palette menu below it.
      gradientBar.setAttribute('aria-label', `Color palette: ${colormapLabel}`);
      gradientBar.setAttribute('aria-expanded', 'false');

      const colormapMenu = document.createElement('div');
      colormapMenu.className = 'colormap-menu';
      colormapMenu.id = createDomId('legend-colormap-menu');
      colormapMenu.setAttribute('role', 'group');
      colormapMenu.setAttribute('aria-label', 'Color palettes');
      // An engine makes a list that scrolls a Tab stop of its own unless it says otherwise.
      colormapMenu.setAttribute('tabindex', '-1');
      colormapMenu.hidden = true;
      gradientBar.setAttribute('aria-controls', colormapMenu.id);
      const colormapOptions = state.getContinuousColormaps ? state.getContinuousColormaps() : [];
      // The menu marks the palette the field is drawn in now, read as it
      // opens: a palette set elsewhere (an undo, an agent, a notebook) is
      // the one marked, and choosing the one marked changes nothing.
      function renderColormapMenu() {
        const activeId = state.getLegendModel(drawn.field)?.colormap?.id ?? model.colormap?.id;
        colormapMenu.innerHTML = '';
        colormapOptions.forEach((cm) => {
          const option = document.createElement('button');
          option.type = 'button';
          option.className = 'colormap-option' + (cm.id === activeId ? ' active' : '');
          option.setAttribute('aria-pressed', cm.id === activeId ? 'true' : 'false');
          const preview = document.createElement('div');
          preview.className = 'colormap-preview';
          StyleManager.setVariable(preview, '--colormap-stops', cm.cssStops.join(', '));
          const name = document.createElement('span');
          name.className = 'colormap-name';
          name.textContent = cm.label;
          option.appendChild(preview);
          option.appendChild(name);
          listen(option, 'click', (e) => {
            e.stopPropagation();
            if (cm.id === activeId) {
              closeColormapMenu({ restoreFocus: true });
              return;
            }
            // The legend shows the new palette in place (`refreshColorbarLabels`):
            // rebuilt, it would turn Live filtering back on and drop bounds
            // moved but not yet filtered.
            closeColormapMenu({ restoreFocus: true });
            void dispatchFromControl(
              'color.continuous.colormap',
              { field: fieldRef(), colormap: cm.id },
              { failure: 'Could not change the color map' }
            ).then(() => refreshColorbarLabels());
          }, renderSignal);
          colormapMenu.appendChild(option);
        });
      }

      function closeColormapMenu({ restoreFocus = false } = {}) {
        colormapMenu.hidden = true;
        gradientBar.setAttribute('aria-expanded', 'false');
        if (restoreFocus) gradientBar.focus();
      }
      function handleOutsideClick(evt) {
        if (!colorBarWrapper.contains(evt.target)) closeColormapMenu();
      }

      listen(gradientBar, 'click', (e) => {
        e.stopPropagation();
        const willOpen = colormapMenu.hidden;
        if (willOpen) {
          renderColormapMenu();
          colormapMenu.hidden = false;
          gradientBar.setAttribute('aria-expanded', 'true');
          listen(
            document,
            'click',
            handleOutsideClick,
            renderSignal,
            { once: true }
          );
        } else {
          closeColormapMenu();
        }
      }, renderSignal);
      listen(
        colormapMenu,
        'click',
        (e) => e.stopPropagation(),
        renderSignal
      );
      listen(colorBarWrapper, 'keydown', (e) => {
        if (e.key !== 'Escape' || colormapMenu.hidden) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        closeColormapMenu({ restoreFocus: true });
      }, renderSignal);

      colorBarWrapper.appendChild(gradientBar);
      colorBarWrapper.appendChild(colormapMenu);

      const ticks = document.createElement('div');
      ticks.className = 'colorbar-ticks';
      const colorbarMin = model.colorbar?.min ?? model.stats.min;
      const colorbarMax = model.colorbar?.max ?? model.stats.max;
      const minSpan = document.createElement('span');
      minSpan.textContent = formatSignificant(colorbarMin);
      const maxSpan = document.createElement('span');
      maxSpan.textContent = formatSignificant(colorbarMax);
      ticks.appendChild(minSpan);
      ticks.appendChild(maxSpan);

      // Gray for zero (`setContinuousZeroGray`): off, a gene's 0 takes the
      // scale's lowest color; on, the theme's gray beneath the expressing
      // cells. Offered for a gene with no negative value (`zeroGray.applies`);
      // on a log scale a 0 has no logarithm and is gray either way.
      const zeroGraySwitch = createSwitch({
        label: 'Gray for zero',
        checked: Boolean(model.zeroGray?.enabled),
        onChange: next => {
          void dispatchFromControl(
            'color.continuous.zero-gray',
            { field: fieldRef(), enabled: next },
            { failure: 'Could not change gray for zero' }
          ).then(() => refreshColorbarLabels());
        }
      });
      zeroGraySwitch.root.classList.add('legend-zero-gray-switch');
      const zeroGrayRow = createInfoRow(
        zeroGraySwitch.root,
        createInfoTip({ tip: 'zero-gray', label: 'About gray for zero' })
      );
      const syncZeroGray = activeModel => {
        const zeroGray = activeModel.zeroGray ?? null;
        zeroGrayRow.hidden = zeroGray?.applies !== true;
        zeroGraySwitch.setChecked(Boolean(zeroGray?.enabled));
        // On a log scale a 0 has no color: the switch has nothing to change.
        setControlAvailability(zeroGraySwitch.root, activeModel.logEnabled
          ? 'on a log scale 0 has no logarithm, so it is gray either way; turn the log scale off to choose'
          : null);
      };
      syncZeroGray(model);

      const logSwitch = createSwitch({
        label: 'Log color scale',
        checked: Boolean(model.logEnabled),
        onChange: next => {
          void dispatchFromControl(
            'color.continuous.log',
            { field: fieldRef(), enabled: next },
            { failure: 'Could not change the color scale' }
          ).then(() => refreshColorbarLabels());
        }
      });
      // A field with no value above 0 has nothing a log scale colors: off, saying why (the action refuses the same).
      const syncLog = activeModel => setControlAvailability(logSwitch.root, !activeModel.logEnabled && activeModel.positiveStats === null
        ? 'no value of this field is above 0, so a log scale has nothing to color'
        : null);
      syncLog(model);

      const rescaleSwitch = createSwitch({
        label: 'Rescale to range',
        checked: Boolean(model.colorbar?.usingFilter),
        onChange: next => {
          // A drag's range still waiting to apply would rescale the colors again.
          if (!next) colorRangeDispatch.clear();
          void dispatchFromControl(
            'color.continuous.rescale',
            { field: fieldRef(), enabled: next },
            { failure: 'Could not rescale the colors' }
          ).then(() => refreshColorbarLabels());
        }
      });
      const isRescaling = () => rescaleSwitch.root.getAttribute('aria-checked') === 'true';

      // What the color scale showed last: drawn again only when it changed
      // (a visibility change asks on every frame of a drag). It holds every
      // part of the model the scale and its notes and switches below show.
      let shownScale = null;
      /** The bar's colors: another array where the scale is another, or starts elsewhere on another background. */
      let shownStops = null;
      function refreshColorbarLabels() {
        if (destroyed || renderSignal.aborted || state.getActiveField() !== drawn.field) return;
        const activeModel = state.getLegendModel(drawn.field);
        if (!activeModel || activeModel.kind !== 'continuous') return;
        const cMin = activeModel.colorbar?.min ?? activeModel.stats.min;
        const cMax = activeModel.colorbar?.max ?? activeModel.stats.max;
        const scale = [
          activeModel.colormap?.id, activeModel.logEnabled, cMin, cMax, activeModel.zeroGray?.enabled,
          activeModel.zeroGray?.applies, activeModel.zeroGray?.drawn, activeModel.colorbar?.usingFilter,
          activeModel.colorbar?.centered, activeModel.colorbar?.ends?.above, activeModel.colorbar?.ends?.below, activeModel.geneSample != null, activeModel.positiveStats === null,
          activeModel.values == null ? '' : `${transformUnits(activeModel.values)}\u0001${transformWords(activeModel.values)}`,
          activeModel.rawCounts === true, activeModel.normalizeTotals ?? '', activeModel.clr === true, valuesAsked,
        ].join('|');
        if (scale === shownScale && activeModel.colorStops === shownStops) return;
        shownScale = scale;
        shownStops = activeModel.colorStops;
        minSpan.textContent = formatSignificant(cMin);
        maxSpan.textContent = formatSignificant(cMax);
        const colormapLabel = activeModel.colormap?.label || 'Viridis';
        colorHeader.textContent = `Color scale (${colormapLabel})`;
        StyleManager.setVariable(gradientBar, '--colorbar-stops', activeModel.colorStops.join(', '));
        gradientBar.setAttribute('aria-label', `Color palette: ${colormapLabel}`);
        if (activeModel.logEnabled !== shownLog) {
          shownLog = activeModel.logEnabled;
          remapSliders?.(activeModel);
        }
        syncLayerNote(activeModel);
        syncValuesNote(activeModel);
        syncZeroGray(activeModel);
        syncEnds(activeModel);
        syncCentreNote(activeModel);
        logSwitch.setChecked(Boolean(activeModel.logEnabled));
        syncLog(activeModel);
        rescaleSwitch.setChecked(Boolean(activeModel.colorbar?.usingFilter));
      }

      colorSection.appendChild(colorHeader);
      colorSection.appendChild(colorBarWrapper);
      colorSection.appendChild(ticks);
      // Numbers of two groups, one over the other: what each end of a scale centered at 0 is more of, under its number.
      const endsRow = document.createElement('div');
      endsRow.className = 'colorbar-ends';
      const [belowEnd, aboveEnd] = [document.createElement('span'), document.createElement('span')];
      endsRow.append(belowEnd, aboveEnd);
      const syncEnds = activeModel => {
        const ends = activeModel.colorbar?.centered === true ? activeModel.colorbar.ends ?? null : null;
        endsRow.hidden = ends === null;
        belowEnd.textContent = ends?.below ?? '';
        aboveEnd.textContent = ends?.above ?? '';
      };
      syncEnds(model);
      colorSection.appendChild(endsRow);
      // A gene read for a sample of the open cells: one line naming each
      // state beside a dot of the color it is drawn in, made from the
      // view's background (`--cell-zero-color`, `--cell-unread-color`:
      // `rendering/read-cell-layer.js`, set by the viewer): cells not read,
      // and, when its zeros are gray (`zeroGray.drawn`), the gray for 0
      // (`geneSampleLayersNote`). Without a sample the switch says it.
      const layerNote = document.createElement('p');
      layerNote.className = 'field-help legend-layer-note';
      const layerSwatch = layer => {
        const swatch = document.createElement('span');
        swatch.className = `legend-layer-swatch is-${layer}`;
        swatch.setAttribute('aria-hidden', 'true');
        return swatch;
      };
      const syncLayerNote = activeModel => {
        const sampled = activeModel.geneSample != null;
        layerNote.hidden = !sampled;
        if (!sampled) return;
        const [unreadWords, zeroWords = null] = geneSampleLayersNote(activeModel.zeroGray?.drawn === true ? '0' : null).split(' · ');
        layerNote.replaceChildren(layerSwatch('unread'), unreadWords, ...(zeroWords === null ? [] : [' · ', layerSwatch('zero'), zeroWords]));
      };
      syncLayerNote(model);
      colorSection.appendChild(layerNote);
      // A gene's values on one line, as the axis of the color scale: their
      // units when not as stored, "raw counts" for a matrix of counts shown
      // as stored; the values in full (a median target's number) and where
      // they are set (Data mapping › Expression values) behind its (i).
      // Raw counts whose cells' totals the file names are one click from
      // normalized and logged (`normalizeTotals`: no gene is read for it), and
      // a protein's from their centered log ratio (`clr`) and, once computed
      // or stored, their values by dsb (`dsb`), each one click from the other.
      const valuesLine = createDetailedStatusLine({ tip: 'data-mapping-expression-values', label: 'About the values the gene is shown in' });
      valuesLine.line.classList.add('legend-values-note');
      const valuesButton = (label, does, className, change) => {
        const button = createButton({
          label,
          variant: 'quiet',
          title: `${does}, as ${placePath(PLACES.dataMapping, PLACES.expressionValues)} does`,
          className: `btn-compact ${className}`,
          onClick: () => {
            const show = asked => {
              valuesAsked = asked;
              syncContinuous?.();
            };
            show(className);
            void dispatchFromControl('expression.transform.set', change, { failure: 'Could not change the expression values', category: 'data' })
              .finally(() => show(null));
          },
        });
        valuesLine.row.append(button);
        return offered => {
          const asked = valuesAsked === className;
          button.hidden = !offered;
          button.disabled = valuesAsked !== null;
          button.setAttribute('aria-busy', String(asked));
          writeText(button, asked ? 'Normalizing…' : label);
        };
      };
      const offerNormalize = valuesButton('Normalize + log', 'Show the genes normalized by each cell\'s total and log1p', 'legend-normalize-log', { normalize: true, log1p: true });
      const offerClr = valuesButton('CLR', 'Show the proteins as their centered log ratio within each cell', 'legend-clr', { proteins: 'clr' });
      const offerDsb = valuesButton('DSB', 'Show the proteins normalized by the droplets with no cell', 'legend-dsb', { proteins: 'dsb' });
      const syncValuesNote = activeModel => {
        const rawCounts = activeModel.values == null && activeModel.rawCounts === true;
        valuesLine.root.hidden = activeModel.values == null && !rawCounts;
        const totals = rawCounts ? activeModel.normalizeTotals ?? null : null;
        offerNormalize(totals !== null);
        offerClr(activeModel.clr === true);
        offerDsb(activeModel.dsb === true);
        if (rawCounts) {
          const dsb = activeModel.dsb === true ? ' DSB shows how far each lies above its background in the empty droplets.' : '';
          const offer = activeModel.clr === true ? ` CLR shows each protein against the others of its cell: ln(1 + x / g), g the cell's own mean.${dsb}`
            : totals === null ? '' : ` Normalize + log scales each cell's counts by the target over its total, obs['${totals}'], then takes log1p: it reads no gene.`;
          const note = valuesNote(RAW_VALUES, { counts: true, place: placePath(PLACES.dataMapping, PLACES.expressionValues), offer });
          valuesLine.set(note.text, note.detail);
        } else if (activeModel.values == null) valuesLine.set('', '');
        else valuesLine.set(`Values: ${transformUnits(activeModel.values)}`, `${transformWords(activeModel.values)}, as set in ${placePath(PLACES.dataMapping, PLACES.expressionValues)}.`);
      };
      syncValuesNote(model);
      colorSection.appendChild(valuesLine.root);
      // How many open cells a gene is read for, as a link to where that is
      // chosen (Session › Open data, `gene-read-control.js`).
      const geneReadLink = createGeneReadLink(state, renderSignal);
      if (geneReadLink !== null) colorSection.appendChild(geneReadLink.root);
      // A diverging map over data spanning 0 is centered there: said here, or of two groups on another map, which side is which.
      const centreNote = document.createElement('p');
      centreNote.className = 'field-help legend-center-note';
      const syncCentreNote = activeModel => {
        const { centered = false, ends = null } = activeModel.colorbar ?? {};
        centreNote.hidden = centered !== true && ends === null;
        // In another color map 0 is not the middle, and the ends are none of either group: said in a sentence.
        centreNote.textContent = centered === true ? 'Centered at 0: the scale runs from −max to max of |value|, so 0 is its middle.' : ends === null ? '' : `${zeroBetween(ends)}.`;
      };
      syncCentreNote(model);
      colorSection.appendChild(centreNote);
      colorSection.appendChild(zeroGrayRow);
      colorSection.appendChild(createInfoRow(
        logSwitch.root,
        createInfoTip({ tip: 'log-color-scale', label: 'About the log color scale' })
      ));
      colorSection.appendChild(createInfoRow(
        rescaleSwitch.root,
        createInfoTip({ tip: 'color-rescale', label: 'About rescaling colors' })
      ));

      // The bounds of the filter, exact: a slider moves one, a number box
      // types one, and only the bound moved changes (`legend/range-bounds.js`).
      let dataRange = { min: model.stats.min, max: model.stats.max, positiveMin: model.positiveStats?.min ?? null };
      let sliderScale = createRangeScale({ ...dataRange, log: Boolean(model.logEnabled) });
      const bounds = { min: model.filter.min, max: model.filter.max };
      const filterSection = document.createElement('div');
      filterSection.className = 'legend-section legend-filter';
      const filterHeader = document.createElement('h3');
      filterHeader.className = 'section-title';
      filterHeader.textContent = PLACES.visibleRange.name;
      filterSection.appendChild(filterHeader);

      let filterBtn = null;
      // The log setting the sliders map with, and the range the filter has
      // as the legend last showed it or asked for it: a change of either made
      // elsewhere (an undo, an agent) is shown, and a range refused is shown
      // as it stands; the legend's own value settling never writes over the
      // bounds being moved meanwhile (Live filtering off, a drag's next value).
      let shownLog = Boolean(model.logEnabled);
      let shownFilter = { min: model.filter.min, max: model.filter.max };
      // Resets dispatched and not yet applied: a range applied before one
      // (a drag's last value) is not shown over the bounds it sets.
      let resetsApplying = 0;
      const rangeDispatch = createLatestDispatch('filter.continuous.range', {
        failure: 'Could not set the visible range',
        onSettled: () => syncContinuous?.(),
      });
      const colorRangeDispatch = createLatestDispatch('color.continuous.range', {
        failure: 'Could not set the color range',
        onSettled: () => refreshColorbarLabels(),
      });
      const liveSwitch = createSwitch({
        label: 'Live filtering',
        checked: liveFilteringEnabled,
        onChange: next => {
          setLiveFiltering(next);
          if (next) applyFilter();
        }
      });

      // Filter is offered only while Live filtering is off: with it on, every
      // move already applies the range, and a disabled Filter beside the
      // switch said the same thing twice.
      function setLiveFiltering(enabled) {
        liveFilteringEnabled = enabled;
        liveSwitch.setChecked(enabled);
        if (filterBtn) filterBtn.hidden = enabled;
      }

      filterSection.appendChild(createInfoRow(
        liveSwitch.root,
        createInfoTip({ tip: 'live-filtering', label: 'About live filtering' })
      ));

      /**
       * A bound's control: a slider and a number box. The slider's work runs
       * at most once per frame (`coalesceToFrame`), so a fast drag recomputes
       * visibility once per frame, not per event; the box applies what is
       * typed when it is committed (Enter, or leaving it).
       */
      const boundField = (which, label) => {
        // A minted id (`createDomId`): it names nothing on another page, so
        // the session's control inventory leaves the box out; the bound it
        // holds is the field's filter, which the session saves.
        const id = createDomId(`legend-range-${which}`);
        const labelEl = document.createElement('label');
        labelEl.className = 'legend-range-label';
        labelEl.htmlFor = id;
        labelEl.textContent = label;
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = '0';
        slider.max = String(SLIDER_STEPS);
        slider.step = '1';
        slider.setAttribute('aria-label', `${label}, slider`);
        const box = document.createElement('input');
        box.type = 'text';
        box.id = id;
        box.className = 'obs-select slider-number';
        box.setAttribute('inputmode', 'decimal');
        box.setAttribute('autocomplete', 'off');
        box.setAttribute('spellcheck', 'false');
        // Label, slider and box on one row of the bounds' grid.
        boundsGrid.append(labelEl, slider, box);
        const slid = coalesceToFrame(() => setBound(which, sliderScale.valueAt(Number(slider.value)), 'slider'));
        listen(slider, 'input', () => slid(), renderSignal);
        listen(slider, 'change', () => slid.flush(), renderSignal);
        const commitBox = () => {
          const typed = parseBound(box.value, dataRange);
          if (typed === null) {
            refuseEntry(box, `${label} ${UNREAD_NUMBER}.`);
            return;
          }
          // The bound already (Enter, then the change event leaving the box
          // fires): nothing to apply.
          if (typed === bounds[which]) {
            showBox(box, bounds[which]);
            return;
          }
          setBound(which, typed, 'box');
        };
        listen(box, 'change', commitBox, renderSignal);
        listen(box, 'keydown', event => {
          if (event.key === 'Enter') commitBox();
        }, renderSignal);
        return { slider, box };
      };
      // The two bounds in one grid: their labels, sliders and boxes aligned
      // in columns, a row each (`.legend-range-bounds`).
      const boundsGrid = document.createElement('div');
      boundsGrid.className = 'slider-row legend-range-bounds';
      // A box typed in or a slider dragged is left alone until its edit ends
      // (`ui/components/edits.js`), then shows the bounds that edit left.
      const boundEdits = watchEdits(boundsGrid, { signal: renderSignal, onEnd: () => showBounds() });
      const minField = boundField('min', 'Minimum');
      const maxField = boundField('max', 'Maximum');
      filterSection.appendChild(boundsGrid);

      const actions = document.createElement('div');
      actions.className = 'legend-actions';
      filterBtn = createButton({
        label: 'Filter',
        variant: 'primary',
        title: 'Apply the current range',
        className: 'btn-compact',
        onClick: () => applyFilter()
      });
      const resetBtn = createButton({
        label: 'Reset',
        className: 'btn-compact',
        onClick: () => {
          // A drag's value still waiting to apply would land after the reset.
          rangeDispatch.clear();
          colorRangeDispatch.clear();
          bounds.min = dataRange.min;
          bounds.max = dataRange.max;
          shownFilter = { min: dataRange.min, max: dataRange.max };
          for (const { box } of [minField, maxField]) acceptField(box);
          showBounds();
          resetsApplying++;
          void dispatchFromControl(
            'filter.continuous.reset',
            { field: fieldRef() },
            { failure: 'Could not reset the visible range' }
          ).finally(() => {
            resetsApplying--;
            // The bounds the reset applied, or those the state kept when it failed.
            syncContinuous?.();
          });
        }
      });
      actions.appendChild(filterBtn);
      actions.appendChild(resetBtn);
      filterSection.appendChild(actions);
      legendEl.appendChild(colorSection);
      legendEl.appendChild(filterSection);

      /**
       * A number box shows its bound in as many figures as it holds
       * (`boundText`); the exact value is its title. Text it refused stays
       * while the bound does (`keepsRefused`).
       */
      function showBox(box, value) {
        if (keepsRefused(box, value)) return;
        box.value = boundText(value);
        box.title = String(value);
      }

      /** The sliders and boxes show the bounds; one under the person's edit is left alone. */
      function showBounds() {
        for (const [which, { slider, box }] of [['min', minField], ['max', maxField]]) {
          if (!boundEdits.editing(slider)) slider.value = String(sliderScale.positionOf(bounds[which], which));
          if (!boundEdits.editing(box)) showBox(box, bounds[which]);
        }
      }

      /**
       * Set one bound exactly; the other moves only when it would cross it.
       * The filter applies (live), then the color range follows when
       * rescaling: filtering is in data units and never depends on the
       * color scale.
       */
      function setBound(which, value, from) {
        bounds[which] = value;
        if (bounds.min > bounds.max) {
          if (which === 'min') bounds.max = bounds.min;
          else bounds.min = bounds.max;
        }
        if (from === 'box') {
          (which === 'min' ? minField : maxField).slider.value = String(sliderScale.positionOf(value, which));
        }
        // The slider that moved keeps its position; everything else shows the bounds.
        const moved = from === 'slider' ? (which === 'min' ? minField : maxField) : null;
        for (const field of [minField, maxField]) {
          const bound = field === minField ? bounds.min : bounds.max;
          showBox(field.box, bound);
          if (field !== moved && from === 'slider') field.slider.value = String(sliderScale.positionOf(bound, field === minField ? 'min' : 'max'));
        }
        // Applied, the range's colors follow it when rescaling (the action
        // does both); with Live filtering off only the colors follow.
        if (liveFilteringEnabled) applyFilter();
        else followColorRange();
      }

      function followColorRange() {
        if (isRescaling()) colorRangeDispatch.push({ field: fieldRef(), min: bounds.min, max: bounds.max });
      }

      function applyFilter() {
        shownFilter = { min: bounds.min, max: bounds.max };
        rangeDispatch.push({ field: fieldRef(), min: bounds.min, max: bounds.max });
      }

      /**
       * The sliders and boxes stand for the range the field's values reach
       * now: further once more cells are read, another one when a gene is
       * shown in other values. Where it only reaches further, a bound moved
       * and not filtered yet stays; the other is the filter's.
       */
      function followDataRange({ stats: { min, max }, positiveStats, logEnabled, filter }) {
        const before = dataRange;
        const positiveMin = positiveStats?.min ?? null;
        if (min === before.min && max === before.max && positiveMin === before.positiveMin) return;
        dataRange = { min, max, positiveMin };
        sliderScale = createRangeScale({ ...dataRange, log: Boolean(logEnabled) });
        if (min <= before.min && max >= before.max && !rangeDispatch.pending && resetsApplying === 0) {
          if (bounds.min === shownFilter.min) bounds.min = filter.min;
          if (bounds.max === shownFilter.max) bounds.max = filter.max;
          shownFilter = { min: filter.min, max: filter.max };
        }
        showBounds();
      }

      syncContinuous = ({ another = false } = {}) => {
        if (destroyed || renderSignal.aborted || state.getActiveField() !== drawn.field) return;
        refreshColorbarLabels();
        // A bound moved and not filtered yet was of the values, or the view, before.
        if (another) {
          geneReadLink?.sync();
          bounds.min = shownFilter.min;
          bounds.max = shownFilter.max;
          showBounds();
        }
        const activeModel = state.getLegendModel(drawn.field);
        followDataRange(activeModel);
        if (rangeDispatch.pending || colorRangeDispatch.pending || resetsApplying > 0) return;
        const { filter } = activeModel;
        if (filter.min === shownFilter.min && filter.max === shownFilter.max) return;
        shownFilter = { min: filter.min, max: filter.max };
        bounds.min = filter.min;
        bounds.max = filter.max;
        showBounds();
      };

      // The color scale's switch changes how the sliders map (log or not),
      // never the bounds.
      remapSliders = activeModel => {
        sliderScale = createRangeScale({ ...dataRange, log: Boolean(activeModel.logEnabled) });
        showBounds();
      };

      setLiveFiltering(liveFilteringEnabled);
      // Rendering only reads state: the bounds shown are the filter's, exactly.
      showBounds();
      shownContinuous = drawn;
    }
  }

  function handleOutlierUI(field) {
    if (destroyed) return;
    // What the outlier filter can do for this field, and why; nothing is read.
    outlierControl.render(field);

    if (centroidControls) {
      const isCategorical = Boolean(field && field.kind === 'category');
      centroidControls.hidden = !isCategorical;

      // The toggles show the focused view's own flags (the `views` state
      // domain holds them per view), shown or not: a restore that changed a
      // flag, or another view focused, is read here.
      if (viewer) {
        const activeViewId = state.getActiveViewId?.() || 'live';
        const flags = viewer.getCentroidFlags?.(activeViewId) || { points: false, labels: false };
        if (centroidPointsCheckbox) {
          centroidPointsCheckbox.checked = flags.points;
        }
        if (centroidLabelsCheckbox) {
          centroidLabelsCheckbox.checked = flags.labels;
        }
        if (labelSizeBlock) labelSizeBlock.hidden = !flags.labels;
      }
    }
  }

  /**
   * A centroid toggle pressed: set on the view in focus, its step observed
   * (`settings-actions.js`). While a view is being made, which takes the focus,
   * it is of that one: dispatched in its order, the toggle showing meanwhile
   * what the view shown has.
   *
   * @param {Event} event
   * @param {(show: boolean, viewId: string) => void} set
   */
  function toggleCentroids(event, set) {
    const toggle = /** @type {HTMLInputElement} */ (event.currentTarget);
    const show = toggle.checked;
    if (getActions().viewsChanging() && !isApplyingControls()) {
      event.stopPropagation();
      toggle.checked = !show;
      void dispatchFromControl('setting.set', { setting: toggle.id, value: show }, { failure: `Could not change ${toggle === centroidLabelsCheckbox ? 'Show labels' : 'Show centroids'}`, category: 'render' });
      return;
    }
    set(show, state.getActiveViewId?.() || 'live');
  }

  if (centroidPointsCheckbox && viewer) {
    listen(centroidPointsCheckbox, 'change', event => toggleCentroids(event, (show, viewId) => {
      viewer.setShowCentroidPoints?.(show, viewId);
    }));
  }

  if (centroidLabelsCheckbox && viewer) {
    listen(centroidLabelsCheckbox, 'change', event => toggleCentroids(event, (show, viewId) => {
      viewer.setShowCentroidLabels?.(show, viewId);
      if (labelSizeBlock) labelSizeBlock.hidden = !show;
    }));
  }

  if (labelSizeInput && viewer) {
    const readout = defineControlReadout(labelSizeInput, value => `${value} px`);
    const applyLabelSize = () => {
      viewer.setCentroidLabelSize(Number(labelSizeInput.value));
      if (dom.labelSizeDisplay) dom.labelSizeDisplay.textContent = readout(labelSizeInput.value);
    };
    listen(labelSizeInput, 'input', applyLabelSize);
    applyLabelSize();
  }

  setDisplayOptionsVisibility(null);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    const failures = [];
    for (const cleanup of [
      () => unsubscribeColors?.(),
      () => renderLifecycleController.abort(),
      () => lifecycleController.abort(),
      () => outlierControl.destroy(),
      () => countsGate?.destroy(),
      destroyCategoricalLegend
    ]) {
      try {
        cleanup();
      } catch (error) {
        failures.push(error);
      }
    }
    throwCombined(failures, 'Legend renderer failed to release every owned resource.');
  }

  // A recolor or a color-scale change made anywhere (an undo, an agent, a
  // notebook) is shown in place; a visibility change reaches the counts and
  // the visible range through `refreshCategoryCounts` below.
  const unsubscribeColors = state.on?.('colors:changed', () => {
    if (destroyed) return;
    syncCategoryState();
    syncContinuous?.();
  }) ?? null;

  return {
    render,
    refreshCategoryCounts: () => {
      if (destroyed) return;
      syncContinuous?.();
      if (!legendEl) {
        refreshCategoryCounts();
        return;
      }
      countsGate ??= createVisibilityGatedRender(legendEl, () => {
        if (!destroyed) refreshCategoryCounts();
      });
      countsGate.request();
    },
    handleOutlierUI,
    destroy,
  };
}
