/**
 * @fileoverview The picture of a plot (`analysis.picture`,
 * `app/actions/definitions/reads.js`): an analysis's plot as its window or
 * the panel draws it, or a computed result's diagnostic as its Computed
 * details draw it, as a PNG.
 *
 * A picture is drawn from the plot's drawing (`{plotType, pageData,
 * options}`), never photographed from the page: the owners of the plots
 * resolve a target to its drawing (`analysisTarget`, the analyses'
 * `analysis/actions.js`; `diagnosticTarget`, Compute's
 * `compute/actions.js`), and the plots' picture engine draws it off the
 * page (`pictures.draw`, `analysis/plots/plot-picture.js`
 * `pictureOfDrawing`). So a window that is open, closed into the panel,
 * folded or scrolled away is drawn the one way, and a picture of a drawing
 * is the plot panel's PNG of it at that size. Neither owner is imported:
 * the analyses load after the page starts, and the picture engine is of the
 * interface (`app/main.js` hands them in), so this read stays below it.
 *
 * Under names and summaries only (`meta.summariesOnly`, the data guard's
 * `SAID_FOR_THE_READER`), a plot whose marks are single cells (`marks`: the
 * diagnostic's, known before its values are read, or the plot type's) is
 * refused before it is drawn (`agent/bridge/data-guard.js`
 * `cellPictureRefusal`); a plot of groups is drawn and sent.
 *
 * @module app/reads/pictures
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { cellPictureRefusal } from '../agent/bridge/data-guard.js';
import { pngSidesOf } from '../exports/figure/png-metadata.js';
import { base64OfBytes } from '../../utils/byte-text.js';
import { formatCount } from '../../utils/format-units.js';

/**
 * A plot's drawing, as the plot panel draws it (`analysis/plots/plot-picture.js`
 * `FigureDrawing`, said here by its shape: that module is of the interface).
 * @typedef {{plotType: string, pageData: Object[]|Object, options: Object}} PlotDrawing
 */

/**
 * A plot an owner resolved a read's target to. `stale`, `reasons`: whether
 * the result it draws is out of date, and why; `otherVersion`: what is said
 * of one another version of Cellucid computed (`app/compute/other-version.js`),
 * else null; `marks`: what one mark of the
 * plot stands for when the owner knows it before the values are read (a
 * diagnostic's), else null (the drawing's plot type says it); `colors`: the
 * categories it draws in the colors of their fields' legends; `numbers`:
 * the tool that reads the plot's numbers, which a refusal names; `file`:
 * the name its image and table files are written under (without
 * extension), as the person's buttons write them; `drawing(signal)`: the
 * plot's drawing, its values read where they must be (a diagnostic's), with
 * what it adds to `notes` and `of` once drawn and its table (a
 * diagnostic's; null when it has none).
 *
 * @typedef {{
 *   title: string,
 *   of: Record<string, unknown>,
 *   stale: boolean,
 *   reasons: string[],
 *   otherVersion: {words: string, reason: string}|null,
 *   notes: string[],
 *   marks: 'cells'|'groups'|null,
 *   colors: Array<{field: string, names: string[]}>,
 *   numbers: string,
 *   file: string,
 *   drawing: (signal: AbortSignal|null) => Promise<{
 *     drawing: PlotDrawing,
 *     notes?: string[],
 *     of?: Record<string, unknown>,
 *     table?: {columns: string[], rows: Array<Array<string|number|null>>}|null,
 *   }>,
 * }} PlotTarget
 */

/**
 * The resolver of an analysis's plot: the analysis, and its place (`in`).
 * @typedef {(params: {analysis: string, in?: 'panel'|number},
 *   options: {size: {width: number, height: number}, meta: object|null}) => Promise<PlotTarget>} AnalysisTargetResolver
 */

/**
 * The resolver of a computed result's diagnostic: the result, the diagnostic and what it picks.
 * @typedef {(params: {result: string, diagnostic?: string, pick?: Array<{key: string, value: string}>},
 *   options: {meta: object|null, type?: string}) => Promise<PlotTarget>} DiagnosticTargetResolver
 */

/**
 * @typedef {{
 *   draw: (drawing: PlotDrawing,
 *     options: {width: number, height: number, format: 'png'|'svg', signal: AbortSignal|null}) => Promise<Blob>,
 *   file: (drawing: PlotDrawing, options: {format: 'png'|'svg'|'pdf',
 *     size: import('../analysis/shared/plot-file-size.js').PlotFileSize, title: string, otherVersion: PlotTarget['otherVersion'],
 *     signal: AbortSignal|null}) => Promise<import('../analysis/shared/plot-file-size.js').PlotFile>,
 *   marksOf: (plotType: string) => Promise<'cells'|'groups'>,
 * }} PictureEngine
 */

/** The parameters of each target, and those of the other it takes none of. */
const ANALYSIS_ONLY = Object.freeze(['in']);
const RESULT_ONLY = Object.freeze(['diagnostic', 'pick']);

/**
 * The target a read names: exactly one of an analysis or a computed
 * result, each with only its own parameters. Refused, code `bad-target`,
 * saying what to give, otherwise.
 *
 * @param {Record<string, unknown>} params
 * @param {string} type - The action refusing
 * @returns {'analysis'|'result'}
 */
export function plotTargetKind(params, type) {
  const named = /** @type {const} */ (['analysis', 'result']).filter(key => params[key] !== undefined);
  if (named.length !== 1) {
    throw new ActionRefused(
      `${named.length === 0 ? 'Name the plot' : 'Name one plot'}: analysis (and in) for an analysis's plot, or result (and diagnostic, pick) for a computed result's diagnostic.`,
      { code: 'picture-one-plot', type },
    );
  }
  const [kind] = named;
  const stray = (kind === 'analysis' ? RESULT_ONLY : ANALYSIS_ONLY).filter(key => params[key] !== undefined);
  if (stray.length > 0) {
    throw new ActionRefused(
      kind === 'analysis'
        ? `${stray.join(' and ')} ${stray.length === 1 ? 'chooses' : 'choose'} a computed result's diagnostic; an analysis's plot is named by analysis and in.`
        : `in names where an analysis is; a computed result's diagnostic is named by result, diagnostic and pick.`,
      { code: 'picture-target-mixed', type },
    );
  }
  return kind;
}

/**
 * @param {{
 *   definition: {type: string, title: string},
 *   analysisTarget: () => AnalysisTargetResolver|null,
 *   diagnosticTarget: () => DiagnosticTargetResolver|null,
 *   pictures: PictureEngine,
 * }} owners - `definition`: the read's own (its refusals name it); `analysisTarget()`,
 *   `diagnosticTarget()`: the resolver of each kind of plot, null while its owner is not on the page
 * @returns {{picture: (params: object, ctx: {signal: AbortSignal|null, meta: object|null}) => Promise<object>}}
 */
export function createPictureReads({ definition, analysisTarget, diagnosticTarget, pictures }) {
  /**
   * @overload
   * @param {'analysis'} kind
   * @returns {AnalysisTargetResolver}
   */
  /**
   * @overload
   * @param {'result'} kind
   * @returns {DiagnosticTargetResolver}
   */
  /**
   * The owner a target kind is resolved by, or a refusal while it is not on the page.
   * @param {'analysis'|'result'} kind
   * @returns {AnalysisTargetResolver|DiagnosticTargetResolver}
   */
  function ownerOf(kind) {
    const owner = kind === 'analysis' ? analysisTarget() : diagnosticTarget();
    if (owner === null) {
      const { type } = definition;
      if (kind === 'analysis') throw new ActionRefused('The analyses are not loaded on this page yet.', { code: 'analyses-not-loaded', type });
      throw new ActionRefused('Compute is not on this page.', { code: 'compute-not-on-page', type });
    }
    return owner;
  }

  /** Refused before it is drawn: a plot of single cells while the dataset is set to names and summaries only. */
  function refuseCells(target, marks, meta) {
    if (meta?.summariesOnly === true && marks === 'cells') {
      throw new ActionRefused(cellPictureRefusal(definition, target.numbers), { code: 'picture-summaries-only', type: definition.type });
    }
  }

  async function picture(params, { signal = null, meta = null }) {
    const kind = plotTargetKind(params, definition.type);
    const { width, height } = params;
    const target = kind === 'analysis'
      ? await ownerOf(kind)({ analysis: params.analysis, ...(params.in === undefined ? {} : { in: params.in }) }, { size: { width, height }, meta })
      : await ownerOf(kind)({ result: params.result, ...(params.diagnostic === undefined ? {} : { diagnostic: params.diagnostic }), ...(params.pick === undefined ? {} : { pick: params.pick }) }, { meta });
    refuseCells(target, target.marks, meta);
    const drawn = await target.drawing(signal);
    const marks = target.marks ?? await pictures.marksOf(drawn.drawing.plotType);
    refuseCells(target, marks, meta);
    const blob = await pictures.draw(drawn.drawing, { width, height, format: 'png', signal });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const sides = pngSidesOf(bytes);
    if (sides === null) throw new Error('The plot\'s picture is not a PNG.');
    return {
      png: base64OfBytes(bytes),
      width: sides.width,
      height: sides.height,
      title: target.title,
      of: { ...target.of, ...(drawn.of ?? {}) },
      marks,
      notes: [`Drawn at ${formatCount(sides.width)} × ${formatCount(sides.height)} px.`, ...target.notes, ...(drawn.notes ?? [])],
      stale: target.stale,
    };
  }

  return { picture };
}
