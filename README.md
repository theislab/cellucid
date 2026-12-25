<p>
  <img src="https://raw.githubusercontent.com/theislab/cellucid-python/main/cellucid-logo.svg" alt="Cellucid logo" width="240">
</p>

# Cellucid

**Explore and analyze single-cell data in your browser.**

Cellucid is a free, open-source web app for single-cell data. Open a count
matrix or an annotated file, find cell types, compare conditions and samples,
and make figures. Your files are read in the browser and are not uploaded.

**[Explore Cellucid](https://app.cellucid.com)**

Never used it? [Start here](https://docs.cellucid.com/en/latest/user_guide/web_app/h_analysis/11_screenshots.html): one analysis on a built-in sample, from a
click to a table.

## Features

- Built-in marker genes and differential expression with scanpy-compatible statistics on X, a layer or raw, or across donors with limma's or edgeR's (several groups, a number, covariates, every cell type in one run), enrichment of their genes in published gene sets, dot plots, gene signatures (module score, UCell), a map of the samples with what explains it (condition, sex, site, depth), cell-type composition across samples and conditions or along age, dose or days, correlation and quick insights
- Compute in the browser, from a raw count matrix to clusters, embeddings and a trajectory, batch correction, scores, the activity of pathways and transcription factors, gene programs, doublets, ambient RNA, quality checks, condition enrichment, how strongly each perturbation of a screen shifts its cells and which of them are perturbed, mapping onto a reference, cell types by a trained model, and the ligands and receptors that cell types express together: methods in families (Prepare, Integration, Neighbors and embeddings, Tissue, Clustering, Trajectory, Scores, Quality, Conditions, Perturbation, Cell types, Ligand-receptor), each method standing for one scanpy function or another package's (Palantir, harmonypy, bbknn, decoupler, cNMF, LIANA, CellTypist, scikit-learn, scib, miloR, squidpy, pertpy), with its parameter names and keys and the same result in every browser ([the methods](https://docs.cellucid.com/en/latest/user_guide/web_app/h_analysis/14_compute_methods.html)); each is a step of the history, is colored, filtered, mapped and analysed like stored data, and is written into the saved AnnData (a copy or, in Chrome and Edge, the Zarr folder it was opened from), where scanpy finds it under its own keys. A count matrix with no embedding (a 10x `.h5`, a MatrixMarket folder) opens to an empty view and is computed from there
- Trajectories in the browser: a diffusion map, diffusion pseudotime and Palantir's pseudotime with each cell's fates from a root chosen as a category or clicked on the plot, PAGA with its graph drawn over the cells and in figures, and each gene's trend along a pseudotime, under scanpy's and Palantir's keys; every column of `obsm` (diffusion components, fates, PCs) is a field to color and filter by
- UMAPs and other maps in 2D and 3D, and tissue sections, side by side, each view with its own colors and filters
- Interactive gene-expression and cell-metadata coloring, filtering, and highlighting
- Fast WebGL rendering of millions of cells, up to 100 million on a 16 GB laptop
- Subsampled reading: open a seeded share of the cells (uniform, storage-aligned blocks, stratified, spatial), downloading only the parts of the file that hold them; the same cells in Python, R, links and sessions; atlases open all cells that fit, genes on a stated sample
- Animated RNA-velocity and drift overlays, KNN connectivity, volumetric smoke, and density ink: a look in which overlapping cells add up instead of covering one another
- Orbit, Planar, and Free Fly navigation with reproducible Camera Path animation
- Published gene sets, networks, ligand-receptor pairs and cell type models, each with its license and citation, downloaded from the [Cellucid library](https://github.com/theislab/cellucid-library) when an analysis first uses one, or a file of your own
- Community annotation, voting, and consensus with optional GitHub collaboration; a model's prediction can be suggested for a vote
- An undoable, branching history of every step, replayable on another dataset, written up as methods; shareable session state, dataset links, badges, embeds, SVG, PDF and high-DPI PNG export
- AI agents act under your permissions: a chat bar with your own key, Claude or ChatGPT as a connector, or a local app via `cellucid mcp`, with or without a window
- A hover card with the values of the cell under the pointer, in every view
- Reads AnnData directly (H5AD, Zarr folders and Zarr ZIP), and Loom, 10x Cell Ranger HDF5 and `outs/` folders, Xenium output folders, SpatialData Zarr stores, MuData (`.h5mu`, MuData Zarr), Seurat and SingleCellExperiment objects (`.rds`, `.rda`, `.RData`) and MatrixMarket folders as AnnData, with a Modality choice for multimodal data, from your computer, a link (CELLxGENE, GEO, Zenodo, Figshare, Hugging Face, GitHub, cloud drives or any web address), a dataset catalog, a local or remote server, or a Jupyter notebook or R session, private Drive and OneDrive files after one sign-in; the Python and R packages write Cellucid-ready AnnData

## Documentation and ecosystem

- [Complete Cellucid documentation](https://docs.cellucid.com/en/latest/): the
  [web app guide](https://docs.cellucid.com/en/latest/user_guide/web_app/index.html),
  [opening your data](https://docs.cellucid.com/en/latest/user_guide/web_app/b_data_loading/index.html)
  and [troubleshooting](https://docs.cellucid.com/en/latest/user_guide/web_app/q_troubleshooting_index/index.html)
- [Python package](https://github.com/theislab/cellucid-python) and
  [R package](https://github.com/theislab/cellucid-r)
- [Official public demo datasets](https://github.com/theislab/cellucid-datasets)
- [Gene sets, networks, cell type models and gene names](https://github.com/theislab/cellucid-library)
- [Custom dataset repository examples](https://github.com/theislab/cellucid-demo-custom-datasets)
- [Community annotation repository](https://github.com/theislab/cellucid-annotation)
- [Web app issues](https://github.com/theislab/cellucid/issues)

## Citation

<!-- BEGIN cellucid-citation (generated from CITATION.cff in theislab/cellucid; do not edit) source-sha256=4b12f9517a20c0e915bcfc2de6ea086f219d50316be1689c96bc0b8fffecf3ca body-sha256=e721926c2b021b04737611b6e36022204b765785262b709625d933ffaeb8d42c -->
If you use Cellucid, please cite it with the version you used:

Inecik, K. *Cellucid*, version x.y.z. https://www.cellucid.com

**Cite** at the foot of the web app and `citation("cellucid")` in R give it with your version. BibTeX and other formats: [Citing Cellucid](https://docs.cellucid.com/en/latest/citing.html).
<!-- END cellucid-citation -->

## Community

- [Contributing](CONTRIBUTING.md): how the code is laid out
  ([architecture map](assets/js/ARCHITECTURE.md)), run and tested
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security](SECURITY.md)
- [Support](SUPPORT.md)

## License

BSD-3-Clause
