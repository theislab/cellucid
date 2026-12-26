# Contributing to Cellucid (Web App)

Contributions are welcome — code, docs, bug reports, performance investigations, and UX feedback.

This file focuses on the **Cellucid web app** (the browser UI + state layer + WebGL renderer) in the `cellucid/` repo.

By participating, you agree to follow the project’s Code of Conduct:
- `CODE_OF_CONDUCT.md`

If you’re reporting a security issue, please follow:
- `SECURITY.md`

## This file is the authoritative web-app guide

Everything below — repository routing, bug reports, development setup, the code
map, the coding rules, testing, and pull requests — is specified here, in the
repository it describes.

The documentation site carries a companion page,
`cellucid-python/docs/contributing/web_app.md`. It is **not** a copy of this
file and this file is not generated from it. That page owns only what exists on
the documentation site: how to write and build the web-app documentation pages,
and the conventions that span every Cellucid repository (the canonical
`app.cellucid.com` versus bare-apex URL forms, and the `CELLUCID_VERSION`
markers). Both of those apply when you change this repository, so read that
page before touching a URL or a hardcoded version here.

Where the two files reference the same page, they write it differently on
purpose: this file is read on GitHub, so it uses repository-relative paths with
their `.md` extension, while the documentation site uses Sphinx `{doc}` roles,
which do not render on GitHub. That is a rendering difference, not a
disagreement.

---

## Which repo should I contribute to?

Cellucid is split by responsibility:

| Repo | What it is | Contribute here when you… |
|---|---|---|
| `cellucid` (this repo) | Web app (UI + state + WebGL rendering) | are fixing UI bugs, rendering/performance, figure export, sessions, or community annotation frontend |
| `cellucid-python` | Python package + CLI + Sphinx docs | are fixing `prepare`/`serve`/`show_anndata`, server endpoints, Jupyter hooks, or documentation site pages |
| `cellucid-r` | R package writing the same Cellucid-ready AnnData from R | are changing the R writer (`cellucid_prepare()`) or adding R-side docs/tests |
| `cellucid-annotation` | GitHub repo template for annotation | are changing repo schema/validation/workflows |
| `cellucid-datasets` | The published demo catalog | are correcting a published dataset, its catalog entry, or its starting view |
| `cellucid-library` | Gene sets, networks, ligand and receptor pairs, cell type models, gene names and positions, orthologs | are adding or correcting reference data |
| `cellucid-demo-custom-datasets` | Worked example of publishing your own datasets | are changing that guide or its synthetic examples |

If you’re unsure where a bug belongs, open an issue in the repo you’re currently using and include:
- where the UI ran (hosted app vs local app vs Jupyter iframe),
- how data was loaded (H5AD, Zarr folder, Zarr ZIP, sample dataset, link,
  remote server, or Jupyter),
- and the smallest reproduction you can share.

---

## Fast paths

### I want to report a UI/rendering bug

Include:
- browser + version, OS
- hosted (`https://app.cellucid.com`) vs local app (`http://localhost:4173`, `npm run serve`) vs Jupyter iframe
- dataset source type (local-demo/local-user/remote/github/jupyter)
- exact steps to reproduce
- expected vs actual behavior
- artifacts:
  - screenshot or screen recording (redact private paths/repo names)
  - browser console logs (enable debug: `localStorage.setItem('CELLUCID_DEBUG','true'); location.reload()`)
  - if relevant: performance profile (DevTools Performance tab)

### I want to work on docs for the web app

The main documentation site is built from `cellucid-python/docs/` and includes:
- end-user web app docs: `cellucid-python/docs/user_guide/web_app/`
- developer web app docs: `cellucid-python/docs/user_guide/web_app/p_developer_docs/`

If you change UI/behavior, prefer updating docs there (so users can find it on ReadTheDocs).

A documentation change is therefore a pull request against `cellucid-python`,
not against this repository. How to write those pages, and how to build the
site (`-W`, so warnings are errors), is in
`cellucid-python/docs/contributing/web_app.md`.

### I want to contribute code

Start with:
- `cellucid/README.md` (end-user overview)
- `cellucid/assets/js/app/README.md` (app-layer architecture)
- `cellucid/assets/css/README.md` (CSS design system)

For deep developer documentation:
- `cellucid-python/docs/user_guide/web_app/p_developer_docs/index.md`

---

## Development setup (web app)

### Run locally (static server)

From the `cellucid/` directory:

```bash
npm run serve
```

Then open:
- `http://localhost:4173` (`CELLUCID_BROWSER_TEST_PORT=8000 npm run serve` moves it)

Why:
- the app uses native ES modules (`<script type="module">`)
- `file://` access will break imports/fetches in confusing ways
- every answer is `Cache-Control: no-store`, so a reload runs the module you
  just edited. A server without cache headers (`python -m http.server`) lets
  the browser keep a module it guessed fresh, and a reload runs the old code.
- it answers byte ranges, and serves the same tree with CORS on the next port
  (`http://localhost:4174/…`) for a dataset opened by link

### Enable debug logging (recommended)

In DevTools → Console:

```js
localStorage.setItem('CELLUCID_DEBUG', 'true');
location.reload();
```

Disable:

```js
localStorage.removeItem('CELLUCID_DEBUG');
location.reload();
```

---

## Code organization (where to change what)

High-level map:

- `cellucid/index.html`: app shell (sidebar DOM + canvas + boot scripts)
- `cellucid/assets/js/app/`: app layer (state + UI + sessions + analysis)
  - `app/main.js`: bootstrap orchestrator
  - `app/state/`: `DataState` + managers (fields/filters/colors/highlights/views); `app/state/domains/`: the state domains (what a step captures and puts back)
  - `app/actions/`: the action catalog and dispatcher: every change a control, an agent or a Python/R host makes is one action (see `app/actions/README.md` before adding a control)
  - `app/history/`: the histories of a dataset (branches, steps, undo/redo, the autosave in this browser, pseudocode/methods/report)
  - `app/ui/`: UI coordinator + sidebar modules
  - `app/session/`: `.cellucid-session` files (session format 5: the history)
  - `app/library/`: My datasets and the kept handles of local files
  - `app/ui/modules/figure-export/`: figure export
  - `app/community-annotations/`: GitHub-backed community annotation sync/auth
- `cellucid/assets/js/data/`: data sources + loaders (AnnData `.h5ad`/Zarr/`.zarr.zip` files, links and catalogs, `cellucid serve`, Jupyter)
  - `data/anndata/`: the one AnnData reader (elements, data frames, dense and sparse matrices) over any store
  - `data/sources/`: dataset catalogs (`datasets.json`, `anndata-catalog.js`) and link providers
- `cellucid/assets/js/formats/`: file-format readers with no Cellucid knowledge — `hdf5/`, `zarr/` (v2 and v3, folder/ZIP/HTTP stores), `zip/`, `rds/` (R serialization), `text/` (MatrixMarket), and `io/` (byte sources, range reads, the link model, kept parts, the decode worker pool); see `assets/js/ARCHITECTURE.md` and the folder READMEs
- `cellucid/assets/js/rendering/`: WebGL2 viewer + shaders + overlays
- `cellucid/assets/js/workers/`: `worker-script.js`, where every worker starts from (`startWorker`)
- `cellucid/assets/workers/`: generated worker bundles and `scripts.js` (never edited; see Testing & validation)
- `cellucid/assets/page/`: the generated page bundle a deployed site loads (`scripts/build-page-bundle.mjs`; never edited)
- `cellucid/assets/wasm/`: `codecs.wasm`, the zstd, lz4 and c-blosc decoders built from pinned sources by `scripts/build-wasm-codecs.mjs` (never edited), with their licenses; `numerics.wasm` and `numerics64.wasm`, the app's own numeric kernels built from `scripts/wasm-numerics/` by `scripts/build-wasm-numerics.mjs` (never edited)
- `cellucid/assets/external/plotly.min.js`: Plotly as the app ships it, built from the pinned npm `plotly.js-dist-min` and the patches of `scripts/plotly-patches/` by `scripts/build-plotly.mjs` (never edited)
- `cellucid/assets/external/liberation-fonts-2.1.5/`: the fonts a figure's PDF holds (Liberation Sans and Serif, regular and bold; SIL Open Font License 1.1, `LICENSE.txt` beside them), the release's own files (never edited)
- `cellucid/assets/brand/`: the logo's source, `logo.json`, and the license of the font its letters come from (STIX Two Text, SIL Open Font License 1.1, `STIXTwo-OFL.txt`). `scripts/generate-brand-files.mjs` draws from it every logo, icon and badge of `assets/img/`, `favicon.ico` and the READMEs' logo (never edited); then `scripts/sync-shared-files.mjs` writes the packages' copies
- `cellucid/assets/fonts/inter-symbols.woff2`: the Inter face of the characters beyond Latin the interface writes, built from the pinned `inter-ui` release by `scripts/build-font-symbols.mjs` (never edited)
- `cellucid/assets/css/`: design system (tokens/themes/components)

---

## Coding guidelines (web app)

### Performance invariants (treat these as “hard rules”)

- Avoid per-frame DOM work.
- Avoid hot-path allocations in per-point/per-frame loops (reuse typed arrays / scratch buffers).
- Keep orchestration in `main.js`; keep heavy logic in state managers and renderer.
- Prefer incremental viewer updates (`updateColors`, `updateTransparency`, `updatePositions`) over full reloads.

### The same on every computer

What is written to a file, kept in a session, compared or shown in an order does not follow the
language a computer is set to, whose alphabet and letters differ ("ch" comes after "h" in Czech, and
"I" becomes "ı" in Turkish). Identifiers and paths are ordered by code units (`a < b`), names a person
looks through by `byName` (`utils/name-order.js`) or `localeCompare(other, 'en')`, and case is changed
with `toLowerCase()`. A call that names no language fails `tests/other-systems-contract.test.mjs`. How a
date reads in the page may follow the person's language.

### UI modularity

- UI modules should own their DOM subtree and wire events.
- Cross-module communication should prefer `DataState` events and UI coordinator callbacks.
- Add new DOM ids to the DOM cache (`app/ui/core/dom-cache.js`) rather than scattering selectors.
- Change a control where it stands: its words with `writeText`, a list's rows with `placeItems`,
  `syncListItems` or `placeChildren`. One made anew during a press loses the press, the focus and the half-typed word. What
  has to be made anew waits for the press (`app/ui/core/press-hold.js`). Words written another way fail
  `tests/control-words-contract.test.mjs`.

### CSS design system

Follow:
- `cellucid/assets/css/README.md`

Rules:
- no inline styles in `index.html`
- no raw hex outside token files
- use semantic tokens

Validation scripts:

```bash
node scripts/validate-token-types.js
node scripts/validate-tokens.js
```

---

### Comments say what the code does; history goes to the decision records

A comment says what the code does and why it must be so: the invariant it keeps, the failure it
prevents, the unit of a number, the module that owns the other half. It is written in the
present tense and stays true for as long as the code below it is unchanged.

A comment never holds:

1. a CI run number or address;
2. a finding, audit or plan id, or a path into a repository the reader cannot open;
3. a date of our own work (a date of an outside version the code depends on, such as a protocol
   revision or a browser release, stays);
4. who decided, or their words;
5. what the code used to do, what was tried, what was found or fixed;
6. numbers measured on a machine, with the machine, engine or dataset.

Each of these goes, in the same change, to the decision record of the subsystem (the table in
`assets/js/ARCHITECTURE.md` says which): a decision to "Decisions and why", its rule to "In force"
where the record opens with that list, numbers to "Measurements that justify it", an attempt to
"Tried and reverted". The record tells the story in plain words, with its date and its numbers;
it holds no finding, audit or plan id either.
Where a constant or a design rests on one, the comment keeps the reason in one clause and names
the page: `(measured: 24_decisions_graph_edges_at_scale.md)`.

What stays: the failure the code prevents, told as a condition ("offline, a back-off would
outlast the outage, so the read waits for the connection"); pointers to tests, modules and
pages that exist; facts about outside versions.

Tests follow the same rule. A test's name says what it pins and holds no id. A test file's
header says what the file pins and what breaks without it; the incident that led to it goes to
the record. `tests/comment-history-contract.test.mjs` holds items 1 and 2 (and a round or a bug
hunt named as a label) in every comment, test title, workflow comment and Markdown page of the code, tests,
scripts, workflows and `docs/`, in the stylesheets, in the HTML comments of the pages the site ships, and in
the `about` and `description` fields of JSON fixtures; items 3 to 6 are for review.

No test reads a product file's text to stand in for what it does: a regex over how a named file
is written passes while the behaviour breaks and fails when the code is only reworded. Assert the
behaviour (what a call returns, what a page draws or records); a rule over the whole tree (the
layer table, the export importers) is a contract of its own. A page is asked through its parsed
tree (`tests/helpers/parsed-page.mjs`), never matched by a regular expression.
`tests/source-reads-contract.test.mjs` refuses a new read of a named file's text, with no list of
exceptions. A behaviour of the viewer that needs
no pixels (what a frame submits to the GL, what it writes to the page, which frames it asks for,
what it answers) is a contract test on the real viewer in Node (`tests/helpers/viewer-in-node.mjs`),
with the frames, the clock and the timers in the test's hands. A classic script of the page's head
is run, not read: `tests/helpers/head-script.mjs` `runHeadScript` runs it in a realm of its own
with the globals it reads. A CPU mirror of a shader is compared with the shader's own arithmetic
(`tests/helpers/glsl-scalar.mjs`), not with a regular expression over the GLSL. A spec changes the app's state
through its actions and the person's gestures, never through the CSS variables, element
properties or methods the app's owner keeps; `tests/browser/helpers/state-history.mjs`
`outsideSteps` says whether a spec left a change the history found made outside it.

A test tells a refusal apart by its code, never by the words of its message: a check that matches a
phrase breaks when the wording improves and passes when another refusal shares the phrase. A refusal of
the code's own contracts is a `ContractError` (`assets/js/utils/errors.js`) whose `code` names the rule
broken, and its test asserts `{ code }`. So is every other failure a test tells apart: an `InternalError`
(its `code` the invariant), an `AnnDataFormatError` (the rule of the file), and a refusal a person reads,
which keeps the class its callers catch (a `RangeError`) and carries the rule's `code`. Where the class
states its rule in a field of its own (`kind`, `reason`, `feature`), the test asserts that field. The
words a person reads are checked once, by the module that writes them, against the words it exports,
never a copy. `tests/refusal-codes-contract.test.mjs` refuses a check by a phrase alone, in a browser
spec too, where the page hands back the `code` beside the words; words checked beside the code, and the
words of an error the test raises itself, are not such a check. A code is lowercase words joined by
hyphens that say the rule (`view-name-form`, `cells-not-in-dataset`), not the category, which is its
`kind` (`app/actions/refusal-codes.js`). A rule
has one code wherever it is checked: the same test refuses two codes for one sentence. A refusal that
wraps another (it says the caught error's message and keeps it as its `cause`) says by its code where
it was refused, not why: its test asserts the cause too, `error.code === 'file-refused' &&
error.cause?.code === 'file-key-unknown'`, and the same test refuses a check of the wrapping code alone.

**Before and after: a reason told through an incident** (`assets/js/formats/io/byte-source.js`).

```js
// Before
// This computer is offline: no host refuses anything. The read waits
// for the connection, not a back-off, and is asked again the moment
// it is back (round 9: a read waited up to 20 s more after an
// 18 s outage ended).

// After
// This computer is offline: no host refuses anything. The read waits
// for the connection, not a back-off (which would outlast the outage),
// and is asked again the moment it is back.
```

Record 22, "Decisions and why", gains the row: its date; "Offline, a read waits for the
connection and not a back-off"; why: a read waited up to 20 s more after an 18 s outage ended;
rules out: a back-off while the browser reports no connection.

**Before and after: a measurement that justifies a constant** (`assets/js/app/ui/modules/connectivity-controls.js`).

```js
// Before
/**
 * Edges a millisecond one pass of `forwardEdgeRows` walks, before this page
 * has timed one (`knnRowReader`): about 100,000, measured in Node on an
 * Apple M-series laptop (20M edges: 183 ms for a 65,536-cell frontier). A
 * prior replaced by the first pass's own rate, never a limit.
 */

// After
/**
 * Edges a millisecond one pass of `forwardEdgeRows` walks, before this page
 * has timed one (`knnRowReader`): a prior replaced by the first pass's own
 * rate, never a limit (measured: 24_decisions_graph_edges_at_scale.md).
 */
```

Record 24, "Measurements that justify it", gains the row: 20M edges, 65,536-cell frontier,
183 ms, Node, Apple M-series.

## Testing & validation

Node.js 26 or newer is required (`package.json` sets `engines.node`), and CI
runs Node.js 26: the contract tests use `ErrorEvent`, `navigator.locks` and
`v8.getHeapStatistics().total_allocated_bytes`, which earlier releases do not
all have. Install the exact dependencies once, then run the suites:

```bash
npm ci
npm run check               # the type check of assets/js: about 12 seconds, 4 when run again
npm run test:core           # the core contract tests: every layer, in under a minute
npm run test:browser:smoke  # the smoke specs: one walk from start to export, each engine
npm test                    # every web contract in tests/*.test.mjs
npm run test:browser        # Playwright suites in tests/browser/
npm run test:browser:repeat # the browser specs a change touches, 5 times in every engine
npm run test:worker-bundle  # dry-run build of the community-annotation Cloudflare Worker
```

What to run when:

| When | Run | About |
|---|---|---|
| After a change, while working | `npm run check`, `npm run test:core`, the contract files and specs of what you changed, then `npm run test:browser:smoke -- --project=chromium` | under a minute, then about 8 minutes |
| Before the change is called done | `npm run test:browser:smoke` (every engine), and `npm run test:browser:smoke:other -- --project=chromium` (the application served the other way: below) | 8 to 11 minutes an engine with one worker, then about 6 |
| When a test, a helper or a script has changed | `npm run test:elsewhere -- windows`, then `-- macos` (test files may be named after) | the contract suite on Linux as those systems would run it; as long as `npm test` each |
| When a piece of work is complete | `npm test` and `npm run test:browser -- --project=chromium` | 2 to 3 minutes on 32 CPUs or more, then every spec in one engine |
| Before `main` is pushed | `npm run test:browser` in Firefox and WebKit too | no push runs these again: CI runs the rest on a push (below), and app.cellucid.com waits for it (["How a commit goes live"](#how-a-commit-goes-live)) |
| When a writer or a reader of AnnData has changed | `node scripts/generate-round-trip-cases.mjs --check`, the files `tests/anndata-round-trip*.test.mjs`, and each package's round-trip test (`CELLUCID_ROUND_TRIP_TIER`: `core`, `full` or `heavy`) | `npm run test:core` runs the core cases; those that cross into Python and R need both packages, as CI's `viewers` job has them; on the server, `gate.sh --only round-trip` runs every case (about 10 minutes) |
| When what a timed test times has changed | `CELLUCID_BROWSER_SET=alone npm run test:browser -- --project=chromium`, one engine a run, on a machine running nothing else; on the server, `gate.sh --only prices --engines chromium` | the tests that compare a time with a price: no other run, CI's included, holds them |

A host decides whether Cellucid's pages are cross-origin isolated: it sends
the isolation headers on every answer, or none, and the app runs either way
(developer docs, record 39). So the browser specs run served either way:
`CELLUCID_BROWSER_TEST_ISOLATED=1 npm run test:browser -- …` serves the
application under the headers, `=0` without them, and a run that says
nothing as `scripts/browser-test-ports.mjs` decides (one constant). The full
suite runs in that default way; the smoke specs also run the other way before
a change is called done (`npm run test:browser:smoke:other`), and CI does the
same. A spec about the headers themselves does not depend on the run: it asks
for its own browser to be served one way (`tests/browser/helpers/isolation.mjs`).

After the specs `tests/browser/compute-determinism-*.spec.mjs` have run in the three
engines (a test a program or a method's kernel in each configuration, so no
test's time grows with the lists; each writes its part of the engine's
record to `test-results-determinism/`, removed before the first run since it
keeps what earlier ones wrote),
`node scripts/compare-determinism.mjs test-results-determinism/*.json`
holds them to one result: every kernel program, every example of every
Compute method's kernel run whole, and the analyses' statistics give the
same bytes in every configuration and every engine.

`npm test` and the full browser suite are the gate; the two short sets only
answer first. Both are lists in `scripts/test-suites.mjs`, held to the tree by
`tests/test-suites-contract.test.mjs`: the core tests are, for each layer, the
files that run that layer's modules and say the most for their time; the smoke
specs walk start, open each format, color, filter, select, analyze, undo, save
and export. A new test joins a short set only when it replaces one there or
covers a layer or a step that has none. The core tier holds 20 s on 32 CPUs of
the development server with a margin of at least 1 s, the median of five runs
in a job of its own. A file that is the tier's time by itself is split by what
its cases answer: the cases that answer first stay in core and its exhaustive
sweeps run in `npm test` (`numerics-programs`, `numerics-programs-sweep`); a
sweep over every module's text is a rule of
`tests/one-implementation-contract.test.mjs`, never a core case.

A browser test that compares a time with a price or a limit declares the tag
`BROWSER_ALONE_TAG` (`@alone`, in the same file): `test(title, { tag:
BROWSER_ALONE_TAG }, body)`. A time taken beside other work measures that work
too, so `playwright.config.mjs` leaves such a test out of every run but
`CELLUCID_BROWSER_SET=alone`, which runs only them. What a timed walk checks
besides its times stays in a test of its own that every run holds, and it
counts work: the tasks handed to the workers, the frames drawn, the timers
armed (`compute-workflow-counts.spec.mjs`, `analysis-no-long-tasks.spec.mjs`).
The four workflow specs (`compute-workflow-counts.spec.mjs`,
`compute-workflow-trajectory.spec.mjs`, `compute-workflow-embeddings.spec.mjs`
and `compute-workflow-refine.spec.mjs`, workflow 3 on Suo) share
`tests/browser/helpers/compute-workflow.mjs`: a row run priced and timed,
values read by original position, the session saved, the price rule. The quality
methods' acceptance (`compute-quality.spec.mjs`) runs its methods from their rows with
the same helper, and the specs that save into a folder of this computer in
place (`anndata-in-place.spec.mjs`, `compute-quality.spec.mjs`,
`compute-workflow-refine.spec.mjs`) open it from the private file system
through `tests/browser/helpers/private-folder.mjs`; its page side (writing a
folder into the private file system, answering the folder picker, copying a
folder out) is `tests/browser/helpers/private-folder-page.mjs`, which imports
no test runner, so the documentation's capture tool uses it too. Every spec
that opens Suo at full size opens it through
`tests/browser/helpers/suo-sample.mjs` (by its link or from its folder, every
cell open) and carries the tag `@suo` (`SUO_TAG`; the helper fails a test
without it); CI's `viewers` job runs those in its part `suo`.

A browser run leaves nothing in the temporary folder: what it writes there,
WebKit's website data included, is in a folder of its own, `cellucid-p` and
five random letters or digits, removed when it ends. The folder of a run killed
outright is removed by the next browser run of the same computer and container
(`scripts/lib/run-scratch.mjs`).

### The type check

`npm run check` (`scripts/check-types.mjs`) reads `assets/js` with the
TypeScript compiler as JavaScript with JSDoc (`tsconfig.json`; nothing is
emitted, and no page loads a compiled file). `npm test` runs it too
(`tests/type-check-contract.test.mjs`), so CI does. It is not strict typing.
A line fails it when it is:

- a syntax error;
- a diagnostic that means a defect whatever the typing style, by its code
  (`DEFECT_FAMILIES` in the script): a name that is not defined or not
  imported, an import of something a module does not export, a call with the
  wrong number of arguments, a call or `new` of something that is neither,
  the same name declared twice, an assignment to a constant or an import, a
  comparison that can never hold, a `@private` member reached from outside
  its class, a JSDoc that does not match its function, unreachable code, a
  name declared and never used, a member newer than ES2023 (the `lib` of
  `tsconfig.json`: raise it there, on purpose, to use one);
- any diagnostic at all in a fully checked folder or module (`FULLY_CHECKED`
  in the script), or in a declaration file of `types/`.

Every other diagnostic is typing style in a folder that is not fully checked
yet: counted in the last line, never a failure. There is no baseline and no
directive comment: `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` and
`@ts-check` are refused under `assets/js`. A reported line is fixed where it
is wrong. When the code is right, its JSDoc is not: add the parameter to the
callee's signature, import the type (`import('./module.js').Name`), type a
value checked at run time by what may arrive, write a list of pairs as
`/** @type {const} */ ([...])`, take `@private` off a member another class
reaches. A global a classic script defines is declared in
`types/globals.d.ts`.

Every export and every code member has a reader in what runs the app
(`tests/module-exports-contract.test.mjs`): its modules, pages, workers and
scripts, or a browser spec observing the running page (with the helpers it
imports). A Node contract test that calls a member, or imports an export, the
app never uses tests dead code: delete both, or assert the behaviour through
what the app calls. A convenience a test needs over the app's own steps lives
in `tests/helpers/`, and an export kept only so a test can reset a module's own
state is listed in `NOT_IMPORTED` with why no instance can own that state.

A folder becomes fully checked when it has no diagnostic left:
`node scripts/check-types.mjs --folder <path under assets/js>` prints the
ones it has, with a count by code (`--all` prints every diagnostic of the
tree). Fix them, then add the folder to `FULLY_CHECKED`. A new folder starts
there. A module whose folder is not clean yet joins by its path (a type other
modules are held to, as `utils/notices.js` `NoticeCards` is, needs its
module fully checked for the check to hold it).

After changing any shipped file (`index.html`, `assets/`, root assets), run
`node scripts/generate-web-asset-inventory.mjs` (after `npm ci`: it builds the
worker bundles with the pinned esbuild). It rewrites
`cellucid-web-assets.json` and stamps the build id in `index.html` as
`<date>.<digest>`, a digest of every shipped file, so the footer, the situation
report and the Python web cache name the exact build. It also writes
`sitemap.xml`, whose `<lastmod>` is the date half of that build id, and
`.well-known/security.txt`, whose `Expires` is a year after it. `npm test`
fails until it has been run.

The same run gives every script a URL that names its bytes, so a deploy can
never pair a module cached from the previous build with one of the next
(GitHub Pages caches every file for ten minutes and ignores query strings).
Each page that runs ES modules declares one `<script type="importmap">`; the
generator fills it with every `assets/**/*.js` mapped to
`<path>?v=<first 12 hex digits of its SHA-256>`, adds the same `?v=` to each
`<script src>` of every shipped page, and writes the `script-src` hashes of
each page's inline scripts (the import map, the JSON-LD block) into its
Content-Security-Policy. Nothing of this needs a build step to run: a static
server ignores the query, so an edited module loads before the generator has
run; after it, every changed module has a new URL and a plain reload loads it.

Workers get no import map, so the same run builds each worker (and each module
a worker imports by URL), listed in `WORKER_ENTRIES` of
`scripts/build-worker-bundles.mjs`, into one file named by its bytes:
`assets/workers/<name>.<first 12 hex digits of its SHA-256>.js`, with a source
map back to the sources, and writes `assets/workers/scripts.js`, the URL of
each. That folder is generated only: never edit it, and commit it with the
sources (GitHub Pages builds nothing). `npm run serve` and the browser tests'
server mark the page they serve under this machine's own names as the working
tree's (`scripts/lib/working-tree-page.mjs`); that page runs its sources and
starts its workers from theirs (`assets/js/workers/worker-script.js`), so an
edited worker module is live on the next reload with nothing built. Every other
page runs the bundles: a deployed site, a Python or R package's viewer, and
`http://deployed.localhost:<port>/`, which opens a local server's tree as a
deployed site. A new worker is started with `startWorker(<entry>Script(), …)` once its
entry is in `WORKER_ENTRIES`; `npm test` refuses a worker started any other
way, and bundles that are not exactly what the sources build
(`tests/worker-bundles-contract.test.mjs`). Run
`CELLUCID_BROWSER_TEST_APP_HOST=deployed.localhost npm run test:browser -- <specs>`
to run browser specs as a deployed site (a spec that holds a module a worker
imports by its source path runs from `127.0.0.1` only). The scale and
never-blocking specs of Compute always open the app as a deployed site
(`DEPLOYED_APP_ORIGIN`): a module of a bundled page imported by its path is a
second instance that knows nothing of the page, so they, and the helpers every
spec shares, reach the page through the globals the app sets for dev
tools (`window._cellucidActions`, `window._cellucidMemory()`,
`window._cellucidMemoryChanges()`, `window._cellucidViewsSteady()`,
`window._cellucidReads`, `window._cellucidCompute`, `window._cellucidState`).
The browser tests' server refuses such an import of the modules that hold the
page's actions and its notices, with these words.

The same run writes the **code fingerprints of kept data**,
`assets/js/data/anndata/transcode/kept-code-fingerprints.js`. The app keeps
these kinds of data in the browser between visits (converted stores, gene
indexes, files downloaded whole, the downloaded parts of files, computed
results), and stamps each kept thing with a digest of the code that decides
what it holds; one stamped by other code is removed, never read, and made
again when it is next needed. A computed result has two stamps: how it is
laid out (`computed`), and the code of the method that made it
(`compute:<method>`, one kind for each method with a kernel, derived from
the methods the app registers: its kernel, the WebAssembly binaries it
calls, and what hands it the cells and the library files it reads). An
analysis's result says its code too (`compute:<analysis>`). A change to that
code marks that method's results out of date, and no other's: they are shown
as they were made, and Run again makes them by the code of now.
`scripts/kept-code-fingerprints.mjs` names the modules each kind's
fingerprint covers and why. A new module that hands a run its input is
covered, or is on the contract test's list with the reason it decides no
number. There is no number to raise and no digest
to update in a test: change covered code, run the generator, commit the new
module (`npm test` and `--check` refuse a stale one,
`tests/kept-code-fingerprints-contract.test.mjs`). Comments and layout do
not count, so a comment-only change changes no fingerprint. A code change
there does make every browser convert, index or download again, so keep
the five modules a download's and a file's parts' fingerprints cover
(`kept-format.js`, `kept-journal.js`, `formats/io/page-checks.js`,
`formats/io/identity.js`, `formats/io/link-credentials.js`) to what a
kept directory is.

What search engines and link previews read — the `<head>` metadata, the JSON-LD
block and its hash in the Content-Security-Policy, the visually hidden "About
Cellucid" text, `robots.txt`, `sitemap.xml`, `404.html`, the reading pages
(`privacy.html`, `terms.html`, `accessibility.html`), `.well-known/security.txt`,
`llms.txt` and `site.webmanifest` — is pinned by
`tests/seo-head-contract.test.mjs`. What Cellucid does is one list, the
`featureList` of the JSON-LD block: change it there, and
`generate-web-asset-inventory.mjs` writes it into the hidden text, `llms.txt`
and `npm/README.md`.

`cellucid.mcpb` is the extension the site offers for Claude Desktop, and `setup.md`
the page an AI app reads when it is asked to set Cellucid up. They are built files:
`python scripts/generate_agent_apps.py` in `cellucid-python` writes them, and that
repository's tests hold them to their source.

`npm test` runs `scripts/run-web-tests.mjs`, which discovers every
`tests/*.test.mjs` file and runs them under the Node.js test runner — so a new
contract file is picked up by adding it, with nothing to register. A file that
hangs is stopped once it has finished no test for 5 minutes and fails naming the
last test it finished; a slower machine that is still finishing tests never
fails for its speed. The runner runs one file fewer at once than the CPUs it
may use, at least one (`CELLUCID_TEST_FILES_AT_ONCE` sets another count), and
no more than fit in the memory it may use: where that is what holds the count
down it says so (`8 GB of memory allows 7 test files at once, of up to 31`),
and it refuses to start when the largest file cannot fit alone. Each
file runs in a worker thread of the runner's process; a file that starts a child process, changes the working directory,
the environment or a signal handler, reads the process's resident memory, or
needs a failed allocation to throw imports `tests/helpers/process-of-its-own.mjs` (saying why beside it) and runs
in a process of its own, in a process group of its own, so an interrupted run
(Ctrl-C, a canceled CI job) stops every process it started. A test runs a
synchronous child process with `tests/helpers/sync-child.mjs` `runChild` only,
which refuses a command line longer than Windows takes.
The runner starts the longest files first: each run records how long each
file took, and the memory it held, in `node_modules/.cache/cellucid/test-durations.json`
(`CELLUCID_TEST_DURATIONS` names another file), and the next starts the files
it has no time for first, then the rest longest first, so the run does not
end waiting on a long file that started last. A file whose tests take much
longer than the others' is split into sibling files over one shared module
(`history-tree-properties-<k>`, `anndata-in-place-crashes-<k>-of-3`;
`tests/helpers/test-shares.mjs` shares a body's tests out), which run beside one
another.

A run ends with the time it took, its processor seconds and its ten slowest
files. Every push pays each contract file on two or three systems, on machines of
three or four processors, so before a push look at what yours cost, alone and with
all they start:

```bash
python3 scripts/list-heavy-contract-tests.py   # those that differ from origin/main; Python and Node, on Linux or macOS
```

It names those over 20 processor seconds. Nothing fails by it: look whether the
file builds, starts or computes the same thing more than once.

These are
the same commands `.github/workflows/test.yml` runs, so a green local run is the
same check CI applies:

- `npm test` runs on Ubuntu, macOS, and Windows on Node 26, with
  `cellucid-datasets` (its catalog, its session presets and the dataset
  folders the validation tests read, `DATASET_FOLDERS`) checked out beside the
  repository so the cross-repository session-preset contracts run, and
  `cellucid-python` and `cellucid-r` (the notebook widget's front end each
  ships) so the widget contract runs against both copies.
- A push runs what only GitHub's machines show, and answers within about 20
  minutes: the contracts on Ubuntu and Windows, and on macOS those that ask
  something of the machine (`npm test -- --of-the-machine`), every spec in
  chromium on Ubuntu, the smoke specs and the specs about what the system does its
  own way in webkit on macOS and in chromium and firefox on Windows, and the real
  Python and R packages. A newer push ends the older one's run. A pull request also
  runs every contract on macOS and every spec in every engine on Ubuntu. A night asks
  what the push was not asked: every spec in firefox and webkit on Ubuntu, and on
  macOS and Windows the specs about what that system alone decides. It asks nothing
  of a commit whose night has ended, green or red. A run by hand (**Actions → Web app
  tests → Run workflow**) asks what a night asks, or `everything`: every engine on
  every operating system, as Sunday's night does; firefox on macOS runs its sets
  alone there. The table is in the
  [docs](https://docs.cellucid.com/en/latest/user_guide/web_app/p_developer_docs/14_testing_ci_and_release_process.html#ci-tiers).
- The control walk (`tests/browser/control-walk-<k>-of-<n>.spec.mjs`, Chromium
  only, minutes a test) runs in parts of its own, a share a part, on every
  operating system that runs every spec in Chromium: one of its files takes as
  long as a whole part of the suite. `CELLUCID_CONTROL_WALK` (`playwright.config.mjs`) selects: `apart`
  leaves the walk out (the browser shards), `only` runs it alone (the walk
  job, `--shard=k/6`, a file each), unset runs every spec. Run a share as CI
  does with
  `CELLUCID_CONTROL_WALK=only npm run test:browser:bounded -- --project=chromium --shard=1/6`.
- A failed browser job uploads its Playwright screenshots and error context as
  a workflow artifact.

### Writing a test that never stumbles

Ten habits, each with what enforces it, are in
[`tests/README.md`](tests/README.md#a-test-that-never-stumbles). Read them
before you write a test. Before you push one, `npm run test:browser:repeat`
runs the specs your change touches five times in every engine (or name them:
`-- <spec> --repeat=10`), with no second tries: one failed run fails it.

### Unstable tests are worked off

In CI a test that fails runs again alone (`CELLUCID_SECOND_TRIES=1`, set by the
workflow): a browser test up to two more times, a contract file once. It is red
only if it fails every time. If it passes, it is **unstable**: its part stays
green, the run's summary names it with its first error, and its evidence is
kept. In a local run the first failure is red.

A second try keeps a push from waiting; it mends nothing, and many unstable
tests show a defect of the app that needs a slow moment to appear. So before you
push, read the list and take the tests on it to their cause:

```bash
python3 scripts/list-unstable-tests.py   # the newest 20 runs and the nights of a week on GitHub; Python and a signed-in gh
```

The list begins with the tests to **treat as red**, on one engine and system: those
that were red in the newest run of their file, which your push would meet again,
and those that failed first in at least 3 of its last 5 runs, whatever the second
try said. Mend them before the push. The Python and the R package's suites have the
same rule: `--repository cellucid-python` and `--repository cellucid-r` list their tests.

The web app's list ends with the tests that passed **near their limit**, in more than
two thirds of the time they have: one slower machine makes them red, so make them
shorter, never the limit longer.

### How a commit goes live

A push puts nothing live. app.cellucid.com takes a commit of `main` once its run
of "Web app tests" has passed, and one that raised the number of the viewer
protocol once PyPI has the package that speaks it
(`.github/workflows/deploy.yml`, `scripts/deploy-decision.mjs`). The button for
a fix that cannot wait, and how to go back, are in the
[docs](https://docs.cellucid.com/en/latest/user_guide/web_app/p_developer_docs/03_build_run_and_deployment.html#web-app-goes-live).

### Running two browser suites at once

`npm run test:browser` binds two loopback ports: `4173` for the application and
`4174` for the same tree with permissive CORS. A second run on the same machine
would collide, so it reports the taken address and stops rather than waiting on
it. Move it instead:

```bash
CELLUCID_BROWSER_TEST_PORT=4183 npm run test:browser
```

`CELLUCID_BROWSER_TEST_SAMPLE_PORT` defaults to `CELLUCID_BROWSER_TEST_PORT + 1`
and can be set separately. Both the servers and the specs resolve the address
from `scripts/browser-test-ports.mjs` — the specs through
`tests/browser/helpers/origins.mjs` — so a moved run also fetches its fixtures
from the port it was moved to. Each run keeps its results in
`test-results/<port>/<run>/`, so neither a concurrent run nor the next one in
the same slot deletes a failure's evidence; a run clears what earlier runs left
but their failures (`tests/browser/helpers/run-results.mjs`), which stay until
removed by hand. A test about to run out of time says how the machine and its
browser's processes stand (`[stood-still]`, `tests/browser/helpers/stood-still.mjs`).
A failed test also names every notification its pages showed
and their console errors (`tests/browser/helpers/what-pages-said.mjs`); a spec
that asserts what was said reads the same record (`notificationsShown`,
`notificationsMark`, `whenNotified`), never a recorder of its own. An error a
page passes to the console reaches every listener by its name, message, frames
and cause, the same words in every engine (`tests/browser/helpers/console-words.mjs`).

A new browser spec must take its origins from `tests/browser/helpers/origins.mjs`
rather than writing an address down; `tests/browser-test-port-contract.test.mjs`
fails on a reintroduced literal.

### Checked by hand

Automated coverage does not replace manual smoke testing of the interactive
surface. Run through this checklist for any change a user can see:
- load a dataset (local-demo or local-user)
- switch categorical/continuous/gene fields
- apply filters and confirm visibility updates
- create highlights and switch highlight pages
- create a snapshot view (“Keep view”) and confirm multiview works
- undo and redo a few steps in **State › History**, and save and load a `.cellucid-session`
- run at least one analysis plot
- export a PNG and an SVG

More detailed checklist:
- `cellucid-python/docs/user_guide/web_app/p_developer_docs/14_testing_ci_and_release_process.md`

---

## PR guidelines

- Keep PRs small and focused (one feature/bugfix).
- Include:
  - what changed
  - why it changed
  - how to verify (exact steps, dataset if possible)
- If you changed a user-visible workflow, update docs in `cellucid-python/docs/`.
- Do not attach private datasets or tokens to PRs/issues.
