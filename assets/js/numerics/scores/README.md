# `numerics/scores/`: a gene score's arithmetic (L0)

How a cell's gene score is computed, once, for the program that scores a
run's cells from a matrix pass (`../programs/gene-score.js`), which the
method `score-genes` runs and the Gene signature analysis reads. Pure functions
over arrays their caller holds; a function a program's unit calls makes
nothing (`../engine/README.md`, the rules a unit obeys).

## Owns

| Path | What it is |
| --- | --- |
| `column-moments.js` | A gene column's moments as the analyses take them: the Neumaier step (`neumaierStep`, the one compensated sum of the analyses), a sample's description in one pass (`describeSample`), the centred sum of squares (`sumOfSquaresAbout`, `sampleSumOfSquares`), `columnStd`; and the same sums kept incrementally in `MOMENT_STATE_WIDTH` numbers a gene (`addMomentEntry`, `momentStateMean`, `addSquareEntry`, `momentStateSquares`), fed a gene's entries in ascending position in any pieces with the bits of the whole loop. The one error of a sample whose indices are out of order (`sampleOrderError`). Not the pass's moments (`../pass/moments.js`) |
| `controls.js` | scanpy's module-score controls: the expression bins (`expressionBinsInto`), the draw by a mulberry32 stream read bin after bin (`mulberryNext`, `mulberryValue`), `drawControlsInto` by var position in scratch it is handed, `roundHalfEven`; its sorts and searches are `../order-stats.js` `sortInPlace` and `../pass/blocks.js` `firstAtOrAfter` |
| `cell-scores.js` | A cell's score one value at a time: the single-precision mean (`addMeanValue`, `finishMean`, `meanOf`), the double-precision affine mean of the mean z-score and of a module score's means (`addAffineValue`, `finishAffine`, `affineMeanOf`), and the module score (`moduleScore`) |
| `ucell.js` | UCell (Andreatta & Carmona 2021, as the Bioconductor package scores): a cell's sorted set values (`ucellSortCell`), an entry counted against them (`ucellAddEntry`), its ranks (`ucellCellRanks`), a set's score (`ucellSetScore`), the rank cap's room (`ucellRankFits`) |

## Invariants

- **A score sums in its recipe's gene order**: a set's genes in the set's
  order, a module score's controls in var order, never in the order they
  were read; the median and UCell's rank sums are the same in any order.
- **One arithmetic**: the program calls these functions; a copy of any of
  them elsewhere is a defect.

## Tests

| File | Holds |
| --- | --- |
| `tests/analysis-score-genes-parity.test.mjs` | The module score's binning and its controls' draw (`tests/fixtures/analysis/scanpy-reference.json`) |
| `tests/analysis-ucell-parity.test.mjs` | UCell at its edges: no value, the top genes, none within the max rank, the rank cap, NaN sorted last |
| `tests/analysis-moments-precision.test.mjs` | A column's moments against exact references |
| `tests/numerics-gene-score.test.mjs` | The incremental moments against the whole loop's (`describeSample`, `sampleSumOfSquares`) cut in any pieces; the program `gene-score` against scanpy's and UCell's references and the definitions, read by cells and by genes |
