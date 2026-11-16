# `numerics/engine/`: how a kernel program runs

A kernel program (`../program.js`) is run by one of three executors, with the
same bytes out:

| Module | Runs a program | Used by |
| --- | --- | --- |
| `inline.js` `runInline` | in the calling thread, one unit after the other | tests, scripts, and as what a gang's bytes are compared with |
| `member.js` `runMember` | as one worker of a gang, on shared memory (`control.js`: the unit counter and the barrier) or on buffers handed over between workers (each message goes to whoever started the gang, which passes it on to the peer's worker with its buffers transferred; `deliverToMember` takes it there) | a worker that is posted a start |
| `gang.js` `runGang` | by starting one member an end it is handed, hearing progress, passing a member's message for another on to that one's end (handed-over buffers), and stopping the gang | whoever owns the workers |

`layout.js` says where a run's buffers lie in its arena, lays a chain of runs
out in one arena, and turns what a unit declares it writes into byte ranges.
`chain.js` plans a chain (each step's shape, workers and layout, and the
bytes the chain holds at its peak): the plan a price is made of and a run
follows. `handoff.js` is how an array reaches a run or leaves it without the
page holding it.

## Writing a program

A program is one file in `../programs/`, one `defineProgram({...})`, and one
line in `../programs/index.js`. You do not need to read the engine to write
one; this section is the contract.

### The shape of a program

```js
export const EXAMPLE = defineProgram({
  id: 'example',              // unique among PROGRAMS
  wasm: false,                // true: its units call the WebAssembly kernels (c.x)

  // Integers every worker needs, from the parameters and the lengths of the inputs
  // ({ [input name]: elements }). Integers only. Put here everything `buffers`, `units`,
  // `writes` and `weight` need: sizes, counts, unit sizes, a parity.
  shape: (params, inputLengths) => ({ n: inputLengths.latent / params.d, d: params.d, units: … }),

  // Every buffer of a run, by name.
  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.d, role: 'input' },
    lists:  { type: 'i32', length: S.n * S.k, role: 'state' },
    out:    { type: 'i32', length: S.n * S.k, role: 'output' },
    row:    { type: 'f32', length: S.k,       role: 'scratch' },
  }),

  phases: {
    join: {
      units: S => S.units,                                  // how many units every call of this phase has
      weight: (S, a, u) => 1,                               // optional: unit u's work relative to the others'
      writes: (S, a, u) => [['lists', from, to]],           // everything unit u may write, as element ranges
      partial: 2,                                           // float64 numbers a unit hands back in c.part
      run(c, u, a) { … c.part[0] = updates; },              // the unit
      merge(parts, units, out) { … }, merged: 2,            // optional: your own merge and its length
    },
  },

  // The order of the phase calls. Yields [phase name, ...numbers]; is answered the merged partials.
  *plan(S, params) {
    for (let round = 0; round < 12; round++) {
      const answer = yield ['join', round];
      if (answer[0] < params.delta * S.n * S.k) break;
    }
    return { summary: { rounds: … }, lengths: { out: … } };   // lengths: only for an output made shorter than declared
  },

  workers: (transport, poolSize, S) => poolSize,   // optional: the most workers the program uses for this shape
  work: (S, params) => [{ phase: 'join', count: S.n * S.k }],   // what a price multiplies by a measured time
  rates: { shared: { join: 0.3 }, handed: { join: 0.4 } },   // optional: nanoseconds of one worker for one count, until this machine has measured it
  examples: [{ name: 'two clusters', params: {…}, inputs: rng => ({ latent: … }) }],
});
```

A program that is malformed fails in `defineProgram` (or when its shape,
buffers or plan are first used), naming the program and the part.

| Part | Rules |
| --- | --- |
| `type` | `f32`, `f64`, `i32`, `u32`, `u8` |
| `role: 'input'` | Given by the caller, in place before the first phase. Read-only unless `consumed: true` (the program overwrites it, and it is not kept for a later step) |
| `role: 'state'` | Made by the run, zero at its start, read and written by units |
| `role: 'output'` | What the run hands back. **No unit reads an output** (on handed-over buffers only one worker holds it). Its declared `length` is its capacity; `lengths` in the plan's result says how much was made |
| `role: 'scratch'` | One a worker, for a unit's temporary values. It holds nothing between units: do not carry a value in it from one unit or call to the next |
| `row: n` | Optional, on an input or an output: the elements of one of its rows (its length is a multiple). Where no memory is shared the array crosses threads in pieces of whole rows, and an input's rows may arrive in any order |
| `over: 'other'` | The buffer lies over another one's bytes (it may be of another type; it must not be larger). Use it for a buffer that is only needed once the other is dead. An output may lie over the state buffer that already holds its bytes: no unit then writes the output at all (which state buffer that is must follow from `S`) |
| `units(S)` | The unit count of a phase is the same for every call of it and depends on the data only, never on the workers. A call that needs fewer leaves the rest of its units empty |
| `writes(S, a, u)` | Element ranges `[buffer, from, to)` of state, output or consumed-input buffers; or `'scattered'` when the unit writes elements of the outputs that are not a range (each element still written by one unit only). Two units of one call never declare the same bytes |
| `partial`, `merge` | A unit's numbers in `c.part` (zero when the unit starts). A call answers the plan their column sums in unit order, or what `merge(parts, units, out)` makes of them (`parts` holds `units × partial` numbers in unit order; `out` has `merged` numbers, zero at the start) |
| `plan` | Reads `S`, `params` and the answers of its calls, nothing else: it runs once in every worker and must make the same calls in each. A call's arguments are finite numbers; they reach `run`, `writes` and `weight` as `a` |
| `work` | For each phase that costs time, how much work the whole run does in it, in a unit of your choice that is the same for every run (distances, edge visits) |
| `rates` | For each transport (`shared`, `handed`: `TRANSPORTS`) and each phase of `work`, the nanoseconds one worker takes for one count: what a price uses before a run has measured the phase on this machine (the middle of the three engines' measured figures; the decision record holds where they were measured). The same phases under both; where the transport changes nothing the two rows are the same. A program without them has no price until its first run |
| `examples` | At least one small case; inputs are made from the `rng` handed (`../rng.js` `makeStream`), so they are the same on every run. Include the awkward ones: fewer cells than a unit, a length that is no multiple of a unit, duplicates, empty rows |

### What a unit is handed

`run(c, u, a)`: `u` is the unit, `a` the call's arguments, and `c` holds

| | |
| --- | --- |
| `c.S`, `c.params` | The run's shape and parameters |
| `c.v` | Every buffer as a typed array by name, at its declared length (`c.v.lists`); scratch is this worker's own |
| `c.part` | `Float64Array(partial)`, zero: the unit's numbers |
| `c.x` | The WebAssembly kernels' exports (`wasm: true`), else `null` |
| `c.at` | Each buffer's byte offset in the kernels' memory: the pointer to pass a kernel (`c.x.join_range(c.at.x, …)`). Scratch included, for a WebAssembly program. A number in a 32-bit memory and a BigInt in a 64-bit one: pass it as it is |
| `c.a` | The call's arguments (the same as `a`) |
| `c.member` | Which worker runs the unit. For a log line; nothing a result depends on |

Read the call's arguments by index (`a[0]`) in a unit that holds its own hot
loop, not by destructuring them in the parameter list (`run(c, u, [round])`):
`a` is a frozen array, and one engine then compiles the whole function, loop
included, far worse (measured on the layout's epoch: developer doc 40).

A long unit may be a generator (`*run(c, u, a) { … yield; … }`): each `yield`
is a checkpoint where a stop is noticed and the worker can do other work.
Yield between pieces of work that take milliseconds, not in an inner loop.

### The rules a unit must obey

They are what makes the result the same on one worker and on eight, with or
without shared memory. `runInline` with `guard: true` and with
`order: 'reverse'` checks the first three; the comparison runs both.

1. **Write only what you declared.** Any byte changed outside `writes(S, a, u)`
   (scratch aside) is a failure.
2. **Read only inputs and what earlier calls wrote**, never what another unit
   of the same call writes. A round therefore reads one snapshot and writes
   the other (`yield ['join', round]`; read `S0` when `round` is even, write
   `S1`). A unit may read and update its own range in place.
3. **Never read an output.**
4. **Take nothing from the worker**: no state kept in the module or in scratch
   between units, nothing derived from `c.member` or from how many workers
   there are.
5. **Exact arithmetic only**: `+ − × ÷`, `Math.sqrt`, `Math.fround`, `Math.abs`,
   `Math.floor` and integer operations. `exp`, `log`, `log1p` and `expm1` are the
   library's own (`numerics/det-math.js`), never `Math`'s; a power is its `tablePow`, written out where a call
   would cost more than the arithmetic (`POW_TABLE`). Random numbers from `../rng.js`: `draw(key3(seed, a, b), i)`
   for a draw that belongs to a position, never a generator shared by units.
6. **Ties go to the smaller index**, wherever an order is chosen.
7. **Float64 sums across units go through the partials** (merged in unit
   order), not through a shared accumulator.

### Running a program in a Node test

```js
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const inputs = { latent: Float32Array.from({ length: 200 * 8 }, …) };
const { outputs, summary } = runInline(PROGRAM, { params: { d: 8, k: 5 }, inputs, guard: true });
// outputs.out is a typed array of its own, at the length the run made.
```

- `guard: true` fails a unit that breaks rule 1 (naming the buffer and the
  element) and two units that declare the same bytes. It copies the arena, so
  use it on small inputs.
- `order: 'reverse'` runs each call's units last to first: a program that
  breaks rule 2 gives other bytes.
- A WebAssembly program is run with `kernels`: the compiled
  `WebAssembly.Module`, or the JavaScript twin's factory, `buffer => exports`
  (the same export names and arguments as the C, pointers as byte offsets
  into `buffer`). The twin of the app's kernels is
  `../wasm/neighbors-twin.js`, exporting `twin(buffer)`; their binary is
  `assets/wasm/numerics.wasm`.
- `wide: true`, with the kernels' 64-bit build (`assets/wasm/numerics64.wasm`)
  as `kernels`, lays the run out in a 64-bit memory: pointers are then
  BigInts. The comparison runs it where the engine makes such memories.
- Once the program's line is in `../programs/index.js`,
  `tests/numerics-programs.test.mjs` runs every example in one thread,
  reversed, and on gangs of 2 and 3 threads on shared memory and 3 on
  handed-over buffers (and the twin against the binary), and compares all of
  them byte for byte. Until then, call `compareProgram(PROGRAM, gang)`
  (`tests/helpers/compare-program.mjs`, with `startNodeGang(3)` of
  `tests/helpers/node-gang.mjs`) from your own test; a worker of that gang
  finds a program only in `PROGRAMS`.

`tests/helpers/toy-programs.mjs` has four small complete programs to copy
from: rounds on a snapshot with a stopping rule, a consumed input with `over`
and `'scattered'`, a generator `run`, and kernels with scratch in the memory.

### Between the neighbour search and the fuzzy graph

The search's outputs are the fuzzy graph's inputs, under these names:

| Buffer | Type and length | Holds |
| --- | --- | --- |
| `knnIndices` | `i32`, n·k | Row i: the k nearest other cells of cell i, as positions in the scope (0 … n−1), nearest first; equal distances by the smaller position; `−1` where a cell has fewer than k. The cell itself is not in its row |
| `knnDistances` | `f32`, n·k | The squared Euclidean distance of each entry, as the kernel summed it in float32 (four lanes, `((l0+l1)+l2)+l3`, then the tail); `Infinity` where the index is `−1` |

`k` is the number of other cells (scanpy's `n_neighbors − 1`). The fuzzy
graph takes each distance as `Math.fround(Math.sqrt(d))`.

Both neighbour programs give these outputs, and the same summary:
`neighborProgramFor(cells)` (`../programs/neighbor-search.js`) says which
one searches a latent of a size, `neighborSearchParams` the approximate
search's parameters. A row with a value that is not finite is no cell: its
own row is empty and no row lists it (`summary.nonFinite` counts them). A
cell of the approximate search can have fewer than k entries where its lists
met fewer cells. The summary's `recallMean` and `recallP1` are the mean and
the 1st percentile, over `recallSampled` cells searched exactly, of the share
of a cell's true neighbours its row holds; `distanceRatioMean` and
`distanceRatioMost` are the mean and the largest, over the same cells, of the
sum of a row's distances over the sum of its true neighbours' (1: the row is
as near as the truth, whichever cells it holds).

### The graph: what the fuzzy graph writes, what the layout and the clustering read

`fuzzy-graph` (`../programs/fuzzy-graph.js`; parameter `nNeighbors`, which
counts the cell itself as scanpy's `n_neighbors` does, so the lists are
`nNeighbors − 1` wide) reads `knnIndices` and `knnDistances` and writes two
sparse matrices in rows:

| Buffer | Type | Holds |
| --- | --- | --- |
| `indptr`, `indices`, `data` | `i32` n + 1, `i32`, `f32` | `obsp['connectivities']`: UMAP's fuzzy simplicial set. Row i is `indices[indptr[i] … indptr[i + 1])`, columns ascending; an entry and its mirror hold the same bits; no row holds itself; no weight is 0 |
| `distancesIndptr`, `distancesIndices`, `distancesData` | the same | `obsp['distances']` as scanpy writes it: row i is cell i's list, nearest first (so its columns do not ascend), distances not squared, a neighbour at distance 0 as a stored zero |

`indices` and `data` are declared at the most entries the lists can make
(two an entry of the lists); the run's `lengths` and its summary's `entries`
say how many were made, and `indptr[n]` holds the same number.

`umap-layout` and `leiden` read a graph under the names `indptr`, `indices`,
`data` (`../programs/graph-input.js`): a symmetric matrix as above, whether
this chain made it or a file stored it (the reader checks a stored one once
and hands a diagonal over apart). They count its entries by `indptr[n]` and
read nothing past it, so `indices` and `data` may be an earlier step's
buffers at their declared length.

| Program | Parameters | Other inputs | Output | Summary |
| --- | --- | --- | --- | --- |
| `umap-layout` | `d` (the latent's dimensions), `dim` (2 or 3), `epochs`, `a`, `b` (`umapCurve(spread, minDist)`), `alpha` (the learning rate the epochs start at), `gamma`, `negatives`, `seed` | `latent` (`f32`, n·d), for the start | `positions` (`f32`, n·dim; NaN for a row of the latent that is not finite) | `vertices`, `placed`, `nonFinite`, `epochs`, `firings`, `weightMost` |
| `leiden` | `resolutions` (one or more), `iterations`, `randomness`, `seed`, `subset` (whether the input of that name says which vertices are clustered) | `selfWeight` (`f32`, n, or none: the graph's diagonal), `subset` (`i32`: vertices, ascending) | `labels` (`i32`, one a vertex of the scope for each resolution in turn: 0, 1, … by falling size; −1 for a vertex with no edge inside the scope) | `vertices`, `iterations`, `resolutions`, `edgeless`, and for resolution i `clusters<i>`, `quality<i>` |

A resolution's clusters are the same alone and in a ladder, and a subset's
are those of the subgraph it induces.

### Calling a WebAssembly kernel

A kernel takes every array as a pointer and nothing else of the memory: pass
`c.at.<buffer>` as it is, and name an element inside the buffer by an integer
argument (a row, a tree). Do no arithmetic on a pointer: it is a number in a
32-bit memory and a BigInt in a 64-bit one, and the same program runs on
both. Where a kernel takes "no buffer", pass `nonePointer(c.at)`
(`../programs/neighbor-exact.js`).

### A program in a chain

A program does not know whether it runs alone or as a step of a chain, with
two things to keep in mind:

- **An input may be an upper bound.** An input linked to an earlier step's
  output has that output's declared length, which may be more than the step
  made (a graph's entries; `lengths` in that program's plan said how many).
  So does an input whose count the caller did not know before reading it. A
  program whose input can be such a bound reads how much of it is filled
  from the data itself (a graph's entries from its last row pointer), never
  from the input's length.
- **What is zero.** A step's state, outputs and scratch are zero when it
  starts, whatever ran in the arena before. Its inputs hold what they were
  filled with, and nothing beyond what was filled.

## A chain, a handoff, and the page

`chain.js` `planChain(steps, { transport, workers })` plans steps
`{ program, params, inputLengths, links }` (`links`: `{ [input]: { step,
output } }`, an input that reads an earlier step's output where it lies).
`layout.js` `chainLayout` places every step's buffers in one arena: an
output lives until the last step that reads it, and what a step leaves is
the next step's to use, so the arena is the chain's real peak.

A **handoff** (`handoff.js`) names an array of a run for another thread:
`{ type, length, row, shared: { buffer, byteOffset } }` on shared memory (read
or written in place, `handoffView`), `{ type, length, row, port }` elsewhere
(the array crosses the port in pieces of whole rows in ascending offset,
within the credit its receiver grants, and neither side closes its port
before the receiver has answered the sender's end; `openSender`,
`sendArray`, `receiveArray`, each stopped by a signal when the other side is
gone). `type` is a name of `../program.js` `ELEMENTS`, which gives
its typed array and its Zarr data type. A piece of an input may carry `rows`
(the row each of its rows is), for a reader that meets the rows out of
order. An output's handoff can be read until a later step that does not read
that output starts, or the chain closes.

The page's side (the worker pool's gang, the arena, prices, the memory
count) is `app/worker-pool/kernel-run.js`.
