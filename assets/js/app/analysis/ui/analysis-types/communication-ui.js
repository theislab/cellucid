/**
 * Communication: what a ligand-receptor result of Compute says, drawn.
 *
 * It runs nothing: the table it draws is Compute's (Ligand-receptor,
 * `compute/interaction-reads.js`), which it follows
 * (`base/computed-result-analysis.js`).
 *
 * What is drawn (`communication/communication-picture.js`): how many
 * interactions each two cell types have, as the dot plot's matrix; or the
 * strongest interactions of some types, as the plot of an enrichment. A
 * second result stands beside the first in either, as two rankings and never
 * as a test (`communication/communication-words.js`).
 *
 * @module analysis-types/communication-ui
 */

import { INTERACTIONS_METHOD, listedColumns, listedRow } from '../../../compute/interactions.js';
import { parseGeneText } from '../../../../data/gene-sets/gene-set-files.js';
import { fileTitle, termLines } from '../../../../data/library/library-words.js';
import { formatCount, formatCountOf, formatPValue } from '../../../../utils/format-units.js';
import { buttonClassName, createFactList, createInfoRow, createInfoTip } from '../../../ui/components/controls.js';
import { createResultTable, createTableNote } from '../../../ui/components/result-table.js';
import { arrow, filterOf, interactionsPicture, typesOf, typesPicture } from '../../communication/communication-picture.js';
import { interactionRows, interactionsCsvSteps, pairRows, pairsCsvSteps } from '../../communication/communication-table.js';
import { WHAT_IT_SAYS, listsOf, statisticsOf, wordsOf } from '../../communication/communication-words.js';
import { COMMUNICATION_OPTIONS } from '../../options/communication-options.js';
import '../../plots/types/dotplot.js';
import '../../plots/types/enrichment-plot.js';
import { finishStepsInSlices } from '../../shared/concurrency-utils.js';
import { ComputedResultUI } from './base/computed-result-analysis.js';

export class CommunicationUI extends ComputedResultUI {
  static DRAWS = Object.freeze({
    method: INTERACTIONS_METHOD, reads: 'interactions', noun: 'ligand-receptor result', keys: ['result', 'beside'],
    set: 'analysis_communication_set', orRead: 'read the interactions themselves (compute_interactions)',
  });

  constructor(options) {
    super(options);
    /** The genes of the mark pressed last, under the plot. @type {HTMLElement|null} */
    this._pressed = null;
  }

  _getTitle() {
    return 'Communication';
  }

  _getClassName() {
    return 'communication';
  }

  /** @override */
  _resultInfo() {
    return { tip: 'communication-result' };
  }

  /** What two sides are called: by the one group or page each was run on, where that tells them apart, else by their names. @private */
  _namesOf(reads) {
    const one = reads.flatMap(({ cells }) => (cells.length === 1 ? cells : []));
    return new Set(one).size === reads.length ? one : reads.map(read => read.result.slice(read.result.indexOf('/') + 1));
  }

  /** @override */
  _resultOf(reads, options) {
    const names = this._namesOf(reads);
    const sides = reads.map((read, at) => ({ name: names[at], table: read.table, shuffles: read.shuffles, read }));
    const genes = options.genes === null ? null : parseGeneText(options.genes);
    const filter = filterOf(options, genes === null || genes.length === 0 ? null : genes);
    const pairs = options.show === 'pairs';
    const types = this._listed(reads[0].field, typesOf(sides));
    const data = pairs ? typesPicture(sides, filter, types) : interactionsPicture(sides, filter, options, types);
    return {
      type: 'communication', plotType: pairs ? 'dotplot' : 'enrichment', data, options: {},
      shown: { sides, filter, options, of: pairs ? null : data.of },
      title: this._getTitle(), subtitle: names.join(' and '),
    };
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return COMMUNICATION_OPTIONS;
  }

  /** The cell types of the results drawn. @override */
  _groupsOfTable() {
    return { namesOf: row => this._reads().typesOf(row), ofField: true, noun: ['cell type', 'cell types'] };
  }

  // ===========================================================================
  // Result
  // ===========================================================================

  async _showResult(result, requestId) {
    this._pressed?.remove();
    this._pressed = null;
    const rendered = await this._showPreview(result, requestId);
    if (rendered !== null && this._isCurrentAnalysisRequest(requestId)) this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /** @override */
  _resultSay({ shown }) {
    return wordsOf(shown);
  }

  /** @override */
  _pressedMark({ plotType, data }, point) {
    if (plotType === 'dotplot') this._showPair(data.pairAt(point.x, point.y));
    else this._showGenes(data.marks[point.pointNumber] ?? null);
  }

  /** A pair of cell types pressed shows its interactions. @private */
  _showPair({ from, to }) {
    const only = type => ({ mode: 'subset', ids: [type] });
    this._setAsPressed({ show: 'interactions', from: only(from), to: only(to) });
  }

  /** The genes of a mark pressed, under the plot, each a button that colors the cells by it. @private */
  _showGenes(mark) {
    this._pressed?.remove();
    this._pressed = null;
    if (mark === null || this._resultContainer === null) return;
    const { table } = this._lastResult.shown.sides[mark.side];
    const row = document.createElement('div');
    row.className = 'interaction-genes';
    const words = document.createElement('span');
    words.textContent = 'Color by';
    const genes = this._geneButtons(table, mark.row);
    for (const gene of genes) gene.className = buttonClassName('quiet');
    row.append(words, ...genes);
    this._pressed = row;
    this._resultContainer.querySelector('.analysis-preview-container')?.after(row);
  }

  /** The gene that stands for the ligand and the one for the receptor, each a button. @private */
  _geneButtons({ ligandGene, receptorGene }, row) {
    return [ligandGene, receptorGene].map(({ codes, texts }) => this._createGeneButton(texts[codes[row]]));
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
    const { said, table } = shown.of === null ? this._pairsTable(shown) : this._interactionsTable(shown);
    container.replaceChildren(createInfoRow(createTableNote(said), createInfoTip({ tip: 'communication-table', label: 'About these numbers' })), table.element);
  }

  /** The pairs of cell types with their counts, the most first. @private */
  _pairsTable(shown) {
    const { sides } = shown;
    const rows = pairRows(shown);
    return {
      said: formatCountOf(rows.length, 'pair of cell types', 'pairs of cell types'),
      table: createResultTable({
        label: 'Pairs of cell types',
        columns: [
          {
            key: 'pair', title: 'Sender → receiver', words: ({ source, target }) => arrow(source, target),
            cell: ({ source, target }) => {
              const button = document.createElement('button');
              button.type = 'button';
              button.className = 'analysis-gene-link';
              button.textContent = arrow(source, target);
              button.title = 'Show their interactions';
              button.addEventListener('click', () => this._showPair({ from: source, to: target }));
              return button;
            },
          },
          ...(sides.length === 1 ? [] : [{ key: 'result', title: 'Result', words: ({ side }) => sides[side].name }]),
          { key: 'interactions', title: 'Interactions', number: ({ interactions }) => interactions, text: formatCount },
        ],
        rows,
        empty: 'No pair of cell types has an interaction that passes.',
      }),
    };
  }

  /** The interactions that pass, the strongest first. @private */
  _interactionsTable(shown) {
    const { sides } = shown;
    const rows = interactionRows(shown);
    const tableOf = ({ side }) => sides[side].table;
    const number = name => at => tableOf(at).numbers[name][at.row];
    const partner = (key, title) => {
      const words = at => tableOf(at)[key].texts[tableOf(at)[key].codes[at.row]];
      return {
        key, title, words,
        cell: at => {
          const [gene] = this._geneButtons(tableOf(at), at.row).slice(key === 'ligand' ? 0 : 1);
          // A complex is colored by the gene that stands for it.
          gene.textContent = words(at);
          return gene;
        },
      };
    };
    return {
      said: formatCountOf(rows.length, 'interaction'),
      table: createResultTable({
        label: 'Interactions',
        columns: [
          { key: 'pair', title: 'Sender → receiver', words: at => { const { types, source, target } = tableOf(at); return arrow(types[source[at.row]], types[target[at.row]]); } },
          ...(sides.length === 1 ? [] : [{ key: 'result', title: 'Result', words: ({ side }) => sides[side].name }]),
          partner('ligand', 'Ligand'),
          partner('receptor', 'Receptor'),
          { key: 'magnitude', title: 'Magnitude', hint: 'Magnitude rank: how strongly the pair is expressed; small is strong', number: number('magnitude_rank'), ascending: true },
          { key: 'specificity', title: 'Specificity', hint: 'Specificity rank: how particular the pair is to its two types; small is strong', number: number('specificity_rank'), ascending: true },
          { key: 'mean', title: 'Mean', hint: 'Mean of the ligand in the sender and the receptor in the receiver', number: number('lr_means') },
          ...(sides.some(({ table }) => table.shuffled) ? [{
            key: 'p', title: 'p', hint: 'CellPhoneDB p: the share of shuffles of the cell types with a mean as high; no test across donors', ascending: true,
            number: at => (tableOf(at).shuffled ? number('cellphone_pvals')(at) : NaN),
            // No shuffle had a mean as high: the p-value is under what they can tell apart.
            text: (p, { side }) => (p === 0 ? `< ${formatPValue(1 / sides[side].shuffles)}` : formatPValue(p)),
          }] : []),
        ],
        rows,
        empty: 'No interaction passes.',
      }),
    };
  }

  // ===========================================================================
  // Table, agents
  // ===========================================================================

  /** What is shown as a file: the pairs of cell types with their counts, or every interaction that passes with LIANA's columns. @override */
  async tableFile() {
    const shown = this._lastResult?.shown ?? null;
    if (shown === null) return null;
    const other = this.otherVersion();
    const credit = [
      `Communication, ${shown.sides.map(({ read }) => `${read.result} (${fileTitle(read.list)})`).join(' and ')}`,
      ...listsOf(shown).flatMap(termLines), WHAT_IT_SAYS,
      ...(other === null ? [] : [`${other.words}.`]),
    ];
    if (shown.of === null) return { name: this._fileNameOf(this._lastResult, 'pairs of types'), csv: await finishStepsInSlices(pairsCsvSteps(shown, credit)) };
    const rows = this._rows();
    const whole = await Promise.all(shown.sides.map(({ read }) => this._reads().whole(rows.find(row => row.result === read.result).id)));
    return { name: this._fileNameOf(this._lastResult, 'interactions'), csv: await finishStepsInSlices(interactionsCsvSteps(shown, whole, credit)) };
  }

  /** @override */
  _resultTable({ shown }, top) {
    const { sides, options } = shown;
    const several = sides.length > 1;
    const about = {
      read_from: sides.map(({ read }) => read.result).join(' and '), library: listsOf(shown).map(fileTitle),
      cell_types: [...new Set(sides.map(({ read }) => read.field))].join(' and '), notes: wordsOf(shown).facts.filter(({ label, tone }) => tone === undefined && label !== 'Read from' && label !== 'List').map(({ value }) => value),
    };
    if (shown.of === null) {
      const rows = pairRows(shown);
      return {
        columns: [...(several ? ['result'] : []), 'source', 'target', 'interactions'], total: rows.length,
        rows: rows.slice(0, top).map(({ side, source, target, interactions }) => [...(several ? [sides[side].name] : []), source, target, interactions]),
        about: { ...about, rows: 'each sender and receiver with how many of their interactions pass, the most first' },
      };
    }
    const rows = interactionRows(shown);
    // The columns of the one that has the most: a run with shuffles has a p.
    const columns = listedColumns((sides.find(({ table }) => table.shuffled) ?? sides[0]).table);
    return {
      columns: [...(several ? ['result'] : []), ...columns], total: rows.length,
      rows: rows.slice(0, top).map(({ side, row }) => [...(several ? [sides[side].name] : []), ...listedRow(sides[side].table, row, columns)]),
      about: { ...about, rows: `the interactions that pass, the strongest by ${options.rankBy} first${several ? ', of the two results in turn' : ''}` },
    };
  }

}

/**
 * @param {Object} options
 * @returns {CommunicationUI}
 */
export function createCommunicationUI(options) {
  const ui = new CommunicationUI(options);
  ui.init(options.container);
  return ui;
}
