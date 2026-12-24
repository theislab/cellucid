/**
 * Genome heatmap: what a copy number result of Compute says, drawn along the
 * genome.
 *
 * It runs nothing: the table it draws is Compute's (Copy number,
 * `compute/copy-number-reads.js`), which it follows
 * (`base/computed-result-analysis.js`). A square pressed, or an arm of its
 * table, colors the cells by their own mean on that arm, so a gain seen in a
 * group is found on the map, in the cells that have it.
 *
 * @module analysis-types/genome-heatmap-ui
 */

import { COPY_NUMBER_METHOD } from '../../../compute/genome-table.js';
import { obsmColumnKey } from '../../../../data/obsm-column-fields.js';
import { fileTitle, termLines } from '../../../../data/library/library-words.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { dispatchFromControl } from '../../../actions/control-dispatch.js';
import { createFactList, createInfoRow, createInfoTip } from '../../../ui/components/controls.js';
import { createResultTable, createTableNote } from '../../../ui/components/result-table.js';
import { armsByField } from '../../copy-number/arms-by-field.js';
import { armRows, windowsCsvSteps } from '../../copy-number/genome-arms.js';
import { armAt, genomePicture } from '../../copy-number/genome-picture.js';
import { WHAT_IT_SAYS, changeText, statisticsOf, wordsOf } from '../../copy-number/genome-words.js';
import { GENOME_HEATMAP_OPTIONS } from '../../options/genome-heatmap-options.js';
import { squareAt } from '../../plots/types/genome-heatmap.js';
import { finishStepsInSlices } from '../../shared/concurrency-utils.js';
import { categoryOptionId } from '../../shared/run-cells.js';
import { ComputedResultUI, choicesOf } from './base/computed-result-analysis.js';

export class GenomeHeatmapUI extends ComputedResultUI {
  static DRAWS = Object.freeze({ method: COPY_NUMBER_METHOD, reads: 'copyNumber', noun: 'copy number result', keys: Object.freeze(['result']), set: 'analysis_genome_heatmap_set' });

  _getTitle() {
    return 'Genome heatmap';
  }

  _getClassName() {
    return 'genome-heatmap';
  }

  /** @override */
  _resultInfo() {
    return { tip: 'genome-heatmap-result' };
  }

  /** @override */
  async _resultOf([read], options, asked) {
    const { field, table } = await this._rowsBy(read, options, asked);
    const picture = genomePicture({ table, field, normal: read.normal, listed: this.dataLayer.placesOf(field, table.groups) }, options);
    return {
      type: 'genome-heatmap', plotType: 'genome-heatmap', data: picture, options: {},
      shown: { sides: [{ name: read.result, read }], read, field, table, picture, options },
      title: this._getTitle(), subtitle: read.result,
    };
  }

  /** The table drawn and the field of its rows: the result's own, or its arms in the groups of the field asked for. @private */
  async _rowsBy(read, { by }, { signal }) {
    if (by === '' || by === read.field) return { field: read.field, table: read.table };
    const { codes, categories } = await this.dataLayer.ensureObsFieldLoaded(by, { signal });
    const valuesOf = async arm => (await this.dataLayer.ensureObsFieldLoaded(obsmColumnKey(read.arms, arm), { signal })).values;
    return { field: by, table: await armsByField(read.table, { codes, categories: categories.map(categoryOptionId) }, valuesOf, { signal }) };
  }

  _getOptionsSchema() {
    return GENOME_HEATMAP_OPTIONS;
  }

  /** @override */
  _getOptionsContext() {
    const context = super._getOptionsContext();
    return {
      ...context,
      ranBy: this._lastResult?.shown.read.field ?? null,
      categoricalFields: this.dataLayer.getAvailableVariables('categorical_obs').map(({ key }) => ({ key })),
      groupsFor: (entry, record) => {
        if (this._groupsOfTable(entry, record) !== null) return context.groupsFor(entry, record);
        // Of another field, those of what is drawn: known once it is.
        const shown = this._lastResult?.shown ?? null;
        return shown?.options.by === record.by ? choicesOf(this._listed(record.by, shown.table.groups)) : [];
      },
    };
  }

  /** The chromosomes, or the groups of the run; of another field, that field's own. @override */
  _groupsOfTable({ key }, { by }) {
    if (key === 'chromosomes') return { namesOf: row => this._reads().chromosomesOf(row), ofField: false, noun: ['chromosome', 'chromosomes'] };
    return by === '' ? { namesOf: row => this._reads().groupsOf(row), ofField: true, noun: ['group', 'groups'] } : null;
  }

  /** The groups are of the field drawn. @override */
  groupsShown() {
    const { fields, pages } = super.groupsShown();
    const shown = this._lastResult?.shown ?? null;
    return { fields: shown === null ? fields : [shown.field], pages };
  }

  // ===========================================================================
  // Result
  // ===========================================================================

  /** Its rows are the groups of a field: by another, the plot shows something else. @override */
  _isOfSame(shown, result) {
    return super._isOfSame(shown, result) && shown.shown.field === result.shown.field;
  }

  async _showResult(result, requestId) {
    const rendered = await this._showPreview(result, requestId);
    if (rendered !== null && this._isCurrentAnalysisRequest(requestId)) this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /** @override */
  _resultSay({ shown }) {
    return wordsOf(shown);
  }

  /** @override */
  _pressedMark({ data }, point, plot) {
    const square = squareAt(data, point);
    if (square !== null) this._colorByArm(data.table.arms[armAt(data, square.column)].name, plot);
  }

  /** Color the cells by their mean on an arm: a name of the table pressed, or the plot. @private */
  _colorByArm(arm, pressed) {
    const { read } = this._lastResult.shown;
    void this._plotPanel.colorMap(pressed, arm, how => dispatchFromControl('color.by', { field: { source: 'obs', key: obsmColumnKey(read.arms, arm) } }, { failure: `The cells could not be colored by ${arm}`, category: 'analysis', ...how }));
  }

  // ===========================================================================
  // The expanded view
  // ===========================================================================

  _renderModalStats(container) {
    const shown = this._viewedResult()?.shown ?? null;
    container.replaceChildren(...(shown === null ? [] : [createFactList(statisticsOf(shown))]));
  }

  _renderModalAnnotations(container) {
    const shown = this._viewedResult()?.shown ?? null;
    if (shown === null) {
      container.replaceChildren();
      return;
    }
    const rows = armRows(shown);
    const table = createResultTable({
      label: 'Chromosome arms',
      columns: [
        { key: 'group', title: 'Group', words: ({ group }) => group },
        {
          key: 'arm', title: 'Arm', words: ({ arm }) => arm,
          cell: ({ arm }) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'analysis-gene-link';
            button.textContent = arm;
            button.title = `Color cells by ${arm}`;
            button.addEventListener('click', () => this._colorByArm(arm, button));
            return button;
          },
        },
        { key: 'change', title: 'Change', hint: 'Mean change from the normal cells over the arm\'s windows, a natural log fold change: above 0 a gain, below 0 a loss', number: ({ mean }) => mean, text: changeText },
        { key: 'windows', title: 'Windows', number: ({ windows }) => windows, text: formatCount },
      ],
      rows,
      empty: 'No chromosome arm is shown.',
    });
    container.replaceChildren(createInfoRow(createTableNote(formatCountOf(rows.length, 'arm of a group', 'arms of the groups')), createInfoTip({ tip: 'genome-heatmap-table', label: 'About these numbers' })), table.element);
  }

  // ===========================================================================
  // Table, agents
  // ===========================================================================

  /** Every window of the groups shown, with the columns the result keeps. @override */
  async tableFile() {
    const shown = this._lastResult?.shown ?? null;
    if (shown === null) return null;
    const { read } = shown;
    const other = this.otherVersion();
    const credit = [
      `Genome heatmap, ${read.result} (${fileTitle(read.record.positions)})`,
      ...termLines(read.record.positions), WHAT_IT_SAYS,
      ...(other === null ? [] : [`${other.words}.`]),
    ];
    return { name: this._fileNameOf(this._lastResult), csv: await finishStepsInSlices(windowsCsvSteps(shown, credit)) };
  }

  /** @override */
  _resultTable({ shown }, top) {
    const rows = armRows(shown);
    const { read } = shown;
    return {
      columns: ['group', 'arm', 'mean', 'windows', 'normal'], total: rows.length,
      rows: rows.slice(0, top).map(({ group, arm, mean, windows, normal }) => [group, arm, mean, windows, normal]),
      about: {
        read_from: read.result, library: [fileTitle(read.record.positions)],
        notes: wordsOf(shown).facts.filter(({ label, tone }) => tone === undefined && label !== 'Read from' && label !== 'Gene positions').map(({ value }) => value),
        rows: `each group's mean change from the normal cells on each chromosome arm (natural log fold change), the furthest from 0 first; a cell's own is the column ${obsmColumnKey(read.arms, '<arm>')} to color by`,
      },
    };
  }
}

/**
 * @param {Object} options
 * @returns {GenomeHeatmapUI}
 */
export function createGenomeHeatmapUI(options) {
  const ui = new GenomeHeatmapUI(options);
  ui.init(options.container);
  return ui;
}
