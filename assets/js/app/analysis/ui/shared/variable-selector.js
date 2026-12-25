/**
 * VariableSelectorComponent - Shared Variable Selection Component
 *
 * Provides a reusable variable selector with a two-step selection flow:
 * 1. First dropdown: Choose the variable type (categorical fields, numeric fields, gene expression)
 * 2. Second dropdown: Choose the specific variable based on the selected type
 *
 * Features:
 * - Two-step selection for cleaner UX
 * - Searchable gene expression selector
 * - Reactive state management
 *
 * Used by: DetailedAnalysisUI, CorrelationAnalysisUI, and other analysis types
 *
 * @example
 * const varSelector = createVariableSelectorComponent({
 *   dataLayer,
 *   container: document.getElementById('var-select'),
 *   onVariableChange: (type, variable) => console.log('Selected:', type, variable),
 *   allowedTypes: ['categorical', 'continuous', 'gene']
 * });
 *
 * // Get current selection
 * const { type, variable } = varSelector.getSelectedVariable();
 *
 * // Cleanup
 * varSelector.destroy();
 */

import {
  createEmptyState,
  createField,
  createStatusLine
} from '../../../ui/components/controls.js';
import { NONE_VALUE } from '../../shared/dom-utils.js';
import { geneIdentities } from '../../shared/gene-sets.js';
import {
  createVariableSelector,
  createGeneExpressionSelector
} from '../components/selectors.js';
import { joinFailure, sayFailure } from '../../../../utils/errors.js';
import { isQuietFailure, reportActionFailure } from '../../../actions/control-dispatch.js';
import { VARIABLE_TYPE_LABELS } from '../../../../words/data-names.js';
import { readCommonNames } from '../../../../data/library/dataset-common-names.js';

/**
 * Variable type constants
 */
const VariableType = {
  CATEGORICAL_OBS: 'categorical_obs',
  CONTINUOUS_OBS: 'continuous_obs',
  GENE_EXPRESSION: 'gene_expression'
};

/** The type each choice of the first list is of. */
const TYPES = Object.freeze({
  categorical: VariableType.CATEGORICAL_OBS, continuous: VariableType.CONTINUOUS_OBS, gene: VariableType.GENE_EXPRESSION
});

/** @param {ReadonlyArray<{key: string, label?: string}>} a @param {ReadonlyArray<{key: string, label?: string}>} b */
const sameChoices = (a, b) => a.length === b.length && a.every((choice, at) => choice.key === b[at].key && choice.label === b[at].label);

/**
 * VariableSelectorComponent Class
 *
 * Encapsulates variable selection UI logic with a two-step flow.
 */
class VariableSelectorComponent {
  /**
   * @param {Object} options
   * @param {Object} options.dataLayer - Data layer instance for variable info
   * @param {HTMLElement} options.container - Container element to render into
   * @param {Function} [options.onVariableChange] - Callback when selection changes (receives type, variable)
   * @param {string[]} [options.allowedTypes] - Which types to show: ['categorical', 'continuous', 'gene']
   * @param {Object} [options.initialSelection] - Initial selection { type, variable }
   * @param {string} [options.typeLabel] - Custom label for the type selector (default: 'Variable type')
   * @param {string} [options.idPrefix='var-selector'] - Prefix used to generate unique element IDs
   * @param {((gene: string, signal: AbortSignal) => Promise<unknown>)|null} [options.prefetchGene] - Loads a gene about
   *   to be chosen (default: one of the gene list; null: none is loaded before it is chosen)
   * @param {() => void} [options.onNaming] - Enter on a gene waits for names still read (`naming`)
   */
  constructor(options) {
    this.dataLayer = options.dataLayer;
    this.container = options.container;
    this.onVariableChange = options.onVariableChange;

    // Options with defaults
    this.allowedTypes = options.allowedTypes || ['categorical', 'continuous', 'gene'];
    this.idPrefix = options.idPrefix || 'var-selector';
    this.typeLabel = options.typeLabel ?? 'Variable type';
    // A feature of another modality is made a field of the gene list once it is chosen, not as the pointer passes it.
    this.prefetchGene = options.prefetchGene === undefined
      ? async (gene, signal) => (this.dataLayer.getVariableInfo('gene_expression', gene) === null ? null
        : this.dataLayer.ensureGeneExpressionLoaded(gene, { signal, priority: 'low' }))
      : options.prefetchGene;
    this.onNaming = options.onNaming ?? (() => {});
    /** The gene list shown, while one is. @type {ReturnType<typeof createGeneExpressionSelector>|null} */
    this._geneList = null;
    /** The genes that list offers, and what it finds them by. @type {{entries: ReadonlyArray<{key: string, label?: string}>, identities: Object}|null} */
    this._genesListed = null;
    /** What the lists drawn offer (`_offered`); null where what is shown is no list. @type {string|null} */
    this._drawn = null;
    this._destroyed = false;

    // State
    this._selectedType = ''; // 'categorical', 'continuous', or 'gene'
    this._currentSelection = options.initialSelection || {
      type: '',
      variable: ''
    };

    // If initial selection provided, derive the type
    if (this._currentSelection.type) {
      this._selectedType = this._getShortType(this._currentSelection.type);
    }

    /** @type {(() => void)|null} Waits for the genes of a dataset just shown. */
    this._unsubscribeGenesListed = null;

    // Render initial state
    this.render();
  }

  /**
   * Convert VariableType constant to short type name
   */
  _getShortType(varType) {
    if (varType === VariableType.CATEGORICAL_OBS) return 'categorical';
    if (varType === VariableType.CONTINUOUS_OBS) return 'continuous';
    if (varType === VariableType.GENE_EXPRESSION) return 'gene';
    return '';
  }

  /**
   * Render the variable selector (two-step flow)
   */
  render() {
    this.container.replaceChildren();
    this._geneList?.destroy();
    this._geneList = null;
    this._drawn = null;

    try {
      // Step 1: Type selector
      this._renderTypeSelector();

      // Step 2: Variable selector (based on selected type)
      if (this._selectedType) {
        this._renderVariableSelector();
      }
      if (this._selectedType !== 'gene' || this._geneList !== null) this._drawn = this._offered();
    } catch (err) {
      console.error('[VariableSelectorComponent] Failed to render:', err);
      this.container.replaceChildren(createStatusLine({
        tone: 'danger',
        text: `${joinFailure(`The fields could not be listed`, sayFailure(err))}`
      }).root);
    }
  }

  /**
   * Render the type selector (first step)
   * Uses .field-select and .obs-select to match site design
   */
  _renderTypeSelector() {
    const select = document.createElement('select');
    select.id = `${this.idPrefix}-type`;
    select.className = 'obs-select';

    // Add "None" option to match site pattern
    const defaultOption = document.createElement('option');
    defaultOption.value = NONE_VALUE;
    defaultOption.textContent = 'None';
    defaultOption.selected = !this._selectedType;
    select.appendChild(defaultOption);

    // Add allowed type options
    for (const shortType of this.allowedTypes) {
      const option = document.createElement('option');
      option.value = shortType;
      option.textContent = this._labelOf(shortType);
      if (this._selectedType === shortType) {
        option.selected = true;
      }
      select.appendChild(option);
    }

    select.addEventListener('change', () => {
      this._handleTypeChange(select.value === NONE_VALUE ? '' : select.value);
    });

    this.container.appendChild(createField({
      label: this.typeLabel,
      control: select,
      className: 'field-select'
    }));
  }

  /**
   * What the lists offer, in one text: the kinds, and the fields of the kind chosen with whether the one held is
   * among them. Two times the same is the same lists. The genes are compared for themselves (`refresh`).
   */
  _offered() {
    const type = this._selectedType;
    const fields = type === '' || type === 'gene' ? null : this.dataLayer.getAvailableVariables(TYPES[type]).map(({ key }) => key);
    const held = this._currentSelection.variable;
    return JSON.stringify([this.allowedTypes.map(kind => this._labelOf(kind)), type, fields, fields === null || !held || fields.includes(held) ? null : held]);
  }

  /** Whether the lists drawn stand for what there is now; the genes themselves aside, which their list takes in place. */
  _offersTheSame() {
    if (this._drawn === null) return false;
    try {
      return this._drawn === this._offered()
        && (this._geneList === null || this._genesListed.identities === geneIdentities(this.dataLayer.state?.varData));
    } catch {
      // Drawing them says what is wrong.
      return false;
    }
  }

  /** What a kind of variable is called: the genes of a dataset that measured proteins too are listed with them. */
  _labelOf(shortType) {
    const measured = shortType === 'gene' && this.dataLayer.state?.measuresProteins?.() === true;
    return measured ? 'Gene or protein' : VARIABLE_TYPE_LABELS[TYPES[shortType]];
  }

  /**
   * Render the variable selector based on selected type (second step)
   * The sub-selectors use .field-select containers matching site design
   */
  _renderVariableSelector() {
    if (this._selectedType === 'categorical') {
      this._renderCategoricalSelector();
    } else if (this._selectedType === 'continuous') {
      this._renderContinuousSelector();
    } else if (this._selectedType === 'gene') {
      this._renderGeneSelector();
    }
  }

  /**
   * Render categorical obs selector (no label - type already shown above)
   */
  _renderCategoricalSelector() {
    const categoricalVars = this.dataLayer.getAvailableVariables('categorical_obs');

    const selectedValue = this._currentSelection.type === VariableType.CATEGORICAL_OBS
      ? this._currentSelection.variable
      : '';

    const selector = createVariableSelector({
      variables: categoricalVars,
      selectedValue,
      // The visible caption is the type dropdown above; the list is named
      // by the type it lists.
      label: '',
      ariaLabel: VARIABLE_TYPE_LABELS.categorical_obs,
      id: `${this.idPrefix}-categorical`,
      onChange: (variable) => this._handleVariableChange(VariableType.CATEGORICAL_OBS, variable)
    });

    this.container.appendChild(selector);
  }

  /**
   * Render continuous obs selector (no label - type already shown above)
   */
  _renderContinuousSelector() {
    const continuousVars = this.dataLayer.getAvailableVariables('continuous_obs');

    const selectedValue = this._currentSelection.type === VariableType.CONTINUOUS_OBS
      ? this._currentSelection.variable
      : '';

    const selector = createVariableSelector({
      variables: continuousVars,
      selectedValue,
      // The visible caption is the type dropdown above; the list is named
      // by the type it lists.
      label: '',
      ariaLabel: VARIABLE_TYPE_LABELS.continuous_obs,
      id: `${this.idPrefix}-continuous`,
      onChange: (variable) => this._handleVariableChange(VariableType.CONTINUOUS_OBS, variable)
    });

    this.container.appendChild(selector);
  }

  /**
   * Render gene expression selector (no label - type already shown above)
   */
  _renderGeneSelector() {
    const { entries: geneVars, features, read } = this.dataLayer.geneChoices();
    const listing = read ? null : this._readOtherModalities();

    if (geneVars.length === 0) {
      const state = this.dataLayer.state;
      const pending = state.areGenesPending();
      const failure = state.getGeneListFailure();
      this.container.appendChild(createEmptyState(
        pending
          ? 'Reading the gene names…'
          : failure !== null
            ? `${joinFailure(`The gene names could not be read`, sayFailure(failure))}`
            : 'No gene expression data available.'
      ));
      // A dataset just shown reads its genes after its first view: listed
      // here once they are read.
      if (pending && this._unsubscribeGenesListed === null) {
        this._unsubscribeGenesListed = state.on('genes:listed', () => {
          this._unsubscribeGenesListed?.();
          this._unsubscribeGenesListed = null;
          if (this._selectedType === 'gene') this.render();
        });
      }
      return;
    }

    const selectedValue = this._currentSelection.type === VariableType.GENE_EXPRESSION
      ? this._currentSelection.variable
      : '';

    const identities = geneIdentities(this.dataLayer.state?.varData);
    this._geneList = createGeneExpressionSelector({
      genes: geneVars,
      features,
      identities,
      selectedValue,
      label: '', // No label needed - type already shown in first dropdown
      ariaLabel: this._labelOf('gene'),
      id: `${this.idPrefix}-gene`,
      onChange: (variable) => this._handleVariableChange(VariableType.GENE_EXPRESSION, variable),
      prefetch: this.prefetchGene,
      findNames: (names, options) => this.dataLayer.state.findGeneNamesChoice(names, options),
      readNames: readCommonNames,
      listing,
      onNaming: this.onNaming
    });

    this._genesListed = { entries: geneVars, identities };
    this.container.appendChild(this._geneList.root);
  }

  /** Offer the genes there are now in the list shown, where they are others: a search under way in it goes on. */
  _listGenes() {
    const choices = this.dataLayer.geneChoices();
    const { entries } = this._genesListed;
    this._genesListed = { ...this._genesListed, entries: choices.entries };
    if (!sameChoices(entries, choices.entries)) this._geneList.list(choices);
    return choices;
  }

  /**
   * Read the names of the other modalities' features, which the gene list
   * holds from then on: a search under way in it goes on.
   *
   * @returns {Promise<void>} Once they are listed, or why not is said
   */
  _readOtherModalities() {
    return this.dataLayer.state.otherFeatures().then(() => {
      if (this._destroyed || this._selectedType !== 'gene') return;
      if (this._geneList === null) this.render();
      else this._listGenes();
    }, error => {
      if (!isQuietFailure(error)) reportActionFailure(error, { category: 'analysis' });
    });
  }

  // ===========================================================================
  // Event Handlers
  // ===========================================================================

  /**
   * Handle type selection change
   */
  _handleTypeChange(shortType) {
    this._selectedType = shortType;

    // Clear current selection when type changes
    this._currentSelection = { type: '', variable: '' };

    // Re-render to show the appropriate variable selector
    this.render();

    // Notify about the cleared selection
    this._notifyChange();
  }

  /**
   * Handle variable selection change
   */
  _handleVariableChange(type, variable) {
    if (variable) {
      this._currentSelection = { type, variable };
    } else {
      this._currentSelection = { type: '', variable: '' };
    }

    this._notifyChange();
  }

  /**
   * Notify about selection change
   */
  _notifyChange() {
    if (this.onVariableChange) {
      this.onVariableChange(
        this._currentSelection.type,
        this._currentSelection.variable
      );
    }
  }

  // ===========================================================================
  // Public API
  // ===========================================================================

  /**
   * Get currently selected variable
   * @returns {Object} { type, variable }
   */
  getSelectedVariable() {
    return { ...this._currentSelection };
  }

  /**
   * Set the selected variable
   * @param {string} type - Variable type (VariableType constant)
   * @param {string} variable - Variable key
   */
  setSelectedVariable(type, variable) {
    this._selectedType = this._getShortType(type);
    this._currentSelection = { type, variable };
    this.render();
  }

  /**
   * Clear all selections
   */
  clear() {
    this._selectedType = '';
    this._currentSelection = { type: '', variable: '' };
    this.render();
  }

  /**
   * Offer what there is to choose from now (the fields, the genes, their
   * names). Lists that offer the same stay as they are, and the genes' own
   * list takes other genes in place: a gene half typed, the focus and a press
   * hold when something else on the page changed.
   */
  refresh() {
    if (!this._offersTheSame()) {
      this.render();
      return;
    }
    if (this._geneList === null) return;
    const { entries, read } = this._listGenes();
    if (entries.length === 0) this.render();
    else if (!read) this._readOtherModalities();
  }

  /** Settles once a gene entered that waits for names still read is chosen, or nothing is; null when none waits. */
  naming() {
    return this._geneList?.naming() ?? null;
  }

  /** Choose nothing by a gene entered that waits. */
  giveUp() {
    this._geneList?.giveUp();
  }

  /**
   * Destroy and cleanup
   */
  destroy() {
    this._destroyed = true;
    this._geneList?.destroy();
    this._unsubscribeGenesListed?.();
    this._unsubscribeGenesListed = null;
    this._selectedType = '';
    this._currentSelection = { type: '', variable: '' };
    this.container.replaceChildren();
  }
}

/**
 * Factory function to create VariableSelectorComponent
 * @param {Object} options
 * @returns {VariableSelectorComponent}
 */
export function createVariableSelectorComponent(options) {
  return new VariableSelectorComponent(options);
}

/**
 * The control of an option of kind `variable` (`render-options-form.js`
 * `createVariableControl`): what kind of value it is, then which one.
 *
 * @param {Object} of
 * @param {Object} of.dataLayer
 * @param {{key: string, label: string, types: ReadonlyArray<string>}} of.entry
 * @param {{type: string, key: string}|null} of.value
 * @param {(value: {type: string, key: string}|null) => void} of.onChange
 * @param {string} of.idPrefix
 * @param {((gene: string, signal: AbortSignal) => Promise<unknown>)|null} [of.prefetchGene]
 * @param {string} [of.startType] - The kind it opens on, before a value is chosen (default: none)
 * @param {() => void} [of.onNaming] - Enter on a gene waits for names still read (`naming`)
 * @returns {{root: HTMLElement, set: (value: {type: string, key: string}|null) => void, refresh: () => void, naming: () => Promise<void>|null, handOn: () => void, destroy: () => void}}
 */
export function createVariableControl({ dataLayer, entry, value, onChange, idPrefix, prefetchGene, startType = null, onNaming = undefined }) {
  const root = document.createElement('div');
  root.className = 'control-block';
  const kinds = { categorical_obs: 'categorical', continuous_obs: 'continuous', gene_expression: 'gene' };
  const selector = createVariableSelectorComponent({
    dataLayer,
    container: root,
    allowedTypes: entry.types.map(type => kinds[type]),
    idPrefix,
    typeLabel: entry.label,
    prefetchGene,
    onNaming,
    onVariableChange: () => {
      const selected = selector.getSelectedVariable();
      onChange(selected.type && selected.variable ? { type: selected.type, key: selected.variable } : null);
    },
  });
  /** @param {{type: string, key: string}|null} next */
  const set = next => {
    if (next === null && startType === null) selector.clear();
    else if (next === null) selector.setSelectedVariable(startType, '');
    else selector.setSelectedVariable(next.type, next.key);
  };
  set(value);
  return { root, set, refresh: () => selector.refresh(), naming: () => selector.naming(), handOn: () => selector.giveUp(), destroy: () => selector.destroy() };
}
