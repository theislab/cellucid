/**
 * The history's tree properties, seeds 351 to 700 of 2100 (`history-tree-properties.mjs`
 * holds the generator and the invariants; the shards run in parallel).
 * `HISTORY_SEEDS=n` runs seeds 1 to n in the first shard instead, for a deeper local run.
 */
import { runSeeds } from './history-tree-properties.mjs';

const deeper = Number(process.env.HISTORY_SEEDS ?? 0);
if (deeper === 0) runSeeds(351, 700);
