/**
 * Every example of every Compute method's kernel, run whole, gives one
 * result on one worker and on eight, on handed-over buffers, the pool's
 * workers from their sources: a test a method's kernel of the part of the
 * list this file's name says (`helpers/compute-determinism.mjs`; the list is
 * split into as many parts as a file's bound requires,
 * `helpers/compute-determinism-parts.mjs`).
 */
import { determinismTests } from './helpers/compute-determinism.mjs';
import { test } from './helpers/test.mjs';

determinismTests(test, import.meta.url);
