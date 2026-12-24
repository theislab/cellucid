/**
 * @fileoverview An option of an analysis or of a computation, as a step says
 * it: its value in a sentence (`optionValueWords`) and in a label
 * (`optionValueLabel`), its label with its value inside a sentence
 * (`optionInSentence`), and several options set at once (`optionsWords`).
 * Read by the analyses' actions (`analysis.js`) and the computations'
 * (`compute.js`). Pure (importable in Node).
 *
 * @module app/actions/definitions/option-words
 */

import { PLAIN_QUOTE } from '../targets/names.js';
import { categoriesInSentence, categoriesWords } from './params.js';
import { analysisModeNamed } from '../../analysis/options/analysis-modes.js';
import { VISIBLE_OF_NAMED, describeValue } from '../../analysis/options/option-schema.js';
import { cellScopeParts, pageNamedBy } from '../../analysis/shared/cell-scope.js';
import { idNumber } from '../../history/model.js';
import { expressionMatrixName } from '../../../data/data-mapping.js';
import { libraryValueName } from '../../../data/library/library-value.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { againstReference } from '../../../words/over-reference.js';

/** The choices an option offers without data (a choice made from the data is named by its value). */
function fixedChoices(entry) {
  if (Array.isArray(entry.choices)) return entry.choices;
  if (typeof entry.choices !== 'function') return [];
  try { return entry.choices({}, {}) ?? []; } catch { return []; }
}

/** Results the history holds, or one comparison of them, in a step's words: each by its analysis, or its group, and its step. */
function heldWords(entry, value, quote) {
  if (value === null) return lowerFirst(entry.defaultText);
  const one = ({ step, analysis, group = null }) => `${group === null ? analysisModeNamed(analysis).title : quote.bare(group)} (step ${idNumber(step)})`;
  return Array.isArray(value) ? value.map(one).join(', ') : one(value);
}

/** A choice of an option made from the data, by its value: a page by its name, a field by its key. */
function dataChoiceWords(value, quote) {
  const page = pageNamedBy(value);
  if (page !== null) return `page ${quote.bare(page)}`;
  return quote.bare(String(value));
}

/**
 * What a cell scope (Cells, Within) that says which cells of a page or of categories it took names (`of`), and what
 * follows that in words: the visible ones, or nothing for every one. Null for any other value.
 */
function partOfScope(entry, value) {
  const { named, among } = entry.scope === true ? cellScopeParts(value) : { named: null, among: null };
  return named === null || among === null ? null : { of: named, which: among === 'visible' ? VISIBLE_OF_NAMED : '' };
}

/** The kinds of option whose value is the key of an element, or `false` for none. */
const ELEMENT_KINDS = new Set(['labeling', 'latent', 'graph', 'embedding', 'genes', 'pseudotime', 'result']);

/**
 * An option's value as a step's sentence names it: the label its form
 * shows ("Mean, scaled 0–1 per gene", "On"), the sets of genes with their
 * sizes, a field, an element, a page and categories by name.
 */
export function optionValueWords(entry, value, quote = PLAIN_QUOTE) {
  if (ELEMENT_KINDS.has(entry.kind)) return typeof value === 'string' ? quote.bare(value) : 'none';
  if (entry.kind === 'labelings') return Array.isArray(value) && value.length > 0 ? value.map(key => quote.bare(key)).join(', ') : 'none';
  if (entry.kind === 'categories') return value === null ? 'none' : `${categoriesInSentence(value.categories, quote)} of ${quote.bare(value.field)}`;
  if (entry.kind === 'comparison') return value === null ? 'none' : `${againstReference(quote.bare(value.test), quote.bare(value.reference))} of ${quote.bare(value.field)}`;
  if (entry.kind === 'flags' && value.length === 0) return 'none';
  if (entry.kind === 'expression') return value === null ? 'X' : quote.bare(expressionMatrixName(value));
  if (entry.kind === 'gene-sets') {
    // A set named in the library has its genes once the step is taken.
    const setWords = ({ name, genes }) => (genes === undefined ? quote.bare(name) : `${quote.bare(name)} (${formatCountOf(genes.length, 'gene')})`);
    if (entry.single === true) return value === null ? 'none' : setWords(value);
    return value.length === 0 ? 'none' : value.map(setWords).join(', ');
  }
  if (entry.kind === 'groups') return value.mode === 'all' ? allWords(entry) : categoriesInSentence(value.ids, quote);
  if (entry.kind === 'variable') return value === null ? 'none' : quote.bare(value.key);
  if (entry.kind === 'fields') return value.length === 0 ? 'none' : value.map(key => quote.bare(key)).join(', ');
  if (entry.kind === 'library') return value === null ? 'none' : quote.bare(libraryValueName(value));
  if (entry.kind === 'held-results' || entry.kind === 'held-comparison') return heldWords(entry, value, quote);
  const named = partOfScope(entry, value);
  if (named !== null) return `${optionValueWords(entry, named.of, quote)}${named.which}`;
  if ((entry.kind === 'select' || entry.kind === 'segmented') && typeof entry.choices === 'function') {
    // Choices the data offers: those it offers without data (All cells) by their label, a page and a field by name.
    return fixedChoices(entry).find(choice => choice.value === value)?.label ?? dataChoiceWords(value, quote);
  }
  return describeValue(entry, value);
}

/**
 * An option's value as a step's label names it, short enough for one line
 * of the history's narrowest row: a choice by its step name (`stepLabel`,
 * else its label), a field, a page or a gene set by its name, on or off, a
 * number; a result the history holds by its step; results, groups, gene sets
 * and flags past one by their count, a text of several items by its first and
 * the count of the rest.
 */
export function optionValueLabel(entry, value, quote) {
  switch (entry.kind) {
    case 'gene-sets':
      if (entry.single === true) return value === null ? 'none' : quote.bare(value.name);
      return value.length === 0 ? 'none' : value.length === 1 ? quote.bare(value[0].name) : formatCountOf(value.length, 'set');
    case 'groups': return value.mode === 'all' ? allWords(entry) : categoriesWords(value.ids, quote);
    case 'variable': return value === null ? 'none' : quote.bare(value.key);
    case 'fields': return value.length === 0 ? 'none' : value.length === 1 ? quote.bare(value[0]) : formatCountOf(value.length, 'field');
    case 'library': return value === null ? 'none' : quote.bare(libraryValueName(value));
    case 'held-results': return value === null ? lowerFirst(entry.defaultText) : value.length === 1 ? `step ${idNumber(value[0].step)}` : formatCountOf(value.length, 'result');
    case 'held-comparison': return heldWords(entry, value, quote);
    case 'boolean': return value ? 'on' : 'off';
    // Flags by their values ("mito"), the words they are kept by.
    case 'flags': return value.length === 0 ? 'none' : value.length <= 2 ? value.join(', ') : formatCountOf(value.length, 'kind');
    // A text of several items (a list of genes) by its first and how many more ("CD3E +11"); a single one whole.
    case 'text': {
      if (value === null || value.length === 0) return 'none';
      const items = value.split(/[\s,;]+/).filter(Boolean);
      return items.length > 1 ? `${quote.bare(items[0])} +${formatCount(items.length - 1)}` : quote.bare(value);
    }
    case 'select':
    case 'segmented': {
      const named = partOfScope(entry, value);
      if (named !== null) return `${optionValueLabel(entry, named.of, quote)}${named.which}`;
      const choice = fixedChoices(entry).find(each => each.value === value);
      return choice === undefined ? dataChoiceWords(value, quote) : choice.stepLabel ?? choice.label;
    }
    default: return describeValue(entry, value);
  }
}

/** Every group of a groups option in a step's words: "all", or what it means there ("the rest"). */
function allWords(entry) {
  return entry.allLabel === undefined ? 'all' : lowerFirst(entry.allLabel);
}

/** An option's label inside a sentence: "group by", "min |log2FC|", "X axis". */
function labelInSentence(label) {
  return /^[A-Z][a-z]/.test(label) ? lowerFirst(label) : label;
}

/** The kinds of option whose value is a choice, said by its label. */
const CHOICE_KINDS = new Set(['boolean', 'flags', 'select', 'segmented']);

/** An option's label and its value inside a sentence: "min cells 3", "center each gene off", "vote weighed by nearness". */
export function optionInSentence(entry, value, quote = PLAIN_QUOTE) {
  const words = optionValueWords(entry, value, quote);
  return `${labelInSentence(entry.label)} ${CHOICE_KINDS.has(entry.kind) ? labelInSentence(words) : words}`;
}

/**
 * What was chosen, as the form names the options: "Color set to Mean, scaled
 * 0–1 per gene" for one; for several each label with its value, apart by
 * semicolons (a value may hold a comma: "Group by cell_type; compare against
 * Rest; top genes per group 5"); null for none. The sentence of an
 * analysis's option steps (set, and opened with options): it names every
 * one, as the methods text is made of it.
 */
export function optionsWords(schema, options, quote = PLAIN_QUOTE) {
  const keys = Object.keys(options);
  if (keys.length === 0) return null;
  if (keys.length === 1) {
    const entry = schema.entry(keys[0]);
    return `${entry.label} set to ${optionValueWords(entry, options[keys[0]], quote)}`;
  }
  return keys.map((key, index) => {
    const entry = schema.entry(key);
    const label = index === 0 ? entry.label : labelInSentence(entry.label);
    return `${label} ${optionValueWords(entry, options[key], quote)}`;
  }).join('; ');
}
