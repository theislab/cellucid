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

A test that fails here is red at once. In CI it runs again alone first, and one
that then passes is **unstable**: listed, and worked off before the next push
(`CONTRIBUTING.md`, "Unstable tests are worked off";
`python3 scripts/list-unstable-tests.py`).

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
- The short sets (`npm run test:core`, the smoke specs) are the lists of
  `scripts/test-suites.mjs`; a file joins one only in the place of another, or
  for a layer that has none.
- What macOS and Windows are asked is `scripts/lib/system-specs.mjs`: group by
  group what the system decides (keys and focus, pictures, how tall a line is,
  files, …), with the specs whose answer depends on it. A push runs each
  group's `push` there (the sets `mac` and `windows`), the nightly the rest
  (`mac-night`, `windows-night`). A new spec that touches such a thing fails
  `tests/system-specs-contract.test.mjs`, which names it and the group. Then:
  - name it under `night` where a Mac or Windows can answer otherwise than Linux,
    and under `push` once it was red there alone;
  - name it under `apart`, with the reason, where it only passes by: the app's
    own logic is the same on every system, and Linux answers it.
  Some groups take every spec that touches them (`TOLD`): nothing to do there.
  Firefox on macOS runs few on purpose: it has no graphics card on a hosted Mac
  and draws a frame in seconds.
- Two sets are rules, which a new file joins by what it imports: the browser specs
  that need the real packages or a published sample (`packages`,
  `scripts/lib/package-specs.mjs`), and the contract files that ask something of
  the machine (`npm test -- --of-the-machine`, `scripts/lib/machine-contracts.mjs`:
  a process, a port, files written or listed, a clock), which are what a push runs
  of the contracts on macOS. A contract about what a system does its own way asks
  the system in its own source, not only through a helper.
- Tests over the whole tree (layers, exports, comments, one implementation,
  the maps' names) already exist: `module-layers-contract`,
  `module-exports-contract`, `comment-history-contract`,
  `one-implementation-contract`, `map-names-contract`, `interface-words-contract`
  (one word for a history), `fixture-generators-contract` (what keeps each
  written fixture current). Two hold the tests themselves besides those below:
  `refusal-codes-contract` (a refusal is told apart by its code, never by its
  words) and `source-reads-contract` (no test reads a product file's text).

### A test that never stumbles

Most red runs on GitHub come from a test that takes the machine it was written
on for granted. These are the ten habits against it. In brackets is the
contract that refuses the mistake and says what to write instead; the rest
shows in the rounds below the list.

1. **See what a step began before you take the next.** After a press wait for
   what it opens (`toBeVisible()`), after Escape for it to be gone, before a
   reload for what was changed to be kept (`whenHistoryKept`); begin to wait for
   a download before the press that brings it. (`unseen-steps-contract`)
2. **Ask until it holds.** `await expect(locator).toHaveText(…)`,
   `expect.poll(…)`, `until(…)`: never one look, a pause, or a number of turns.
   (`unseen-steps-contract`, `fixed-waits-contract`,
   `browser-spec-counted-waits-contract`) A value your own script reads from the
   page once is not found by them: poll it. A poll ends at the first throw, so
   its question answers undefined while there is nothing yet (`find(…)?.label`).
3. **Count work, do not time it.** Calls, tasks, frames drawn. A test that has
   to compare a time is tagged `BROWSER_ALONE_TAG` and runs in no push.
   (`test-suites-contract`) A contract test sets no time limit of its own: the
   runner finds one that hangs. (`fixed-waits-contract`)
4. **Hold what the machine decides.** The speed a plan weighs
   (`helpers/machine-at-rest.mjs`, `browser/helpers/device.mjs`); the size,
   background and camera a picture needs. A stand-in clock begins at the real one
   (`performance.now() + …`), which may be past any number you write. That
   nothing holds a thing is asked with `letGo` (`helpers/collect-garbage.mjs`).
   (`fixed-waits-contract`) What an engine does until it has optimized the code
   (the bytes a heap allocates) is judged by the least of several runs, not by
   one after a warm-up (`numerics-held-memory-contract.mjs`, `leastOfRuns`).
5. **Read a notice from the record, not from the screen.** It leaves by itself,
   and it stands over the plot: `notificationsShown`, and
   `screenshot(WITHOUT_NOTICES)` for pixels
   (`browser/helpers/what-pages-said.mjs`). That something was never said is
   always asked of the record: a card that said it may have left. Where what
   stands on screen is the subject, name your card by its words, or begin with
   none there (`clearNotices`): a slow opening's cards still stand.
   (`uncleared-notices-contract`)
6. **Write for three systems.** `fileURLToPath()` for a path, `relativePath()`
   for a name, `runChild()` for a process, `listen(0)` for a port
   (`listenForBrowsers()` where a page opens it); sort what `opendir`, `find` or
   git lists. (`other-systems-contract`; `npm run test:elsewhere -- windows` and
   `-- macos` run the suite as they would)
7. **Write for a Mac.** A Tab that must reach a button is
   `tabKey(browserName)` (`browser/helpers/dialog-keys.mjs`), a shortcut's key
   is `ControlOrMeta`. WebKit on Linux gives the focus as Safari does
   (`browser/helpers/mac-webkit.mjs`), so a bare Tab, which is for leaving a
   field, fails here too. A spec that reads a picture, a letter or a shader's
   numbers also runs with `CELLUCID_BROWSER_LIKE=mac`, as the gate runs all in
   WebKit; one whose shortcut the app tells by the system (`isApplePlatform`)
   also in Chromium.
8. **Take real files.** A sibling repository's with `siblingFile()`
   (`helpers/sibling-file.mjs`): it fails where GitHub does not fetch that file.
   Where a test plants a file or a record that the repository also has, it
   takes the real one and changes what it needs, or calls what writes it
   (`helpers/part-records.mjs`): one made by hand has the shape you remember,
   and the test passes over the fault.
9. **Keep it short.** A test that needs more than half its limit here runs out
   of it on a slower machine: split it, and never let one `page.evaluate()` hold
   the page for minutes. `python3 scripts/list-heavy-contract-tests.py` names a
   contract file that costs too much.
10. **Mend the cause.** Not with a longer limit, a pause or another try. If the
    app is what stumbled, mend the app. A failure only GitHub showed comes with
    the check that shows it here from now on.

Then let it stumble here, not there: `npm run test:browser:repeat -- <spec>`
runs a spec five times in every engine, and on the development server
`gate.sh --as-hosted all --specs <spec>` holds the storage, the workers, the
page and the test back in turn. The reasons and the longer rules are in the
developer docs, "Testing, CI, and release process".
