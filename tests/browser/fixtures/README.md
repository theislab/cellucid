# Browser AnnData fixtures

`current-ui-smoke.h5ad` is the 120-cell, six-gene direct-H5AD fixture used by
the visible file-picker acceptance.

`current-ui-smoke.zarr.zip` is generated from that H5AD with the AnnData Zarr
writer and a deterministic ZIP container:

```bash
python scripts/generate-zarr-browser-fixture.py
```

The archive contains one `current-ui-smoke.zarr/` root and fixed ZIP metadata,
so identical Zarr writer output produces identical archive bytes.

`zarr-fixtures.expected.json` records what zarr-python reads from every
`*.zarr.zip` here (tree, attributes, shapes, chunks, fill values, and a digest
of every array's values); `tests/zarr-format-fixtures.test.mjs` requires the
app's Zarr reader to read the same. Regenerate it whenever an archive changes:

```bash
python scripts/generate-zarr-browser-fixture-expected.py
```

`byte-order-big-endian.h5ad` and `byte-order-little-endian.h5ad` are an
eight-cell, three-gene pair carrying identical values that differ only in the
recorded HDF5 datatype byte order of every multi-byte dataset, plus the numeric
`shape` attribute on the sparse `obsp/connectivities` group:

```bash
python scripts/generate-byte-order-h5ad-fixtures.py
```

The generator is deterministic and re-verifies the recorded byte order of each
dataset before finishing. `tests/h5ad-byte-order-contract.test.mjs` loads both
through the real `AnnDataFileSource` path and requires identical numbers, which
pins the guarantee that the HDF5 reader converts stored data to the host byte
order — the reason the AnnData reader judges an array by its kind alone and
never by its stored byte order. `dataset-switch-owned-state.spec.mjs` and
`smoke-dataset-switch.spec.mjs` open the little-endian file over
`data-mapping-full.h5ad` as the smaller dataset (fewer cells, genes and
fields) a switch replaces it with. Every
value in the pair is chosen so that reading it in the wrong byte order produces
a *different* number, so the fixture cannot quietly stop discriminating.

`data-mapping-guess.h5ad`, `data-mapping-guess.zarr.zip`,
`data-mapping-wide.h5ad` and `data-mapping-multi.h5ad` are the 300-cell
data-mapping fixtures used by `tests/browser/data-mapping.spec.mjs`: a file
with no UMAP whose best-ranked candidate holds a value past float32 (so the best guess skips
it for `X_tsne`), one with only a wide `X_pca` (guessed at columns 0 and 1),
and one with `X_umap`, `X_tsne`, `X_pca` and a vector field bound to `X_umap`.
`data-mapping-crowded.h5ad` (`tests/browser/data-mapping-layout.spec.mjs`)
holds twelve embeddings with no default UMAP, as a segmentation export has
them: three 2-column `X_umap_scale*_latents`, two 3-column arrays, an integer
4-column `coordinates` and six wide latent and PCA arrays, plus a layer, a
neighbor graph and Scanpy's colors for `cell_type`
(`uns['cell_type_colors']`); the sidebar layout, the dimension choice of a
narrow array and the sidebar's scroll position are tested on it, and
`tests/browser/dataset-switch-opening-view.spec.mjs` opens it after another
dataset (the embedding, camera, point size and palette it opens with). The 12,000-cell
`data-mapping-representations.h5ad` and `data-mapping-full.h5ad` (with its Zarr
ZIP) are described in the generator. Every array is drawn from a seeded
generator, so a second run writes the same bytes.
`compute-first-class.h5ad` is the full fixture with `uns['scvi']`, the record
scanpy writes beside a neighbor graph: a file that stores a twin of every
structure a Compute method writes (`tests/browser/compute-first-class.spec.mjs`).
`compute-quality-first-class.h5ad` is the fixture of the quality checks and
graph tools' first-class rows (`tests/browser/compute-first-class-quality.spec.mjs`):
400 cells of four planted types in four samples with their conditions, and
stored twins of doublets, hashtag samples, layout quality, label purity,
propagation, agreement, LISI and condition enrichment
(`scripts/generate-quality-fixtures.py`, in the compute-references
environment, on the references' platform: `scripts/lib/reference_platform.py`).
`compute-proteins-first-class.h5mu` is the fixture of the first-class row of
proteins normalized by dsb (`tests/browser/compute-first-class-proteins.spec.mjs`):
160 cells of a MuData, 20 genes and 14 antibodies, whose `prot` stores a
layer `dsb` with what it was made of (`scripts/generate-droplets-fixtures.py`).
`compute-integration-first-class.h5ad` is the fixture of the corrections for
batches' first-class rows (`tests/browser/compute-first-class-integration.spec.mjs`):
420 cells of four planted types from three donors, and stored twins of what
Harmony, ComBat and BBKNN write (`scripts/generate-integration-fixtures.py`, in
the palantir-ref environment, on the references' platform).
`compute-reference-first-class.h5ad` is the fixture of reference mapping's
first-class rows (`tests/browser/compute-first-class-reference.spec.mjs`): 400
cells mapped by scanpy's `tl.ingest` onto `compute-reference.h5ad` (400 other
cells with scanpy's PCA and UMAP), which the rows name as a link
(`scripts/generate-reference-fixtures.py`, in the compute-references
environment, on the references' platform).
`data-mapping-full.expected.json` is what the browser must read from the full
fixture -- each neighbor graph's edges or its refusal, every gene list's names
and values, the outlier quantiles of every latent space and categorical field,
and every bound vector payload -- computed by the generator with numpy,
independently of the browser's code, which the `data-mapping-*-contract` and
`outlier-quantile-exact-contract` tests check against it:

```bash
python scripts/generate-data-mapping-fixtures.py          # write
python scripts/generate-data-mapping-fixtures.py --check  # compare, write nothing
```

`compute-counts.h5ad` is the counts file of the Compute Prepare specs: 600 cells ×
300 genes, `X` and `layers['counts']` int32 CSR counts, `obs['sample']` three samples
whose depths differ, the gene symbols as the var index (as `sc.read_10x_h5` names them)
and the ids in `var['gene_ids']`, no `obsm` and no stored result. It and
`compute-counts.truth.json` (the planted type, dying and near-empty droplets, markers and
samples) are drawn by `scripts/generate-counts-fixtures.py` from the model of
`tests/fixtures/compute/synthetic-counts.h5`, which also writes three variants:
`compute-counts-first-class.h5ad` (a stored twin of each structure a Prepare method
writes, as scanpy computes them on the counts: `obs['total_counts']`,
`obs['n_genes_by_counts']`, `obs['outlier']`, `var['means']`, `var['dispersions']`,
`var['dispersions_norm']`, `var['highly_variable']`, `var['highly_variable_intersection']`,
`uns['hvg']`, `obsm['X_pca']`, `varm['PCs']` and `uns['pca']`; the first-class matrix's
Prepare rows), `compute-counts-raw.h5ad` (`X` the log-normalised values of 150 selected
genes, `raw` the counts of every gene with that selection in `raw.var['highly_variable']`;
the first-class matrix's raw-mapped row) and
`compute-counts-log1p.h5ad` (only log-normalised values: a matrix that is not counts). To
regenerate, run `scripts/generate-counts-fixtures.py` (or with `--check`) in
`.environments/compute-references` on the references' platform
(`scripts/lib/reference_platform.py`).

`compute-trajectory-first-class.h5ad` is the first-class matrix's trajectory fixture
(`scripts/generate-trajectory-fixtures.py`): 400 cells of a planted branching path
(`obs['cell_type']` Stem, Alpha, Beta; `obs['leiden']` seven groups along it), int32
counts of 60 genes, `X_pca` and `X_umap`, its rows in priority order
(`uns['cellucid']['priority']`, `obs['cellucid_original_position']`), with scanpy's stored
twins (`obsp` and `uns['neighbors']`, `X_diffmap`, `diffmap_evals`, `uns['iroot']` as the
root's row in this file, `dpt_pseudotime`, `paga` with `pos`, `leiden_sizes`) and
Palantir's outputs in the shapes Palantir writes them (`DM_EigenVectors`, `DM_EigenValues`,
`DM_EigenVectors_multiscaled`, `palantir_pseudotime`, `palantir_entropy`,
`palantir_fate_probabilities` and the gene trends `gene_trends_Alpha`, `gene_trends_Beta`
as data frames, `palantir_waypoints` as names), made with numpy and anndata alone. To
regenerate, run `scripts/generate-trajectory-fixtures.py` (or with `--check`) in
`.environments/palantir-ref` (scanpy's PAGA needs igraph) on the references' platform. The same script writes
`compute-trajectory-nullable-text.h5ad`: the same object with its text in pandas' own
strings, which anndata 0.13 writes with pandas 3 as `nullable-string-array` groups (the
index of `obs`, `var`, `raw.var` and each data frame, the waypoints, `obs['barcode']` with
one value missing, `var['gene_name']`, `uns['cell_type_colors']`), and the categories of
`obs['cell_type']` in that encoding too. `tests/nullable-text-contract.test.mjs` and
`history-anndata-copy.spec.mjs` hold it to its twin.

`compute-embeddings-first-class.h5ad` is the first-class matrix's fixture of the
embeddings (`scripts/generate-trajectory-fixtures.py` `embeddings_anndata`): the
trajectory's planted path of 400 cells in their own order, with its counts,
`obs['cell_type']` and `obs['leiden']`, `X_pca`, `X_umap` and scanpy's neighbors of
`X_pca`, and scanpy's own twin of what Compute's layouts and density write:
`sc.tl.tsne` of `X_pca` (`X_tsne`, `uns['tsne']`), `sc.tl.draw_graph` with
`layout='fa'` from `X_umap` (`X_draw_graph_fa`, `uns['draw_graph']`), a layout in 3D
(`X_umap_3d`: scanpy draws ForceAtlas2 in 2D only) and `sc.tl.embedding_density` of
`X_umap` by `cell_type` (`umap_density_cell_type` with its record); and the cell types
of `X_umap` side by side as the NumPy lines of Compute's `arrange-sections` lay them
(`X_umap_sections` with its record). It is regenerated with the trajectory's fixtures (`palantir-ref`: `sc.tl.draw_graph` needs
`fa2_modified`).

`compute-tissue-first-class.h5ad` is the first-class matrix's fixture of the
tissue methods (`scripts/generate-spatial-reference.py`, in `spatial-ref`): 480 cells
of four sections that lie on top of each other (`obs['section']`, two `control` and
two `treated` in `obs['condition']`), four planted types in layers of the depth
(`obs['cell_type']`), counts of 40 genes that follow a type, the depth, the section
or nothing, `obsm['spatial']` and `X_umap`, and squidpy's own twin of what the
methods write: `spatial_connectivities`, `spatial_distances` and
`uns['spatial_neighbors']` of the 6 nearest cells of each section, and over them
`uns['cell_type_nhood_enrichment']` and the genes' `moranI` with its two p-values;
the niches of its cells by scikit-learn (`niche`, `X_niche_shares`); and by SciPy how
near each other the types lie (`uns['cell_type_co_occurrence']`) and the change of
their neighbors from control to treated (`uns['cell_type_nhood_change']`).
The validation tests hold the methods to it too.

`compute-clustering-first-class.h5ad` is the first-class matrix's fixture of the
clusterings and scores (`scripts/generate-clustering-fixtures.py`): 400 cells of four
planted types (`obs['cell_type']`: B, T, NK, Mono) and two batches, int32 counts of 60
genes (each type's markers and the first ten genes of each of Tirosh et al.'s
cell-cycle lists, raised in planted cycling cells), `X_pca`, `X_umap` and scanpy's
neighbors of `X_pca`, and scanpy's own twin of what Compute's Leiden, gene scores, cell
cycle and dendrogram write: `sc.tl.leiden` restricted to the T cells at 0.5 (`leiden_R`) and
at resolution 0.5 (`leiden_r0.5`), `sc.tl.score_genes` of the T markers (`T markers`),
`sc.tl.score_genes_cell_cycle` (`S_score`, `G2M_score`, `phase`), `sc.tl.dendrogram`
of `cell_type` in `X_pca` (`dendrogram_cell_type`), LIANA's table of five pairs
between the types (`liana_res`, by its definitions in
`scripts/generate-liana-reference.py`), and the types the model of the tests'
library gives most cells of each `cell_type` (`majority_voting`) with the table of that
vote (`uns['celltypist_clusters']`). Regenerate with
`scripts/generate-clustering-fixtures.py` (or with `--check`) in `palantir-ref`
(scanpy's Leiden needs igraph) on the references' platform.

`outliers-stored.h5ad` and `outliers-stored.zarr.zip` are written by
`cellucid.prepare(latent_key="X_scVI")` itself, so they hold the outlier
quantiles the writer stores (`uns['cellucid']['outlierQuantiles']`);
`outliers-stale.h5ad` is the same file with `cell_type` changed afterwards, so
its stored quantiles no longer fit and are computed; `outliers-stored.expected.json`
holds the digests the numpy reference gives in every latent space, on the cells
in the order the files store them (`prepare()`'s priority order)
(`outlier-quantile-stored-contract`, `outlier-filtering.spec.mjs`). The
regeneration writes them (`scripts/fixture-generators.mjs`):

```bash
python scripts/generate-outlier-quantile-fixtures.py   # needs cellucid-python
```

The dataset catalogs the browser specs read are written by one deterministic
generator (a second run writes the same bytes):

```bash
python scripts/generate-browser-catalog-fixtures.py
```

- `catalog/` is the default sample catalog of the specs: `datasets.json`
  (schema 2) and `current-ui.h5ad`, the current-ui cells with
  `uns['cellucid']`. Beside it, unlisted, `current-ui-vector.h5ad` carries a
  vector field on the same UMAP (`velocity_umap_2d`); a spec lists it by
  answering the catalog request itself.
- `demo-catalog/` holds the three synthetic datasets of
  `cellucid-demo-custom-datasets` as zipped Zarr stores: 1-D, 2-D and 3-D
  embeddings, connectivity and vector arrays.
- `forms-catalog/` lists the 1-D trajectory once in every form a catalog
  names: `.h5ad`, `.zarr.zip`, and `forms-zarr.zarr/`, the one Zarr store
  folder of the browser tests (one chunk per array, consolidated metadata),
  which the folder picker and folder-drop specs also read.
- `uint32-categories.h5ad` is the current-ui cells with a 70,000-category
  `cell_type`: gamma at code 0, alpha at 65,536 and beta at 69,999, so a
  16-bit copy of a code names another category; five gamma cells are missing.
- `integer-identifiers.h5ad` ("Integer identifiers") is the current-ui cells
  with `donor_id`, unsigned 64-bit integers four of whose five values are past
  2^53 (read as their exact text), and `n_counts`, 64-bit integers within
  2^53 (numbers), and `tissue` with an empty and a blank category (shown
  `(empty)` and `(blank)`); `integer-identifiers.spec.mjs` opens it.
- `replay-other.h5ad` ("Replay fixture") is the current-ui cells as another
  sample, for a history recorded on current-ui replayed on it
  (`history-replay-other-dataset.spec.mjs`): its `cell_type` shares only
  gamma (alpha is delta, beta is epsilon), `score` is the same, and of the
  genes CD3E is CD3D.
- `broken-catalogs/` holds one catalog per way listing fails: a listed file
  missing, truncated or not a file at all, a file stating another id, a
  truncated `datasets.json`, and a catalog without `schema`.

`legacy-*.h5ad` and `legacy-0.7.zarr.zip` are AnnData files in the layouts
anndata wrote before 0.8 (written by anndata 0.6 and 0.7.8, plus the
SeuratDisk and h5sparse variants found in published files);
`legacy-twin-current.h5ad` and `legacy-0.6-twin-current.h5ad` hold the same
data written by a current anndata. `tests/legacy-anndata-contract.test.mjs`
requires both to read identically:

```bash
python scripts/generate-legacy-anndata-fixtures.py  # needs anndata 0.7.8 / 0.6
python scripts/generate-legacy-anndata-twin.py      # current anndata
```

Datasets whose shape a spec chooses at run time -- a cell count, a category
inventory, a damaged entry -- are built in memory by
`tests/browser/helpers/anndata-zarr-zip.mjs` and served by request
interception, not kept on disk.

Three small pages here are harnesses, not data: `webgl-harness.html` (an empty page the WebGL
specs draw on), `analysis-plot-harness.html` (the analysis plots' layout, opened through
`tests/browser/helpers/plot-harness.mjs`) and `community-annotation-harness.html` (the page
`tests/browser/community-annotation-startup-lifecycle.spec.mjs` starts the module in). Each loads
the app's notice cards (`app/notification-center.js`) as the app's page does, so what the modules
a spec runs there publish is shown, as in the app, and never refused for want of cards
(`utils/notices.js`). A new harness page loads them too.

`embedding-page.html` is a page that frames the address its `?src=` names,
with the permissions a notebook widget gives its viewer. A spec opens it
under a host name that is not the app's, so the framed app is embedded in
another site's page (`data-link-drive-onedrive-figshare.spec.mjs`: a sign-in
window answering an embedded app).

`isolation/shared-memory-worker.mjs` is the module worker
`tests/browser/cross-origin-isolation.spec.mjs` hands shared memory to on a
page served under the isolation headers. `service-workers/` holds service
workers a spec registers for the whole application in place of the site's own
(the test server answers that folder's scripts with `Service-Worker-Allowed: /`):
`without-embedder-policy.js` answers every worker's script as a host that
declares no embedder policy would, and a navigation with the network's answer
(`tests/browser/code-cache.spec.mjs`).
