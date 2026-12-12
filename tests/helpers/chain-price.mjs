/**
 * The engine's price of a chain at once (`kernel-run.js` `priceChainSteps`
 * run to its end), for the contract tests that price many chains.
 */
import { finishSteps } from '../../assets/js/app/analysis/shared/concurrency-utils.js';
import { priceChainSteps } from '../../assets/js/app/worker-pool/kernel-run.js';

/**
 * @param {Parameters<typeof priceChainSteps>} asked
 * @returns {import('../../assets/js/app/worker-pool/kernel-run.js').ChainPrice}
 */
export const priceChain = (...asked) => finishSteps(priceChainSteps(...asked));
