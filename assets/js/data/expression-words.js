/**
 * @fileoverview The expression transform in words: what values are called,
 * their units and formula, where the cells' totals came from, and what a
 * result says of the values it computed from. The setting itself, its keys and
 * records are `expression-transform.js`.
 *
 * Words only: no value depends on them, so the code fingerprints of what is
 * computed from gene values leave this module out
 * (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module data/expression-words
 */

import { formatCount, formatCountOf } from '../utils/format-units.js';
import { ContractError } from '../utils/errors.js';
import { isRawValues, keyParts } from './expression-transform.js';

/** What values as stored are called where the matrix holds counts. */
const RAW_COUNTS = 'raw counts';

/** The key a result keeps for values as stored of samples that hold other kinds of them (`transformKeyWords`). */
export const MIXED_VALUES_KEY = 'raw-mixed';

/** What each kind of values is called (`anndata/probe.js` `ValuesKind`). */
const VALUES_HELD = Object.freeze({ counts: 'counts', log1p: 'log1p values', scaled: 'scaled values', other: 'values that are not counts' });

const samplesOf = names => (names.length > 2 ? formatCountOf(names.length, 'sample') : names.join(' and '));

/**
 * What the samples of one matrix hold, where that is not of one kind:
 * "control holds counts, treated log1p values"; more than two samples of a
 * kind by how many they are.
 *
 * @param {import('./anndata/probe.js').MixedValues} mixed
 */
export function valuesHeldWords(mixed) {
  const said = mixed.map(({ samples, holds }) => ({ of: samplesOf(samples), one: samples.length === 1, holds: VALUES_HELD[holds] }));
  return said.map(({ of, one, holds }, i) => `${of} ${i === 0 || one !== said[0].one ? `${one ? 'holds' : 'hold'} ` : ''}${holds}`).join(', ');
}

/** The same on a line of its own: "counts in control, log1p in treated". */
export function valuesHeldInBrief(mixed) {
  return mixed.map(({ samples, holds }) => `${holds === 'other' ? 'other values' : holds} in ${samplesOf(samples)}`).join(', ');
}

/**
 * Where the cells' totals came from: an obs field and the genes it is over
 * where the file says, or the sum over a matrix; and the fields named like
 * them that were not taken.
 *
 * @param {{field: string|null, over: 'all genes'|'source panel'|'stored genes'|null, genes: number, matrixLabel: string, clr?: boolean,
 *   refused?: ReadonlyArray<import('./library-sizes.js').RefusedTotals>}} totals -
 *   `field` null: summed over the `genes` of `matrixLabel`; `clr`: what a
 *   cell's centered log ratio divides its proteins by
 */
export function totalsWords({ field, over, genes, matrixLabel, clr = false, refused = [] }) {
  if (clr) return `the mean of ln(1 + x) over its ${formatCountOf(genes, 'protein')} of ${matrixLabel}`;
  const from = field === null ? `the sum of its ${formatCountOf(genes, 'gene')} of ${matrixLabel}` : over === null ? `obs['${field}']` : `obs['${field}'] (over ${over})`;
  return refused.length === 0 ? from : `${from} (${refusedTotalsWords(refused)})`;
}

/**
 * Why the obs fields named like the cells' totals were not taken for them
 * (`anndata/reader/named-totals.js`), each in a clause; empty for none.
 *
 * @param {ReadonlyArray<import('./library-sizes.js').RefusedTotals>} refused
 */
export function refusedTotalsWords(refused) {
  return refused.map(({ key, why, cells, of }) => (why === 'missing'
    ? `obs['${key}'] holds no total for ${formatCountOf(cells, 'cell')}`
    : `obs['${key}'] holds less than the genes of ${formatCount(cells)} of the ${formatCountOf(of, 'cell')} looked at`)).join('; ');
}

/**
 * A target's total as a person reads it, exactly the number used: grouped
 * thousands and every decimal it has ("10,000", "2,471.5").
 *
 * @param {number} sum
 */
export function targetSumWords(sum) {
  const text = String(sum);
  if (!Number.isFinite(sum) || sum < 0 || text.includes('e')) return text;
  const dot = text.indexOf('.');
  return dot < 0 ? formatCount(sum) : `${formatCount(Number(text.slice(0, dot)))}${text.slice(dot)}`;
}

/** The values proteins are set to be in (`expression-transform.js` `PROTEIN_VALUES`), as a control and a history line name them. */
export const PROTEIN_WORDS = Object.freeze({ raw: 'raw counts', clr: 'CLR', dsb: 'DSB' });

/** Whether values are a centered log ratio of proteins: a transform's, or a record's, by its target. */
const isClr = values => values.target?.rule === 'clr';

/** Whether values are proteins normalized by dsb, as their matrix holds them. */
const isDsb = values => values.target?.rule === 'dsb';

/**
 * The words of the values `{normalize, log1p, median, clr, dsb}` give (`transformWords`, `transformKeyWords`);
 * `withheld`: a median without its sum ("Normalized to the median · log1p").
 */
function valuesWords({ normalize, log1p, median, clr = false, dsb = false }, withheld = false) {
  if (clr) return 'CLR';
  if (dsb) return 'DSB';
  if (!normalize) return log1p ? 'log1p' : 'Raw values';
  const scaled = median === null ? 'Normalized' : `Normalized to the median${withheld ? '' : ` (${targetSumWords(median)})`}`;
  return log1p ? `${scaled} · log1p` : scaled;
}

/**
 * A transform in a person's words: "Raw values", "Normalized", "log1p",
 * "Normalized · log1p", "Normalized to the median (2,471.5) · log1p"; "CLR"
 * for the centered log ratio of proteins and "DSB" for those of dsb.
 */
export function transformWords(transform) {
  const median = transform.normalize && transform.target.rule === 'median' ? transform.target.sum : null;
  return valuesWords({ normalize: transform.normalize, log1p: transform.log1p, median, clr: isClr(transform), dsb: isDsb(transform) });
}

/**
 * A transform in the fewest words: `transformWords` without the target
 * ("Normalized · log1p" for either target), of a known length, for a status
 * line that fits the narrowest panel; the target is said in its detail.
 */
export function transformShortWords(transform) {
  return valuesWords({ normalize: transform.normalize, log1p: transform.log1p, median: null, clr: isClr(transform), dsb: isDsb(transform) });
}

/**
 * The words of the values a key (`transformKey`) names, as `transformWords`
 * says them; null for text that is not a key (what a result's provenance
 * keeps of its values is a key, `result-provenance.js`). `withheld`: said
 * for an agent while the dataset is set to names and summaries only, a
 * median without its sum (one cell's total, `app/agent/bridge/data-guard.js`).
 *
 * @param {unknown} key
 * @param {{withheld?: boolean}} [options]
 * @returns {string|null}
 */
export function transformKeyWords(key, { withheld = false } = {}) {
  if (key === MIXED_VALUES_KEY) return 'Raw values, not of one kind';
  const parts = keyParts(key);
  return parts === null ? null : valuesWords(parts, withheld);
}

/**
 * The units a legend or an axis names values in: `norm.`, `log1p`,
 * `log1p(norm.)`, `CLR`, `DSB`; null for the values as stored.
 */
export function transformUnits(transform) {
  if (isClr(transform)) return 'CLR';
  if (isDsb(transform)) return 'DSB';
  if (transform.normalize) return transform.log1p ? 'log1p(norm.)' : 'norm.';
  return transform.log1p ? 'log1p' : null;
}

/**
 * The one name of a gene's values wherever they are shown, plotted or
 * exported: `label` with the units of the values it names when they are not
 * as stored ("Ins1 · log1p(norm.)", "Mean expression · norm."), else `label`
 * itself. `values` are what the values are in: a transform
 * (`{normalize, log1p}`, the setting shown), a result's record
 * (`valuesRecord`: what the run computed from, so a result keeps its own
 * units whatever the setting is now), or null (as stored: an obs field, a
 * gene made in the app, a matrix the transform does not apply to). `counts`:
 * values as stored that are the counts the matrix holds are named so
 * ("Ins1 · raw counts"), since a count is not yet an expression level.
 *
 * Every label of gene values goes through here (the legend, the figure
 * legend, the cell card, Detailed, Correlation, the dot plot, the marker
 * heatmap, the CSV files): `tests/gene-value-labels-contract.test.mjs`.
 *
 * @param {string} label - A gene's name, or what a value of genes is ("Mean expression")
 * @param {{normalize: boolean, log1p: boolean, target?: {rule?: string}|null}|null} values
 * @param {{counts?: boolean}} [stored] - Whether values as stored are counts
 * @returns {string}
 */
export function geneValueLabel(label, values, { counts = false } = {}) {
  if (typeof label !== 'string' || label.length === 0) throw new ContractError('gene-value-label-values', 'A gene value label names its values');
  const asStored = counts ? `${label} · ${RAW_COUNTS}` : label;
  if (values === null) return asStored;
  if (typeof values !== 'object' || typeof values.normalize !== 'boolean' || typeof values.log1p !== 'boolean') {
    throw new ContractError('gene-value-label-transform', 'A gene value label takes a transform {normalize, log1p}, a values record, or null');
  }
  const units = transformUnits(values);
  return units === null ? asStored : `${label} · ${units}`;
}

/**
 * The line that says which values genes are shown or read in, and the
 * sentence behind its (i): the legend's for raw counts, an analysis's under
 * its form.
 *
 * @param {import('./expression-transform.js').ExpressionTransform} transform
 * @param {{counts: boolean, place: string, offer?: string, mixed?: import('./anndata/probe.js').MixedValues|null}} options - `counts`:
 *   the values stored are counts; `place`: where the values are set, as the
 *   page names it; `offer`: a sentence on what the caller puts beside the line;
 *   `mixed`: what the samples hold, where that is not of one kind
 * @returns {{text: string, detail: string, tone?: 'warning'}}
 */
export function valuesNote(transform, { counts, place, offer = '', mixed = null }) {
  if (mixed !== null) return { text: 'Values: not of one kind', detail: `${valuesHeldWords(mixed)}. A difference between these samples is one of the values they hold, not of their genes: compare cells within a sample.`, tone: 'warning' };
  if (!isRawValues(transform)) return { text: `Values: ${transformShortWords(transform)}`, detail: `${transformWords(transform)}, as set in ${place}.` };
  if (!counts) return { text: 'Values: as stored', detail: 'The values as the file stores them. They are not counts.' };
  return { text: `Values: ${RAW_COUNTS}`, detail: `Raw counts, as stored.${offer} Normalizing and log1p are set in ${place}.` };
}

/**
 * The same line for the genes a plot draws beside each other, each in the
 * values of its own modality (`DataLayer.valuesOfGene`): `valuesNote`'s
 * where they are one kind of values, or where one of them is not of one
 * kind, else that each is in its own, and behind the (i) which.
 *
 * @param {ReadonlyArray<{gene: string, transform: import('./expression-transform.js').ExpressionTransform, counts: boolean, mixed: import('./anndata/probe.js').MixedValues|null}>} genes - One or more
 * @param {string} place - Where the values are set, as the page names it
 * @returns {{text: string, detail: string, tone?: 'warning'}}
 */
export function valuesNoteOfGenes(genes, place) {
  const notes = genes.map(({ transform, counts, mixed }) => valuesNote(transform, { counts, place, mixed }));
  if (new Set(notes.map(({ text }) => text)).size === 1) return notes[0];
  const mixed = notes.find(({ tone }) => tone !== undefined);
  if (mixed !== undefined) return mixed;
  const each = genes.map(({ gene, transform, counts }) => `${gene} is in ${isRawValues(transform) ? (counts ? RAW_COUNTS : 'the values as stored') : transformWords(transform)}`);
  return { text: 'Values: each its own', detail: `${each.join(', and ')}, as set in ${place}.` };
}

/**
 * The per-cell formula: `ln(1 + x · 10,000 / cell total)`,
 * `x · 2,471.5 / cell total` (the target's total), `ln(1 + x)`, `x`;
 * `withheld`: a median without its sum, `x · the median total / cell total`.
 * A centered log ratio's is `ln(1 + x / g)`, `g` what `describeValues` says;
 * that of dsb is said in words, for it is of the droplets with no cell.
 *
 * @param {{normalize: boolean, log1p: boolean, target: {rule?: string, sum: number}|null}} transform - A transform, or a values record
 * @param {{withheld?: boolean}} [options]
 */
export function transformFormula(transform, { withheld = false } = {}) {
  if (isClr(transform)) return 'ln(1 + x / g)';
  if (isDsb(transform)) return 'standard deviations above the protein\'s background in the empty droplets, less the cell\'s noise';
  const target = /** @type {{rule?: string, sum: number}} */ (transform.target);
  const total = withheld && target?.rule === 'median' ? 'the median total' : transform.normalize ? targetSumWords(target.sum) : null;
  const scaled = transform.normalize ? `x · ${total} / cell total` : 'x';
  return transform.log1p ? `ln(1 + ${scaled})` : scaled;
}

/**
 * A result's values in words, as its `about` and Statistics say them: the
 * formula with the total used, where the cells' totals came from, and for
 * a median the cells it was taken over. `withheld`: said for an agent while
 * the dataset is set to names and summaries only, a median without its sum
 * (one cell's total, `app/agent/bridge/data-guard.js`); its cells stay.
 *
 * @param {import('./expression-transform.js').ValuesRecord|null} record - `valuesRecord`
 * @param {{counts?: boolean, withheld?: boolean}} [options] - `counts`: the matrix holds counts
 * @returns {string}
 */
export function describeValues(record, { counts = false, withheld = false } = {}) {
  if (record === null) return counts ? 'raw counts as stored, not normalized' : 'values as stored';
  if (isDsb(record)) return `DSB: ${transformFormula(record)}`;
  const formula = transformFormula(record, { withheld });
  if (!record.normalize) return formula;
  if (isClr(record)) return `CLR: ${formula}, ln g each cell's own: ${record.totals}`;
  if (record.target?.rule !== 'median') return `${formula}, cell totals from ${record.totals}`;
  const cells = formatCountOf(/** @type {number} */ (record.target.cells), 'cell');
  return `${formula}, cell totals from ${record.totals}, ${withheld ? `the median total taken over ${cells}` : `${targetSumWords(record.target.sum)} the median total of ${cells}`}`;
}
