// Two method groups that write one member of their owner differently (`declarations.d.ts` puts them on it).

export class Owner {}

export class CountingGroup {
  /** @param {number} value */
  count(value) {
    this.counted = value;
  }
}

export class NamingGroup {
  /** @param {string} value */
  name(value) {
    this.counted = value;
  }
}
