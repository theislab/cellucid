/**
 * @fileoverview Named gene sets, edited as chips: type a gene (the dataset's
 * genes are suggested as you type), paste a list (commas, semicolons,
 * spaces, tabs or new lines), import a file (`.txt`, `.csv`, `.tsv`,
 * `.gmt`), take the markers of a marker genes result or the sets a notebook
 * pushed, and export the sets as a GMT file.
 *
 * Each set is a collapsible row: its name, its gene count, and an amber
 * "2 not found" chip naming the genes the dataset does not have. Those are
 * kept in the set (a session restores them as typed) and left out of the
 * analysis, which lists them in its result.
 *
 * Value: `[{ name, genes }]` (the `gene-sets` option kind of
 * `options/option-schema.js`); genes are kept as typed, matched to the
 * dataset by `shared/gene-sets.js` `resolveGenes`. Of an option of one set
 * (`single`), the value is that set `{ name, genes }` (null until one is
 * chosen): one row, no set added or removed, and a set offered (built in,
 * of the markers, of a notebook, imported) takes its place.
 *
 * @module analysis/ui/components/gene-set-editor
 */

import {
  ICONS,
  buttonClassName,
  createDisclosure,
  createIconButton
} from '../../../ui/components/controls.js';
import { createDomId } from '../../../utils/dom-id.js';
import { rankGeneMatches } from '../../../utils/gene-lookup.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { createWindowedListbox } from '../../../ui/components/windowed-listbox.js';
import {
  createGeneIndex,
  formatGmt,
  parseGeneFile,
  parseGeneText,
  resolveGenes
} from '../../shared/gene-sets.js';
import { downloadBlob } from '../../../utils/download.js';
import { focusField } from '../../../ui/core/focus-field.js';

/**
 * @param {object} options
 * @param {Array<{name: string, genes: string[]}>} [options.value]
 * @param {() => string[]} options.getGenes - The dataset's gene names
 * @param {(() => ReturnType<typeof import('../../shared/gene-sets.js').geneIdentities>)|null} [options.getIdentities] -
 *   Their identifiers (`geneIdentities`): genes are matched by either, and
 *   exported by identifier
 * @param {(() => Array<{name: string, genes: string[]}>|null)|null} [options.getMarkerSets] -
 *   The sets "From markers" adds (one per group of the last marker result),
 *   or null while there is none; without it the action is not offered
 * @param {(() => Array<{name: string, genes: string[]}>|null)|null} [options.getNotebookSets] -
 *   The sets "From notebook" adds (the gene sets a notebook pushed to the
 *   viewer), or null while there is none; without it the action is not offered
 * @param {(() => ReadonlyArray<{name: string, genes: ReadonlyArray<string>}>)|null} [options.getBuiltInSets] -
 *   The sets Cellucid ships (`shared/gene-sets.js` `BUILT_IN_GENE_SETS`); without it they are not offered
 * @param {boolean} [options.single] - One set, not a list of them
 * @param {(value: any) => void} [options.onChange] - The value: the sets, or of one set that set
 * @returns {{ root: HTMLDivElement, getValue: () => any, setValue: (value: any) => void,
 *   refresh: () => void, destroy: () => void }}
 */
export function createGeneSetEditor({
  value: initialValue = [],
  getGenes,
  getIdentities = null,
  getMarkerSets = null,
  getNotebookSets = null,
  getBuiltInSets = null,
  single = false,
  onChange = null,
}) {
  if (typeof getGenes !== 'function') throw new TypeError('A gene set editor needs getGenes()');
  if (getMarkerSets !== null && typeof getMarkerSets !== 'function') {
    throw new TypeError('Gene set editor getMarkerSets must be a function or null');
  }
  if (getNotebookSets !== null && typeof getNotebookSets !== 'function') {
    throw new TypeError('Gene set editor getNotebookSets must be a function or null');
  }
  if (getBuiltInSets !== null && typeof getBuiltInSets !== 'function') {
    throw new TypeError('Gene set editor getBuiltInSets must be a function or null');
  }
  /** The one set of a single editor before any is chosen. */
  const UNNAMED = 'Gene list';
  const abort = new AbortController();
  const { signal } = abort;

  /** @type {Array<{name: string, genes: string[]}>} */
  let sets = [];
  /** Sets whose rows are open, by position. */
  let openRows = new Set([0]);
  let index = null;
  let geneNames = [];

  const root = document.createElement('div');
  root.className = 'gene-set-editor';
  const rowsEl = document.createElement('div');
  rowsEl.className = 'gene-set-rows';
  const footer = document.createElement('div');
  footer.className = 'gene-set-actions';
  root.append(rowsEl, footer);

  /** Whether `names` lists the same genes as the index was built from. */
  const sameNames = names => names === geneNames
    || (Array.isArray(names) && names.length === geneNames.length && names.every((name, i) => name === geneNames[i]));

  const geneIndex = () => {
    const names = getGenes();
    if (index === null || !sameNames(names)) {
      geneNames = names;
      // A gene is matched by its identifier or its name (`geneIdentities`).
      index = createGeneIndex(names, getIdentities?.() ?? null);
    }
    return index;
  };

  /** The editor's value: the sets, or of a single editor its one set. */
  const valueOf = () => structuredClone(single ? sets[0] : sets);
  const emit = () => {
    onChange?.(valueOf());
  };

  const uniqueSetName = base => {
    const names = new Set(sets.map(set => set.name));
    let name = base;
    for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
    return name;
  };

  const addGenes = (setIndex, genes) => {
    const set = sets[setIndex];
    const present = new Set(set.genes);
    let added = 0;
    for (const gene of genes) {
      if (present.has(gene)) continue;
      present.add(gene);
      set.genes.push(gene);
      added++;
    }
    if (added > 0) {
      render();
      emit();
    }
  };

  const linkButton = (text, onClick, title) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = buttonClassName('quiet');
    button.textContent = text;
    if (title) button.title = title;
    button.addEventListener('click', onClick, { signal });
    return button;
  };

  const buildGeneInput = (setIndex) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'searchable-dropdown gene-set-input';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'obs-select';
    input.placeholder = 'Add or paste genes';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', `Add genes to ${sets[setIndex].name}`);
    const listbox = document.createElement('div');
    listbox.className = 'dropdown-list';
    listbox.id = createDomId('gene-set-suggestions');
    listbox.hidden = true;
    input.setAttribute('aria-controls', listbox.id);
    input.setAttribute('aria-expanded', 'false');
    wrapper.append(input, listbox);

    let matches = [];
    const list = createWindowedListbox({
      input,
      listbox,
      idPrefix: `${listbox.id}-option`,
      buildOption: i => {
        const item = document.createElement('div');
        item.className = 'dropdown-item';
        item.dataset.optionKey = matches[i];
        item.textContent = matches[i];
        return item;
      },
      signal,
    });
    const isOpen = () => !listbox.hidden;
    const closeList = () => {
      listbox.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      list.setActive(-1);
    };
    const openList = () => {
      const query = input.value.trim().toLowerCase();
      if (query.length === 0 || /[\s,;]/.test(input.value.trim())) {
        closeList();
        return;
      }
      const present = new Set(sets[setIndex].genes);
      const { names, lowered } = geneIndex();
      matches = rankGeneMatches(lowered, query)
        .map(index => names[index])
        .filter(gene => !present.has(gene));
      if (matches.length === 0) {
        closeList();
        return;
      }
      listbox.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      list.reset(matches.length);
      list.setActive(0);
    };
    const commitText = text => {
      const genes = parseGeneText(text);
      input.value = '';
      closeList();
      if (genes.length > 0) addGenes(setIndex, genes);
    };
    input.addEventListener('input', openList, { signal });
    input.addEventListener('paste', event => {
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!/[\s,;]/.test(text.trim())) return;
      event.preventDefault();
      commitText(`${input.value} ${text}`);
    }, { signal });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape' && isOpen()) {
        event.preventDefault();
        closeList();
        return;
      }
      if (event.key === 'Enter' || (event.key === ',' && input.value.trim().length > 0)) {
        event.preventDefault();
        const active = list.getActiveIndex();
        if (isOpen() && active >= 0 && !/[\s,;]/.test(input.value.trim())) commitText(matches[active]);
        else commitText(input.value);
        return;
      }
      if (event.key === 'Backspace' && input.value.length === 0 && sets[setIndex].genes.length > 0) {
        sets[setIndex].genes.pop();
        render();
        emit();
        focusGeneInput(setIndex);
        return;
      }
      list.handleKeydown(event, { isOpen, open: openList });
    }, { signal });
    listbox.addEventListener('mousedown', event => {
      const item = event.target instanceof Element ? event.target.closest('.dropdown-item[data-option-key]') : null;
      if (item === null) return;
      event.preventDefault();
      commitText(item.dataset.optionKey);
      focusField(input);
    }, { signal });
    input.addEventListener('blur', () => requestAnimationFrame(closeList), { signal });
    return wrapper;
  };

  const buildRow = (set, setIndex) => {
    const resolution = resolveGenes(set.genes, geneIndex());
    const missing = [...resolution.unmatched, ...resolution.ambiguous.map(entry => entry.requested)];
    const renamedBy = new Map(resolution.renamed.map(entry => [entry.requested, entry.gene]));
    const missingSet = new Set(missing);

    const disclosure = createDisclosure({
      title: set.name,
      description: missing.length > 0
        ? `${formatCountOf(set.genes.length, 'gene')} · ${formatCount(missing.length)} not found`
        : formatCountOf(set.genes.length, 'gene'),
      expanded: openRows.has(setIndex),
      className: 'disclosure-inline gene-set-row',
      onToggle: expanded => {
        if (expanded) openRows.add(setIndex);
        else openRows.delete(setIndex);
      },
    });
    if (missing.length > 0) {
      disclosure.header.querySelector('.disclosure-desc')?.classList.add('gene-set-missing');
      disclosure.header.title = `Not in this dataset: ${missing.join(', ')}`;
    }
    const content = disclosure.content;

    const nameRow = document.createElement('div');
    nameRow.className = 'gene-set-name-row';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'obs-select';
    nameInput.value = set.name;
    nameInput.setAttribute('aria-label', 'Set name');
    nameInput.addEventListener('change', () => {
      const name = nameInput.value.trim();
      if (name.length === 0 || sets.some((other, i) => i !== setIndex && other.name === name)) {
        nameInput.value = set.name;
        return;
      }
      set.name = name;
      render();
      emit();
    }, { signal });
    nameRow.appendChild(nameInput);
    // One set is never removed: it is cleared, or another takes its place.
    if (!single) nameRow.appendChild(createIconButton({
      label: `Remove ${set.name}`,
      icon: ICONS.delete,
      tone: 'danger',
      onClick: () => {
        sets.splice(setIndex, 1);
        openRows = new Set([...openRows].filter(i => i !== setIndex).map(i => (i > setIndex ? i - 1 : i)));
        render();
        emit();
      },
    }));

    const chips = document.createElement('div');
    chips.className = 'gene-set-chips';
    chips.setAttribute('role', 'list');
    set.genes.forEach((gene, geneIndexInSet) => {
      const chip = document.createElement('span');
      chip.className = missingSet.has(gene) ? 'gene-chip gene-chip-missing' : 'gene-chip';
      chip.setAttribute('role', 'listitem');
      const text = document.createElement('span');
      text.textContent = gene;
      if (missingSet.has(gene)) chip.title = 'Not in this dataset; left out of the score';
      else if (renamedBy.has(gene)) chip.title = `Matched to ${renamedBy.get(gene)}`;
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'gene-chip-remove';
      drop.setAttribute('aria-label', `Remove ${gene}`);
      drop.textContent = '×';
      drop.addEventListener('click', () => {
        set.genes.splice(geneIndexInSet, 1);
        render();
        emit();
      }, { signal });
      chip.append(text, drop);
      chips.appendChild(chip);
    });
    const tools = document.createElement('div');
    tools.className = 'gene-set-tools';
    if (set.genes.length > 0) {
      tools.appendChild(linkButton('Clear', () => {
        set.genes = [];
        render();
        emit();
      }));
    }
    if (missing.length > 0) {
      tools.appendChild(linkButton('Remove not found', () => {
        set.genes = set.genes.filter(gene => !missingSet.has(gene));
        render();
        emit();
      }, missing.join(', ')));
    }
    content.append(nameRow, chips, buildGeneInput(setIndex));
    if (tools.childElementCount > 0) content.appendChild(tools);
    return disclosure.root;
  };

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.txt,.csv,.tsv,.gmt,text/plain,text/csv,text/tab-separated-values';
  fileInput.hidden = true;
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const imported = parseGeneFile(file.name, await file.text()).filter(set => set.genes.length > 0);
    if (imported.length === 0) return;
    if (single) {
      // The file's first set takes the place of the one set.
      takeSet(imported[0]);
      return;
    }
    const first = sets.length;
    // An empty first set is replaced rather than kept beside the import.
    const replaceEmpty = sets.length === 1 && sets[0].genes.length === 0;
    if (replaceEmpty) sets = [];
    for (const set of imported) sets.push({ name: uniqueSetName(set.name), genes: set.genes });
    openRows = new Set([replaceEmpty ? 0 : first]);
    render();
    emit();
  }, { signal });

  /** A single editor's set replaced by `set`, open. */
  function takeSet(set) {
    sets = [{ name: set.name, genes: [...set.genes] }];
    openRows = new Set([0]);
    render();
    emit();
  }

  footer.append(
    ...(single ? [] : [linkButton('Add set', () => {
      sets.push({ name: uniqueSetName('Set'), genes: [] });
      openRows.add(sets.length - 1);
      render();
      emit();
      focusGeneInput(sets.length - 1);
    })]),
    linkButton('Import', () => fileInput.click(), single ? 'A gene list (.txt), a table (.csv, .tsv) or a GMT file: its first set' : 'A gene list (.txt), a table (.csv, .tsv) or a GMT file'),
    linkButton('Export', () => {
      const filled = sets.filter(set => set.genes.length > 0);
      if (filled.length === 0) return;
      // Genes leave by their identifier (the var index), as every boundary names them.
      const idOf = getIdentities?.()?.idOf ?? (gene => gene);
      const exported = filled.map(set => ({ ...set, genes: set.genes.map(gene => idOf(gene)) }));
      downloadBlob(new Blob([formatGmt(exported)], { type: 'text/plain' }), 'gene_sets.gmt');
    }, 'These gene sets as a GMT file (Python read_gmt, R cellucid_read_gmt)'),
    fileInput
  );
  /** An action that adds every set `getSets` offers, shown only while it offers some. */
  const setsActions = [];
  const addSetsAction = (getSets, text, title) => {
    if (getSets === null || single) return;
    const button = linkButton(text, () => {
      const offered = getSets();
      if (!Array.isArray(offered) || offered.length === 0) return;
      if (sets.length === 1 && sets[0].genes.length === 0) sets = [];
      for (const set of offered) sets.push({ name: uniqueSetName(set.name), genes: [...set.genes] });
      openRows = new Set();
      render();
      emit();
    }, title);
    footer.appendChild(button);
    setsActions.push({ button, getSets });
  };
  addSetsAction(getMarkerSets, 'From markers', 'One set per group of the last marker genes result');
  addSetsAction(getNotebookSets, 'From notebook', 'The gene sets the notebook sent to this viewer');
  addSetsAction(getBuiltInSets, 'Built in', 'The sets Cellucid ships: the cell-cycle genes of Tirosh et al. 2016');

  /**
   * A single editor's choice of a set offered: built in, of the markers, of
   * a notebook, each group listed while it offers some; the set chosen takes
   * the place of the one set.
   */
  /** @type {Array<[() => (ReadonlyArray<{name: string, genes: ReadonlyArray<string>}>|null), string]>} */
  const offeredSources = [];
  for (const [getSets, label] of /** @type {const} */ ([[getBuiltInSets, 'Built in'], [getMarkerSets, 'From markers'], [getNotebookSets, 'From notebook']])) {
    if (getSets !== null) offeredSources.push([getSets, label]);
  }
  const offeredSelect = document.createElement('select');
  offeredSelect.className = 'obs-select gene-set-offered';
  offeredSelect.setAttribute('aria-label', 'Use a gene set');
  /** The sets the select lists, by its options' values. */
  let offered = [];
  offeredSelect.addEventListener('change', () => {
    const chosen = offered[Number(offeredSelect.value)];
    offeredSelect.value = '';
    if (chosen !== undefined) takeSet(chosen);
  }, { signal });
  if (single && offeredSources.length > 0) footer.appendChild(offeredSelect);

  const showSetsActions = () => {
    for (const { button, getSets } of setsActions) {
      const available = getSets();
      button.hidden = !Array.isArray(available) || available.length === 0;
    }
    if (!single) return;
    offered = [];
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Use a set…';
    const groups = offeredSources.flatMap(([getSets, label]) => {
      const sets = getSets() ?? [];
      if (sets.length === 0) return [];
      const group = document.createElement('optgroup');
      group.label = label;
      for (const set of sets) {
        const option = document.createElement('option');
        option.value = String(offered.length);
        option.textContent = `${set.name} (${formatCountOf(set.genes.length, 'gene')})`;
        offered.push(set);
        group.appendChild(option);
      }
      return [group];
    });
    offeredSelect.replaceChildren(placeholder, ...groups);
    offeredSelect.value = '';
    offeredSelect.hidden = groups.length === 0;
  };

  /** @param {number} index */
  function focusGeneInput(index) {
    const input = /** @type {HTMLInputElement | undefined} */ (rowsEl.querySelectorAll('.gene-set-input input')[index]);
    if (input !== undefined) focusField(input);
  }

  function render() {
    const focusedIndex = [...rowsEl.querySelectorAll('.gene-set-input input')].indexOf(document.activeElement);
    rowsEl.replaceChildren(...sets.map(buildRow));
    showSetsActions();
    if (focusedIndex >= 0) focusGeneInput(focusedIndex);
  }

  const sameSets = (a, b) => a.length === b.length && a.every((set, i) =>
    set.name === b[i].name && set.genes.length === b[i].genes.length && set.genes.every((gene, k) => gene === b[i].genes[k]));

  /** The sets as given (of a single editor, its set, or null for none yet); rows stay as they are (open, focused) when nothing changed. */
  const setValue = given => {
    const value = single ? [given ?? { name: UNNAMED, genes: [] }] : given;
    if (!Array.isArray(value)) throw new TypeError('Gene sets must be an array');
    let next = value.map(set => ({ name: String(set.name), genes: [...set.genes] }));
    if (next.length === 0) next = [{ name: 'Set 1', genes: [] }];
    if (sets !== undefined && sameSets(next, sets)) return;
    sets = next;
    openRows = new Set([...(openRows ?? [])].filter(i => i < sets.length));
    if (openRows.size === 0) openRows.add(0);
    render();
  };

  setValue(single && Array.isArray(initialValue) && initialValue.length === 0 ? null : initialValue);

  return {
    root,
    getValue: valueOf,
    setValue,
    /**
     * Re-match every set when the dataset's genes changed; show "From
     * markers" when a marker result exists. Nothing is rebuilt otherwise, so
     * a row being edited keeps its focus.
     */
    refresh() {
      showSetsActions();
      if (index !== null && sameNames(getGenes())) return;
      index = null;
      render();
    },
    destroy() {
      abort.abort();
      root.remove();
    },
  };
}
