# Tests of the web app

What to run when, and the rules a test keeps: `CONTRIBUTING.md`, "Testing &
validation" and "Comments say what the code does". Why the suite is built this
way: developer doc 38
(`cellucid-python/docs/user_guide/web_app/p_developer_docs/38_decisions_testing_and_hosted_runners/index.md`).

| Here | What it is | Run by |
| --- | --- | --- |
| `*.test.mjs` | The contract tests, in Node: what a module answers. One file holds one behaviour or one module's contract. | `npm test`; one file: `node scripts/run-web-tests.mjs tests/<name>.test.mjs` |
| `*.mjs` without `.test` | A test body that several numbered files run in shares (`anndata-in-place-crashes.mjs`, `history-tree-properties.mjs`, and those that share by the test, `helpers/test-shares.mjs`), or a stand-in page (`history-fake-page.mjs`). | the files that import it |
| `browser/*.spec.mjs` | The Playwright specs: what a person does, or what only an engine can show. They import `test` from `browser/helpers/test.mjs`, never from Playwright. | `npm run test:browser -- --project=<engine> <file>` |
| `browser/live-agents/` | The chat bar with a real model and the owner's keys. It costs money and no suite runs it. | `npm run test:live-agents` |
| `browser/fixtures/` | The datasets and catalogs the specs open (`browser/fixtures/README.md`). | |
| `helpers/`, `browser/helpers/` | What tests share; each module's header says what it stands in for. | |
| `fixtures/` | Committed inputs and expected results. Almost every file is written by a script: `scripts/README.md` names it. Several are copied byte for byte into the sibling repositories (`scripts/shared-files.mjs`). | never edited by hand |
| `stress/` | The history at scale: measures, asserts no figure (`stress/RESULTS.md`). | `npm run stress:history` |

## Finding the test of something

- **By name.** A file starts with its area: `analysis-`, `compute-`,
  `numerics-`, `history-`, `session-`, `anndata-`, `community-annotation-`,
  `figure-export-`, `subsample-`, `viewer-`. `*-contract` pins what a module
  promises its callers; `compute-validation-<method>` holds a Compute method's
  numbers to its reference.
- **What must hold whatever the data.** `compute-properties` and
  `analysis-properties` change small drawn data in ways that must change
  nothing (another order of the cells, the genes, the groups or the samples,
  A against B, a scale) and need no reference. A failing case is made smaller
  and said with its seed. `npm test` tries a few seeds, always the same; after a
  change of a method or a test, try many by hand:
  `CELLUCID_PROPERTY_SEEDS=2000 node --test tests/analysis-properties.test.mjs`
  (Compute's methods: 30 seeds).
- **What must hold whatever breaks.** `browser/fault-walk.spec.mjs` walks the main
  roads (open, color by a gene, an analysis, a chain of computations) while a
  door to the world fails: a worker, the browser's storage, memory, the WebGL
  context (`helpers/fault-doors.mjs`), or a host's answer
  (`browser/helpers/network-host.mjs`, `breakAnswers`). What was asked ends
  with the right value or a sentence, and asked again gives the value. The
  suite tries the few that hang or lie most easily; after a change of what
  reads, keeps or computes, fail every door at its first, second, … passage by
  hand: `CELLUCID_FAULT_WALK=genes npm run test:browser -- --project=chromium fault-walk.spec.mjs`
  (a road, or `all`; the spec's header).
- **By module.** `grep -l "<module>.js" tests/*.test.mjs tests/browser/*.spec.mjs`.
- **By area.** "Where to change X" in `assets/js/ARCHITECTURE.md` (for Compute, in
  `assets/js/app/compute/README.md`) names the test beside the module
  where one test holds the behaviour, and each folder's README names the tests
  of its modules.

## When a picture differs

A pixel-parity spec compares two draws byte for byte, with no tolerance
(`browser/helpers/pixel-parity.mjs`; `settled-frame.mjs` says when a software
renderer's picture is settled). Its message gives how many pixels differ, by
how much and where; the screenshots and the trace are in
`test-results/<port>/<run>/`. What draws what is in
`assets/js/rendering/README.md` and the developer docs' records 28 (rendering
layers) and 38 (renderers of the test machines).

## Adding one

- Extend the file that already holds the behaviour. A new file needs a
  behaviour no file holds.
- A contract test first; a browser spec only for what a person does or an
  engine alone shows.
- A press of Tab that must reach the next button is
  `page.keyboard.press(tabKey(browserName))`
  (`browser/helpers/dialog-keys.mjs`). With a bare Tab, WebKit on a Mac passes
  over buttons and links; the gate's WebKit, on Linux, does not, so only
  GitHub's Mac fails. A bare Tab is for leaving a field.
- The short sets (`npm run test:core`, the smoke specs) are the lists of
  `scripts/test-suites.mjs`; a file joins one only in the place of another, or
  for a layer that has none.
- Tests over the whole tree (layers, exports, comments, one implementation,
  the maps' names) already exist: `module-layers-contract`,
  `module-exports-contract`, `comment-history-contract`,
  `one-implementation-contract`, `map-names-contract`, `interface-words-contract`
  (one word for a history), `fixture-generators-contract` (what keeps each
  written fixture current). Three hold the tests
  themselves: `refusal-codes-contract` (a refusal is told apart by its code,
  never by its words), `source-reads-contract` (no test reads a product file's
  text) and `fixed-waits-contract` (no wait of a set length).
