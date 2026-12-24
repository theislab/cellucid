/**
 * @fileoverview The names of a gene list matched to a dataset's genes, and
 * the gene families and sets the analyses offer. A gene list as people paste
 * and import it is read by `data/gene-sets/gene-set-files.js`.
 *
 * Shared by Gene signature, Dot plot and the score methods of Compute (the
 * one name rule, `resolveGenes`). A name the dataset does not have is
 * reported, never an error, and the analysis leaves it out and says so.
 *
 * @module analysis/shared/gene-sets
 */

import { G2M_PHASE_SET, RENAMED_SYMBOLS, S_PHASE_SET } from '../../../data/gene-sets/cell-cycle.js';
import { ensemblStableId } from '../../../data/gene-sets/ensembl-id.js';
import { columnNameWithin } from '../../../data/anndata/element-slots.js';
import { NO_IDENTITIES, identitiesOf, sharedNameText } from '../../../data/gene-names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { namesRevision } from '../../utils/field-names.js';

/**
 * The gene sets Cellucid ships (`data/gene-sets/`), offered beside a
 * person's own: Tirosh et al. 2016's cell-cycle lists.
 */
export const BUILT_IN_GENE_SETS = Object.freeze([S_PHASE_SET, G2M_PHASE_SET]);

/**
 * How the genes of a gene list are identified across a boundary (the viewer
 * protocol, GMT files, CSV tables, a notebook) and named by its file
 * (`data/gene-names.js` `identitiesOf`): the identifier of a gene is its var
 * index name. That is the name shown, unless the data mapping names the
 * genes by a var column (`geneNames.ids` then holds the index beside the
 * names), or the file gives a name to several genes: the names shown are
 * then made unique (`geneNames.renamed`, `RGS5` to `RGS5-1`), or a person
 * gave the gene another: every name it had still finds it. Made once per
 * gene list, and again when a person renamed a gene. With the modality they
 * are of, behind whose name a list may name them too (`resolveGenes`).
 *
 * @param {GeneList|null|undefined} varData - The mapped matrix's genes
 * @returns {ListIdentities}
 */
export const geneIdentities = varData => identified(varData, { shows: 'person' }).identities;

/**
 * The names a person gave genes of the mapped matrix, by the dataset's: what
 * a gene list may call them by where another matrix is read.
 *
 * @param {GeneList|null|undefined} varData - The mapped matrix's genes
 * @returns {ReadonlyMap<string, string>} The same map while no gene is renamed
 */
export const namesGiven = varData => identified(varData, { shows: 'person' }).called;

/**
 * How the genes of another matrix of the mapped modality are identified, on
 * its own axis: it lists them by the dataset's names, and `called`
 * (`namesGiven`) finds them too.
 *
 * @param {GeneList} matrix - An `openExpressionMatrix` handle
 * @param {ReadonlyMap<string, string>} called
 * @returns {ListIdentities}
 */
export const matrixIdentities = (matrix, called) => identified(matrix, { shows: 'dataset', called }).identities;

/**
 * @typedef {{fields?: ReadonlyArray<Object>, geneNames?: {ids?: ReadonlyArray<string>|null, renamed?: ReadonlyArray<ReadonlyArray<string>>}, modality?: string|null}} GeneList
 * @typedef {import('../../../data/gene-names.js').GeneIdentities & {modality?: string|null}} ListIdentities
 * @typedef {{revision: number, asked: ReadonlyMap<string, string>|null, called: ReadonlyMap<string, string>, identities: ListIdentities}} Identified
 */

/** @type {WeakMap<GeneList, Identified>} */
const kept = new WeakMap();
const NONE_CALLED = Object.freeze(new Map());

/** @returns {Pick<Identified, 'called'|'identities'>} */
function identified(list, { shows, called: asked = null }) {
  if (list === null || list === undefined) return { called: NONE_CALLED, identities: NO_IDENTITIES };
  const fields = list.fields ?? [];
  const revision = namesRevision(fields);
  const known = kept.get(list);
  if (known !== undefined && known.revision === revision && known.asked === asked) return known;
  const genes = fields.filter(field => field?._isUserDefined !== true && typeof field?.path === 'string');
  const renamed = genes.filter(field => field._originalKey !== undefined);
  const called = asked ?? (renamed.length === 0 ? NONE_CALLED : new Map(renamed.map(({ key, _originalKey }) => [_originalKey, key])));
  const ids = list.geneNames?.ids ?? null;
  const placeOf = path => Number(/\/(0|[1-9][0-9]*)$/.exec(path)?.[1] ?? Number.NaN);
  const names = genes.map(field => field._originalKey ?? field.key);
  const made = {
    revision, asked, called,
    identities: Object.freeze({
      ...identitiesOf(names, {
        renamed: list.geneNames?.renamed ?? [], ids: ids === null ? null : genes.map(({ path }, gene) => ids[placeOf(path)] ?? names[gene]), called, shows,
      }),
      modality: list.modality ?? null,
    }),
  };
  kept.set(list, made);
  return made;
}

/**
 * The gene index (`createGeneIndex`) of the genes `varData` lists, by name
 * or identifier. Made once per gene list.
 *
 * @param {Parameters<typeof geneIdentities>[0]} varData
 * @returns {ReturnType<typeof createGeneIndex>}
 */
export function geneIndexOf(varData) {
  if (varData === null || varData === undefined) return createGeneIndex([]);
  const known = indexes.get(varData);
  if (known !== undefined) return known;
  const names = (varData.fields ?? []).filter(field => field?._isUserDefined !== true && typeof field?.key === 'string').map(({ key }) => key);
  const index = createGeneIndex(names, geneIdentities(varData));
  indexes.set(varData, index);
  return index;
}

const indexes = new WeakMap();

/**
 * Index a dataset's gene names for matching: each name, each name lower-cased
 * (`byLower`), and, with `identities` (`geneIdentities`), what else each gene
 * is known by (`ids`): its identifier where it differs from its name (a var
 * column names the genes), so a gene set that crossed a boundary by
 * identifier finds its genes, and the name it had before a person renamed
 * it (`aliased`), so a list written before does; the names and identifiers several of
 * these genes have (`shared`, with any case `sharedByLower`); the names a
 * person gave one gene that are another's (`clashes`); and the modality they
 * are of.
 *
 * @param {string[]} available
 * @param {ListIdentities|null} [identities]
 * @returns {{modality: string|null, exact: Set<string>, byLower: Map<string, string[]>, ids: Map<string, string>, idsByLower: Map<string, string[]>, shared: Map<string, string[]>, sharedByLower: Map<string, string[]>, clashes: Map<string, string[]>, aliased: Set<string>, names: string[], lowered: string[], size: number}}
 */
export function createGeneIndex(available, identities = null) {
  if (!Array.isArray(available)) throw new TypeError('Available genes must be an array');
  const known = identities ?? NO_IDENTITIES;
  const exact = new Set(available);
  const byLower = new Map();
  // Genes by the stable id of the Ensembl accession naming or identifying
  // them, whatever its version (`data/gene-sets/ensembl-id.js`).
  const byStableId = new Map();
  const addStable = (accession, gene) => {
    const stable = ensemblStableId(accession);
    if (stable === null) return;
    const list = byStableId.get(stable);
    if (list === undefined) byStableId.set(stable, [gene]);
    else if (!list.includes(gene)) list.push(gene);
  };
  const lowered = new Array(available.length);
  for (let index = 0; index < available.length; index++) {
    const gene = available[index];
    const lower = gene.toLowerCase();
    lowered[index] = lower;
    const list = byLower.get(lower);
    if (list === undefined) byLower.set(lower, [gene]);
    else list.push(gene);
    addStable(gene, gene);
  }
  // The genes a list holds by the name they had when it was made: a result's, from before a gene was renamed.
  const before = new Map();
  for (const [word, name] of known.aliases) if (exact.has(word) && !exact.has(name)) before.set(name, word);
  const listed = name => (exact.has(name) ? name : before.get(name));
  // What else the genes listed here are known by.
  const ids = new Map();
  const idsByLower = new Map();
  const alsoKnown = (word, gene) => {
    if (gene === undefined || word === gene || ids.has(word)) return;
    ids.set(word, gene);
    const lower = word.toLowerCase();
    const list = idsByLower.get(lower);
    if (list === undefined) idsByLower.set(lower, [gene]);
    else if (!list.includes(gene)) list.push(gene);
    addStable(word, gene);
  };
  for (const [id, name] of known.ids) alsoKnown(id, listed(name));
  for (const [word, name] of known.aliases) alsoKnown(word, listed(name));
  for (const [name, word] of before) alsoKnown(name, word);
  const aliased = new Set([...known.aliases.keys(), ...before.keys()].filter(word => ids.has(word)));
  const clashes = new Map([...known.clashes].filter(([, genes]) => genes.every(gene => exact.has(gene))));
  const shared = new Map();
  const sharedByLower = new Map();
  for (const [word, genes] of known.shared) {
    const here = genes.map(listed).filter(gene => gene !== undefined);
    if (here.length < 2) continue;
    shared.set(word, here);
    sharedByLower.set(word.toLowerCase(), here);
  }
  return { modality: identities?.modality ?? null, exact, byLower, byStableId, ids, idsByLower, shared, sharedByLower, clashes, aliased, names: available, lowered, size: available.length };
}

/**
 * The one gene of `index` a name finds, by what the gene is known by or its
 * name (`ids` first): the exact identifier or earlier name, else the exact
 * name, else the one gene one of these matches ignoring case, else, for an
 * Ensembl accession, the one gene with the same stable id under another
 * version or none. `{gene, otherwise, genes}`: `otherwise` where it is found
 * by another case or by a name it had, `genes` those the name is of where it
 * is of several, the one it finds first; `{candidates}` where several match;
 * null where none does.
 */
function matchName(name, index) {
  const ids = index.ids ?? new Map();
  // One gene's earlier name, given to another by a person: either may be meant.
  const clash = index.clashes?.get(name);
  if (clash !== undefined) return { candidates: clash };
  const genes = index.shared?.get(name) ?? null;
  if (ids.has(name)) return { gene: ids.get(name), otherwise: index.aliased?.has(name) === true, genes };
  if (index.exact.has(name)) return { gene: name, otherwise: false, genes };
  const lower = name.toLowerCase();
  let candidates = [...new Set([...(index.idsByLower?.get(lower) ?? []), ...(index.byLower.get(lower) ?? [])])];
  // An Ensembl accession of another version names the same gene.
  const stable = candidates.length === 0 ? ensemblStableId(name) : null;
  if (stable !== null) candidates = index.byStableId?.get(stable) ?? [];
  if (candidates.length === 1) return { gene: candidates[0], otherwise: true, genes: index.sharedByLower?.get(lower) ?? null };
  return candidates.length > 1 ? { candidates } : null;
}

/** The symbol a renamed one is now (`RENAMED_SYMBOLS`, matched by case: a mouse list's `Mlf1ip`), or null. */
const currentSymbol = name => RENAMED_SYMBOLS[/** @type {keyof typeof RENAMED_SYMBOLS} */ (name.toUpperCase())] ?? null;

/**
 * Match requested genes to a dataset's genes, each request by the gene's
 * identifier or any name it has or had (`matchName`); a request no gene answers that is
 * a symbol HGNC renamed since a list Cellucid ships was written
 * (`data/gene-sets/cell-cycle.js` `RENAMED_SYMBOLS`: `MLF1IP`) is matched
 * again under its current symbol (`CENPU`), and one that names the genes'
 * own modality (`prot:CD3` once `prot` is mapped) as the gene behind it. A
 * request two genes answer is reported, never guessed. Never throws.
 *
 * A name the file gives to several genes is the gene shown under it, the
 * first of them: a list here names genes as Cellucid shows them (Marker
 * genes sends its own to Dot plot). It is reported (`shared`), so that
 * every place says so (`sharedNameText`). A name from elsewhere, a library
 * file's or another dataset's, means none of them (`matchGenes`,
 * `kernels/ingest.js`).
 *
 * @param {string[]} requested
 * @param {string[]|ReturnType<typeof createGeneIndex>} available
 * @returns {{
 *   resolved: string[],
 *   unmatched: string[],
 *   ambiguous: Array<{requested: string, candidates: string[]}>,
 *   renamed: Array<{requested: string, gene: string}>,
 *   shared: import('../../../data/gene-names.js').SharedName[]
 * }} `resolved`: the dataset's names, in request order, each once;
 *   `renamed`: requests matched by case (`Cd3e` → `CD3E`), by the name a
 *   gene had before a person renamed it, or under the current symbol
 *   (`MLF1IP` → `CENPU`); `shared`: requests of a name
 *   several genes have, not all of them listed, each once
 */
export function resolveGenes(requested, available) {
  const index = Array.isArray(available) ? createGeneIndex(available) : available;
  const resolved = [];
  const seen = new Set();
  const unmatched = [];
  const ambiguous = [];
  const renamed = [];
  const shared = [];
  for (const name of Array.isArray(requested) ? requested : []) {
    if (typeof name !== 'string' || name.length === 0) continue;
    let match = matchName(name, index);
    const within = match === null && index.modality !== null ? columnNameWithin(name, index.modality) : null;
    if (within !== null) match = matchName(within, index);
    const current = match === null ? currentSymbol(name) : null;
    if (current !== null) match = matchName(current, index);
    if (match === null) {
      unmatched.push(name);
      continue;
    }
    if (!('gene' in match)) {
      ambiguous.push({ requested: name, candidates: match.candidates });
      continue;
    }
    const { gene, genes } = match;
    if (match.otherwise || current !== null) renamed.push({ requested: name, gene });
    if (seen.has(gene)) continue;
    seen.add(gene);
    if (genes !== null) shared.push({ requested: name, genes });
    resolved.push(gene);
  }
  // Nothing is left to say of a name whose genes are all listed.
  return { resolved, unmatched, ambiguous, renamed, shared: shared.filter(({ genes }) => !genes.every(gene => seen.has(gene))) };
}

/**
 * What a result over a gene list says, behind its (i), of the names in it
 * that several genes have.
 *
 * @param {ReadonlyArray<import('../../../data/gene-names.js').SharedName>} names
 * @returns {{label: string, value: string, tone: 'info'}}
 */
export const sharedNamesFact = names => ({
  label: formatCountOf(names.length, 'shared name'), value: names.map(name => sharedNameText(name, { taken: true })).join(' '), tone: 'info',
});

/**
 * Gene families a marker or DE run can leave out (scanpy's `mask_var` use)
 * and QC metrics counts the share of: mitochondrial, ribosomal protein and
 * hemoglobin genes, by the human and mouse symbol conventions. The
 * ribosomal family is the references' rule, every name that starts with RPS
 * or RPL (scanpy's tutorial and Best Practices, Seurat's `^RP[SL]`): RPSA and
 * RPLP0 are ribosomal proteins, and the few kinases the rule also takes
 * (RPS6KA1) are counted as those tools count them.
 */
export const GENE_FAMILIES = Object.freeze({
  mito: Object.freeze({ label: 'Mitochondrial', pattern: /^(MT|mt|Mt)-/ }),
  ribo: Object.freeze({ label: 'Ribosomal', pattern: /^(RP[SL]|Rp[sl])/ }),
  hemo: Object.freeze({ label: 'Hemoglobin', pattern: /^(HB(A1|A2|B|D|E1|G1|G2|M|Q1|Z)|Hb(a|b)-?\w*)$/ }),
});

/**
 * The gene families as scanpy's QC names them (`qc_vars`: `mt`, `ribo`,
 * `hb`), each Cellucid's family of `GENE_FAMILIES`: what a computation that
 * reads gene families matches gene names against.
 */
export const QC_FAMILY_KEYS = Object.freeze({ mt: 'mito', ribo: 'ribo', hb: 'hemo' });

/** Each family of `GENE_FAMILIES` under its own key: what the analyses' gene filters name them by. */
const OWN_FAMILY_KEYS = Object.freeze(Object.fromEntries(Object.keys(GENE_FAMILIES).map(key => [key, key])));

/**
 * How many of `genes` each family matches, under the keys a caller names
 * the families by: the analyses' own (`mito`, `ribo`, `hemo`), or a
 * computation's (`QC_FAMILY_KEYS`: `mt`, `ribo`, `hb`). One count for every
 * place that says how many genes a family holds, so a chip's number and
 * the genes a run reads are matched by the same patterns.
 *
 * @param {Iterable<string>} genes - Gene names, as the file gives them (`givenOf`): both `HBA1` of a file are hemoglobins
 * @param {Readonly<Record<string, string>>} [keys] - The caller's key of each family, to its key of `GENE_FAMILIES`
 * @returns {Record<string, number>} By the caller's key
 */
export function countGeneFamilies(genes, keys = OWN_FAMILY_KEYS) {
  const named = Object.entries(keys).map(([key, family]) => {
    if (!Object.hasOwn(GENE_FAMILIES, family)) throw new RangeError(`Unknown gene family ${family}`);
    return [key, GENE_FAMILIES[family].pattern];
  });
  const counts = Object.fromEntries(named.map(([key]) => [key, 0]));
  for (const gene of genes) {
    for (const [key, pattern] of named) if (pattern.test(gene)) counts[key]++;
  }
  return counts;
}

/**
 * A custom exclusion pattern as a RegExp, or the reason it is not one.
 * @param {string} source
 * @returns {{regex: RegExp|null, error: string|null}}
 */
export function compileGenePattern(source) {
  if (source.length === 0) return { regex: null, error: null };
  try {
    return { regex: new RegExp(source), error: null };
  } catch (error) {
    return { regex: null, error: `Not a valid pattern: ${error.message}` };
  }
}

/**
 * The genes a run tests: every gene, less the excluded families and the
 * custom pattern, within "only genes in" (null: every gene). A family is a
 * pattern of the name the file gives a gene; a person's pattern may be of
 * that or of the name shown.
 *
 * @param {string[]} genes - The dataset's genes, in order
 * @param {{exclude: string[], pattern: string, only: Set<string>|null, givenOf: (gene: string) => string}} filters -
 *   `givenOf`: `geneIdentities`' of the genes' matrix
 * @returns {string[]}
 */
export function filterGenes(genes, { exclude, pattern, only, givenOf }) {
  const families = exclude.map(key => {
    const family = GENE_FAMILIES[key];
    if (family === undefined) throw new RangeError(`Unknown gene family ${key}`);
    return family.pattern;
  });
  const { regex, error } = compileGenePattern(pattern);
  if (error !== null) throw new TypeError(error);
  return genes.filter(gene =>
    (only === null || only.has(gene)) &&
    !families.some(family => family.test(givenOf(gene))) &&
    (regex === null || !(regex.test(gene) || regex.test(givenOf(gene))))
  );
}

/**
 * The gene sets a notebook pushed to the viewer (`registries/derived-results.js`),
 * as the gene set editor's "From notebook" adds them; null when there is none.
 *
 * @param {{getDerivedResults: () => import('../../registries/derived-results.js').DerivedResultsRegistry}} state
 * @returns {Array<{name: string, genes: string[]}>|null}
 */
export function notebookGeneSets(state) {
  const sets = state.getDerivedResults().getGeneSets()
    .filter(entry => entry.owner === 'notebook')
    .map(entry => ({ name: entry.set.name, genes: [...entry.set.genes] }));
  return sets.length > 0 ? sets : null;
}
