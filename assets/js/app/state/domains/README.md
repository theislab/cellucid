# `app/state/domains/`: the owners of the state domains

**Owns:** one owner `{capture, restore, describe}` (optionally `canonical`, `absent`,
`settle`, `followed`, `remake`, `partRead`, `partMade` with `part`, and `holds`) for each state domain of
`app/actions/domains.js` (one module per domain), installed once by `main.js`
(`installStateDomains`); the state fingerprint (`fingerprint.js`); the shared
rules every owner follows: cells by original position (`cell-positions.js`),
fields by name (`fields.js`), views by position (`view-list.js`), value
equality (`same-value.js`); and what a restore could not use, gathered for the restore that
says how it ended (`gathering.js`): saved settings (`unread-settings.js`,
`reportUnreadSettings`), and what is said of clusters that came out different here
(`left-out.js`, `reportLeftOut`; "Numbered groups" below). Each per-view owner
(`filters`, `visibility`, `active-field`, `colors`, `camera`, `views`) gives `partRead`
(`view-list.js` `viewPartRead`: the view a step acted in) and `part`: that view's entry
(`viewPart`), which staleness and a delete compare, except for `views`, whose part is that
the view is there (`views.js` `viewShownRead`): what a view shows decides none of the cells a
step takes. `filters` gives its view's entry with each category named by what no rename
changes, in the names of the value's own state (`filtersPart`, `named`). `computed` gives all three (the result a step made, by
its id with the digests of the elements it presents; the results it was computed from, the
keys it was mounted under and those of the stored arrays it names), `mapping` gives `partRead` and `part` (the mapping's keys a
step says it followed, in its outcome's `followed`; for a step that says none and follows the
visible cells, what those and the genes it names follow), and `analysis` gives `partMade` and
`part` (`analysis.js` `analysisPartMade`, `analysisPart`: the result of the analysis a run
ran, where it ran it, by the keys of its payload that hold what it computed, its texts left
blank) and `partTaken` (`analysisPartTaken`: the run's own settings, their fields and
categories by what no rename changes, `named`). `computed` also gives `partOver`
(`compute/computed-value.js` `computedPartOver`: the keys a result is mounted under, whatever
result holds them). What decides
the cells a step took is what it is compared by, never a name, a color or an order:
`field-overlays` gives the fields a step's cells and values are read through, by their
values and whether they are deleted (`fieldOverlaysPartRead`, `fieldOverlaysPart`);
`highlights` the cells of the pages the step took (`highlightsPartRead`; an analysis's are
those its result says, `analysis.js` `pagesTaken`); `expression` the target a
computation normalizes to, the whole value where a gene's values decide what a step took,
none for a highlight of the visible cells they do not decide; `cells` the open cells, and how
many cells genes were read for only where the genes' values as shown decide what it took
(`cellsPartRead`). The visible cells' rule is one: `actions/definitions/params.js`
`visibleCellsFollow` (what they are read through) and `followsVisibleCells` (a highlight of them; a
computation and an analysis capture which they were, `VIEW_SHOWN`).

**The part of a value a step is about** (optional; `app/actions/domains.js`, the owner
contract; `app/history/parts.js`). An owner whose value holds more than one thing a step can
make or read on its own says which, and gives that part of any value:

```js
partRead(of)  -> which | undefined   // which part the step read; undefined: the whole value
partMade(of)  -> which | undefined   // which part the step made; undefined: none that stands on its own
partTaken(of) -> which | undefined   // optional: what a prepared step took, at its press, of a domain it changes itself
partOver(of)  -> which | undefined   // optional: the place of what a prepared step made, whatever holds it
part(value, which, names) -> part    // that part of `value`: plain data, compared by content; undefined when it has none
canonical(value) -> value            // optional: `value` with its generated parts neutral (ids in order, times and code null), still a value `describe` reads
canonicalPart(which, value) -> which // optional: `which` in the ids of `value`'s canonical form, for a part named by a generated id
idNames(value) -> Map                // optional (`highlights`): each generated page id as other values write it -> its canonical name
namesPages: true                     // optional (`analysis`): values name pages by id, so their canonical form takes `idNames`
named: true                          // optional: `part` is told in `names`, the `field-overlays` value of `value`'s state
// of = { type, params, outcome, views, before, after, found, arrays, genes }
//   type, params, outcome: the step's action, parameters and outcome as recorded
//   views: the `views` value the step ran with (undefined when not known)
//   before, after: this domain's value before and after the step (undefined when it did not change the domain)
//   found(domain): any domain as the step read it, else as it was before it changed it
//   arrays, genes: the stored arrays and the genes its parameters (and its action's `names`) name
// which: small plain JSON (its text is the key a comparison is kept by): {view: 1}, {result: '<id>'}
```

A step stays looked at for staleness while the part it made is the same in the value shown;
it is stale when the part it read is not, by the step that changed that part; a delete
applies it again for an input only when the part it read changed. An owner that gives none is
compared whole. `part` is given exactly when `partRead` or `partMade` is.

**Entry points:** `installStateDomains({state, viewer, sidebar, refreshUi,
cinematicCamera, figureExport, analysis, analysisArrived, getDockable,
openCells, sidebarLayout, computed, figurePage})` (`index.js`, returns the uninstaller; `computed`: the
page's computed data, `app/compute/computed-data.js`; `figurePage`: `app/figure-page/`); `stateFingerprint(domains)`, `captureEveryDomain(domains)`,
`fingerprintOf(values)`, `differingDomains(a, b)` (`fingerprint.js`). The
history (`app/history/history.js`), the session file and the agents' reads use
the owners through the registry (`getStateDomains()` in `app/actions/index.js`).

| Domain | Module | Value (plain data, typed arrays immutable) |
| --- | --- | --- |
| `cells` | `cells.js` | `{open: null or the subsample's specification, genes: null or the cells genes were asked to be read for}` |
| `computed` | `computed.js` | `{results: [{id, code, method, asked, recipe, elements: [{slot, key, modality, role, structure, digest, about}], summary}], inputs: {id: {method, recipe}}}` (`app/compute/computed-value.js`): the results of computations the dataset is shown with, in the order their keys joined, and the recipes of the results those were computed from that are mounted no more; `code`, every method behind a result's values with its version (`data/kept/result-code.js`); no array of values, nothing a machine decides |
| `mapping` | `mapping.js` | the canonical DataMapping, or null with no dataset |
| `expression` | `expression.js` | `{normalize, log1p, target}`: the expression values asked (Data mapping › Expression values) and the total normalizing scales to (`{rule: 'fixed', sum: 10000, cells: null}`, or a median `{rule: 'median', sum, cells}` frozen when taken); both switches false and the fixed target by default and in a session without it. A Compute step reads its `target` part only (`partRead`, `part`) |
| `field-overlays` | `field-overlays.js` | `{renamedFields, renamedCategories, deletedFields, userFields}`; user fields' codes and values as columns by original position, and which cells each category holds, by digest (`groups`). A step reads the fields it names and those a filter it took the visible cells by hides cells by, by their values and deletion, and of a field it reads some categories of (`among`) those alone (`partRead`, `part`) |
| `gene-sets` | `gene-sets.js` | `{sets: [{name, description, genes}]}` (the notebook's sets) |
| `views` | `views.js` | `{layout, focus, liveHidden, camerasLinked, views: [{embedding, followsDefault, centroids}]}`; the live view's `embedding` is null while it shows no layout, and the mapping's restore moves it. A step's read part is that the view it acted in is there (`viewShownRead`), not the view's entry |
| `active-field` | `active-field.js` | `{views: [field ref or null]}` |
| `filters` | `filters.js` | `{views: [[{field, off?, hidden?, limits?, missingHidden?, outlier?, outlierOff?, range?}]]}` (`limits`: filter by cell count) |
| `colors` | `colors.js` | `{views: [[{field, colors?, colormap?, range?, log?, rescale?, zeroGray?, smallOnTop?}]]}` |
| `visibility` | `visibility.js` | `{views: [Uint32Array of original positions hidden by hand]}` |
| `highlights` | `highlights.js` | `{active, pages: [{id, name, color, groups: [{id, type, label, enabled, cells, field?, category?, range?, known?}]}]}`; `known`: of a group that follows a gene, for how many open cells the gene was read when it was last brought up to date |
| `camera` | `camera.js` | `{views: [camera state]}` (navigation mode included) |
| `camera-path` | `camera-path.js` | the Camera Path's keyframes and playback settings, or null |
| `settings` | `settings.js` | `{controls: {id: record}, figureExport}` (the generic control inventory) |
| `analysis` | `analysis.js` | `{windows, docked}` (each analysis something was chosen or computed in, its settings, how it is shown, its result; windows in the order they opened) |
| `figure` | `figure.js` | `{width, letters, rows: [{height, panels: [{id, share, of, title, text, picture, drawn, reads, data}]}]}` (the figure page, sizes in mm; a panel's `picture` is the SVG it was drawn as, its bytes a typed array, `reads` and `data` what of the dataset it was drawn from) |
| `layout` | `layout.js` | `{theme, sections, panels: [{id, rect}], analysis: {row, folds: {mode: {more, groups}}, windows: [{rect, open, folds}], sizes}, sidebar}` (every panel's and analysis window's place, the open row of Analysis, what of the options forms is open, the sizes remembered per analysis, the sidebar shown or hidden as chosen and its width; not which is in front, nor the phone sheet open or closed: page chrome is no step) |

Each module's header gives its value in full.

**Invariants:**
- Every piece of state a person can change belongs to exactly one domain. The
  generic control inventory is split between domains by one map
  (`state-serializer/ui-controls.js` `controlDomainOf`): the theme and the
  accordion sections are `layout`'s, the centroid toggles `views'` (they show
  the focused view's own flags), every other control `settings'`. The
  inventory is every stable `input`, `select` and section; a button group is
  never in it.
- Page chrome is in no domain: the phone sheet open or
  closed (on the phone layout the sidebar's toggle, peek bar and H key open
  and close the sheet with no step, and `layout.sidebar.open` is the choice
  the sidebar's owner keeps, which the sheet does not change, so Undo inside
  the sheet never closes it), scroll and focus, which panel is in front, and
  input modes (the selection tool and Select mode, like a held Alt key).
- An analysis window is split between two domains, as every panel's content
  and place are: what it shows (its analysis, settings and result) is
  `analysis`'s, where it stands, its size and whether it is folded are
  `layout`'s (`layout.analysis.windows`, one place per window in window
  order), with the sizes remembered per analysis and what of its options form
  is open (`folds`, `analysis/options/form-folds.js`). So History settings ›
  "Panels and theme" covers every window's geometry and never an
  analysis. Opening, copying or closing a window touches both; moving,
  resizing or folding one, an expanded view's size, and opening or closing a
  row of the panel (`layout.analysis.row`) or an option group of a form
  touch `layout` only.
  `analysis` restores first (a window it must open again keeps the place the
  window at its position had, else opens where a new one would), then
  `layout` puts every window at its place.
- A read makes no state, and neither does looking. The `analysis` domain holds
  every mode of the panel something was chosen or computed in (one never made,
  or as it opened, is left out: `BaseAnalysisUI.isAsOpened`). The panel makes a
  mode on first use, so a read of a mode (`analysis.<mode>.get`,
  `analysis.result`, `analysis.cancel`, the run's estimate, the copy button's
  data check) goes through `ComparisonModule.readPanelUI`, which unmakes a mode
  it had to make; one analysis reading another's results uses
  `AnalysisUIManager.peekUI`, which never makes one. Otherwise a read would
  change the value with no step, and undo could not take it back.
- Values name things: a field by `{source, key}` with the key the dataset
  gave it (or `{source, user}` with a user field's id), so a rename changes
  `field-overlays` only; a category by its label; a view by its position
  (live first, then kept views in order), never a viewer id; cells by original
  position (`data/cell-identity.js`), so a value applies to whatever cells are
  open (cells not open are left out; columns give a newly open cell the missing
  marker).
- **Numbered groups.** Cluster 3 of a Leiden means nothing in another run, so what names a
  category of such a column says of which clusters it is: `of`, the digest of the column's
  values, on the field of a filter's, a colors' or a category highlight's reference and on a
  category's rename. `fields.js` `showsGroupsOf` is the one place that decides whether the
  clusters here are those; where they are not, the filter, the colors and the names are left
  out and said in one sentence (`left-out.js`), and a highlight keeps its cells and its label
  and names no category. Which columns are numbered their methods say (`groups` on a labeling,
  `app/compute/methods/define-method.js`); a category with a name of its own ("B cell") carries
  no `of` and applies by its name. No cluster is ever matched to another by the cells they share.
  An option of an analysis or of Compute that names clusters is held by the same function
  (`app/analysis/options/named-groups.js`): it is kept, shown as missing, and chosen again.
  So is a result: an analysis's by the digests of its provenance, Compute's by what it notes
  of the clusters it read (`app/compute/clusters-read.js`); both keep the names those had last.
- A value is never changed after capture: arrays the app replaces are taken by reference, the
  visibility mask, written in place, is copied, and capturing an unchanged domain again returns
  the same arrays (developer doc 29, `cellucid-python/docs/user_guide/web_app/p_developer_docs/29_action_layer_domains_and_history.md`,
  "The owner contract").
- A kept view's field objects are shallow copies of its source's
  (`managers/view-context-core.js` `_cloneFieldState`) and share the category
  list and its originals, the centroid tables and their records, category
  colors and visibility, codes and values. None of these is written in
  place: a change makes a new one (a rename, `renameCategory`; a relabel,
  `_syncCentroidCategoryLabels`), so restoring one view's fields never
  changes another's. A user field's copies share its one definition, which
  an edit replaces in the registry and in every copy at once.
- A value records only what differs from the dataset's opening state where opening fills
  defaults in lazily (filters, colors), so opening a field changes no value (developer doc 29,
  "Invariants").
- `restore(value)` puts the value back through the state methods the app's own
  controls use (never by dispatching actions), changes only what differs, and
  is idempotent: `restore(v)` then `capture()` gives `v` again. Per-view state
  of a view that is not focused is changed while that view is focused, and the
  focus is put back (`view-list.js` `inEachView`).
- An owner whose restore must keep something its old value named until the
  other domains are back gives `settle()`: `restore(value)` then only adds
  what `value` names, and `settle()` drops what the value put back does not
  name. The history settles the owners it restored once every domain of the
  pass is back (`app/actions/domains.js` `settle`, in domain order), so a
  domain restored later never names something already let go; between the
  two, `capture()` answers the value put back. `computed` has one: the arrays
  it presents are named by the data mapping, the views, the colorings and the
  filters as the file's own, so its restore mounts what the value names beside
  what was mounted (one mount) and its settle mounts the value's alone (a
  second), once those are back. Neither computes: a result this browser does
  not hold is presented all the same and made when its values are first read
  (`app/compute/computed-data.js`). `field-overlays` and `highlights` have one
  too: a value put back takes in the cells whose value of a gene is known since
  (`DataState.followCellsKnown`), by the number each cut and group holds
  (`known`). A settle answers false where it moved nothing.
- An owner whose value the page itself brings up to date gives
  `followed(a, b)`: whether `b` differs from `a` by that alone. The history makes
  no step of such a difference (`app/history/history.js` `healOutsideChange`).
- What names a computed array follows `computed` (`app/actions/domains.js`
  `DERIVED_DOMAINS`: `mapping`, `field-overlays`, `views`, `active-field`,
  `filters`, `colors`, `highlights`): an array that leaves, or that another result replaces under
  its key, takes with it what was held of it, and the history captures those
  domains with `computed` after an action, a restore and a settle, so the
  change is part of the step that caused it. The analyses follow the highlight
  pages, and the names given in `field-overlays`. A restore of the views moves the
  camera too (`movedByRestoreOf`): a view navigates as it last did at the
  dimension it comes to show.
- An owner whose value holds stored arrays a step can name gives
  `holds(value, {slot, key})` (`computed` does): a step whose parameters name
  an array the value shown holds reads the domain, whatever its action
  declares, and with `partRead` answering that array (`of.arrays`) it is out
  of date once another array is under the key, or none. Which parameters
  name an array is read from the action's parameter schema
  (`app/actions/param-names.js` `arraysNamed`); no action is listed for it.
- A user field whose categories a `field-overlays` restore changes (a view's
  copy, or the registry's template, which a view may show as itself: a
  category deleted into "Unassigned") drops what belonged to the categories it
  had and carries its colors and hidden categories by label (`adoptDefinition`).
- A restore checks the whole value before it changes anything (`field-overlays`
  prepares every changed user field's arrays and checks its codes first;
  `camera` checks every camera), and owners whose state another owner may
  refuse to take check what they put back (`cells`, `views`, `camera`: a part
  that did not come back is named in the failure, and the history puts back
  what was shown).
- Comparison lines (`describe(a, b, {liveHidden})`) name a view as the Compare
  views list numbers it (`app/actions/targets/views.js`, the one owner of view
  names): the history passes whether the live view is hidden at `b`.
- After a session file, saved state or starting view is loaded, the person is
  told once per field which categories it holds for cells that are not open (a
  text or boolean column on a subsample: `pending-categories.js`
  `heldCategoriesOf`, said by `app/session/session-serializer.js`).
- Restores run in domain order: `cells` first (reading other cells makes the
  dataset's state again, so the history captures every domain again after
  it), then `mapping` (the arrays everything is read against), `expression`
  (the values its genes are shown in, before any view reads one), `views` before
  every per-view domain (the views a value names exist). A per-view value whose view count does not fit the views shown is
  refused, naming both counts.
- Async restores load what they need first (a field's values or categories, a
  gene once the gene list is read, the analysis code), as choosing it does.

**Records of before.** A key added to a domain's record is an *added key*
(`record-keys.js`): written only when it differs from the value its absence
means, filled with that value when read, so a record that does not use it is
the record of before, byte for byte (no hash changes, no step; the samples'
starting views stay as published). Only a missing
required key or an unknown one is refused (a key a record no longer holds is
unknown). Every domain's records are declared once in
`records.js` (required, optional and added keys, and the shape of
each nested record), and `installStateDomains` reads every value a domain
restores or describes, and every value of another domain a restore reads beside its own,
through its declaration and writes what it captures as
before (`index.js` `readingRecords`); a record another module owns (the Camera
Path's own state; the settings, read one control at a time; the
data mapping; a camera state's parts; the analyses' windows and modes) is that
module's to read. Test: `tests/state-record-added-keys.test.mjs` (every
domain reads every sample's published starting view and the history goldens;
each starting view restores its camera path).

**Tests:** `tests/state-domains-contract.test.mjs` (every domain owned, value
shapes, cells, equality, describe lines, fingerprint), and
`tests/browser/state-domains-roundtrip.spec.mjs` (each domain changed through
the interface, captured, changed again, restored: value, visible state and
fingerprint back; across live and kept views, after a data-mapping change, on a
subsample); `tests/kept-view-category-ownership.test.mjs` and
`tests/browser/kept-view-category-ownership.spec.mjs` (category changes with a
kept view, undone and redone, step by step, in one jump and through a rollback).
