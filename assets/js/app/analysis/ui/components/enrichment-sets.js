/**
 * The table of an enrichment in its expanded view: a group's sets, strongest
 * first, and under a set chosen the genes that make its result, to color the
 * cells by, copy, or score.
 *
 * A run fills in its smallest p-values after the table stands (`update`): they
 * are written in their cells, the ones still to come are muted, and no row
 * moves, however it is sorted, until the person sorts again.
 *
 * @module analysis/ui/components/enrichment-sets
 */

import { createButton, createInfoTip } from '../../../ui/components/controls.js';
import { createResultTable, createTableNote } from '../../../ui/components/result-table.js';
import { formatCount, formatCountOf, formatPValue, formatSignificant } from '../../../../utils/format-units.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { webLink } from '../../../utils/dom-utils.js';
import { testedAgainst } from '../../enrichment/enrichment-library.js';
import { columnNoun } from '../../enrichment/enrichment-words.js';
import { countBehind, effectLabel, effectsOf, genesBehind, setLabels, strongestFirst } from '../../enrichment/enrichment-table.js';

/** @typedef {import('../../enrichment/enrichment-table.js').Enrichment} Enrichment */
/** @typedef {import('../../enrichment/enrichment-table.js').EnrichedColumn} EnrichedColumn */

/** The adjusted p the table counts its sets by. */
const SIGNIFICANT = 0.05;

/** The numbers whose cells a run still writes in while p is to come. */
const isSettling = key => key === 'p' || key === 'adjusted' || key === 'log2err';

/** The numbers in the table by method, in its order. */
const NUMBERS_SHOWN = Object.freeze({
  gsea: ['effect', 'adjusted', 'p', 'log2err', 'size'],
  ora: ['effect', 'adjusted', 'p', 'overlap'],
  ulm: ['effect', 'adjusted', 'p', 'size'],
});

/**
 * The columns of the table: a heading, the numbers behind it and how one is
 * written. A heading of an effect sorts by its size, up or down.
 *
 * @param {Enrichment} enrichment
 * @returns {Array<{key: string, title: string, read: (column: EnrichedColumn, place: number) => number, text: (value: number, column: EnrichedColumn, place: number) => string, ascending?: boolean}>}
 */
function numbersOf(enrichment) {
  const held = key => (column, place) => column[key][place];
  const numbers = {
    effect: { title: effectLabel(enrichment), read: (column, place) => effectsOf(enrichment, column)[place], text: value => formatSignificant(value) },
    adjusted: { title: 'Adj. p', read: held('adjusted'), text: formatPValue, ascending: true },
    p: { title: 'p', read: held('p'), text: formatPValue, ascending: true },
    log2err: { title: 'log2err', read: held('log2err'), text: value => formatSignificant(value, 2), ascending: true },
    size: { title: testedAgainst(enrichment).genesHeading, read: held('size'), text: formatCount },
    overlap: { title: 'In list', read: held('overlap'), text: (value, column, place) => `${formatCount(value)} of ${formatCount(column.size[place])}` },
  };
  return NUMBERS_SHOWN[enrichment.method].map(key => ({ key, ...numbers[key] }));
}

/** What the genes under a set are, by method. */
function behindWords({ method }, column, place, count) {
  const genes = formatCountOf(count, 'gene');
  if (method === 'gsea') return `Leading edge: ${formatCount(count)} of ${formatCountOf(column.size[place], 'gene')}`;
  return method === 'ora' ? `In the list: ${genes}` : `Pull the score ${column.score[place] < 0 ? 'down' : 'up'}: ${genes}`;
}

/**
 * @param {{
 *   enrichment: Enrichment, group: number, set: number|null,
 *   geneButton: (gene: string) => HTMLElement,
 *   onGroup: (group: number) => void,
 *   onSet: (set: number|null) => void,
 *   actions: Array<{label: string, title: string, run: (name: string, genes: string[], button: HTMLButtonElement) => void}>,
 * }} table - `group`: the column listed; `set`: the set chosen, as the library numbers it; `actions`: what may be done with a set's genes
 */
export function createEnrichmentSets({ enrichment, group, set, geneButton, onGroup, onSet, actions }) {
  const root = document.createElement('div');
  root.className = 'enrichment-sets';
  const header = document.createElement('div');
  header.className = 'data-table-tools';
  const summary = createTableNote('');

  const tested = testedAgainst(enrichment);
  const labels = setLabels(enrichment);
  const numbers = numbersOf(enrichment);
  /** The columns as the run has them now. */
  let columns = enrichment.columns;
  let listed = group;
  let chosen = set;
  /** The button of each row made, by its set. @type {Map<number, HTMLButtonElement>} */
  let buttons = new Map();

  const groups = document.createElement('select');
  groups.className = 'obs-select';
  groups.setAttribute('aria-label', upperFirst(columnNoun(enrichment)));
  columns.forEach((column, at) => {
    const option = document.createElement('option');
    option.value = String(at);
    option.textContent = column.name;
    groups.append(option);
  });
  groups.hidden = columns.length < 2;
  groups.addEventListener('change', () => {
    listed = Number(groups.value);
    list();
    onGroup(listed);
  });
  const all = createButton({ label: `All ${tested.noun}s`, variant: 'quiet', onClick: () => choose(null) });
  const info = createInfoTip({ tip: 'enrichment-table', label: 'About these numbers' });
  const controls = document.createElement('span');
  controls.className = 'enrichment-sets-controls';
  controls.append(groups, info.button);
  header.append(controls, all);

  /** The places of the listed group's sets, strongest first. */
  const places = () => Array.from(strongestFirst(enrichment, columns[listed]));
  const table = createResultTable({
    label: tested.title,
    columns: [
      { key: 'name', title: tested.heading, words: place => labels[columns[listed].set[place]], cell: nameOf },
      ...numbers.map(({ read, text, ...column }) => ({
        ...column, number: place => read(columns[listed], place), text: (value, place) => text(value, columns[listed], place),
      })),
    ],
    rows: places(),
    muted: (place, key) => columns[listed].pending?.[place] === 1 && isSettling(key),
  });
  root.append(header, info.popover, summary, table.element);

  /** A set's name, to choose it by. */
  function nameOf(place) {
    const at = columns[listed].set[place];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'analysis-gene-link';
    button.textContent = labels[at];
    button.title = enrichment.sets.names[at];
    button.setAttribute('aria-expanded', String(at === chosen));
    button.addEventListener('click', () => choose(chosen === at ? null : at));
    buttons.set(at, button);
    return button;
  }

  /** The chosen set's genes, under its row. */
  function showGenes() {
    all.hidden = chosen === null;
    for (const [at, button] of buttons) button.setAttribute('aria-expanded', String(at === chosen));
    const column = columns[listed];
    const place = chosen === null ? -1 : column.set.indexOf(chosen);
    if (place < 0) {
      table.open(null);
      return;
    }
    const genes = genesBehind(enrichment, column, place);
    const chips = document.createElement('div');
    chips.className = 'enrichment-genes';
    for (const gene of genes) chips.append(geneButton(gene));
    const below = document.createElement('div');
    below.className = 'enrichment-set-actions';
    if (genes.length > 0) {
      below.append(...actions.map(({ label, title, run }) => createButton({
        label, title, variant: 'quiet', onClick: event => run(labels[column.set[place]], genes, /** @type {HTMLButtonElement} */ (event.currentTarget)),
      })));
    }
    const about = webLink(enrichment.sets.addresses?.[column.set[place]], 'About this set');
    if (about !== null) below.append(about);
    const part = document.createDocumentFragment();
    part.append(createTableNote(behindWords(enrichment, column, place, countBehind(enrichment, column, place) ?? genes.length)), chips, below);
    table.open(place, part);
  }

  function choose(next) {
    chosen = next;
    showGenes();
    onSet(chosen);
  }

  function say() {
    const column = columns[listed];
    const held = column.adjusted.reduce((count, p) => count + (p <= SIGNIFICANT ? 1 : 0), 0);
    const waiting = column.pending?.reduce((count, each) => count + each, 0) ?? 0;
    summary.textContent = `${formatCountOf(column.set.length, tested.noun)}, ${formatCount(held)} with adjusted p up to ${SIGNIFICANT}${waiting === 0 ? '' : ` · ${formatCount(waiting)} refining`}`;
  }

  /** The sets of the group listed. */
  function list() {
    groups.value = String(listed);
    say();
    table.open(null);
    buttons = new Map();
    table.show(places());
    showGenes();
  }
  groups.value = String(listed);
  say();
  showGenes();

  return {
    root,
    /** The sets listed: the table goes on standing for any result of them. */
    sets: enrichment.sets,
    /** The groups' names, in the order listed. */
    groups: enrichment.columns.map(column => column.name),
    /**
     * The run's numbers as they are now, in the rows as they stand.
     * @param {Enrichment} now
     */
    update(now) {
      columns = now.columns;
      say();
      table.rewrite();
    },
    /**
     * List another group, or choose another set (null: none).
     * @param {{group: number, set: number|null}} next
     */
    show({ group: nextGroup, set: nextSet }) {
      const moved = nextGroup !== listed;
      if (!moved && nextSet === chosen) return;
      listed = nextGroup;
      chosen = nextSet;
      if (moved) list();
      else showGenes();
      if (chosen !== null) table.reveal(columns[listed].set.indexOf(chosen));
    },
  };
}
