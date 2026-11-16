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
| `worker-pool.js` | `WorkerPool`: the workers (one a core less two, `analysisPoolSize`), a task's life (queued, paced, running, cancelled, its worker replaced), state runs keep in the workers (`retainAs`), idle retirement, and **gangs** (`holdGang`): the workers that run one kernel program together, held for a chain of runs |
| `pool-worker.js` | The worker script. It answers an analysis task (`../analysis/operations/worker-tasks.js`) or runs as one member of a gang (`numerics/engine/member.js`), and goes back to its own tasks between a kernel's units |
| `task-types.js` | The task types of a kernel run, as the pool posts them and the worker answers them: a member's run (`KERNEL_RUN`), a message one member posted for another, passed on by the page (`KERNEL_PASS`), and letting go of what a worker keeps for a chain (`KERNEL_RELEASE`) |
| `kernel-run.js` | Kernel programs from the page: `priceChain` (what a chain of steps costs here, before it starts), `openChain` → `chain.run(i, …)` → `chain.close()` (the steps of one computation, in one arena, on one gang), `runKernel` (one program on arrays the page holds) |
| `frame-watch.js` | The page's frames while a program runs, what of each the page made late itself (its thread held, a frame of its own being drawn), and the workers a gang takes as the rest taught |

## Entry points

- **An analysis task:** `getWorkerPool().execute(type, payload, { signal })`,
  `executeOnWorker`, `broadcast` (through `../analysis/operations/compute-manager.js`).
- **A kernel program:** `priceChain(steps)`, then `openChain(steps)`. A step is
  `{ program, params, inputLengths, links }`: `inputLengths` the elements of
  each input the caller hands over (an upper bound where the count is not
  known yet), `links` the inputs that read an earlier step's output in place
  (`{ [input]: { step, output } }`). `chain.run(i, { inputs, signal,
  onProgress })` runs step `i`; `inputs[name](target, signal)` is a function
  handed an `ArrayHandoff` (`numerics/engine/handoff.js`) that has it filled
  (and stops when its signal aborts: the run stopped or failed), and the run
  answers each output as a handoff. The page passes handoffs on (to the
  reader worker, which fills and stores); it holds no array itself.

## Invariants

- **One implementation, two transports.** A cross-origin isolated page
  shares memory with its workers; any other page hands buffers over between
  workers. The programs, the plan and the bytes that come out are the same
  (`tests/browser/compute-determinism.spec.mjs`).
- **A price is the plan a run follows** (`numerics/engine/chain.js`): the
  workers, the bytes held at the peak and the layout are computed once, by
  the same function, for the price and for the run.
- **A price's time is of the workers the run would take.** A phase's
  measured time is kept by the number of workers it ran on, since how it
  changes with them differs by phase and transport; a price on a number of
  workers no run was on is fitted to the numbers that were and says it is an
  estimate (`estimated`), as a price from a program's stated rates does.
- **Nothing is refused for its size.** A price names a `limit` (the memory
  the page may use, a 64-bit WebAssembly memory the browser lacks); the run
  is the person's to start. An allocation the engine refuses is the limit.
- **A chain's memory is counted while it is open** (the `'compute'` part of
  the working set), at its real peak: the arena is laid out for every step
  before the first runs, and reused step after step. While shared memory
  lives, the browser's own measurement of the page is not taken
  (`holdMeasuredSamples`): it counts a shared buffer once a thread.
- **The page takes part in no round's work.** On shared memory a gang's
  members meet in the memory, and the page hears progress and the answer. On
  handed-over buffers it also passes each message one member posts for
  another on to that member's worker, its buffers transferred as they came:
  it reads, copies and keeps nothing of them (a port between two workers is
  not inside the page's process in every engine, and its traffic then holds
  up the page's frames; measured: Compute's decision record).
- **A task sent to a member is answered while its kernel runs**, and a held
  worker is never replaced or retired: on a page that shares no memory it
  holds its part of the run.
- **The worker count follows the machine, never an engine's name**: the
  pool's size, what each program takes, the memory the page may use, and the
  page's own frames (`frame-watch.js`). The result is the same at any count.
- **Only a frame the page waited for teaches the count.** What held the
  page's thread inside a late frame (a task, its style and layout, a frame
  drawn on the thread) is taken off it, and a frame that closes while the
  viewer's own drawing is on the GPU is not judged: a person who colors the
  view or takes a step back while a program runs lowers no later run.

## Tests

| File | Holds |
| --- | --- |
| `tests/kernel-run-contract.test.mjs` | Runs, chains, prices, stops and tasks during a gang, on real threads, on both transports; the pool's gangs; the frame rule and its watch on a simulated thread (a frame the page waited for, one its own work held, one behind its own drawing) |
| `tests/browser/compute-determinism.spec.mjs` | Every example of every program in an engine: one worker and eight, shared memory and handed-over buffers, one result; `node scripts/compare-determinism.mjs` holds the engines to one result |
| `tests/worker-pool-dispatch-pacing.test.mjs`, `tests/analysis-worker-context-release.test.mjs`, `tests/genes-panel-worker-lifecycle.test.mjs`, `tests/worker-idle-retirement-contract.test.mjs` | The pool for its analysis callers |

## Decision records

`cellucid-python/docs/user_guide/web_app/p_developer_docs/37_decisions_analysis.md`
(the pool for analyses), `27_decisions_memory_model.md` (what is counted),
and Compute's own record for the engine, the transports, the worker count
and what was measured.
