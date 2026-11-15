// A module worker that is handed memory to share with its page
// (`cross-origin-isolation.spec.mjs`): it writes into it, wakes whoever waits
// on it, and says what its own scope is.
self.onmessage = ({ data: { cells, value } }) => {
  const shared = cells.buffer instanceof SharedArrayBuffer;
  if (shared) {
    Atomics.store(cells, 0, value);
    Atomics.notify(cells, 0);
  }
  self.postMessage({ shared, isolated: self.crossOriginIsolated });
};
