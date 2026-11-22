/**
 * A gang member thread (`node-gang-worker.mjs`) whose clock is virtual: its
 * `performance.now()` stands still until a toy program's step moves it
 * (`advanceClock` in `toy-programs.mjs`). What the member decides by the
 * clock (when it lends its worker to its messages) is then decided by the
 * steps a unit runs, at no cost of real time and the same on any machine.
 */
let now = 0;
Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
globalThis[Symbol.for('cellucid.test.advanceClock')] = ms => {
  now += ms;
};

await import('./node-gang-worker.mjs');
