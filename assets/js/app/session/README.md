# `app/session/`: session files (the history in one file)

**Owns:** the `.cellucid-session` file of the open dataset (format 5): saving its history, loading
one back into the history, and putting a dataset's published starting view back
(`session-serializer.js` holds the `SessionSerializer` class, `index.js` its factory `createSessionSerializer`); the format itself (`history-file.js`:
manifest, chunks, verification), its framing (`bundle/`) and codecs (`codecs/`: gzip, cell sets,
varints); starting views (`published-default.js`, `catalog-default-session.js`); what a session
says about its dataset (`session-context.js`: the dataset fingerprint, the fields its state uses, less what the session carries: `collectRequiredFields(state, computed)` leaves out a column a computation made and a column of an `obsm` element a computation made; what the dataset holds of them, its categories by digest, which an autosave keeps so Continue can tell other data under the same id: `describeRequiredFields`, `describeRequiredFieldChanges`),
where the dataset opens from (`dataset-source-record.js`), the cells and genes it was saved on
(`cell-subset-record.js`), whether the cells here are those a header was saved on (`same-cells.js`: the one rule a load, a replay and the saved states share), what wrote the file (`app-stamp.js`: the Cellucid version, the catalog's
digest, each action's parameter shape), a session behind a link, read as somebody else's file
(`linked-session.js`), the closed-schema assertions every owner validates with
(`schema-contract.js`); the analysis results a shared file left out, run again once it is
open (`recompute-results.js`); what a reading of the same dataset with other cells keeps
(`view-carry.js`, every state domain but the cells, through the domains' owners); and the
pictures of the chat's figures a file carries (`session-figures.js`: given by the chat when a file
is written, held in memory once a file brings them).

**Entry points:** `createSessionSerializer({state, dataSourceManager, getHistory, dispatcher,
onLoaded})` (`index.js`): `createSessionBundle`, `restoreFromBlob`,
`loadSessionFromFile`, `loadSavedHistory` (a saved state of the autosave),
`restorePublishedDefaultState`, `readSessionDataset`, `pickSessionFile`, `openSessionFile` (a
session file as a saved history to replay, `app/history/replay.js`); `writeHistoryFile`, `openHistoryFile`,
`readHistoryFileManifest` (`history-file.js`); a person's own library files, found in
a history, carried, kept and referred to (`own-files.js`); `writeStartingView`, `trimToPublishedDefault`,
`assertPublishedDefaultProfile`, `rebindPublishedDefaultFingerprint` (`published-default.js`,
also what `cellucid-datasets` publishes starting views with).

## The file

Only one current state document is accepted: session format 5, whose version is part of the file
signature (`CELLUCID_SESSION/5\n`, `bundle/format.js`). A session of another format version is
refused naming it (`otherSessionFormatMessage()`); a library file of My datasets
(`CELLUCID_LIBRARY/2\n`, the same framing: `app/library/library-file.js`) with
`LIBRARY_FILE_NOT_A_SESSION_MESSAGE`, which says where it is imported; any other file with
`NOT_A_SESSION_FILE_MESSAGE`. The framing is one for both kinds: `writeBundle` and `readBundle`
take the file kind's `signature` (`SESSION_SIGNATURE` by default). Sessions are **untrusted input**: exact manifests, bounds, an exact
single-member gzip envelope (trailer size checked before one paced native inflate), every array
checked against its digest and every value against its hash. A file that breaks the format is
refused as damaged (`markDamaged`, `utils/errors.js`) with a `code` naming the one rule it
breaks; cellucid-python and cellucid-r refuse it by the same code, and
`tests/fixtures/session-refusal-conformance.json` (a shared file) holds damaged files, each with
the code every reader refuses it by.

A file holds the dataset's **histories** (each a tree of steps), every value of their
pool the steps refer to (a state domain's value at a step, by its content hash:
`app/history/value-pool.js`; what each domain's value is: `app/state/domains/README.md`), and,
only when the person chose to include them, the conversations kept with a history. A session file
holds domain values as they are, with no encoder of its own per feature: a value is a JSON
skeleton plus the typed arrays it names (`app/history/value-parts.js`).

| Chunk id | Kind | Priority | Contains |
|---|---|---|---|
| `steps/<n>/<k>` | `steps` | eager | a run of the n-th history's steps, in id order (`Step` records, below): its kind, action, parameters (by name; cells by original position) and their version, who took it, the branch it was made on, label, pseudocode, the hash of each touched domain's value before and after and of each input it read, status, what a squashed step stands for, notes, bookmark, group |
| `parts/<priority>/<k>` | `parts` | eager for what the head's values name, else lazy | `{<name>: <skeleton>}`: sub-values stored once (below) |
| `array/<digest>` | `array` | eager for what the head's values name, else lazy | one typed array, once whatever number of values hold it: `raw`, or `cell-set` (a strictly increasing Uint32Array as a uvarint bound, then the smallest of the cell-set encodings, `codecs/cell-set.js`) |
| `values/<priority>/<k>` | `values` | eager: the values the active head shows; lazy: every other value a step or a journal patch refers to | `{<hash>: <skeleton>}` |
| `journal/<n>` | `journal` | lazy | the n-th history's journal (`JournalEntry` records: Recently deleted and changed), written only when included |
| `chat/<n>/<m>` | `chat` | lazy | one conversation of the n-th history, written only when included |
| `figure/<n>/<m>/<figure>` | `figure` | lazy | the picture of one figure of that conversation, the encoded image's bytes (`FIGURE_IMAGE_TYPES`: `image/jpeg`), written with the conversations (below) |

**Computed results.** `manifest.computed` is there when the file names a computed result (a file
without it names none: every file written before computed results existed, and every file of a
history nothing was computed in, byte for byte as before; readers take it through `computedOf`), and
`scope.intermediates` when the intermediates are included (left out: computed again). It is `{results, scopes}` (`history-file.js`
`namedComputed`, checked by `history/model.js` `validateCarried`): every result a `computed` value
of the file mounts, once by each code its values are of, sorted by id then code, each
`{id, code, scope, elements}`: `code` the code behind its values (`data/kept/result-code.js`: every
method behind them with its fingerprint; '' for an array a notebook pushed), so what an earlier
version of a method made is known as that wherever the file is opened; and the elements it presents
(`{slot, key, modality, role, literals, arrays}`), and each scope's cells by its digest. A result
whose values travel has `literals` (the JSON of each element: a column's categories, a shape, an
`uns` record) and `arrays` (part name → the digest of an ordinary `array` chunk, stored once
whatever holds it) for every element, and its `scope` names an entry of `scopes` when it was
computed on some of the cells (a `cell-set` array chunk, always eager: a result cannot be placed
without it); the arrays are eager when the head mounts the result, else lazy. A result that travels
as its recipe has `literals` and `arrays` null on every element: the recipe itself is in the
`computed` value, as for any result. Which travel with values is the scope's: an element of role
`final` makes its result follow `results`, a result of intermediates only follows
`intermediates`, an array a notebook pushed (method `pushed`) always carries its values (nothing
computes it again), and a result this browser does not hold travels as its recipe whatever is chosen
(`share-scope.js` `carriedComputed`: a save never computes). The values are read from the open
dataset's computed store by the code the state names (else by what is kept of the result, whose code
the file then says) and put into the receiver's, by that code, before a state that mounts them is shown
(`session-serializer.js` `computedSource`, `keepCarried`: the scope's cells are verified against
the dataset's, a result's id against its recipe's). The dataset check does not ask the dataset for
a key the file's own results present (`verifySessionFingerprint`'s `computed`), and `requires`
leaves out the obs columns they present.

**A person's own library files.** A step that read a library file (gene sets, networks, interactions, cell type models) names it: an entry of
the library (`data/library/`) by its id, version and digest, a person's own by its name and digest.
The first can be downloaded again and is never carried; the content of the second goes with the file.
`manifest.library` is there when the file carries one: `{sha256, kind, file, array}`, sorted by digest,
`array` an ordinary lazy `array` chunk (a `Uint8Array`) whose digest holds the file's own. `own-files.js`
finds them (`ownLibraryNamed`: in the parameters and outcomes of the steps and in the `analysis` and
`computed` values, a history of steps only included, as its replay needs them), reads their content
(`carriedLibrary`: one no longer in this browser goes by its name) and keeps those a file brings
(`keepCarriedLibrary`) as its lazy chunks are read: before the step it shows is put back where that step
mounts a result made with one whose values the file leaves out (`shownNeedsLibrary`), else after it.
`scope.library` is `include`, not written, or `leave-out` when the person left
them out: the steps then name them and nothing more. While the open history or a saved state names
one, making room does not remove it (`createOwnFileRefs`).

**Order.** Every eager chunk comes before any lazy one, and within each priority the kinds come in
the order of the table (`steps`, `parts`, `array`, `values`, `journal`, `chat`, `figure`). A file of steps only
holds no `values` chunk; any other holds at least one eager one.

**Bounded pieces.** `steps`, `parts` and `values` chunks are JSON cut where their text passes 16 MiB
(`CHUNK_TEXT_CHARS`, `history-file.js`): one list or map in several chunks, read back as one. No
single string nears the page's longest (2^29 − 24 characters in V8: one JSON string of every lazy
value of a long history passes it; measured: 33_decisions_actions_domains_and_history.md), and a
reader inflates one piece at a time. A skeleton longer than
a piece is a chunk of its own.

**Compression, per chunk by measured gain.** Each chunk is stored gzip'd (`codec: 'gzip'`) when
that saves at least a sixteenth of its bytes, else as it is (`codec: 'none'`, `storedBytes` equal
to `uncompressedBytes`). Skeletons shrink several-fold; float arrays and cell-set bytes barely (measured:
33_decisions_actions_domains_and_history.md), and are then read without inflating.

**Skeletons** (`app/history/value-parts.js`): a value as JSON with every typed array as
`{"$array": <digest>}` (`<type>:<length>:<sha256 of its bytes>`), every number JSON cannot hold as
`{"$number": "NaN"|"Infinity"|"-Infinity"|"-0"}`, and every object or list whose skeleton text is
at least 512 characters (`PART_MIN_CHARS`) as `{"$part": <name>}`, its skeleton stored once in a
`parts` chunk under the SHA-256 of its text (bottom-up: a part names the parts inside it). Values
that share a sub-value (the gene names of every analysis result, a user field in each later
field-overlays value, a highlight group) store it once. A part is storage only: a value is checked
against its own hash once joined, a part's name is never trusted, a part that names itself
(through others) is refused, and so is a value whose text would pass 2^29 − 24 characters
(`MAX_VALUE_TEXT`) before it is expanded. A step's `params` and `outcome` are skeletons too; a
step whose parameters name an array or a part only the lazy chunks hold is read with them still a
skeleton and given joined by `readRest` (`params`).

No chunk holds a picture of a step: a picture is drawn from the live view when
someone asks for one (the printable report, an agent's `view.picture`) and never kept.

**Figures' pictures.** A conversation keeps the pictures its agent showed as figures, each as its
recipe (`agent/chat/figures.js`: the read that drew it and the state it showed, in the transcript's
`figures`). A file that holds conversations carries beside them the picture of each figure the page
can give without showing another step (`session-figures.js` `figurePicturesOf`, provided by the
chat): the one it holds, or one drawn again while the figure is live; any other travels as its
recipe alone. A picture is one `figure` chunk (keys `history`, `conversation`, `figure`,
`mimeType`), a JPEG at quality 0.85 on the colour it stood on (`agent/chat/figure-image.js`
`encodeFigure`: every engine encodes it; its bytes differ by engine, as a picture is not a result).
Its conversation is a `chat` chunk of the file (of that history), the figure is one of its
transcript's `figures`, each once, and its bytes start as its type's do; else the file is refused,
in the web app, Python and R alike. A file's pictures are held in memory for the history it was
opened into (`keepReceivedFigures`), shown on a card the recipient cannot draw again, never stored:
a reload keeps the conversations and not their pictures. Nothing caps them: the share dialog says
their count and size. A `results: 'recompute'` share or one of intermediates does not touch them:
a picture is what its author saw.

The manifest also carries the dataset fingerprint (below), where the dataset opens from
(`source`; null when the share keeps the dataset's name only), the cells and genes it was saved on
(`cells`, `genes`), a digest of what those cells carried in each observation field the shown state
rests on (`fieldValues`: `{key, kind, digest}`, `data/field-digest.js`, summed in the reader worker; there when there is one, never in
a share of the steps only or a starting view; compared once a load has put everything back, `describeOtherValues`),
the dataset's citation (`citation`, `citationText`'s one line; there when the dataset names one,
never in a share by the dataset's name only or a starting view; Python and R quote it in the methods
paragraph they write from the file),
`requires` (every dataset observation field and gene the shown state uses, read
from the filters, colors and active-field values and the highlight groups' fields, checked before
anything is put back), what wrote it (`app`: `{version, catalog}`, the Cellucid version and the
SHA-256 of the action catalog document), the steps stale at each history's head (`stale`, there when a
step is, a file without it naming none as with `computed`, `staleOf`: the model's `StaleStep` list,
history by history, then in path order: the step, the step it is stale from, and each
input that changed with its own cause, whether it changed while the step was computed, and the sentence
`history.stale` says; read by the writing history by part at the head the file shows, the `staleAt` of `history.readWhole()`,
`share-scope.js` `sharedStale`, a state shared alone holding none, so a reader that cannot compare
values by part, Python and R, takes it as it is; this app derives it again from the steps; checked
against the steps by `validateSession`), the actions its steps use (`actions`:
`[{type, version, params}]`, one stamp per action and version its steps and journal use, sorted by
type then version; `params` is the SHA-256 of that version's params shape, `actionParamsShape` as
canonical JSON, when the writer's catalog is at that version, else null), what the share chose
(`scope`, below), the page chrome it carries outside its history (`chrome`: `{pressed: {<group id>:
<button id>}}`, the pressed button of each pressed-button group, `data-state-serializer-pressed-group`,
the selection tool `highlight-mode`; written from the page at a save and kept in every
form, put back once a load has shown its head, a group the page lacks named in a note; `{pressed: {}}`
when the page keeps none), the active history
(`activeHistory`) and every history's record.

**The records are `app/history/model.js`'s** (`History`, `Branch`, `Group`, `Step`, `Squash`, `By`,
`Turn`, `Note`, `JournalEntry`, `Start`, `Scope`; their fields, types and rules are `historyModelDocument()`,
mirrored to Python and R as `history_model.schema.json`). A manifest history is a `History` whose
steps, journal and conversations are in chunks:

    {id, name, dataset, createdAt, by, start, removed, rootId, headId, activeBranch, mainBranch,
     paused, branches, groups, steps: [<steps chunk id>, …], turns, notes,
     journal: <journal chunk id> | null, chats: [<chat chunk id>], nextStep, nextBranch, nextGroup,
     nextNote, nextJournal}

(the model's field order; `steps` lists the history's steps chunks in order),

and each step of a `steps` chunk is

    {id, parent, children, branch, kind, type, params, v, code, label, by, at, until, merged, ms,
     touches, before, after, reads, status, reason, outcome, coalesceKey, replayOf, squashed, notes,
     bookmark, group}

- **`kind`**: `root`, `action`, `outside` (a change made outside an action) or `squashed`. A
  squashed step has no action of its own (`type`, `params`, `v`, `code` null) and says what it
  stands for (`squashed`: `{cause: 'paused'|'steps'|'clear'|'share', count, by, carried}`): what
  changed while recording was paused, consecutive steps merged into one, the history cleared
  keeping the state, or a state shared without its history. It restores exactly on the same
  dataset and replays elsewhere as values only, flagged. Steps merged into one (`steps`) give it
  the id of the last of them, the one exception to ids never being reused, so a step or a branch
  after them keeps its parent; it carries their notes and bookmarks (`carried`), and its `count`
  adds up theirs.
- **`v`**: the version of the action's parameters the step was recorded with (the catalog's
  `version`). A step is replayable here when its type is known, its `v` is this catalog's version
  and its stamp's `params` digest is this catalog's; any other `v`, or another digest, is
  "Recorded with another version: shown, not replayable", its values still restored
  (`app-stamp.js` `foreignActions`: the import counts such steps in its notice, and a replay of the
  file or of its history and a delete's re-apply flag each with the sentence instead of
  dispatching it). Each action keeps the shape of its version (`tests/fixtures/action-versions/`).
- **Groups** (`Group`: `{id, name, createdAt, by, notes}`): a named run of consecutive steps of one
  branch, metadata only. Each step names its group (`group`); a group holds whole turns and no
  group; the journal records a group edit as which steps it held (`memberships`). **`paused`**:
  the history's recording switch, null while recording, else `{at, by, draft}`; a file keeps
  `draft: null`, because a save or a share squashes the changes made while paused first (this
  browser's autosave keeps the draft, as values it never prunes).

**What the share or save chose** (`scope`: `{histories, branches, content, results, notes, chats,
journal, times, source}`) is what the file holds:
- the histories named, each with the branches named (`branches`: `[{history, branches}]`) and the
  steps they hold and start from;
- notes and bookmarks only with `notes`; conversations only with `chats`; the journal only with
  `journal` (checked whole by `validateSession`);
- `content: 'history'`: the histories and branches with every value their steps name;
- `content: 'state'` (Current state): one squashed step "Shared state" over the dataset as
  opened, with nothing else (developer doc 10, "What a choice keeps");
- `content: 'steps'` (Steps only): no `values` chunk (`array` and `parts` chunks only for what the
  steps' parameters and outcomes still name); each step keeps its record, with `null` in
  place of every parameter that names cells by position (an `x-cells` array) or holds a value per
  cell (an `x-values` array), and replays as unmatched ("Its cells are not in this file."); the file
  opens as a replay plan (`history.replay`);
- `results: 'recompute'`: each analysis result is left out (`share-scope.js`
  `analysisWithoutResults`: beside its `settings`, the result becomes `{kind, leftOut: true,
  provenance}`, `analysis/shared/analysis-result-session.js`), so its value is stored under its own
  hash; opening the file runs again, as a step of `analysis.run`, each analysis shown at the head
  whose result was left out, and says where the result computed here differs from the shared one's
  inputs (`recompute-results.js`); later jumps never run one again (always so with
  `content: 'steps'`, whose replay runs its steps); `'include'` keeps them;
- `results` decides the values of the computed results a person asked for the same way, and
  `intermediates` (`'recompute'` or `'include'`) those of what was computed on the way (a neighbor
  graph): left out, a result travels as its recipe and is made when its values are first read
  (`app/compute/computed-data.js`), never at opening;
- `times: 'dates'` rounds every time down to its UTC day, `'none'` writes every time as null: the
  records' times, the times values hold (a user field's `createdAt`, an analysis result's
  `computedAt`; each such value is written under its own hash, `share-scope.js` `VALUE_TIMES`) and
  a conversation's own times (with when each of its figures was drawn);
- `chats: false` leaves out the conversations and what turns say of them (`conversation`,
  `message`); every value a step names, what it read included, is written under the same rules;
- `source: 'name'` writes `source: null`.

A file is checked whole (`validateSession`): unique branch, history and bookmark names; each
branch's steps one line from its fork step to its tip; every step on a branch it holds; the head on
the active branch's path; every `replayOf`, `start.from` and journal record well formed. A file
from another catalog loads: a step whose type this catalog lacks, or whose `actions` digest
differs from this catalog's, is shown ("Recorded with another version (0.9.8): shown, not
replayable") and its values restore; a domain this version lacks is refused, naming the domain and
the version that wrote it. A user field's intersection labels are keyed by the pages they
combine ("0+2", `state/domains/field-overlays.js`); no other key is read.

Every manifest chunk has exactly `id`, `kind`, `priority`, `codec`, `storedBytes`,
`uncompressedBytes` and its kind's own keys (`steps`, `journal`: `history`; `array`: `digest`,
`encoding`; `chat`: `history`, `conversation`; `figure`: `history`, `conversation`, `figure`,
`mimeType`; `parts`, `values`: none). Unknown, missing, duplicate,
unreferenced, reordered or dishonestly described chunks, a value, an array or a part no step refers to and a step referring to a value the file lacks are rejected before success.

## Loading

A file chosen with **Open…** is **added beside** the person's histories (`history.importHistories`): a
history whose id is taken here is issued another, with what the file reads after its head (its
conversations, Recently deleted, late parameters) following it, and a name taken is suffixed
"(shared)". Each history added is journaled (`load`, "Loaded … from <file>"): undoing it removes the
history to Recently deleted, and the notice after the load offers that **Undo** for all of them
(`history.journal.undo`). A file of steps only opens as a replay (`history.replay`). A saved state
opened from this browser replaces the history (`history.load`). `planPageChrome` plans the page
chrome a file carries before anything is replaced (developer doc 10, "Loading").

A load is one awaited public operation, all or nothing: once the eager chunks are read the active
head is shown; the lazy ones are read while it is shown, before the history accepts a new step, and
as soon as the head asks for heavy work (a result left out made again from its recipe): the
histories, their conversations and the figures' pictures (`keepReceivedFigures`, the history's
`received`) are shown before that work starts; any later failure, and Cancel, puts back what was
shown and keeps the histories there were. The header
is read and the dataset fingerprint checked before anything else is refused, so a session opened
with no dataset says which dataset it was saved on. If the file's dataset fingerprint does not match the dataset loaded, the complete restore
rejects and rolls back; no dataset-agnostic layout subset is salvaged. Its steps can still be
replayed on that dataset (the State panel's Replay a session file here…, `openSessionFile`,
`app/history/replay.js`). A loaded session plays its
camera path when it was saved with Autoplay on (`onLoaded`).

The autosave's saved states (`app/history/autosave.js`) load the same way (`loadSavedHistory`).

**Starting views.** A catalog's dataset may advertise one SHA-256-pinned starting view
(`published-default.js`): a format-5 file of one history of one root, no step, no conversation, no
source and no cells, whose root holds neither `cells` (the cells open are the person's choice) nor
`layout` (the person's own panels, sidebar and theme). Cellucid puts it back without a step after
the dataset is published, before the dataset's first history starts, so the history starts from
it; it applies to any subsample of its dataset. Its profile is checked before any chunk is read. One
is made of the open history (Save…, Starting view: `writeStartingView`) or of a saved file
(`trimToPublishedDefault`, the publishing script's): the head becomes the one root
(`startingViewFile`, which refuses content a person made). The same dataset read again on
other cells keeps its history and puts no starting view back.

## Dataset fingerprint (cell-order identity)

A session's values name cells by **original position** (the cell's row in the dataset as it was
written), not by an identifier. Positions are only meaningful against one ordering of the dataset,
so the manifest fingerprint has to pin that ordering, not just the dataset.

`datasetFingerprint` has exactly six fields. A dataset is known by what it holds (`same-cells.js`
`datasetHere`): the same file opened from another host, from disk or by a server restores its
sessions whatever id it has there, and `cellOrder` proves the cells are in the same order.

| Field | Derived from | Shape |
|---|---|---|
| `datasetId` | `dataSourceManager.getCurrentIdentityId()` | string or `null`; used in messages, never a reason to refuse |
| `name` | `dataSourceManager.getCurrentMetadata().name` | string or `null`; used in messages, never compared |
| `cellCount` | `state.pointCount` | safe integer |
| `varCount` | source var fields in `state.varData.fields` (user-defined fields excluded) | safe integer |
| `cellOrder` | see below | `{ embedding, dimension, digest }` |
| `dataMapping` | `state.getDataMapping()` | a canonical DataMapping (`data/data-mapping.js`) |

`dataMapping` names the stored arrays the dataset is shown with: the embeddings that are on
(`embeddings.enabled`, any number of each dimension), the default of each dimension
(`embeddings.defaults`), the vector bindings, the neighbor graph, gene names, expression matrix
and latent space. It is resolved once per load by `data/dataset-mapping.js` and changed in the
Session › Data mapping panel. A dataset is shown before its gene list is read
(`state/managers/var-axis.js`), and capture and restore wait for it (`whenGenesListed`), so
`varCount` is always that of the installed gene list.

`cellOrder` binds the session to its cells. Over **an embedding the file stores**, when the data
mapping enables one: `cellOrder.embedding` names it (the live view's when it is stored, else the
first enabled stored one) as an AnnData `obsm` key with its 0-based columns,
`cellOrder.dimension` is its dimension (exactly 1, 2, or 3), and `cellOrder.digest` is 16
lowercase hex characters: the cell-order digest of `data/cell-order-digest.js` over the stored
values of that embedding's columns (rounded to float32), each open cell named by its original
position: per cell, two MurmurHash3 lanes of (original position, x, y, z words; the zero word for
an axis a 1D or 2D embedding lacks), summed over the cells, then finalized with the cell count.
**When the mapping enables none the file stores** (a dataset shown with no embedding, or only
computed ones), `embedding` and `dimension` are null and the digest is over the open cells' obs
names as stored: each cell's words are its original position and the MurmurHash3 of its name's
UTF-8 bytes (`nameHash`), summed and finalized the same way. `getDatasetFingerprint()` asks
`dimensionManager.getCellOrderDigest(layoutKey)` (null for the names), which the reader worker
answers from the sums it made as it read the embedding (`EmbeddingPayloads.cellOrderDigest`), or
by reading the names in blocks (`data/anndata/reader/names.js`); over cells that are not the open
ones, from the file (`data/anndata/reader/stored-cell-order.js`). A names digest that differs is
refused with its own sentence (the cell names differ: listed in another order, or renamed).

Why the stored values, by original position:
- The counts survive a row permutation. Re-export a dataset from re-sorted
  input and they are unchanged, while every stored position now denotes a different
  cell.
- Observation and variable names, as a set, are also invariant under a row permutation, so
  they cannot detect the change either; the names basis therefore digests each name with its
  original position, and is used only where no stored embedding is enabled (it cannot tell two
  exports with the same names in the same order but other values apart).
- Display coordinates depend on how the cells were opened (developer doc 10, "Cell-order digest"),
  so the digest is never taken over them: the stored values do not, and the same cells digest
  alike however they were opened.

Why the embedding travels with the digest:
- A digest is comparable only within one embedding's columns.
- A restore verifies the digest of the very embedding the session names, over the cells it names
  (opened first), whichever layout is on screen and without loading it for display, so a session
  saved in 2D opens while 3D is shown.

Cost:
- The worker sums an embedding as it reads it, in blocks of 4,096 open rows: a growth step adds the
  rows it reads, a cut keeps the whole blocks and reads under 4,096 rows when asked, the same
  cells reordered keep the total. Saving folds nothing on the page.
- A capture runs with the open cells in use (`useOpenCells`): growth and **Apply** wait for it.
  Once the digest is answered it re-checks every fingerprint field but the digest
  (`datasetFingerprintStillCurrent()`).

Restore is verify-then-apply (`verifySessionFingerprint()`): every check runs before any value is
put back, and each cause has its own message, surfaced verbatim by the session controls. The causes,
where each is detected and what the person is told are in developer doc 10, "Refusals"
(`cellucid-python/docs/user_guide/web_app/p_developer_docs/10_sessions_persistence_and_serialization.md`).

A session whose embeddings differ from the open dataset's, but which the dataset can show, is not
refused: the data mapping is put back right after the open cells (`app/actions/domains.js`
order), before every view, so every view the session names can be shown; a failure later puts the
previous mapping back with everything else.

Attributing a refusal to the wrong cause is itself an integrity failure: telling someone their
data was re-ordered when the session only named another embedding teaches them to distrust a sound
dataset. Keep the causes separate when changing this code.

The starting-view path is not exempt. `restorePublishedDefaultState()` reads the same format,
checks its profile first (`assertPublishedDefaultProfile`), and runs the same fingerprint
verification and the same `requires` check, so an advertised starting view must carry `cellOrder`
and `dataMapping`, and must have been captured in the dataset's default data mapping; on a
subsample of its dataset the cell-order digest is not compared (the catalog pins the file by
SHA-256).

## What a session does not keep

The antialiasing preference (a device capability); per-cell gene values analyses read (re-read
from the dataset); benchmarking UI state; community annotation state (votes, comments, moderation,
GitHub sync and sign-in, drafts); the dataset itself (a session assumes its dataset is loaded, and
names where it opens from and how it is to be cited); dataset selection and connection UI state; DOM, WebGL and runtime
objects; notifications; in-progress interaction state (a pointer lock, a selection not confirmed).

## Extension rule

A new persisted feature is a state domain's value (or part of one): the session file stores it as
it is, with no encoder of its own; the rule, with its coverage, is developer doc 10, "Adding or
changing persistence". A change to the file itself changes the only current format: update every
current producer, consumer, fixture, and reference together; do not add a reader for an older
shape.

**Tests:** `tests/session-history-file.test.mjs`, `tests/session-serializer-contract.test.mjs`,
`tests/session-starting-view-contract.test.mjs`, `tests/session-cell-order-identity-contract.test.mjs`, `tests/session-same-cells-contract.test.mjs`,
`tests/computed-travel-contract.test.mjs` (computed results in a file, and between two stores),
`tests/browser/history-session-file.spec.mjs`, `tests/browser/computed-session.spec.mjs`.
