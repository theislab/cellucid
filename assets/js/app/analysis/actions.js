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
 * reads what they made, through the link given here
 * (`ComparisonModule.computedResults`).
 *
 * `analysis.run` is the one way an analysis with options runs, for a person
 * (`ComparisonModule.requestRun`: Run, Run again, a result's advice), an
 * agent and a replay. What it is of is taken as it is asked for
 * (`FormBasedAnalysisUI.takeRun`), it computes while the page goes on
 * (`computeRun`), and its result lands where its analysis is by then
 * (`landRun`): its step holds the inputs it took, so a change made meanwhile
 * leaves it out of date, naming the step that made it.
 *
 * An analysis that only shows what a Compute method kept (`shows`:
 * Communication) runs nothing: it reads that result when it is opened, set
 * or told of another, so opening it or setting it waits until it is drawn.
 *
 * @module analysis/actions
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { ACTION_REFUSAL_CODES } from '../actions/refusal-codes.js';
import { arraysOfOptions, inputsOfRun, openedBy } from '../actions/definitions/analysis.js';
import { analysisPartMade, heldRecord } from '../state/domains/analysis.js';
import { ANALYSIS_MODES, analysisModeNamed, analysisModeOfId } from './options/analysis-modes.js';
import { drawnPartOf, viewKeysOf } from './options/analysis-views.js';
import { pageNamedBy, withPageNamed } from './shared/cell-scope.js';
import { analysisViewSizes } from './shared/analysis-view-sizes.js';
import { resolveField } from '../actions/targets/fields.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { describeProvenance, mappingRolesOf } from './shared/result-provenance.js';
import { completeLibraryOptions, libraryRefusal, organismOfDataset } from './shared/library-options.js';
import { expandPagesWithDerived } from './shared/page-derivation-utils.js';
import { downloadBlob, safeFileName } from '../utils/download.js';
import { plotFilePx, plotFileSize } from './shared/plot-file-size.js';
import { tableCsv } from '../compute/diagnostics.js';
import { columnNow } from '../compute/own-fields.js';
import { methodOf } from '../compute/methods/index.js';
import { dispatchAsOne } from '../compute/landing.js';
import { arraysShown } from '../compute/results.js';
import { plotTargetKind } from '../reads/pictures.js';
import { PLACES } from '../../words/place-names.js';
import { formatNamesTogether } from '../../utils/format-units.js';
import { dispatchFromControl } from '../actions/control-dispatch.js';
import { cancelled } from '../../utils/abort.js';
import { claimDatasetReads } from '../../utils/person-wait.js';
import { specOfRead } from '../../data/kept/computed-format.js';
import { sameFailure } from '../../utils/errors.js';

/**

/**
 * What an analysis's step says of its run, a person's and an agent's alike:
 * what it ran on and by what, for the methods text and for whoever reads the
 * step's answer (`describeRun`), and what to cite for it.
 *
 * @param {{describeRun: () => string|null, resultCitation?: () => string|null}} ui
 * @returns {{ran?: string, cite?: string}}
 */
function runSaid(ui) {
  const ran = ui.describeRun();
  const cite = ui.resultCitation?.() ?? null;
  return { ...(ran === null ? {} : { ran }), ...(cite === null ? {} : { cite }) };
}

/**
 * Which cells an analysis that follows its settings drew, where they are not
 * every open one, or why it drew none: what its step says after what was chosen.
 *
 * @param {import('./shared/cells-taken.js').DrawnOf} drawn - What it drew (`cellsDrawn`), or is about to (`cellsToDraw`)
 * @returns {{on?: string, not_drawn?: string}}
 */
const drawnSaid = ({ of, none }) => (none !== null ? { not_drawn: none } : of === null ? {} : { on: of.words });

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
 *   computed: ReturnType<typeof import('../compute/computed-data.js').createComputedData>,
 *   getAdapter: () => ({computedRead: Function, readUns: Function}|null),
 *   pictures?: {file: import('../reads/pictures.js').PictureEngine['file']}|null,
 *   compute?: Pick<ReturnType<typeof import('../compute/actions.js').installCompute>, 'copyNumber'|'diagnosticTarget'|'followUps'|'interactions'|'programs'|'make'|'results'|'showActions'>|null,
 *   focusMethod?: (methodId: string) => void,
 * }} owners - `computed`: the page's computed data (`compute/computed-data.js`); `getAdapter`: the reader of the
 *   dataset shown, which reads a computed element's values; `pictures`: the plots' picture engine
 *   (`analysis/plots/plot-picture.js`), which draws `analysis.export`'s images (null: a page that draws none);
 *   `compute`: Compute's handle (`compute/actions.js`), null where Compute is not on the page: what resolves a
 *   computed result's diagnostic, and what an analysis that shows its results reads them by; `getHistory`: the
 *   history in use, which says what a step applied again recorded; `focusMethod`: shows a method's form in Compute's
 *   row of it and focuses its Run (`compute/ui/family-rows.js` `focusComputeMethod`)
 * @returns {(() => void) & {plotTarget: (params: {analysis: string, in?: 'panel'|number}, options: {size: {width: number, height: number}, meta?: object|null, type?: string}) => Promise<import('../reads/pictures.js').PlotTarget>}}
 *   Removes the actions and the recording; `plotTarget`: an analysis's plot where a read names it, for its picture
 *   (`app/reads/pictures.js`)
 */
export function installAnalysisActions({ actions, comparisonModule, dockable, section, describeOpenDataset, computed, getAdapter = () => null, pictures = null, compute = null, getHistory = () => null, focusMethod = () => {} }) {
  const windows = comparisonModule.getAnalysisWindowManager();
  const dataLayer = comparisonModule.dataLayer;

  function modeNamed(name) {
    const mode = analysisModeNamed(name);
    if (mode === undefined) {
      throw new ActionRefused(`There is no analysis ${quoteName(name)}; the analyses are ${ANALYSIS_MODES.map(m => m.name).join(', ')}.`, { code: 'no-such-analysis' });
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
      throw new ActionRefused(`The ${PLACES.analysis.name} panel has no row ${quoteName(name)}; its rows are ${rows.map(candidate => candidate.name).join(', ')}.`, { code: 'no-such-analysis-row' });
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
        : `There is no analysis window ${number}; the open ones are ${open.map(window => `${window.number} (${window.title})`).join(', ')}.`, { code: 'no-such-analysis-window' });
    }
    return entry;
  }

  /** The analysis a change names, where it names it (the panel's made on first use, inside the change's step). */
  function analysisAt(name, where = 'panel') {
    const mode = modeNamed(name);
    if (where === 'panel') {
      const ui = comparisonModule.getPanelUI(mode.id);
      if (ui === null || ui === undefined) throw new ActionRefused(`${mode.title} is not available on this page.`, { code: 'analysis-not-on-page' });
      return { mode, ui };
    }
    const entry = windowNumbered(where);
    if (entry.modeId !== mode.id) {
      throw new ActionRefused(`Analysis window ${where} shows ${analysisModeOfId(entry.modeId)?.title ?? entry.modeId}, not ${mode.title}.`, { code: 'analysis-window-other-mode' });
    }
    return { mode, ui: entry.ui };
  }

  /**
   * Set the analysis a recorded step acts on to what it had opened with there
   * (`opened`, which that step alone holds), before the step is applied again:
   * where nothing is chosen in it here either, or its own settings stand. A
   * field or a page it reads that the dataset lacks refuses the step, so it
   * never runs on another without a word; one it does not read as its options
   * stand is kept as it is named, and Run says so once it is read.
   */
  function openedAs(type, { analysis, in: where = 'panel', opened }) {
    const options = opened?.[analysis];
    const mode = modeNamed(analysis);
    if (options === undefined || where !== 'panel' || !comparisonModule.isUntouched(mode.id)) return;
    const { ui } = analysisAt(analysis);
    const all = { ...ui.getOptions(), ...options };
    const known = {};
    for (const [key, value] of Object.entries(options)) {
      const entry = mode.options.entry(key);
      const read = mode.options.isVisible(key, all);
      if (entry.names === 'obs' && value !== '' && read) resolveField(dataLayer.state, { source: 'obs', key: value }, { kind: 'category' });
      if (entry.pages === true && value !== '' && !read && !selectablePages().some(page => page.name === value)) continue;
      known[key] = value;
    }
    refusing(type, () => comparisonModule.openPanelAs(mode.id, optionsWithPages(mode, known, { toIds: true })));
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
      if (ui === null || ui === undefined) throw new ActionRefused(`${mode.title} is not available on this page.`, { code: 'analysis-not-on-page' });
      return read({ mode, ui });
    });
  }

  /** The genes or sets a read of a result names, of an analysis whose rows are of them; null: its top rows. */
  function rowsNamed(mode, params) {
    const given = ['genes', 'sets'].filter(key => params[key] !== undefined);
    const wrong = given.find(key => key !== mode.named);
    if (wrong !== undefined) {
      const having = ANALYSIS_MODES.filter(({ named }) => named === wrong).map(({ title }) => title);
      throw new ActionRefused(`"${wrong}" names rows of ${formatNamesTogether(having)}; ${mode.named === undefined ? `leave it out for ${mode.title}` : `the rows of ${mode.title} are named with "${mode.named}"`}.`, {
        code: 'analysis-rows-named-of-other', type: 'analysis.result',
      });
    }
    return given.length === 0 ? null : { of: given[0], names: params[given[0]] };
  }

  /** Refuse a read that names only what the data or the library do not have. */
  function requireSomeNamed({ of, names }, placed) {
    if (placed.names.length > 0) return;
    const either = placed.ambiguous.map(({ requested, candidates }) => `${quoteName(requested)} could be ${listNames(candidates)}`);
    throw new ActionRefused(either.length > 0 ? `${either.join('; ')}: name one.`
      : `${of === 'genes' ? 'The matrix this result was computed on has no gene' : 'The library file of this result has no set'} ${listNames(names)}. ${of === 'genes' ? 'genes.search finds a gene by part of its name.' : 'analysis.result without "sets" names the strongest.'}`, {
      code: 'analysis-rows-named-unknown', type: 'analysis.result',
    });
  }

  /**
   * A run applied again takes the reference it took where its form named none
   * (the step's `reference`): which of two groups Automatic is may be another
   * now, by the order they are listed in, and the form then names it.
   * @returns {Promise<{reference: string}|null>} What the form is given with the run; null where Automatic is that one
   */
  async function referenceAgain(ui, reference, signal) {
    if (reference === undefined) return null;
    await ui.readyToRun(signal);
    if (!ui.takesReferenceAgain(reference)) return null;
    const given = { reference: reference.category };
    await ui.readCategoriesNamed(given, { signal });
    return given;
  }

  /** What the result a run applied again made was computed on (`shared/result-provenance.js`); null for a new run. */
  function madeOn(meta) {
    const recorded = getHistory()?.stepAgain(meta) ?? null;
    const made = recorded === null ? undefined : analysisPartMade(recorded.step);
    return made === undefined ? null : heldRecord(recorded.shapeOf('analysis'), made)?.result?.provenance ?? null;
  }

  /**
   * The steps a run of an analysis takes first, as its options name them
   * (`computes`, `takes`), each its own step; none while Run is refused, so
   * a refused run computes nothing. Read as the panel holds the analysis (a
   * mode never made has nothing to compute), once what says whether it can
   * run is read, so the run takes its turn with that there. An analysis whose
   * result it reads (`takes`) is run only where the panel has none, or a run
   * would give another; and a library file or a result of Compute its options
   * leave to the dataset is named in them first (`optionsRead`), so the
   * history says which was read and a replay reads it.
   */
  async function requiredByRun({ analysis, in: where, opened }, { signal = null } = {}) {
    const mode = modeNamed(analysis);
    openedAs('analysis.run', { analysis, in: where, opened });
    if (mode.computes === undefined && mode.takes === undefined) return [];
    const { options, read, blocked } = readAnalysisAt(analysis, where, ({ ui }) => ({ options: ui.getOptions(), read: ui.optionsRead(), blocked: ui.readyToRun(signal) }));
    if (await blocked !== null) return [];
    if (mode.computes !== undefined) return readAnalysisAt(analysis, where, ({ ui }) => ui.requiredSteps(mode.computes));
    const taken = mode.takes(options);
    const { held, standing } = taken === null ? { held: true, standing: { another: false } }
      : readAnalysisAt(taken, 'panel', ({ ui }) => ({ held: ui.getLastResult() !== null, standing: ui.getStanding() }));
    const steps = held && !(await standing).another ? [] : [{ type: 'analysis.run', params: { analysis: taken, in: 'panel' } }];
    const full = await completeLibraryOptions(mode.options, read, { type: 'analysis.run', organism: organismOfDataset(dataLayer.state?.varData), signal });
    const named = Object.fromEntries(Object.entries(full).filter(([key, value]) => options[key] === null && value !== null));
    return Object.keys(named).length === 0 ? steps : [...steps, { type: `analysis.${mode.name}.set`, params: { in: where, options: named } }];
  }

  /** Why a run could not be done, as its action says it: what it could not read (a library file, no gene of it in the data) by its own code. */
  function runRefused(error) {
    const why = libraryRefusal(/** @type {{cause?: unknown}} */ (error)?.cause, 'analysis.run');
    const refused = why instanceof ActionRefused ? why
      : error instanceof RangeError ? new ActionRefused(error.marked ?? error.message, { code: 'analysis-not-ready', type: 'analysis.run', cause: error }) : error;
    return sameFailure(error, refused);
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
        throw new ActionRefused(`There is no page ${quoteName(name)}; the pages are ${pages.map(candidate => `${quoteName(candidate.name)}`).join(', ') || 'none yet'}.`, { code: 'no-such-page' });
      }
      return page.id;
    });
  }

  function pageNamesOf(ids) {
    const pages = selectablePages();
    return ids.map(id => pages.find(page => page.id === id)?.name ?? id);
  }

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
    // A cell scope (Cells, Within) may name a page (`CELL_SCOPE_MEANS`).
    const scopes = Object.keys(options ?? {}).filter(key => !keys.includes(key) && pageNamedBy(options[key]) !== null);
    if (keys.length === 0 && scopes.length === 0) return options;
    const out = { ...options };
    for (const key of keys) out[key] = (toIds ? pageIdsOf : pageNamesOf)([options[key]])[0];
    for (const key of scopes) out[key] = withPageNamed(options[key], (toIds ? pageIdsOf : pageNamesOf)([pageNamedBy(options[key])])[0]);
    return out;
  }

  /**
   * What a read says of an analysis's result, taken now (synchronously, so a
   * read of a mode made for it reads it before it is unmade,
   * `ComparisonModule.readPanelUI`): how it stands to the page now
   * (`standing`, `getStanding`: what it was computed on and the page, both
   * taken now) resolves after (`resultState`), and what is said of a file of
   * it (`otherVersion`). Said for its reader (`meta`): for an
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
      otherVersion: ui.otherVersion?.() ?? null,
      otherCells: ui.otherCells?.() ?? null,
      standing: Promise.resolve(ui.getStanding?.({ withheld }) ?? { reasons: [], changes: [], another: false }),
    };
  }

  /** What a caller does first where an analysis has no result, said as it is read; null with one. */
  const neededBy = ui => ((ui.getLastResult?.() ?? null) === null ? ui.resultNeeded() : null);

  /** The facts `resultFacts` took, its staleness resolved. */
  async function resultState(facts) {
    const { reasons } = await facts.standing;
    return {
      has_result: facts.has_result, running: facts.running, stale: reasons.length > 0, stale_reasons: reasons,
      other_cells: facts.otherCells?.sentence ?? null, computed_on: facts.computed_on,
    };
  }

  /**
   * The groups of cells an analysis's plot is drawn of, by name: its pages;
   * the fields of one without a form (`follows`, as its settings hold them:
   * a list's keys, a variable's key, the columns its options name); and
   * those of the computed result one shows (`shows`).
   */
  function groupsDrawn(mode, ui) {
    const pages = pageNamesOf(ui.pagesCompared());
    if (mode.shows !== undefined) return ui.groupsShown();
    if (mode.follows === undefined) return { pages, fields: [] };
    const settings = ui.exportSettings();
    const fields = mode.follows.flatMap(entry => {
      const held = entry.held(settings);
      if (entry.kind === 'options') return entry.schema.entries.filter(option => option.names === 'obs' && held[option.key] !== '').map(option => held[option.key]);
      return Array.isArray(held) ? held : typeof held?.key === 'string' ? [held.key] : [];
    });
    return { pages, fields };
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
   * @returns {Promise<import('../reads/pictures.js').PlotTarget & {changes: string[], again: string}>} `changes`: the reasons the page gives alone
   *   (`getStanding`); `again`: what makes the result anew (`runAgainWords`)
   */
  async function plotTarget({ analysis, in: where = 'panel' }, { size, meta = null, type = 'analysis.picture' }) {
    const taken = readAnalysisAt(analysis, where, ({ mode, ui }) => {
      if (typeof ui.figure !== 'function') {
        throw new ActionRefused(`${mode.title} draws no plot (field_summary reads the numbers it shows).`, { code: 'analysis-draws-no-plot', type });
      }
      const facts = resultFacts(ui, meta);
      const drawing = ui.figure(size);
      if (drawing === null) {
        const next = facts.has_result
          ? `The result of ${mode.title} draws no plot now (analysis_result says why).`
          : ui.resultNeeded();
        throw new ActionRefused(next, { code: facts.has_result ? 'analysis-plot-not-drawn' : 'analysis-no-result', type });
      }
      const shows = mode.options === null ? null : drawnPartOf(mode, ui.getView());
      return { mode, drawing, facts, shows, ...groupsDrawn(mode, ui), colors: ui.colorsDrawn(), file: ui.plotFileName(), again: ui.runAgainWords() };
    });
    const { mode, drawing, facts, shows, pages, fields, colors, file, again } = taken;
    const { reasons, changes } = await facts.standing;
    const place = where === 'panel' ? `${mode.title} in the ${PLACES.analysis.name} panel` : `${mode.title} in analysis window ${where}`;
    return {
      title: mode.title,
      of: {
        kind: 'analysis', analysis: mode.name, in: where, shows, pages, fields,
        // Which category's volcano a picture is: a caption is written from this.
        label: shows === null ? place : `${place}: ${shows}`,
      },
      stale: reasons.length > 0,
      reasons,
      changes,
      otherVersion: facts.otherVersion,
      notes: [...(reasons.length === 0 ? [] : [`Out of date: ${reasons.join(' ')}`]), ...(facts.otherCells === null ? [] : [facts.otherCells.sentence])],
      marks: null,
      colors,
      numbers: mode.options === null ? 'field_summary' : 'analysis_result',
      file,
      again,
      drawing: async () => ({ drawing }),
    };
  }

  /**
   * The picture engine, or a refusal while the page draws none (the image
   * formats of `analysis.export`).
   */
  function enginePictures() {
    if (pictures === null) throw new ActionRefused('This page draws no plot images.', { code: 'plot-images-not-drawn', type: 'analysis.export' });
    return pictures;
  }

  /** The printed size asked for a plot's file: the size its buttons save at, where none is given. */
  const fileSizeOf = ({ width, height, dpi }) => {
    const set = plotFileSize();
    return { width: width ?? set.width, height: height ?? set.height, dpi: dpi ?? set.dpi };
  };

  /** A file handed over (to `saveFile`; null: the browser's download, to the person's computer), and what the agent is told of it. */
  function written(blob, named, otherVersion, of, saveFile) {
    const name = safeFileName(named);
    (saveFile ?? downloadBlob)(blob, name);
    return { ...of, file: name, bytes: blob.size, ...(otherVersion === null ? {} : { made_with: otherVersion.reason }) };
  }

  /** A target's plot written as its image file, and its printed size, in millimetres: larger than asked where the plot needs it. */
  async function writtenPlot({ title, file, otherVersion }, drawing, { format, size, signal, saveFile }, of) {
    const { image, width, height, note } = await enginePictures().file(drawing, { format, size, title, otherVersion, signal });
    return written(image, `${file}.${format}`, otherVersion, { ...of, width, height, ...(note === null ? {} : { note }) }, saveFile);
  }

  /** The refusal of a file of a result the page changed since; `again`: what makes it anew (`runAgainWords`). */
  function changedSince(title, changes, again) {
    return new ActionRefused(`The result of ${title} is out of date: ${changes.join(' ')} ${again} to export it.`, { code: 'analysis-result-stale', type: 'analysis.export' });
  }

  /**
   * An analysis's file: its result table as the CSV its expanded view's CSV
   * button writes (`tableFile`), or its plot as the PNG, SVG or PDF its plot's
   * buttons write, drawn from its drawing at their size. Refused, saying
   * why, with no result, or one the page changed since; one another version
   * of Cellucid made is written as it was saved, and said.
   */
  async function exportAnalysis({ analysis, in: where = 'panel', all = false, ...asked }, format, { meta, signal, saveFile }) {
    if (format !== 'csv') {
      const size = fileSizeOf(asked);
      const target = await plotTarget({ analysis, in: where }, { size: plotFilePx(size), meta, type: 'analysis.export' });
      if (target.changes.length > 0) throw changedSince(target.title, target.changes, target.again);
      const { drawing } = await target.drawing(signal);
      return writtenPlot(target, drawing, { format, size, signal, saveFile }, { analysis: target.of.analysis, result: null, format });
    }
    // Taken now (a read of a mode the panel never made unmakes it after;
    // such a mode has no result, so nothing of it is used later).
    const { mode, ui, facts, needed, again } = readAnalysisAt(analysis, where, ({ mode: read, ui: shown }) => ({
      mode: read, ui: shown, facts: resultFacts(shown, meta), needed: neededBy(shown), again: shown.runAgainWords(),
    }));
    if (all && mode.name !== 'markers') {
      throw new ActionRefused(`"all" exports every gene of marker genes; ${mode.title} has one table.`, { code: 'analysis-export-all-marker-only', type: 'analysis.export' });
    }
    if (typeof ui.tableFile !== 'function') {
      const instead = typeof ui.figure === 'function' ? 'its plot exports as png, svg or pdf' : 'field_summary reads the numbers it shows';
      throw new ActionRefused(`${mode.title} has no table to export; ${instead}.`, { code: 'analysis-no-table', type: 'analysis.export' });
    }
    if (needed !== null) {
      throw new ActionRefused(needed, { code: 'analysis-no-result', type: 'analysis.export' });
    }
    const { changes } = await facts.standing;
    if (changes.length > 0) throw changedSince(mode.title, changes, again);
    const file = await ui.tableFile(all ? { all: true } : undefined);
    if (file === null) {
      throw new ActionRefused(`${mode.title} has no result table to export.`, { code: 'analysis-no-table', type: 'analysis.export' });
    }
    const blob = file.csv instanceof Blob ? file.csv : new Blob([file.csv], { type: 'text/csv' });
    return written(blob, `${file.name}.csv`, facts.otherVersion, { analysis: mode.name, result: null, format }, saveFile);
  }

  /**
   * A computed result's diagnostic's file, as its Computed details' buttons
   * write it: its table as CSV, or its plot as PNG, SVG or PDF at
   * their size.
   */
  async function exportDiagnostic({ result, diagnostic, pick, ...asked }, format, { meta, signal, saveFile }) {
    if (compute === null) throw new ActionRefused('Compute is not on this page.', { code: 'compute-not-on-page', type: 'analysis.export' });
    const target = await compute.diagnosticTarget({ result, ...(diagnostic === undefined ? {} : { diagnostic }), ...(pick === undefined ? {} : { pick }) }, { meta, type: 'analysis.export' });
    const drawn = await target.drawing(signal);
    const of = { analysis: null, result: String(target.of.result), format };
    if (format === 'csv') {
      if (drawn.table === null || drawn.table === undefined) {
        throw new ActionRefused(`${target.title} has no table to export; its plot exports as png, svg or pdf.`, { code: 'analysis-no-table', type: 'analysis.export' });
      }
      return written(new Blob([tableCsv(drawn.table)], { type: 'text/csv' }), `${target.file}.csv`, target.otherVersion, of, saveFile);
    }
    return writtenPlot(target, drawn.drawing, { format, size: fileSizeOf(asked), signal, saveFile }, of);
  }

  /**
   * A refusal for what the analysis itself refuses (an option's value, Run's
   * reason): each of its rules names itself by a code, which is the refusal's
   * where it is one an action is refused by (a category that is not there,
   * whoever names it). An error without one is a defect of the code, which
   * fails and is reported as such.
   */
  function refusing(type, run) {
    try {
      return run();
    } catch (error) {
      if (typeof error?.code === 'string') {
        const code = Object.hasOwn(ACTION_REFUSAL_CODES, error.code) ? error.code : 'analysis-value-not-taken';
        throw new ActionRefused(error.marked ?? error.message, { code, type, missing: error.missing ?? null, cause: error });
      }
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
    { code: 'analysis-not-shown', type });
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

  /**
   * A run needs no place to draw in: it is done without one, and its plot is
   * drawn when it has one (`FormBasedAnalysisUI._draw`). An agent's or a
   * notebook's in the panel shows its analysis there, so the person sees what
   * runs. A person's own opens nothing: Run was pressed where it stands, and
   * the person may have gone to another row while the steps before it went.
   * Nor does a session's, which says itself what is open.
   */
  function showForRun(mode, where, { origin }) {
    if (where === 'panel' && (origin === 'agent' || origin === 'host') && comparisonModule.getOpenMode() !== mode.id) comparisonModule.openMode(mode.id);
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

  /** An analysis that shows a computed result draws it as it opens: the step that opened it holds what it drew. */
  async function shownDrawn(id, signal) {
    if (analysisModeOfId(id)?.shows === undefined) return;
    await comparisonModule.getPanelUI(id).whenSettled({ signal });
  }

  const removers = [
    actions.provide('analysis.open', async ({ analysis, window, opened }, { signal }) => {
      const row = rowNamed(analysis);
      if (window) {
        if (row.kind !== 'analysis') {
          throw new ActionRefused(`${row.title} has no window of its own: it opens in the ${PLACES.analysis.name} panel (analysis.open without window).`, { code: 'analysis-no-window', type: 'analysis.open' });
        }
        openedAs('analysis.open', { analysis, opened });
        const id = await windows.copyFromEmbedded(row.id);
        // The step holds what the new window's first update changes (stopped, that update stops).
        await windows.whenWindowSettled(id, { signal });
        return { window: windows.windowNumberOf(id) };
      }
      if (section !== null) section.open = true;
      comparisonModule.openMode(row.id);
      await shownDrawn(row.id, signal);
      return { title: row.title };
    }),
    actions.provide('analysis.close', () => {
      const open = comparisonModule.getOpenMode();
      if (open === null) return null;
      comparisonModule.closeOpenMode();
      return { title: rowOfId(open).title };
    }),
    actions.provide('analysis.pages.set', async ({ analysis, in: where, pages, opened }, { signal }) => {
      openedAs('analysis.pages.set', { analysis, in: where, opened });
      const { mode, ui } = analysisAt(analysis, where);
      const ids = pageIdsOf(pages);
      const offered = ui.pagesOffered();
      const other = pages.find((_name, at) => !offered.some(page => page.id === ids[at]));
      if (other !== undefined) {
        throw new ActionRefused(`${mode.title} takes highlight pages, not the rest of one (${quoteName(other)}).`, { code: 'no-such-page', type: 'analysis.pages.set' });
      }
      const putBack = showToDraw('analysis.pages.set', mode, ui, where);
      orPutBack(putBack, () => refusing('analysis.pages.set', () => ui.onPageSelectionChange(ids)));
      // What the change set off (a redraw) is part of the step; stopped, it stops.
      await ui.whenSettled({ signal });
      return { pages: pages.length, ...(mode.follows === undefined ? {} : drawnSaid(ui.cellsDrawn())) };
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
            code: 'analysis-no-such-field', type: 'analysis.quick.set', missing: { kind: 'field', name: unknown, field: null },
          });
        }
      }
      const putBack = showToDraw('analysis.quick.set', mode, ui, where);
      const changed = orPutBack(putBack, () => refusing('analysis.quick.set', () => ui.setFields({ categorical, continuous })));
      await ui.whenSettled({ signal });
      return changed ? { changed: ['categorical', 'continuous'].filter(key => (key === 'categorical' ? categorical : continuous) !== undefined).join(', '), ...drawnSaid(ui.cellsDrawn()) } : null;
    }),
    actions.provide('analysis.detailed.set', async ({ in: where, variable, options, plot, plot_options: plotOptions }, { signal }) => {
      const { mode, ui } = analysisAt('detailed', where);
      const given = options === undefined ? undefined : optionsWithPages(mode, options, { toIds: true });
      if (given !== undefined) await ui.readCategoriesNamed(given, { signal });
      const putBack = showToDraw('analysis.detailed.set', mode, ui, where);
      const changed = orPutBack(putBack, () => refusing('analysis.detailed.set', () => ui.setPlot({ variable, options: given, plot, plotOptions })));
      await ui.whenSettled({ signal });
      const parts = [['variable', variable], ['options', options], ['plot', plot], ['plot_options', plotOptions]].filter(([, value]) => value !== undefined);
      // Another plot, or options of it, draw the same cells again: only a choice of what is drawn says which.
      return changed ? { changed: parts.map(([key]) => key).join(', '), ...(variable === undefined && options === undefined ? {} : drawnSaid(ui.cellsDrawn())) } : null;
    }),
    actions.provide('analysis.view.set', async ({ analysis, in: where, view, opened }, { signal }) => {
      openedAs('analysis.view.set', { analysis, in: where, opened });
      const { mode, ui } = analysisAt(analysis, where);
      const keys = viewKeysOf(mode);
      const unknown = Object.keys(view).filter(key => !keys.includes(key));
      if (unknown.length > 0) {
        throw new ActionRefused(
          `${mode.title} has no view ${quoteName(unknown[0])}; it takes ${listNames(keys)}.`,
          { code: 'analysis-no-such-view', type: 'analysis.view.set' },
        );
      }
      // Checked whole first (a wrong name is said as such), then refused when not shown.
      const apply = refusing('analysis.view.set', () => ui.prepareView(view));
      const putBack = showToDraw('analysis.view.set', mode, ui, where);
      const changed = orPutBack(putBack, apply);
      await ui.whenSettled({ signal });
      return changed ? { changed: Object.keys(view).join(', '), ...plotWords(ui, view) } : null;
    }),
    actions.provide('analysis.run', async ({ analysis, in: asked, reference }, { meta, prepared, stepWith }) => {
      const { ui } = prepared;
      const mode = modeNamed(analysis);
      const located = comparisonModule.locateUI(ui);
      if (located === null) throw cancelled('closed', `${mode.title} was closed before its result was there.`);
      const { where } = located;
      // Its window's number is another once one opened before it was closed; and what it had opened with is this step's
      // to say where the person set it otherwise while it ran.
      if (where !== asked || (prepared.opened !== null && !comparisonModule.isUntouched(mode.id))) stepWith({ analysis, in: where, ...prepared.opened });
      showForRun(mode, where, meta);
      if (prepared.given !== null) refusing('analysis.run', () => ui.setOptions(prepared.given));
      try {
        await ui.landRun(prepared.run);
      } catch (error) {
        throw runRefused(error);
      }
      return { rows: ui.describeResult(1)?.total ?? 0, followed: mappingRolesOf(ui.getOptions()).join(' '), ...runSaid(ui) };
    }, {
      requires: requiredByRun,
      async plan({ analysis, in: where, opened, reference }, { signal, meta }) {
        openedAs('analysis.run', { analysis, in: where, opened });
        const { mode, ui } = analysisAt(analysis, where);
        const given = await referenceAgain(ui, reference, signal);
        let taken;
        try {
          taken = await ui.takeRun({ signal, again: madeOn(meta), given });
        } catch (error) {
          throw runRefused(error);
        }
        const openedNow = where === 'panel' && comparisonModule.isUntouched(mode.id) ? openedBy(mode, ui.exportSettings(), { pages: dataLayer.getPages() }) : null;
        return { ui, taken, given, opened: openedNow, reads: inputsOfRun(mode, { visible: taken.cellsSaid.visible !== null, options: taken.options }) };
      },
      async prepare({ ui, taken, given, opened }, { signal, onEnd, waitOnPerson }) {
        // A sign-in its reads of the dataset meet is this dispatch's wait: it computes at once, behind nobody's.
        const unclaim = claimDatasetReads(() => waitOnPerson);
        try {
          // A result, or a throw: failed, or stopped (said as such).
          return { ui, given, opened, run: await ui.computeRun(taken, { signal, onEnd }) };
        } catch (error) {
          throw runRefused(error);
        } finally {
          unclaim();
        }
      },
    }),
    // What a run would take, for the agent presence's heavy work: measured runs of this analysis, and the steps it
    // takes first, which the dispatcher prices by their own estimates (a gene score's price) and adds.
    actions.provideEstimate('analysis.run', async params => {
      try {
        const own = readAnalysisAt(params.analysis, params.in, ({ ui }) => ui.estimateRun?.() ?? null);
        const requires = await requiredByRun(params);
        return requires.length === 0 ? own : { ms: own?.ms ?? null, bytes: own?.bytes ?? null, what: own?.what ?? '', requires };
      } catch {
        return null;
      }
    }),
    actions.provide('analysis.cancel', ({ analysis, in: where }) => (
      readAnalysisAt(analysis, where, ({ ui }) => ({ stopped: ui.cancelRun() }))
    )),
    actions.provide('analysis.redraw', async ({ analysis, in: where }, { signal }) => {
      const { mode, ui, needed } = readAnalysisAt(analysis, where, ({ mode: read, ui: shown }) => ({ mode: read, ui: shown, needed: neededBy(shown) }));
      if (needed !== null) throw new ActionRefused(needed, { code: 'analysis-no-result', type: 'analysis.redraw' });
      requireShown('analysis.redraw', mode, ui, where);
      void ui.drawAgain();
      await ui.whenSettled({ signal });
      const missing = neededBy(ui);
      if (missing !== null) throw new ActionRefused(missing, { code: 'analysis-no-result', type: 'analysis.redraw' });
      return { on: ui.resultCells()?.words ?? null };
    }),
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
      const before = analysisViewSizes.expandedViewSize(mode.id) ?? {};
      if (Object.keys({ ...before, ...expanded }).every(key => before[key] === expanded[key])) return null;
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
          pages: pageNamesOf(ui.pagesCompared()),
          ...(await resultState(resultFacts(ui, meta))),
        };
      })),
    })),
    actions.provide('analysis.result', async ({ analysis, in: where, top = null, ...params }, { meta, signal }) => {
      const asked = rowsNamed(modeNamed(analysis), params);
      // What its words need of every cell, off this thread first; and the names asked for, among the matrix's.
      const { prepared, placed } = readAnalysisAt(analysis, where, ({ ui }) => ({
        prepared: ui.prepareDescription({ signal }), placed: asked === null ? null : ui.placeNames(asked.names),
      }));
      const [, named] = await Promise.all([prepared, placed]);
      const withheld = meta?.summariesOnly === true;
      // Read now (a read is synchronous); the staleness resolves after.
      const { mode, table, facts, needed, of } = readAnalysisAt(analysis, where, ({ mode: read, ui }) => ({
        mode: read, table: named === null ? ui.describeResult(top, { withheld }) : ui.describeNamed(named.names, { withheld }), facts: resultFacts(ui, meta), needed: neededBy(ui),
        of: read.shows === undefined ? undefined : ui.groupsShown(),
      }));
      if (table === null) {
        throw new ActionRefused(needed, { code: 'analysis-no-result', type: 'analysis.result' });
      }
      if (named !== null) requireSomeNamed(asked, named);
      const state = await resultState(facts);
      return {
        analysis: mode.name,
        columns: table.columns,
        rows: table.rows,
        total_rows: table.total,
        about: named === null || named.unmatched.length + named.ambiguous.length === 0 ? table.about ?? null : {
          ...table.about,
          not_found: [...named.unmatched, ...named.ambiguous.map(({ requested, candidates }) => `${requested} (${candidates.join(' or ')}?)`)],
        },
        ...(of === undefined ? {} : { of }),
        stale: state.stale,
        stale_reasons: state.stale_reasons,
        other_cells: state.other_cells,
        computed_on: state.computed_on,
      };
    }),
    actions.provide('analysis.export', async (params, context) => {
      const kind = plotTargetKind(params, 'analysis.export');
      const { format = 'csv', all = false } = params;
      if (all && (kind === 'result' || format !== 'csv')) {
        throw new ActionRefused('"all" exports every gene of marker genes as CSV; leave it out for a plot or a diagnostic.', { code: 'analysis-export-all-format', type: 'analysis.export' });
      }
      if (format === 'csv' && ['width', 'height', 'dpi'].some(key => params[key] !== undefined)) {
        throw new ActionRefused('width, height and dpi are of a plot (format png, svg or pdf); a table has none.', { code: 'analysis-export-size-of-table', type: 'analysis.export' });
      }
      return kind === 'result' ? exportDiagnostic(params, format, context) : exportAnalysis(params, format, context);
    }),
    ...ANALYSIS_MODES.filter(mode => mode.options !== null).flatMap(mode => [
      actions.provide(`analysis.${mode.name}.set`, async (params, { signal, stepWith }) => {
        const { in: where, show } = params;
        if (show && where !== 'panel') {
          throw new ActionRefused(`"show" opens ${mode.title} in the panel (in "panel"); analysis window ${where} shows its own.`, {
            code: 'analysis-show-in-window', type: `analysis.${mode.name}.set`,
          });
        }
        // A library file named short is recorded in full: this step reads the same one when it is made again.
        const notes = /** @type {string[]} */ ([]);
        const options = await completeLibraryOptions(mode.options, params.options, { type: `analysis.${mode.name}.set`, onNotes: said => notes.push(...said), signal });
        if (options !== params.options) stepWith({ ...params, options });
        openedAs(`analysis.${mode.name}.set`, { analysis: mode.name, in: where, opened: params.opened });
        const { ui } = analysisAt(mode.name, where);
        // So is a protein named as a gene is (`PDL1`: `prot:PDL1`).
        const named = await ui.withFeaturesNamed(options, { signal });
        notes.push(...named.said);
        if (named.options !== options) stepWith({ ...params, options: named.options });
        const given = optionsWithPages(mode, named.options, { toIds: true });
        await ui.readCategoriesNamed(given, { signal });
        // Options alone draw nothing; with a result shown, a display option
        // redraws it. The panel shows one analysis at a time: changing the
        // options of one with a result shows it, as a person opens it to
        // change them, and puts the shown one back when it still cannot draw.
        const shownBefore = comparisonModule.getOpenMode();
        const putBack = ui.describeResult(1) !== null ? showToDraw(`analysis.${mode.name}.set`, mode, ui, where) : () => {};
        let changed = /** @type {string[]} */ ([]);
        orPutBack(putBack, () => {
          changed = refusing(`analysis.${mode.name}.set`, () => ui.setOptions(given));
        });
        // A display option redraws the shown result: the step holds the redrawn one.
        await ui.whenSettled({ signal });
        if (show === true && comparisonModule.getOpenMode() !== mode.id) comparisonModule.openMode(mode.id);
        const opened = where === 'panel' && shownBefore !== mode.id && comparisonModule.getOpenMode() === mode.id;
        if (opened) await shownDrawn(mode.id, signal);
        if (changed.length === 0 && !opened) return null;
        const notRead = ui.getOptionsNotRead().filter(key => Object.hasOwn(options, key));
        return { changed: changed.join(', '), ...(opened ? { opened: true } : {}), ...(notRead.length === 0 ? {} : { not_read: notRead.join(', ') }), ...(notes.length > 0 ? { notes } : {}) };
      }),
      actions.provide(`analysis.${mode.name}.get`, async ({ in: where }, { meta }) => {
        // Read now (a read is synchronous); the staleness resolves after.
        const { facts, ...read } = readAnalysisAt(mode.name, where, ({ ui }) => ({
          analysis: mode.name,
          in: where,
          options: optionsWithPages(mode, ui.getOptions(), { toIds: false }),
          ...(mode.options.entries.some(entry => entry.scope === true) ? { cells_taken: ui.cellsWords() } : {}),
          not_read: ui.getOptionsNotRead(),
          plot: ui.getPlotOptions(),
          pages: pageNamesOf(ui.pagesCompared()),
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
          record('analysis.pages.set', { analysis: mode.name, in: located.where, pages: pageNamesOf(detail.pageIds) },
            mode.follows === undefined ? null : drawnSaid(ui.cellsToDraw()), after);
        } else if (kind === 'set' && mode.options !== null) {
          record(`analysis.${mode.name}.set`, {
            in: located.where, options: optionsWithPages(mode, detail.options, { toIds: false }), ...(detail.show === true ? { show: true } : {}),
          // The options it changed name the step, as the action's own outcome does.
          }, detail.changed === undefined ? null : { changed: detail.changed.join(', ') }, after);
        } else if (kind === 'view' && viewKeysOf(mode).length > 0) {
          const words = plotWords(ui, detail.view);
          record('analysis.view.set', { analysis: mode.name, in: located.where, view: detail.view }, Object.keys(words).length === 0 ? null : words, after);
        } else if (kind === 'fields' && mode.name === 'quick') {
          record('analysis.quick.set', { in: located.where, ...detail }, drawnSaid(ui.cellsToDraw()), after);
        } else if (kind === 'detailed' && mode.name === 'detailed') {
          const { options, plotOptions, ...rest } = detail;
          record('analysis.detailed.set', {
            in: located.where, ...rest,
            ...(options === undefined ? {} : { options: optionsWithPages(mode, options, { toIds: false }) }),
            ...(plotOptions === undefined ? {} : { plot_options: plotOptions }),
          }, options === undefined && rest.variable === undefined ? null : drawnSaid(ui.cellsToDraw()), after);
        }
      }
    } catch (error) {
      console.error(`[Analysis] A ${kind} change could not be recorded:`, error);
    }
  }

  comparisonModule.setChangeRecorder(recordPersonChange);
  // A run a person started, or what a result offers that they took: what it is set to, then the run, as an agent's, one press.
  comparisonModule.setRunRequester(async (at, options, { signal, show, readyToRun }) => {
    const mode = analysisModeOfId(at.modeId);
    const said = { failure: `${mode.title} could not run`, category: 'analysis', signal };
    const run = { type: 'analysis.run', params: { analysis: mode.name, in: at.where } };
    if (options === null) return dispatchFromControl(run.type, run.params, said);
    const set = { type: `analysis.${mode.name}.set`, params: { in: at.where, options: optionsWithPages(mode, options, { toIds: false }), ...(show ? { show } : {}) } };
    const done = await dispatchAsOne([set, run], {
      name: mode.title,
      history: getHistory(),
      // What it was set to may refuse Run, which the Run row says.
      dispatch: async (type, params) => (type === run.type && await readyToRun() !== null ? null : dispatchFromControl(type, params, said)),
    });
    return done[1] ?? null;
  });
  comparisonModule.setFigureAdder((ui, how) => {
    const located = comparisonModule.locateUI(ui);
    if (located === null) return Promise.resolve(null);
    return dispatchFromControl('figure.panel.add', { analysis: analysisModeOfId(located.modeId).name, in: located.where }, how);
  });
  // What an analysis reads of the computed data: the results mounted now, whether a result's values are in this
  // browser, their changes, the arrays its options name as they are now (`arraysShown`), an element's values, and a record of `uns` as the reader presents it, a file's own or a
  // computed one alike (a dendrogram the plots order their groups by), with what groups a result by a field of the person's
  // own now; the code behind a matrix of the file as it is read now, and the mark of a reading with parts missing
  // (`computed-data.js` `codeInFile`, `partsMissing`) with what asks for those parts again; what an analysis that shows a
  // method's results reads them by (`shows`), and what one that tests the genes of gene programs does, with the press that
  // makes one's values here and the one that opens the form of a method to run first.
  comparisonModule.setComputedResults({
    value: () => computed.value(),
    statusOf: id => computed.statusOf(id),
    subscribe: listener => computed.subscribe(listener),
    arraysOf: refs => arraysShown(computed, refs),
    codeOfMatrix: matrix => computed.codeInFile(matrix),
    partsMissing: () => computed.partsMissing(),
    askForMissing: async options => { await getAdapter()?.askForMissing?.(options); },
    arraysRead: (analysis, options) => arraysShown(computed, arraysOfOptions(modeNamed(analysis), options, domain => (domain === 'mapping' ? dataLayer.state?.getDataMapping?.() ?? undefined : undefined)),
      name => columnNow(dataLayer.state, name)),
    async read(result, element, { signal = null } = {}) {
      const adapter = getAdapter();
      if (adapter === null) throw new Error('No dataset is shown to read a computed result of.');
      const at = { slot: element.slot, key: element.key, modality: element.modality ?? null };
      return specOfRead({ ...at, role: element.role }, await adapter.computedRead(result.id, at, { code: computed.statusOf(result.id)?.code ?? null, signal }));
    },
    ownGroups: (result, role, options) => computed.ownGroups(result, role, options),
    interactions: compute?.interactions ?? null,
    copyNumber: compute?.copyNumber ?? null,
    // What a result is computed for, offered under its plot (`compute/ui/follow-up.js`).
    followed: compute === null ? null : { compute, getHistory },
    programs: compute?.programs ?? null,
    make: id => compute.make(id),
    openMethod(id) {
      const { family } = methodOf(id);
      comparisonModule.openMode(family);
      comparisonModule.recordAnalysisChange(null, 'open', { mode: family });
      focusMethod(id);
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
  comparisonModule.setHistoryReader(getHistory);

  const remove = () => {
    comparisonModule.setChangeRecorder(null);
    comparisonModule.setRunRequester(null);
    comparisonModule.setFigureAdder(null);
    comparisonModule.setComputedResults(null);
    stopSizes();
    comparisonModule.setOpenDatasetDescriber(null);
    comparisonModule.setHistoryReader(null);
    for (const each of removers) each();
  };
  return Object.assign(remove, { plotTarget });
}
