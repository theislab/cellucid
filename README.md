<p>
  <img src="https://raw.githubusercontent.com/theislab/cellucid-python/main/cellucid-logo.svg" alt="Cellucid logo" width="360">
</p>

# Cellucid

**See every cell. Query any gene. Explore in 2D and 3D.**

Cellucid is a browser-first, GPU-accelerated workspace for exploring large
single-cell datasets in real time. Move naturally through 1D, 2D, and 3D
embeddings, compare populations side by side, follow cellular dynamics, and
turn an exploratory view into a reproducible figure or shared session.

**[Explore Cellucid](https://www.cellucid.com)**

## Features

- Fast WebGL rendering, up to 100 million cells in 3D on a 16 GB laptop
- Subsampled reading: open a seeded share of the cells (uniform, storage-aligned blocks, stratified, spatial), downloading only the parts of the file that hold them; the same cells in Python, R, links and sessions; atlases open all cells that fit, genes on a stated sample
- Interactive gene-expression and cell-metadata coloring, filtering, and highlighting
- Independent multiview comparisons with per-view colors and filter stacks
- Animated RNA-velocity and drift overlays, KNN connectivity, volumetric smoke, and density ink: a look in which overlapping cells add up instead of covering one another
- Built-in marker genes and differential expression with scanpy-compatible statistics on X, a layer or raw, dot plots, gene signatures (module score, UCell), cell-type composition across samples and conditions, correlation and quick insights
- Compute in the browser, from a raw count matrix to clusters, embeddings and a trajectory, scores, doublets, quality checks, condition enrichment and mapping onto a reference: methods in families (Prepare, Neighbors and embeddings, Clustering, Trajectory, Scores, Quality, Conditions, Reference mapping), each method standing for one scanpy function or another package's (Palantir, scikit-learn, scib, miloR), with its parameter names and keys and the same result in every browser ([the methods](https://docs.cellucid.com/en/latest/user_guide/web_app/h_analysis/14_compute_methods.html)); each is a step of the history, is colored, filtered, mapped and analysed like stored data, and is written into the saved AnnData (a copy or, in Chrome and Edge, the Zarr folder it was opened from), where scanpy finds it under its own keys. A count matrix with no embedding (a 10x `.h5`, a MatrixMarket folder) opens to an empty view and is computed from there
- Trajectories in the browser: a diffusion map, diffusion pseudotime and Palantir's pseudotime with each cell's fates from a root chosen as a category or clicked on the plot, PAGA with its graph drawn over the cells and in figures, and each gene's trend along a pseudotime, under scanpy's and Palantir's keys; every column of `obsm` (diffusion components, fates, PCs) is a field to color and filter by
- Orbit, Planar, and Free Fly navigation with reproducible Camera Path animation
- Community annotation, voting, and consensus with optional GitHub collaboration
- An undoable, branching history of every step, replayable on another dataset, written up as methods; shareable session state, dataset links, badges, embeds, SVG and high-DPI PNG export
- AI agents act under your permissions: a chat bar with your own key, Claude or ChatGPT as a connector, or a local app via `cellucid mcp`
- A hover card with the values of the cell under the pointer, in every view
- Reads AnnData directly (H5AD, Zarr folders and Zarr ZIP), and Loom, 10x Cell Ranger HDF5 and `outs/` folders, MuData (`.h5mu`, MuData Zarr), Seurat and SingleCellExperiment objects (`.rds`, `.rda`, `.RData`) and MatrixMarket folders as AnnData, with a Modality choice for multimodal data, from your computer, a link (CELLxGENE, GEO, Zenodo, Figshare, Hugging Face, GitHub, cloud drives or any web address), a dataset catalog, a local or remote server, or a Jupyter notebook or R session, private Drive and OneDrive files after one sign-in; the Python and R packages write Cellucid-ready AnnData

<!-- BEGIN cellucid-citation (generated from CITATION.cff in theislab/cellucid; do not edit) source-sha256=763df407bd03460165ac0110d8abcf61a45268dd79420297ae5ad9263dc0ab13 body-sha256=5186fc40b9eddfb904fab52bee5362bf27a8d6c3713f9b67b1defa1c68c54d3f -->
> **Placeholder citation.** The Cellucid preprint is in preparation for bioRxiv and has no DOI yet; the reference below is a placeholder and will be replaced when the preprint is published.

If you use Cellucid, please cite:

Inecik, K. PLACEHOLDER: Cellucid preprint, title to be announced (forthcoming on bioRxiv). *bioRxiv* (in preparation).

BibTeX and other formats: [Citing Cellucid](https://docs.cellucid.com/en/latest/citing.html).
<!-- END cellucid-citation -->

Installation, data preparation, every loading path, UI controls, examples, and
troubleshooting are covered in the
[complete Cellucid documentation](https://docs.cellucid.com/en/latest/).
