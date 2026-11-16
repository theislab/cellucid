# `numerics/`: the numeric library (L0)

The app's own numeric code: pure functions over typed arrays, importable from
any worker and from Node, with no knowledge of the app. A module here imports
only other `numerics/` modules and `utils/`. No third-party numeric code is
used, at run time or compiled in.

## Owns

| Path | What it is |
| --- | --- |
| `program.js` | What a **kernel program** is, and every check of one (`defineProgram`, `shapeOf`, `buffersOf`, `startPlan`, `mergeParts`, `workOf`). A program is a kernel written so that the same text runs in one thread, on a gang of workers that share memory and on a gang that does not, with the same bytes out |
| `rng.js` | Random numbers a kernel may draw: integer mixing only. Draws by position (`key3`, `draw`) for work that runs on several threads, a sequential stream (`makeStream`) for a kernel of one thread |
| `det-math.js` | `exp`, `log`, `log1p` and `expm1` that answer the same bits in every engine (FreeBSD msun's, statement for statement, with exactly rounded operations only), and `tablePow`, a table-driven power to float32 accuracy with its tables (`POW_TABLE`) for a loop that writes it out. What a kernel computes these with, and the expression transform's logarithm (`data/expression-transform.js`) |
| `linalg/sym-eigen.js` | The eigenpairs of a small symmetric matrix by cyclic Jacobi rotations, in one order and with one sign rule (`symmetricEigen`) |
| `programs/index.js` | `PROGRAMS`: every program of the app, said once |
| `programs/neighbor-search.js` | The approximate neighbour search (a locality order, a random-projection forest, rounds on a frozen snapshot, its own recall on an exact sample), and the rule that sets its parameters and says when the exact search is used instead (`neighborSearchParams`, `neighborProgramFor`) |
| `programs/neighbor-exact.js` | The exact neighbour search: the same outputs by comparing every pair; its kernel is the one the approximate search measures its recall with |
| `programs/fuzzy-graph.js` | The neighbour graph's weights from the lists: UMAP's fuzzy simplicial set, exactly symmetric with ascending columns (`obsp['connectivities']`), and the lists as scanpy's matrix of distances (`obsp['distances']`) |
| `programs/graph-input.js` | A weighted graph as a program reads one (its three buffers, its entries counted by its last row pointer), shared by the layout and the clustering |
| `programs/umap-layout.js` | The UMAP layout in 2 or 3 dimensions: a start from the latent's principal components, then epochs on per-epoch snapshots with draws by position; and the curve of a `min_dist` and a `spread` (`umapCurve`) |
| `programs/leiden.js` | Leiden clusters for modularity with a resolution: a ladder of resolutions one a unit, a subset's induced subgraph, a vertex's own weight apart from its rows |
| `scripts/wasm-numerics/neighbors.c` (outside this folder: the site serves no C) | The neighbour programs' kernels in C, built by `scripts/build-wasm-numerics.mjs` into `assets/wasm/numerics.wasm` (a 32-bit memory) and `numerics64.wasm` (a 64-bit one): no static data, no stack, one imported shared memory |
| `wasm/neighbors-twin.js` | The same kernels in JavaScript, summing in the kernels' lane order: the oracle the binaries are compared with bit for bit, never a run-time path |
| `engine/` | How a program runs: `inline.js` (one thread), `member.js` (one worker of a gang), `gang.js` (who starts and stops the workers), `control.js` (the shared control block and its barrier), `layout.js` (where the buffers lie; a chain's one arena), `chain.js` (a chain of steps, planned: workers, bytes, layout), `handoff.js` (an array handed to or from a run without the page holding it). `engine/README.md` is the guide for writing a program |

## Entry points

- **Writing a kernel:** `engine/README.md`, "Writing a program". A new kernel
  is one file in `programs/` and one line in `programs/index.js`.
- **Running one in a test or a script:** `runInline(program, { params, inputs })`
  (`engine/inline.js`).
- **Running one from the page:** `app/worker-pool/kernel-run.js` (`priceChain`,
  `openChain`, `runKernel`), which plans a chain (`engine/chain.js`
  `planChain`), holds a gang of the page's pool and runs each step with
  `runGang(program, …)` (`engine/gang.js`); a pool worker answers a member's
  start with `runMember(start, …)` (`engine/member.js`).

## Invariants

- **The same bytes whoever runs the work.** A result depends on the inputs
  and the parameters, never on the number of workers, on which worker ran a
  unit, on the transport or on the browser engine. It holds by construction:
  - a unit of work is a piece of the data (`units(S)`), and any worker may
    run any unit;
  - a unit reads the inputs and what earlier phase calls wrote, and writes
    only what it declared (`writes`); what several units hand back is merged
    in unit order;
  - arithmetic is `+ − × ÷`, `Math.sqrt`, `Math.fround` and integer
    operations, which every engine rounds the same way. No `Math.exp`,
    `Math.log`, `Math.pow` or other function an engine is free to compute
    its own way: `det-math.js` has the elementary functions, built from
    those operations alone;
  - random draws are functions of a seed and a position (`rng.js`), with no
    state shared between threads;
  - where an order is chosen, ties go to the smaller index;
  - the amount of work is fixed by the parameters or by a rule on merged
    numbers, which are the same in every worker.
- **A program never asks how many workers run it**, and its plan reads only
  the run's shape, its parameters and the merged numbers of its calls.
- **No engine takes a path of its own**: nothing here reads an engine's name.
- **Every program is in `PROGRAMS`** and gives examples; the comparison runs
  them.
- **A WebAssembly kernel has a twin and no state of its own.** Every array is
  a pointer argument into the run's arena (the workers of a run share one
  memory), a kernel is written once for a 32-bit and a 64-bit memory, and
  what it computes is what `wasm/neighbors-twin.js` computes. The binaries
  are never edited and no digest of them is kept:
  `node scripts/build-wasm-numerics.mjs --check` rebuilds and compares.

## Tests

| File | Holds |
| --- | --- |
| `tests/numerics-programs.test.mjs` | Every example of every program of `PROGRAMS` (and of the toy programs): one thread with the write guard, units reversed, gangs of 2 and 3 threads on shared memory and 3 on handed-over buffers, the WebAssembly kernels against their twin. All compared with each other, byte for byte; no stored value |
| `tests/numerics-neighbors.test.mjs` | What the neighbour programs' bytes are: the exact search against a brute-force search, every row of the approximate search and the recall it reports, the 64-bit module against the 32-bit one, the modules against a rebuild, the parameter rule |
| `tests/numerics-det-math.test.mjs` | The elementary functions: msun's bits on the reference vectors that C wrote (`scripts/generate-det-math-reference.mjs`), under one unit in the last place from the true value (computed in integers, `tests/helpers/exact-functions.mjs`), the edges of each range, `tablePow` within its stated error |
| `tests/numerics-linalg.test.mjs` | The symmetric eigen solver: exact small cases, `A·v = λ·v` at the sizes a latent has, the order of the pairs and the sign of a vector |
| `tests/numerics-graph.test.mjs` | What the graph's bytes are: umap-learn's `fuzzy_simplicial_set` within one float32 step on the same lists, what scanpy's `pp.neighbors` writes from the same latent, exact symmetry, short rows, the weights of what the approximate search writes |
| `tests/numerics-umap.test.mjs` | What a layout is: umap-learn's curve parameters, the start, one epoch worked out with `tablePow`, the firings a schedule has, and trustworthiness within 0.005 of umap-learn's layout of the same graph and start |
| `tests/numerics-leiden.test.mjs` | What the clusters are: graphs whose clusters are known, the reported quality against the modularity of the labels, Louvain (networkx) and the planted groups on a reference graph, a ladder against its resolutions alone, a subset against its induced subgraph |
| `tests/numerics-engine-contract.test.mjs` | The protocol itself, on toy programs (`tests/helpers/toy-programs.mjs`): a malformed program refused by name, the write guard, the reversed order, a stop, a unit that throws, both transports, progress, a chain's layout, an array handed over a port within the receiver's credit, the random numbers |
| `tests/kernel-run-contract.test.mjs`, `tests/browser/compute-determinism.spec.mjs` | The programs through the page's worker pool, in Node and in each browser engine (`app/worker-pool/README.md`) |
