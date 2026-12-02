/**
 * @fileoverview A refusal of the data or the recipe a computation is
 * handed: a code and the facts it names, never words. A method's kernel
 * throws one when it resolves a recipe or lays out its chain, and a program
 * throws one from its plan when the data it reads leaves nothing to compute
 * (a part of the cells at one point of the space read). A kernel and every
 * program it runs are its method's code fingerprint
 * (`scripts/kept-code-fingerprints.mjs`), so a sentence here would make every
 * kept result again when it is reworded; the method words each code
 * (`app/compute/methods/define-method.js` `refusals`), and the plan or the
 * run refuses with that sentence. It crosses a worker's wire whole
 * (`utils/error-wire.js`: its name, `code` and `facts`).
 *
 * @module numerics/refusal
 */

/** What a kernel or a program throws when what it is handed cannot be computed: `code` names why, `facts` what the words say it with. */
export class KernelRefusal extends RangeError {
  /**
   * @param {string} code - One of its method's `refusals`
   * @param {Record<string, unknown>} [facts] - Plain values (they cross a worker's wire)
   */
  constructor(code, facts = {}) {
    super(code);
    this.name = 'KernelRefusal';
    this.code = code;
    this.facts = Object.freeze({ ...facts });
  }
}
