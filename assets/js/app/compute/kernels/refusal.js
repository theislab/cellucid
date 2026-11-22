/**
 * @fileoverview A kernel's refusal of a recipe: a code and the facts it
 * names, never words. A kernel and what it imports are its method's code
 * fingerprint (`scripts/kept-code-fingerprints.mjs`), so a sentence here
 * would make every kept result again when it is reworded; the method words
 * each code (`../methods/define-method.js` `refusals`), and the plan refuses
 * the run with that sentence (`refusalSentence`, `../resolve.js`).
 *
 * @module app/compute/kernels/refusal
 */

/** What a kernel throws when a recipe cannot be computed: `code` names why, `facts` what the words say it with. */
export class KernelRefusal extends RangeError {
  /**
   * @param {string} code - One of its method's `refusals`
   * @param {Record<string, unknown>} [facts]
   */
  constructor(code, facts = {}) {
    super(code);
    this.name = 'KernelRefusal';
    this.code = code;
    this.facts = Object.freeze({ ...facts });
  }
}
