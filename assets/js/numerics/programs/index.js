/**
 * @fileoverview The kernel programs of the app, said once: every program a
 * worker of the pool can run is in this list, and nowhere else.
 *
 * A program joins by its line here. From the list follow, with no further
 * edit: the workers that can run it (`engine/member.js` looks a run's program
 * up by its id), and the comparison that holds its bytes to be the same in
 * one thread and on gangs over both transports
 * (`tests/numerics-programs.test.mjs`, which refuses a program without
 * examples by name).
 *
 * @module numerics/programs
 */

import { FUZZY_GRAPH } from './fuzzy-graph.js';
import { LEIDEN } from './leiden.js';
import { NEIGHBOR_EXACT } from './neighbor-exact.js';
import { NEIGHBOR_SEARCH } from './neighbor-search.js';
import { UMAP_LAYOUT } from './umap-layout.js';

/** @type {ReadonlyArray<Readonly<import('../program.js').Program>>} */
export const PROGRAMS = Object.freeze([
  NEIGHBOR_SEARCH,
  NEIGHBOR_EXACT,
  FUZZY_GRAPH,
  UMAP_LAYOUT,
  LEIDEN,
]);
