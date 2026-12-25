/**
 * @fileoverview Named gene sets, edited as chips: type a gene (the dataset's
 * genes are suggested as you type), paste a list (commas, semicolons,
 * spaces, tabs or new lines), import a file (`.txt`, `.csv`, `.tsv`,
 * `.gmt`), take a published set of the library, the markers of a marker genes
 * result or the sets a notebook pushed, and export the sets as a GMT file.
 *
 * Each set is a collapsible row: its name, its gene count, and an amber
 * "2 not found" chip naming the genes the dataset does not have. Those are
 * kept in the set (a session restores them as typed) and left out of the
 * analysis, which lists them in its result. Where another column of the
 * file holds them (`gene-names-offer.js`), a line under the sets says so.
 *
 * For an analysis that draws features of other modalities beside the genes
 * (`features`), the search lists them after the genes, each with its modality
 * ("CD4 · prot"), and one is held by the name every action takes it by
 * (`prot:CD4`). A name typed, pasted or imported that no gene has and a
 * feature does becomes that one (`PDL1`: `prot:PDL1`); a gene and a protein of
 * one name are the gene, unless the protein is chosen.
 *
 * A common name typed, pasted or imported (`PD-1`), which neither a gene nor
 * such a feature has, becomes its gene (`PDCD1`, the name written beside it),
 * so that what is run, recorded and exported names the gene; one of several
 * genes stays as it is typed, and is said to be (`common-names-lookup.js`).
 * Enter on a name typed takes what the list finds best for it (`MS4`: MS4A1),
 * once every name it could be is read: until then none stands ready for it.
 * The names of a published set are genes', and stay.
 *
 * What a person gives is handed on (`onChange`) by those names, once: while
 * the names it needs are still read it is drawn and waits (`naming`), so that
 * no run and no record in between is of a name the data do not have.
 *
 * Value: `[{ name, genes }]` (the `gene-sets` option kind of
 * `options/option-schema.js`); genes are kept as typed, matched to the
 * dataset by `shared/gene-sets.js` `resolveGenes`. A set of the library keeps
 * the file it is from (`library`), which its result cites, until a gene of it
 * is added or removed: it is then the person's own. Of an option of one set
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
import { describeCommonName, isListed, otherNamesOf, rankGenesNamed } from '../../../utils/gene-lookup.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { notices } from '../../../../utils/notices.js';
import { createWindowedListbox } from '../../../ui/components/windowed-listbox.js';
import { UNREAD_NAMES_LINE, createCommonNamesLookup } from '../../../ui/components/common-names-lookup.js';
import { commonNameNote, commonNameTitle } from '../../../../data/library/common-names.js';
import { createGeneNamesLookup, describeGeneNamesPlace } from '../../../ui/components/gene-names-offer.js';
import { parseGeneFile, parseGeneText } from '../../../../data/gene-sets/gene-set-files.js';
import { sharedNameText } from '../../../../data/gene-names.js';
import { formatGmt } from '../../../../data/gene-sets/gmt.js';
import { libraryValueName } from '../../../../data/library/library-value.js';
import { createGeneIndex, resolveGenes } from '../../shared/gene-sets.js';
import { nounOf } from '../../data/named-gene.js';
import { downloadBlob } from '../../../utils/download.js';
import { writeText } from '../../../utils/dom-utils.js';
import { focusField, refuseEntry } from '../../../ui/core/focus-field.js';
import { createPressHold, pressEnded } from '../../../ui/core/press-hold.js';
import { bindListKeys, focusRowControl, focusedRowControl } from '../../../ui/components/list-keys.js';
import { createLibrarySetPicker } from './library-set-picker.js';

/** A gene of a set, as the arrows go through them. */
const CHIP = '.gene-chip';

/** How many of a set's names are of each kind: "5 genes", "2 proteins". @param {string[]} nouns @returns {string[]} */
function countsBy(nouns) {
  const kinds = [...new Set(nouns)];
  return (kinds.length === 0 ? ['gene'] : kinds).map(kind => formatCountOf(nouns.filter(noun => noun === kind).length, kind));
}

/** @typedef {{name: string, genes: string[], library?: import('../../../../data/library/library-value.js').LibraryValue}} GeneSet */

/**
 * The features of other modalities, as the analysis takes them.
 *
 * @typedef {Object} GeneFeatures
 * @property {() => boolean} proteins - Whether proteins are among them, or are the genes
 * @property {() => ReadonlyArray<import('../../../state/managers/modality-features.js').SearchableFeature>} list - Those whose names are read
 * @property {() => Promise<void>|null} read - Reads the names; null when they are read
 * @property {(names: ReadonlyArray<string>) => Map<string, string>} named - Those of `names` no gene has and a feature does, by the feature's name
 */

/** A set of its own from one offered or given. @returns {GeneSet} */
const copyOf = ({ name, genes, library }) => ({ name: String(name), genes: [...genes], ...(library === undefined ? {} : { library }) });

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
 * @param {((names: string[], options: {signal: AbortSignal}) => Promise<import('../../../ui/components/gene-names-offer.js').GeneNamesChoice|null>)|null} [options.findNames] -
 *   Where the names no gene has are in the file (`DataState.findGeneNamesChoice`); without it nothing is said of them
 * @param {GeneFeatures|null} [options.features] - The features of other modalities a set may hold; without it, none
 * @param {typeof import('../../../../data/library/dataset-common-names.js').readCommonNames|null} [options.readNames] - Reads the common
 *   names of genes (`PD-1`); without it genes are found by their own names
 * @param {(() => ('human'|'mouse'|null))|null} [options.getOrganism] - What the dataset's genes look like, for the order of
 *   the library's collections; without it the library is not offered
 * @param {boolean} [options.single] - One set, not a list of them
 * @param {(value: any) => void} [options.onChange] - The value: the sets, or of one set that set
 * @param {() => void} [options.onNaming] - What was given waits for names still read (`naming`); `onChange` follows
 * @returns {{ root: HTMLDivElement, getValue: () => any, setValue: (value: any) => void,
 *   naming: () => Promise<void>|null, handOn: () => void, refresh: () => void, destroy: () => void }}
 */
export function createGeneSetEditor({
  value: initialValue = [],
  getGenes,
  getIdentities = null,
  getMarkerSets = null,
  getNotebookSets = null,
  getBuiltInSets = null,
  findNames = null,
  features = null,
  readNames = null,
  getOrganism = null,
  single = false,
  onChange = null,
  onNaming = null,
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
  if (getOrganism !== null && typeof getOrganism !== 'function') {
    throw new TypeError('Gene set editor getOrganism must be a function or null');
  }
  /** The one set of a single editor before any is chosen. */
  const UNNAMED = 'Gene list';
  const abort = new AbortController();
  const { signal } = abort;

  /** @type {GeneSet[]} */
  let sets = [];
  /** Sets whose rows are open, by position. */
  let openRows = new Set([0]);
  let index = null;
  let others = null;
  let geneNames = [];

  const root = document.createElement('div');
  root.className = 'gene-set-editor';
  const rowsEl = document.createElement('div');
  rowsEl.className = 'gene-set-rows';
  /** Where the names not found are, once the file has said it. */
  const elsewhere = document.createElement('p');
  elsewhere.className = 'field-help';
  elsewhere.setAttribute('role', 'status');
  elsewhere.hidden = true;
  const footer = document.createElement('div');
  footer.className = 'gene-set-actions';
  const whenNotPressed = createPressHold(rowsEl, signal);
  root.append(rowsEl, elsewhere, footer);
  /** The names of any set no gene has, as the rows are drawn. */
  const missingOfAll = new Set();
  const lookup = findNames === null ? null : createGeneNamesLookup({ find: findNames, onFound: () => showElsewhere(), signal });

  const commonNames = readNames === null ? null : createCommonNamesLookup({
    genes: () => ({ names: geneIndex().names, identities: getIdentities?.() ?? undefined }),
    onRead: () => redrawSuggestions(),
    signal,
    read: readNames,
  });
  /** The common name each gene was given by here, for as long as the editor stands. @type {Map<string, import('../../../../data/library/common-names.js').CommonName>} */
  const givenBy = new Map();
  /** The suggestions open now, drawn again with what is read meanwhile. */
  let redrawSuggestions = () => {};

  /** What the names nothing in the data has are common names of, by name. @type {Map<string, import('../../../../data/library/common-names.js').CommonName[]>} */
  const meantBy = new Map();

  /** Whether `names` lists the same genes as the index was built from. */
  const sameNames = names => names === geneNames
    || (Array.isArray(names) && names.length === geneNames.length && names.every((name, i) => name === geneNames[i]));

  const geneIndex = () => {
    const names = getGenes();
    if (index === null || !sameNames(names)) {
      geneNames = names;
      // A gene is matched by its identifier or its name (`geneIdentities`).
      const identities = getIdentities?.() ?? null;
      index = createGeneIndex(names, identities);
      others = identities === null ? null : otherNamesOf(names, identities);
    }
    return index;
  };

  /** The editor's value: the sets, or of a single editor its one set. */
  const valueOf = () => structuredClone(single ? sets[0] : sets);
  /** The sets given and not handed on yet, for names still read: `read` settles once they are, `over` settles it. @type {{read: Promise<void>, over: () => void}|null} */
  let held = null;
  const release = () => {
    const was = held;
    held = null;
    was?.over();
  };
  const handOn = () => {
    release();
    onChange?.(valueOf());
  };
  /** The sets changed: handed on, once the names they were given are those of the data. */
  const emit = () => {
    if (toName.size === 0 && lookedUp === 0) {
      handOn();
      return;
    }
    if (held !== null) return;
    let over = () => {};
    const read = new Promise(resolve => { over = () => resolve(undefined); });
    held = { read, over };
    onNaming?.();
  };

  /** The names a set was given that were taken for a feature's, by that one: for as long as the editor stands. @type {Map<string, string>} */
  const givenAs = new Map();
  /** The sets given names while the features' are read. @type {Set<GeneSet>} */
  const toName = new Set();
  /** How many looks for what common names mean wait for the names to be read. */
  let lookedUp = 0;
  let readingFeatures = false;
  let known = { of: /** @type {ReadonlyArray<Object>|null} */ (null), byName: new Map() };

  /** The features by name; none until their names are read (`readFeatures`). @returns {Map<string, import('../../../state/managers/modality-features.js').SearchableFeature>} */
  const featuresByName = () => {
    const listed = features?.list() ?? [];
    if (known.of !== listed) known = { of: listed, byName: new Map(listed.map(feature => [feature.name, feature])) };
    return known.byName;
  };

  /**
   * What `reading` answers, once no press in the rows is under way: names that land draw the rows again, and may make two genes
   * one, while a gene's × removes by place.
   */
  const landed = reading => reading.then(answer => pressEnded(rowsEl).then(() => answer));

  /** The sets drawn again with more known of their names; a name being typed is looked for among them too. */
  const drawAgain = changed => {
    render();
    const input = /** @type {HTMLInputElement[]} */ ([...rowsEl.querySelectorAll('.gene-set-input input')]).find(each => each === document.activeElement);
    if (input !== undefined && input.value.length > 0) input.dispatchEvent(new Event('input'));
    if (changed || held !== null) emit();
  };

  /** Reads the features' names where they are not, once at a time, and draws the sets again with them; whether they are being read. */
  const readFeatures = () => {
    const reading = readingFeatures ? null : features?.read() ?? null;
    if (reading === null) return readingFeatures;
    readingFeatures = true;
    void landed(reading).then(() => {
      readingFeatures = false;
      if (signal.aborted) return;
      const waiting = [...toName];
      toName.clear();
      drawAgain(takeNames(waiting));
    });
    return true;
  };

  /** The names of a set that nothing in the data has: no gene, and no feature by the name it is held by. */
  const unnamedOf = set => resolveGenes(set.genes, geneIndex()).unmatched.filter(name => !featuresByName().has(name));

  /** `given` with each name `ownOf` answers another for as that one, once, but for the sets that went or are published; whether any was. */
  const renameIn = (given, ownOf) => {
    let changed = false;
    for (const set of given) {
      if (set.library !== undefined || !sets.includes(set)) continue;
      const own = ownOf(set);
      if (own.size === 0) continue;
      changed = true;
      set.genes = [...new Set(set.genes.map(gene => own.get(gene) ?? gene))];
    }
    return changed;
  };

  /** The names Enter was pressed on in each set while names they could be are read: each is then taken as Enter takes it in the list. @type {Map<GeneSet, Set<string>>} */
  const enteredIn = new Map();

  /** What a name is looked for among (`utils/gene-lookup.js`), and what is found at a place of it: the name a set holds it by. */
  const searched = () => {
    const { names, lowered } = geneIndex();
    const listed = features?.list() ?? [];
    return { of: { keys: names, loweredKeys: lowered, features: listed, others }, at: position => (position < names.length ? names[position] : listed[position - names.length].name) };
  };

  /** The names of these sets that a feature has and no gene, as the feature is named; whether any was. */
  const nameFeaturesOf = given => features !== null && renameIn(given, set => {
    const named = features.named(set.genes);
    for (const [asked, name] of named) givenAs.set(name, asked);
    return named;
  });

  /**
   * Those that are a common name of one gene of the data as that gene, and those Enter was pressed on as the best match, now or
   * once the common names are read; whether any was now.
   */
  const nameGenesOf = given => {
    const rename = names => renameIn(given, set => {
      const own = new Map();
      for (const name of unnamedOf(set)) {
        const { of, at } = searched();
        const { matches, chosen } = enteredIn.get(set)?.has(name) ? rankGenesNamed({ ...of, commonNames: names }, name) : { matches: [], chosen: null };
        if (chosen !== null) {
          const { position, called } = matches[chosen];
          if (called !== null) givenBy.set(at(position), called);
          own.set(name, at(position));
          if (commonNames?.ask().unread) notices.info(`${name} was taken as ${at(position)}. ${UNREAD_NAMES_LINE}`, { category: 'calculation' });
          continue;
        }
        const meant = names?.called(name) ?? [];
        if (meant.length === 1 && meant[0].gene !== null) {
          givenBy.set(meant[0].gene, meant[0]);
          own.set(name, meant[0].gene);
        } else if (meant.length > 0) meantBy.set(name, meant);
      }
      enteredIn.delete(set);
      return own;
    });
    if (commonNames === null) return rename(null);
    const { names } = commonNames.ask();
    if (names !== null) return rename(names);
    lookedUp += 1;
    void landed(commonNames.whenRead()).then(read => {
      lookedUp -= 1;
      if (signal.aborted) return;
      const changed = rename(read);
      if (read !== null || changed) drawAgain(changed);
      else if (held !== null) emit();
    });
    return false;
  };

  /**
   * Sets a person just gave names to, by the names the data have: a feature's
   * that no gene has, else the gene a common name is of; at once where those
   * names are read, else once they are. A set nobody touched (a session's)
   * and a published one stay as they are. Whether any changed now.
   *
   * @param {ReadonlyArray<GeneSet>} given
   * @returns {boolean}
   */
  function takeNames(given) {
    const changed = nameFeaturesOf(given);
    const left = given.filter(set => set.library === undefined && unnamedOf(set).length > 0);
    if (left.length === 0) {
      for (const set of given) enteredIn.delete(set);
      return changed;
    }
    // What a protein is called is no common name of a gene: those wait until the proteins are known.
    if (readFeatures()) {
      for (const set of left) toName.add(set);
      return changed;
    }
    return nameGenesOf(left) || changed;
  }

  const uniqueSetName = base => {
    const names = new Set(sets.map(set => set.name));
    let name = base;
    for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
    return name;
  };

  /** A set's genes changed by the person: it is no longer the library's. */
  const changeGenes = (set, genes) => {
    set.genes = genes;
    delete set.library;
  };

  const addGenes = (setIndex, genes) => {
    const set = sets[setIndex];
    const joined = [...new Set([...set.genes, ...genes])];
    if (joined.length > set.genes.length) {
      changeGenes(set, joined);
      takeNames([set]);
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
    input.placeholder = features?.proteins() === true ? 'Add genes or proteins' : 'Add or paste genes';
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

    /** @type {Array<{gene: string, label: string, called: import('../../../../data/library/common-names.js').CommonName|null}>} */
    let matches = [];
    /** Whether the name typed is of several genes, one of which is theirs to choose. */
    let several = false;
    /** The gene of the set the name typed is of: typed again it adds nothing, least of all a gene named a little like it. @type {string|null} */
    let already = null;
    /** Whether the name typed may be one still read: Enter takes it as it is, and what it is once they are. */
    let awaited = false;
    /** The entry Enter takes with nothing done in the list; -1 for none. */
    let byDefault = -1;
    const list = createWindowedListbox({
      input,
      listbox,
      idPrefix: `${listbox.id}-option`,
      buildOption: i => {
        const item = document.createElement('div');
        item.className = 'dropdown-item';
        const { gene, label, called } = matches[i];
        item.dataset.optionKey = gene;
        item.textContent = label;
        if (called !== null) {
          const goesBy = document.createElement('span');
          goesBy.className = 'dropdown-item-note';
          goesBy.textContent = commonNameNote(called);
          item.append(' ', goesBy);
          item.title = commonNameTitle(called);
        }
        return item;
      },
      onLeave: () => {
        closeList();
        commonNames?.closed();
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
      several = false;
      already = null;
      awaited = false;
      if (query.length === 0 || /[\s,;]/.test(input.value.trim())) {
        closeList();
        return;
      }
      const present = new Set(sets[setIndex].genes);
      const readsFeatures = readFeatures();
      const { of, at } = searched();
      const typed = input.value.trim();
      const itself = isListed(of, typed);
      const known = commonNames === null || itself ? { names: null, said: null, awaited: false } : commonNames.ask();
      awaited = !itself && (readsFeatures || known.awaited);
      const ranked = rankGenesNamed({ ...of, commonNames: known.names }, typed);
      const suggested = ranked.matches.map(({ position, called }) => {
        if (position < of.keys.length) return { gene: at(position), label: at(position), called };
        const { name, feature, modality } = of.features[position - of.keys.length];
        return { gene: name, label: `${feature} · ${modality}`, called };
      });
      matches = suggested.filter(({ gene }) => !present.has(gene));
      several = ranked.meant.length > 1;
      const first = ranked.chosen === null ? null : suggested[ranked.chosen];
      if (first !== null && present.has(first.gene) && (first.called === null ? itself : !first.called.begins)) already = first.gene;
      redrawSuggestions = () => list.whenNotPressed(() => {
        if (document.activeElement !== input) return;
        // The entry the person has moved to stays the active one, wherever the names put it.
        const active = list.getActiveIndex();
        const moved = active >= 0 && active !== byDefault ? matches[active].gene : null;
        openList();
        if (moved !== null) list.setActive(matches.findIndex(({ gene }) => gene === moved));
      });
      if (matches.length === 0) {
        closeList();
        return;
      }
      listbox.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      list.reset(matches.length, { note: known.said ?? (already === null ? describeCommonName(input.value.trim(), ranked.meant) : `${already} is in the set.`) });
      byDefault = ranked.chosen === null || already !== null || awaited ? -1 : 0;
      list.setActive(byDefault);
    };
    /** @param {string} text @param {boolean} [entered] - One name, taken as Enter takes it in the list once it is known what it is */
    const commitText = (text, entered = false) => {
      const genes = parseGeneText(text);
      input.value = '';
      closeList();
      if (entered) enteredIn.set(sets[setIndex], new Set([...enteredIn.get(sets[setIndex]) ?? [], ...genes]));
      if (genes.length > 0) addGenes(setIndex, genes);
    };
    /** One of the list, whose name may hold what tells the names of a text apart, with the common name it was found by. */
    const commitGene = at => {
      const { gene, called } = matches[at];
      if (called !== null) givenBy.set(gene, called);
      input.value = '';
      closeList();
      addGenes(setIndex, [gene]);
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
        const one = !/[\s,;]/.test(input.value.trim());
        if (one && isOpen() && active >= 0) commitGene(active);
        else if (one && already !== null) commitText('');
        // Of several genes, one is chosen in the list.
        else if (!(one && isOpen() && several)) commitText(input.value, one && awaited);
        return;
      }
      if (event.key === 'Backspace' && input.value.length === 0 && sets[setIndex].genes.length > 0) {
        changeGenes(sets[setIndex], sets[setIndex].genes.slice(0, -1));
        render();
        emit();
        focusGeneInput(setIndex);
        return;
      }
      list.handleKeydown(event, { isOpen, open: openList });
    }, { signal });
    listbox.addEventListener('mousedown', event => {
      const item = event.target instanceof Element ? event.target.closest('.dropdown-item[data-option-key]') : null;
      const at = item === null ? -1 : matches.findIndex(({ gene }) => gene === item.dataset.optionKey);
      if (at < 0) return;
      commitGene(at);
      focusField(input);
    }, { signal });
    return wrapper;
  };

  const buildRow = (set, setIndex) => {
    const resolution = resolveGenes(set.genes, geneIndex());
    const severalBy = new Map(resolution.ambiguous.map(({ requested, candidates }) => [requested, `${requested} may be ${candidates.join(' or ')}`]));
    const byName = featuresByName();
    // A name a feature has is drawn as that one: chosen so, or (of no published set) as it was given.
    const takenAs = new Map([...(set.library === undefined ? features?.named(resolution.unmatched) ?? [] : []), ...resolution.unmatched.filter(name => byName.has(name)).map(name => /** @type {const} */ ([name, name]))]);
    if (resolution.unmatched.length > takenAs.size) readFeatures();
    const nowhere = resolution.unmatched.filter(name => !takenAs.has(name));
    const missing = [...nowhere, ...severalBy.keys()];
    const renamedBy = new Map(resolution.renamed.map(entry => [entry.requested, entry.gene]));
    const missingSet = new Set(missing);
    for (const gene of missing) missingOfAll.add(gene);
    const sharedBy = new Map(resolution.shared.map(name => [name.requested, name]));

    // One list with no gene in it yet has no name worth a heading: its option's label stands above it.
    const none = single && set.genes.length === 0;
    const disclosure = createDisclosure({
      title: none ? 'None chosen yet' : set.name,
      description: none ? undefined : [
        ...countsBy([...set.genes.map(gene => nounOf(byName.get(takenAs.get(gene) ?? '')?.modality ?? null))]),
        ...(missing.length > 0 ? [`${formatCount(missing.length)} not found`] : []),
        ...(sharedBy.size > 0 ? [`${formatCount(sharedBy.size)} shared`] : []),
        ...(set.library === undefined ? [] : [libraryValueName(set.library)]),
      ].join(' · '),
      expanded: openRows.has(setIndex),
      className: 'disclosure-inline gene-set-row',
      onToggle: expanded => {
        if (expanded) openRows.add(setIndex);
        else openRows.delete(setIndex);
      },
    });
    if (missing.length > 0) {
      disclosure.header.querySelector('.disclosure-desc')?.classList.add('gene-set-missing');
    }
    disclosure.header.title = [
      ...(nowhere.length > 0 ? [`Not among the genes read: ${nowhere.join(', ')}`] : []),
      ...severalBy.values(),
      ...resolution.shared.map(name => sharedNameText(name, { taken: true })),
    ].join('\n');
    const content = disclosure.content;

    const nameRow = document.createElement('div');
    nameRow.className = 'label-beside';
    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Name';
    const nameInput = document.createElement('input');
    nameInput.id = createDomId('gene-set-name');
    nameLabel.htmlFor = nameInput.id;
    nameInput.type = 'text';
    nameInput.className = 'obs-select';
    nameInput.value = set.name;
    nameInput.setAttribute('aria-label', 'Set name');
    nameRow.append(nameLabel, nameInput);
    // One set is never removed: it is cleared, or another takes its place.
    const removeButton = single ? null : createIconButton({
      label: `Remove ${set.name}`,
      icon: ICONS.delete,
      tone: 'danger',
      onClick: () => {
        sets.splice(setIndex, 1);
        openRows = new Set([...openRows].filter(i => i !== setIndex).map(i => (i > setIndex ? i - 1 : i)));
        render();
        emit();
      },
    });
    if (removeButton !== null) nameRow.appendChild(removeButton);

    const chips = document.createElement('div');
    chips.className = 'gene-set-chips';
    chips.setAttribute('role', 'list');
    set.genes.forEach((gene, geneIndexInSet) => {
      const chip = document.createElement('span');
      chip.className = missingSet.has(gene) ? 'gene-chip gene-chip-missing' : 'gene-chip';
      chip.setAttribute('role', 'listitem');
      const text = document.createElement('span');
      text.textContent = gene;
      const called = givenBy.get(gene);
      if (called !== undefined) {
        const goesBy = document.createElement('span');
        goesBy.className = 'dropdown-item-note';
        goesBy.textContent = commonNameNote(called);
        text.append(' ', goesBy);
      }
      if (missingSet.has(gene)) {
        chip.title = [describeCommonName(gene, meantBy.get(gene) ?? []), `${severalBy.get(gene) ?? 'Not among the genes read'}; left out`].filter(Boolean).join('\n');
      } else {
        chip.title = [
          ...(takenAs.has(gene) && takenAs.get(gene) !== gene ? [`Taken for ${takenAs.get(gene)}`] : []),
          ...(givenAs.has(gene) ? [`${givenAs.get(gene)}, which no gene is called`] : []),
          ...(called === undefined ? [] : [commonNameTitle(called)]),
          ...(renamedBy.has(gene) ? [`Matched to ${renamedBy.get(gene)}`] : []),
          ...(sharedBy.has(gene) ? [sharedNameText(sharedBy.get(gene), { taken: true })] : []),
        ].join('\n');
      }
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'gene-chip-remove';
      drop.setAttribute('aria-label', `Remove ${gene}`);
      drop.textContent = '×';
      drop.addEventListener('click', () => {
        const held = focusedRowControl(chips, CHIP) !== null;
        changeGenes(set, set.genes.filter((_, place) => place !== geneIndexInSet));
        render();
        // The keyboard goes on from the gene after it, else the last.
        const left = rowsEl.children[setIndex].querySelectorAll(CHIP);
        if (held && left.length > 0) focusRowControl(left[Math.min(geneIndexInSet, left.length - 1)], 0);
        emit();
      }, { signal });
      chip.append(text, drop);
      chips.appendChild(chip);
    });
    bindListKeys(chips, { row: CHIP });
    const tools = document.createElement('div');
    tools.className = 'gene-set-tools';
    if (set.genes.length > 0) {
      tools.appendChild(linkButton('Clear', () => {
        changeGenes(set, []);
        render();
        emit();
      }));
    }
    if (missing.length > 0) {
      tools.appendChild(linkButton('Remove not found', () => {
        changeGenes(set, set.genes.filter(gene => !missingSet.has(gene)));
        render();
        emit();
      }, missing.join(', ')));
    }
    const geneInput = buildGeneInput(setIndex);
    // A new name is written where the row shows it. A row drawn again would take away the control Tab is on its way to.
    nameInput.addEventListener('change', () => {
      const name = nameInput.value.trim();
      if (name.length > 0 && sets.some((other, i) => i !== setIndex && other.name === name)) {
        refuseEntry(nameInput, `Another set is named "${name}"; choose another name.`);
        return;
      }
      const renamed = name.length > 0 && name !== set.name;
      if (renamed) set.name = name;
      nameInput.value = set.name;
      if (!renamed) return;
      if (!none) writeText(disclosure.header.querySelector('.disclosure-title'), name);
      geneInput.querySelector('input').setAttribute('aria-label', `Add genes to ${name}`);
      if (removeButton !== null) {
        removeButton.title = `Remove ${name}`;
        removeButton.setAttribute('aria-label', removeButton.title);
      }
      emit();
    }, { signal });
    content.append(nameRow, chips, geneInput);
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
    if (imported.length === 0) {
      notices.warning(`No gene set was imported: ${file.name} names no gene.`, { category: 'calculation' });
      return;
    }
    if (single) {
      // The file's first set takes the place of the one set.
      takeSet(imported[0], { given: true });
      return;
    }
    const first = sets.length;
    // An empty first set is replaced rather than kept beside the import.
    const replaceEmpty = sets.length === 1 && sets[0].genes.length === 0;
    if (replaceEmpty) sets = [];
    for (const set of imported) sets.push({ ...copyOf(set), name: uniqueSetName(set.name) });
    openRows = new Set([replaceEmpty ? 0 : first]);
    takeNames(sets.slice(replaceEmpty ? 0 : first));
    render();
    emit();
  }, { signal });

  /** `offered` added to the sets, their rows closed; an empty first set is replaced rather than kept beside them. */
  function addSets(offered) {
    if (sets.length === 1 && sets[0].genes.length === 0) sets = [];
    for (const set of offered) sets.push({ ...copyOf(set), name: uniqueSetName(set.name) });
    openRows = new Set();
    render();
    emit();
  }

  /** A single editor's set replaced by `set`, open. `given`: from a person's own file, which may name genes by their common names. */
  function takeSet(set, { given = false } = {}) {
    sets = [copyOf(set)];
    openRows = new Set([0]);
    if (given) takeNames(sets);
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
  if (getOrganism !== null) {
    const button = linkButton('From the library…', () => {}, 'A published set: Hallmark, Reactome, WikiPathways, GO and others');
    const picker = createLibrarySetPicker({
      button, organism: getOrganism, once: single, signal,
      onSet: set => (single ? takeSet(set) : addSets([set])),
    });
    footer.appendChild(button);
    root.appendChild(picker.root);
  }
  /** An action that adds every set `getSets` offers, shown only while it offers some. */
  const setsActions = [];
  const addSetsAction = (getSets, text, title) => {
    if (getSets === null || single) return;
    const button = linkButton(text, () => {
      const offered = getSets();
      if (!Array.isArray(offered) || offered.length === 0) return;
      addSets(offered);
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
  function focusGeneInput(index, typed = '') {
    const input = /** @type {HTMLInputElement | undefined} */ (rowsEl.querySelectorAll('.gene-set-input input')[index]);
    if (input === undefined) return;
    input.value = typed;
    focusField(input);
  }

  function showElsewhere() {
    const missing = [...missingOfAll];
    if (missing.length === 0) lookup?.forget();
    const found = missing.length === 0 ? null : lookup?.ask(missing) ?? null;
    // What the names not found are common names of: said whole of one or two, else on their chips.
    const meant = found !== null ? [] : missing.filter(name => meantBy.has(name));
    const said = meant.length === 0 ? '' : meant.length > 2 ? `${meant.join(', ')} are names of several genes, or of genes not in this dataset.`
      : meant.map(name => describeCommonName(name, meantBy.get(name) ?? [])).join(' ');
    elsewhere.hidden = found === null && said === '';
    const count = found?.names.length ?? 0;
    elsewhere.textContent = found === null ? said
      : describeGeneNamesPlace(`${formatCount(count)} of the ${formatCountOf(missing.length, 'gene')} not found`, count === 1, found);
    elsewhere.title = found === null ? '' : found.names.join(', ');
  }

  function render() {
    missingOfAll.clear();
    const inputs = /** @type {HTMLInputElement[]} */ ([...rowsEl.querySelectorAll('.gene-set-input input')]);
    const focusedIndex = inputs.indexOf(/** @type {HTMLInputElement} */ (document.activeElement));
    const typed = inputs[focusedIndex]?.value ?? '';
    rowsEl.replaceChildren(...sets.map(buildRow));
    showElsewhere();
    showSetsActions();
    if (focusedIndex >= 0) focusGeneInput(focusedIndex, typed);
  }

  const sameSets = (a, b) => a.length === b.length && a.every((set, i) =>
    set.name === b[i].name && set.library?.sha256 === b[i].library?.sha256 && set.genes.length === b[i].genes.length && set.genes.every((gene, k) => gene === b[i].genes[k]));

  /** The sets as given (of a single editor, its set, or null for none yet); rows stay as they are (open, focused) when nothing changed. */
  const setValue = given => {
    const value = single ? [given ?? { name: UNNAMED, genes: [] }] : given;
    if (!Array.isArray(value)) throw new TypeError('Gene sets must be an array');
    let next = value.map(copyOf);
    if (next.length === 0) next = [{ name: 'Set 1', genes: [] }];
    release();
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
    /** Settles once what was given is handed on, by the names still read for it; null when nothing waits. */
    naming: () => held?.read ?? null,
    /** Hand on what waits as it was given: the editor goes. */
    handOn() {
      if (held !== null) handOn();
    },
    /**
     * Re-match every set when the dataset's genes changed; show "From
     * markers" when a marker result exists. Nothing is rebuilt otherwise, so
     * a row being edited keeps its focus.
     */
    refresh() {
      showSetsActions();
      if (index !== null && sameNames(getGenes())) return;
      index = null;
      commonNames?.forget();
      meantBy.clear();
      whenNotPressed(render);
    },
    destroy() {
      abort.abort();
      root.remove();
    },
  };
}
