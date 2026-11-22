# `numerics/`: the numeric library (L0)

The app's own numeric code: pure functions over typed arrays, importable from
any worker and from Node, with no knowledge of the app. A module here imports
only other `numerics/` modules and `utils/`. No third-party numeric code is
used, at run time or compiled in.

## Owns

| Path | What it is |
| --- | --- |
| `program.js` | What a **kernel program** is, and every check of one (`defineProgram`, `shapeOf`, `buffersOf`, `startPlan`, `mergeParts`, `workOf`, `workWithinOf`, `checkedStreams`; a unit's declarations told to the sinks an executor keeps, `UnitRead`, `FoldTile`, and its steps, `AGAIN`, `unitStep`: a unit makes nothing). A program is a kernel written so that the same text runs in one thread, on a gang of workers that share memory and on a gang that does not, with the same bytes out; it may read a stream (an input delivered in blocks while it runs) and keep owned state |
| `rng.js` | Random numbers a kernel may draw: integer mixing only. Draws by position (`key3`, `draw`) for work that runs on several threads, a sequential stream (`makeStream`) for a kernel of one thread |
| `det-math.js` | `exp`, `log`, `log1p`, `expm1`, `log2`, `log10`, `pow` and `cbrt` that answer the same bits in every engine (FreeBSD msun's, statement for statement, with exactly rounded operations only); `exponentOf` (⌊log2 \|x\|⌋ from the bits) and `powerOfTwo` (2^k exactly); and `tablePow`, a table-driven power to float32 accuracy with its tables (`POW_TABLE`) for a loop that writes it out; `expOfNonPositive`, `exp`'s bits for an argument at or below 0 at close to `Math.exp`'s cost, for a hot loop such as a Gaussian kernel. What a kernel and the app's statistics and numeric decisions compute these with, and the expression transform's logarithm (`expression-values.js`) |
| `special.js` | The special functions behind every p-value, once each, on det-math: `gammaLn`, the regularized incomplete gamma (`gammaQ`) and beta (`betaRegularized`, with the exact complement), the tails of the normal, Student's t, χ² and F (`normalSurvival`, `tTwoSidedP`, `chiSquaredSurvival`, `fSurvival`), and the polygamma functions with limma's `logmdigamma` and `trigammaInverse`. The analyses import them from here |
| `order-stats.js` | Order statistics, once for the kernels and the analyses: the median selected in place (`medianInPlace`), the median absolute deviation unscaled (`madOf`) and scaled to a normal's standard deviation (`scaledMadOf`, `MAD_NORMAL`), numpy's linear quantile and percentile (`quantileLinear`, `percentileLinear`: R's type 7 with numpy's interpolation), the order of keys from largest to smallest with NaN last and ties to the smaller position (`rankDescending`), and two sorts in place that make nothing, so a program's unit sorts in its own buffers: a range of values ascending in `TypedArray.prototype.sort`'s order (`sortInPlace`), and a range of positions by their keys, by several keys a pass a key (`orderByKey`) |
| `numeric-order.js` | Numbers in order in linear time, exactly the native numeric sort's order (-0 before +0, NaN last), for the app's statistics: a sorted copy (`sortedAscending`), the permutation that sorts (`ascendingOrder`), and the 64-bit radix sort beneath them (`radixSort64`); the analyses' ranks and order statistics and the latent outliers' quantiles |
| `loess.js` | One-predictor local regression as netlib's dloess fits it with the direct surface (`loessFit`, over any range of the points with the same bits, at an offset of the arrays it is handed; `loessWindowOf`, `loessWorkLengthOf`: the design, η and work a fit works in, so it makes nothing a point): the fit of Seurat v3's gene selection. Its window, weights and solver follow `lowesd`, `ehg136` and `ehg127`; where dloess stops it still fits; dloess's AT&T notice is in its header |
| `expression-values.js` | The expression transform's arithmetic: each cell's factor (`cellFactor`, `cellFactorsInto`: `fround(sum / total)`, 0 for a total of 0, NaN for none) and a value in the transform (`transformValue`; `transformRowsInto`, `transformEntriesInto` over arrays the caller owns). What the page's transform (`data/expression-transform.js`) and every kernel that normalizes compute with; a kernel writing it in line is held to `transformValue`, and every program that normalises to `cellFactor` (run, not read), by `tests/expression-transform.test.mjs` |
| `linalg/sym-eigen.js` | The eigenpairs of a small symmetric matrix by Householder tridiagonalisation and implicit QL (`tred2`/`tql2`), in one order and with one sign rule (`symmetricEigen`, in a work a caller hands, `symmetricEigenWorkLength` values: the matrix built at its start, the vectors answered over it and the values at `symmetricEigenValuesAt`, so a solution makes nothing): a layout's start, a PCA's Rayleigh–Ritz step |
| `linalg/householder-qr.js` | The thin QR decomposition of a tall matrix by Householder reflections (`householderQr`, in a work a caller hands again and again, `householderQrWorkLength` values, `Q` and `R` left at `householderQrQAt` and `householderQrRAt`: a decomposition makes nothing), and the scaled `hypot` the small solvers use |
| `pass/` | What a matrix pass is made of: the block form and the canonical entry, the kinds of entries, how a pass is cut, a matrix held in memory as blocks, the per-cell sums, per-gene moments and Pearson residuals every pass program uses (`pass/README.md`) |
| `programs/index.js` | Every program of the app, said once: its id and its module (`loadProgram`, which a worker loads a run's program with and no other; `loadPrograms`, every one) |
| `programs/neighbor-search.js` | The approximate neighbour search (a locality order, a random-projection forest, rounds on a frozen snapshot, its own recall on an exact sample), and the rule that sets its parameters and says when the exact search is used instead (`neighborSearchParams`, `neighborProgramFor`) |
| `programs/neighbor-exact.js` | The exact neighbour search: the same outputs by comparing every pair; its kernel is the one the approximate search measures its recall with |
| `programs/fuzzy-graph.js` | The neighbour graph's weights from the lists: UMAP's fuzzy simplicial set, exactly symmetric with ascending columns (`obsp['connectivities']`), and the lists as scanpy's matrix of distances (`obsp['distances']`) |
| `programs/graph-input.js` | A weighted graph as a program reads one (its three buffers, its entries counted by its last row pointer), shared by the layout and the clustering |
| `programs/umap-layout.js` | The UMAP layout in 2 or 3 dimensions: a start from the latent's principal components, then epochs on per-epoch snapshots with draws by position; and the curve of a `min_dist` and a `spread` (`umapCurve`) |
| `programs/leiden.js` | Leiden clusters for modularity with a resolution: a ladder of resolutions one a unit, a subset's induced subgraph, a vertex's own weight apart from its rows |
| `programs/matrix-totals.js` | The smallest pass program: each cell's total and genes with a value, and some genes' totals, from the matrix read once as a stream, by cells or by genes; the totals step of a chain whose values normalise. It states its rates |
| `programs/qc-pass.js` | scanpy's QC metrics of a matrix in one traversal, by cells or by genes with the same bits: each cell's total, genes, family totals and the sums of its largest values (`pushLargest`, `sumsOfLargest`), each gene's cells, sum and missing values; the medians of the totals and genes |
| `programs/qc-flags.js` | Best Practices' MAD outlier flags from QC metrics columns: cells sorted by group, each (metric, group)'s median, MAD and bounds a unit, the flags in cell ranges; a cell with no total is masked |
| `programs/hvg-pass.js` | Gene selection's read of the matrix: each gene's moments in each batch on one traversal; seurat_v3's loess fit and clips, Pearson's residuals of no count over the distinct totals, the deviance's log shares between traversals; the clipped sums, residual corrections or deviance terms on a second; each flavour's facts from `hvg-flavors.js` |
| `programs/hvg-select.js` | Gene selection's choice: the flavours' per-batch statistics (seurat and cell_ranger's bins and normalised dispersions, the ranks), the batches combined, the genes ordered as scanpy sorts them and exactly the number asked taken among the candidates; the selected positions; each flavour's facts from `hvg-flavors.js` |
| `programs/hvg-flavors.js` | Gene selection's flavours, one row each: what a flavour reads, the pass mode, how its batches combine, its cut-offs, its options, its required statistic, what it writes and orders by, what its summary adds; `flavorOf`, the one place Automatic is resolved. Not a program (it is in no list of programs) |
| `programs/pca-krylov.js` | Principal components of the selected genes by randomized block Krylov iteration, the matrix read as a stream and centred without a copy: log-normalised counts, Pearson residuals or stored values, by cells or by genes in the same bytes; a resident run makes each log1p value once, in place over its count; its QR decompositions, its by-genes readers' cursors and its eigen problem work in its scratch, and on handed-over buffers its sums over the working block fold through the row units that own it (`krylovSizes` the rule of k, the block and the steps) |
| `programs/latent-columns.js` | The first columns of a latent's rows, copied, for a step that reads a latent the run made where it cannot read it as it lies (a search that permutes it, fewer columns than were made) |
| `scripts/wasm-numerics/neighbors.c` (outside this folder: the site serves no C) | The neighbour programs' kernels in C, built by `scripts/build-wasm-numerics.mjs` into `assets/wasm/numerics.wasm` (a 32-bit memory) and `numerics64.wasm` (a 64-bit one): no static data, no stack, one imported shared memory |
| `engine/` | How a program runs: `inline.js` (one thread), `member.js` (one worker of a gang), `gang.js` (who starts and stops the workers), `control.js` (the shared control block and its barrier), `layout.js` (where the buffers lie; a chain's one arena), `chain.js` (a chain of steps, planned: workers, bytes, layout), `handoff.js` (an array handed to or from a run without the page holding it), `share.js` (the units each member of a gang on handed-over buffers runs, and the share of a stream's block it is delivered: the entries those units read), `scratch.js` (which members can run a unit of a phase, so where each scratch buffer is made and what the gang holds of it). `engine/README.md` is the guide for writing a program |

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
    those operations alone. This holds for the app's statistics and numeric
    decisions as well as for kernels; the exceptions are the drawing that
    must match the screen, gestures and tooling (developer doc 40, "The
    numeric library and the kernels");
  - random draws are functions of a seed and a position (`rng.js`), with no
    state shared between threads;
  - where an order is chosen, ties go to the smaller index;
  - the amount of work is fixed by the parameters or by a rule on merged
    numbers, which are the same in every worker.
- **A program never asks how many workers run it**, and its plan reads only
  the run's shape, its parameters and the merged numbers of its calls.
- **No engine takes a path of its own**: nothing here reads an engine's name.
- **Every program is in `programs/index.js`** and gives examples; the comparison
  runs them.
- **A WebAssembly kernel has a twin and no state of its own.** Every array is
  a pointer argument into the run's arena (the workers of a run share one
  memory), a kernel is written once for a 32-bit and a 64-bit memory, and
  what it computes is what its twin in JavaScript computes
  (`tests/helpers/neighbors-twin.mjs`, the oracle the binaries are compared
  with bit for bit, never a run-time path). The binaries
  are never edited and no digest of them is kept:
  `node scripts/build-wasm-numerics.mjs --check` rebuilds and compares.

## Tests

| File | Holds |
| --- | --- |
| `tests/numerics-programs.test.mjs` | Every example of every program `programs/index.js` lists (and of the toy programs): one thread with the write guard, units reversed, gangs of 2 and 3 threads on shared memory and 3 on handed-over buffers, the WebAssembly kernels against their twin. All compared with each other, byte for byte; no stored value. Each phase names only scratch its units use, makes no array of its own (its units, its merge, its declarations) under any cut of any example (`tests/helpers/arrays-made.mjs`), and says it sends no more than every byte a unit may write; an executor (one thread, and each member of a gang over both transports) makes no more arrays for ten times the calls |
| `tests/numerics-held-memory-contract.test.mjs` | Every example of every program, under every cut, on gangs of 1, 3 and 8 over both transports: what the gang holds, measured as its members hold it (the arenas they make, the scratch they make, the most each holds at once of its streams' shares, the pieces under way between them, a fold's tiles among them), part by part no more than its plan counts; and each member, when its run answers, holds no buffer it made for the run but its arena (`tests/helpers/node-gang-watched-worker.mjs`) |
| `tests/numerics-neighbors.test.mjs` | What the neighbour programs' bytes are: the exact search against a brute-force search, every row of the approximate search and the recall it reports, the 64-bit module against the 32-bit one, the modules against a rebuild, the parameter rule |
| `tests/numerics-det-math.test.mjs` | The elementary functions: msun's bits on the reference vectors that C wrote (`scripts/generate-det-math-reference.mjs`), under one unit in the last place from the true value (computed in integers, `tests/helpers/exact-functions.mjs`), the exact cases (logarithms of powers of the base, integer powers of integers, cube roots of cubes, the exponent of every double and every power of two), C99's special values of `pow`, the edges of each range, `tablePow` within its stated error |
| `tests/numerics-special.test.mjs` | The special functions: SciPy's values within 1e-12 relative (wider, each for a measured reason), from `scripts/generate-special-reference.py` in the reference venv; R's polygamma functions, `pt` to a million degrees of freedom and `pchisq` in the millions; deep tails, infinities, NaN, the χ² approximation where the incomplete gamma does not converge, arguments out of range |
| `tests/numerics-order-stats.test.mjs` | The median selected in place against a sorted copy, the median absolute deviations from their definition, `MAD_NORMAL` against the normal's third quartile, the linear quantile against numpy's answers, the descending order, and the sorts in place against the engine's sort and a comparator's, with nothing made |
| `tests/numerics-loess.test.mjs` | scikit-misc's direct fits within 1e-9 relative (`tests/fixtures/numerics/loess-reference.json`, from `scripts/generate-loess-reference.py`), a quadratic fitted exactly, a window at one x, a window narrower than the polynomial, a design of less than full rank, the same bits on any split into ranges, tied points in any order, no array made while fitting, what is refused |
| `tests/numerics-prepare.test.mjs` | The Prepare programs' exact cases (QC metrics, QC flags, gene selection) computed from the definition, by cells against by genes |
| `tests/expression-transform.test.mjs` | The transform's arithmetic (`expression-values.js`): factors, the in-line statement against `transformValue`, and the summed totals against `pass/sums.js` |
| `tests/numerics-linalg.test.mjs` | The symmetric eigen solver: exact small cases, `A·v = λ·v` and a known spectrum at the sizes a latent and a Rayleigh–Ritz matrix have, the order of the pairs and the sign of a vector; the QR decomposition: `Q·R = A`, orthonormal `Q`, a zero column, a rank-deficient and a wide matrix |
| `tests/numerics-pass.test.mjs` | The pass's parts (`pass/README.md`, "Tests") |
| `tests/numerics-graph.test.mjs` | What the graph's bytes are: umap-learn's `fuzzy_simplicial_set` within one float32 step on the same lists, what scanpy's `pp.neighbors` writes from the same latent, exact symmetry, short rows, the weights of what the approximate search writes |
| `tests/numerics-umap.test.mjs` | What a layout is: umap-learn's curve parameters, the start, one epoch worked out with `tablePow`, the firings a schedule has, and trustworthiness within 0.005 of umap-learn's layout of the same graph and start |
| `tests/numerics-leiden.test.mjs` | What the clusters are: graphs whose clusters are known, the reported quality against the modularity of the labels, Louvain (networkx) and the planted groups on a reference graph, a ladder against its resolutions alone, a subset against its induced subgraph |
| `tests/numerics-engine-contract.test.mjs` | The protocol itself, on toy programs (`tests/helpers/toy-programs.mjs`): a malformed program refused by name (its declarations of what it sends and which scratch it uses among them), the write guard, a call that sends more than its phase says (in one thread and on handed-over buffers), scratch made only where a unit of its phase runs, the reversed order, a stop, a unit that throws, both transports, progress, a chain's layout, an array handed over a port within the receiver's credit, a stream (its order, its integer counters, its slots and writer, a stop while waiting for a block, a fill that fails, a plan that ends early), owned state read too early on handed-over buffers, an arena past the buffer an engine grants, the random numbers |
| `tests/kernel-run-contract.test.mjs`, `tests/browser/compute-determinism.spec.mjs` | The programs through the page's worker pool, in Node and in each browser engine (`app/worker-pool/README.md`) |
