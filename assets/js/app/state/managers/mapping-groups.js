/**
 * @fileoverview The data-mapping groups beside the embeddings: the neighbor
 * graph, the modality (a dataset of several feature spaces only), gene
 * names, expression matrix, each matrix's log1p, the highly variable genes,
 * latent space and vector fields. Gene names, expression, log1p and the
 * highly variable genes are the modality's.
 *
 * `DataState.applyDataMapping` (`mapping-manager.js`) owns the transaction.
 * This module adds, per group:
 * - whether the open dataset can change it, and why not;
 * - why one choice cannot be used (listing-time, or refused at load time this
 *   session);
 * - a *stage* step that loads and checks everything the new choice needs
 *   without changing what is shown, and the *commit* and *rollback* steps
 *   that publish it or restore the previous choice.
 *
 * Staging reads through the same routes on every AnnData path (`obsm/...`,
 * `obsp/{p}`, `var/{axis}/{names}`, ... under the dataset base,
 * `data-mapping-candidates.js`), answered by the adapter
 * of the file read in the browser -- opened here, from a link, or served by
 * `cellucid serve` or a notebook. A choice whose data fails its check -- a graph that is not symmetric,
 * a NaN -- is a `MappingLoadError`: that choice is marked unusable with its
 * reason for the rest of the dataset's session, and the transaction rolls
 * back.
 *
 * Owners outside DataState (the connectivity owner, which
 * `app/dataset/publication.js` registers) register
 * through `setMappingRuntime`.
 *
 * @module state/managers/mapping-groups
 */

import {
  ANNDATA_KIND,
  EMBEDDING_KEY_PREFIX,
  canonicalEmbeddingId,
  countsForSure,
  defaultExpression,
  defaultHighlyVariable,
  expressionMatrixLabel,
  expressionMatrixName,
  highlyVariableCandidates,
  readingOfLog1p,
} from '../../../data/data-mapping.js';
import {
  MappingLoadError,
  axisVarColumns,
  defaultLog1pOf,
  expressionAxisRoute,
  modalityNames,
  modalityScope,
  modalityShare,
  geneNamesRoute,
  latentCandidateReason,
  markedLog1p,
  mappingGeneListPath,
  mappingGraphPath,
  mappingLatentOutlierPath,
  matrixFacts,
  obsmIndexOf,
  obsmWidth,
  obspIndexOf,
  resolveVectorBinding,
} from '../../../data/data-mapping-candidates.js';
import {
  createVarFieldLoader,
  loadConnectivitySummary,
  loadGeneList,
} from '../../../data/data-loaders.js';
import {
  describeMappingGroupValue,
  log1pMenu,
  log1pWordOf,
  MAPPING_GROUP_LABELS,
  UNCHANGEABLE_GROUP_CLAUSE,
} from '../../../data/dataset-mapping.js';
import { anndataFindGeneNames } from '../../../data/anndata-provider.js';
import { correctedTotalsKey } from '../../../data/anndata/corrected-layers.js';
import { matrixRef } from '../../../data/anndata/element-slots.js';
import { sameJson } from '../../utils/same-json.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { awaitWithSignal, cancelled } from '../../../utils/abort.js';
import { sameSetting, transformKey } from '../../../data/expression-transform.js';
import { shownLoaderParts } from './expression-values.js';
import { ContractError } from '../../../utils/errors.js';
import { untilGraphicsBack } from '../../../rendering/graphics-return.js';

/** The groups beside the embeddings, in the order a transaction applies them. */
const MAPPING_GROUPS = Object.freeze([
  'vectorFields',
  'knn',
  'latent',
  'modality',
  'geneNames',
  'expression',
  'log1p',
  'highlyVariable',
]);

/** The groups read within a modality, and on the axis of its expression matrix. */
const EXPRESSION_GROUPS = Object.freeze(['expression', 'geneNames', 'log1p', 'highlyVariable']);

/** A group's step that puts nothing in place: what it is of stays as it is. */
const NOTHING_STAGED = Object.freeze({ dropped: Object.freeze([]), commit: () => {}, rollback: () => {} });

const RUNTIME_METHODS = Object.freeze([
  'getBaseUrl',
  'createVectorFieldManager',
  'getConnectivityGraph',
  'replaceConnectivityGraph',
  'resetGeneAnalysis',
]);


/**
 * The words one `obsp` candidate is listed with: `connectivities · sparse
 * 10,000 × 10,000`.
 *
 * @param {{key: string, storage: string, shape: number[]|null}} item
 * @returns {string}
 */
function describeObspCandidate(item) {
  const kind = item.storage === 'dense' ? 'dense' : 'sparse';
  const shape = Array.isArray(item.shape) && item.shape.length === 2
    ? ` ${formatCount(item.shape[0])} × ${formatCount(item.shape[1])}`
    : '';
  return `${item.key} · ${kind}${shape}`;
}

/** The groups an AnnData dataset can change (`modality` only a multimodal one). */
const CHANGEABLE_GROUPS = Object.freeze([
  'vectorFields', 'knn', 'latent', 'modality', 'geneNames', 'expression', 'log1p', 'highlyVariable',
]);

function formatColumnCount(width) {
  return `${formatCountOf(width, 'column')}`;
}

/**
 * Groups staged together: the gene names and the expression matrix are one
 * var axis, read and published as one step; the matrices' log1p and the
 * highly variable genes are answered by that axis's gene loader, made anew.
 */
const STAGE_OF_GROUP = Object.freeze({
  vectorFields: 'vectorFields',
  knn: 'knn',
  latent: 'latent',
  modality: 'genes',
  geneNames: 'genes',
  expression: 'genes',
  log1p: 'genes',
  highlyVariable: 'genes',
});

/**
 * The highly variable genes a dataset opening on `expression` of one scope
 * (the dataset's, or a modality's) starts with (`defaultHighlyVariable`).
 * @param {Object} scope
 * @param {string|null} expression
 * @returns {string|null}
 */
function defaultHighlyVariableOf(scope, expression) {
  if (expression === null) return null;
  const columns = expression === 'raw' ? scope.raw?.var?.columns : scope.var?.columns;
  return columns === undefined ? null : defaultHighlyVariable(columns).highlyVariable;
}

function formatGeneCount(count) {
  return `${formatCountOf(count, 'gene')}`;
}

/**
 * Whether one expression choice holds counts (an integer dtype, whole
 * non-negative first values, or estimated counts), as the catalog
 * says: true or false once the catalog has read its values
 * (`BaseAnnDataAdapter.completeMappingCandidates`), null while it has not
 * (the opening's catalog, before it is completed, or one whose values could
 * not be read) and for a matrix the catalog does not list: not known yet,
 * never taken for "no counts". One the mapping reads as log1p holds none
 * (`markedLog1p`).
 *
 * @param {Object} scope
 * @param {string} expression
 * @param {{base: number|null}|undefined} marked
 * @returns {boolean|null}
 */
function expressionHoldsCounts(scope, expression, marked) {
  return marked !== undefined ? false : matrixFacts(scope, expression)?.counts ?? null;
}

/**
 * The words one expression choice is listed with: `X`, `raw.X · 30,000
 * genes`, `layers['counts']`, each followed by `· counts` when it holds
 * counts, or by `· not of one kind` where its samples' values are not
 * (`expressionMatrixLabel`). `scope` is the dataset's or its modality's
 * expression side (`modalityScope`).
 */
function describeExpression(scope, expression, holdsCounts) {
  const genes = expression === 'raw' ? ` · ${formatGeneCount(scope.raw.n_vars)}` : '';
  return expressionMatrixLabel(expression, { ...matrixFacts(scope, expression), counts: holdsCounts }, genes);
}

/**
 * The words one modality is listed with: `rna · 33,538 features`, and the
 * cells it measured when it did not measure every one.
 */
function describeModality(item, nObs) {
  const features = `${formatCountOf(item.var.n_vars, 'feature')}`;
  const cells = modalityShare(item, nObs);
  return [item.name, features, ...(cells === null ? [] : [cells])].join(' · ');
}

export class DataStateMappingGroupMethods {
  /**
   * Register the owners a mapping transaction publishes through, or remove
   * them with null.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{
   *   getBaseUrl: () => string,
   *   getConnectivityGraph: () => {summary: Object|null, url: string|null, edges: number|null},
   *   replaceConnectivityGraph: (graph: {summary: Object|null, url: string|null}) => void
   * }|null} runtime
   */
  setMappingRuntime(runtime) {
    if (runtime !== null) {
      for (const method of RUNTIME_METHODS) {
        if (typeof runtime?.[method] !== 'function') {
          throw new ContractError('mapping-runtime-method', `The data-mapping runtime requires ${method}().`);
        }
      }
    }
    this._mappingRuntime = runtime;
  }

  /**
   * Bind what the mapping names to the dataset's arrays again, after the
   * arrays it presents changed (a computed one joined, left, or was
   * replaced under its key) and the mapping did not: an array's route names
   * its place in the catalog, which another array leaving may move, and what
   * was read of an array is of the one that was under its key then.
   *
   * - `knn`: the neighbor graph is read again from where it is listed now;
   * - `vectorFields`: the vector fields are bound again (nothing is read
   *   until a view shows one);
   * - `latent`: the outlier quantiles held are of the latent space that was
   *   under the key, and go (`stageLatentReplacement`);
   * - `expression`: the genes shown are read again of the matrix under the
   *   name now, as when another matrix is mapped.
   *
   * A mapping applied meanwhile bound its own arrays: nothing is published
   * then.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{knn?: boolean, vectorFields?: boolean, latent?: boolean, expression?: boolean}} [groups]
   * @returns {Promise<boolean>} Whether anything was bound again
   */
  async rebindMappedArrays({ knn = false, vectorFields = false, latent = false, expression = false } = {}) {
    const mapping = this.dataMapping;
    if (mapping === null) return false;
    const stages = [];
    if (knn && mapping.knn !== null) stages.push(await GROUP_STAGES.knn.call(this, mapping));
    if (vectorFields && mapping.vectorFields.length > 0) stages.push(await GROUP_STAGES.vectorFields.call(this, mapping, mapping));
    if (latent && mapping.latent !== null) stages.push(await GROUP_STAGES.latent.call(this, mapping));
    if (stages.length > 0) await untilGraphicsBack();
    if (expression && mapping.expression !== null) stages.push(await GROUP_STAGES.genes.call(this, mapping, mapping, { again: true }));
    if (this.dataMapping !== mapping || stages.length === 0) return false;
    for (const stage of stages) stage.commit();
    return true;
  }

  /**
   * The neighbor graph in use: null for none, else its edge count (null
   * while a graph read straight from a file is not counted yet).
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{edges: number|null}|null}
   */
  getConnectivityGraphFact() {
    const graph = this._mappingRuntime?.getConnectivityGraph() ?? null;
    return (graph?.summary ?? null) === null ? null : { edges: graph.edges ?? null };
  }

  /**
   * Forget every choice refused this session: a new dataset was published.
   * The state's own, called by the mapping methods; not for callers.
   * @this {import('../core/data-state.js').DataState}
   */
  _resetMappingGroups() {
    this._unusableMappingChoices = new Map();
  }

  /**
   * Whether the open dataset can change one group.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} group
   * @returns {boolean}
   */
  canChangeMappingGroup(group) {
    const mapping = this.dataMapping;
    if (mapping === null || mapping === undefined) return false;
    if (mapping.kind !== ANNDATA_KIND || this.getMappingCandidates() === null) return false;
    if (group === 'modality' && modalityNames(this.getMappingCandidates()) === null) return false;
    return CHANGEABLE_GROUPS.includes(group);
  }

  /**
   * Why one choice of one group cannot be used this session, or null.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} group
   * @param {string} key
   * @returns {string|null}
   */
  getMappingChoiceUnusableReason(group, key) {
    return this._unusableMappingChoices?.get(group)?.get(key) ?? null;
  }

  /**
   * Record that one choice failed its load-time check.
   * @this {import('../core/data-state.js').DataState}
   */
  _markMappingChoiceUnusable(group, key, reason) {
    if (!(this._unusableMappingChoices instanceof Map)) {
      this._unusableMappingChoices = new Map();
    }
    let byKey = this._unusableMappingChoices.get(group);
    if (byKey === undefined) {
      byKey = new Map();
      this._unusableMappingChoices.set(group, byKey);
    }
    byKey.set(key, reason);
  }

  /**
   * The choices one group offers, in the order a menu lists them, each with
   * whether it can be used and why not. Null for a group the open dataset
   * cannot change.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} group
   * @returns {Array<{value: string|null, label: string, usable: boolean, reason: string|null}>|null}
   */
  getMappingGroupChoices(group) {
    if (!this.canChangeMappingGroup(group)) return null;
    const candidates = this.getMappingCandidates();
    if (group === 'modality') {
      return candidates.modalities.map(item => {
        const reason = this.getMappingChoiceUnusableReason('modality', item.name);
        return { value: item.name, label: describeModality(item, candidates.n_obs), usable: reason === null, reason };
      });
    }
    if (group === 'expression') {
      const scope = this._expressionScope();
      const choices = [];
      if (scope.X !== null) choices.push('X');
      for (const layer of scope.layers) choices.push(`layer:${layer.key}`);
      if (scope.raw !== null) choices.push('raw');
      return [
        { value: null, label: 'None', usable: true, reason: null },
        ...choices.map(value => {
          const layer = value.startsWith('layer:')
            ? scope.layers.find(entry => entry.key === value.slice('layer:'.length))
            : null;
          const reason = layer !== null && !layer.usable
            ? layer.reason
            : this.getMappingChoiceUnusableReason('expression', value);
          const facts = matrixFacts(scope, value);
          const counts = expressionHoldsCounts(scope, value, markedLog1p(this.dataMapping, { modality: this._modalityInUse(), expression: value }));
          const [corrected, estimated] = [facts?.corrected, facts?.estimated].map(said => counts === true && said === true);
          return { value, label: describeExpression(scope, value, counts), counts, corrected, estimated, mixed: facts?.mixed ?? null, usable: reason === null, reason };
        }),
      ];
    }
    if (group === 'geneNames') {
      return this.getGeneNameChoices(this.dataMapping.expression);
    }
    if (group === 'highlyVariable') {
      return this.getHighlyVariableChoices(this.dataMapping.expression);
    }
    if (group === 'log1p') {
      return this.getLog1pChoices(this.dataMapping.expression);
    }
    if (group === 'latent') {
      const vectorKeys = this.getVectorFieldKeys();
      // The latent space the file stores outlier quantiles for filters at
      // once; any other is read whole on the filter's first use.
      const stored = this.fieldLoader?.storedOutlierLatentKey ?? null;
      return [
        { value: null, label: 'None', usable: true, reason: null },
        ...candidates.obsm.filter(item => !vectorKeys.has(item.key)).map(item => {
          const reason = latentCandidateReason(item)
            ?? this.getMappingChoiceUnusableReason('latent', item.key);
          const width = obsmWidth(item);
          return {
            value: item.key,
            label: [item.key, ...(width === null ? [] : [formatColumnCount(width)]), ...(item.key === stored ? ['outliers stored'] : [])].join(' · '),
            usable: reason === null,
            reason,
          };
        }),
      ];
    }
    if (group === 'knn') {
      return [
        { value: null, label: 'None', usable: true, reason: null },
        ...candidates.obsp.map(item => {
          const reason = item.usable
            ? this.getMappingChoiceUnusableReason('knn', item.key)
            : item.reason;
          return {
            value: item.key,
            label: describeObspCandidate(item),
            usable: reason === null,
            reason,
          };
        }),
      ];
    }
    return null;
  }

  /**
   * The gene-name choices of one expression source: the var index, then
   * every column of that axis's var (`raw.var` for `raw`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string|null} expression
   * @returns {Array<{value: string, label: string, usable: boolean, reason: string|null}>}
   */
  getGeneNameChoices(expression) {
    const candidates = this.getMappingCandidates();
    const index = { value: 'index', label: 'var index', usable: true, reason: null };
    if (expression === null) return [index];
    const axisRoute = expressionAxisRoute(candidates, expression, this._modalityInUse());
    if (axisRoute === null) return [index];
    return [
      index,
      ...axisVarColumns(candidates, axisRoute).map(column => {
        const reason = column.usable
          ? this.getMappingChoiceUnusableReason('geneNames', column.key)
          : column.reason;
        return { value: `column:${column.key}`, label: column.key, usable: reason === null, reason };
      }),
    ];
  }

  /**
   * The gene-name choice not in use that holds the most of `names`, which no
   * gene shown has: a CELLxGENE file is named by `ENSG…` identifiers, and its
   * `feature_name` holds the symbols a person types. Read from the file when
   * asked, for a search that found nothing; null when no other choice holds
   * any, or the dataset's gene names cannot be changed.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<string>} names
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{value: string, label: string, names: string[]}|null>}
   *   `value`: what `mapping.set` takes as `gene_names`; `names`: those of `names` it holds
   */
  async findGeneNamesChoice(names, { signal = null } = {}) {
    const mapping = this.dataMapping;
    if (names.length === 0 || mapping === null || mapping.expression === null || !this.canChangeMappingGroup('geneNames')) return null;
    const choices = this.getGeneNameChoices(mapping.expression).filter(choice => choice.usable && choice.value !== mapping.geneNames);
    if (choices.length === 0) return null;
    const found = await anndataFindGeneNames(this._mappingGeneListUrl(mapping), choices.map(choice => choice.value), names, { signal });
    // Asked of a mapping no longer shown: its answer is about names no longer in use.
    if (found === null || this.dataMapping !== mapping) return null;
    const { value, label } = choices.find(choice => choice.value === found.choice);
    return { value, label, names: found.names };
  }

  /**
   * The highly-variable-gene choices of one expression source: None, then
   * every boolean column of that axis's var (`raw.var` for `raw`),
   * `highly_variable` first (`highlyVariableCandidates`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string|null} expression
   * @returns {Array<{value: string|null, label: string, usable: boolean, reason: string|null}>}
   */
  getHighlyVariableChoices(expression) {
    const none = { value: null, label: 'None', usable: true, reason: null };
    if (expression === null) return [none];
    const candidates = this.getMappingCandidates();
    const axisRoute = expressionAxisRoute(candidates, expression, this._modalityInUse());
    if (axisRoute === null) return [none];
    return [
      none,
      ...highlyVariableCandidates(axisVarColumns(candidates, axisRoute)).map(key => {
        const reason = this.getMappingChoiceUnusableReason('highlyVariable', key);
        return { value: key, label: key, usable: reason === null, reason };
      }),
    ];
  }

  /**
   * How the values of `expression` can be read (`log1pMenu`): as the file
   * says, named, or as somebody says in its place, with the base the file's
   * `uns['log1p']` records and any the mapping names offered too. No log1p is
   * said of a matrix known to hold counts (`countsForSure`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string|null} expression
   * @returns {Array<{value: string, label: string, usable: boolean, reason: string|null}>}
   */
  getLog1pChoices(expression) {
    const scope = this._expressionScope();
    const facts = expression === null ? undefined : matrixFacts(scope, expression);
    const recorded = scope.log1p;
    const bases = [
      ...(recorded === null ? [] : [recorded.base]),
      ...Object.values(this.dataMapping.log1p).map(entry => entry.base),
    ];
    const reading = facts === undefined ? { log1p: null, by: null } : readingOfLog1p(recorded, facts);
    const refusal = this._log1pRefusal(expression);
    return log1pMenu(bases, reading).map(choice => {
      const reason = log1pWordOf(choice.value) ? refusal : null;
      return { ...choice, usable: reason === null, reason };
    });
  }

  /**
   * Why one expression matrix cannot be read as log1p, or null.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _log1pRefusal(expression) {
    const facts = expression === null ? undefined : matrixFacts(this._expressionScope(), expression);
    return facts !== undefined && countsForSure(facts) ? 'holds counts' : null;
  }

  /**
   * The vector bindings the panel offers, grouped by the embedding they bind
   * to. For an AnnData file: every embedding `mapping` shows or binds, each
   * with every `obsm` array that can be drawn on it (`resolveVectorBinding`),
   * the arrays named for it by the vector-field key rule (`velocity_umap` for
   * `X_umap`, `parseVectorFieldKey`) first and marked suggested. Every embedding
   * `mapping` enables is
   * listed, since a binding's embedding must be enabled. Null when the dataset cannot change
   * its vector fields. Embeddings bound in the mapping in use are listed too,
   * so unbinding one does not hide it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} mapping - The mapping whose embeddings are listed (the
   *   one being edited).
   * @returns {Array<{embeddingKey: string, label: string, options: Array<{binding: Object, label: string, usable: boolean, reason: string|null, suggested: boolean}>}>|null}
   */
  getVectorBindingChoices(mapping) {
    if (!this.canChangeMappingGroup('vectorFields')) return null;
    const candidates = this.getMappingCandidates();
    const vectorKeys = this.getVectorFieldKeys();
    const refs = new Map();
    for (const ref of mapping.embeddings.enabled) refs.set(JSON.stringify(ref), ref);
    // An embedding stays listed while its bindings are being edited: those
    // in use and those staged.
    for (const binding of [...this.dataMapping.vectorFields, ...mapping.vectorFields]) {
      refs.set(JSON.stringify(binding.embedding), binding.embedding);
    }
    const result = [];
    for (const ref of refs.values()) {
      const item = candidates.obsm[obsmIndexOf(candidates, ref.key)];
      const width = item === undefined ? null : obsmWidth(item);
      const embeddingKey = width === null
        ? ref.key
        : canonicalEmbeddingId(ref.key, ref.columns, { width });
      const options = [];
      for (const vector of candidates.obsm) {
        // `X_…` arrays are representations (embeddings, latent spaces), as
        // AnnData names them, never vectors drawn on one.
        if (vector.key.startsWith(EMBEDDING_KEY_PREFIX)) continue;
        const binding = { key: vector.key, embedding: { key: ref.key, columns: [...ref.columns] } };
        const resolved = resolveVectorBinding(candidates, binding);
        if (!resolved.ok) continue;
        const reason = this.getMappingChoiceUnusableReason('vectorFields', vector.key);
        options.push({
          binding,
          label: vector.key,
          usable: reason === null,
          reason,
          suggested: vectorKeys.get(vector.key)?.embeddingKey === ref.key,
        });
      }
      options.sort((left, right) => (
        Number(right.suggested) - Number(left.suggested)
        || (left.label < right.label ? -1 : left.label > right.label ? 1 : 0)
      ));
      result.push({ embeddingKey, label: embeddingKey, options });
    }
    return result;
  }

  /**
   * The number of genes the var axis of one mapping holds: what a session
   * fingerprint's `varCount` is compared against before that mapping is
   * restored; null for a matrix the open dataset does not have (`raw`, a
   * modality of another file), whose genes it cannot count. Metadata only.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} mapping - A canonical mapping of the open dataset's kind.
   * @returns {number|null}
   */
  describeMappingVarCount(mapping) {
    // A gene list the dataset cannot change is the one it shows.
    if (!this.canChangeMappingGroup('expression')) return this.getVarAxisGeneCount();
    if (mapping.expression === null) return 0;
    const scope = modalityScope(this.getMappingCandidates(), mapping.modality ?? null)?.scope ?? null;
    if (scope === null) return null;
    if (mapping.expression === 'raw') return scope.raw?.n_vars ?? null;
    return scope.var.n_vars;
  }

  /**
   * Why one value of one group cannot be shown on the open dataset, as a
   * clause ("this dataset does not have", "this dataset cannot use (not
   * symmetric ...)", "cannot be changed for this dataset"), or null.
   *
   * The expression groups are read in a context: gene names and the highly
   * variable genes on the var axis of an expression matrix (`raw.var` for
   * `raw`), and all of them within a modality. `mapping` is the mapping the
   * value belongs to, whose matrix and modality are that context (a session's
   * saved mapping, one asked of `mapping.set`); without it, the context
   * pending (`_withPendingExpression`, `withMappingModality`), else the
   * mapping shown. A value the mapping shown holds is usable in the mapping
   * shown's own context only: `highly_variable` of `X` is not a column of
   * `raw.var`.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} group
   * @param {unknown} value
   * @param {Object|null} [mapping]
   * @returns {string|null}
   */
  describeMappingChoiceRefusal(group, value, mapping = null) {
    if (mapping !== null) {
      return this._withPendingExpression(
        mapping.expression ?? null,
        () => this.describeMappingChoiceRefusal(group, value),
        mapping.modality ?? null
      );
    }
    const current = this.dataMapping;
    if (sameJson(current?.[group], value) && !this._expressionContextDiffers(group)) return null;
    if (!this.canChangeMappingGroup(group)) {
      return UNCHANGEABLE_GROUP_CLAUSE;
    }
    if (group === 'knn') {
      if (value === null) return null;
      const item = this.getMappingCandidates().obsp.find(entry => entry.key === value);
      if (item === undefined) return 'this dataset does not have';
      const reason = item.usable
        ? this.getMappingChoiceUnusableReason('knn', value)
        : item.reason;
      return reason === null ? null : `this dataset cannot use (${reason})`;
    }
    if (group === 'latent') {
      if (value === null) return null;
      const choice = this.getMappingGroupChoices('latent').find(entry => entry.value === value);
      if (choice === undefined) return 'this dataset does not have';
      return choice.usable ? null : `this dataset cannot use (${choice.reason})`;
    }
    if (group === 'vectorFields') {
      return this._describeVectorBindingsRefusal(value);
    }
    if (group === 'modality') {
      const names = modalityNames(this.getMappingCandidates());
      if (value === undefined) return `names none, and this dataset has several (${names.join(', ')})`;
      return names !== null && names.includes(value) ? null : 'this dataset does not have';
    }
    if (group === 'expression' || group === 'geneNames' || group === 'highlyVariable') {
      const expression = this._pendingExpression !== undefined ? this._pendingExpression : this.dataMapping.expression;
      const choices = group === 'expression'
        ? this.getMappingGroupChoices('expression')
        : group === 'geneNames'
          ? this.getGeneNameChoices(expression)
          : this.getHighlyVariableChoices(expression);
      const choice = choices.find(entry => entry.value === value);
      if (choice === undefined) return 'this dataset does not have';
      return choice.usable ? null : `this dataset cannot use (${choice.reason})`;
    }
    if (group === 'log1p') {
      // Every matrix named must be one of this dataset's.
      const matrices = this.getMappingGroupChoices('expression')
        .map(choice => choice.value)
        .filter(matrix => matrix !== null);
      if (!Object.keys(value).every(matrix => matrices.includes(matrix))) return 'this dataset does not have';
      // One in use already stands: another matrix's can change beside it.
      const inUse = matrix => sameJson(markedLog1p(current, { modality: this._modalityInUse(), expression: matrix }), value[matrix]);
      const refused = Object.keys(value).find(matrix => !inUse(matrix) && this._log1pRefusal(matrix) !== null);
      return refused === undefined ? null : `this dataset cannot use (${expressionMatrixName(refused)} ${this._log1pRefusal(refused)})`;
    }
    return UNCHANGEABLE_GROUP_CLAUSE;
  }

  /**
   * Why a list of vector bindings cannot be used, as a clause, or null.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _describeVectorBindingsRefusal(bindings) {
    const candidates = this.getMappingCandidates();
    for (const binding of bindings) {
      if (obsmIndexOf(candidates, binding.key) < 0) return 'this dataset does not have';
      const resolved = resolveVectorBinding(candidates, binding);
      const reason = resolved.ok
        ? this.getMappingChoiceUnusableReason('vectorFields', binding.key)
        : resolved.reason;
      if (reason !== null) return `this dataset cannot use (${reason})`;
    }
    return null;
  }

  /**
   * Explain why the groups beside the embeddings of one mapping cannot be
   * applied to the open dataset, or return null when they can. Nothing is
   * loaded.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} current - The current canonical mapping.
   * @param {Object} next - A canonical mapping of the same kind.
   * @returns {string|null}
   */
  describeMappingGroupRefusal(current, next) {
    for (const group of MAPPING_GROUPS) {
      // Gene names and the highly variable column are read from the axis of
      // the next expression matrix, and every expression group from the
      // next modality, so each is checked whenever those change.
      const changed = !sameJson(current[group], next[group])
        || ((group === 'geneNames' || group === 'highlyVariable')
          && !sameJson(current.expression, next.expression))
        || (['expression', 'geneNames', 'highlyVariable', 'log1p'].includes(group)
          && !sameJson(current.modality, next.modality));
      if (!changed) continue;
      if (group !== 'modality' && Object.hasOwn(next, 'modality') &&
          this.describeMappingChoiceRefusal('modality', next.modality) !== null) {
        // The modality is refused first; its expression groups mean nothing here.
        continue;
      }
      const refusal = this.describeMappingChoiceRefusal(group, next[group], next);
      if (refusal === null) continue;
      if (refusal === UNCHANGEABLE_GROUP_CLAUSE) {
        return `This mapping changes the ${MAPPING_GROUP_LABELS[group]}, which ${UNCHANGEABLE_GROUP_CLAUSE}.`;
      }
      return (
        `This mapping uses ${describeMappingGroupValue(group, next[group])} as its `
        + `${MAPPING_GROUP_LABELS[group]}, which ${refusal}.`
      );
    }
    return null;
  }

  /**
   * One expression matrix of the open file, read for a computation without
   * changing what is shown (an analysis's "Expression matrix"): its genes,
   * named on that matrix's own axis -- by the mapping's gene-name column
   * where that axis has it (X and every layer share `var`; `raw` has
   * `raw.var`), else by its index -- and the reader of their values, through
   * the same `var/{axis}/{names}` routes a mapping reads on every AnnData
   * path. Nothing is installed in field state; the handle is of this
   * dataset generation only (`readMatrixSparseColumn`, `readMatrixCellSubset`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} expression - `X`, `raw` or `layer:<key>`
   * @returns {Promise<{expression: string, generation: number, fields: ReadonlyArray<{key: string, kind: string, path: string}>, geneNames: Object, loader: Function}>}
   *   `geneNames`: how its genes are named, as `varData.geneNames` says it of the mapped matrix's
   */
  async openExpressionMatrix(expression) {
    if (!this.canChangeMappingGroup('expression')) {
      throw Object.assign(new Error('This dataset reads only its mapped expression matrix.'), { code: 'mapping-expression-only' });
    }
    const candidates = this.getMappingCandidates();
    const axisRoute = expressionAxisRoute(candidates, expression, this.dataMapping.modality ?? null);
    if (axisRoute === null) {
      throw Object.assign(new RangeError(`This dataset has no expression matrix ${String(expression)}.`), { code: 'mapping-expression-missing' });
    }
    const mapping = this.dataMapping;
    const column = mapping.geneNames === 'index'
      ? undefined
      : axisVarColumns(candidates, axisRoute).find(entry => `column:${entry.key}` === mapping.geneNames);
    const namesRoute = column?.usable === true
      ? geneNamesRoute(candidates, axisRoute, mapping.geneNames)
      : 'index';
    const generation = this._datasetGeneration;
    const url = `${this._requireMappingRuntime().getBaseUrl()}${mappingGeneListPath(axisRoute, namesRoute)}`;
    const geneList = await loadGeneList(url, {});
    if (this._datasetGeneration !== generation) throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
    if (geneList.n_points !== this.pointCount) {
      throw Object.assign(new RangeError(`${String(expression)} has ${formatCountOf(geneList.n_points, 'cell')}; the dataset has ${this.pointCount}.`), { code: 'mapping-expression-cells' });
    }
    const loader = createVarFieldLoader(url, {
      pointCount: geneList.n_points,
    });
    return Object.freeze({
      expression,
      generation,
      fields: Object.freeze(geneList.fields.map(field => Object.freeze({ ...field }))),
      geneNames: geneList.geneNames,
      modality: mapping.modality ?? null,
      loader,
    });
  }

  /**
   * The gene list and the matrix's own gene loader `mapping` maps (its
   * modality, matrix and gene names), read without changing what is shown:
   * what the genes stage installs, and what pricing the change reads
   * (`expression-values.js` `mappingTotalsCost`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} mapping - With an expression matrix
   * @returns {Promise<{geneList: Object, varFieldLoader: Function}>}
   */
  async mappingVarLoaderOf(mapping) {
    const url = this._mappingGeneListUrl(mapping);
    const geneList = await loadGeneList(url, {});
    const varFieldLoader = createVarFieldLoader(url, {
      pointCount: geneList.n_points,
      highlyVariable: mapping.highlyVariable,
    });
    return { geneList, varFieldLoader };
  }

  /**
   * Where the gene list `mapping` maps is read (its modality, matrix and
   * gene names: `var/{axis}/{names}` under the dataset base), found from
   * the candidates without a read.
   *
   * @this {import('../core/data-state.js').DataState}
   * @private
   * @param {Object} mapping - With an expression matrix
   * @returns {string}
   */
  _mappingGeneListUrl(mapping) {
    const runtime = this._requireMappingRuntime();
    const candidates = this.getMappingCandidates();
    const axisRoute = expressionAxisRoute(candidates, mapping.expression, mapping.modality ?? null);
    const namesRoute = axisRoute === null ? null : geneNamesRoute(candidates, axisRoute, mapping.geneNames);
    if (axisRoute === null || namesRoute === null) {
      throw Object.assign(new RangeError('This dataset does not have the expression matrix or gene names this mapping names.'), { code: 'mapping-gene-names-missing' });
    }
    return `${runtime.getBaseUrl()}${mappingGeneListPath(axisRoute, namesRoute)}`;
  }

  /**
   * The gene loader shown now, made anew for `mapping`, which maps the same
   * gene list as the mapping shown and other highly variable genes: the
   * loader of the same list (read nothing), shown in the same values over
   * the same cells' totals. What it marks is read when first asked.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} mapping
   * @returns {Function}
   */
  _markingVarLoaderOf(mapping) {
    const base = createVarFieldLoader(this._mappingGeneListUrl(mapping), {
      pointCount: this.pointCount,
      highlyVariable: mapping.highlyVariable,
    });
    const shown = shownLoaderParts(this.varFieldLoader);
    return shown === null ? base : this.shownVarLoader(base, shown.transform, { lineage: shown.lineage });
  }

  /**
   * The gene loader replaced by `loader`, over the same var axis: no gene,
   * value or view changes, nothing is dropped.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Function} loader
   * @returns {{dropped: import('./carried-choices.js').DroppedChoice[], commit: () => void, rollback: () => void}}
   */
  _stageVarLoader(loader) {
    const previous = this.varFieldLoader;
    return {
      dropped: [],
      commit: () => this.setVarFieldLoader(loader),
      rollback: () => this.setVarFieldLoader(previous),
    };
  }

  /**
   * The gene list `next` maps, read (with its values' cells' totals where
   * they are shown normalized) and staged to replace the var axis
   * (`var-axis.js` `stageVarAxisReplacement`). `sameMatrix`: `next` maps the
   * matrix shown; `asked`: the Expression values asked; `transform`,
   * `transformChanged`: the values it is shown in, and whether they are
   * another transform's than now.
   *
   * @this {import('../core/data-state.js').DataState}
   */
  async _stageGeneList(next, current, { heavy, asked, transform, transformChanged, sameMatrix, again }) {
    let geneList;
    let varFieldLoader;
    // X and every layer share var; raw has its own axis.
    let sameAxis = true;
    if (next.expression === null) {
      // No expression matrix: an empty gene list, as a dataset without genes
      // is published.
      geneList = { n_points: this.pointCount, fields: [] };
      varFieldLoader = null;
      sameAxis = false;
    } else {
      ({ geneList, varFieldLoader } = await this.mappingVarLoaderOf(next));
      sameAxis = next.modality === current.modality && current.expression !== null
        && (current.expression === 'raw') === (next.expression === 'raw');
    }
    // A matrix keeps its cells' totals in this dataset (`matrixLineage`).
    const lineage = varFieldLoader === null ? null : this.matrixLineage(next, geneList.fields);
    if (transform.normalize && lineage !== null) await this.cellTotalsForChange({ base: varFieldLoader, lineage, heavy });
    return this.stageVarAxisReplacement({
      geneList,
      varFieldLoader,
      sameAxis,
      // A gene's values carried over only in the units they were read in.
      sameMatrix: sameMatrix && !transformChanged,
      transform,
      lineage,
      unitsChanged: transformChanged || !(sameMatrix || this._matricesInSameUnits(current, next)),
      mapping: next,
      asked,
      heavy,
      // The mapped features among them: a view keeps one that was opened while another modality was mapped.
      again: again ? [next.modality] : [],
    });
  }

  /**
   * Whether the matrices two mappings map are known to hold values in the same
   * units: both hold counts, or both hold `log1p` values with one base, which
   * something says of each (taken for log1p for want of a word is not known).
   * A threshold set on one then means the same on the other.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _matricesInSameUnits(current, next) {
    const [before, after] = [current, next].map(mapping => ({ counts: this.mappingMatrixHoldsCounts(mapping), ...this.getLog1pReading({ mapping }) }));
    if (before.counts === true || after.counts === true) return before.counts === after.counts;
    return [before, after].every(({ log1p, by }) => log1p && by !== 'assumed') && sameJson(before.log1p, after.log1p);
  }

  /**
   * Whether `group` is read now in another context than the mapping shown's:
   * the expression groups within a pending modality, and gene names and the
   * highly variable genes on the axis of a pending expression matrix.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _expressionContextDiffers(group) {
    if (!EXPRESSION_GROUPS.includes(group)) return false;
    const current = this.dataMapping;
    const modality = this._pendingModality ?? null;
    if (modality !== null && modality !== (current?.modality ?? null)) return true;
    return (group === 'geneNames' || group === 'highlyVariable')
      && this._pendingExpression !== undefined
      && this._pendingExpression !== (current?.expression ?? null);
  }

  /**
   * Run `read` with gene-name choices taken from the axis of `expression`
   * (null: no matrix), of `modality` (a multimodal dataset's) when given.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _withPendingExpression(expression, read, modality = undefined) {
    const saved = [this._pendingExpression, this._pendingModality];
    this._pendingExpression = expression;
    if (modality !== undefined) this._pendingModality = modality;
    try {
      return read();
    } finally {
      [this._pendingExpression, this._pendingModality] = saved;
    }
  }

  /**
   * Run `read` with every expression choice (`getMappingGroupChoices`,
   * `getGeneNameChoices`, …) taken from `modality`: a panel showing a
   * modality not applied yet lists that modality's matrices and columns.
   * Null reads the mapping's.
   *
   * @this {import('../core/data-state.js').DataState}
   * @template T
   * @param {string|null} modality
   * @param {() => T} read
   * @returns {T}
   */
  withMappingModality(modality, read) {
    const saved = this._pendingModality;
    this._pendingModality = modality ?? saved;
    try {
      return read();
    } finally {
      this._pendingModality = saved;
    }
  }

  /**
   * The expression groups a mapping takes when it moves to `modality`: that
   * modality's default expression matrix (`defaultExpression`), its var
   * index for names, its log1p, and its highly variable column
   * (each as a dataset opening with that modality would).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   * @returns {{expression: string|null, geneNames: string, log1p: Object, highlyVariable: string|null}}
   */
  defaultModalityGroups(modality) {
    const scope = modalityScope(this.getMappingCandidates(), modality)?.scope;
    if (scope === undefined) throw Object.assign(new RangeError(`This dataset has no modality '${modality}'.`), { code: 'modality-unknown' });
    const layers = scope.layers.filter(layer => layer.usable).map(layer => layer.key);
    const { expression } = defaultExpression({
      hasX: scope.X !== null,
      hasRaw: scope.raw !== null && scope.raw.X !== null,
      layers,
    });
    return { expression, geneNames: 'index', log1p: defaultLog1pOf(scope).log1p, highlyVariable: defaultHighlyVariableOf(scope, expression) };
  }

  /**
   * The mapping `changes` make of `base`, with the groups that follow the
   * modality and the expression matrix moved with them when `changes` does
   * not name them: the one rule of the panel's menus and of `mapping.set`
   * (an agent's or a notebook's change naming only the matrix).
   *
   * - Another modality: its default expression matrix and log1p, its var
   *   index for names, and its highly variable genes, each as a dataset
   *   opening with that modality would (`defaultModalityGroups`).
   * - Another expression matrix: the gene names keep their column when the
   *   new matrix's var axis has one of that name (`X` and every layer share
   *   `var`, `raw` has `raw.var`), else take its var index; the highly
   *   variable genes keep their column likewise, else take the new axis's
   *   default (`highly_variable` when it is true/false there), as opening on
   *   that matrix would. On the same axis none stays none.
   *
   * A modality or matrix the dataset does not have is left as named, for the
   * mapping's refusal to name it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} base - The mapping changed (the one shown, with what is staged)
   * @param {Object} changes - The groups named, by the mapping's keys
   * @returns {Object} The whole next mapping
   */
  followMappingChanges(base, changes) {
    const next = { ...base, ...changes };
    const named = group => Object.hasOwn(changes, group);
    const candidates = this.getMappingCandidates();
    if (candidates === null || !this.canChangeMappingGroup('expression')) return next;
    if (named('modality') && !sameJson(changes.modality, base.modality)) {
      const scope = modalityScope(candidates, next.modality ?? null)?.scope;
      if (scope === undefined || !(modalityNames(candidates) ?? []).includes(next.modality)) return next;
      const defaults = this.defaultModalityGroups(next.modality);
      // Proteins are read from the matrix of the values they are asked in.
      if (!named('expression')) next.expression = this.matrixOfValues?.({ modality: next.modality, expression: defaults.expression }) ?? defaults.expression;
      next.log1p = defaults.log1p;
      if (!named('geneNames')) next.geneNames = 'index';
      if (!named('highlyVariable')) next.highlyVariable = defaultHighlyVariableOf(scope, next.expression);
      return next;
    }
    if (!named('expression') || sameJson(changes.expression, base.expression)) return next;
    const scope = modalityScope(candidates, next.modality ?? null)?.scope;
    if (scope === undefined || (next.expression !== null && expressionAxisRoute(candidates, next.expression, next.modality ?? null) === null)) {
      return next;
    }
    return this._withPendingExpression(next.expression, () => {
      const offers = (choices, value) => choices.some(choice => choice.value === value && choice.usable);
      if (!named('geneNames') && !offers(this.getGeneNameChoices(next.expression), next.geneNames)) {
        next.geneNames = 'index';
      }
      if (!named('highlyVariable')
        && !(next.highlyVariable !== null && offers(this.getHighlyVariableChoices(next.expression), next.highlyVariable))) {
        const axisMoved = base.expression === null || next.expression === null
          || (base.expression === 'raw') !== (next.expression === 'raw');
        next.highlyVariable = axisMoved ? defaultHighlyVariableOf(scope, next.expression) : null;
      }
      return next;
    }, next.modality ?? null);
  }

  /**
   * Whether the expression matrix `mapping` maps holds counts (an integer
   * dtype, or whole non-negative first values, as its menu says
   * "· counts"); false when it maps none, or reads it as log1p; null while it is not known
   * (`expressionHoldsCounts`: the catalog has not read its values).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object|null} mapping
   * @returns {boolean|null}
   */
  mappingMatrixHoldsCounts(mapping) {
    if (mapping?.expression == null) return false;
    if (this.getMappingCandidates() === null) return null;
    return this.withMappingModality(mapping.modality ?? null, () => expressionHoldsCounts(
      this._expressionScope(), mapping.expression, markedLog1p(mapping, { modality: mapping.modality ?? null, expression: mapping.expression }),
    ));
  }

  /**
   * The obs field of the cells' totals of the expression matrix `mapping`
   * maps, where that holds counts without their ambient RNA, as its menu says
   * "· corrected" (`data/library-sizes.js` `totalsFieldsOf`); null for any
   * other matrix.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object|null} mapping
   * @returns {string|null}
   */
  mappingOwnTotals(mapping) {
    if (mapping?.expression == null || this.getMappingCandidates() === null) return null;
    const modality = mapping.modality ?? null;
    const corrected = this.withMappingModality(modality, () => matrixFacts(this._expressionScope(), mapping.expression)?.corrected === true);
    return corrected ? correctedTotalsKey(matrixRef(mapping.expression, modality)) : null;
  }

  /**
   * What the samples of the matrix `mapping` maps hold, where that is not of
   * one kind (`data/anndata/probe.js` `MixedValues`); null for one kind, for
   * none, and while it is not known.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object|null} mapping
   * @returns {import('../../../data/anndata/probe.js').MixedValues|null}
   */
  mappingMatrixMixes(mapping) {
    if (mapping?.expression == null || this.getMappingCandidates() === null) return null;
    return this.withMappingModality(mapping.modality ?? null, () => matrixFacts(this._expressionScope(), mapping.expression)?.mixed ?? null);
  }

  /**
   * The modality expression choices are read from now: the pending one, else the mapping's.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _modalityInUse() {
    return this._pendingModality ?? this.dataMapping?.modality ?? null;
  }

  /**
   * The expression side choices are read from now: the dataset's, or its modality's.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _expressionScope() {
    const candidates = this.getMappingCandidates();
    return modalityScope(candidates, this._modalityInUse())?.scope ?? candidates;
  }

  /**
   * Load and check everything the changed groups of `next` need, without
   * changing what is shown, and return the steps that publish them.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} current
   * @param {Object} next
   * @param {{requireCurrent: () => void, heavy?: ((estimate: Object) => Promise<void>)|null, signal?: AbortSignal|null}} owner - `requireCurrent`
   *   throws once the dataset the mapping was asked of is no longer the one
   *   shown; checked after every stage's reads and before every commit step,
   *   so a refusal is recorded on, and a step published to, only that
   *   dataset. `heavy`: asks for heavy work a stage finds (the cells' totals
   *   of another matrix, normalized values: `expression-values.js`
   *   `cellTotalsForChange`), the action's `ctx.heavy`; null for the person.
   *   `expression`: the Expression values the genes stage shows the matrix
   *   in (`applyDataMapping`), else the ones asked now.
   * @returns {Promise<{changed: boolean, dropped: import('./carried-choices.js').DroppedChoice[],
   *   commit: () => Promise<number>, rollback: () => Promise<Error[]>}>} `dropped`: what the genes stage cannot carry;
   *   `commit` answers how many analysis results it closed
   */
  async _stageMappingGroups(current, next, { requireCurrent, heavy = null, expression = undefined, signal = null }) {
    const steps = [];
    const staged = new Set();
    for (const group of MAPPING_GROUPS) {
      if (sameJson(current[group], next[group])) continue;
      const stageName = STAGE_OF_GROUP[group];
      if (staged.has(stageName)) continue;
      staged.add(stageName);
      const stage = GROUP_STAGES[stageName];
      if (stage === undefined) {
        throw Object.assign(new RangeError(
          `This mapping changes the ${MAPPING_GROUP_LABELS[group]}, which ${UNCHANGEABLE_GROUP_CLAUSE}.`
        ), { code: 'mapping-group-unchangeable' });
      }
      try {
        // Stopped, a stage's reads are left (they publish nothing) and nothing more is staged.
        steps.push(await awaitWithSignal(stage.call(this, next, current, { heavy, expression }), signal));
        requireCurrent();
      } catch (error) {
        requireCurrent();
        if (error instanceof MappingLoadError) {
          this._markMappingChoiceUnusable(refusedGroup(stageName, error, next), error.key, error.reason);
        }
        throw error;
      }
    }
    const committed = [];
    return {
      changed: steps.length > 0,
      dropped: steps.flatMap(step => step.dropped ?? []),
      async commit() {
        let closed = 0;
        for (const step of steps) {
          await untilGraphicsBack(signal);
          requireCurrent();
          closed += await step.commit() ?? 0;
          committed.push(step);
        }
        return closed;
      },
      async rollback() {
        const errors = [];
        for (const step of committed.reverse()) {
          try {
            await untilGraphicsBack();
            await step.rollback();
          } catch (error) {
            errors.push(error);
          }
        }
        committed.length = 0;
        return errors;
      },
    };
  }

  /**
   * The runtime registered for the open dataset.
   * @this {import('../core/data-state.js').DataState}
   */
  _requireMappingRuntime() {
    if (this._mappingRuntime === null || this._mappingRuntime === undefined) {
      throw Object.assign(new Error('The data-mapping runtime is not registered.'), { code: 'mapping-runtime-missing' });
    }
    return this._mappingRuntime;
  }
}

/**
 * The group a load-time refusal is recorded under: a genes refusal names a
 * var column (gene names) or a matrix (expression).
 */
function refusedGroup(stageName, error, next) {
  if (stageName !== 'genes') return stageName;
  if (next.modality === error.key) return 'modality';
  return next.geneNames === `column:${error.key}` ? 'geneNames' : 'expression';
}

/**
 * The stage step of each group: called with the group's next value on
 * DataState, it loads and checks what that value needs and returns
 * `{commit, rollback}`.
 */
const GROUP_STAGES = Object.freeze({
  /**
   * The neighbor graph: its summary is read (and, in the browser, the graph
   * itself extracted and checked) before anything changes; commit hands the
   * connectivity owner the new graph, rollback the previous one.
   */
  async knn(next) {
    const key = next.knn;
    const runtime = this._requireMappingRuntime();
    let graph = { summary: null, url: null };
    if (key !== null) {
      const index = obspIndexOf(this.getMappingCandidates(), key);
      if (index < 0) {
        throw Object.assign(new RangeError(`This dataset has no obsp['${key}'].`), { code: 'obsp-missing' });
      }
      const url = `${runtime.getBaseUrl()}${mappingGraphPath(index)}`;
      const summary = await loadConnectivitySummary(url, {});
      if (summary === null) {
        throw new MappingLoadError(
          key,
          'not present in this dataset',
          `obsp['${key}'] is not present in this dataset.`
        );
      }
      graph = { summary, url };
    }
    const previous = runtime.getConnectivityGraph();
    return {
      commit() {
        runtime.replaceConnectivityGraph(graph);
      },
      rollback() {
        runtime.replaceConnectivityGraph({
          summary: previous.summary,
          url: previous.url,
        });
      },
    };
  },

  /**
   * The latent space: every categorical field's outlier route becomes the
   * route of the new space (`outliers/{obsm}/{field}`), or none. Nothing is read here: outlier filters
   * in use get their quantiles after the commit (`stageLatentReplacement`).
   */
  async latent(next) {
    const candidates = this.getMappingCandidates();
    const obsmIndex = next.latent === null ? -1 : obsmIndexOf(candidates, next.latent);
    if (next.latent !== null && obsmIndex < 0) {
      throw Object.assign(new RangeError(`This dataset has no obsm['${next.latent}'].`), { code: 'obsm-missing' });
    }
    return this.stageLatentReplacement({
      outlierPathFor: fieldIndex => (
        obsmIndex < 0 ? null : mappingLatentOutlierPath(obsmIndex, fieldIndex)
      ),
    });
  },

  /**
   * The vector fields: a manager for the new bindings is built before
   * anything changes (a binding that cannot be drawn is refused); nothing is
   * read until a view shows a field. Commit hands it to the views and drops
   * the overlay's uploaded data, so no binding outlives its mapping.
   */
  async vectorFields(next, current) {
    const runtime = this._requireMappingRuntime();
    const manager = runtime.createVectorFieldManager(next);
    const publish = replacement => {
      this.viewer?.resetVectorFieldOverlay();
      this.setVectorFieldManager(replacement);
    };
    return {
      commit() {
        publish(manager);
      },
      rollback() {
        // The replaced manager was retired when it was replaced.
        publish(runtime.createVectorFieldManager(current));
      },
    };
  },

  /**
   * The gene list: an AnnData file's gene names and expression matrix are
   * read through `var/{axis}/{names}`. Only the genes a
   * view is colored or filtered by are read now; the rest load on demand. Normalized
   * values of a matrix whose cells' totals are not kept yet read them first
   * (asked for as heavy work by `heavy`, `cellTotalsForChange`), so the
   * change, not a later read, sums the matrix.
   *
   * A change of the highly variable genes (a person's choice, a computed
   * gene selection landing) or of how the matrices are read (a person's
   * choice, what their values tell once they are read) leaves every gene,
   * every value and the var axis as they are: the gene list shown is kept,
   * not read again or published anew, and only its loader is made anew for
   * another column (`_markingVarLoaderOf`). The analyses are then told
   * (`highlyVariableGenesChanged`; `'mapping:changed'`), a result that read
   * what changed is out of date, and the Analysis panel stays as it stands,
   * a run that waited for the values among it. What they computed goes
   * (`resetGeneAnalysis`: results and caches, and it answers how many results
   * those were; the settings stay) only when the genes or their values
   * change, as they do where counts shown normalized are now read as log1p;
   * the change then ends once the analyses stand again: a state put back next
   * opens its own in a panel that is whole. `again`: the matrix is another one
   * under the same name, so nothing read of it stays.
   */
  async genes(next, current, { heavy = null, expression = undefined, again = false } = {}) {
    const runtime = this._requireMappingRuntime();
    // The expression transform asked (with the mapping, or now), as the new
    // matrix takes it.
    const asked = expression ?? this.getExpressionTransform();
    const transform = this.shownTransformFor(next, asked);
    const transformChanged = transformKey(transform) !== transformKey(this.getShownExpressionTransform());
    const sameMatrix = !again && next.expression !== null && next.modality === current.modality && next.expression === current.expression;
    const genesKept = sameMatrix && !transformChanged && !this.featureValuesChange(asked) && next.geneNames === current.geneNames;
    const marksChanged = genesKept && next.highlyVariable !== current.highlyVariable;
    // Read as counts now, or no longer: the genes kept are drawn with their zeros gray, or in the scale.
    const holdsCounts = mapping => this.mappingMatrixHoldsCounts(mapping) === true;
    const zerosChanged = genesKept && holdsCounts(next) !== holdsCounts(current);
    // The gene list is kept only where it is shown: one that could not be read is read again.
    const listShown = this.varFieldLoader !== null && !this.areGenesPending() && this.getGeneListFailure() === null;
    const step = !(genesKept && listShown) ? await this._stageGeneList(next, current, { heavy, asked, transform, transformChanged, sameMatrix, again })
      : marksChanged ? this._stageVarLoader(this._markingVarLoaderOf(next))
        : NOTHING_STAGED;
    const askedBefore = this.getExpressionTransform();
    return {
      dropped: step.dropped,
      commit: async () => {
        step.commit();
        // Values asked with the mapping (a restore's) are the ones asked now.
        if (!sameSetting(asked, askedBefore)) {
          this._expressionTransform = asked;
          this.emit('expression:changed', { asked, shown: transform });
        }
        if (marksChanged) this.highlyVariableGenesChanged();
        if (zerosChanged) this.redrawForCountsKnown();
        return genesKept ? 0 : runtime.resetGeneAnalysis();
      },
      rollback: () => {
        step.rollback();
        this._expressionTransform = askedBefore;
        // The genes marked before are the marked ones again: told as their change was.
        if (marksChanged) this.highlyVariableGenesChanged();
        if (zerosChanged) this.redrawForCountsKnown();
      },
    };
  },
});
