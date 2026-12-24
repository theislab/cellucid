# `app/history/exports/`: a history in words

**Owns:** the pure text a history is shared as, made from the history's records
(`app/history/model.js`): how a step is said (`step-text.js`: who acted, the
parts of the state it changed, its parameters as facts, what a squashed step
stands for, the path an export covers and its runs of grouped steps), the
pseudocode (`pseudocode.js`: each step's stored `code` line), the methods text
(`methods.js`), and the printable report (`report.js`: one self-contained HTML
document with the abstract and notes, the dataset, the methods text, every step
by group with its bookmark, parameters, notes and the picture its caller drew,
and the pseudocode); the script (`script/`: the steps as Python for scanpy, made
of the states they left: `index.js` tells each step, `names.js` the cells it ran
on, `fields.js` the edits of `obs`, `computed.js` the results, `analyses.js` the
analyses, `python.js` the functions it defines); and the apply plan of "Save AnnData with this state…"
(`anndata-copy.js`: one step of a history as the rows cellucid-python's
`apply_cellucid_session_to_anndata` and cellucid-r's `cellucid_apply_session()`
plan, and the changes a copy of the dataset writes for them, `CopyChanges`:
renamed obs columns and categories in place, user fields and highlights as
obs columns, gene sets in `uns['cellucid']['gene_sets']` and as boolean
columns `cellucid_gene_set__<name>` (`geneSetColumns`) on the frame of the
gene axis the step's mapping reads (`geneSetFrame`: `var`, or `raw.var` for
`raw.X`; `CopyChanges.varAxis`; the packages write the same, pinned by
`expected.apply.*.var_axis` and `.var_columns`), each written,
renamed or relabeled column's colors in `uns['<column>_colors']` as the
packages keep them (`colorChanges`: a categorical user field with the colors
it is shown in, in the view in focus, any other column written with none, a
rename carrying them, a merged category taking its first category's color,
and a dataset column recolored in the view in focus with the colors it is
shown in, a `column-colors` row each: `planColumnColors`, `openingPalette`),
`history_applied` with `package: 'web'`; and the computed results the state
mounts, one `computed` row an element before every other row
(`decideComputed`, `followLabelings`, `computedRows`): written when this browser holds its values and the dataset
has no such key of its own, `unchanged` when the file records the same
result by the same code under it (`uns['cellucid']['computed']`,
`computedApplied`; `data/kept/result-code.js`), replaced
only with `overwrite` when an earlier apply wrote another result's, or this
one's by another version of a method, and
`not-applied` with how to get its values when only its recipe is here, when
the file holds the key in another letter case (`heldKey`), when it is
written with a latent that is not applied (the structures' `with` rule), or
when it is by the categories of a labeling (a graph of groups, each group's
size: the structures' `follows` rule) whose column, as the labels plan leaves
the object, does not hold them in order, a renamed category counting as
itself (`paga-record.js` `pagaAligned`, the rule the overlay draws by), or
holds numbered clusters of another run than its result read (`clustersAfter`,
which an embedding density's record, a Marker genes and an Enrichment result
are held to as well); one
such element the file holds already from its result is held to the same rule
and, when the apply changes its column, is `remove` (left out of the copy;
removed from the folder only where an earlier save into it wrote it); every
record of the copy that names a column names it and its categories as
the copy has them (`names-after.js`: what each was called at a run or before an
earlier save, and is called once this one is made; the renaming itself is
`data/anndata/grouping-names.js`); a data
frame's columns are held to the frame rules first. A row
is named by `elementKey` and planned against what the file holds in that slot
of that modality (`CopyTarget.keysOf({slot, modality})`); an element on the
cells or the genes counts the cells its result was computed on. The
copy takes the elements from the reader's mounted view, as the page reads
them, and leaves out the ones the plan did not write (`computed.left`); the
labels, colors and highlights are planned on the dataset with the computed
columns in it); and one `analysis-result` row a Marker genes and an Enrichment
result of the step's `analysis` value (`planAnalyses`), written as its record
(`app/analysis/shared/analysis-records.js`): as scanpy keeps the markers,
`uns['rank_genes_groups']` and then `rank_genes_groups_2`, …, and
`uns['enrichment']`, its settings, its library file and a table, recorded in
`uns['cellucid']['analyses']` with what it was computed on: the cells, the
matrix and the values made of it (`analysesApplied`). `historyApplied`,
`computedApplied` and `analysesApplied` read those records through one
function, `appliedRecords`, which refuses one this version cannot read
(`object-record`) and says how to delete it.

**Entry points:** `historyPseudocode`, `methodsParagraph` + `methodsParts`,
`reportDocument` + `reportEntries` + `reportPictureDefaults`, `formatWhen`,
`originOf`, `originPhrase`, `squashPhrase`, `bookmarksOf`, `parameterFacts`, `branchPath`,
`groupRuns`, `runHeadings`, `pathOf`; `historyScript` (`script/index.js`); `chooseStep`, `planAnnDataCopy`,
`unwritableName`, `geneSetColumns`, `geneSetFrame`, `historyApplied` (`anndata-copy.js`: the
dataset it plans against comes through a `CopyTarget`, the open cells as the
cells the state is known on). Each export takes `{history, branch, to}`:
a `History` record, one of its branches (id or name; the main branch when
null) and the last step covered (its tip when null), so any branch exports
without being shown.

**Invariants:**
- Pure: no DOM, no page state; importable in Node. The State panel
  (`app/ui/modules/state/`) gathers what they need (the history, the branch
  and step shown, the catalog, the dataset's facts, the version, and the
  report's pictures drawn from the live view) and opens or copies the result.
- They read a step's `kind`, `by`, `squashed`, `group`, `bookmark` and
  `notes`, and the history's `groups` and `notes` (the first is the abstract,
  which opens the methods text and the report); never the history's recording
  switch.
- Nothing a history holds is dropped silently: a step that no longer applies,
  a change made outside an action and a squashed step (recording paused,
  steps merged, history cleared, a state shared: values only) are written as
  what they are.
- Groups are sections: headings in the methods text and the report
  (`runHeadings`: the group's name, or "Before"/"After" it for steps in no
  group), `# --- QC ---` … `# --- end of QC ---` in the pseudocode.
- No picture is read from a history (none is stored): the report shows only
  the pictures its caller passes, by step id.
- A step is said from its recorded sentence (`Step.sentence`: the methods text
  and the report), label (the report's heading of it), line and parameters
  (names, never positions), so a shared history reads the same on any machine. Python
  (`cellucid.history`) and R (`R/history.R`) write the same methods text and
  pseudocode, pinned by the golden history's `expected.methods` and
  `expected.pseudocode`; `expected.undone` is a history whose shown step is not
  its last, and pins that the text ends there.
- The script has one maker, this one: Python and R ask an open viewer, or a
  hidden page, for it. What it cannot do is said twice, where the script opens and
  at the step, and a method whose package gives other numbers by its nature is
  in `OTHER_NUMBERS` with why.
- A step that ran a computation says what to cite for it, from the step's own
  record (`step-text.js` `citationOf`: the outcome's `cite`): in square
  brackets after its sentence in the methods text, as a `# Cite:` line in the
  pseudocode, and as a fact of the step in the report.

- The apply plan is the packages' (`expected.apply.sequence` of the golden
  history pins its rows, its requires and its provenance, plan after plan on
  the same dataset); a cell the viewer did not open is unknown (missing in a
  field's column, `<NA>` in a highlight's), never "not selected".

**Tests:** `tests/history-exports.test.mjs`, `tests/history-golden-fixture.test.mjs`,
`tests/history-anndata-copy.test.mjs`, `tests/computed-copy-contract.test.mjs`
(every structure a method writes, in a copy anndata reads).
