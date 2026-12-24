# `app/state/managers/`: the methods of `DataState`, by concern

`DataState` (`app/state/core/data-state.js`) is one object: what the open dataset holds and how it is
shown. Its methods are written here in groups, one class a concern, and mixed onto its prototype
(`applyMixin`; `ARCHITECTURE.md`, "Rules that hold everywhere", has the form). A method here changes
the state and tells its listeners; it draws nothing and asks nothing of the interface. What a person
or an agent does reaches it through an action (`app/actions/`), and what the history keeps of it is
the state domains' (`app/state/domains/README.md`).

## Modules

| Module | What it holds |
| --- | --- |
| **Fields and genes** | |
| `field-manager.js` | Puts the field methods of `field/` together |
| `expression-values.js` | How gene values are shown (Normalize, log1p, the target): one setting that coloring, filters and analyses follow |
| `carried-choices.js` | What a person chose for a field, carried to other values of it, or dropped with a word |
| `var-axis.js` | Another gene list in place of the one shown |
| `modality-features.js` | The features of a modality not mapped (a protein beside the genes): found by the gene search, opened as a field `prot:CD3` when something names one, read in its own modality's values |
| `latent-space.js`, `outlier-quantiles.js` | Another latent space, and each category's outlier quantiles measured in it |
| **Color, filters, highlights** | |
| `color-manager.js` | The color of every cell, colormaps and palettes, the legend's facts. Runs over every cell |
| `continuous-colors.js` | The loops that write a continuous field's colors |
| `color-outliers.js` | The outlier quantiles the colors and filters read |
| `filter-manager.js` | Which cells each filter hides, and the summary of the filters. Runs over every cell at each change |
| `category-cell-sample.js` | A category that keeps only some of its cells |
| `highlight-manager.js` | Highlight pages, their groups and each cell's highlight |
| **Views, mapping, open cells** | |
| `view-manager.js` | The live view and the kept ones, and the dimension each shows |
| `view-context-core.js` | What a view holds of its own, kept, switched and removed |
| `view-context-viewer-sync.js` | What the viewer is told of the views, and a dataset's first scene |
| `per-cell-array-ownership.js` | A kept view shares its per-cell arrays until one of the two changes them: ask here for an array to write |
| `mapping-manager.js` | The data mapping: which embeddings are on, each dimension's default, which one a view shows |
| `mapping-groups.js` | The mapping's other parts: the graph, modality, gene names, matrix, latent space, vector fields |
| `open-cells.js` | More or fewer open cells, in place |
| `views-change.js` | A change of what the views show that takes several turns, and what takes the views whole (a figure, a picture): where the two meet |
| `tissue.js` | Which embeddings are a tissue, the way up each is shown, how long a unit is, the scale bar |

`field/`:

| Module | What it holds |
| --- | --- |
| `field/loading.js` | Reading a field's or a gene's values, and making it the one the view is colored by |
| `field/genes-read.js` | The genes read, one record for every view: ask here, never every gene, what a view colors or filters by |
| `field/residency.js` | Which loaded values stay in memory: the only module that lets them go |
| `field/gene-sample.js` | The open cells a gene is read for, on a large atlas stored cell by cell |
| `field/summary.js` | The counts beside a field: cells a category, cells a filter leaves |
| `field/overlay-public.js` | Rename, delete and restore a field, rename a category, and the fields a person makes |
| `field/overlay-internals.js` | What those changes keep, laid over the dataset's own fields |
| `field/category-ops.js` | Merge, group and delete categories, and a field made from highlight pages |
| `field/category-growth.js` | New categories that come with more open cells |
| `field/pending-categories.js` | Choices kept for categories no open cell holds yet |
| `field/dataset-fields.js` | Fields that join or leave while the dataset is shown (a computed column) |
| `field/descriptor-ownership.js` | A field's description from the file, never changed by the state's own record of it |
| `field/field-checks.js` | What every field operation checks of a field, an axis, a name and the dataset it was asked of |

## Tests

By module: `grep -l "managers/<module>.js" tests/*.test.mjs`. Among them
`tests/category-state-contract.test.mjs` (colors), `tests/filter-every-filter-applies.test.mjs`,
`tests/highlight-membership-definition-contract.test.mjs`,
`tests/view-memory-ownership-contract.test.mjs`, `tests/data-mapping-groups-contract.test.mjs` and
`tests/open-cells-resize-state.test.mjs`. A new method that changes the state is classified in
`tests/helpers/action-classification.mjs`. Reference: developer doc 06.
