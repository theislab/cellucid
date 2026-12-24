<p>
  <img src="https://raw.githubusercontent.com/theislab/cellucid-python/main/cellucid-logo.svg" alt="Cellucid logo" width="360">
</p>

# Cellucid

**Explore and analyze single-cell data in your browser.**

Cellucid is a free, open-source web app for single-cell data. Open a count
matrix or an annotated file, find cell types, compare conditions and samples,
and make figures. Your files are read in the browser and are not uploaded.

**[Explore Cellucid](https://www.cellucid.com)**

---

## About this npm package

**This package is a name reservation. There is nothing to run here yet.**

Cellucid is a web application, not a JavaScript library. It is hosted at
[www.cellucid.com](https://www.cellucid.com) and driven from Python or R, which
serve your data locally and open it in the browser. No npm install is involved
in normal use.

The `cellucid` name is held on npm for one specific future purpose: a
local-serving CLI (`npx cellucid`) for offline, air-gapped, or firewalled
environments that cannot reach `www.cellucid.com`. If that ships, it will
appear here and this README will describe it.

Its version matches Cellucid's: each Cellucid release (the web app and the
Python and R packages, which share one version) publishes this placeholder
under the same version from the
[`theislab/cellucid` releases](https://github.com/theislab/cellucid/releases).
Every version holds the same pointers.

## How to actually use Cellucid

| You have | Do this |
|----------|---------|
| A browser | Go to [www.cellucid.com](https://www.cellucid.com) |
| Python / Jupyter | `pip install cellucid` |
| R | `remotes::install_github("theislab/cellucid-r")`, or `install.packages("cellucid")` once CRAN lists this version |

Installation, data preparation, every loading path, UI controls, examples, and
troubleshooting are covered in the
[complete Cellucid documentation](https://docs.cellucid.com/en/latest/).

## Features

- Compute in the browser, from a raw count matrix: quality checks, PCA, batch correction, neighbors, UMAP, clusters, trajectories and scores, with scanpy's names and keys, written into the AnnData you save
- Marker genes and differential expression, their enrichment in published gene sets, dot plots, gene signatures and cell-type composition
- Surface proteins (CITE-seq) beside the genes: normalized by CLR or DSB, gated two at a time, clustered together with the RNA
- Differences between conditions, mapping onto a reference atlas, cell types by a trained model, and ligand-receptor pairs between cell types
- Gene expression and cell metadata coloring, filtering, selection and highlighting
- UMAPs and other maps in 2D and 3D, and tissue sections, side by side
- Real-time GPU (WebGL2) rendering of millions of cells with adaptive level of detail
- Subsampled reading: a seeded share of the cells, downloading only the parts of the file that hold them
- Animated RNA velocity and drift overlays, KNN connectivity edges, volumetric smoke and camera paths
- An undoable, branching history of every step, shareable sessions and dataset links
- Publication export: SVG and PDF (vector) and high-DPI PNG
- Community annotation voting with optional GitHub sync
- AI agents under your permissions: a chat bar with your own key, Claude or ChatGPT as an MCP connector, or a local MCP server
- Opens AnnData (.h5ad, Zarr, .zarr.zip), MuData (.h5mu, MuData Zarr), Loom, 10x Cell Ranger (.h5, outs/), Xenium output folders, SpatialData Zarr stores, MatrixMarket folders and Seurat or SingleCellExperiment objects (.rds, .rda) in the browser

## Links

| Resource | URL |
|----------|-----|
| Application | https://www.cellucid.com |
| Documentation | https://docs.cellucid.com/en/latest/ |
| Web app source | https://github.com/theislab/cellucid |
| Python package | https://pypi.org/project/cellucid/ |
| R package | https://github.com/theislab/cellucid-r |
| Issues | https://github.com/theislab/cellucid/issues |
| Contact | hello@cellucid.com |

## License

BSD 3-Clause. See [LICENSE](./LICENSE).
