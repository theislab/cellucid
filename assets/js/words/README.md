# `words/`: the interface's words every layer says (L0)

The words a message uses for a place of the page or for a state every part
shares, kept below every layer that says them: the data layer's notices, the
state's and the history's refusals, the actions' descriptions, Compute's
methods and the interface itself read them from here. A module here imports
only other `words/` modules: it holds words, never a control or a state.

| Module | Use it for |
| --- | --- |
| `place-names.js` | The name of every place in the sidebar a message sends someone to (`PLACES`: its panels and the blocks in them, as their headings write them) and a path to one (`placePath`: `Session › Data mapping`). A message names a place from here, never in words of its own; `tests/ui-place-names-contract.test.mjs` holds every name to its heading in `index.html`. |
| `no-dataset.js` | What every part says while no dataset is open: one fact (`NO_DATASET_OPEN`, `NO_DATASET_LABEL`), one verb and one place to open one (`OPEN_DATASET_PLACE`, `openADatasetTo`, `noDatasetOpenTo`), the history's line (`HISTORY_WAITS_FOR_DATASET`); `tests/no-dataset-wording-contract.test.mjs`. |

What a part says while a dataset shows no embedding names the method Compute
offers, so it lives with Compute (`app/compute/no-embedding.js`); whether what
needs positions can act is the dataset's (`app/dataset/positions-availability.js`).

Nothing below the interface imports it (`tests/module-layers-contract.test.mjs`;
`ARCHITECTURE.md`, Layers).
