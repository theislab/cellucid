/**
 * @fileoverview Which features of a panel of antibodies a person named, in
 * one line of an option (DSB's isotype controls, the hashtags): the names
 * apart by commas, in whatever case.
 *
 * It imports no program: the page's start holds it without the engine. The
 * kernels that import it have it in their kept code.
 *
 * @module app/compute/kernels/facts/panel-names
 */

/** The names of one line, apart by commas, as they are typed. */
export const namesTyped = (/** @type {string} */ asked) => asked.split(',').map(name => name.trim()).filter(name => name !== '');

/**
 * The places of the features `asked` names, ascending and each once, and the
 * names no feature has.
 *
 * @param {string} asked - "IgG1_control, IgG2a_control"
 * @param {...ReadonlyArray<string>} spellings - What the features are called, a list of the panel's length each: one is found by any, by an earlier one first
 * @returns {{places: number[], unknown: string[]}}
 */
export function placesNamed(asked, ...spellings) {
  const placeOf = new Map([...spellings].reverse().flatMap(names => names.map((name, at) => [name.toLowerCase(), at])));
  const wanted = namesTyped(asked);
  const places = wanted.map(name => placeOf.get(name.toLowerCase()));
  return {
    places: [...new Set(places.filter(place => place !== undefined))].sort((a, b) => a - b),
    unknown: wanted.filter((_, at) => places[at] === undefined),
  };
}
