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

- Fast WebGL rendering with adaptive detail for million-cell atlases
- Interactive gene-expression and cell-metadata coloring, filtering, and highlighting
- Independent multiview comparisons with per-view colors and filter stacks
- Animated RNA-velocity and drift overlays, KNN connectivity, and volumetric smoke
- Built-in differential expression, correlation, gene-signature, and quick-insight workflows
- Orbit, Planar, and Free Fly navigation with reproducible Camera Path animation
- Community annotation, voting, and consensus with optional GitHub collaboration
- Shareable session state plus publication-ready SVG and high-DPI PNG export
- Reads AnnData directly (`.h5ad`, Zarr folders, `.zarr.zip`), and Loom, 10x Cell Ranger HDF5 and `outs/` folders, MuData, Seurat and SingleCellExperiment `.rds` files and MatrixMarket folders as AnnData, from local files, links, dataset catalogs, servers, Jupyter and R; Cellucid-ready AnnData from the Python and R packages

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
