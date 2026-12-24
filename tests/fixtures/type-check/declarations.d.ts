// A declaration file of the repository: every diagnostic fails, whatever its code.

import type { CountingGroup, NamingGroup } from './groups.js';
import type { GoneMethods } from './module-that-is-gone.js'; // expect TS2307

declare module './groups.js' {
  interface Owner extends CountingGroup, NamingGroup {} // expect TS2320
}
