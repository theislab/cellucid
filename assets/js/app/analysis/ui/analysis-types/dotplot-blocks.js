/**
 * @fileoverview The modalities a dot plot draws beside each other, in words
 * and colors: genes first, then surface proteins, each a block that is headed
 * by its modality's name, colored by a scale of its own in its own unit and
 * counted above a cutoff of its own (`operations/dotplot-summary.js`
 * `cutoffOf`).
 *
 * A count of a gene and a count of a protein are of different molecules, read
 * differently, so no color and no share is compared across them: the color
 * bars name their modality, the key of sizes says what each counts, and so do
 * the hover texts, the table and the methods sentence. Proteins alone are
 * said as they are beside genes. A plot of the mapped genes alone names no
 * modality. Numeric fields come last and share the color scale of the first
 * block (all rows of one scale have one unit, or are scaled each).
 *
 * @module analysis-types/dotplot-blocks
 */

import { DSB_POSITIVE, scaleDrawnOf } from '../../operations/dotplot-summary.js';
import { modalityOfMatrix, nounOf } from '../../data/named-gene.js';
import { countsAntibodies } from '../../../../data/modality-roles.js';
import { columnNameWithin } from '../../../../data/anndata/element-slots.js';
import { geneValueLabel, transformUnits } from '../../../../data/expression-words.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../../utils/format-units.js';
import { upperFirst } from '../../../../utils/text-case.js';

/**
 * One modality's genes of a dot plot, as its summary keeps it.
 *
 * @typedef {Object} DotplotBlock
 * @property {string|null} modality - Null for a dataset of one feature space
 * @property {string} matrix - What its genes were read from, as the data layer takes it ("Expression matrix", or `named-gene.js` `matrixOfModality`)
 * @property {string} matrixLabel - That, as the page names it
 * @property {boolean} corrected - Whether that holds counts without their ambient RNA
 * @property {boolean} counts - Whether that holds counts
 * @property {import('../../../../data/expression-transform.js').ValuesRecord|null} values - What the values were computed as
 * @property {number} cutoff - A cell above it is counted in a dot's size
 * @property {number} start - Its first gene in the summary's `genes`
 * @property {number} end - The place after its last
 *
 * @typedef {{blocks: ReadonlyArray<DotplotBlock>, genes: string[], fields: string[], cutoff: number}} Plotted - What of a summary its words are made from
 */

/**
 * What is plotted, in words: "8 genes", "8 genes · 2 proteins · 3 fields".
 *
 * @param {ReadonlyArray<{modality: string|null, count: number}>} blocks - The genes of each modality
 * @param {number} fields
 * @param {string} [apart]
 */
export function plottedWords(blocks, fields, apart = ' · ') {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { modality, count } of blocks) counts.set(nounOf(modality), (counts.get(nounOf(modality)) ?? 0) + count);
  if (fields > 0) counts.set('field', fields);
  return [...counts].filter(([, count]) => count > 0).map(([noun, count]) => formatCountOf(count, noun)).join(apart);
}

/** What the genes of a block are called at the head of a row: "Genes", "Proteins". @param {DotplotBlock} block */
export const blockNoun = ({ modality }) => upperFirst(countNoun(2, nounOf(modality)));

/** The genes of each block of a summary that `kept` holds of (by their place), as `plottedWords` takes them. */
export const blockCounts = ({ blocks }, kept = () => true) => blocks.map(({ modality, start, end }) => ({
  modality, count: Array.from({ length: end - start }, (_, at) => start + at).filter(kept).length,
}));

/** Whether the plot says of each name which modality it is of: of several, of proteins, or of one that is not mapped. @param {{blocks: ReadonlyArray<DotplotBlock>}} summary */
export const saysModalities = ({ blocks }) => blocks.length > 1 || blocks.some(({ modality, matrix }) => countsAntibodies(modality) || modalityOfMatrix(matrix) !== null);

/** Whether a block's cells are counted above their own mean protein: the centered log ratio is ln 2 where a count is the mean it is divided by. */
const aboveOwnMean = ({ modality, values, cutoff }) => countsAntibodies(modality) && values?.target?.rule === 'clr' && cutoff === Math.LN2;
/** Whether a block's cells are counted above the threshold of the paper of dsb. @param {{modality: string|null, values: {target?: {rule?: string}|null}|null, cutoff: number}} block */
export const aboveDsbThreshold = ({ modality, values, cutoff }) => countsAntibodies(modality) && values?.target?.rule === 'dsb' && cutoff === DSB_POSITIVE;

/** A cutoff as it is read: "0.69" for ln 2, else as it was typed. */
const cutoffText = cutoff => (cutoff === Math.LN2 ? formatSignificant(cutoff, 2) : String(cutoff));

/** Which cells of a group a dot of this block counts. @param {DotplotBlock} block @param {Plotted} summary */
function countedIn(block, summary) {
  if (aboveOwnMean(block)) return `above their own mean ${nounOf(block.modality)}`;
  const asGenes = !countsAntibodies(block.modality) && summary.fields.length === 0 && (block.cutoff === 0 || !saysModalities(summary));
  return asGenes ? 'expressing' : `above ${cutoffText(block.cutoff)}`;
}

/** The title of the key of sizes: which cells a dot counts, of each modality where they differ. @param {ReadonlyArray<{modality: string|null, fields: boolean, counted: string}>} parts */
function sizeLabelOf(parts) {
  /** @type {Map<string, string[]>} */
  const named = new Map();
  for (const { modality, fields, counted } of parts) named.set(counted, [...(named.get(counted) ?? []), fields ? 'fields' : modality ?? 'genes']);
  if (named.size === 1) return `Fraction of cells ${parts[0].counted}`;
  return `Fraction of cells: ${[...named].map(([counted, names]) => `${names.join(' and ')} ${counted}`).join(', ')}`;
}

/**
 * What the colors of one scale are: its color bar's title, with the units of
 * the values where every row has them.
 *
 * @param {DotplotBlock|null} block - Null where only fields are drawn
 * @param {Plotted} summary
 * @param {{scale: 'none'|'var'|'z', onlyExpressing: boolean, withFields: boolean}} how - `withFields`: whether the fields share the scale
 */
function colorLabelOf(block, summary, { scale, onlyExpressing, withFields }) {
  const said = saysModalities(summary);
  if (block !== null && !said && !withFields) {
    return geneValueLabel({
      none: onlyExpressing ? 'Mean in expressing cells' : 'Mean expression',
      var: 'Mean, scaled per gene',
      z: 'Mean, z per gene',
    }[scale], block.values);
  }
  const ofFields = `above ${cutoffText(summary.cutoff)}`;
  const ofBlock = block === null ? ofFields : countedIn(block, summary);
  const each = [...(block === null ? [] : [nounOf(block.modality)]), ...(withFields ? ['field'] : [])].join(' and ');
  const mean = summary.blocks.length > 1 ? `Mean of ${block.modality}${withFields ? ' and the fields' : ''}` : 'Mean';
  const label = {
    none: !onlyExpressing ? mean
      : withFields && ofFields !== ofBlock ? `${mean} in the cells counted`
        : ofBlock === 'expressing' ? `${mean} in expressing cells` : `${mean} in cells ${ofBlock}`,
    var: `${mean}, scaled per ${each}`,
    z: `${mean}, z per ${each}`,
  }[scale];
  return block === null || withFields ? label : geneValueLabel(label, block.values);
}

/**
 * How the plot tells its modalities apart (`plots/types/dotplot.js`
 * `DotplotPart`, `DotplotScale`): the names drawn, the parts they stand in,
 * what is written over them, the scales that color them and what a dot counts.
 *
 * @param {Plotted & {geneSets: ReadonlyArray<{name: string, start: number, end: number}>, fieldMatrix: string|null}} summary
 * @param {{scale: 'auto'|'none'|'var'|'z', meanOnlyExpressing: boolean, colorMap: string, proteinColorMap: string}} display
 * @param {string[]} fieldNames - The fields' names on the plot
 */
export function blocksDrawn(summary, display, fieldNames) {
  const { blocks, genes, geneSets, fields, fieldMatrix } = summary;
  const said = saysModalities(summary);
  const several = new Set(geneSets.map(({ name }) => name)).size > 1;
  const blockAt = gene => blocks.find(({ end }) => gene < end);
  const parts = [
    ...blocks.map((block, scale) => ({
      modality: said ? block.modality : null, fields: false, start: block.start, end: block.end, scale,
      counted: countedIn(block, summary), cutoff: block.cutoff, values: block.values === null ? '' : transformUnits(block.values) ?? '',
    })),
    // The fields share the first block's scale, or have one of their own.
    ...(fields.length === 0 ? [] : [{ modality: null, fields: true, start: genes.length, end: genes.length + fields.length, scale: 0, counted: `above ${cutoffText(summary.cutoff)}`, cutoff: summary.cutoff, values: '' }]),
  ];
  const scales = (blocks.length === 0 ? [null] : blocks).map((block, at) => {
    const withFields = at === 0 && fields.length > 0;
    return {
      label: colorLabelOf(block, summary, { scale: scaleDrawnOf(summary, display, at), onlyExpressing: display.meanOnlyExpressing, withFields }),
      map: block !== null && countsAntibodies(block.modality) ? display.proteinColorMap : display.colorMap,
    };
  });
  return {
    genes: [...genes.map((gene, at) => { const { modality, matrix } = blockAt(at); return modalityOfMatrix(matrix) === null ? gene : columnNameWithin(gene, modality) ?? gene; }), ...fieldNames],
    keys: [...genes, ...fields],
    parts, scales,
    sizeLabel: sizeLabelOf(parts),
    geneSets: [
      ...geneSets.map(({ name, start, end }) => ({ name: !said ? name : several ? `${blockAt(start).modality} · ${name}` : blockAt(start).modality, set: name, start, end })),
      ...(fields.length === 0 ? [] : [{ name: fieldMatrix ?? (genes.length > 0 ? 'Fields' : ''), set: '', start: genes.length, end: genes.length + fields.length }]),
    ],
  };
}

/** Where a person changes a cutoff of proteins, as a sentence ends with it. */
const CHANGED_AT = 'Protein above, under More options, changes it.';

/**
 * What a result says behind its (i) of the cells a protein's dot counts: the
 * number, and why that one.
 *
 * @param {{blocks: ReadonlyArray<DotplotBlock>}} summary
 * @returns {Array<{label: string, value: string}>}
 */
export const cutoffFacts = ({ blocks }) => blocks.filter(({ modality }) => countsAntibodies(modality)).map(block => {
  const { modality, cutoff, values } = block;
  const noun = nounOf(modality);
  const of = `A dot of ${modality} is as large as the share of the group's cells`;
  const why = aboveOwnMean(block)
    ? `${of} above their own mean ${noun}: whose CLR of the ${noun} is above ${cutoffText(cutoff)} (ln 2), as it is where a count is above the geometric mean of 1 + count over the cell's ${countNoun(2, noun)}. CLR is taken within each cell.`
    : aboveDsbThreshold(block)
      ? `${of} whose dsb value of the ${noun} is above ${cutoffText(cutoff)}: 3.5 standard deviations above ambient noise, the threshold its authors take (Mulè, Martins & Tsang 2022).`
      : values === null && cutoff === 0
        ? `${of} with a value of the ${noun} above 0. The file's values are drawn as stored, and say no threshold of their own.`
        : `${of} with a value of the ${noun} above ${cutoffText(cutoff)}.`;
  return { label: `Cells counted, ${modality}`, value: `${why} ${CHANGED_AT}` };
});

/** A block's cutoff as the methods sentence and the statistics say it: "above 0.69 (ln 2: each cell's mean protein)". @param {DotplotBlock} block */
export const cutoffWords = block => `above ${cutoffText(block.cutoff)}${aboveOwnMean(block) ? ` (ln 2: each cell's mean ${nounOf(block.modality)})`
  : aboveDsbThreshold(block) ? ' (standard deviations above ambient noise)' : ''}`;
