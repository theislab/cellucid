/**
 * @fileoverview The Python a history's script is written in: a value as a
 * literal, the functions a script carries with it (`HELPERS`, each written
 * into a script only when one of its lines calls it) and what each package
 * its lines call is installed and imported as (`PACKAGES`).
 *
 * @module app/history/exports/script/python
 */

import { inputFormat } from '../../../../data/input-formats.js';
import { pythonLiteral } from '../../../compute/methods/define-method.js';

/**
 * A value as a Python literal, lists and records too.
 *
 * @param {any} value
 * @returns {string}
 */
export function python(value) {
  if (Array.isArray(value)) return `[${value.map(python).join(', ')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.entries(value).map(([key, item]) => `${python(key)}: ${python(item)}`).join(', ')}}`;
  return pythonLiteral(value);
}

/** Text of any number of lines as a comment of one. */
export const comment = text => `# ${String(text).replace(/\s+/g, ' ').trim()}`;

/** A comment over as many lines as it takes, for a person to read. */
export function commentLines(text, width = 100) {
  const lines = [];
  let line = '#';
  for (const word of String(text).split(/\s+/).filter(part => part !== '')) {
    if (line !== '#' && line.length + 1 + word.length > width) {
      lines.push(line);
      line = '#';
    }
    line += ` ${word}`;
  }
  return line === '#' ? lines : [...lines, line];
}

/**
 * The packages the lines of a script call, by the word a line calls them by:
 * what `pip install` takes and the line that imports each. `import` is null
 * where the lines import it themselves, or where another package calls it.
 *
 * @type {ReadonlyArray<{calls: RegExp, pip: string, import: string|null}>}
 */
export const PACKAGES = Object.freeze([
  { calls: /\bpalantir\./, pip: 'palantir', import: 'import palantir' },
  { calls: /\bharmonypy\./, pip: 'harmonypy', import: null },
  { calls: /\bdc\./, pip: 'decoupler', import: 'import decoupler as dc' },
  { calls: /\bbbknn\./, pip: 'bbknn', import: 'import bbknn' },
  { calls: /\bscipy\./, pip: 'scipy', import: 'import scipy' },
  { calls: /\bsp\./, pip: 'scipy', import: 'import scipy.sparse as sp' },
  { calls: /\bsklearn\.cluster\./, pip: 'scikit-learn', import: 'import sklearn.cluster' },
  // A method that reads another part of it imports that part itself.
  { calls: /\bsklearn\./, pip: 'scikit-learn', import: null },
  { calls: /\bscib\./, pip: 'scib', import: 'import scib' },
  { calls: /\bcelltypist\./, pip: 'celltypist', import: 'import celltypist' },
  { calls: /\bli\./, pip: 'liana', import: 'import liana as li' },
  { calls: /\bmudata\./, pip: 'mudata', import: 'import mudata' },
  { calls: /\bmu\.prot\./, pip: 'muon', import: 'import muon as mu' },
  { calls: /\bsq\./, pip: 'squidpy', import: 'import squidpy as sq' },
  { calls: /\bcnv\./, pip: 'infercnvpy', import: 'import infercnvpy as cnv' },
  { calls: /\bpt\./, pip: 'pertpy', import: 'import pertpy as pt' },
  { calls: /\bcnmf\./, pip: 'cnmf', import: 'import cnmf' },
  { calls: /\bscv\./, pip: 'scvelo', import: null },
  { calls: /\bcr\./, pip: 'cellrank', import: null },
  { calls: /\bedgepython\./, pip: 'edgepython', import: 'import edgepython' },
  { calls: /\bpylimma\./, pip: 'pylimma', import: 'import pylimma' },
  { calls: /\bgseapy\./, pip: 'gseapy', import: 'import gseapy' },
  { calls: /\bcellucid\./, pip: 'cellucid', import: 'import cellucid' },
  { calls: /\bsc\.tl\.leiden\(/, pip: 'igraph', import: null },
  { calls: /\bsc\.read_loom\(/, pip: 'loompy', import: null },
  { calls: /\bsc\.pp\.scrublet\(/, pip: 'scikit-image', import: null },
  { calls: /flavor="seurat_v3/, pip: 'scikit-misc', import: null },
  { calls: /\bsc\.tl\.draw_graph\(/, pip: 'fa2_modified', import: null },
  // umap-learn 0.6.1 reads a fit's graph, which scanpy's ingest does not make.
  { calls: /\bsc\.tl\.ingest\(/, pip: 'umap-learn<0.6.1', import: null },
].map(Object.freeze));

/** The call that opens a person's own file (`library-value.js` `OwnFileValue`). */
export const ownFile = ({ file, sha256 }) => `own_file(${python(file)}, ${python(sha256)})`;

/** The end of a name of a format, as Python writes it. */
const endingOf = (format, layout) => pythonLiteral(inputFormat(format).names[layout][0]);

/**
 * The functions a script carries: what scanpy has no one call for. Each says
 * the helpers it calls itself (`needs`).
 *
 * @type {Readonly<Record<string, {needs?: readonly string[], text: string}>>}
 */
const HELPERS = Object.freeze({
  give_back: {
    text: `def give_back(part, whole):
    """Write what was computed on some of the cells into the object of all of them; the other cells hold none.

    What the cells only brought along stays as it is, for the cells that are not among them too.
    """
    at = whole.obs_names.get_indexer(part.obs_names)
    same = lambda old, new: old.shape == new.shape and (
        old.equals(new) if isinstance(new, pd.DataFrame) else (old != new).nnz == 0 if sp.issparse(new) else np.array_equal(old, new, equal_nan=True))
    for key in part.obs:
        if key in whole.obs and pd.Series(whole.obs[key].iloc[at].astype(object).to_numpy()).equals(pd.Series(part.obs[key].astype(object).to_numpy())):
            continue  # as it was
        values = part.obs[key]
        whole.obs[key] = (values.astype("boolean") if values.dtype == bool else values).reindex(whole.obs_names)
    into = sp.csr_matrix((np.ones(len(at), dtype=np.float32), (at, np.arange(len(at)))), shape=(whole.n_obs, len(at)))
    for key, values in part.obsm.items():
        old = whole.obsm.get(key)
        if type(old) is type(values) and same(old.iloc[at] if isinstance(old, pd.DataFrame) else old[at], values):
            continue
        if isinstance(values, pd.DataFrame):
            whole.obsm[key] = values.reindex(whole.obs_names)
        elif sp.issparse(values):
            whole.obsm[key] = (into @ values).tocsr()
        else:
            every = np.full((whole.n_obs, values.shape[1]), np.nan, dtype=np.float32)
            every[at] = values
            whole.obsm[key] = every
    for key, values in part.obsp.items():
        if key in whole.obsp and same(whole.obsp[key][at][:, at], values):
            continue
        whole.obsp[key] = (into @ values @ into.T).tocsr()
    for key in part.var:
        whole.var[key] = part.var[key].reindex(whole.var_names)
    for key, values in part.varm.items():
        if part.var_names.equals(whole.var_names):
            whole.varm[key] = values
    whole.uns.update({key: value for key, value in part.uns.items() if key != "log1p"})`,
  },
  as_shown: {
    text: `def as_shown(values):
    """A column that groups the cells with its groups called as Cellucid shows them, as text: 1, 2.5, true.

    Numbers that are no groups, and text, stay as they are.
    """
    if not isinstance(values.dtype, pd.CategoricalDtype):
        if not pd.api.types.is_bool_dtype(values):
            return values
        values = values.astype("category")

    def text(name):
        if isinstance(name, (bool, np.bool_)):
            return str(bool(name)).lower()
        if not isinstance(name, (float, np.floating)):
            return str(name)
        name = float(name) + 0.0
        if name == 0 or 1e-6 <= abs(name) < 1e21:
            return np.format_float_positional(name, trim="-")
        return np.format_float_scientific(name, trim="-", exp_digits=1)
    return values.cat.rename_categories(text)`,
  },
  renamed: {
    text: `def renamed(values, names):
    """A column with some of its categories called otherwise; two that are called the same become one."""
    values = values.astype("category")
    kept = list(dict.fromkeys(names.get(name, name) for name in values.cat.categories))
    return values.astype(object).map(lambda name: names.get(name, name)).astype(pd.CategoricalDtype(kept))`,
  },
  ordered: {
    text: `def ordered(values, names):
    """A column with its categories in the order given, any other after them."""
    values = values.astype("category")
    first = [name for name in names if name in values.cat.categories]
    return values.cat.reorder_categories(first + [name for name in values.cat.categories if name not in first])`,
  },
  binomial_deviance: {
    text: `def binomial_deviance(counts):
    """How far each gene is from one share of every cell's counts (Bioconductor scry's devianceFeatureSelection)."""
    counts = sp.csc_matrix(counts, dtype=np.float64)
    totals = np.asarray(counts.sum(axis=1)).ravel()
    share = np.asarray(counts.sum(axis=0)).ravel() / totals.sum()
    found = counts.tocoo()
    total, left = totals[found.row], totals[found.row] - found.data
    with np.errstate(divide="ignore", invalid="ignore"):
        each = found.data * np.log(found.data / (total * share[found.col]))
        each += np.where(left > 0, left * np.log(left / (total * (1 - share[found.col]))), 0)
        others = -(totals.sum() - np.bincount(found.col, total, counts.shape[1])) * np.log1p(-share)
    return 2 * np.nan_to_num(np.bincount(found.col, each, counts.shape[1]) + others)`,
  },
  two_groups: {
    text: `def two_groups(values, first, second=None, names=("A", "B")):
    """Which of two groups of categories each cell is of (no second one: every other category), and none for the others."""
    other = values.notna() if second is None else values.isin(second)
    return pd.Series(np.select([values.isin(first), other], names, None), index=values.index)`,
  },
  sample_design: {
    text: `def sample_design(samples, terms):
    """The columns of a linear model of the samples: 1, then each term, a number as it is and any other as its levels."""
    columns = [pd.Series(1.0, index=samples.index, name="(Intercept)")]
    for term in terms:
        values = samples[term]
        if pd.api.types.is_numeric_dtype(values) and not pd.api.types.is_bool_dtype(values):
            columns.append(values.astype(float))
        else:
            levels = values.astype("category").cat.remove_unused_categories()
            columns.append(pd.get_dummies(levels, prefix=term, drop_first=True, dtype=float))
    return pd.concat(columns, axis=1)`,
  },
  sample_table: {
    text: `def sample_table(cells, by, fields):
    """One row for each group of \`by\`, with the value of each field its cells hold."""
    return cells.obs.groupby(by, observed=True)[[field for field in fields if field not in by]].first().reset_index()`,
  },
  compare_samples: {
    needs: ['sample_design', 'sample_table'],
    text: `def compare_samples(cells, compared, sample, reference=None, adjust=(), paired=False, unpaired=False,
                    min_cells=10, filter_genes=True, smallest_change=0, test="limma-trend", layer=None, totals=None):
    """Which genes differ between groups of samples: each sample's counts summed, then a model of the samples.

    \`compared\` is a column of the cells: groups (the change is from \`reference\`), or a number of the samples.
    """
    number = pd.api.types.is_numeric_dtype(cells.obs[compared]) and not pd.api.types.is_bool_dtype(cells.obs[compared])
    by = [sample] if number else [sample, compared]
    cells = cells[cells.obs[[sample, compared]].notna().all(axis=1)]
    sums = sc.get.aggregate(cells, by=by, func="sum", layer=layer)
    samples = sums.obs.reset_index(drop=True)
    size = cells.obs.groupby(by, observed=True).size().rename("cells").reset_index()
    samples = samples[by].merge(size, on=by, how="left")
    wanted = [*adjust, *([compared] if number else [])]
    if wanted:
        samples = samples.merge(sample_table(cells, by, wanted), on=by, how="left")
    if totals is not None:
        samples["library"] = samples[by].merge(cells.obs.groupby(by, observed=True)[totals].sum().reset_index(), on=by, how="left")[totals]
    use = (samples["cells"] >= min_cells) & samples[wanted].notna().all(axis=1)
    if paired and not unpaired:
        use &= samples[use].groupby(sample, observed=True)[sample].transform("size").reindex(samples.index).fillna(0) > 1
    counts, samples = np.asarray(sums.layers["sum"].todense() if sp.issparse(sums.layers["sum"]) else sums.layers["sum"], dtype=float)[use].T, samples[use]
    if not number:
        groups = samples[compared].astype("category").cat.remove_unused_categories()
        others = [name for name in groups.cat.categories if name != reference]
        samples = samples.assign(**{compared: groups.cat.reorder_categories([reference, *others]) if reference is not None else groups})
        if samples[compared].nunique() < 2 or samples[compared].value_counts().min() < 2:
            return None
    design = sample_design(samples, [*([sample] if paired and not unpaired else []), *adjust, compared])
    last = [at for at, name in enumerate(design.columns) if name == compared or name.startswith(f"{compared}_")]
    if np.linalg.matrix_rank(design) < design.shape[1] or len(design) <= design.shape[1]:
        return None
    library = None if totals is None else samples["library"].to_numpy(float)
    some = counts.sum(axis=1) > 0
    if filter_genes:
        some &= np.asarray(edgepython.filter_by_expr(edgepython.make_dgelist(counts, lib_size=library), design=design.to_numpy()))
    genes = cells.var_names[some]
    y = edgepython.calc_norm_factors(edgepython.make_dgelist(counts[some], lib_size=library))
    if test == "quasi-likelihood":
        y = edgepython.estimate_disp(y, design=design.to_numpy())
        found = edgepython.glm_ql_ftest(edgepython.glm_ql_fit(y, design=design.to_numpy()), coef=last if len(last) > 1 else last[0])
        table = edgepython.top_tags(found, n=len(genes), sort_by="none")["table"]
        table = pd.DataFrame({"log2fc": table["logFC"] if len(last) == 1 else np.nan, "score": table["F"], "p": table["PValue"]})
    else:
        values = np.asarray(edgepython.cpm(y, log=True, prior_count=2))
        related = {}
        if unpaired:
            block = samples[sample].astype(str).to_numpy()
            related = {"block": block, "correlation": pylimma.duplicate_correlation(values, design.to_numpy(), block=block)["consensus_correlation"]}
        fit = pylimma.lm_fit(values, design.to_numpy(), **related)
        if smallest_change > 0:
            fit = pylimma.treat(fit, lfc=smallest_change, trend=True)
            table = pd.DataFrame({"log2fc": np.asarray(fit["coefficients"])[:, last[0]], "score": np.asarray(fit["t"])[:, last[0]], "p": np.asarray(fit["p_value"])[:, last[0]]})
        else:
            fit = pylimma.e_bayes(fit, trend=True)
            if len(last) == 1:
                table = pd.DataFrame({"log2fc": np.asarray(fit["coefficients"])[:, last[0]], "score": np.asarray(fit["t"])[:, last[0]], "p": np.asarray(fit["p_value"])[:, last[0]]})
            else:
                top = pylimma.top_table(fit, coef=last, number=len(genes), sort_by="none")
                table = pd.DataFrame({"log2fc": np.nan, "score": top["F"].to_numpy(), "p": top["p_value"].to_numpy()})
    table.index = pd.Index(genes, name="gene")
    return table.assign(p_adjusted=false_discovery_control(table["p"]))`,
  },
  cell_type_shares: {
    needs: ['sample_design', 'sample_table'],
    text: `def cell_type_shares(cells, types, sample, condition, adjust=(), paired=False, of="logit", correction="fdr_bh"):
    """Whether the shares of the cell types differ between conditions, the samples the replicates (propeller's model)."""
    held = cells.obs[cells.obs[[types, sample, condition]].notna().all(axis=1)]
    counts = held.groupby([sample, condition, types], observed=True).size().unstack(types, fill_value=0)
    samples = counts.index.to_frame(index=False)
    if adjust:
        samples = samples.merge(sample_table(cells, [sample, condition], adjust), on=[sample, condition], how="left")
    use = samples[list(adjust)].notna().all(axis=1)
    if paired:
        use &= samples.groupby(sample, observed=True)[sample].transform("size") > 1
    counts, samples = counts[use.to_numpy()], samples[use]
    counts = counts.loc[:, counts.sum() > 0]
    size = counts.sum(axis=1)
    # Half a cell in a sample of the average size, in proportion to its size in the others.
    prior = 0.5 * size / size.mean()
    share = counts.add(prior, axis=0).div(size + counts.shape[1] * prior, axis=0)
    if of == "clr":
        logged = np.log(counts.add(prior, axis=0))
        values = logged.sub(logged.mean(axis=1), axis=0)
    else:
        values = np.log(share / (1 - share))
    design = sample_design(samples, [*([sample] if paired else []), *adjust, condition])
    last = [at for at, name in enumerate(design.columns) if name.startswith(f"{condition}_")]
    fit = pylimma.e_bayes(pylimma.lm_fit(values.T.to_numpy(), design.to_numpy()), robust=True)
    if len(last) == 1:
        found = pd.DataFrame({"log2_change": np.asarray(fit["coefficients"])[:, last[0]] / np.log(2), "t": np.asarray(fit["t"])[:, last[0]], "p": np.asarray(fit["p_value"])[:, last[0]]})
    else:
        top = pylimma.top_table(fit, coef=last, number=values.shape[1], sort_by="none")
        found = pd.DataFrame({"F": top["F"].to_numpy(), "p": top["p_value"].to_numpy()})
    found.index = pd.Index(values.columns, name=types)
    adjusted = false_discovery_control(found["p"]) if correction == "fdr_bh" else np.minimum(found["p"] * len(found), 1)
    return found.assign(p_adjusted=adjusted)`,
  },
  set_aside: {
    text: `def set_aside(data, names):
    """What stands under some names, before lines that write the same ones."""
    return {(slot, key): getattr(data, slot)[key].copy() for slot, key in names if key in getattr(data, slot)}`,
  },
  name_apart: {
    text: `def name_apart(data, names, kept):
    """Give what the lines wrote the names Cellucid gave it, and what stood there its own back."""
    for (slot, key), name in names.items():
        held = getattr(data, slot)
        if key in held:
            held[name] = held[key].copy()
            if (slot, key) in kept:
                held[key] = kept[slot, key]
            else:
                del held[key]`,
  },
  cells_of: {
    text: `def cells_of(mdata, modality):
    """One modality with every field of the cells, by the names Cellucid shows: the shared ones, and a modality's own as "<modality>:<name>"."""
    data = mdata.mod[modality].copy()
    rows = lambda values, at: values.iloc[at] if isinstance(values, pd.DataFrame) else values[at]
    at = mdata.obs_names.get_indexer(data.obs_names)
    fields = [mdata.obs.iloc[at][[key for key in mdata.obs if key.split(":")[0] not in mdata.mod]]]
    obsm = {key: rows(values, at) for key, values in mdata.obsm.items() if key not in mdata.mod}
    obsp = {key: values[at][:, at] for key, values in mdata.obsp.items() if key not in mdata.mod}
    for name, part in mdata.mod.items():
        at = part.obs_names.get_indexer(data.obs_names)
        fields.append(part.obs.reindex(data.obs_names).add_prefix(f"{name}:").assign(**{f"{name}:measured": at >= 0}))
        if (at >= 0).all():
            obsm.update({f"{name}:{key}": rows(values, at) for key, values in part.obsm.items()})
            obsp.update({f"{name}:{key}": values[at][:, at] for key, values in part.obsp.items()})
    data.obs, data.obsm, data.obsp = pd.concat(fields, axis=1), obsm, obsp
    graphs = [key for key, value in data.uns.items() if hasattr(value, "keys") and "connectivities_key" in value]
    data.uns = {**{key: value for key, value in data.uns.items() if key not in graphs}, **{key: value for key, value in mdata.uns.items() if key != "cellucid"}}
    return data`,
  },
  of_session: {
    text: `def of_session(step):
    """The dataset as Cellucid held it after a step: what a person marked or made by hand, and what no line here computes."""
    known = read_dataset(FILE)
    cellucid.apply_cellucid_session_to_anndata(known, SESSION, history=HISTORY, step=step, dry_run=False)
    known.obs_names_make_unique()
    return known`,
  },
  own_file: {
    text: `def own_file(name, sha256):
    """A file of your own that a step read, as the session file carries it: in the columns Cellucid's library keeps its kind in."""
    files = cellucid.read_session(SESSION).library
    if sha256 not in files:
        raise SystemExit(f"{SESSION} does not carry {name}: save it again with your files (State > Session > Save…, Your files: Include).")
    return io.BytesIO(files[sha256].content)`,
  },
  reference_of: {
    text: `def reference_of(name, modality=None):
    """The reference cells are mapped onto, from the file REFERENCES gives for it."""
    file = str(REFERENCES[name])
    if modality is not None or file.endswith(${endingOf('h5mu', 'file')}):
        data = mudata.read_zarr(file) if file.rstrip("/").endswith(${endingOf('zarr', 'folder')}) else mudata.read_h5mu(file)
        return data.mod[modality if modality is not None else next(iter(data.mod))]
    return ad.read_zarr(file) if file.rstrip("/").endswith(${endingOf('zarr', 'folder')}) else sc.read_h5ad(file)`,
  },
  names_here: {
    text: `def names_here(names, data, table):
    """Each gene as the data name it: by its own name, its Ensembl id, another name it has or had, or its name in another case."""
    genes, cased = set(data.var_names), {}
    for gene in data.var_names:
        cased.setdefault(gene.upper(), []).append(gene)
    ids = next((data.var[key].astype(str) for key in data.var if data.var[key].astype(str).str.match(r"ENS[A-Z]*G\\d+").all()), pd.Series(dtype=str))
    of_id, now, before = {}, {}, {}
    for gene, name in ids.items():
        of_id.setdefault(name.split(".")[0], []).append(gene)
    if table is not None:  # the library's table of gene names: id, symbol, and former names
        for gene, symbol, former in pd.read_csv(table, sep="\\t", dtype=str, keep_default_na=False).itertuples(index=False):
            now.setdefault(symbol, []).append((gene, symbol, former))
            for name in filter(None, former.split("|")):
                before.setdefault(name, []).append((gene, symbol, former))

    def here(name):
        rows = now.get(name) or before.get(name) or []
        by_id = {gene for row in rows for gene in of_id.get(row[0], [])}
        by_name = {other for row in rows for other in [row[1], *row[2].split("|")]} & genes if len({row[1] for row in rows}) == 1 else set()
        for found in ({name} & genes, by_id, by_name, set(cased.get(name.upper(), []))):
            if len(found) == 1:
                return found.pop()
        return name

    return [here(name) for name in names]`,
  },
  model_here: {
    needs: ['names_here'],
    text: `def model_here(name, data, table):
    """A CellTypist model whose genes are named as the data name them; of two that are one gene of the data, the one of its own name counts."""
    model = celltypist.models.Model.load(name)
    own = pd.Series(model.classifier.features, dtype=object)
    here = pd.Series(names_here(own, data, table), dtype=object)
    renamed = here[(here != own) & ~here.isin(own)].drop_duplicates()
    model.classifier.features = own.where(~own.index.isin(renamed.index), here).to_numpy()
    return model`,
  },
  gene_sets_of: {
    needs: ['names_here'],
    text: `def gene_sets_of(source, data, table):
    """The gene sets of a GMT file (an address, or a file that is open), by name, their genes as the data name them."""
    with urllib.request.urlopen(source) if isinstance(source, str) else source as file:
        content = file.read()
    text = gzip.decompress(content) if content[:2] == b"\\x1f\\x8b" else content
    rows = [line.split("\\t") for line in text.decode().splitlines() if line.strip()]
    genes = sorted({gene for row in rows for gene in row[2:] if gene})
    here = dict(zip(genes, names_here(genes, data, table)))
    return {row[0]: sorted({here[gene] for gene in row[2:] if gene}) for row in rows}`,
  },
});

/** The names a helper's text reads beside those of `PACKAGES`: the line that imports each, by the word it is read by. */
export const HELPER_IMPORTS = Object.freeze([
  { calls: /\bfalse_discovery_control\(/, pip: 'scipy', import: 'from scipy.stats import false_discovery_control' },
  { calls: /\bgzip\./, pip: null, import: 'import gzip' },
  { calls: /\bio\./, pip: null, import: 'import io' },
  { calls: /\burllib\./, pip: null, import: 'import urllib.request' },
].map(Object.freeze));

/**
 * The helpers some lines call, each after the ones it calls itself.
 *
 * @param {string} text
 * @returns {string[]} Their texts
 */
export function helpersCalled(text) {
  /** @type {Set<string>} */
  const found = new Set();
  const take = name => {
    if (found.has(name)) return;
    for (const each of HELPERS[name].needs ?? []) take(each);
    found.add(name);
  };
  for (const name of Object.keys(HELPERS)) if (new RegExp(`\\b${name}\\(`).test(text)) take(name);
  return [...found].map(name => HELPERS[name].text);
}
