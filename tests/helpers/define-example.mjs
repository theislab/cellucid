/**
 * A method declared for a test with its kernel beside it: the declaration
 * (`defineMethod`) and the kernel given to it (`giveKernel`), each checked
 * as the app's own are, in one spec.
 *
 * @module tests/helpers/define-example
 */
import { defineMethod, giveKernel } from '../../assets/js/app/compute/methods/define-method.js';

/** @param {Record<string, any>} spec - `defineMethod`'s, and `kernel` */
export const defineExample = ({ kernel, ...spec }) => giveKernel(defineMethod(/** @type {any} */ (spec)), kernel);
