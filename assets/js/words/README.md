# `words/`: the interface's words every layer says (L0)

The words a message uses for a place of the page or for a state every part
shares, kept below every layer that says them: the data layer's notices, the
state's and the history's refusals, the actions' descriptions, Compute's
methods and the interface itself read them from here. A module here imports
only other `words/` modules: it holds words, never a control or a state.

| Module | Use it for |
| --- | --- |
| `place-names.js` | The name of every place in the sidebar a message sends someone to (`PLACES`: its panels and the blocks in them, as their headings write them) and a path to one (`placePath`: `Session › Data mapping`). A message names a place from here, never in words of its own; `tests/ui-place-names-contract.test.mjs` holds every name to its heading in `index.html`. |
| `selection-tool-names.js` | The selection tools' names (`SELECTION_TOOLS`: "Same category", "Neighbors", "Within radius", "Lasso", "Box") and the technical term each stands for, which only the Selection (i) says; `tests/ui-place-names-contract.test.mjs` holds the Tool buttons to it. |
| `dimension-names.js` | The label of the maps a dataset can be shown on, beside its name (`dimensionsLabel`: "2D", "3D", "2D + 3D", or `NO_MAP_YET`); `tests/anndata-catalog-contract.test.mjs`. |
| `also-called.js` | What people call an analysis, a method or a setting beside its name here (`ALSO_CALLED`: "volcano", "batch correction", "dark mode"), which the find field finds it by; a new analysis or method gets its words here. `tests/find-field-contract.test.mjs` holds every key to what the page has. |
| `over-reference.js` | Which of two groups a number is over, wherever two are compared: the reference chosen, else the first listed (`comparedFirst`), and the words of it in a title, a sentence, a column, a file and beside a sign (`overReference`, `versusReference`, `againstReference`, `eachOverReference`, `columnOverReference`, `aboveZero`). Every analysis and method that compares two groups takes both from here; `tests/analysis-direction-contract.test.mjs` holds each to it. |
| `data-names.js` | What a person chooses among, as every menu, form, step and accessible name says it: a variable by its type (`VARIABLE_TYPE_LABELS`: "Categorical fields", "Numeric fields"; `VARIABLE_TYPE_WORDS`: one of them in a sentence), the cells a run is of (`ALL_OPEN_CELLS`, `VISIBLE_CELLS`), the pages compared (`PAGES`). `obs` is said only where a sentence means the AnnData's own column; `tests/ui-place-names-contract.test.mjs`. |
| `no-dataset.js` | What every part says while no dataset is open: one fact (`NO_DATASET_OPEN`, `NO_DATASET_LABEL`), one verb and one place to open one (`OPEN_DATASET_PLACE`, `openADatasetTo`, `noDatasetOpenTo`), the history's line (`HISTORY_WAITS_FOR_DATASET`); `tests/no-dataset-wording-contract.test.mjs`. |
| `in-use.js` | What is said of something removed while an open tab uses it: it stays until that tab closes (`staysInUse`), and what its row says before and after (`REMOVED_ONCE_FREE`, `LEAVING`). |

What a part says while a dataset shows no embedding names the method Compute
offers, so it lives with Compute (`app/compute/no-embedding.js`); whether what
needs positions can act is the dataset's (`app/dataset/positions-availability.js`).

Nothing below the interface imports it (`tests/module-layers-contract.test.mjs`;
`ARCHITECTURE.md`, Layers).
