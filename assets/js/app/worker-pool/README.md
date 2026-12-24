# `app/worker-pool/`: the page's worker pool, and kernel programs run from the page (L4)

One pool of workers does all CPU work of the page side: the analyses' tasks
and the kernel programs of Compute. It is one pool so that the two share the
cores under one size rule, one idle rule and one memory count, instead of
two pools each sized for the whole machine. (The AnnData reader worker has
a pool of its own for decoding chunks, `formats/io/decode-pool.js`: its
workers are started by the reader thread so that chunk bytes never cross the
page.)

## Owns

| Module | What it is |
| --- | --- |
| `worker-pool.js` | `WorkerPool`: the workers (one a core less two, `analysisPoolSize`), a task's life (queued, paced, running, cancelled, its worker replaced), state runs keep in the workers (`retainAs`: sent to a worker started in a slot's place before its other tasks, unless its own task for that slot is still queued), idle retirement, its workers started one a frame (`yieldToFrame`, at its start and when a gang's are started again), and none while the page is being left (`utils/page-leave.js` `untilPageStays`: they are the pool's own schedule), and **gangs** (`holdGang`): the workers that run one kernel program together, held for a chain of runs; `startWaitMs`, what a task asked a moment from now waits for the workers to start: all of a start not begun, what is left then of one under way; each start timed, and a start of n workers priced at n times what the latest took a worker here, else what one took on this machine (`workerStartMs`, kept across visits under `cellucid:worker-start:v1`), else the stated time |
| `pool-worker.js` | The worker script. It answers an analysis task (`../analysis/operations/worker-tasks.js`) or runs as one member of a gang (`numerics/engine/member.js`), and goes back to its own tasks between a kernel's units |
| `task-types.js` | The task types of a kernel run, as the pool posts them and the worker answers them: a member's run (`KERNEL_RUN`), and a message for a member passed on by the page (`KERNEL_PASS`: one another member posted, or a piece of a stream) |
| `kernel-run.js` | Kernel programs from the page: `priceChainSteps` (what a chain of steps costs here, before it starts; `{bounded}`: a chain whose lengths are the most a step can make says its limit as what it may need at most), `openChain` → `chain.run(i, …)` → `chain.close()` (the steps of one computation, in one arena the gang's workers hold, on one gang, whose workers are ended at the close to give the arena back), `runKernel` (one program on arrays the page holds); a price counts the pool's start where its workers do not run when the chain opens (`startMs`: what is left then of a start under way, `priceChainSteps(steps, {opensAfterMs})`), each phase by its calls and count from the runs this machine measured, placed between them by its stated parts (a part a run, with the program's warm-up of the phase, `warmup`; a part a call and a member of the gang past the first, and a part a partial value the call merges, `STATED_PHASE_NS`; and the program's rate a count; a phase quicker than the clock measured, not dropped; work done inside another phase kept apart from it), each exchange of owned state a time and a byte (`HANDED_EXCHANGE_NS` before one is measured), and a remake as after its chain closes (`priceChainSteps(steps, {ownBytes})`); what the reader spent on an entry and on a decoded byte of each stream it filled is noted for the price of the next pass (`passEntryNs`, `passIntakeNs`); a stream a step reads on more than one traversal is held resident where the room holds a traversal at the same workers (`residentPlan`), and the price says it (`residentBytes`, each step's `reads`); a phase whose work the data decide is priced at its most and the chain's price says so (`upTo`), and a run is noted at the work it did (`noteKernelRuns` hands `workOf` the run's summary), so a run that stops early teaches the true rate, and the same result made again on the page is priced at the work its run did (the step's `recipe`, `doneOf`); a size priced from the measurements nearest it, never less for a larger size (`utils/measured-times.js` `nearestMeasuredMs`: medians, a running maximum, the line between two measured sizes, the nearest scaled by the stated time outside them); a chain of a share of the cells is planned with the choices of the same chain on every cell (`priceChainSteps(steps, {whole})`, `openChain(steps, {whole})`: no more workers, no stream held that the whole's plan does not hold), so a share never costs more time, memory or download than a larger share (`planFor`); where every cell fits the room on no number of workers, a share is planned as it is alone, and only its memory may then be more than a larger share's |
| `pace-measure.js` | This machine's pace before anything large ran on it (`learnMachinePace`): one short run of Leiden on a small graph, once the page is idle, which `kernel-run.js` (`measureKernelPace`) keeps among what the runs say of the pace, until larger ones outweigh it; a chain that opens stops it |
| `frame-watch.js` | The page's frames while a program runs, what of each the page made late itself (its thread held, a frame of its own being drawn), how long it waits for one in a typical second of the runs, and the workers the next gang takes by it |

## Entry points

- **An analysis task:** `getWorkerPool().execute(type, payload, { signal })`,
  `executeOnWorker`, `broadcast` (through `../analysis/operations/compute-manager.js`).
- **A kernel program:** `priceChainSteps(steps)`, then `openChain(steps)` (each with
  `{whole}`, the same chain on every cell of the dataset, where the steps are
  of a share of the cells: `app/compute/price.js` `wholeOf`). A step is
  `{ program, params, inputLengths, links }`: `inputLengths` the elements of
  each input the caller hands over (an upper bound where the count is not
  known yet), `links` the inputs that read an earlier step's output in place
  (`{ [input]: { step, output } }`). `chain.run(i, { inputs, signal,
  onProgress })` runs step `i`; `inputs[name](target, signal)` is a function
  handed an `ArrayHandoff` (`numerics/engine/handoff.js`) that has it filled
  (and stops when its signal aborts: the run stopped or failed), and the run
  answers each output as a handoff (a port to the gang's first member). The
  page passes handoffs on (to the reader worker, which fills and stores); it
  holds no array itself.
- **A stream** (a step's input read in blocks while it runs): the step
  request names its cut (`streams: { X: { integers, plan, slots? } }`), and
  `inputs.X(target, signal)` fills it through the target (`StreamTarget`:
  its cloneable `wire`, `deliver`, and `free`, which the filler sets to hear
  the gang's release). The filler posts each block in pieces, which
  `target.deliver` passes to the gang's first member, on both transports.
  `fillStream` fills one from blocks this thread holds;
  `runKernel` takes such blocks (`BlockSource`) as a stream's input. A step
  that reads a stream is priced traversal by traversal: the longer of its
  share of the phases that read the stream and what its request says the
  reader takes for that traversal (`streams.X.readMs(t)`), plus the phases
  that read none; a traversal after the first of a stream held resident has
  no read term, and one of a pass held in part takes the blocks held, then
  the rest, each the longer of its own two.

## Invariants

- **One implementation, two transports.** A cross-origin isolated page
  shares memory with its workers; any other page hands buffers over between
  workers. The programs, the plan and the bytes that come out are the same
  (`tests/browser/compute-determinism-*.spec.mjs`).
- **A price is the plan a run follows** (`numerics/engine/chain.js`): the
  workers, the bytes held at the peak and the layout are computed once, by
  the same function, for the price and for the run.
- **A price's time is of the workers the run would take.** A phase's
  measured runs are kept by the number of workers they ran on, since how
  its time changes with them differs by phase and transport; a price on a
  number of workers no run was on is fitted to the numbers that were and
  says it is an estimate (`estimated`), as a price from a program's stated
  rates does. A phase quicker than the worker's clock can tell is measured
  at 0 and kept: it is a measurement. A phase that does another's work
  inside its calls (`numerics/program.js` `workWithinOf`) is kept at its own
  time, less that work as the other phase's runs price it, and priced with
  it added back.
- **A shape is priced from the runs around it, and never less for a larger
  one.** A phase's runs are kept with the calls and the count its work
  stated (`kernelRuns`); the measured shapes are ordered by what the engine
  states a run and a call cost and the program states a count, each no
  less than one stated cheaper, and a shape between two is priced at its
  stated time times their ratios of time to stated time, interpolated
  geometrically: a shape the page ran at what it took, and a share never
  above a larger share. What does not grow with a phase's count (its code
  made ready on workers each chain starts anew, each call's barrier) prices
  small runs, and a large run's rate prices large ones.
- **Nothing is refused for its size.** A price names a `limit` (the memory
  the page may use, a 64-bit WebAssembly memory the browser lacks); the run
  is the person's to start. An allocation the engine refuses is the limit.
- **The memory a chain holds is the memory counted.** Its arena is made and
  held by the gang's workers alone, on both transports: the page and the
  reader worker are never posted it, so ending the workers gives every byte
  back at once (a buffer an idle thread let go would live until its
  collector came to it, uncounted). It is counted from the chain's opening
  until its workers are ended (the `'compute'` part of the working set), at
  its real peak: the arena is laid out for every step before the first
  runs, and reused step after step. While shared memory lives, the
  browser's own measurement of the page is not taken
  (`holdMeasuredSamples`): it counts a shared buffer once a thread.
- **The page takes part in no round's work.** On shared memory a gang's
  members meet in the memory, and the page hears progress and the answer. It
  passes each piece of a stream's block to the member it is for (on shared
  memory the first; handed over, each member its own share of the block),
  and on handed-over buffers each message one member posts for another on
  to that member's worker, its buffers transferred as they came:
  it reads, copies and keeps nothing of them (a port between two workers is
  not inside the page's process in every engine, and its traffic then holds
  up the page's frames; measured: Compute's decision record). Each buffer it
  passes holds at most `PASSED_PIECE_BYTES` (`numerics/engine/handoff.js`)
  and only bytes its sender wrote for the gang: the page counts a buffer it
  passes as its own memory until its collector runs, and a longer one
  starts a full collection on its thread.
- **A task sent to a member is answered while its kernel runs**, and a held
  worker is never replaced or retired: it holds its part of the run, and the
  run's arena. A run is stopped by ending its gang's workers, on both
  transports.
- **A run settles its fills before it answers.** A stream's fill runs
  beside the gang; one that fails stops the run with its own error, and a
  run that ends (its plan may end before the last block), fails or stops
  stops the fill. On every path the run waits for each fill to settle before
  it answers or throws, so no filler writes into an arena the next run uses.
- **A pass takes every core it can use.** A step that reads a stream runs
  on as many workers as any other, while the reader decodes its blocks on
  every decode worker it runs (`formats/io/decode-pool.js`): together they
  may ask for more threads than the machine has cores, which costs less
  than either waiting for the other (measured: developer doc 40, the engine and the worker gang).
- **A stream is read once only where it fits.** A stream a step reads on
  more than one traversal is held whole for the run where the chain, all
  of it counted (once on shared memory; handed over, every member's share
  of each block, the entries its own units read), fits the room the memory
  model leaves the run (`residentPlan`). Handed over, fewer workers leave more
  room for it, so where the most workers would read again what does not fit,
  the run takes as many as are over soonest (`roomPlan`). What fits on none
  is read on every traversal. The plan, its price and the
  memory model count the same bytes (`numerics/engine/chain.js`
  `streamBytes`).
- **The worker count follows the machine, never an engine's name**: the
  pool's size, what each program takes, the memory the page may use, and the
  page's own frames (`frame-watch.js`). The result is the same at any count.
- **Only a frame the page waited for teaches the count.** What held the
  page's thread inside a late frame (a task, its style and layout, a frame
  drawn on the thread) is taken off it, and a frame that closes while the
  viewer's own drawing is on the GPU is not judged: a person who colors the
  view or takes a step back while a program runs lowers no later run.
- **A run is judged by its typical second, and a change of the count is a
  trial.** A gang keeps the page from its frames for as long as it runs, so
  a late frame now and then lowers nothing, however late. Late in most
  seconds, the next gang is half as large; fewer workers that do not help
  are given back, and so are more that make the page late again. So the
  count never falls by one run to a fraction of the pool, always finds its
  way back, and is this page's alone: the next visit starts with every
  worker.

## Tests

| File | Holds |
| --- | --- |
| `tests/kernel-run-contract.test.mjs` | Runs, chains, prices (the workers' start counted down on a clock that stands still: a run opened during a gang's restart waits what its price said), stops and tasks during a gang, on real threads, on both transports; the arena the gang's alone (no message to or from the page holds one), counted until its workers are ended and given back with them, and one the workers' engine refuses failing its run and lowering the allowance; a step that reads a stream (its bytes on every worker of the pool, a fill that fails, a stop mid-stream that ends the workers, the reader's time an entry and a decoded byte, its price traversal by traversal), a stream held resident where the room holds a traversal (its bytes, its slots priced and counted, given back with the workers, a stop while held) and read each time where it does not; the pool's gangs; the frame rule and its watch on a simulated thread (a frame the page waited for, one its own work held, one behind its own drawing; late frames now and then, as traced, and in most seconds; a lowering that helps, one that does not, a raise taken back) |
| `tests/browser/compute-determinism-*.spec.mjs` | Every example of every program in an engine: one worker and eight, shared memory and handed-over buffers, one result; `node scripts/compare-determinism.mjs` holds the engines to one result |
| `tests/worker-pool-dispatch-pacing.test.mjs`, `tests/analysis-worker-context-release.test.mjs`, `tests/genes-panel-worker-lifecycle.test.mjs`, `tests/worker-idle-retirement-contract.test.mjs` | The pool for its analysis callers |

## Decision records

`cellucid-python/docs/user_guide/web_app/p_developer_docs/37_decisions_analysis.md`
(the pool for analyses), `27_decisions_memory_model.md` (what is counted),
and Compute's own record for the engine, the transports, the worker count
and what was measured.
