# `numerics/engine/`: how a kernel program runs

A kernel program (`../program.js`) is run by one of three executors, with the
same bytes out:

| Module | Runs a program | Used by |
| --- | --- | --- |
| `inline.js` `runInline` | in the calling thread, one unit after the other | tests, scripts, and as what a gang's bytes are compared with |
| `member.js` `runMember` | as one worker of a gang, on shared memory (`control.js`: the unit counter and the barrier) or on buffers handed over between workers (each message goes to whoever started the gang, which passes it on to the peer's worker with its buffers transferred; `deliverToMember` takes it there). The gang's members make and hold the run's arena, member 0 is fed its inputs and hands out its outputs, and a stream's blocks reach member 0 on shared memory and each member its own share handed over (`share.js`) | a worker that is posted a start |
| `gang.js` `runGang` | by starting one member an end it is handed, hearing progress, passing a stream's pieces to the member each is for and a member's message for another on to that one's end (handed-over buffers; every buffer it passes holds at most `handoff.js` `PASSED_PIECE_BYTES`, cut by its sender), and stopping the gang by ending its workers | whoever owns the workers |

`layout.js` says where a run's buffers lie in its arena, lays a chain of runs
out in one arena, and turns what a unit declares it writes into byte ranges
(`unitWritesInto`, gathered in lists a member keeps for its run:
`RangeList`, `WrittenRanges`), and holds a fold call's tiles for a member
on handed-over buffers (`FoldTiles`).
`share.js` says which units each member of a gang on handed-over buffers
runs (`unitRunsOf`), and so what each member is delivered and holds of a
stream's block: its share, the entries its own units read.
`scratch.js` says which members can run a unit of a phase (`runnersOf`),
and so where each scratch buffer is made and what the gang holds of it
(`scratchHeldBytes`); a member makes its scratch there and nowhere else
(`ScratchHeld`). `keep.js` is how a unit takes room for the entries of a
stream its run keeps (`keepIn`). A program that calls the kernels on a
memory outside its arena has the scratch they point into there (on shared
memory the gang's one, `kernelScratchIn`; else the worker's own,
`kernelScratchHere`).
`chain.js` plans a chain (each step's shape, workers and layout, and the
bytes the chain holds at its peak; where each output stream goes: held or
spilled): the plan a price is made of and a run follows. `held.js` says
which of a chain's buffers are held by rows on handed-over buffers, the
rows each member holds, and what the gang holds of them. `handoff.js` is how an array reaches a run or leaves it without the
page holding it, and how a stream's blocks reach its slots
(`openStreamWriter`, `fillStream`; `rowsSource`, the blocks of a matrix of
rows an output stream wrote).

**The arena is the gang's.** On both transports a run's arena is made by a
member of the gang and held by the gang's members alone (on shared memory
member 0 makes the one arena and posts it to the others over ports of their
own); whoever started the gang is never posted it, and neither is whoever
fills its inputs. Ending the members' workers therefore gives it back at
once and whole, which is how a run is stopped and how a chain gives its
memory back (`app/worker-pool/kernel-run.js`). A buffer a thread is posted
lives until that thread's collector comes to it, which an idle thread may
not do for minutes.

## Writing a program

A program is one file in `../programs/`, one `defineProgram({...})`, and one
line in `../programs/index.js`. You do not need to read the engine to write
one; this section is the contract. A program that reads the expression matrix
uses `../pass/` (`pass/stream.js`: its shape, its stream, the walk of a block
and what each kind of unit reads of it; `pass/README.md`).

### The shape of a program

```js
export const EXAMPLE = defineProgram({
  id: 'example',              // unique among the programs (`../programs/index.js`)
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
      writes: (S, a, u, P, into) => into.write('lists', from, to),   // everything unit u may write, told as element ranges
      sends: (S, bytes) => bytes.lists,                     // the most bytes one call's units write that cross workers
      scratch: ['row'],                                     // the scratch buffers its units use
      partial: 2,                                           // float64 numbers a unit hands back in c.part
      run(c, u, a) { … c.part[0] = updates; },              // the unit
      merge(parts, units, out) { … }, merged: 2,            // optional: your own merge and its length
    },
  },

  // The order of the phase calls. Yields [phase name, ...numbers]; is answered the merged partials.
  *plan(S, params) {
    for (let round = 0; round < 12; round++) {
      yield ['round', round + 1];                           // optional: the round it begins (`rounds`)
      const answer = yield ['join', round];
      if (answer[0] < params.delta * S.n * S.k) break;
    }
    return { summary: { rounds: … }, lengths: { out: … } };   // lengths: only for an output made shorter than declared
  },

  workers: (transport, poolSize, S) => poolSize,   // optional: the most workers the program uses for this shape
  work: (S, params) => [{ phase: 'join', count: S.n * S.k, calls: 1 }],   // what a price prices a measured run by
  rates: { shared: { join: 0.3 }, handed: { join: 0.4 } },   // optional: nanoseconds of one worker for one count, until this machine has measured it
  warmup: { join: 2_000_000 },   // optional: nanoseconds a run of a phase takes for its code to come up to speed
  rounds: { word: 'round', most: S => 12, atMost: true },   // optional: what a person counts of a run under way
  examples: [{ name: 'two clusters', params: {…}, inputs: rng => ({ latent: … }) }],
});
```

A program that is malformed fails in `defineProgram` (or when its shape,
buffers or plan are first used), naming the program and the part.

| Part | Rules |
| --- | --- |
| `type` | `f32`, `f64`, `i32`, `u32`, `u16`, `u8` |
| `role: 'input'` | Given by the caller, in place before the first phase. Read-only unless `consumed: true` (the program overwrites it, and it is not kept for a later step) |
| `role: 'state'` | Made by the run, zero at its start, read and written by units |
| `role: 'output'` | What the run hands back. **No unit reads an output** (on handed-over buffers only one worker holds it). Its declared `length` is its capacity; `lengths` in the plan's result says how much was made |
| `role: 'scratch'` | One a worker, for a unit's temporary values, made where a unit of a phase that names it runs (`scratch`). It holds nothing between units: do not carry a value in it from one unit or call to the next. Some phase names each one |
| `row: n` | Optional, on an input or an output: the elements of one of its rows (its length is a multiple). Where no memory is shared the array crosses threads in pieces of whole rows, and an input's rows may arrive in any order. An input of several values a cell declares it: the reader names the rows of its pieces by it, and refuses a target whose row is not the element's width (`compute-reads.js` `fillObsmRows`) |
| `over: 'other'` | The buffer lies over another one's bytes (it may be of another type; it must not be larger). Use it for a buffer that is only needed once the other is dead. An output may lie over the state buffer that already holds its bytes: no unit then writes the output at all (which state buffer that is must follow from `S`) |
| `units(S)` | The unit count of a phase is the same for every call of it and depends on the data only, never on the workers. A call that needs fewer leaves the rest of its units empty |
| `writes(S, a, u, P, into)` | Element ranges `[from, to)` of state, output or consumed-input buffers, each told to `into` (`into.write(buffer, from, to)`), answering nothing (below, a unit makes nothing). Two units of one call never declare the same bytes. A phase whose units write elements of the outputs that are not a range (each element still written by one unit only) says `writes: 'scattered'` in place of the function: its calls run whole on the first worker, which holds the outputs |
| `first: true` | On a phase: where no memory is shared its calls run whole on the first worker; on shared memory every worker takes its units. For what is cheaper done by one worker than sent to every worker: a call that reads what a gather brought there, or that puts the lists of other rows into an output. What it writes of state is sent on as any call's; its outputs lie there already. It has no `weight`, `rows`, `folds`, `owns` or `overwrites`, each of which says where a unit runs. On an output: only such calls write it, so on handed-over buffers no other worker holds it, unless a later step reads it |
| `sends(S, bytes)` | The most bytes one call's units write that cross to other workers where no memory is shared, from the shape and each buffer's bytes (`bytes.lists`): what its `writes` declare of state, outputs and consumed inputs, apart from an owned buffer's parts in a call that owns it; of a phase whose calls run on the first worker (`first`) no outputs; 0 for a phase that writes scattered elements or overwrites its block. Every phase says it, 0 included. What one call sends is under way while the next is made, so a gang's memory is counted from it (`chain.js`); every executor holds each call to it. Where no memory is shared, a call is about two messages a worker whatever it says here ("What a call costs handed over", below), and its bytes reach every other worker: write what only its own unit reads into owned state, or leave it out |
| `scratch` | The scratch buffers its units use, each once; an empty list where they use none. A unit is handed these and no other; a worker makes one only where a unit of a phase that names it runs, and is counted for it there (`scratch.js`) |
| `partial`, `merge` | A unit's numbers in `c.part` (zero when the unit starts). A call answers the plan their column sums in unit order, or what `merge(parts, units, out)` makes of them (`parts` holds `units × partial` numbers in unit order; `out` has `merged` numbers, zero at the start) |
| `plan` | Reads `S`, `params` and the answers of its calls, nothing else: it runs once in every worker and must make the same calls in each. A call's arguments are finite numbers; they reach `run`, `writes` and `weight` as `a`. A call's answer is the plan's until its next call, which writes the same memory: read what you keep of it before you yield again, and keep it in plain numbers (a guarded run fills each answer with NaN once the plan has stepped past it, so the comparison shows a plan that kept one, `toy-keeps-answer`) |
| `work` | For each phase that costs time, how much work the whole run does in it, in a unit of your choice that is the same for every run (distances, edge visits), and how many times the plan calls it at most (`calls`: each call costs its barrier and what its workers are handed, beside its count). Where one phase does another's work inside its calls in some runs and the other phase does it once in others (PCA's readers make each log1p value they read unless `values` made it once), the work says so: `{ phase: 'values', count, by: 'rows' }`. It makes no call of its own: it is priced as `values`' count on the workers `rows` runs on, and the time measured for `rows` less it is `rows`' own (`workWithinOf`, `worker-pool/kernel-run.js`), so each phase's runs are its own whichever way a run goes. The exchanges of owned state the plan makes are stated too (`exchangesOf`); a contract runs every program's examples and fails a phase called that its work does not state, or called more often than it states, and a guarded run in one thread a stated phase called more often, or an exchange it does not state. A member (`member.js`) times a stream call from the moment the block it reads is whole (`phaseMs`), its waits for blocks apart (`waitMs`), and each exchange with its time (`exchanges`) |
| `rates` | For each transport (`shared`, `handed`: `TRANSPORTS`) and each phase of `work`, the nanoseconds one worker takes for one count, as one of a gang of every worker the pool runs takes it (the gang's time a count, times the workers the phase ran on: its units, at most the gang's; a phase of one unit, that unit's time), measured in the page beside the engine's parts a run, a call and a member (`STATED_PHASE_NS`, taken out of the time first): what a price uses before a run has measured the phase on this machine, divided among the workers a run takes (the decision record holds where they were measured). The same phases under both; where the transport changes nothing the two rows are the same. A phase whose units may run on fewer workers than the pool has, each worker slowed by the others beside it (a ladder's resolutions, each a worker, walking memory the others walk too), states `{alone, perOther}` instead of a number: its rate on one worker alone, and what each other worker running it adds (`program.js` `rateOn`); a price takes the rate on the workers the phase runs on, and a time measured on one number of workers is carried to another slowed as the rate says (`kernel-run.js` `acrossWorkers`). A program without them has no price until its first run |
| `warmup` | Optional, by phase: the nanoseconds a run of the phase takes beside its calls and its count, once a run: its code coming up to speed on the workers of a fresh gang (each chain starts its workers anew), measured in the page. A price adds it to the engine's part a run (`STATED_PHASE_NS`); a phase it does not name has the engine's part alone |
| `rounds` | Optional: the loop of the plan that an option of the method sets or its result says (iterations, epochs), so a run under way says where it is ("iteration 4 of up to 10"). `word` is one of them in a person's word, `most(S, params)` how many the run makes (0: this run says none), `atMost: true` where it may stop sooner, `behind(S, params, round)` the share of the rounds' work done when one begins, for rounds a run makes every one of and whose work is known beforehand: the time left of the run is then what its rounds took so far, carried on (`app/compute/queue.js` `roundsLeft`), not its price less the time passed. The plan begins each with `yield ['round', n]`, from 1 to `most`: no call and no barrier, and no executor sees it (`numerics/program.js` `startPlan` keeps it, and member 0's progress says it). A loop only the program knows is no round |
| `examples` | At least one small case; inputs are made from the `rng` handed (`../rng.js` `makeStream`), so they are the same on every run. Include the awkward ones: fewer cells than a unit, a length that is no multiple of a unit, duplicates, empty rows. The first is the program's representative case: `npm run test:core` compares it alone, and `npm test` every one |

### A stream: an input read in blocks while the program runs

A program may read a **stream**: an input too large to be in the arena
whole (the matrix of a pass), delivered block after block, traversal after
traversal, into a few fixed **slots** of the arena while the program runs.

```js
streams: { X: { traversals: (S, params) => 2 } },       // how many times a run reads it start to end
shape: (params, inputLengths, { X }) => ({ blocks: X.blocks, slot: X.slotEntries, … }),
buffers: S => ({
  head:  { type: 'i32', length: 4,          role: 'stream', stream: 'X' },  // [first major, end major, entries, traversal]
  minor: { type: 'i32', length: S.slot,     role: 'stream', stream: 'X' },
  val:   { type: 'f32', length: S.slot,     role: 'stream', stream: 'X' },
  Y:     { type: 'f64', length: S.units * S.row, role: 'state', owned: { by: S.units, row: S.row } },
  …
}),
phases: {
  cells: { stream: 'X', owns: ['Y'], units: S => S.units, writes: (S, a, u, P, into) => into.write('Y', u * S.row, (u + 1) * S.row), run(c, u, a) { … } },
  …
},
*plan(S, params, P) { for (let b = 0; b < S.blocks; b++) yield ['cells', b]; yield ['gather', 'Y']; … },
```

The stream is **cut** by whoever reads it, not by the program: a run is
handed its cut, `{ integers, plan }` (`program.js` `StreamRun`). The
integers (`blocks`, the blocks of one traversal, and whatever else the cut
made: rows, slot entries, row units), and `resident` (1 where the run holds
the stream resident, below), are `shape`'s third argument. The plan
holds `Int32Array`s that say which majors and units each block covers; it
is `plan`'s third argument, `writes`' and `weight`'s fourth, and `c.streams`
in a unit. No float is ever computed from either. How many blocks a slot
holds and how large a block is follow memory, never the data, so no byte of
a result depends on them: the comparison runs every example under several
cuts (below) and holds that.

| Part | Rules |
| --- | --- |
| `role: 'stream'`, `stream: 'X'` | One part of one slot of stream `X`, read-only to every unit but those of a phase that overwrites it (`overwrites`), laid over nothing and under nothing. A stream has at least one part and a head: an `i32` part of 4 named `head` (or `XHead` where a program reads several streams) |
| `stream: 'X'` on a phase | A call of it reads block `a[0]` of `X`: its parts, in `c.v` (and on shared memory `c.at`), are that block's slot (`a[0] % slots`). In any other call they are absent. A phase reads one stream at most |
| `reads(S, a, u, P, into)` on a phase | What unit `u` reads of the block `a[0]` names, from that block alone, told to `into` once: `into.majors(from, to)` (every entry of those majors) or `into.minors(from, to)` (of every major of the block, its entries whose minor is in the range); told neither, nothing. It answers nothing (`../program.js` `UnitRead`). Every phase that reads a stream says it, or none does. Where they do, on handed-over buffers each member is delivered and holds only what its units read (below), and the stream's block has one of two forms. Sparse: a `ptr` part (each major's first entry and the end) and a `minor` part, ascending within a major (or `XPtr`, `XMinor` beside `XHead`). Whole rows, as an output stream's: one part beside the head, a row a major and an element of it a minor; a unit says the elements of a row it reads (`into.minors`) and finds element `i` of row `r` at `(r − head[0]) · c.row.D + i − c.from.D` (`c.row`, below), since a worker holds of each row the elements from the first its units read to the last. No phase overwrites such a block. `../pass/stream.js` has the reads of a pass's units |
| `overwrites: ['val']` on a phase | Its units overwrite those parts of block `a[0]` in place, and do nothing else: each unit declares the entries it writes (`writes`, element ranges of the parts, which `layout.js` `unitWritesInto` turns into bytes of the call's slot) and writes no other buffer, hands back no partial, and has no `reads`, `weight`, `owns` or `merge`. Each entry it writes is made from that entry alone: its parts, its major and minor, and what the run holds that the call does not write. So on shared memory the members make the one block's entries between them, and on handed-over buffers every member runs every unit over the share of the block it holds (a unit walks the entries it is handed, `head[2]`) and says only that it is through, to the first member, which answers each once every member is. It may not overwrite the head, nor where the block is cut into shares its `ptr` or `minor`. Read by a later call of the same block, the parts hold what it made: once a run where the stream is resident, else until the slot takes its next block |
| The order | Blocks are numbered `traversal × blocks + block of the traversal`. A plan names them in non-decreasing order (the same block again is fine), and naming block `b` releases every block before it; none past `traversals × blocks − 1`. A plan may end before the last block: the fill is then stopped as a cancellation. `startPlan` refuses another order, so every executor refuses the same call |
| `partial` of a stream phase | Integer counters only (entries, values that are not counts): a float summed over blocks would be cut where the blocks are. A float summed over cells goes into state per grain, one over genes into per-gene state, both folded by a call that reads no stream. Every executor refuses a unit that hands back a fraction |
| Inputs and outputs | At scope rows, never in the stream's own order: a program whose matrix is read in another order than the scope's is handed where each of its rows is in the scope (an input), gathers per-cell inputs into its state and scatters its per-cell outputs in a last `'scattered'` call. The comparison's cuts hold that no output's length or bytes follow the cut |

**Owned state.** A state buffer declared `owned: { by: U, row: w }` is cut
into `U` parts of `w` elements (its length is `U × w`). A phase that lists
it in `owns` has `U` units and no `weight`, and its unit `u` writes part `u`
only (the guard and the handed-over gang refuse any other range). On
handed-over buffers unit `u` then runs on the same worker in every call that
owns the buffer, and its part stays there: a call that owns it posts
nothing of it, and its unit `u` may read part `u`. A worker holds its own
units' parts alone (`layout.js` `chainLayout`, the arena's tail; `member.js`
`TailHeld`), and the first worker the whole buffer in a step whose plan
gathers it, so a gang holds the buffer about once between its workers, not
once a worker. A step on one worker lays it out as plain state. A unit indexes owned state at `i − c.from.Y`, read into a
local once a unit: 0 where the buffer is whole (one thread, shared memory,
the first worker of a step that gathers it). A unit that copies its whole part
(to where the kernels read it) declares the buffer `viewed: 1` in
`owned` and copies through `c.parts.Y[u]`, a view of the part the engine
makes once for the run (`viewed: n`: of each of the part's `n` runs). No other call writes it (the
guard and the handed-over gang refuse the write): a buffer other phases
write under some shape, as a pass by cells writes its cells' totals by
grains, is plain state under that shape (`owned` only where only the
owning calls write it), and a phase that owns it under another shape
writes it there as any state is. Nothing lies over owned state. A
WebAssembly program hands its kernels the pointer `c.at.Y` and elements
counted from it, `i − c.from.Y`: it is the first element the worker holds.
The parts are read where they live:

- by a call that owns the buffer, each unit its own part;
- by a phase that **folds** through the units that own it (below), which
  makes a sum over the parts with no worker holding the others';
- on the first worker, after the plan step `['gather', name]`, which is no
  phase: each worker's parts go to the first worker only, what a
  `'scattered'` call or one of a phase that says `first` (which run there)
  reads.

Nothing makes the parts visible to every worker. A gather answers the plan
an empty array. Gathers in a row name a buffer once (`startPlan` refuses a
second, which would move nothing the first did not), and what a gang holds
of the pieces under way is counted on it (`chain.js`: on handed-over
buffers the pieces of two calls in a row are under way at once, with the
parts a run of gathers between them moves; each call sends at most what its
phase says, `sends`, and each gather its buffer; a phase its work says is
called once at most is not counted twice in a row). On shared memory a gather
costs nothing: every call already ends at a barrier. No unit of a phase that
does not own the buffer reads it (but a call that runs on the first worker,
after a gather), and after a gather no call that owns it writes it again
before that call has read it. A program that breaks either gives other bytes on
handed-over buffers, which the comparison shows (`toy-owned-late`).

**A pair.** Two state buffers a program writes in turn, each call that
writes one reading the other at any cell (two snapshots: the one a step
reads and the one it writes), are declared a pair: `pair: { with: 'B',
part: p }` on each, of the same type and length (`../program.js`
`pairOf`). Part `u` is elements `[u · p, (u + 1) · p)`, the last cut at the
length. A call writes one of the pair at most: unit `u` writes part `u` of
it only, and its phase has a unit a part and no `weight`, so unit `u` runs
on the same worker in every call that writes either (the guard and the
handed-over gang refuse any other range). A unit reads only the one written
last, anywhere; of the one its call writes, nothing. On handed-over buffers
a worker then holds the one written last whole and of the other only its
own units' parts (`layout.js` `chainLayout`, the arena's tail; `member.js`
`TailHeld`): a gang holds one buffer a worker and one buffer's parts
between them, not two buffers a worker. A unit indexes a buffer of the pair
at `i − c.from.B`. A program that reads the other gives other bytes guarded
(it is poisoned in one thread) and on handed-over buffers, which the
comparison shows (`toy-pair-late`). A WebAssembly program declares no pair:
its kernels take whole buffers.

**Held by rows.** A graph's entries (its columns, its weights) that a
program reads, or writes, only at the rows each unit is about are declared
held by rows: `held: { entries: 'indptr' }` on an input or an output, the
row pointers a buffer of the same role, one 32-bit integer a row and one
more, held whole (`../program.js` `heldOf`). Every phase that touches it
says its units' rows (`rows: (S, u) => [from, to)`) and has no weight, so
every worker knows its rows before the run (`held.js` `heldRowsOf`); a
phase that says no rows touches it nowhere. A unit indexes it at
`e − c.from.indices`. On handed-over buffers, for a step on more than one
worker, the plan holds it by rows (`held.js` `heldOfChain`): it lies in no
arena, each member holds its own rows' entries, and the plan counts them
beside the arenas (`StepPlan.heldBytes`). A fed input comes whole to
member 0, which sends each member its rows once the pointers are in; an
input linked to an output whole in member 0's arena is sent from there; an
output is held so only where one later step alone reads it, by rows of the
pointers it made, on as many workers. Where both steps cut the rows alike,
each member's rows are the ones it wrote and it keeps its window (kept);
else the members send each other what each wrote of the others' rows
(exchanged), and hold the entries twice while they do, which can leave the
room for one worker: a program whose rows a later step reads cuts them by
one rule with it (`../programs/cell-rows.js` `cellRunsOf`). An output no later step
reads is collected: member 0 alone holds it whole, and every other member
holds its own rows of it to the end of the step and sends member 0 what each
call wrote of them, so a gang holds the result twice at most and not once a
worker. A run whose caller
reads an output that a later step reads by rows too says so
(`chain.js` `StepRequest.wanted`), and it stays whole. A buffer any step
reads anywhere stays whole in every arena. Guarded, each unit is handed its own
rows' entries alone, so a program that reads another's fails the
comparison (`toy-graph-sum-whole`). No kernel points into it: a member's
rows lie outside the memory the kernels see, so `c.at` holds no pointer to
it on any transport (`layout.js` `NO_POINTER`, which no kernel takes), and a
unit of a WebAssembly program copies the entries its kernel reads into its
scratch, a batch at a time (`../programs/nmf.js`). An output held by rows
may be written by several calls, a stream's block each, whose units declare
the same ranges: a member's window is made by the first and filled by all.

**What a call costs handed over.** Each message between two members goes
through the page, which passes on one at a time, so the time of a short call
is its messages'. A call is about two of them a member, whatever it sends:
each sends member 0 what its units wrote with their partials, and member 0
answers each with what the partials merge to and the bytes of them all
(`member.js` `Mesh`). A piece of half of `PASSED_PIECE_BYTES` or more goes
round the gang from its writer instead. What is left to a program is how
many calls it makes and what they send:

- a call that depends on no other call's answer belongs in one call with
  its like (`../programs/waypoints.js` makes a round of every column at
  once);
- what only its own unit reads is owned state, and sends nothing;
- a few numbers the plan was answered go with the next call as its
  arguments, not into state by a call of their own;
- a stream's phases say what their units read (`reads`), so a block reaches
  the gang once and not once a worker.

`tests/numerics-engine-contract.test.mjs` holds a call to its messages and
its bytes, never to a time.

**Pieces between members.** On handed-over buffers member 0 sends an input
down the gang, and each sender a window of one held by rows, with no more
than `handoff.js` `PASSED_WINDOW` pieces under way: the member a piece ends
at says it has it. The plan counts that window (`chain.js` `feedBytesOf`),
whatever the input's size.

**A fold.** A phase may fold into a state buffer that is not owned
(`folds: 'Z'`): each **tile** of it (`tiles: S => T`, the same in every call;
`tile: (S, a, t, P, into)` tells `into.tile(from, to)` of the buffer, or
nothing for an empty one, the tiles of a call apart) is one sum through the phase's units in unit
order. `run(c, u, a, t)` runs unit `u` over tile `t`: it adds to what units
`0 … u − 1` left in the tile, and reads and writes of the buffer that tile
alone. So the tile's bytes are those of every unit run over it one after
the other, whichever workers run them:

- in one thread, each tile's units in order (reversed, the tiles last to
  first);
- on shared memory, a worker takes a tile and runs every unit over it;
- handed over, each member runs its own units over each tile in turn: it
  takes the tiles from the member before it in groups of consecutive tiles
  (member 0 starts from what its arena holds, and cuts the groups), adds,
  and passes each group on in the same array; the last member sends the
  finished tiles round. A tile crosses each member once going down and once
  finished, which is what its `sends` says (twice the tiles). The finished
  tiles say every member is through the call, so no other member posts at
  its end, and a member makes nothing for a group but the message that
  carries it.

Fold calls one after another into the same buffer over tiles apart (PCA's
`genes`, block after block of genes) **flow on** on handed-over buffers: a
member starts the next once it has passed its part of this one, before this
one's finished tiles have come round, and waits for those only before the
call after the next. So the gang is one pipeline through the run of calls,
and each hop passes a call's tiles in `4 × (members − 1)` groups, the last
member starting a quarter of a call after the first; a fold call alone
passes a tile a group, since each hop of a group would hold it up. A call
that flows on reads nothing the call before writes (its units read and
write their own tiles only), and a member is never more than a call past
another's finished tiles, so the pieces under way are those of two calls in
a row, as the plan counts them.

A fold that owns a buffer (`owns`) has the owned units, and unit `u` reads
part `u` of it, which on handed-over buffers lives where the unit runs: a sum
over owned rows is made with no member holding the others' rows. A fold has
no `writes` (its units write their tile), no weight, partial, merge or
overwrites. PCA folds `Z = XᵀỸ` through the row units that own Ỹ
(`../programs/pca-krylov.js` `genes`): no member holds more of Ỹ than its
own rows until the scores gather it once.

**A stream held resident.** Where the run's slots hold every block of a
traversal (`../program.js` `isResident`: slots at least the traversal's
blocks), whoever fills the stream writes its first traversal only, and a call
of a later traversal reads the block the first left in its slot, its head
saying the traversal the call reads. Each traversal holds the same blocks, so
no byte of a result changes, and a program declares nothing for it: the plan
chooses the slots. A program may read `resident` from its stream's integers
to make what every later traversal reads of an entry once, in place, by a
phase that overwrites the block after the first traversal's readers of it
(`../programs/pca-krylov.js` makes each log1p value so: `values`); the
comparison runs every example resident and not, and holds that no byte of a
result follows it. `chain.js` gives a stream `STREAM_SLOTS`, or a traversal's
blocks when it has fewer (resident at no cost), and one slot at least: a
stream of no blocks (a matrix of no cells) is filled with nothing, is never
resident and has nothing to hold (`residentSlotsOf`: null), so no plan asks
slots for it; the page's plan
(`app/worker-pool/kernel-run.js`) gives every block of a traversal to a stream
read on more than one traversal where the chain, all of it counted (once on
shared memory; handed over, every member's shares: `chain.js` `streamBytes`),
still fits the memory room, on fewer workers where the run is then over
sooner, and says so in its price
(`residentBytes`, each step's `reads`). `filledBlocksOf` is how many blocks the
filler writes; `heldBlockOf` is the block whose filling a call waits for.

**A stream's entries kept.** A program that reads a stream on many traversals
may keep its entries itself, in a form of its own that its units read faster
than the blocks (`../program.js` `keptOf`; PCA's is `../pass/tiles.js`).

| Part | Rules |
| --- | --- |
| `keeps: (S, params) => ({ least, most, expected, whole })` on the stream | The bytes the entries of a traversal take in that form, at the least, at the most and as far as is known before they are read; null for a run that keeps none. The plan gives room for the most, or what is left of the memory (`keep` of the stream's integers, 0: none); the expected bytes are what a price says. `whole: true` (optional): keeping only a part is slower than keeping none, so the plan gives room for at least the expected bytes or none |
| `keeps: 'X'` on a buffer | The room: owned state of `u8`, one a program, its length made of `keep`. It is not cleared when a run starts. Where each piece lies is owned state of the program's own |
| `c.keep(count)` | In a phase that owns the buffer, room for `count` elements of it: the first element, or −1 where none is left. What a unit writes there only units of the same number read. On shared memory every member takes from the one buffer; handed over, each from its own units' parts |
| `['kept', 'X', blocks]` in the plan | Said once, before a block of a later traversal is named: every unit kept its entries of the first `blocks` blocks of the traversal. No later call names one of them, and whoever fills the stream reads and posts them no more |

A run given no room says nothing and names every block of every traversal, so
a program holds both ways, and the comparison runs every example with room
for all of it, for a part and for none: no byte of a result follows it. Which
units found room can differ from run to run; the plan learns it by a counter
its units hand back.

**How the blocks arrive.** Whoever fills the stream (the reader worker, or
`fillStream` from blocks a thread holds) posts each block in pieces of at
most `PASSED_PIECE_BYTES` to whoever started the gang, which passes each to
the member it is for as it passes a member's message.

- **Shared memory:** to the first member, which copies each piece into its
  slot of the one arena and then stores `READY` in the run's control block,
  which any other member waits for before it takes a unit of a call naming
  the block, in short timed waits that also look at failure and lending.
- **Handed over:** to every member, each its **share** of the block
  (`share.js`): where the stream's phases say what their units read, the
  entries the units that member runs read of it (every entry of its own
  majors, and of the other majors those of its own minors), of the phases
  the run calls (one its `work` states no calls of, or does not name, reads nothing), cut by the
  filler, in the block's own form (every major of the block, each with the
  entries of it the share keeps; of whole rows, every row from the first
  element the member's units read to the last); where they say nothing, the
  block whole.
  A member holds each share outside its arena, in arrays the size of the
  share, gives a slot's arrays back when its next block's first piece comes
  and all of them when the run ends, and refuses a unit whose read it was
  not delivered. So the gang holds a block's entries about as many times as
  there are ways its phases split a block among the members (two for a pass
  program: by its own majors, and by its own minors), not once a member,
  and the page passes on about that many copies. Members drift apart by up
  to their slots' worth of blocks (a fast one takes its next block while a
  slow one still holds the last it read), so where the slots take block
  after block the gang holds parts of twice as many blocks as a member;
  `chain.js` counts that bound (`streamBytes`, `share.js` `shareHeldBytes`).

The first member, starting the first call that names a block no call named
before, says so (an event `{ stream, at }` that reaches the filler): every
block before it may then be filled again (every member has passed every
call that names one). Where that call flows on from a fold (above), the
last member says it instead: it finished the fold after every other member
had passed its part. Each member a block reaches says it landed (`{ stream,
landed }`), and once every one has, the gang says so to the filler, which
counts its pieces until then, or until the release frees the block, whichever
comes first (`inFlightBytes`). It posts no more than `STREAM_WINDOW` blocks
that have not landed, however many slots are free, so what is under way of a
stream held resident is what one read block after block has (the step's
`postedBytes`, which a price counts it at). Nothing waits on a shared word in a
thread that serves other work, and the first member, which nothing can tell
that a piece came, goes back to its messages every `LEND_EVERY_MS` while the
run goes on.

### An output stream: written block after block, held or spilled

A program may **write** a stream instead of reading one: a matrix of whole
rows too large to be sure of a place in the arena (Palantir's waypoint ×
cell distances), which a later step of the chain reads as a stream.

```js
streams: { D: { output: { rows: params => params.sources, row: (params, lengths) => lengths.indptr - 1, type: 'f32' } } },
shape: (params, lengths, { D }) => ({ rows: D.rows, n: D.row, blocks: D.blocks, blockRows: D.blockRows, … }),
buffers: S => ({
  head:   { type: 'i32', length: 4,                  role: 'stream', stream: 'D' },
  values: { type: 'f32', length: S.blockRows * S.n,  role: 'stream', stream: 'D' },   // one block's rows
  …
}),
phases: {
  rows: {
    stream: 'D', units: S => S.blockRows,
    writes: (S, a, u, P, into) => into.write('values', u * S.n, (u + 1) * S.n),   // its row of block a[0]
    sends: (S, bytes) => bytes.values,
    run(c, u, a) { … c.v.values[u * c.S.n + j] = …; },
  },
},
*plan(S) { for (let b = 0; b < S.blocks; b++) yield ['rows', b]; … },
```

| Part | Rules |
| --- | --- |
| `output: { rows, row, type }` | The matrix the run writes: its rows and a row's elements, from the parameters and the inputs' lengths, and their type. It is cut in rows (`../program.js` `outputCutOf`: `blockRows` a block; unless the request says, what `OUTPUT_BLOCK_BYTES` holds, rounded down to a multiple of the workers that write it), and its integers `{ blocks, rows, row, blockRows }` are `shape`'s third argument. It has no traversals: each block is written once |
| Its parts | A head and one part of `blockRows × row` elements of `type`: a block's rows. The engine writes each block's head (`rowsHead`: `[first row, end row, rows, 0]`) |
| A phase with `stream: 'D'` | Writes block `a[0]`: its units declare the rows they write (`writes`, element ranges of the rows part, in the call's slot), and between them every element of the block's rows (a guarded run in one thread refuses a block they leave short). It reads nothing of the block, overwrites, owns and folds nothing, writes no scattered elements, and hands back integer counters only. `sends` counts the rows it writes |
| The order | Blocks are written in order; naming a block says every block before it is whole. The plan writes every block (a plan that ends short is refused) |
| A WebAssembly program | May write an output stream: its slots lie in the arena on both transports, so a kernel writes a block's rows where `c.at` points (`../programs/shortest-paths.js`). It reads no stream: handed over, a member holds its share of a block outside the memory its kernels point into |

Where the stream goes is the plan's, never the program's, and no byte of a
result depends on it:

- **Held**: its slots hold every block. They lie in the arena on both
  transports (handed over, what the units write goes round the gang as
  state does, so every member's arena holds every block) and live until
  the last step that reads the stream, which reads it **in place**
  (`streams: { R: { from: { step, stream: 'D' } } }`: its slots are the
  writer's, every block whole from the start).
- **Spilled**: its slots hold `STREAM_SLOTS` blocks for the step only. What
  the units write goes to the first member, which hands each block on over
  the stream's port (`gang.js` `spills`) once the plan names a later block,
  before its slot takes another (on shared memory while the other members
  run that call's units). A later step that reads it is filled like any
  stream, by whoever kept it (the reader worker, from the computed store's
  scratch: `data/kept/computed-store.js` `spill`, `streamSpill`), traversal
  after traversal, with the writer's cut (`handoff.js` `rowsSource`).

`chain.js` plans an output stream spilled unless the request says its
slots, or it has no more blocks than `STREAM_SLOTS` (held at no cost); the
page's plan holds it where the chain then still fits the room
(`app/worker-pool/kernel-run.js`), and a spilled one in one slot is
refused. In one thread (`runInline`) and on a test's gang (`runOnGang`) the
stream comes back among the outputs as one array of its rows, held or
spilled, which is what the comparison holds equal under every cut and slot
count. `toy-rows-out` and `toy-rows-in` (`tests/helpers/toy-programs.mjs`)
are a writer and a reader to copy from.

### What a unit is handed

`run(c, u, a)`: `u` is the unit, `a` the call's arguments, and `c` holds

| | |
| --- | --- |
| `c.S`, `c.params` | The run's shape and parameters |
| `c.v` | Every buffer as a typed array by name, at its declared length (`c.v.lists`); of scratch, the buffers its phase names, this worker's own; on handed-over buffers, of a pair this worker's own parts of the one its call writes, and of owned state its own parts (the first worker's whole where its step gathers it) |
| `c.from` | By buffer, the element `c.v` starts at: 0 for a buffer held whole; of a pair or owned state, the first of this worker's parts where it holds those; of a stream's whole rows delivered by share, the first element of a row it holds. Index a pair's buffer and owned state at `i − c.from.B`, read into a local once a unit |
| `c.row` | By a stream's part of whole rows, the elements from one row of it to the next as this worker holds it: a row's own where it holds the block whole, its share's where it holds that |
| `c.part` | `Float64Array(partial)`, zero when the unit starts and kept through its steps: the unit's numbers |
| `c.step` | The steps the unit has taken of this call before this one: 0, then one more each time it answered `AGAIN` (below) |
| `c.streams` | The plan arrays of the run's streams, by stream (`c.streams.X.cuts`) |
| `c.x` | The WebAssembly kernels' exports (`wasm: true`), else `null` |
| `c.at` | Each buffer's byte offset in the kernels' memory: the pointer to pass a kernel (`c.x.join_range(c.at.x, …)`). Scratch included, for a WebAssembly program; of a buffer held by rows, no pointer. A number in a 32-bit memory and a BigInt in a 64-bit one: pass it as it is |
| `c.a` | The call's arguments (the same as `a`) |
| `c.member` | Which worker runs the unit. For a log line; nothing a result depends on |

Read the call's arguments by index (`a[0]`), not by destructuring them in
the parameter list (`run(c, u, [round])`): `a` is a frozen array, one
engine then compiles the whole function, loop included, far worse (measured
on the layout's epoch: developer doc 40, the numeric library), and the destructuring makes an
iterator a run.

Make an integer a unit is handed an integer once, at the entry of the
function that loops on it (`const root = a[1] | 0`): a node, a position, a
bound or a count that reaches a unit as a call's argument, or is read from a
`Float64Array` (a plan's answers are), is a double, and an argument list that
also holds a coordinate keeps every element a double. A loop that indexes with
doubles ran 2 to 3 times slower in V8 (the space tree's walk: developer doc
40).

A long unit runs in **steps**: it does a piece of work that takes
milliseconds and answers `AGAIN` (`../program.js`), and is run again with
`c.step` one more; between two steps its worker reaches a checkpoint, where
a stop is noticed and the worker can do other work. It finds where it stands
from `c.step` (the rows of step `s` are `from + s · CALL_ROWS`), and keeps
what a later step needs in its scratch or in what it writes: no other unit
runs on its worker before it is through. A step is a call and makes nothing
(a suspended function, such as a generator, makes an object each time it is
resumed, which a member would hold for its run: rule 9). An answer other
than nothing or `AGAIN` is refused.

### The rules a unit must obey

The first eight are what makes the result the same on one worker and on
eight, with or without shared memory, and the ninth what keeps a gang's
memory what its plan counts. `runInline` with `guard: true` and with
`order: 'reverse'` checks the first three; the comparison runs both.

1. **Write only what you declared.** Any byte changed outside `writes(S, a, u)`
   (scratch aside) is a failure, and so is a call whose units declare more
   bytes that cross workers than its phase `sends`. Touch only the scratch
   your phase names.
2. **Read only inputs and what earlier calls wrote**, never what another unit
   of the same call writes, and of a stream's block no more than `reads`
   says (a unit of a phase that overwrites the block: the entries it makes,
   with the block's head, `ptr` and `minor`). A round therefore reads one snapshot and writes the other
   (`yield ['join', round]`; read `S0` when `round` is even, write `S1`). A
   unit may read and update its own range in place.
3. **Never read an output.**
4. **Take nothing from the worker**: no state kept in the module or in scratch
   between units, nothing derived from `c.member` or from how many workers
   there are.
5. **Exact arithmetic only**: `+ − × ÷`, `Math.sqrt`, `Math.fround`, `Math.abs`,
   `Math.floor` and integer operations. `exp`, `log`, `log1p`, `expm1`, `log2`,
   `log10`, `pow`, `cbrt`, `sin`, `cos`, the exponent of a double (`exponentOf`)
   and a power of two (`powerOfTwo`) are the library's own (`numerics/det-math.js`), never
   `Math`'s, and so is the correctly rounded logarithm (`logRounded`) a value held to a
   reference's last bit takes; a power is its `tablePow`, written out where a call
   would cost more than the arithmetic (`POW_TABLE`). Random numbers from `../rng.js`: `draw(key3(seed, a, b), i)`
   for a draw that belongs to a position, never a generator shared by units. A number that has none (a mean of no
   cell, a share of a cell of no count) is written as the literal `NaN` (or a constant that holds it), never made
   by an invalid operation (0 / 0, 0 · ∞, ∞ − ∞, √ of a negative):
   that NaN is negative on x86, and an engine stores it as made or as the quiet NaN by how far it has compiled the
   code, so its bytes differ between engines and between runs of one (`compareProgram` holds every example's
   outputs to the quiet NaN; developer doc 40, the numeric library, "A NaN in an output").
6. **Ties go to the smaller index**, wherever an order is chosen.
7. **Float64 sums across units go through the partials** (merged in unit
   order), not through a shared accumulator; a call that reads a stream
   hands back integer counters only, and its floats go into state.
8. **Owned state is written by its own unit** in a call that owns it, and
   read only there, by a fold that owns it (each unit its own part), or on
   the first worker after a `gather`. Any other write is refused, by the guard
   and by a gang on handed-over buffers (`owned-write-not-owning`). A worker
   there holds its own parts alone, so a unit indexes the buffer at
   `i − c.from.<name>`, read into a local once a unit. Declare a buffer `owned`
   only in the shapes where nothing but its owning calls writes it: a pass by
   genes owns its cells' totals by row unit, and by cells, where the grains
   write them, the same buffer is plain state (`owned` left out of `buffers`,
   and no `gather` in the plan or in `work`). "Owned state", above, has the
   whole rule.
9. **A unit makes nothing**: no array, object, view, string or closure a
   run, in its body, in what its phase declares of it, or in a helper either
   calls, because a gang's member holds its arena and one engine then
   collects nothing it makes for the whole run (developer doc 40, the engine and the worker gang: the gang's
   garbage). Read a range as numbers (`../pass/grain.js` `rowUnitFirst`,
   `rowUnitEnd`; `../pass/stream.js` `geneUnitFirst`, `geneUnitEnd`), never
   by destructuring a pair, and the call's arguments by index; tell what a
   phase declares (`writes`, `reads`, `tile`) to the sink it is handed,
   whose arrays the executor keeps for the run; work in declared scratch
   (a QR, an eigen problem, a loess fit and a sort of a range each have a
   form that does: `../linalg/`, `../loess.js`, `../order-stats.js`
   `sortInPlace`, `orderByKey`); copy element by element, not through a
   view of the unit's own, or a whole part of owned state through the view
   the engine made of it (`viewed`, `c.parts`); run a long unit in steps (`AGAIN`), not as a generator.

### Running a program in a Node test

```js
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const inputs = { latent: Float32Array.from({ length: 200 * 8 }, …) };
const { outputs, summary } = runInline(PROGRAM, { params: { d: 8, k: 5 }, inputs, guard: true });
// outputs.out is a typed array of its own, at the length the run made.
```

- `guard: true` fails a unit that breaks rule 1 (naming the buffer and the
  element, or the scratch its phase does not name) and two units that
  declare the same bytes, and hands a unit of a
  phase that says what it reads of a stream only that of its block (as a
  member on handed-over buffers holds no more), failing it if it writes any:
  a unit that reads more than it says gives other bytes. A unit of a phase
  that overwrites its block is handed the block in its slot, and fails if it
  changes any of it but the entries it declares. It refuses a unit whose
  read, or weight, follows from more of the call than its block
  (`program-read-beyond-block`): handed over, a member is given its share of
  a block before any call names a batch or a part of it. An example of a
  program that names a block in several calls has a block of more than one.
  It copies the arena, and
  reads the whole arena after each unit (a word at a time), so a guarded run
  costs units × arena: keep an example's arena small.
- `order: 'reverse'` runs each call's units last to first: a program that
  breaks rule 2 gives other bytes.
- A WebAssembly program is run with `kernels`: the compiled
  `WebAssembly.Module`, or the JavaScript twin's factory, `buffer => exports`
  (the same export names and arguments as the C, pointers as byte offsets
  into `buffer`). The twin of the app's kernels is
  `tests/helpers/numerics-twin.mjs`, exporting `twin(buffer)` (one twin a C
  file of `scripts/wasm-numerics/`, joined there); their binary is
  `assets/wasm/numerics.wasm`. A C file's `warm_*` export runs each of its
  kernels on a problem of its own, so V8 has them optimised before a run's
  long calls (`member.js` `warmKernels`); a kernel added to a file joins its
  warm-up, and the twin answers the warm-up with nothing done. A kernel a run
  calls hundreds of times (`shuffles.c`, `tiles.c`) needs none.
- `wide: true`, with the kernels' 64-bit build (`assets/wasm/numerics64.wasm`)
  as `kernels`, lays the run out in a 64-bit memory: pointers are then
  BigInts. The comparison runs it where the engine makes such memories.
- A stream is given as a block source (`handoff.js` `BlockSource`:
  `{ stream: true, integers, plan, block(j) }`), and `slots` says how many
  blocks its slots hold. A matrix held in memory gives one:
  `../pass/blocks.js` `blocksOf(inMemoryMatrix(…), { orientation, scope,
  genes })`, and a program's example gives `streamOfMatrix(matrix, options)`,
  which the comparison cuts.
- Once the program's line is in `../programs/index.js`,
  `tests/numerics-programs.test.mjs` (its first example) and
  `tests/numerics-programs-sweep.test.mjs` (every other) run each example in one thread,
  reversed, and on gangs of 2 and 3 threads on shared memory and 3 on
  handed-over buffers (and the twin against the binary), and compares all of
  them byte for byte. An example gives a stream as a matrix the comparison
  can cut (`{ stream: true, orientations, cut(options) }`), and each of those
  runs is made under every cut: read by rows and by genes where the example
  reads both, the example's own slot size, one major a block and one block a
  traversal, row units of 64, the rule's and 4,096, slots of 2 and 3, and one major a block held resident. Until then, call `compareProgram(PROGRAM, gang)`
  (`tests/helpers/compare-program.mjs`, with `startNodeGang(3)` of
  `tests/helpers/node-gang.mjs`) from your own test; a worker of that gang
  finds a program only among the app's (`../programs/index.js`) and the toys.

`tests/helpers/toy-programs.mjs` has small complete programs to copy
from: rounds on a snapshot with a stopping rule, a consumed input with `over`
and `'scattered'`, a unit in steps (`toy-chunks`), kernels with scratch in the memory, and
a stream read in two traversals by rows or by genes with owned state folded
through its units and gathered, and a plan that ends early (`toy-pass`).

### Between the neighbour search and the neighbour weights

The search's outputs are the neighbour weights' inputs, under these names:

| Buffer | Type and length | Holds |
| --- | --- | --- |
| `knnIndices` | `i32`, n·k | Row i: the k nearest other cells of cell i, as positions in the scope (0 … n−1), nearest first; equal distances by the smaller position; `−1` where a cell has fewer than k. The cell itself is not in its row |
| `knnDistances` | `f32`, n·k | The squared Euclidean distance of each entry, as the kernel summed it in float32 (four lanes, `((l0+l1)+l2)+l3`, then the tail); `Infinity` where the index is `−1` |

`k` is the number of other cells (scanpy's `n_neighbors − 1`). The neighbour
weights take each distance as `Math.fround(Math.sqrt(d))`.

Both neighbour programs give these outputs, and the same summary:
`neighborProgramFor(cells)` (`../programs/neighbor-search.js`) says which
one searches a latent of a size, `neighborSearchParams` the approximate
search's parameters (the columns searched `kappa`, the columns a round joins
`join`, the trees). A row with a value that is not finite is no cell: its
own row is empty and no row lists it (`summary.nonFinite` counts them). A
cell of the approximate search can have fewer than k entries where its lists
met fewer cells. The summary's `recallMean` and `recallP1` are the mean and
the 1st percentile, over `recallSampled` cells searched exactly, of the share
of a cell's true neighbours its row holds; `distanceRatioMean` and
`distanceRatioMost` are the mean and the largest, over the same cells, of the
sum of a row's distances over the sum of its true neighbours' (1: the row is
as near as the truth, whichever cells it holds).

The search in sets (`../programs/set-search.js`), of cells against other cells
than their own neighbours, writes the same two buffers a query a row, `k`
entries a set, positions of the latent's rows: against a reference (one set)
`query-weights.js` weighs them as umap-learn's transform does and
`label-vote.js` votes over them; against the batches of a dataset
`balanced-lists.js` makes them BBKNN's lists.

### The graph: what the neighbour weights write, what the layout, the clustering and the locality order read

`neighbor-weights` (`../programs/neighbor-weights.js`; parameters `nNeighbors`,
which counts the cell itself as scanpy's `n_neighbors` does, so the lists are
`nNeighbors − 1` wide, `kernel` (`umap`, `adaptive`, `distance`) and, for
`adaptive`, `scaleNeighbor`) reads `knnIndices` and `knnDistances` and writes a
sparse matrix in rows, and for `umap` a second:

| Buffer | Type | Holds |
| --- | --- | --- |
| `indptr`, `indices`, `data` | `i32` n + 1, `i32`, `f32` | `obsp['connectivities']` for `umap`: UMAP's fuzzy simplicial set (`adaptive`: Palantir's kernel, `W + Wᵀ`; `distance`: the distances, a distance of 0 an edge). Row i is `indices[indptr[i] … indptr[i + 1])`, columns ascending; an entry and its mirror hold the same bits; no row holds itself; no weight is 0 but a distance of 0 in `distance` |
| `distancesIndptr`, `distancesIndices`, `distancesData` | the same | (`umap` only) `obsp['distances']` as scanpy writes it: row i is cell i's list, nearest first (so its columns do not ascend), distances not squared, a neighbour at distance 0 as a stored zero |

`neighbor-graph-weights` (the same module; parameters `kernel` (`perplexity`)
and `perplexity`) reads a graph of distances, `neighborsIndptr`,
`neighborsIndices`, `neighborsDistances` (`i32` n + 1, `i32`, `f32`: a row a
cell of its neighbours and their distances, not squared, in any order, no
cell twice and not the cell itself), as `neighbor-weights` writes
`distancesIndptr`, `distancesIndices`, `distancesData` and as the reader hands
a stored `obsp['distances']` over, and writes `indptr`, `indices`, `data` as
above: t-SNE's joint affinities P, summing to 1. Its summary: `cells`,
`entries`, `listed`, `perplexitySteps`, and the cells whose perplexity is out of
reach, by side: `cellsFewNeighbors` (fewer neighbours than it asks) and `cellsTiedNearest` (more tied at the
nearest distance than it asks, or a perplexity under 1).

`indices` and `data` are declared at the most entries the lists can make
(two an entry of the lists); the run's `lengths` and its summary's `entries`
say how many were made, and `indptr[n]` holds the same number.

`umap-layout` and `leiden` read a graph under the names `indptr`, `indices`,
`data` (`../programs/graph-input.js`): a symmetric matrix as above, whether
this chain made it or a file stored it (the reader checks a stored one once
and hands a diagonal over apart). They count its entries by `indptr[n]` and
read nothing past it, so `indices` and `data` may be an earlier step's
buffers at their declared length. `graph-order` reads the pattern alone
(`indptr`, `indices`: `graph-input.js` `patternBuffers`) and an optional
`selfWeight`; `graph-eigen` reads the graph, an optional `selfWeight` and
`graph-order`'s four outputs (`perm`, `inv`, `label`, `segStart`) linked as
inputs, and reads `segStart` only up to its segments, so it may be linked at
its declared length; `ordered-graph` reads the graph and `perm`, `inv`, and
`shortest-paths` the graph it lays out.

| Program | Parameters | Other inputs | Output | Summary |
| --- | --- | --- | --- | --- |
| `umap-layout` | `dim` (2 or 3), `epochs`, `a`, `b` (`umapCurve(spread, minDist)`), `alpha` (the learning rate the epochs start at), `gamma`, `negatives`, `seed`; `mode` (`'layout'`, the default, or `'transform'`) and `fixed` (a transform's fixed vertices, its first rows) | `start` (`f32`; a layout's n·dim: `latent-start`, `spectral-start` or `paga-start` makes it, each dimension stretched to [0, 10]; a transform's fixed·dim: the embedding's own positions, kept as they are). A transform's graph: its fixed vertices' rows empty, each new vertex's row its entries to fixed vertices (an entry to a new vertex counts for nothing), in an order the caller fixes | `positions` (`f32`, n·dim; NaN for a row with no place; a transform's fixed rows the start's bytes) | a layout's `vertices`, `placed`, `nonFinite`; a transform's `vertices`, `placed`, `nonFinite` of its new vertices, and `fixed`, `fixedNonFinite`; both `epochs`, `firings`, `weightMost` |
| `forceatlas2` | `dim` (2 or 3), `iterations`, `scaling` (k_r), `gravity` (k_g), `tolerance` (τ), `theta`, `levels`, `leafPoints` (`TREE_LEVELS[dim]`, `TREE_LEAF_POINTS`) | `start` (`f32`, n·dim: `latent-start`, `spectral-start` or `paga-start`, in its own units) | `positions` (`f32`, n·dim; NaN for a row with no place), `movement` (`f64`, one an iteration) | `vertices`, `placed`, `nonFinite`, `iterations`, `movement`, `speed`, `visits` |
| `leiden` | `resolutions` (one or more), `iterations`, `randomness`, `seed`, `subset` (whether the input of that name says which vertices are clustered) | `selfWeight` (`f32`, n, or none: the graph's diagonal), `subset` (`i32`: vertices, ascending) | `labels` (`i32`, one a vertex of the scope for each resolution in turn: 0, 1, … by falling size; −1 for a vertex with no edge inside the scope) | `vertices`, `iterations`, `resolutions`, `edgeless`, and for resolution i `clusters<i>`, `quality<i>` |

A transform's new vertex is placed from its own entries and the fixed vertices
alone: no new vertex moves another.

A resolution's clusters are the same alone and in a ladder, and a subset's
are those of the subgraph it induces.

### Calling a WebAssembly kernel

A kernel takes every array as a pointer and nothing else of the memory: pass
`c.at.<buffer>` as it is, and name an element inside the buffer by an integer
argument (a row, a tree). Do no arithmetic on a pointer: it is a number in a
32-bit memory and a BigInt in a 64-bit one, and the same program runs on
both. Where a kernel takes "no buffer", pass `nonePointer` of any pointer of
the run (`nonePointer(c.at.latent)`, `../programs/neighbor-exact.js`): it is
null of the same type.

A WebAssembly program (`wasm: true`) runs with its whole arena in the
kernels' memory, so it owns no state and reads no stream. A program that
needs either calls the kernels on **a small memory outside the arena**
(`tileKernels: true`): scratch declared `forKernels: true` lies there, `c.at`
points to it, and `c.x` is the kernels made on it. A unit copies a tile of
its buffers in, calls the kernels on it many times, and copies what they made
out. Size the tile so that it stays in a core's own cache, and so that its
entries repay the copy. The memory is 32-bit whatever the arena is, and small:
one for a gang on shared memory, made with the arena, and each worker's own,
kept for its life, on handed-over buffers (a page may hold only so many).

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
- **A phase makes no array**: not its units, its `merge` or its
  declarations (rule 9). A unit works in the run's buffers and its phase's
  scratch, element by element. An array it made (a typed array, a buffer, a
  view, a `slice`) would be garbage on its worker, held until that worker's
  collector came to it and counted in no plan: a scratch buffer sized from
  the shape takes its place, and a solver works in one flat work its caller
  hands it (`linalg/sym-eigen.js` `symmetricEigen` in
  `symmetricEigenWorkLength(n)` values). A merge has no scratch, so it works
  in the partials and its answer.
  `tests/numerics-programs-sweep.test.mjs` watches every phase of every
  example under every cut for it. Nor does an executor make one a call: the
  partials, a unit's partial and the answer lie in arrays held for the run
  (`inline.js` `CallBuffers`), and a member's unit runs and its peers'
  partials too (`share.js` `UnitRuns`, `member.js` `Mesh`); a member makes a
  buffer only for what it posts, and gives back everything it made for the
  run, but its arena, when the run ends
  (`tests/numerics-held-memory-contract.mjs`).
- **A member makes nothing a unit.** An engine sizes the work its
  collector may put off by what the thread holds, and a member holds an
  arena: WebKit lets such a thread's garbage grow to about the arena's size
  before it collects any, so whatever a member made for each unit stayed in
  memory, counted by no plan, for the whole run (developer doc 40, the engine and the worker gang: the
  gang's garbage). So a unit is not awaited unless it lent its worker
  (`member.js` `runUnit` answers at once, a promise only then), the barrier
  and a block's wait answer at once unless the worker went back to its
  messages (`control.js` `arrive`, `awaitBlock`), and on handed-over buffers what the
  units of a call write is gathered in two lists kept for the run
  (`layout.js` `unitWritesInto`, `RangeList`), which join their ranges in
  place and, full, send them on before the call is through (`Mesh`
  `sendState`, `sendOutput`), so a list never outgrows what the plan counts. A
  phase's declarations (`writes`, `reads`, `tile`) are asked for each unit
  and tile, told to sinks the member keeps for its run (`WrittenRanges`,
  `../program.js` `UnitRead`, `FoldTile`), and a long unit's steps are
  calls (`AGAIN`), so neither the engine nor the program makes anything a
  unit (rule 9). `numerics-held-memory-contract` holds a gang to a few
  bytes a unit (`toy-units`), and `numerics-programs-sweep` holds every
  program's units and declarations to making nothing it can see made.

## A chain, a handoff, and the page

`chain.js` `planChain(steps, { transport, workers })` plans
steps `{ program, params, inputLengths, links, streams }` (`links`:
`{ [input]: { step, output } }`, an input that reads an earlier step's
output where it lies; `streams`: each stream's cut and its slots). A step
that reads a stream runs on as many workers as any other; the reader
decodes its blocks on its own decode workers meanwhile. Its peak,
`heldBytes`, is the arena once on shared memory and each member's own handed
over (in whole pages where it is a WebAssembly memory; they differ by the
parts of a pair and of owned state each holds), and the largest of
what a step holds beside it, which the step gives back when it ends: its
members' shares of its streams' blocks (`streamBytes`), the scratch its
members make (`scratchBytes`), the pieces its calls send (`meshBytes`),
the arrays its members hold for its calls (`callBytes`) and the pieces of
its inputs they hold as they are fed (`feedBytes`). A planner that tries
a chain on several gangs and with several streams held passes one
`share.js` `SharesMade` to every `planChain` it makes (`made`), so a
stream's shares, which follow from its step's shape, its streams' cuts and
the gang alone, are worked out once; `stepsPlanned` is a chain's steps
planned without their layout and memory, for what reads a step's declared
buffers alone.
`tests/numerics-held-memory-contract.mjs` holds every program to it,
with what the members hold measured as they hold it.
`layout.js` `chainLayout` places every step's buffers in one arena: an
output lives until the last step that reads it, and what a step leaves is
the next step's to use, so the arena is the chain's real peak.

A **handoff** (`handoff.js`) names an array of a run for another thread,
`{ type, length, row, port }`, on both transports: the array crosses the
port in pieces of whole rows in ascending offset, between that thread and
the gang's first member, within the credit its receiver grants (a piece is
made only once there is credit for it, so none waits made), and neither
side closes its port before the receiver has answered the sender's end
(`openSender`, `sendArray`, `receiveArray`, each stopped by a signal when
the other side is gone; a sender stopped before the end says why, and its
receiver fails at once with those words). A piece is its receiver's while it is handled and
is then given back (`layout.js` `releasePiece`: its buffer detached, which frees it at
once), as is a stream's piece by the last member it reaches: no idle thread
keeps one for its collector. `type` is a name of `../program.js` `ELEMENTS`, which gives
its typed array and its Zarr data type. A piece may carry `rows` (the row
each of its rows is), for a reader that meets the rows out of order (a
priority-ordered file's): every receiver that assembles an array places a
piece by one rule (`placePiece`), a run's first member and `readHandoff`
alike. An output's handoff can be read until the arena no longer holds it as
its step left it: through every step up to its last reader, the steps
between included, and not past the step before one that overwrites it
(`layout.js` `heldUntil`, `chain.js` `heldOutputsAt`), nor past the chain's
close. A read after that fails at once, naming the output and what took its
place: the first member says so of an output a step drops; of one whose
workers are ended (the chain closed, a run stopped or failed, the pool gone)
the page does, which ends them (`handoff.js` `holdSender`,
`app/worker-pool/kernel-run.js`).

The page's side (the worker pool's gang, the arena, prices, the memory
count) is `app/worker-pool/kernel-run.js`.
