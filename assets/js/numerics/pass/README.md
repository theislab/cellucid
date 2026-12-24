# `numerics/pass/`: what a matrix pass is made of (L0)

A **matrix pass** reads an expression matrix start to end, in blocks, while a
kernel program runs (the program's stream, `../engine/README.md`). This folder
holds what every reader of a pass and every program that reads one agrees on:
the block form, how a pass is cut, and the sums every Prepare method makes.
Each rule is here once, so a matrix stored by cells and the same matrix stored
by genes give the same bits, however the pass is cut and whoever runs it.

## Words

- A **pass row** is a cell of the scope, numbered in ascending stored row of
  the matrix read. Where that is not the scope's own order the pass is
  *permuted*, and a program is handed where each pass row is in the scope
  (`blocks.js` `passOrderOf`); its inputs and outputs stay at scope rows.
- A **grain** is 64 consecutive pass rows (`grain.js` `CELL_GRAIN`): every
  float summed over cells is summed a grain at a time and the grains folded in
  order. A **gene group** is 256 selected genes (`GENE_GROUP`), the same for a
  float summed over genes.
- A **block** covers majors `[head[0], head[1])` (by cells: pass rows; by
  genes: selected genes) with `head[2]` entries, in traversal `head[3]`:
  `ptr` (each major's first entry, and the end), `minor` (the selected gene,
  or the pass row, ascending within a major), `val` (the canonical value).
- A **row unit** is how many pass rows one per-cell unit of a by-genes call
  owns (`rowUnitOf`: enough of them to keep every worker busy, where the rows
  make them): a scheduling choice, never in a float.

## Owns

| Path | What it is |
| --- | --- |
| `entries.js` | The canonical entries of a major (`canonicalInto`: sorted, duplicates summed in float32 in stored order, stored zeros dropped; an unsorted major ordered by one numeric sort of `minor · 2^21 + position` keys, in runs merged stably; `data/sparse-column-index.js` `sparseColumnOf` is a call of it). Nothing else: the gene indexes and converted stores a browser keeps are stamped with it |
| `kinds.js` | The kind of an entry read as a count (`entryKind`, `addEntryKinds`, `ENTRY_COUNTERS`: a count, or not finite, negative, not a whole number) |
| `sums.js` | The per-cell sums: a gene's entries added to its cells (`addGeneToCells`), a row's sum and its genes with a value (`sumOfRow`, `nonzeroOfRow`); one float64 sum a cell, ascending gene, a value that is not finite left out; a cell's total as a model of counts reads it (`knownTotal`) |
| `moments.js` | A gene's moments: `addMoment` into four sums a gene (`MOMENT_WIDTH`), `finishMoments` to the mean, the ddof-1 variance (scanpy's formula), the cells with a value and the cells known |
| `pearson.js` | The analytic Pearson residual of a count (`pearsonResidual`), clipped; 0 where nothing is expected |
| `grain.js` | `CELL_GRAIN`, `GENE_GROUP`, `grainsOf`, `groupsOf`, `rowUnitOf`, `GENE_RUNS_MOST`, `geneRunsOf`, `geneRunFirst` and `geneRunEnd` (the runs of genes a by-cells call owns, none empty); the rows of a grain (`grainFirst`, `grainEnd`) and of a row unit (`rowUnitFirst`, `rowUnitEnd`), the genes of a gene group (`groupFirst`, `groupEnd`): every range as two numbers, so a unit reads it and makes nothing |
| `stream.js` | What a pass program declares and how it walks a block: its shape from the cut (`streamShape`, with `permuted` and the `scopeRow` check), its stream's parts and `scopeRow` input (`streamBuffers`), which block of a traversal a call reads (`blockOf`), the grain (`grainOf`) or gene unit (`geneUnitsOf`, `geneUnitFirst`, `geneUnitEnd`) a unit owns of it and a block's rows (`blockFirstRow`, `blockEndRow`), what a unit of each kind reads of a block, told to a phase's `reads` sink (`grainReads`, `geneRunReads`, `geneUnitReads`, `rowUnitReads`: on handed-over buffers each member is delivered only that), and a pass row's scope row (`scopeRowOf`) |
| `values.js` | The values a program reads of the matrix (`PASS_VALUES`: as stored, normalised to a common total, log1p, both, or logged values at another total): its part of a program's shape, buffers, factors phase and work; `passValueOf`, an entry in those values, for a program that reads each entry once; and `VALUES_PHASE` with `valuesDue` and `valuesWork`, a block's values made in place over it, for one whose readers read an entry again |
| `parts.js` | The cells of a pass by genes taken in parts, for a program that holds a row of sums a cell while the genes go by (`partsOf`, `partFirst`, `partEnd`, `partPlace`) |
| `place-rows.js` | Rows written in the order of the pass put at the scope's rows, in place (`placeRows`), for a program whose cells come in another order than the file's |
| `packed.js` | A block in fewer bytes, unpacked to the block it was bit for bit (`packBlock`, `unpackBlock`; `packedMostBytes`, the most a pass packed holds): minors in 16 bits, whole-number values in 8 or 16, and the values that are not (a fraction, −0, NaN, a larger count) listed as their bits |
| `tiles.js` | The form a run keeps the entries of a by-genes stream in, to multiply them again: about a byte and a half an entry of counts, a piece a row unit and run of genes, each value by its place in its cell's table of fifteen (`packGene`, `storePiece`, `loadPiece`; read back by the kernel `tile_gene`, `scripts/wasm-numerics/tiles.c`; `keptBytesOf`, the bytes a traversal takes at the most and is expected to) |
| `cuts.js` | A pass cut into blocks of whole majors and, by genes, gene units (`passCuts`, `passPlan`: the integers and plan arrays a program's stream is handed, among them `genesWithEntries`, the selected genes that hold an entry as far as the reader knows, which a program states work over the genes it finds entries of by, and `entries` beside `entriesMost`, those it is expected to read and the most it can, by which it makes room, within what the selected genes hold where that is known, `selectedMost`); `passPlanAtMost`, the most a cut can be where the majors are not known; `SLOT_ENTRIES`, `UNIT_ENTRIES`, `BY_CELLS`, `BY_GENES` |
| `majors.js` | What the majors of a pass hold, or the most they can (`PassMajors`): what the reader's facts carry (by cells also the most each gene holds, `geneMost`), what a price scales to another share of the cells (`majorsAt`) or to genes no one has chosen yet (`majorsOfMost`), and the cut of either (`passCutOf`), so a price and its run cut a pass by one rule |
| `blocks.js` | A matrix this thread holds, as a pass's blocks: `inMemoryMatrix` (a CSR or CSC made canonical, both orientations), `blocksOf` (a block source for a scope and a gene selection, read by cells or by genes), `streamOfMatrix` (what a program's example gives, which the comparison cuts), `exampleCounts` (a seeded matrix for examples and tests), `firstAtOrAfter` (the binary search of a major's entries) |

## Entry points

- **A program that reads the matrix:** make its shape with `streamShape`
  and declare its stream with `streamBuffers` (`stream.js`); a phase finds
  its block with `blockOf` and its grain, gene unit or rows with `grainOf`,
  `geneUnitsOf` and `geneUnitFirst`/`geneUnitEnd`, `grainFirst`/`grainEnd`,
  `rowUnitFirst`/`rowUnitEnd` or `geneRunFirst`/`geneRunEnd` (numbers: a
  unit makes nothing, `../engine/README.md`), tells what its units read
  with the matching `grainReads`, `geneUnitReads`, `rowUnitReads` or
  `geneRunReads`, and places a pass
  row's results with `scopeRowOf`. The sums are `sums.js`' and
  `moments.js`', the kinds `kinds.js`'. `../programs/matrix-totals.js` is
  the smallest such program: its by-cells and by-genes phases, the owned
  per-cell state, the kinds counted where the entries are first walked, the
  totals placed at scope rows. A change to the block form or the cut is made
  in `stream.js` and `cuts.js`, not in the programs. A value every later
  traversal of a resident stream reads (its shape's `resident`) is made once,
  in place over the block's `val`, by a phase that overwrites it
  (`values.js` `VALUES_PHASE`; `../programs/pca-krylov.js` `values`, which
  leaves out cells too; `../engine/README.md`).
- **A reader that delivers a pass:** write each major's entries through
  `canonicalInto` into the slot, and cut the pass with `passPlan`.
- **A test or an example:** `blocksOf(inMemoryMatrix(…), options)`, or
  `streamOfMatrix` for a program's example.

## Invariants

- **One tree a sum.** Per cell: one float64 sum from +0 in ascending selected
  gene. Per gene: one float64 sum from +0 in ascending pass row. Over cells: a
  sum a grain, the grains folded in order. Over genes: a sum a gene group, the
  groups merged in order. None depends on a cut, a row unit, a gene unit, a
  worker or the orientation.
- **A block holds the scope and the selection only**, its entries canonical,
  never more than its slot's entries unless one major is larger than a slot
  (it is then a block alone).
- **A float is never merged across blocks in a partial**; the kinds of entries
  are integer counters.
- **A score sums in its recipe's gene order** (`../programs/gene-score.js`):
  fixed by the recipe, never by a cut. It is the one pass program that does
  not sum a cell's values in ascending gene: a gene set's are added in the
  set's order (`../scores/README.md`).

## Tests

| File | Holds |
| --- | --- |
| `tests/numerics-pass.test.mjs` | Canonical entries against the rule, `sparseColumnOf` and scipy's integer sums; the kinds of entries; grains and the row unit; cuts; the blocks of a scope and a selection by cells and by genes; a CSR and its CSC giving the same per-cell sums, moments and `matrix-totals` bits under every cut; the moments against numpy's mean and ddof-1 variance; the Pearson residual |
| `tests/numerics-programs.test.mjs` | Every pass program's examples under every cut, orientation, row unit and slot count, in one thread, reversed and on gangs over both transports; every pass program on a CSR and its CSC with duplicates, unsorted rows and stored zeros, read either way, the same bytes; its stream declared in the one block form |
