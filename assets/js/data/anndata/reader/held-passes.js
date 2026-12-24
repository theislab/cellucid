/**
 * What the reader holds of a matrix pass a run reads more than once: each
 * block packed as its first reading made it (`numerics/pass/packed.js`), to
 * hand over again bit for bit without reading, decoding or cutting it a
 * second time.
 *
 * The run decides which passes are held, and in how many bytes at most
 * (`app/worker-pool/kernel-run.js` `planFor`, by which its price is made
 * too); nothing here judges room. A pass is held under the name the run
 * gives it, from its first reading (`matrix-pass.js` `streamMatrix`) until
 * the run lets it go (`heldPassWithin`, 0): after its last reading, and
 * however the run ends. The first blocks that fit are held, and the others
 * read again on every traversal. A reader whose dataset or caches changed
 * lets every pass go.
 *
 * What is held is counted in the working set (`compute held matrix <n>`) as
 * each block is added, by the bytes of its arrays.
 *
 * @module data/anndata/reader/held-passes
 */

import { ContractError } from '../../../utils/errors.js';
import { setWorkingSet } from '../../memory-budget.js';
import { packBlock } from '../../../numerics/pass/packed.js';

/** @typedef {import('../reader.js').AnnDataReader} AnnDataReader */

/** The passes held in this thread, naming each one's part of the working set. */
let named = 0;

/** By reader, by the run's name of each: the passes held. @type {WeakMap<AnnDataReader, Map<string, HeldPass>>} */
const held = new WeakMap();

/** A pass being held (module overview). */
class HeldPass {
  /**
   * @param {{blocks: number, bytes: number, of: string}} pass - The blocks of its cut, the most it may hold, and what
   *   is read (its matrix, its rows and its genes)
   */
  constructor({ blocks, bytes, of }) {
    this.of = of;
    this.most = bytes;
    /** What its blocks hold. */
    this.bytes = 0;
    /** @type {Array<import('../../../numerics/pass/packed.js').PackedBlock|null>} */
    this.blocks = new Array(blocks).fill(null);
    /** Whether a block did not fit: no later one is packed to find out. */
    this.full = false;
    this._part = `compute held matrix ${++named}`;
  }

  /** Whether every block is held. */
  get whole() {
    return !this.full && this.blocks.every(block => block !== null);
  }

  /**
   * Hold block `at` as it was read, where it fits. Answers whether it does.
   *
   * @param {number} at
   * @param {Parameters<typeof packBlock>[0]} block
   * @param {Parameters<typeof packBlock>[1]} of
   */
  add(at, block, of) {
    if (this.full || this.blocks[at] !== null) return false;
    const packed = packBlock(block, of);
    if (this.bytes + packed.bytes > this.most) {
      this.full = true;
      return false;
    }
    this.blocks[at] = packed;
    this.bytes += packed.bytes;
    setWorkingSet(this._part, this.bytes);
    return true;
  }

  /**
   * Hold `bytes` at most from now on: its last blocks are let go until it
   * does, and where it may hold more than before, those not held are held
   * as they are read again.
   */
  within(bytes) {
    if (bytes > this.most) this.full = false;
    this.most = bytes;
    for (let at = this.blocks.length - 1; at >= 0 && this.bytes > bytes; at--) {
      this.bytes -= this.blocks[at]?.bytes ?? 0;
      this.blocks[at] = null;
      this.full = true;
    }
    setWorkingSet(this._part, this.bytes);
  }
}

/**
 * The pass `reader` holds under `name`, in `bytes` at most from now on: the
 * one held already, or a new one.
 *
 * @param {AnnDataReader} reader
 * @param {{name: string, bytes: number}} hold - As the run asks for it
 * @param {{blocks: number, of: string}} pass - The blocks of the cut being read, and what is read (`HeldPass`)
 * @returns {HeldPass}
 */
export function heldPassOf(reader, { name, bytes }, { blocks, of }) {
  let passes = held.get(reader);
  if (passes === undefined) held.set(reader, passes = new Map());
  let pass = passes.get(name);
  if (pass === undefined) passes.set(name, pass = new HeldPass({ blocks, bytes, of }));
  if (pass.blocks.length !== blocks || pass.of !== of) throw new ContractError('held-pass-cut', `The pass '${name}' is held of ${pass.of} in ${pass.blocks.length} blocks, and read again of ${of} in ${blocks}: a name is of one pass, by one cut.`);
  pass.within(bytes);
  return pass;
}

/**
 * Hold the pass `reader` holds under `name` in `bytes` at most from now on,
 * and not at all at 0. Nothing where it holds none under it.
 *
 * @param {AnnDataReader} reader
 * @param {string} name
 * @param {number} bytes
 */
export function heldPassWithin(reader, name, bytes) {
  const passes = held.get(reader);
  passes?.get(name)?.within(bytes);
  if (bytes === 0) passes?.delete(name);
}

/** Let go of every pass `reader` holds. */
export function dropHeldPasses(reader) {
  for (const pass of held.get(reader)?.values() ?? []) pass.within(0);
  held.delete(reader);
}
