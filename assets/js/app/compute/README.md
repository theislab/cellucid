# `app/compute/`: computed data in the page

**Owns:** the methods Compute offers with everything derived from them,
the value of the `computed` state domain with everything that keeps the
page in line with it, and a method's action from its dispatch to its step:
the run, the queue, the price and the landing.

| Module | What it is |
| --- | --- |
| `methods/define-method.js`, `methods/index.js` | What a method is (`defineMethod`) and every method, said once (`METHODS`, `METHOD_FAMILIES`, `methodOf`): its options, what it reads and what makes that when it is missing, what it writes, its names, its numbers' labels, its step's label, the scanpy line, the citation and the differences from scanpy. Pure and importable in Node. Its action, agent tool, Python method and R function, its (i) tips (`methodTips`), its kept kind, its section of the docs' reference and its data-guard class are derived from it. |
| `methods/<id>.js` | A method's words. Changing one remakes nothing kept. |
| `kernels/<id>.js` | A method's numbers: the programs it runs, `resolve` (every value a result depends on), `chain` (its engine steps), `elements` (what each output holds) and `summary`. This module and what it imports are the method's code fingerprint (`scripts/kept-code-fingerprints.mjs`, kind `compute:<id>`). |
| `structures.js` | What each kind of computed element is (`STRUCTURES`): its slot, its encoding, what a cell outside the result's scope holds, what landing does with it. The packages read it as `computed-structures.json`. `namingElement` is the element a result is named by (the one that lands). |
| `keys.js` | The name and keys of a result (`decideKeys`): scanpy's keys, a file's key never replaced, an earlier computed result replaced or kept. |
| `recipe.js`, `describe.js` | A result's recipe and its id (`recipeOf`, `recipeId`), and the recipe in words (`recipeRows`). |
| `chain.js` | The engine steps of a run (`runChain`): a method after the one it needs reads that one's arrays where they lie; a kept result computes nothing. |
| `computed-value.js` | The domain's value, as pure functions: `{results, inputs}`, a result joining (`withResult`: it takes the keys it is made under), leaving (`withoutResults`), what two values mount between them (`unionOf`), the reader's requests (`mountRequestsOf`), the part of a value a step made or read (`computedPartMade`, `computedPartRead`, `computedPart`), and the words of a difference (`describeComputed`). A result or an element is found through an index kept with the value object, never by a scan. |
| `computed-data.js` | The page's computed data (`createComputedData({state, getAdapter, refreshView})`, one for the page): the state's set and what the reader presents, the page's side of every mount (the data mapping's choices, the layouts, the obs fields in every view's lists), a view it colors drawn at once (`refreshView`: the legend and the Color by menus, before the action ends), a move's two steps (`arrive`, `settle`), `land(prepared, {show})` for any action that touches `computed`, `remove(ids)`, and the one answer to a result that is not in this browser (`make(id)`, by the maker the run provides). |
| `refs.js` | Which results the tab and each saved state refer to, and the scopes those are computed on, from the `computed` values the history's steps name: what keeps a result's bytes, and the cells of a result that is named and not made, in the dataset's computed store. |
| `actions.js` | Compute on the page (`installCompute`, once, from `main.js`): the implementations of the `compute.*` actions and of the two pushes (`pushes.js`), each method's estimate, and the one handle the Compute rows, the Computed list and a session's load work through (`queue`, `priceRun`, `results`, `result`, `showActions`, `make`). |
| `resolve.js` | What a run reads and writes, resolved against the state shown (`runPlans`): the cells (`cells`: every open cell, the visible ones, a highlight page, categories of a field) as a scope, the array each input names (the mapped one, the best latent by its name, the latent a graph was made from), the methods to run first, the keys and the recipe. Asked by the action's stages, the queue's forecast and the price alike. `recipePlans`: the same for a result made again from its recipe. |
| `run.js` | A method's action in its stages (`requires`, `plan`, `prepare`, the handler) and a result made again on first need (`make`): the run's turn in the queue, the claim in the computed store, the engine chain the run's methods share, the reader handing inputs over and taking outputs, the record, the landing and the step's outcome. What ends a run is said in one sentence, and nothing of it is left. |
| `queue.js` | The page's queue of computations: one runs, the others wait; a run's steps share one ticket. What is running and waiting as plain data (`state()`, `subscribe`), and Cancel. |
| `price.js` | What a run costs before it starts (`priceRun`): the engine's price of its chain, what its reads and its storing took a cell on this page, what it needs first and what it reuses, a limit said with a smaller scope, in one line. Never a refusal for size. |
| `landing.js` | What a landed result does to what is shown, by each element's structure (`STRUCTURES[…].lands`): an embedding enabled, a graph or a latent space mapped when none is, and with Show when done the view in focus showing or colored by it. The rule of Show when done (`attention`, `undisturbed`): a result is shown only to someone still where they were when they asked, and not while a selection gesture they have not let go of is under way (the viewer's `isSelectionGestureActive`). `showActions`: the existing action that shows each element later. |
| `results.js` | The mounted results as rows a person and an agent read: each by its name (`slot/key`), with its state (`ready`, `not-made`, `out-of-date`, `values-changed`, `input-changed`) and the history's reasons. |
| `pushes.js` | An embedding or a neighbor graph a notebook pushed (`embedding.push`, `graph.push`, beside `field.push` for a column): a result of the method `pushed` (`methods/index.js` `PUSHED_METHOD`: no kernel, no action of Compute, no row), its recipe the digests of the arrays pushed, its values stored on its cells' rows in the dataset's computed store and landed through `computed-data.js` `land`, so it is listed, mapped, shown, saved and applied by the code that does so for a computed array. A pushed graph passes the one check of a stored graph (`data/connectivity-edges.js`). The step's parameters hold the arrays (the history's pool keeps them, in memory or in the browser's storage); `make` stores a pushed result again from them when the computed store let it go. |
| `candidates.js` | The arrays a method can read (`latentCandidates`, `graphCandidates`) and the automatic choice among them, said once for the form's selects and for the run's resolver. |
| `rows.js` | The Analysis panel's sections with Compute's rows (`ACCORDION_SECTIONS`): one list for the page and for `analysis.open`. |
| `ui/install.js` | Registers what draws Compute's rows with the accordion, and keeps the count in "Computed (n)". |
| `ui/family-row.js` | A family's row: the Method select, the options' form, the status line (one line of words of a known length: `priceLine`, `queueLineParts`) with the steps and any sentence behind its (i), Run and Cancel. |
| `ui/computed-list.js` | The Computed row: the runs under way, and one row a result (its name, its method, its state) that opens its buttons and details. |

**Invariants:**
- A method is declared once. Nothing names a method by hand where it can be
  derived: `tests/compute-methods-contract.test.mjs` walks `METHODS` and names
  what one lacks.
- A result's bytes are a function of its recipe: a kernel's `elements` reads
  what the recipe holds (the resolved values, the inputs, the keys), never
  the options as they were asked.
- A kernel imports numeric code only. A label, a tip or a sentence in its
  closure would make every kept result again when it is reworded.
- One run computes at a time, and a run's methods share one engine chain:
  the queue's ticket holds it from the run's first method to its last
  action's end, and it is closed before the next run starts.
- A run stopped or failed at any stage leaves nothing: no step, the write
  taken back (`computedAbort`), the chain closed. The steps it already
  landed stay.
- Nothing is claimed or written while an action is planned: its plan is
  short and in order with every other action; the result is claimed when
  the run has its turn.
- A price refuses only what Run itself would refuse, and a share is never
  priced above a larger share.
- A result asked to be shown never takes over the view of someone doing
  something else: it is shown when the view in focus is the one it was asked
  in and no step recorded since changed what a landing can change (the
  landings of computations apart); otherwise it lands as any result, its
  step says `shown: false`, and its row and the run's notification offer
  Show.
- A move, a restore and a landing never compute. A result this browser does
  not hold is mounted and listed as any other; only a read of its values has
  it made, in one place (`computed-data.js` `make`, the reader's
  `setNotMadeHandler`), so no caller of the reader knows a result can be
  missing.
- Mounts take turns, and nothing that reads is awaited inside one: the page's
  side of a mount is synchronous, and what must be read again because of it
  (a view showing an embedding another array replaced, the mapped graph)
  follows outside the turn. A read that waits for a result to be made is
  therefore never waited for by the mount that would let it go on.
- An array leaves the page only after nothing names it: a move drops it at
  `settle`, once the later domains are back, and a removal moves the data
  mapping and the views off it first (`mappingWithout`).
- A file's own fields never move in a view's list when a computed column
  joins or leaves (it is listed after them), so a load of one under way ends
  as it started.
- The computed data is the reader's dataset's, whichever adapter reads it:
  the open dataset's cells read again (in place or as a new reading) keep
  the state's results, and another dataset starts with none
  (`computed-data.js` `current`).
- A result the open file holds (a copy saved with its results says which,
  `uns['cellucid']['computed']`) is the file's: a state that names it is not
  mounted over the file's arrays, the result is made, and its arrays stay
  when the state names it no more (`computed-data.js` `presented`).
- A step of any action whose parameters name a computed array reads that
  part of the computed data, found from the parameter schema
  (`app/actions/param-names.js` `arraysNamed`, the owner's `holds`); an
  analysis run names what its options name in the settings it finds (its
  definition's `names`).

**Read first:** developer doc 40 (Compute); developer doc 17, "Add a Compute
method", for the registry; `app/state/domains/computed.js` for the owner.
