/** Share 3 of 3 of the tests of `anndata-round-trip-full.mjs`, which says what they hold. */
// The helpers find Python in a child process.
import './helpers/process-of-its-own.mjs';
import { fullRoundTripTests } from './anndata-round-trip-full.mjs';

fullRoundTripTests(3, 3);
