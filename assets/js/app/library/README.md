# `app/library/`: what this browser keeps of the person's own datasets

**Owns:** My datasets (`my-datasets.js`): the datasets opened in this browser (links,
Cellucid servers, files and folders of this computer, samples), most recently opened first, in IndexedDB `cellucid-library` (object store `datasets`, one record per dataset
keyed by its id, those that hold the same listed as one: `asDatasets`), each with how it opens
again (its saved states are found by its cells and genes);
and the handles of the files and folders of this computer among them (`local-file-handles.js`,
IndexedDB `cellucid-local-files`), which open them again with one click where the browser gives
handles (Chromium, a page not in a frame). The interface that draws them is
`ui/modules/my-datasets/` (Session › Open data › My datasets, and its All… dialog).

| Module | What it does |
| --- | --- |
| `my-datasets.js` | the record of a dataset (`LIBRARY_RECORD_VERSION`): name, where it opens from (`session/dataset-source-record.js`: a link in its public form, a Cellucid server, a file or folder by name), for a link its provider and whether what it carried to grant access was left out, its storage (format, layout, file name, host, size), cells and genes, the cells it was last open with (`openCells`), what it holds (`holds`), first and last opened, how often; recorded by the page (`recordDatasetOpened`, `recordDatasetHolds`), listed (`listMyDatasets`), forgotten (`forgetMyDatasets`), heard (`onMyDatasetsChange`); the request it opens again with (`reopenRequestOf`) |
| `library-file.js` | a `.cellucid-library` file: the datasets and saved states chosen, to take to another browser. The session bundle's framing (`session/bundle/`) under its own signature `CELLUCID_LIBRARY/2\n`; its manifest `{createdAt, app: {version}, datasets: [<record>], histories: [{chunk, name, kind, dataset: {id, name}, createdAt, updatedAt}], chunks: [{id, kind: 'session', codec: 'none', storedBytes}]}`; each history chunk one complete `.cellucid-session` (format 5) of a saved state read whole, every history and branch with results, notes, Recently deleted, conversations and exact times (`SAVED_STATE_FILE_SCOPE`), stored without a second gzip. `exportLibrary` (default: every dataset and its saved states this version opens), `importLibrary` (checked whole first: manifest, every record by `readRecord`, every history by `readHistoryFile`; then `library.add` and `keepAsSavedState` in `../history/autosave.js`), `readLibraryFile` |
| `saved-state-file.js` | one saved state written to a `.cellucid-session` file without opening it: each history of a library file, and **Save to a file** beside a saved state (Open…) |
| `local-file-handles.js` | the browser's handle of a file or folder opened from this computer, under its dataset's id: kept, read again (asking for leave inside the person's click), forgotten |
| `last-dataset.js` | the dataset a start goes on with (`lastDatasetToOpen`): the one this tab showed (`rememberTabDataset`, its sessionStorage), else the one opened last, where the page can open it with no click; never a sample, nor one another tab has open |

**Entry points:** `recordDatasetOpened(dataSourceManager, {counted})` (`app/dataset/reload.js`:
once a dataset is published, counted unless it is the same dataset read on other cells;
`app/main.js`: again, uncounted, after the open cells grow or shrink in place); `listMyDatasets`, `forgetMyDatasets`,
`onMyDatasetsChange`, `myDatasets()` (the page's list; `add(records)` adds datasets it does not
hold); `exportLibrary`, `importLibrary`, `readLibraryFile` (`library-file.js`); `savedStateAsSessionFile`
(`saved-state-file.js`); `keepLocalFile`, `readKeptLocalFile`, `listLocalFiles`, `forgetLocalFiles`; `lastDatasetToOpen` (`app/main.js`), `rememberTabDataset`
(`ui/modules/my-datasets/`, on every change of what is shown).

**Invariants:**
- Nothing leaves the browser by itself: no server, no account; only a library file the person
  exports. A link is kept in its public form
  (`formats/io/link-credentials.js`); what it carried to grant access (a key, a signature, a
  token) never is, only that it did (`link.accessLeftOut`). No path of a local file is kept, only
  its name; its handle is the browser's reference, usable by this site in this browser only.
- Listed are the datasets that can be opened again, a sample among them however it opened
  (Sample dataset, the start's window, the address, an agent). A notebook's dataset (a viewer
  host) names no source and is not listed.
- One dataset is one entry, with every place it opens from (`ways`): records are of one dataset
  when the session header taken as each opened says so, with its genes and how its matrix is written (`holds`,
  `session/same-cells.js` `holdingsOf`), and not when two files of one format differ in size.
  Nothing is read for it: a record says what it holds once a header of it was taken
  (`recordDatasetHolds`), and stands alone until then.
- A reading of the same dataset on other cells (Cells to open, a progressive opening's growth)
  updates a dataset listed and never lists one.
- A dataset opens again with the cells it was last open with when they were chosen (a
  subsample's method, size and seed: the next opening's request, `data/cell-subset-policy.js`,
  withdrawn when its opening ends without taking it); every cell, or cells the device fit chose,
  open as the tab opens datasets now.
- Forgetting a dataset forgets every place it opens from and its files' handles; its saved states
  (`app/history/autosave.js`) only when the person ticks them, and only of a dataset no longer
  listed from any place.
- A page whose browser gives it no IndexedDB (or refuses it) keeps the list for that page only
  (`lasting` false) and says so; a window that keeps nothing for a later visit keeps it until it
  closes (`keptStoragePlace`) and says so.
- Records are read back checked (`readRecord`): a record of another layout is not listed.
- A library file is untrusted input: its import checks all of it before it adds anything and
  replaces nothing kept (`library.add` never replaces a dataset); a session file given to the
  importer, and a library file given to Load, are refused saying what they are. The import's
  steps are developer doc 10, "The library file"
  (`cellucid-python/docs/user_guide/web_app/p_developer_docs/10_sessions_persistence_and_serialization.md`).
- A saved state's paused draft (changes made while recording was paused, not yet a step) cannot
  be in a session file: the export leaves it out, keeps the history paused, and says so.

**Who owns what is stored:** My datasets owns the datasets and how each opens again (their file
handles included): each is listed in its dialog and nowhere else. The Stored dialog
(`ui/modules/kept-stores-dialog.js`) owns what takes room for faster openings and shows My
datasets as one row (how many, Show…, Remove). State › Session › Open… owns the histories (the saved states); My
datasets shows a dataset's saved states as facts and opens the latest with Continue.

**Tests:** `tests/my-datasets.test.mjs`, `tests/library-file.test.mjs`,
`tests/local-file-handles.test.mjs`, `tests/last-dataset.test.mjs`, `tests/browser/my-datasets.spec.mjs`,
`tests/browser/start-window.spec.mjs`,
`tests/browser/my-datasets-library-file.spec.mjs`, `tests/browser/local-file-reopen.spec.mjs`.
