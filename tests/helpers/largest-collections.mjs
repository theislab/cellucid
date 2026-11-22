/**
 * The largest JavaScript `Set` and `Map` code makes while a test watches: a
 * collection keyed by cell fails past 2^24 entries (V8's limit), so a path
 * that must hold any number of cells shows, on a few thousand, that none of
 * its collections grows with the cells. While watched, the global `Set` and
 * `Map` are subclasses that note the size each instance reaches (the
 * constructors fill an instance through `add` and `set`, so an instance made
 * from an iterable is counted too); `stop` puts the globals back.
 *
 * @returns {{ largest: () => number, stop: () => void }}
 */
export function watchCollections() {
  const NativeSet = globalThis.Set;
  const NativeMap = globalThis.Map;
  let largest = 0;
  const note = size => {
    if (size > largest) largest = size;
  };
  globalThis.Set = class WatchedSet extends NativeSet {
    add(value) {
      const result = super.add(value);
      note(this.size);
      return result;
    }
  };
  globalThis.Map = class WatchedMap extends NativeMap {
    set(key, value) {
      const result = super.set(key, value);
      note(this.size);
      return result;
    }
  };
  return {
    largest: () => largest,
    stop() {
      globalThis.Set = NativeSet;
      globalThis.Map = NativeMap;
    },
  };
}
