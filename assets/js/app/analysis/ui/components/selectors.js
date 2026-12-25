/**
 * UI Selector Components
 *
 * Core selection components for analysis:
 * - Variable selector (categorical/continuous obs fields)
 * - Searchable selector (a long list by typing), and the gene expression selector made of it
 * - Plot type selector
 */

import { createIntentPrefetcher } from '../../../utils/intent-prefetch.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { NONE_VALUE } from '../../shared/dom-utils.js';
import { createControlMark, missingMark } from '../../../ui/components/control-mark.js';
import { createField } from '../../../ui/components/controls.js';
import { missingOption } from './select-options.js';
import { createWindowedListbox } from '../../../ui/components/windowed-listbox.js';
import { isFocusGiven } from '../../../ui/core/kept-focus.js';
import { describeCommonName, describeUnavailableGene, isListed, otherNamesOf, rankGenesNamed } from '../../../utils/gene-lookup.js';
import { READING_NAMES_LINE, UNREAD_NAMES_LINE, createCommonNamesLookup } from '../../../ui/components/common-names-lookup.js';
import { notices } from '../../../../utils/notices.js';
import { commonNameNote, commonNameTitle } from '../../../../data/library/common-names.js';
import { createGeneNamesLookup, describeGeneNamesPlace } from '../../../ui/components/gene-names-offer.js';

// =============================================================================
// PLOT REGISTRY - Imported from centralized location
// =============================================================================

// Import PlotRegistry for local use
// All code should import directly from '../../shared/plot-registry-utils.js'
import { PlotRegistry } from '../../shared/plot-registry-utils.js';

// =============================================================================
// VARIABLE SELECTOR
// =============================================================================

/**
 * Create a variable selector dropdown matching the filtering section pattern exactly
 * Uses .field-select container and .obs-select dropdown
 * @param {Object} options
 * @param {Object[]} options.variables - Array of variable info objects
 * @param {Function} options.onChange - Callback when selection changes
 * @param {string} options.selectedValue - Currently selected value
 * @param {string} options.label - Label text
 * @param {string} options.id - Element ID
 * @returns {HTMLElement}
 */
export function createVariableSelector(options = {}) {
  const {
    variables = [],
    onChange,
    selectedValue = '',
    label = 'Variable',
    ariaLabel = 'Variable',
    id = ''
  } = options;

  const select = document.createElement('select');
  select.className = 'obs-select';
  if (id) select.id = id;

  // Add "None" option - exactly matching filtering section
  const noneOption = document.createElement('option');
  noneOption.value = NONE_VALUE;
  noneOption.textContent = 'None';
  noneOption.selected = !selectedValue || selectedValue === NONE_VALUE;
  select.appendChild(noneOption);

  variables.forEach(v => {
    const option = document.createElement('option');
    option.value = v.key;
    option.textContent = v.key;
    if (v.key === selectedValue) {
      option.selected = true;
    }
    select.appendChild(option);
  });
  // A value held that the list does not offer (a field the dataset no longer holds) is shown as held, marked
  // missing: the select never shows another choice than the one kept.
  const held = Boolean(selectedValue) && selectedValue !== NONE_VALUE && !variables.some(v => v.key === selectedValue);
  if (held) {
    select.appendChild(missingOption(selectedValue));
    select.value = selectedValue;
  }
  const mark = createControlMark(select);
  mark.set(held ? missingMark() : null);

  select.addEventListener('change', () => {
    if (onChange) onChange(select.value === NONE_VALUE ? '' : select.value);
  });

  // A selector without a visible label still needs a name.
  let container;
  if (!label) {
    select.setAttribute('aria-label', ariaLabel);
    container = document.createElement('div');
    container.className = 'control-block field-select';
    container.append(mark.root, select);
  } else {
    container = createField({ label, control: select, mark: mark.root, className: 'field-select' });
  }
  return container;
}

// =============================================================================
// SEARCHABLE SELECTOR
// =============================================================================

/** @typedef {ReadonlyArray<import('../../../state/managers/modality-features.js').SearchableFeature>} GeneFeatures */

/**
 * Create a searchable dropdown of one long list (genes, the columns of a
 * computed table): what is typed is matched as gene names are
 * (`utils/gene-lookup.js`), best match first, and None stands above every
 * entry, unless one of them is always chosen (`required`).
 *
 * Which gene a name typed is, is known once every name it could be is read:
 * until then no entry stands ready for Enter, unless one is named so, and
 * Enter waits (`naming`), also after the box is left. It is given up by
 * another text, Escape or another choice.
 * @param {Object} options
 * @param {ReadonlyArray<{key: string, label?: string}>} options.entries - What is chosen, each by its key and shown by its label (its key when left out)
 * @param {(key: string) => void} options.onChange - Called with the key chosen, '' for None
 * @param {((key: string, signal: AbortSignal) => Promise<unknown>)|null} [options.prefetch]
 *   Loads an entry the user is about to choose (see utils/intent-prefetch.js)
 * @param {string} [options.selectedValue] - The key chosen now, '' for None
 * @param {boolean} [options.required] - Whether an entry is always chosen: no None
 * @param {string} options.label - Label text; '' for none, where `ariaLabel` names the box
 * @param {string} options.ariaLabel - What the list is of: names its options, and the box where it has no label
 * @param {string} options.id - Element ID the box, its list and its container are named by
 * @param {string} options.nothingListed - What an empty list says
 * @param {(typed: string, again: () => void) => string} options.nothingMatches - What the list says of a name nothing
 *   matches; `again` has it asked again, once more is known
 * @param {GeneFeatures} [options.features] - Of a list of genes: those of its last entries that are features of other modalities
 * @param {import('../../../../data/gene-names.js').GeneIdentities} [options.identities] - Of genes: what they are known by beside their keys
 * @param {typeof import('../../../../data/library/dataset-common-names.js').readCommonNames|null} [options.readNames] - Of genes: reads
 *   their common names (`PD-1`), which find them too
 * @param {Promise<void>|null} [options.listing] - Of genes: settles once the features of other modalities are listed, or cannot be
 * @param {() => void} [options.onNaming] - Enter waits for names still read (`naming`); `onChange` follows, or nothing is chosen
 * @returns {{root: HTMLElement, select: (key: string) => void, list: (offered: {entries: ReadonlyArray<{key: string, label?: string}>, features?: GeneFeatures}) => void, naming: () => Promise<void>|null, giveUp: () => void, destroy: () => void}}
 *   `select` shows another key as chosen, without `onChange`; `list` offers other entries, a search under way among them too;
 *   `naming` settles once an Enter that waits is answered, null when none does; `giveUp` ends its waiting with nothing chosen;
 *   `destroy`: the list goes, and nothing read for it any more is drawn in it
 */
export function createSearchableSelector({ entries: given, features: givenFeatures = [], onChange, prefetch = null, selectedValue = '', required = false, label, ariaLabel, id, nothingListed, nothingMatches, identities = undefined, readNames = null, listing = null, onNaming = () => {} }) {
  // Prefetch on intent (utils/intent-prefetch.js): an entry kept active or
  // under the pointer is loaded before it is chosen.
  const intent = prefetch === null ? null : createIntentPrefetcher(prefetch);
  const intendOption = element => {
    const key = element?.dataset.optionKey;
    if (intent !== null && key) intent.intend(key);
  };
  const labelOf = entry => entry.label ?? entry.key;
  let entries = given;
  let features = givenFeatures;
  const life = new AbortController();

  const wrapper = document.createElement('div');
  wrapper.className = 'searchable-dropdown';

  // Search input - styled like obs-select.
  // The list takes Enter, Escape and the arrow keys and carries combobox
  // semantics, so an entry is picked without a pointer.
  const input = document.createElement('input');
  input.type = 'text';
  input.id = `${id}-search`;
  input.className = 'obs-select';
  input.placeholder = 'None';
  input.autocomplete = 'off';
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', `${id}-dropdown`);
  if (!label) input.setAttribute('aria-label', ariaLabel);

  // Dropdown list
  const dropdown = document.createElement('div');
  dropdown.id = `${id}-dropdown`;
  dropdown.className = 'dropdown-list';
  dropdown.setAttribute('aria-label', `${ariaLabel} options`);
  dropdown.hidden = true;

  let chosen = '';
  /** What the box shows of the key chosen: its entry's label, or the key of one the list does not hold. */
  let chosenLabel = '';

  /**
   * One windowed combobox list (ui/components/windowed-listbox.js): option 0
   * is None (where nothing need be chosen), then every entry that matches the
   * search, in the list's order.
   * The chosen entry (None when there is none) is marked `selected`.
   */
  /** @type {ReadonlyArray<{key: string, label?: string, called?: import('../../../../data/library/common-names.js').CommonName|null}>} Matches of the current search. */
  let matches = [];

  /** The options before the matches: None, or nothing. */
  const before = required ? 0 : 1;
  const optionKey = index => (index < before ? '' : matches[index - before].key);

  const optionList = createWindowedListbox({
    input,
    listbox: dropdown,
    idPrefix: `${id}-option`,
    buildOption: index => {
      const item = document.createElement('div');
      item.className = index < before ? 'dropdown-item text-tertiary' : 'dropdown-item';
      if (optionKey(index) === chosen) item.classList.add('selected');
      item.dataset.optionKey = optionKey(index);
      item.textContent = index < before ? 'None' : labelOf(matches[index - before]);
      const called = index < before ? null : matches[index - before].called ?? null;
      if (called !== null) {
        const goesBy = document.createElement('span');
        goesBy.className = 'dropdown-item-note';
        goesBy.textContent = commonNameNote(called);
        item.append(' ', goesBy);
        item.title = commonNameTitle(called);
      }
      return item;
    },
    // Left, the box says what is chosen again, or what is being chosen.
    onLeave: () => {
      closeDropdown();
      showChosen();
    },
    onActive: index => {
      if (intent !== null && index >= before) intent.intend(optionKey(index));
    },
  });

  const showChosen = () => {
    input.value = entered?.typed ?? chosenLabel;
    // Emptied for a search, the box says beneath what is chosen still.
    if (required) input.placeholder = chosenLabel;
    input.classList.toggle('has-selection', chosen !== '');
  };

  const isOpen = () => !dropdown.hidden;

  /** Take `key` as chosen: what the box shows once its list is closed. */
  const choose = key => {
    chosen = key;
    const entry = key === '' ? null : entries.find(each => each.key === key) ?? { key };
    chosenLabel = entry === null ? '' : labelOf(entry);
  };

  const commit = key => {
    giveUp();
    // A prefetch of this entry is the load its choice joins; any other is no
    // longer wanted.
    if (intent !== null && intent.current() !== key) intent.cancel();
    choose(key);
    closeDropdown();
    showChosen();
    onChange(key);
  };

  function closeDropdown() {
    dropdown.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    optionList.setActive(-1);
    commonNames?.closed();
  }

  /** The name Enter was pressed on that waits for names still read: `read` settles once it is answered or given up. @type {{typed: string, read: Promise<void>, over: () => void}|null} */
  let entered = null;
  /** Nothing waits any more. */
  function giveUp() {
    const was = entered;
    entered = null;
    was?.over();
  }
  /** Whether the features of other modalities are still to be listed. */
  let listsMore = listing !== null;

  /**
   * What a search looks through (`utils/gene-lookup.js`), lower-cased once per
   * list, so a keystroke allocates nothing per entry: of genes their names and
   * those of other modalities' features, whatever stands beside them in the
   * list (`CD3 · prot`); of any other list what it shows.
   */
  const searchedOf = () => {
    const named = features.length === 0 ? entries : entries.slice(0, entries.length - features.length);
    const keys = named.map(identities === undefined ? labelOf : entry => entry.key);
    return { keys, loweredKeys: keys.map(key => key.toLowerCase()), features, others: identities === undefined ? null : otherNamesOf(keys, identities) };
  };
  let searched = searchedOf();
  const commonNames = readNames === null ? null : createCommonNamesLookup({
    genes: () => ({ names: searched.keys, identities }),
    onRead: () => searchAgain(),
    signal: life.signal,
    read: readNames,
  });
  /** The open search again, with what was read since; the entry the person has moved to stays the active one, wherever it is listed now. */
  const searchAgain = () => optionList.whenNotPressed(() => {
    if (life.signal.aborted || !isOpen() || !isSearching()) return;
    const at = optionList.getActiveIndex();
    const moved = at >= before && at !== byDefault ? matches[at - before].key : null;
    openDropdown();
    if (moved !== null) optionList.setActive(matches.findIndex(({ key }) => key === moved) + before);
  });
  void listing?.then(() => {
    listsMore = false;
    searchAgain();
  });

  /** What `typed` finds: what is known of the common names (null: an entry is named so), whether Enter waits for more, and the matches. */
  const finds = typed => {
    const itself = isListed(searched, typed);
    if (itself) commonNames?.leave();
    const known = itself ? null : commonNames?.ask() ?? null;
    return { known, awaited: !itself && (listsMore || known?.awaited === true), ...rankGenesNamed({ ...searched, commonNames: known?.names }, typed) };
  };

  /** Enter on a name that may be one still read: chosen once every one is, or said why nothing is. */
  const awaitNames = async () => {
    let over = () => {};
    const mine = { typed: input.value.trim(), read: /** @type {Promise<void>} */ (new Promise(resolve => { over = () => resolve(undefined); })), over };
    giveUp();
    entered = mine;
    onNaming();
    openDropdown();
    let found = finds(mine.typed);
    while (entered === mine && found.awaited) {
      await (listsMore ? listing : commonNames?.whenRead());
      found = finds(mine.typed);
    }
    if (entered !== mine) return;
    // The person who moved to an entry since chooses there.
    if (isOpen() && optionList.getActiveIndex() >= 0 && optionList.getActiveIndex() !== byDefault) {
      giveUp();
      return;
    }
    if (found.chosen !== null) {
      const { key } = entries[found.matches[found.chosen].position];
      commit(key);
      if (found.known?.unread) notices.info(`${mine.typed} was taken as ${chosenLabel}. ${UNREAD_NAMES_LINE}`, { category: 'analysis' });
      return;
    }
    giveUp();
    if (isOpen()) openDropdown();
    else {
      showChosen();
      const why = describeCommonName(mine.typed, found.meant) ?? nothingMatches(mine.typed, () => {});
      notices.info(found.known?.unread ? `${why} ${UNREAD_NAMES_LINE}` : why, { category: 'analysis' });
    }
  };

  /** The entry of the open search that Enter takes with nothing done in the list; -1 for none. */
  let byDefault = -1;

  /** Whether the box holds what is looked for, not what is chosen. */
  const isSearching = () => input.value.trim().length > 0 && !(chosen !== '' && input.value === chosenLabel);

  /**
   * Open the list for the search in the input (every entry while the input
   * is empty or shows the chosen one), best match first
   * (`utils/gene-lookup.js`). What Enter would choose is active: the best
   * match of what is typed, else the chosen entry wherever it is listed, else
   * None. (A name typed is active over None, so Enter takes it and does not
   * clear the choice; a common name of several genes makes none active, and
   * a line says to choose one; nor is one while the name may be another's
   * still read.)
   */
  const openDropdown = () => {
    dropdown.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    const filter = input.value.trim();
    const searching = isSearching();
    if (!searching) commonNames?.leave();
    const found = searching ? finds(filter) : null;
    matches = found === null ? entries : found.matches.map(({ position, called }) => ({ ...entries[position], called }));
    const reading = found?.awaited === true && (entered !== null || matches.length === 0) ? READING_NAMES_LINE : null;
    const line = found?.known?.said ?? reading ?? (found === null ? null : describeCommonName(filter, found.meant));

    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dropdown-no-results';
      empty.textContent = searching
        ? [line, found.awaited ? null : nothingMatches(filter, () => {
          if (isOpen() && input.value.trim() === filter) openDropdown();
        })].filter(Boolean).join(' ')
        : nothingListed;
      empty.setAttribute('role', 'option');
      empty.setAttribute('aria-disabled', 'true');
      empty.setAttribute('aria-selected', 'false');
      optionList.showMessage(empty);
      return;
    }

    optionList.reset(matches.length + before, { note: line });
    if (found !== null) {
      byDefault = found.chosen === null || found.awaited ? -1 : found.chosen + before;
      optionList.setActive(byDefault);
      return;
    }
    const currentIndex = chosen === '' ? -1 : matches.findIndex(match => match.key === chosen);
    optionList.setActive(currentIndex >= 0 ? currentIndex + before : 0);
  };

  dropdown.addEventListener('pointerover', (e) => {
    const item = e.target instanceof Element
      ? e.target.closest('.dropdown-item[data-option-key]')
      : null;
    if (item !== null && dropdown.contains(item)) intendOption(item);
  });

  // One delegated listener commits whichever option the pointer pressed.
  dropdown.addEventListener('mousedown', (e) => {
    const item = e.target instanceof Element
      ? e.target.closest('.dropdown-item[data-option-key]')
      : null;
    if (item === null || !dropdown.contains(item)) return;
    commit(item.dataset.optionKey);
  });

  /** The box emptied for a search, what is chosen remembered, and the whole list open. */
  const startSearch = () => {
    if (chosen !== '') {
      input.value = '';
    }
    openDropdown();
  };
  input.addEventListener('focus', () => {
    // Given back by the page (the form was drawn again), the focus starts no search.
    if (!isFocusGiven(input)) startSearch();
  });
  // The box keeps the focus once an entry is chosen: a click on it opens the list again.
  input.addEventListener('click', () => {
    if (!isOpen()) startSearch();
  });

  input.addEventListener('input', () => {
    giveUp();
    openDropdown();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!isOpen()) return;
      event.preventDefault();
      giveUp();
      closeDropdown();
      showChosen();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      // A list closed, or showing why nothing matches, is opened on what is
      // typed: Enter never leaves the box as if nothing happened.
      if (!isOpen()) {
        if (input.value === chosenLabel) return;
        openDropdown();
      }
      if (optionList.getActiveIndex() < 0) {
        if (isSearching() && finds(input.value.trim()).awaited) void awaitNames();
        return;
      }
      commit(optionKey(optionList.getActiveIndex()));
      return;
    }
    optionList.handleKeydown(event, { isOpen, open: openDropdown });
  });

  const container = label
    ? createField({ label, control: input, className: 'field-select' })
    : document.createElement('div');
  if (!label) container.className = 'control-block field-select';
  container.id = `${id}-container`;
  if (label) input.replaceWith(wrapper);
  wrapper.appendChild(input);
  wrapper.appendChild(dropdown);
  if (!label) container.appendChild(wrapper);

  choose(selectedValue);
  showChosen();

  return {
    root: container,
    select: key => {
      if (key === chosen) return;
      giveUp();
      choose(key);
      // A search under way is the person's: its box takes the choice when it closes.
      if (!isOpen()) showChosen();
    },
    list: offered => {
      ({ entries, features = [] } = offered);
      searched = searchedOf();
      commonNames?.forget();
      choose(chosen);
      if (isOpen()) openDropdown();
      else showChosen();
    },
    naming: () => entered?.read ?? null,
    giveUp: () => {
      if (entered === null) return;
      giveUp();
      if (!isOpen()) showChosen();
    },
    destroy: () => {
      giveUp();
      life.abort();
    },
  };
}

/**
 * The searchable dropdown of the dataset's genes.
 * @param {Object} options
 * @param {ReadonlyArray<{key: string, label?: string}>} options.genes - The genes, then the features of other modalities (`data/named-gene.js` `geneChoices`)
 * @param {GeneFeatures} [options.features] - Those features
 * @param {Function} options.onChange - Callback when selection changes
 * @param {((gene: string, signal: AbortSignal) => Promise<unknown>)|null} [options.prefetch]
 *   Loads a gene the user is about to choose (see utils/intent-prefetch.js)
 * @param {((names: string[], options: {signal: AbortSignal}) => Promise<import('../../../ui/components/gene-names-offer.js').GeneNamesChoice|null>)|null} [options.findNames] -
 *   Where a name no gene has is in the file (`DataState.findGeneNamesChoice`)
 * @param {typeof import('../../../../data/library/dataset-common-names.js').readCommonNames|null} [options.readNames] - Reads the common
 *   names of genes (`PD-1`), which find them too; without it they are found by their own names
 * @param {Promise<void>|null} [options.listing] - Settles once the features of other modalities are listed, or cannot be
 * @param {() => void} [options.onNaming] - Enter waits for names still read
 * @param {string} options.selectedValue - Currently selected gene
 * @param {string} options.label - Label text
 * @param {string} [options.ariaLabel] - What the box is named by without a label
 * @param {string} options.id - Element ID
 * @param {import('../../../../data/gene-names.js').GeneIdentities} [options.identities] - What the genes are known by beside their names
 * @returns {ReturnType<typeof createSearchableSelector>}
 */
export function createGeneExpressionSelector({ genes = [], features = [], identities = undefined, onChange = () => {}, prefetch = null, findNames = null, readNames = null, listing = null, onNaming = () => {}, selectedValue = '', label = 'Gene expression', ariaLabel = 'Gene expression', id = 'analysis-gene-expression' } = {}) {
  let foundElsewhere = () => {};
  const lookup = findNames === null ? null : createGeneNamesLookup({ find: findNames, onFound: () => foundElsewhere() });
  return createSearchableSelector({
    entries: genes,
    features,
    identities,
    readNames,
    listing,
    onNaming,
    onChange,
    prefetch,
    selectedValue,
    label,
    ariaLabel,
    id,
    nothingListed: 'This dataset has no gene expression.',
    nothingMatches: (typed, again) => {
      foundElsewhere = again;
      const found = lookup?.ask([typed]) ?? null;
      return found === null ? describeUnavailableGene(typed, { kind: 'absent' }) : describeGeneNamesPlace(typed, true, found);
    },
  });
}

// =============================================================================
// PLOT TYPE SELECTOR
// =============================================================================

/**
 * Create a simple plot type dropdown - minimal design
 * @param {Object} options
 * @param {string} options.dataType - Current data type
 * @param {string} options.selectedId - Currently selected plot type
 * @param {Function} options.onChange - Callback when selection changes
 * @returns {HTMLElement}
 */
export function createPlotTypeSelector(options = {}) {
  const { dataType = 'categorical', selectedId = '', onChange, id = 'analysis-plot-type' } = options;

  const select = document.createElement('select');
  select.id = id;
  select.className = 'obs-select';

  // Get compatible plot types
  const plotTypes = PlotRegistry.getForDataType(dataType);

  if (plotTypes.length === 0) {
    const noneOption = document.createElement('option');
    noneOption.value = '';
    noneOption.textContent = 'No plots available';
    select.appendChild(noneOption);
    setControlAvailability(select, 'no plot shows this kind of data');
  } else {
    plotTypes.forEach(pt => {
      const option = document.createElement('option');
      option.value = pt.id;
      option.textContent = pt.name;
      if (pt.id === selectedId || (!selectedId && pt === plotTypes[0])) {
        option.selected = true;
      }
      select.appendChild(option);
    });
  }

  select.addEventListener('change', () => {
    if (onChange) onChange(select.value);
  });

  return createField({ label: 'Plot type', control: select, className: 'field-select' });
}
