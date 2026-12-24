/**
 * @fileoverview Features of a modality the data mapping does not map (the
 * proteins of a CITE-seq dataset while its RNA is mapped), shown beside the
 * mapped genes: found by the same search, colored, filtered and highlighted
 * by like any gene.
 *
 * - **Its name** is the one MuData gives a modality's own (`modalityKey`):
 *   `prot:CD3`. Any action, view or session names it as a gene of that name;
 *   `openFeatures` makes it a field of every view's gene list the first time
 *   something does. That is no edit of the person's: nothing is recorded, a
 *   session names the feature where it is used, and the field stays until
 *   another dataset is shown.
 * - **Its values** are its own modality's, read as mapping that modality
 *   would (`featureMapping`: its default matrix, or the mapped one when the
 *   modality is mapped) and shown in the Expression values that matrix takes
 *   (`shownTransformFor`), over that matrix's own cells' totals
 *   (`matrixLineage`): a protein is never divided by the RNA's.
 * - **It is no gene of the mapped matrix**, so nothing that walks those (an
 *   analysis over all genes, the cells' totals, a gene set) meets it: like a
 *   copy the person made, it follows them in the list (`_isUserDefined`).
 *
 * A modality's feature names are read when they are first needed (the gene
 * search opened, a feature named) and kept with their loader until the
 * dataset or the order of its cells changes (`dropFeatureLists`).
 *
 * @module state/managers/modality-features
 */

import { datasetFieldIndex, datasetKeyOf, isDatasetField, isModalityFeature, isReadFromFile, sourceKeyOf } from '../../utils/field-identity.js';
import { FieldSource, ChangeType } from '../../utils/field-constants.js';
import { getFieldRegistry } from '../../utils/field-registry.js';
import { transformKey } from '../../../data/expression-transform.js';
import { modalityKey } from '../../../data/anndata/element-slots.js';
import { modalityNames } from '../../../data/data-mapping-candidates.js';
import { countsAntibodies, modalityRole } from '../../../data/modality-roles.js';
import { throwIfAborted } from '../../../utils/abort.js';

/**
 * @typedef {Object} FeatureList A modality's features and how one is read
 * @property {string} modality
 * @property {Object} mapping - The data mapping its matrix is read by
 * @property {ReadonlyArray<{key: string}>} fields - The features, as the matrix's gene list describes them
 * @property {Object|null} geneNames - How they are named, as `varData.geneNames` says it of the mapped matrix's genes
 * @property {Map<string, number>} places - Each feature's place by its name
 * @property {Function} base - The matrix's own gene loader
 * @property {Map<string, Function>} shown - The loader that shows each Expression values asked so far
 */

/**
 * @typedef {Object} SearchableFeature A feature of another modality, as a search lists it
 * @property {string} name - The name it is opened under (`prot:CD3`)
 * @property {string} feature - Its own name (`CD3`)
 * @property {string} modality
 */

/** @type {WeakMap<FeatureList, Map<string, string[]>>} */
const loweredKeys = new WeakMap();

/** The names of a list by their lower case, made once: a list of names is looked up in each modality. */
function keysByLower(list) {
  let byLower = loweredKeys.get(list);
  if (byLower === undefined) {
    byLower = new Map();
    for (const key of list.places.keys()) {
      const lower = key.toLowerCase();
      const keys = byLower.get(lower);
      if (keys === undefined) byLower.set(lower, [key]);
      else keys.push(key);
    }
    loweredKeys.set(list, byLower);
  }
  return byLower;
}

/** What a feature list is kept by: the matrix its values are read from, as its mapping reads it. */
const featureListKey = ({ modality, expression, log1p }) => JSON.stringify([modality, expression, log1p]);

export class DataStateModalityFeatureMethods {
  /** The modalities of the dataset; none for one of a single feature space. @this {import('../core/data-state.js').DataState} @returns {string[]} */
  _modalityNames() {
    const candidates = this.getMappingCandidates?.() ?? null;
    return candidates === null ? [] : modalityNames(candidates) ?? [];
  }

  /**
   * The modalities whose features can be shown beside the mapped one's:
   * every other one with an expression matrix, in the dataset's order; none
   * for a dataset of one feature space.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {string[]}
   */
  featureModalities() {
    if (!this.canChangeMappingGroup('expression')) return [];
    return this._modalityNames().filter(name => name !== this.dataMapping?.modality && this.defaultModalityGroups(name).expression !== null);
  }

  /** Whether proteins are among what a gene is chosen from: what every search of the genes says it holds. @this {import('../core/data-state.js').DataState} */
  measuresProteins() {
    return [this.dataMapping?.modality ?? null, ...this.featureModalities()].some(name => modalityRole(name) === 'proteins');
  }

  /** Whether proteins or hashtags are, whose values and cutoffs are not a gene's (`modality-roles.js` `countsAntibodies`). @this {import('../core/data-state.js').DataState} */
  measuresAntibodies() {
    return [this.dataMapping?.modality ?? null, ...this.featureModalities()].some(countsAntibodies);
  }

  /**
   * The data mapping a modality's features are read by: the one given (the
   * one shown) when it maps that modality, else what moving to the modality
   * would map, of proteins the matrix of the values `asked` of them
   * (`expression-values.js` `matrixOfValues`). Features are named by the
   * modality's own var index.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   * @param {Object} [mapping]
   * @param {import('../../../data/expression-transform.js').ExpressionSetting} [asked]
   */
  featureMapping(modality, mapping = this.dataMapping, asked = this.getExpressionTransform()) {
    const opened = () => {
      const groups = this.defaultModalityGroups(modality);
      return { expression: this.matrixOfValues({ modality, expression: groups.expression }, asked), log1p: groups.log1p };
    };
    const groups = mapping?.modality === modality && mapping.expression !== null ? { expression: mapping.expression, log1p: mapping.log1p } : opened();
    return { ...mapping, modality, expression: groups.expression, log1p: groups.log1p, geneNames: 'index', highlyVariable: null };
  }

  /**
   * A modality's features, read once for each matrix they are read from.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   * @param {Object} [mapping] - The data mapping shown, or one about to be
   * @param {import('../../../data/expression-transform.js').ExpressionSetting} [asked] - The Expression values shown, or about to be
   * @returns {Promise<FeatureList>}
   */
  async featureList(modality, mapping = this.dataMapping, asked = this.getExpressionTransform()) {
    const own = this.featureMapping(modality, mapping, asked);
    this._featureLists ??= new Map();
    const lists = this._featureLists;
    const key = featureListKey(own);
    const known = lists.get(key);
    if (known !== undefined) return known.promise;
    const points = this.pointCount;
    const entry = { mapping: own, read: null, promise: null };
    entry.promise = this.mappingVarLoaderOf(own).then(({ geneList, varFieldLoader }) => {
      entry.read = {
        modality,
        mapping: own,
        fields: Object.freeze(geneList.fields),
        geneNames: geneList.geneNames ?? null,
        places: new Map(geneList.fields.map((field, index) => [field.key, index])),
        // The open cells grown or cut in place while its names were read.
        base: this.pointCount === points ? varFieldLoader : varFieldLoader.resized(this.pointCount),
        shown: new Map(),
      };
      return entry.read;
    });
    lists.set(key, entry);
    // A read that failed is tried again when next needed.
    entry.promise.catch(() => { if (lists.get(key) === entry) lists.delete(key); });
    return entry.promise;
  }

  /**
   * The feature list `featureList` would answer, when its names are read;
   * else null. Reads nothing.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   * @param {Object} [mapping]
   * @returns {FeatureList|null}
   */
  featureListRead(modality, mapping = this.dataMapping) {
    return this._featureLists?.get(featureListKey(this.featureMapping(modality, mapping)))?.read ?? null;
  }

  /**
   * The matrix of another modality, as a run over a list of its features
   * reads it: what `openExpressionMatrix` answers of another matrix of the
   * mapped one, its features by their own names (`CD3`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   * @returns {Promise<Awaited<ReturnType<import('../core/data-state.js').DataState['openExpressionMatrix']>>>}
   */
  async openFeatureMatrix(modality) {
    const { mapping, fields, geneNames, base } = await this.featureList(modality);
    return Object.freeze({ expression: mapping.expression, generation: this._datasetGeneration, fields, geneNames, modality, loader: base });
  }

  /**
   * Each open cell's totals of the matrix of another modality
   * (`mappedLibrarySizes` of the mapped one's), or what its centered log
   * ratios divide by: the features shown and every run share one pass.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   * @param {{readTo: number, signal?: AbortSignal|null, owner?: string|null, onGenes?: import('../../../data/library-sizes.js').GenesSummed|null}} options
   * @returns {Promise<import('../../../data/library-sizes.js').LibrarySizes>}
   */
  async featureLibrarySizes(modality, { readTo, signal = null, owner = null, onGenes = null }) {
    const { mapping, fields, base } = await this.featureList(modality);
    return this._lineageLibrarySizes(base, this.matrixLineage(mapping, fields), { readTo, signal, owner, onGenes });
  }

  /**
   * How one feature is read and shown: its place in its modality's list and
   * the loader that shows it in the Expression values `asked`, over that
   * matrix's cells' totals; null for a feature the matrix does not hold.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {FeatureList} list
   * @param {string} feature
   * @param {import('../../../data/expression-transform.js').ExpressionTransform} [asked]
   * @returns {{descriptor: Object, loader: Function, transform: Object, lineage: Object}|null}
   */
  featureReading(list, feature, asked = this.getExpressionTransform()) {
    const place = list.places.get(feature);
    if (place === undefined) return null;
    const transform = this.shownTransformFor(list.mapping, asked);
    const lineage = this.matrixLineage(list.mapping, list.fields);
    const key = transformKey(transform);
    if (!list.shown.has(key)) list.shown.set(key, this.shownVarLoader(list.base, transform, { lineage }));
    return { descriptor: list.fields[place], loader: list.shown.get(key), transform, lineage };
  }

  /**
   * How the feature a field shows is read now (`featureReading`), its
   * modality's names read first when they are not.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field - A modality feature's
   * @param {{mapping?: Object, asked?: Object}} [values] - The data mapping and Expression values shown, or about to be
   */
  async readingOfFeature(field, { mapping = this.dataMapping, asked = this.getExpressionTransform() } = {}) {
    const { modality, sourceKey } = field._sourceField;
    const reading = this.featureReading(await this.featureList(modality, mapping, asked), sourceKey, asked);
    if (reading === null) {
      throw Object.assign(new RangeError(`The matrix shown of ${modality} has no feature "${sourceKey}".`), { code: 'gene-copy-source-missing' });
    }
    return reading;
  }

  /** The loader `readingOfFeature` answers, when it is known without a read; else null. @this {import('../core/data-state.js').DataState} */
  featureLoaderNow(field) {
    const { modality, sourceKey } = field._sourceField;
    const list = this.featureListRead(modality);
    return list === null ? null : this.featureReading(list, sourceKey)?.loader ?? null;
  }

  /**
   * The modality and the feature a name is of (`prot:CD3`), or null: the
   * longest modality of the dataset it begins with.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} name
   * @returns {{modality: string, feature: string}|null}
   */
  featureNamed(name) {
    const modality = this._modalityNames()
      .filter(each => name.startsWith(modalityKey(each, '')))
      .sort((a, b) => b.length - a.length)[0];
    return modality === undefined ? null : { modality, feature: name.slice(modalityKey(modality, '').length) };
  }

  /**
   * Whether `openFeatures` could make `name` a field, or say more of a name
   * that is none, told without a read: true too while the names it looks
   * through are not read.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} name
   */
  mayOpenFeature(name) {
    const named = this.featureNamed(name);
    if (named === null) return this.otherFeaturesRead() === null;
    if (this.featureMapping(named.modality).expression === null) return false;
    return this.featureListRead(named.modality)?.places.has(named.feature) ?? true;
  }

  /**
   * Make each of `names` that is a feature by its modality (`prot:CD3`), and
   * no gene of the list yet, a field of the gene list. Any other name is
   * left for whoever looks it up; for one no gene has, the other modalities'
   * names are read too, so a refusal can say which has it (`featuresLike`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<string>} names
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async openFeatures(names, { signal = null } = {}) {
    if (names.length === 0 || this._modalityNames().length === 0) return;
    await this.whenGenesListed();
    const listed = new Set((this.varData?.fields ?? []).flatMap(field => [field.key, datasetKeyOf(field)]));
    for (const name of new Set(names)) {
      if (listed.has(name)) continue;
      throwIfAborted(signal);
      const named = this.featureNamed(name);
      if (named === null) {
        await Promise.all(this.featureModalities().map(modality => this.featureList(modality)));
        continue;
      }
      if (this.featureMapping(named.modality).expression === null) continue;
      const index = (await this.featureList(named.modality)).places.get(named.feature);
      throwIfAborted(signal);
      if (index !== undefined) this._addFeature(name, named, index);
    }
  }

  /**
   * The genes among `names`, mapped now, that stay shown once `mapping` maps
   * another modality, each as a feature of the modality left (`rna:CD3E`):
   * the matrix mapped next may give another gene the same name (the protein
   * CD4 for the gene CD4). Empty when the modality stays.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<string>} names - By their names in the file (`_originalKey`)
   * @param {Object} mapping - The data mapping about to be shown
   * @returns {Promise<Map<string, Object>>} Each gene's name to the feature's field
   */
  async featuresLeft(names, mapping) {
    const left = this.dataMapping?.modality ?? null;
    const features = new Map();
    if (names.length === 0 || left === null || left === (mapping?.modality ?? null) || this.dataMapping.expression === null) return features;
    // The matrix mapped now lists its genes in the order of its var index, whatever names them.
    const { fields } = await this.featureList(left);
    const places = new Map(this.varData.fields.flatMap((field, place) => (isDatasetField(field) ? [[datasetKeyOf(field), place]] : [])));
    for (const name of new Set(names)) {
      const place = places.get(name);
      if (place === undefined) continue;
      const feature = fields[place].key;
      const key = modalityKey(left, feature);
      this._addFeature(key, { modality: left, feature }, place);
      features.set(name, this.varData.fields.find(field => field.key === key));
    }
    return features;
  }

  /**
   * One feature added to the gene list of every view.
   * @this {import('../core/data-state.js').DataState}
   */
  _addFeature(name, { modality, feature }, index) {
    // Named twice at once, it is added once.
    if (this.varData.fields.some(field => field.key === name)) return;
    const { id } = this._userDefinedFields.createModalityFeature({ key: name, modality, feature, index });
    for (const view of new Set([this, ...this.viewContexts.values()])) {
      if (Array.isArray(view.varData?.fields)) this._injectUserDefinedFieldsForSource(FieldSource.VAR, view);
    }
    getFieldRegistry().invalidate();
    this._notifyFieldChange(FieldSource.VAR, this.varData.fields.findIndex(field => field._userDefinedId === id), ChangeType.CREATE, { userDefinedId: id });
  }

  /**
   * Every feature of the other modalities, by the name it is opened under,
   * its own name and its modality: what a search of the genes looks through
   * too. The names are read when they are not.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Promise<ReadonlyArray<SearchableFeature>>}
   */
  async otherFeatures() {
    const lists = await Promise.all(this.featureModalities().map(modality => this.featureList(modality)));
    return this._searchable(lists);
  }

  /** `otherFeatures` when every name is read, else null: reads nothing. @this {import('../core/data-state.js').DataState} */
  otherFeaturesRead() {
    const lists = this.featureModalities().map(modality => this.featureListRead(modality));
    return lists.includes(null) ? null : this._searchable(lists);
  }

  /** The features of `lists` as a search lists them, made once for the same lists. @this {import('../core/data-state.js').DataState} */
  _searchable(lists) {
    const made = this._searchableFeatures;
    if (made !== undefined && made.lists.length === lists.length && made.lists.every((list, i) => list === lists[i])) return made.features;
    const features = Object.freeze(lists.flatMap(({ modality, fields }) => fields.map(({ key }) => Object.freeze({
      name: modalityKey(modality, key), feature: key, modality,
    }))));
    this._searchableFeatures = { lists, features };
    return features;
  }

  /**
   * The features of other modalities named like `name`, in any case, among
   * those whose names were read: what a refusal of a gene offers.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} name
   * @returns {string[]}
   */
  featuresLike(name) {
    const wanted = (this.featureNamed(name)?.feature ?? name).toLowerCase();
    return this.featureModalities().flatMap(modality => {
      const list = this.featureListRead(modality);
      return list === null ? [] : (keysByLower(list).get(wanted) ?? []).map(key => modalityKey(modality, key));
    });
  }

  /**
   * Those of `names`, which no gene of the modality `reads` (the mapped one)
   * has, that are features of another modality, by the name they are opened
   * under (`prot:CD3`) or their own (`CD3`, once the names are read:
   * `otherFeatures`): what a method that reads one modality says of them
   * (`utils/other-modality.js`). Reads nothing: a name of a modality whose
   * features are not read is taken at its word.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<string>} names
   * @param {string|null} [reads]
   * @returns {Array<import('../../utils/other-modality.js').OtherFeature>}
   */
  featuresAmong(names, reads = this.dataMapping?.modality ?? null) {
    if (this._modalityNames().length === 0) return [];
    return [...new Set(names)].flatMap(asked => {
      const named = this.featureNamed(asked);
      if (named?.modality === reads && reads !== null) return [];
      if (named !== null && this.mayOpenFeature(asked)) return [{ asked, name: asked, modality: named.modality }];
      const found = this.featuresLike(asked).map(name => ({ asked, name, modality: this.featureNamed(name).modality })).find(({ modality }) => modality !== reads);
      return found === undefined ? [] : [found];
    });
  }

  /**
   * Where names no gene of the mapped matrix has are in this dataset: among
   * the features of another modality, whose names are read for it, else in
   * another gene name source of the file (`findGeneNamesChoice`). Null when
   * they are nowhere.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<string>} names
   * @param {{signal?: AbortSignal|null, reads?: string|null}} [options] - `reads`: the modality whose genes lack them
   * @returns {Promise<{features: Array<import('../../utils/other-modality.js').OtherFeature>, names: string[]}|{value: string, label: string, names: string[]}|null>}
   */
  async findNamesElsewhere(names, { signal = null, reads = this.dataMapping?.modality ?? null } = {}) {
    if (names.length > 0 && this.featureModalities().length > 0) {
      await this.otherFeatures();
      throwIfAborted(signal);
      const features = this.featuresAmong(names, reads);
      if (features.length > 0) return { features, names: features.map(({ asked }) => asked) };
    }
    return this.findGeneNamesChoice(names, { signal });
  }

  /**
   * The Expression values the values of a gene field are in: the mapped
   * matrix's, or a feature's own modality's, a copy those of what it copies.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field
   * @returns {import('../../../data/expression-transform.js').ExpressionTransform}
   */
  valuesShownOf(field) {
    const feature = this.featureOf(field);
    return feature === null ? this.getShownExpressionTransform() : this.shownTransformFor(this.featureMapping(feature._sourceField.modality));
  }

  /** The lineage of cells' totals of the matrix a feature is of (`matrixLineage`), once its names are read; null for a gene of the mapped matrix. @this {import('../core/data-state.js').DataState} */
  featureLineageOf(field) {
    const feature = this.featureOf(field);
    const list = feature === null ? null : this.featureListRead(feature._sourceField.modality);
    return list === null ? null : this.matrixLineage(list.mapping, list.fields);
  }

  /** The data mapping the matrix of a gene field is read by: the one shown, or a feature's (`featureMapping`). @this {import('../core/data-state.js').DataState} */
  mappingOfGeneField(field) {
    const feature = this.featureOf(field);
    return feature === null ? this.dataMapping : this.featureMapping(feature._sourceField.modality);
  }

  /** The feature whose values a gene field shows (its own, or the one it is a copy of), or null. @this {import('../core/data-state.js').DataState} */
  featureOf(field) {
    if (field == null || isReadFromFile(field)) return isModalityFeature(field) ? field : null;
    const fields = this.varData?.fields ?? [];
    const source = fields[datasetFieldIndex(fields, sourceKeyOf(field))];
    return isModalityFeature(source) ? source : null;
  }

  /** The gene fields that show features of another modality, and their copies: every one opened, shown now or not. @this {import('../core/data-state.js').DataState} */
  openedFeatures() {
    return (this.varData?.fields ?? []).filter(field => !isDatasetField(field) && this.featureOf(field) !== null);
  }

  /** The feature loaders read again for `n` open cells, grown or cut in place. @this {import('../core/data-state.js').DataState} */
  resizeFeatureLists(n) {
    for (const { read } of this._featureLists?.values() ?? []) {
      if (read === null) continue;
      read.base = read.base.resized(n);
      read.shown.clear();
    }
  }

  /**
   * Forget every feature list: another dataset, or its open cells in another order; or those `which` says (of a matrix made anew).
   * @this {import('../core/data-state.js').DataState}
   * @param {((list: {mapping: Object}) => boolean)|null} [which]
   */
  dropFeatureLists(which = null) {
    this._featureLists = new Map(which === null ? [] : [...this._featureLists ?? []].filter(([, list]) => !which(list)));
  }
}
