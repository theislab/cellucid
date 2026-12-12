/**
 * @fileoverview The analyses as actions (`app/actions/definitions/analysis.js`):
 * the implementations, and the steps a person's changes are recorded as.
 *
 * An action names an analysis by its name (`markers`) and where it is
 * (`in`: `'panel'`, or a window's number in the order the windows opened);
 * pages by their names. The analyses' own controls apply a person's change
 * as they always did and report it (`recordAnalysisChange` on the comparison
 * module), and it is recorded here as the matching action's step, so an
 * agent, a notebook and a replay take the same path a person's change is
 * described by. A result's provenance (`shared/result-provenance.js`) names
 * the open dataset through `describeOpenDataset`.
 *
 * A read makes no state: a change uses the panel's analysis of a mode, made
 * on first use inside its step (`analysisAt`); a read uses it through
 * `readAnalysisAt` (`ComparisonModule.readPanelUI`), which unmakes a mode it
 * had to make, so the `analysis` domain is as it was.
 *
 * An analysis whose numbers are Compute's (`analysis-modes.js` `computes`:
 * Gene signature's scores) runs on them: `analysis.run` requires the steps
 * its options name (`compute.score-genes` a set), each a step of its own
 * that finds its result kept when its recipe is mounted, then the analysis
 * reads what they made. The person's Run of such an analysis dispatches
 * `analysis.run` (`ComparisonModule.requestRun`), the one path a person, an
 * agent and a replay take; the analysis reads the computed data through
 * the link given here (`ComparisonModule.computedResults`).
 *
 * @module analysis/actions
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { toolNameOf } from '../actions/catalog.js';
import { visibleCellsFollow } from '../actions/definitions/params.js';
import { captureViewFilters } from '../state/domains/filters.js';
import { ANALYSIS_MODES, analysisModeNamed, analysisModeOfId } from './options/analysis-modes.js';
import { readsVisibleCells } from './options/marker-options.js';
import { viewKeysOf } from './options/analysis-views.js';
import { analysisViewSizes } from './shared/analysis-view-sizes.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { describeProvenance } from './shared/result-provenance.js';
import { expandPagesWithDerived } from './shared/page-derivation-utils.js';
import { downloadBlob } from '../utils/download.js';
import { IMAGE_FILE_SIZE } from './plots/plotly-loader.js';
import { tableCsv } from '../compute/diagnostics.js';
import { plotTargetKind } from '../reads/pictures.js';
import { PLACES } from '../../words/place-names.js';
import { dispatchFromControl } from '../actions/control-dispatch.js';
import { specOfRead } from '../../data/kept/computed-format.js';

/**
 * What an analysis's genes are read through of the data mapping
 * (`state/domains/mapping.js` `MAPPING_ROLES`): the expression matrix with
 * its modality, gene names, log1p and highly variable genes.
 */
const GENE_ROLES_READ = Object.freeze(['modality', 'geneNames', 'expression', 'log1p', 'highlyVariable']);

/**
 * The roles of the data mapping one run reads through, as its step says them
 * (`followed`): its genes' roles, and, when its options take the visible
 * cells, what those follow by the one rule of it (`visibleCellsFollow`: the
 * latent space while an outlier filter of the view in focus hides cells by
 * it, a gene's roles while a range filter on a gene is on), taken as the run
 * starts, as its step takes the domains it reads. The run is compared by
 * these alone, so an embedding turned on, a graph mapped, or a latent space
 * mapped while no outlier filter measures cells in it leaves its result up
 * to date.
 *
 * @param {object} options - The options the run is made with (`getOptions`)
 * @param {object} state - The page's state (`DataState`): its mapping and the view in focus's filters
 * @returns {string}
 */
function mappingRolesRead(options, state) {
  if (!readsVisibleCells(options)) return GENE_ROLES_READ.join(' ');
  const { roles } = visibleCellsFollow(state.getDataMapping(), captureViewFilters(state));
  return [...new Set([...GENE_ROLES_READ, ...roles])].join(' ');
}

/**
 * The plot options a view change sets, as the step names them (the options column's labels:
 * `plotOptionWords`), for an analysis that shows a plot; nothing otherwise.
 */
function plotWords(ui, view) {
  if (!Array.isArray(view?.plot) || typeof ui?.plotOptionWords !== 'function') return {};
  return { plot: ui.plotOptionWords(view.plot) };
}

/**
 * @param {{
 *   actions: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   comparisonModule: object,
 *   dockable: {place: Function},
 *   section: HTMLDetailsElement|null,
 *   describeOpenDataset: () => ({id: string|null, method: string|null, seed: number|null}|null),
 *   computed: {value: () => import('../compute/computed-value.js').ComputedValue, statusOf: (id: string) => ({made: boolean}|null),
 *     subscribe: (listener: () => void) => () => void},
 *   getAdapter: () => ({computedRead: Function, readUns: Function, claimWaitsOnPerson: (claim: Function) => () => void}|null),
 *   pictures?: {draw: import('../reads/pictures.js').PictureEngine['draw']}|null,
 *   diagnosticTarget?: () => (((params: {result: string, diagnostic?: string, pick?: Array<{key: string, value: string}>}, options: {meta: object|null, type?: string}) => Promise<import('../reads/pictures.js').PlotTarget>)|null),
 * }} owners - `computed`: the page's computed data (`compute/computed-data.js`); `getAdapter`: the reader of the
 *   dataset shown, which reads a computed element's values; `pictures`: the plots' picture engine
 *   (`analysis/plots/plot-picture.js`), which draws `analysis.export`'s images (null: a page that draws none);
 *   `diagnosticTarget()`: Compute's resolver of a computed result's diagnostic (`compute/actions.js`), null while
 *   Compute is not on the page
 * @returns {(() => void) & {plotTarget: (params: {analysis: string, in?: 'panel'|number}, options: {size: {width: number, height: number}, meta?: object|null, type?: string}) => Promise<import('../reads/pictures.js').PlotTarget>}}
 *   Removes the actions and the recording; `plotTarget`: an analysis's plot where a read names it, for its picture
 *   (`app/reads/pictures.js`)
 */
export function installAnalysisActions({ actions, comparisonModule, dockable, section, describeOpenDataset, computed, getAdapter = () => null, pictures = null, diagnosticTarget = () => null }) {
  const windows = comparisonModule.getAnalysisWindowManager();
  const dataLayer = comparisonModule.dataLayer;

  function modeNamed(name) {
    const mode = analysisModeNamed(name);
    if (mode === undefined) {
      throw new ActionRefused(`There is no analysis ${quoteName(name)}; the analyses are ${ANALYSIS_MODES.map(m => m.name).join(', ')}.`, { code: 'no-target' });
    }
    return mode;
  }

  /**
   * A row of the panel's accordion by the name an action calls it, an
   * analysis or not: the rows are the panel's (`ComparisonModule.getRows`).
   */
  function rowNamed(name) {
    const rows = comparisonModule.getRows();
    const row = rows.find(candidate => candidate.name === name);
    if (row === undefined) {
      throw new ActionRefused(`The ${PLACES.analysis.name} panel has no row ${quoteName(name)}; its rows are ${rows.map(candidate => candidate.name).join(', ')}.`, { code: 'no-target' });
    }
    return row;
  }

  /** The row of an id, as the panel names the open one (`getOpenMode`) and a person's change names its row. */
  function rowOfId(id) {
    return comparisonModule.getRows().find(row => row.id === id);
  }

  function windowNumbered(number) {
    const open = windows.listWindows();
    const entry = open.find(window => window.number === number);
    if (entry === undefined) {
      throw new ActionRefused(open.length === 0
        ? `There is no analysis window ${number}: none is open.`
        : `There is no analysis window ${number}; the open ones are ${open.map(window => `${window.number} (${window.title})`).join(', ')}.`, { code: 'no-target' });
    }
    return entry;
  }

  /** The analysis a change names, where it names it (the panel's made on first use, inside the change's step). */
  function analysisAt(name, where = 'panel') {
    const mode = modeNamed(name);
    if (where === 'panel') {
      const ui = comparisonModule.getPanelUI(mode.id);
      if (ui === null || ui === undefined) throw new ActionRefused(`${mode.title} is not available on this page.`, { code: 'unavailable' });
      return { mode, ui };
    }
    const entry = windowNumbered(where);
    if (entry.modeId !== mode.id) {
      throw new ActionRefused(`Analysis window ${where} shows ${analysisModeOfId(entry.modeId)?.title ?? entry.modeId}, not ${mode.title}.`, { code: 'no-target' });
    }
    return { mode, ui: entry.ui };
  }

  /**
   * Read the analysis a read names, where it names it, leaving the state as
   * it was: a mode the panel never made is made for the read and unmade
   * after (`ComparisonModule.readPanelUI`), so no read creates analysis
   * state (it would be a change with no step, which undo cannot take back).
   */
  function readAnalysisAt(name, where = 'panel', read) {
    const mode = modeNamed(name);
    if (where !== 'panel') return read({ mode, ui: analysisAt(name, where).ui });
    return comparisonModule.readPanelUI(mode.id, ui => {
      if (ui === null || ui === undefined) throw new ActionRefused(`${mode.title} is not available on this page.`, { code: 'unavailable' });
      return read({ mode, ui });
    });
  }

  /**
   * The steps a run of an analysis takes first, as its options name them
   * (`computes`), each its own step; none while Run is refused, so a refused
   * run computes nothing. Read as the panel holds the analysis (a mode never
   * made has nothing to compute).
   */
  function requiredByRun({ analysis, in: where }) {
    const mode = modeNamed(analysis);
    if (mode.computes === undefined) return [];
    return readAnalysisAt(analysis, where, ({ ui }) => ui.requiredSteps(mode.computes));
  }

  /** The pages an analysis can be given, by name (base pages and "Rest of …"). */
  function selectablePages() {
    return expandPagesWithDerived(dataLayer.getPages(), { includeRestOf: true });
  }

  function pageIdsOf(names) {
    const pages = selectablePages();
    return names.map(name => {
      const page = pages.find(candidate => candidate.name === name)
        ?? pages.find(candidate => candidate.name.toLowerCase() === name.toLowerCase());
      if (page === undefined) {
        throw new ActionRefused(`There is no page ${quoteName(name)}; the pages are ${pages.map(candidate => `${quoteName(candidate.name)}`).join(', ') || 'none yet'}.`, { code: 'no-target' });
      }
      return page.id;
    });
  }

  function pageNamesOf(ids) {
    const pages = selectablePages();
    return ids.map(id => pages.find(page => page.id === id)?.name ?? id);
  }

  /** A cell scope's value naming a highlight page: `page:<id>` held, `page:<name>` named. */
  const PAGE_SCOPE = 'page:';

  /** An analysis's options whose choices are pages (`pages: true`), by key. */
  function pageOptionKeys(mode) {
    return (mode.options?.entries ?? []).filter(entry => entry.pages === true).map(entry => entry.key);
  }

  /**
   * Options as the actions give them: a page named by its name, as every
   * action names pages (the record holds its id, which no read gives an
   * agent: "restof__page_1"); `toIds` the other way. An empty value stays.
   */
  function optionsWithPages(mode, options, { toIds }) {
    const keys = pageOptionKeys(mode).filter(key => typeof options?.[key] === 'string' && options[key] !== '');
    // A cell scope (Cells, Within) names a page as `page:<page>` (`CELL_SCOPE_MEANS`).
    const scopes = Object.keys(options ?? {}).filter(key => !keys.includes(key) && typeof options[key] === 'string' && options[key].startsWith(PAGE_SCOPE));
    if (keys.length === 0 && scopes.length === 0) return options;
    const out = { ...options };
    for (const key of keys) out[key] = (toIds ? pageIdsOf : pageNamesOf)([options[key]])[0];
    for (const key of scopes) out[key] = PAGE_SCOPE + (toIds ? pageIdsOf : pageNamesOf)([options[key].slice(PAGE_SCOPE.length)])[0];
    return out;
  }

  /** A UI's result state as the reads give it. */
  /**
   * What a read says of an analysis's result, taken now (synchronously, so a
   * read of a mode made for it reads it before it is unmade,
   * `ComparisonModule.readPanelUI`): its staleness is worked out from what
   * the result was computed on and the page now, both taken now, and
   * resolves after (`resultState`). Said for its reader (`meta`): for an
   * agent while the dataset is set to names and summaries only, its values
   * without a median target's sum (`agent/bridge/data-guard.js`
   * `SAID_FOR_THE_READER`).
   */
  function resultFacts(ui, meta) {
    const withheld = meta?.summariesOnly === true;
    const provenance = ui.getResultProvenance?.() ?? null;
    return {
      has_result: (ui.getLastResult?.() ?? null) !== null,
      running: ui.isRunning(),
      computed_on: provenance === null ? null : describeProvenance(provenance, { withheld }),
      reasons: Promise.resolve(ui.getStaleReasons?.({ withheld }) ?? []),
    };
  }

  /** The facts `resultFacts` took, its staleness resolved. */
  async function resultState(facts) {
    const reasons = (await facts.reasons) ?? [];
    return {
      has_result: facts.has_result, running: facts.running, stale: reasons.length > 0, stale_reasons: reasons, computed_on: facts.computed_on,
    };
  }

  /**
   * The fields an analysis without a form is drawn of (`follows`, as its
   * settings hold them: a list's keys, a variable's key).
   */
  function followedFields(mode, ui) {
    if (mode.follows === undefined) return [];
    const settings = ui.exportSettings();
    return mode.follows.flatMap(entry => {
      const held = entry.held(settings);
      return Array.isArray(held) ? held : typeof held?.key === 'string' ? [held.key] : [];
    });
  }

  /**
   * The plot of an analysis where a read names it, as its window or the
   * panel draws it at `size` (`ui.figure`), for its picture
   * (`app/reads/pictures.js` `PlotTarget`): taken now, as every read of an
   * analysis is (a mode the panel never made is made for it and unmade),
   * its staleness resolved after. Refused when it draws no plot (Quick), or
   * none yet (no result, nothing chosen, no gene passing the filters),
   * saying what to call.
   *
   * @param {{analysis: string, in?: 'panel'|number}} params
   * @param {{size: {width: number, height: number}, meta?: object|null, type?: string}} options - `type`: the action
   *   asking, which its refusals name
   * @returns {Promise<import('../reads/pictures.js').PlotTarget>}
   */
  async function plotTarget({ analysis, in: where = 'panel' }, { size, meta = null, type = 'analysis.picture' }) {
    const taken = readAnalysisAt(analysis, where, ({ mode, ui }) => {
      if (typeof ui.figure !== 'function') {
        throw new ActionRefused(`${mode.title} draws no plot (field_summary reads the numbers it shows).`, { code: 'no-plot', type });
      }
      const facts = resultFacts(ui, meta);
      const drawing = ui.figure(size);
      if (drawing === null) {
        const next = mode.options === null
          ? `${mode.title} has nothing to plot yet: choose it first (${toolNameOf(`analysis.${mode.name}.set`)}).`
          : facts.has_result
            ? `The result of ${mode.title} draws no plot now (analysis_result says why).`
            : `${mode.title} has no result yet; run it first (analysis_run).`;
        throw new ActionRefused(next, { code: facts.has_result ? 'no-plot' : 'no-result', type });
      }
      return { mode, drawing, facts, pages: pageNamesOf(ui.getSelectedPages()), fields: followedFields(mode, ui), file: ui.plotFileName() };
    });
    const { mode, drawing, facts, pages, fields, file } = taken;
    const state = await resultState(facts);
    return {
      title: mode.title,
      of: {
        kind: 'analysis', analysis: mode.name, in: where, pages, fields,
        label: where === 'panel' ? `${mode.title} in the ${PLACES.analysis.name} panel` : `${mode.title} in analysis window ${where}`,
      },
      stale: state.stale,
      reasons: state.stale_reasons,
      notes: state.stale_reasons.length === 0 ? [] : [`Out of date: ${state.stale_reasons.join(' ')}`],
      marks: null,
      numbers: mode.options === null ? 'field_summary' : 'analysis_result',
      file,
      drawing: async () => ({ drawing }),
    };
  }

  /**
   * The picture engine, or a refusal while the page draws none (the image
   * formats of `analysis.export`).
   */
  function enginePictures() {
    if (pictures === null) throw new ActionRefused('This page draws no plot images.', { code: 'unavailable', type: 'analysis.export' });
    return pictures;
  }

  /** A plot's image file (PNG or SVG) at the plot panel's download size, as its PNG and SVG buttons write it. */
  async function plotImage(drawing, format, signal) {
    return enginePictures().draw(drawing, { ...IMAGE_FILE_SIZE, format, signal });
  }

  /** A file written to the person's computer, and what the agent is told of it. */
  function written(blob, name, of) {
    downloadBlob(blob, name);
    return { ...of, file: name, bytes: blob.size };
  }

  /**
   * An analysis's file: its result table as the CSV its expanded view's CSV
   * button writes (`tableFile`), or its plot as the PNG or SVG its plot's
   * buttons write, drawn from its drawing at their size. Refused, saying
   * why, with no result, or an out-of-date one.
   */
  async function exportAnalysis({ analysis, in: where = 'panel', all = false }, format, meta, signal) {
    if (format !== 'csv') {
      const target = await plotTarget({ analysis, in: where }, { size: IMAGE_FILE_SIZE, meta, type: 'analysis.export' });
      if (target.reasons.length > 0) {
        throw new ActionRefused(`The result of ${target.title} is out of date: ${target.reasons.join(' ')} Run it again to export it.`, { code: 'refused', type: 'analysis.export' });
      }
      const { drawing } = await target.drawing(signal);
      return written(await plotImage(drawing, format, signal), `${target.file}.${format}`, { analysis: target.of.analysis, result: null, format });
    }
    // Taken now (a read of a mode the panel never made unmakes it after;
    // such a mode has no result, so nothing of it is used later).
    const { mode, ui, facts } = readAnalysisAt(analysis, where, ({ mode: read, ui: shown }) => ({
      mode: read, ui: shown, facts: resultFacts(shown, meta),
    }));
    if (all && mode.name !== 'markers') {
      throw new ActionRefused(`"all" exports every gene of marker genes; ${mode.title} has one table.`, { code: 'refused', type: 'analysis.export' });
    }
    if (typeof ui.tableFile !== 'function') {
      const instead = typeof ui.figure === 'function' ? 'its plot exports as png or svg' : 'field_summary reads the numbers it shows';
      throw new ActionRefused(`${mode.title} has no table to export; ${instead}.`, { code: 'refused', type: 'analysis.export' });
    }
    if (!facts.has_result) {
      throw new ActionRefused(`${mode.title} has no result yet; run it first (analysis.run).`, { code: 'no-result', type: 'analysis.export' });
    }
    const reasons = (await facts.reasons) ?? [];
    if (reasons.length > 0) {
      throw new ActionRefused(`The result of ${mode.title} is out of date: ${reasons.join(' ')} Run it again to export it.`, { code: 'refused', type: 'analysis.export' });
    }
    const file = await ui.tableFile(all ? { all: true } : undefined);
    if (file === null) {
      throw new ActionRefused(`${mode.title} has no result table to export.`, { code: 'no-result', type: 'analysis.export' });
    }
    const blob = file.csv instanceof Blob ? file.csv : new Blob([file.csv], { type: 'text/csv' });
    return written(blob, `${file.name}.csv`, { analysis: mode.name, result: null, format });
  }

  /**
   * A computed result's diagnostic's file, as its Computed details' buttons
   * write it: its table as CSV, or its plot as PNG or SVG at their size.
   */
  async function exportDiagnostic({ result, diagnostic, pick }, format, meta, signal) {
    const resolve = diagnosticTarget();
    if (resolve === null) throw new ActionRefused('Compute is not on this page.', { code: 'unavailable', type: 'analysis.export' });
    const target = await resolve({ result, ...(diagnostic === undefined ? {} : { diagnostic }), ...(pick === undefined ? {} : { pick }) }, { meta, type: 'analysis.export' });
    const drawn = await target.drawing(signal);
    const of = { analysis: null, result: String(target.of.result), format };
    if (format === 'csv') {
      if (drawn.table === null || drawn.table === undefined) {
        throw new ActionRefused(`${target.title} has no table to export; its plot exports as png or svg.`, { code: 'refused', type: 'analysis.export' });
      }
      return written(new Blob([tableCsv(drawn.table)], { type: 'text/csv' }), `${target.file}.csv`, of);
    }
    return written(await plotImage(drawn.drawing, format, signal), `${target.file}.${format}`, of);
  }

  /** A refusal for what the analysis itself refuses (an option's value, Run's reason). */
  function refusing(type, run) {
    try {
      return run();
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) throw new ActionRefused(error.marked ?? error.message, { code: 'refused', type });
      throw error;
    }
  }

  /**
   * An analysis draws what these actions change where it is shown, and a
   * plot waits for a laid-out place to draw in (`shared/plot-render-slot.js`):
   * on an analysis that is not shown (its row, its section or the sidebar
   * closed, its window folded) such an action is refused before it changes
   * anything, saying what to open, never left waiting.
   */
  function requireShown(type, mode, ui, where) {
    if (ui.isShown()) return;
    throw new ActionRefused(where === 'panel'
      ? `${mode.title} is not shown, so it cannot draw: open it first (analysis.open, and the Analysis section and the sidebar when they are closed).`
      : `Analysis window ${where} is folded or hidden, so ${mode.title} cannot draw: unfold it first (analysis.window.collapse).`,
    { code: 'not-shown', type });
  }

  /**
   * The panel shows one analysis at a time: an action that draws on an
   * analysis of the panel shows it when the panel shows another, as a
   * person opens an analysis to use it, and is refused (`requireShown`) when
   * it still cannot draw (the section or the sidebar closed), the shown one
   * put back.
   * Returns what puts it back, for a refusal that comes later.
   */
  function showToDraw(type, mode, ui, where) {
    const before = comparisonModule.getOpenMode();
    const putBack = () => {
      if (comparisonModule.getOpenMode() === before) return;
      if (before === null) comparisonModule.closeOpenMode();
      else comparisonModule.openMode(before);
    };
    if (where === 'panel' && before !== mode.id && !ui.isShown()) {
      comparisonModule.openMode(mode.id);
      if (!ui.isShown()) putBack();
    }
    requireShown(type, mode, ui, where);
    return putBack;
  }

  /** `fn()`, putting the shown analysis back (`showToDraw`) when it throws. */
  function orPutBack(putBack, fn) {
    try {
      return fn();
    } catch (error) {
      putBack();
      throw error;
    }
  }

  const removers = [
    actions.provide('analysis.open', async ({ analysis, window }, { signal }) => {
      const row = rowNamed(analysis);
      if (window) {
        if (row.kind !== 'analysis') {
          throw new ActionRefused(`${row.title} has no window of its own: it opens in the ${PLACES.analysis.name} panel (analysis.open without window).`, { code: 'unavailable', type: 'analysis.open' });
        }
        const id = await windows.copyFromEmbedded(row.id);
        // The step holds what the new window's first update changes (stopped, that update stops).
        await windows.whenWindowSettled(id, { signal });
        return { window: windows.windowNumberOf(id) };
      }
      if (section !== null) section.open = true;
      comparisonModule.openMode(row.id);
      return { title: row.title };
    }),
    actions.provide('analysis.close', () => {
      const open = comparisonModule.getOpenMode();
      if (open === null) return null;
      comparisonModule.closeOpenMode();
      return { title: rowOfId(open).title };
    }),
    actions.provide('analysis.pages.set', async ({ analysis, in: where, pages }, { signal }) => {
      const { mode, ui } = analysisAt(analysis, where);
      const ids = pageIdsOf(pages);
      const putBack = showToDraw('analysis.pages.set', mode, ui, where);
      orPutBack(putBack, () => refusing('analysis.pages.set', () => ui.onPageSelectionChange(ids)));
      // What the change set off (a redraw) is part of the step; stopped, it stops.
      await ui.whenSettled({ signal });
      return { pages: pages.length };
    }),
    actions.provide('analysis.quick.set', async ({ in: where, categorical, continuous }, { signal }) => {
      const { mode, ui } = analysisAt('quick', where);
      // Each kind of field Quick follows (`analysis-modes.js` `follows`), by the parameter that names it.
      const given = { categorical, continuous };
      for (const { key: words, type } of mode.follows) {
        const keys = given[words];
        if (keys === undefined) continue;
        const known = dataLayer.getAvailableVariables(type).map(entry => entry.key);
        const unknown = keys.find(key => !known.includes(key));
        if (unknown !== undefined) {
          throw new ActionRefused(`There is no ${words} field ${quoteName(unknown)}; the choices are ${listNames(known)}.`, {
            code: 'no-target', type: 'analysis.quick.set',
          });
        }
      }
      const putBack = showToDraw('analysis.quick.set', mode, ui, where);
      const changed = orPutBack(putBack, () => refusing('analysis.quick.set', () => ui.setFields({ categorical, continuous })));
      await ui.whenSettled({ signal });
      return changed ? { changed: ['categorical', 'continuous'].filter(key => (key === 'categorical' ? categorical : continuous) !== undefined).join(', ') } : null;
    }),
    actions.provide('analysis.detailed.set', async ({ in: where, variable, plot, plot_options: plotOptions }, { signal }) => {
      const { mode, ui } = analysisAt('detailed', where);
      const putBack = showToDraw('analysis.detailed.set', mode, ui, where);
      const changed = orPutBack(putBack, () => refusing('analysis.detailed.set', () => ui.setPlot({ variable, plot, plotOptions })));
      await ui.whenSettled({ signal });
      const given = [['variable', variable], ['plot', plot], ['plot_options', plotOptions]].filter(([, value]) => value !== undefined);
      return changed ? { changed: given.map(([key]) => key).join(', ') } : null;
    }),
    actions.provide('analysis.view.set', async ({ analysis, in: where, view }, { signal }) => {
      const { mode, ui } = analysisAt(analysis, where);
      const keys = viewKeysOf(mode);
      const unknown = Object.keys(view).filter(key => !keys.includes(key));
      if (unknown.length > 0) {
        throw new ActionRefused(
          `${mode.title} has no view ${quoteName(unknown[0])}; it takes ${listNames(keys)}.`,
          { code: 'refused', type: 'analysis.view.set' },
        );
      }
      // Checked whole first (a wrong name is said as such), then refused when not shown.
      const apply = refusing('analysis.view.set', () => ui.prepareView(view));
      const putBack = showToDraw('analysis.view.set', mode, ui, where);
      const changed = orPutBack(putBack, apply);
      await ui.whenSettled({ signal });
      return changed ? { changed: Object.keys(view).join(', '), ...plotWords(ui, view) } : null;
    }),
    actions.provide('analysis.run', async ({ analysis, in: where }, { signal, waitOnPerson }) => {
      const { mode, ui } = analysisAt(analysis, where);
      // Run shows the analysis it runs, as a person opens it to press its Run.
      showToDraw('analysis.run', mode, ui, where);
      const followed = mappingRolesRead(ui.getOptions(), dataLayer.state);
      // A sign-in its reads of the dataset meet is this dispatch's wait.
      const unclaim = getAdapter()?.claimWaitsOnPerson(() => waitOnPerson) ?? (() => {});
      try {
        // A new result, or a throw: refused, failed, or stopped (said as such).
        await ui.runNow({ signal });
      } catch (error) {
        if (error instanceof RangeError) throw new ActionRefused(error.marked ?? error.message, { code: 'refused', type: 'analysis.run' });
        throw error;
      } finally {
        unclaim();
      }
      return { rows: ui.describeResult(1)?.total ?? 0, followed };
    }, {
      requires: requiredByRun,
    }),
    // What a run would take, for the agent presence's heavy work: measured runs of this analysis, and the steps it
    // takes first, which the dispatcher prices by their own estimates (a gene score's price) and adds.
    actions.provideEstimate('analysis.run', params => {
      try {
        const own = readAnalysisAt(params.analysis, params.in, ({ ui }) => ui.estimateRun?.() ?? null);
        const requires = requiredByRun(params);
        return requires.length === 0 ? own : { ms: own?.ms ?? null, bytes: own?.bytes ?? null, what: own?.what ?? '', requires };
      } catch {
        return null;
      }
    }),
    actions.provide('analysis.cancel', ({ analysis, in: where }) => (
      readAnalysisAt(analysis, where, ({ ui }) => ({ stopped: ui.cancelRun() }))
    )),
    actions.provide('analysis.window.copy', async ({ window }, { signal }) => {
      const entry = windowNumbered(window);
      const id = await windows.copyFromWindow(entry.id);
      await windows.whenWindowSettled(id, { signal });
      return { window: windows.windowNumberOf(id) };
    }),
    actions.provide('analysis.window.close', async ({ window }) => {
      const entry = windowNumbered(window);
      await windows.closeWindow(entry.id);
      return { title: entry.title };
    }),
    actions.provide('analysis.window.place', ({ window, left, top, width, height }) => {
      const entry = windowNumbered(window);
      dockable.place(entry.details, { left, top, width, height });
      return { window };
    }),
    actions.provide('analysis.size.set', ({ analysis, expanded }) => {
      const mode = modeNamed(analysis);
      const before = analysisViewSizes.expandedViewSize(mode.id);
      if (before !== null && Object.keys(expanded).every(key => before[key] === expanded[key])) return null;
      refusing('analysis.size.set', () => analysisViewSizes.rememberExpandedViewSize(mode.id, expanded));
      return { analysis };
    }),
    actions.provide('analysis.window.collapse', ({ window, collapsed }) => {
      const entry = windowNumbered(window);
      if (entry.details.open === !collapsed) return null;
      entry.details.open = !collapsed;
      return { window };
    }),
    actions.provide('analysis.list', async (params, { meta }) => ({
      open: rowOfId(comparisonModule.getOpenMode())?.name ?? null,
      analyses: await Promise.all([
        ...comparisonModule.listPanelUIs().map(({ modeId, ui }) => ({ modeId, ui, where: 'panel' })),
        ...windows.listWindows().map(entry => ({ modeId: entry.modeId, ui: entry.ui, where: entry.number })),
      ].map(async ({ modeId, ui, where }) => {
        const mode = analysisModeOfId(modeId);
        return {
          analysis: mode.name,
          title: mode.title,
          in: where,
          pages: pageNamesOf(ui.getSelectedPages()),
          ...(await resultState(resultFacts(ui, meta))),
        };
      })),
    })),
    actions.provide('analysis.result', async ({ analysis, in: where, top }, { meta }) => {
      // Read now (a read is synchronous); the staleness resolves after.
      const { mode, table, facts } = readAnalysisAt(analysis, where, ({ mode: read, ui }) => ({
        mode: read, table: ui.describeResult(top, { withheld: meta?.summariesOnly === true }), facts: resultFacts(ui, meta),
      }));
      if (table === null) {
        throw new ActionRefused(`${mode.title} has no result yet; run it first (analysis.run).`, { code: 'no-result', type: 'analysis.result' });
      }
      const state = await resultState(facts);
      return {
        analysis: mode.name,
        columns: table.columns,
        rows: table.rows,
        total_rows: table.total,
        about: table.about ?? null,
        stale: state.stale,
        stale_reasons: state.stale_reasons,
        computed_on: state.computed_on,
      };
    }),
    actions.provide('analysis.export', async (params, { meta, signal }) => {
      const kind = plotTargetKind(params, 'analysis.export');
      const { format = 'csv', all = false } = params;
      if (all && (kind === 'result' || format !== 'csv')) {
        throw new ActionRefused('"all" exports every gene of marker genes as CSV; leave it out for a plot or a diagnostic.', { code: 'refused', type: 'analysis.export' });
      }
      return kind === 'result' ? exportDiagnostic(params, format, meta, signal) : exportAnalysis(params, format, meta, signal);
    }),
    ...ANALYSIS_MODES.filter(mode => mode.options !== null).flatMap(mode => [
      actions.provide(`analysis.${mode.name}.set`, async ({ in: where, options, show }, { signal }) => {
        if (show && where !== 'panel') {
          throw new ActionRefused(`"show" opens ${mode.title} in the panel (in "panel"); analysis window ${where} shows its own.`, {
            code: 'refused', type: `analysis.${mode.name}.set`,
          });
        }
        const { ui } = analysisAt(mode.name, where);
        // Options alone draw nothing; with a result shown, a display option
        // redraws it. The panel shows one analysis at a time: changing the
        // options of one with a result shows it, as a person opens it to
        // change them, and puts the shown one back when it still cannot draw.
        const shownBefore = comparisonModule.getOpenMode();
        const putBack = ui.describeResult(1) !== null ? showToDraw(`analysis.${mode.name}.set`, mode, ui, where) : () => {};
        const before = ui.getOptions();
        orPutBack(putBack, () => {
          const given = optionsWithPages(mode, options, { toIds: true });
          refusing(`analysis.${mode.name}.set`, () => ui.setOptions(given));
        });
        // A display option redraws the shown result: the step holds the redrawn one.
        await ui.whenSettled({ signal });
        const after = ui.getOptions();
        const changed = Object.keys(options).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
        if (show === true && comparisonModule.getOpenMode() !== mode.id) comparisonModule.openMode(mode.id);
        const opened = where === 'panel' && shownBefore !== mode.id && comparisonModule.getOpenMode() === mode.id;
        return changed.length === 0 && !opened ? null : { changed: changed.join(', '), ...(opened ? { opened: true } : {}) };
      }),
      actions.provide(`analysis.${mode.name}.get`, async ({ in: where }, { meta }) => {
        // Read now (a read is synchronous); the staleness resolves after.
        const { facts, ...read } = readAnalysisAt(mode.name, where, ({ ui }) => ({
          analysis: mode.name,
          in: where,
          options: optionsWithPages(mode, ui.getOptions(), { toIds: false }),
          pages: pageNamesOf(ui.getSelectedPages()),
          facts: resultFacts(ui, meta),
        }));
        return { ...read, ...(await resultState(facts)) };
      }),
    ]),
  ];

  function record(type, params, outcome = null, after = null) {
    // Every change recorded here is the person's own (a press, a drag): never the work of an action.
    actions.recordObserved(type, params, {}, outcome, { after, person: true })
      .catch(error => console.error(`[Analysis] ${type} could not be recorded:`, error));
  }

  /**
   * A person's change in the analyses, recorded as its action's step;
   * `after`: the work it set off, which the step waits for and holds.
   */
  function recordPersonChange(ui, kind, detail, { after = null } = {}) {
    try {
      if (kind === 'open') {
        const row = rowOfId(detail.mode);
        record('analysis.open', { analysis: row.name, window: false }, { title: row.title });
      } else if (kind === 'close') {
        record('analysis.close', {}, { title: rowOfId(detail.mode).title });
      } else if (kind === 'window-open') {
        record('analysis.open', { analysis: analysisModeOfId(detail.mode).name, window: true }, { window: windows.listWindows().length }, after);
      } else if (kind === 'window-copy') {
        record('analysis.window.copy', { window: detail.window }, { window: windows.listWindows().length }, after);
      } else if (kind === 'window-close') {
        record('analysis.window.close', { window: detail.window }, { title: detail.title });
      } else if (kind === 'window-place') {
        const { window, left, top, width, height } = detail;
        if (window > 0) record('analysis.window.place', { window, left, top, width, height });
      } else if (kind === 'window-collapse') {
        record('analysis.window.collapse', { window: detail.window, collapsed: detail.collapsed });
      } else {
        const located = comparisonModule.locateUI(ui);
        if (located === null) return;
        const mode = analysisModeOfId(located.modeId);
        if (kind === 'pages') {
          record('analysis.pages.set', { analysis: mode.name, in: located.where, pages: pageNamesOf(detail.pageIds) }, null, after);
        } else if (kind === 'set' && mode.options !== null) {
          record(`analysis.${mode.name}.set`, {
            in: located.where, options: optionsWithPages(mode, detail.options, { toIds: false }), ...(detail.show === true ? { show: true } : {}),
          // The options it changed name the step, as the action's own outcome does.
          }, detail.changed === undefined ? null : { changed: detail.changed.join(', ') }, after);
        } else if (kind === 'view' && viewKeysOf(mode).length > 0) {
          const words = plotWords(ui, detail.view);
          record('analysis.view.set', { analysis: mode.name, in: located.where, view: detail.view }, Object.keys(words).length === 0 ? null : words, after);
        } else if (kind === 'fields' && mode.name === 'quick') {
          record('analysis.quick.set', { in: located.where, ...detail }, null, after);
        } else if (kind === 'detailed' && mode.name === 'detailed') {
          const { plotOptions, ...rest } = detail;
          record('analysis.detailed.set', { in: located.where, ...rest, ...(plotOptions === undefined ? {} : { plot_options: plotOptions }) }, null, after);
        } else if (kind === 'run' && mode.options !== null) {
          record('analysis.run', { analysis: mode.name, in: located.where }, null, after);
        }
      }
    } catch (error) {
      console.error(`[Analysis] A ${kind} change could not be recorded:`, error);
    }
  }

  comparisonModule.setChangeRecorder(recordPersonChange);
  // A person's Run of an analysis that runs on Compute's results: `analysis.run`, as an agent's.
  comparisonModule.setRunRequester(ui => {
    const located = comparisonModule.locateUI(ui);
    if (located === null) return Promise.resolve(null);
    const mode = analysisModeOfId(located.modeId);
    return dispatchFromControl('analysis.run', { analysis: mode.name, in: located.where }, { failure: `${mode.title} could not run`, category: 'analysis' });
  });
  // What such an analysis reads of the computed data: the results mounted now, whether a result's values are in this
  // browser, their changes, an element's values, and a record of `uns` as the reader presents it, a file's own or a
  // computed one alike (a dendrogram the plots order their groups by).
  comparisonModule.setComputedResults({
    value: () => computed.value(),
    statusOf: id => computed.statusOf(id),
    subscribe: listener => computed.subscribe(listener),
    async read(result, element, { signal = null } = {}) {
      const adapter = getAdapter();
      if (adapter === null) throw new Error('No dataset is shown to read a computed result of.');
      const at = { slot: element.slot, key: element.key, modality: element.modality ?? null };
      return specOfRead({ ...at, role: element.role }, await adapter.computedRead(result.id, at, { signal }));
    },
    readUns(path, { modality = null, signal = null } = {}) {
      const adapter = getAdapter();
      if (adapter === null) throw new Error('No dataset is shown to read a record of.');
      return adapter.readUns(path, { modality, signal });
    },
  });
  // A person resized an expanded view: its remembered size is a step.
  const stopSizes = analysisViewSizes.onPersonResize((modeId, size) => {
    const mode = analysisModeOfId(modeId);
    if (mode !== undefined && mode !== null) record('analysis.size.set', { analysis: mode.name, expanded: size });
  });
  comparisonModule.setOpenDatasetDescriber(describeOpenDataset);

  const remove = () => {
    comparisonModule.setChangeRecorder(null);
    comparisonModule.setRunRequester(null);
    comparisonModule.setComputedResults(null);
    stopSizes();
    comparisonModule.setOpenDatasetDescriber(null);
    for (const each of removers) each();
  };
  return Object.assign(remove, { plotTarget });
}
