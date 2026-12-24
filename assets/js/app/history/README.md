# `app/history/`: the action history

**Owns:** the history's records (`model.js`: history, branch, group, step of each kind, squash,
note, turn, journal entry, with their exact fields, rules, constructors, validators and the names
rule; and the rules every apply and writer follows alike, each with examples the packages read back: a
category named by its label's text, the same numbers at any width, a highlight group's column
`cellucid_highlight__<page>__<group>` (`highlightColumn`); `historyModelDocument` is what `history_model.schema.json`, Python's and R's reading model, is
generated from), and the history's core:
- `tree.js`: a history held live (the model's records by id in Maps) with the indexes that keep
  reads and moves from growing with the history: each step's depth, so a common ancestor, "is A on
  B's path", a jump's path and redo cost the steps between, never the depth; walks are loops, never
  recursion. `valuesAt` is the plain reading (from the root) every other is checked against;
  `valuesFrom` moves values from one step to another through their common ancestor.
- `history.js`: the controller. The dispatcher's recorder (one step per action that changed
  something, its outcome kept summarized, a ladder's `rungs` each as an outcome is (`summarizeOutcome`), on the branch the head is on, as the `Step` record of `model.js` says; coalescing only into the step just recorded;
  a domain that follows another, `DERIVED_DOMAINS`, captured with it; an observed change read as
  its effects settle when another change of its domains followed it, else at its turn; an action
  is recorded after every change observed before it on what its step takes from the state, a
  person's change still waiting for the work it set off included (`observedRecorded(domains)`:
  what it touches and what follows that, and the inputs it reads now; its plan waits on its
  inputs; a move on every one), and a change observed while it captures makes it capture again;
  the dispatch's signal ends that wait), moves
  (undo, redo, jump, switch), the recording switch and the detail switches, replays (a squashed
  step or an outside change puts its values back on its own dataset; a parameter naming a step
  names the step the replay made of it), load and import. **Every move and every journaled edit
  runs alone** (`exclusive`: actions wait at the gate, the actions and observed changes under way
  finish first, a change observed meanwhile is recorded after it against what is shown then); the
  inner operations (`jumpNow`, `journaled`, `removeSteps`, …) refuse to run outside one. The pool
  keeps only what something refers to: a capture nothing took is released once nothing shows it
  and no work under way holds it (work holds each value it captures from the moment it is taken until
  what is shown or its step names it: `workCaptures`, `heldByWork`; a value a record names, a load's
  included, is never a capture's), and a gesture merged into one step keeps one value (`value-pool.js`
  `release`, `hold`). Verify
  and a delete compare values in their owners' canonical form (`canonical`: generated ids renamed,
  times dropped). A step of a Verify that could not run (`replaySteps` `failures`: anything but a
  refusal, a field that could not be read) gives no verdict, and whatever happens the state shown
  comes back before the scratch history goes; if it cannot, that history stays in use and says so,
  so what is shown and the history in use always agree. `api.active` is the live history,
  read-only for every reader. **An action that prepares** (`prepares`, `app/actions/dispatcher.js`)
  is recorded in two parts: at its plan the recorder takes a reading (`recorder.reading`: the hash
  of each declared input as shown then, narrowed to those the plan read, and the time; an agent's
  turn the person left is refused there); when its result lands, `recorder.before` is given the
  reading, so the step at the head as it is then holds the inputs it was planned on.
  `recorder.release` closes a reading; until then its values stay in the pool, held one by one
  with those of an action being recorded (`heldByWork`), never by holding the pool. **A chain** of
  required actions (`meta.chain`) is a step an action: consecutive ones on one branch by the
  person are put in one group named by the action that required them (`chainStep`), and each
  required step's sentence says what it was for. After every pass that puts domains back (`putBack`),
  the owners restored are settled (`domains.settle`), after a failed pass too, and the domains
  that follow a settled one are captured again (what an owner dropped at its settle may have been
  named by a domain the pass did not put back). After a failure each domain is captured as its turn
  to be put back comes (`afterFailure`), since a domain restored before the failure may have moved
  others. A step records, beside the inputs its action declares, each
  domain whose value shown holds a stored array the step names (the owner's `holds`; `parts.js`
  `arraysOfStep`: `actions/param-names.js` `arraysNamed` resolved in the inputs the step read, else in
  the values it changed as they were before it, the one rule every later comparison asks again from
  the record). `load` (a history in place of the one shown) ends the work planned in
  the history it replaces as its histories are replaced (`dispatcher.closePlanned`): a result planned
  there never lands as a step of the loaded one.
- `actions.js`: the history's own catalog actions (every `history.*` but methods, pseudocode,
  share, save and the saved-states list, which `persistence-actions.js` provides), each resolving its names and answering its
  result schema, and the estimates of the long ones; `delete-restore.js`: deleting steps (only the
  steps whose touched domains, or the part of an input they read but for generated ids, changed are
  applied again; a step's inputs are the ones it recorded, what its action's `reading` or plan took,
  each compared by the part its owner names in the names of each state; one that would need another
  action first, or that a file recorded with an action this catalogue cannot replay, is kept, flagged)
  and restoring from Recently deleted (a branch made main again is shown again when it was
  archived since). Both take the history's context (`h`: its operations, and
  getters and setters of what it holds), never the page.
- `branches.js`: names (unique by key, refused like ids), where a new step goes (a new branch when
  the head is not its branch's tip, the branch is locked, or "Branch here" is pending; an agent's
  is named after it), and the structural edits as pure changes: delete a branch (its own steps
  after the last fork go; the shared ones join the oldest branch forking there, and a turn that
  went on across the join is put in one group, `groupTurnAcrossJoin`), take steps out,
  squash a run (the squashed step keeps the run's last id; notes and bookmarks carried), groups.
- `journal.js`: every structural edit as the exact records it replaced and made (group edits as
  memberships); a restore puts them back exactly, as an entry of its own (tried on the records and
  checked whole, rolled back when the result would not be a valid history; a step added below one
  since or a move since keeps it exact), or the history restores as new objects (steps, a squash's
  run in full, applied again by name as branches, each line on its restored parent, journaled
  itself) when later edits changed what the entry made; undoing a rename whose old name was taken
  since is refused with the name to use instead; emptying drops the patches.
- `turns.js`: turn records (agent, model, conversation, message, label, branch), the branch binding
  (`moved`), and what undoing a turn would do (`turnUndoPlan`: back to before it, or only its own
  steps when others interleaved).
- `provenance.js`: what a step read (`Step.reads`: its result inputs, the catalog's `reads`, those a
  step took where its action says so: `reading`, or a prepared action's plan), and
  which steps of any action are stale at the head, with their cause. The state its parameters'
  names resolve in is the action's `context`, never recorded, so a rename or a focus change never
  marks a step stale. A prepared step read its inputs before it landed: one changed in between is
  stale from the step that changed it ("… while this was computed"), looked for before the step;
  where it read them is `stepRead` (`Step.readAt`, the last step before it whose state held all of
  them), and `model.js` `asComputed(path)` is the order of the work by it, asked by everyone who
  describes or repeats a path (`exports/step-text.js` `branchPath`, a replay, Verify, a branch without a step);
  an input a step itself changed is compared with the value it landed on and, from the value it
  left, with the head. Every comparison is of the part the domain's owner names for the step
  (`parts.js`: `partRead`, `partMade`, `part` of the owner contract; kept by the two hashes and
  the part's key): a step stays looked at while the part it made is in the value shown, is stale
  when the part it read changed, and its cause is the step since which that part has differed.
  A part an owner tells in the names of its state (`named`: the filters' categories, by what no
  rename changes) is compared with the `field-overlays` value beside each value, and its cause is
  looked for among the steps that changed either.
  `delete-restore.js` asks the same of an input before it applies a step again, and the branch
  delete's dry run counts a step that made a part as a result. A session file carries this reading
  (`staleSteps`, the model's `StaleStep`: each step stale at its history's head in the file, each input
  with its cause and sentence), written by the `staleAt` of `history.readWhole()` at the head the file shows, for readers
  that cannot compare by part (Python and R take it as it is); this app derives it again from the
  steps it loads. `staleOfRecords` (over `staleAmong`) reads it the same way for a writer that holds a history as records
  (a saved state written as a file).
- `search.js`: steps by words and filters (`stepMatches`, the one rule `history.search` and the
  State panel's search box apply). `describe.js`: `history.summary`, the paged
  `history.get`, `history.step`, and the history as an agent under names and
  summaries only reads it (`historyAsSent`: each step as the data guard lets
  it out).
- `names-held.js`: what the names a history uses are called in an object that earlier applies
  renamed columns and categories of: which time of the object the history speaks of (`readNames`,
  over the names of every time, `namesOverTime`), and what a step's renames leave (`planNames`).
  The one rule of the copy planner, the replay, and Python's and R's applies.
- `replay.js`: a saved history's plan (a branch, main by default), the name mapping
  (`mapParams`, by the parameter schema: fields, genes, categories; `mappingWith`, the names a
  report's "Use instead" chose added from the recorded ones), the report in words. Groups a step
  names without their field go with the field the step says they are of (`withFieldOfGroups`). A step that
  makes stored arrays names them in its outcome (`arraysOfOutcome`, a ladder's arrays rung after rung, `compute/computed-value.js` `arraysMadeBy`); where a replay makes them
  under other keys, its later steps name those (`mappingWithArrays`: pairs `{slot, from, to}` in
  the mapping the replay applies, worked out again by every replay and kept by none; a
  modality's arrays are paired by slot and modality, as a later step names them:
  `obs/rna:total_counts`, `rna:var/highly_variable`). On a dataset that holds the names of an
  earlier apply, the recorded names find what they called (`mappingOverRenames`, by the rule of
  `names-held.js`), and a step that renames moves the mapping on for the steps after it
  (`mappingAfter`). One cell a step names by its position beside
  its category (`x-cell`: a root) is left out on another dataset (`withoutCellsElsewhere`), the
  step applied from the category's earliest cell, and the report's entry says so (`note`); one
  named by its obs name is kept where an open cell there has that name (`cellsNamed`, the history's
  option), else left out the same way. A step that names a category by a number alone, as clusters
  are called, applies to the category of that number there, and its `note` says to check it
  (`numberedCategoriesNote`).

Beside the core: the content-addressed pool of domain values (`value-pool.js`: SHA-256 of the
canonical text, written in one synchronous pass after the arrays' digests; its byte count is a
counter kept as values come and go; `bytesAdded` attributes it, on demand, to the parts
`history.memoryParts()` names: "Highlights at step 31: 8 MB"). **The pool keeps every typed array
once, by digest, in memory or in the browser's storage** (its second tier). An array a value or a
step's parameters holds is the pool's; a step's record names its parameters' arrays by digest
(`{"$array": "<digest>"}`: `keepParams` at recording, `fillParams` where an action runs from a
step: a replay, Run again, a delete's re-apply, `history.paramsOf`). What shown state uses (what
is shown, the head's values, a paused draft in use, work under way, a capture no record took yet,
whatever is loaded) stays in memory; of the rest the pool keeps its budget's worth
(`data/memory-budget.js`, the share `history`) and moves the least recently used to storage: the
saved states' own store of arrays (`autosave.js` `poolStorage`, `autosave-store.js` store `held`,
one holder a pool and an array, the pool alive while its page holds its Web Lock), one array a
transaction, dropped from memory only once that transaction has committed. A value with an array
out is kept as its **shape** (the value with each array named by digest, `shapeOf`): `pool.get`
refuses it, `pool.load(hashes)` reads its arrays back (each checked against its digest) and holds
them until released, and `pool.shape(hash)` is what every comparison reads (staleness by part, a
delete's changed inputs, Verify's canonical hashes, a label's views), so none waits for storage.
`history.valueAt` is the value whole (a promise), `history.shapeAt` and `shownShape` its structure
at once, `history.stepAgain(meta)` the recorded step a dispatch applies again, with the structure of
what it left (an action reads its own record there), `history.readWhole()` the whole history in
memory for a writer (a session file, a named save): what it returns is all of the moment of the
call, so a change made while the save is written is not in it, and counts as unsaved
(`history.savePoint`, `DatasetHistories.markSaved`). Storage that is missing (no IndexedDB, no Web
Locks), full or failing leaves arrays in memory, counted; an array storage lost refuses the move
that needs it, in words, and what is shown
stays. Also beside the core: a value as a JSON skeleton plus the typed arrays it names
(`value-parts.js`: what the session file and the autosave store; `step-records.js`: which values a
step names, every step of a history, a step and a journal entry as stored), the dataset's history from its
opening to its replacement (`dataset-history.js`), the history kept in this browser and the saved
states (`autosave.js` over `autosave-store.js`, IndexedDB `cellucid-history`), the heavy-feature
settings (`history-settings.js`), the page's current history (`current.js`), the history in
words (`exports/`: pseudocode, methods paragraph, printable report), and "Save AnnData with this
state…" (`anndata-copy-save.js`, the action `history.anndata.save`: the state shown applied to a
new `.zarr.zip` of the dataset by the apply plan Python and R follow, `exports/anndata-copy.js`;
a new file from the save dialog, or a spool downloaded whole; aborted, never closed, and the
spool removed on a failure or a cancel; or, with `in_place`, the state added to the Zarr folder
the dataset was opened from: it asks where (a person), plans the copy or the save into the
folder, asks what a save into the folder does (`writes-dataset` for an agent) and the browser's
leave to write; the plan's in-place mode replaces or removes only what an earlier save into the
folder wrote, both marks naming it, and leaves to a copy what only a copy does).

**The model** (`model.js`), what the core, the persistence and the panel build on, each record
checked whole by its validator:
- **Steps of four kinds** (`Step.kind`): the `root`; an `action`, which records the version of its
  parameters (`Step.v`, the definition's `version`: a step of another version is shown and never
  applied again, `stepOfAnotherVersion` in `app/actions/catalog.js`; a step naming cells by position
  replays only where the cells are the same, `replay.js` `namesCells`, `session/same-cells.js`, while
  one naming one cell beside its category replays anywhere without the cell, `withoutCellsElsewhere`); a change made `outside` an action; and a `squashed`
  step, which has no action and says what it stands for (`Step.squashed`, a `Squash`:
  `{cause, count, by, carried}`, label from `squashedLabel`). Squashing (`history.squash`), clearing
  the history keeping the state (`history.clear`, branch `FRESH_START_BRANCH_NAME`), resuming after a
  pause and sharing a state only (`scope.content: 'state'`) all make this one record.
- **Squashing steps in the middle of a branch** (cause `steps`): the squashed step takes the id of
  the range's last step, the one documented exception to ids never being reused, so a step or a
  branch after the range keeps its parent and no other branch is rewritten (a range with a fork
  anywhere but at its last step is refused, `forksInside`). It stays inside one group (and keeps
  it) or covers whole groups (which go with it, `cutsGroup`); the notes and bookmarks of the steps
  it replaces move to it (`carried`), never refused; and its `count` adds up theirs (a squashed one
  counts its own). Its journal entry is held to all of it (`checkSquashEntry`).
- **Groups** (`Group`, ids `g<n>`, counter `nextGroup`): a named run of consecutive steps of one
  branch. The step names its group (`Step.group`) and the group lists no step, so a group costs the
  same whatever it spans and a deleted step leaves it consistent; it holds whole turns and no
  group. One of the steps one press did (`asOne`) is undone and redone whole (`tree.js`
  `undoTarget`, `redoTarget`); a step added to it by hand makes it a person's, gone through step by step. Turns, replays and auto-folded runs stay display groups, not records; the person's own
  chain of required actions is a record, made as its steps are recorded (`history.js`).
- **The recording switch** (`History.paused`: null while recording, else `{at, by, draft}`): who
  paused it and who acted meanwhile, and the draft of what differs from the head as value hashes,
  so the autosave keeps the work of a paused period across a crash (its values count as
  referenced: never pruned). Pausing records nothing; resuming (or a move, a save, a share while
  paused) adds one squashed step (`cause: 'paused'`) for what differs; a file keeps `draft: null`.
  The detail switches of History settings (camera, layout) are a preference of this browser, never
  in the model.
- **No stored pictures**: no step, scope or saved history holds one; the report draws them from
  the live view (`history-settings.js` `reportPictures`), an agent reads `view.picture`. A
  conversation keeps the pictures its agent showed as figures, each as its recipe; only a shared
  session file carries their images, beside its conversations (`app/session/README.md`, "Figures'
  pictures"), and those a file brings are held in memory, never kept.
- **Scope** of a file (`Scope.content`: `history`, `state`, `steps`; `results`: `include`,
  `recompute`) and what it leaves out are checked against what the file holds (`validateSession`).
- The journal's ops are the history actions' types without `history.` (`JOURNAL_OPS`), and `load`,
  a history loaded beside the others from a file (no change of its own; undoing it removes the
  history to Recently deleted, `removeHistory`, the one way a history goes); a patch
  holds the exact steps, branches, groups and turns an edit replaced or made, and a group edit only
  which steps each group held (`memberships: [{group, from, to}]`), never its steps.

**Invariants:**
- A load (`load`, `importHistories`: Continue, a saved state, a session file) restores part by
  part: a domain whose owner refuses its value keeps what is shown and is returned in
  `unrestored`; a history whose records this version cannot read is left out (the one shown: its
  head kept as a new history with its conversations); the domains left as shown become one step,
  "Not restored from the saved state: …" (`unrestoredLabel`), so the head and what is shown agree.
  A session file's stamps (`importHistories`' `stamps`) say which of its steps were recorded with an
  action this catalogue cannot replay as recorded (`session/app-stamp.js` `foreignActions`): they are
  shown and restore their values, the import counts them (`foreign`), and a replay or a delete's
  re-apply flags each with that sentence instead of dispatching it (kept for this page: after a
  reload, the catalogue still names a type it lacks and a newer version, and a parameter check
  refuses another shape). Only a broken structure, a cancellation or a replaced dataset ends a load whole. A move
  (undo, jump) stays whole: one refusal puts back what was shown.
- Staleness (`provenance.js`) names each changed input with its own cause, and compares an input
  held per view at the view the step acted in (the part its owner names, `parts.js`). A step that changed
  some views of several, not all, keeps them (`Step.views`): its row shows them beside its label, its
  sentence names them (`stepSentence`), and a stale reason quotes the label with them.
- The value of a domain at a step is read from the path root → step (`valuesAt`); showing a step
  restores only the domains whose value differs.
- A step is never dropped: one that no longer applies is kept with `status: 'unapplicable'` and
  the reason.
- A replay (`history.replay`, "run my workflow on my next sample") starts a new history on the state
  shown whose start names where its steps come from (`start.kind 'replay'`, a `Link`; its report
  and name mapping kept), and dispatches each step again by name (origin `replay`, the step it
  replays in `replayOf`) while the person's actions wait at the gate. A step that does not apply
  here changes nothing and is kept, flagged with the reason, and so is the run of an analysis whose
  settings it was to set (`replay.js` `unsetFor`); the source's domain values are never
  put back, but for a squashed step's on its own dataset. What each kind of step does and the report's shape: developer doc 29, "Replay on
  another dataset"
  (`cellucid-python/docs/user_guide/web_app/p_developer_docs/29_action_layer_domains_and_history.md`).
- Paused (`History.paused`): changes apply and make no step; the draft of what differs from the
  head is kept on the history (`recording` events when it changes); resuming, a move (the person's
  choice: keep, the default, or discard) and Save, Share or a load (`settlePaused`) make it one
  squashed step. A domain History settings switched off is not recorded, not moved by the history
  and still captured in the steps made meanwhile.
- Deleting a step applies again only the steps below it whose action writes or reads a domain whose
  value changed there, each on its new parent's values (an outside change loses the domains the
  deleted step changed); Cancel puts everything back exactly.
- A jump holds the dispatcher's gate and waits for running actions; changes a restore causes are
  not steps. A history retired (its dataset replaced) puts nothing more back.
- What a restore leaves out because its clusters came out different here
  (`app/state/domains/left-out.js`) is a step of a load, so what is saved next is what is shown;
  an Undo or a jump says it once and records nothing, or there would be nothing to redo. Names left
  out as the clusters are first computed are a step with the same words.
- A change made outside an action is kept as its own step ("Changed outside the history") and
  warned about; tests treat it as a failure. Before a dataset's first history starts (its
  starting view is put back with `showValues`), actions are applied and not recorded.
- A load is all or nothing: the active head is shown as soon as its values are read, the rest is
  read once it is back or as soon as it asks for heavy work (a result made again from its recipe),
  and the histories, their conversations and the file's pictures are shown, checked whole, before
  that work starts (`loading`, then `loaded` once the head is back); any failure (or Cancel) puts
  back what was shown and keeps the histories there were.
- Hashing uses `utils/sha256.js`, so the history works outside a secure context too.
- The autosave writes every change within a task of it, only what changed (the steps, turns,
  journal entries and messages an event names, the history's own record), each value once by hash,
  each sub-value once by name (parts) and each array once by digest (cell sets in the cell-set
  encoding), in one IndexedDB transaction. A history is kept once it holds anything of the person's
  (a step, a conversation, a note, a paused draft). One page writes a saved state (a Web Lock, and
  the store's writer check): a second tab continuing it opens a copy. A write that fails anywhere
  after it took the changes (its records read, the transaction) is followed by a whole one, so no
  change it took is lost; a full storage pauses it and says so once, and any removal of
  saved states, in any tab, resumes it; a write that fails for another reason is said once, and the
  next change writes everything again. No write waits for a read of the dataset: it goes with the
  dataset part and the fields known, and the saved state's record is written again once they are read.
  `notKeeping` says why nothing is being kept, for `DatasetHistories.unkept()`.
- A saved state removed for good while a page writes it is offered nowhere from then on and goes when
  that page lets it go (`removeSavedStates` with `whenFree`, over `data/kept/room.js`). The page goes
  on in a new history from what is shown (`startAgain`), a saved state of its own; the one removed
  stays in its Recently deleted, unwritten, and is written again whole only when it is restored.
- The pool's typed arrays that shown state uses are part of the working set
  (`data/memory-budget.js`, part `history`); the others are a holder of the share `history`, in
  memory to its budget and in storage beyond it. Nothing leaves memory before its write is
  confirmed, and a removal of saved states, in any tab, never takes an array an open page's pool
  holds (`autosave-store.js` `planCollect`); a page that is gone is found by its Web Lock and its
  holders collected (`deadPools`).
- A continued saved state reads only what its head shows: its other values and its steps'
  parameters come as shapes, their arrays held where they are and checked when first read.

**Tests:** `tests/history-anndata-copy.test.mjs` (the apply plan against the golden's), `tests/history-anndata-copy-save.test.mjs` (where the bytes go), `tests/history-v2-core.test.mjs`, `tests/history-tree-properties-*.test.mjs` (2,100
seeded random operation sequences in six shards, `history-tree-properties.mjs`: every invariant
after each operation, older restores, interleaved turns, two writers at once, loads beside, each
step's before-values its parent's, no loose value in the pool), `tests/history-pool-storage.test.mjs` (the
pool's two tiers: confirmation before a drop, refused writes, lost storage, two pages over one store,
and a long day of edits, moves, a delete, Verify and a reload within the budget),
`tests/browser/history-pool-storage.spec.mjs`, regressions by area
(`tests/history-v2-concurrency`, `-restore`, `-turns`, `-paused`, `-replay-steps`, `-pool`,
`-canonical`, `-derived-domains`, `-stale` `.test.mjs`, over `tests/history-fake-page.mjs`),
`tests/session-selection-tool-contract.test.mjs` (page chrome), `tests/history-catalog-contract.test.mjs`,
`tests/history-hunt-regressions.test.mjs`, `tests/history-model-contract.test.mjs`, `tests/history-model-schema.test.mjs`,
`tests/history-golden-fixture.test.mjs`, `tests/action-versions-contract.test.mjs`, `tests/action-history-core.test.mjs`, `tests/session-history-file.test.mjs`,
`tests/history-autosave.test.mjs`, `tests/session-serializer-contract.test.mjs`,
`tests/history-exports.test.mjs`, `tests/history-replay-other-dataset.test.mjs`,
`tests/browser/history-replay-other-dataset.spec.mjs`.
