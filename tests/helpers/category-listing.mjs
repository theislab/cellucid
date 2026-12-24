/**
 * What a stand-in data layer answers of how the legends show categories, their
 * order and their colors, and of which of them is the reference: the page's own
 * reads (`DataLayer`), over the fields the stand-in's `state` holds (none:
 * names and colors stay as they stand).
 */
import { DataLayer } from '../../assets/js/app/analysis/data/data-layer.js';

const { obsFieldOf, placesOf, colorsOf, groupsListed, looksOf, referenceAmong } = DataLayer.prototype;

export const CATEGORY_LISTING = Object.freeze({ obsFieldOf, placesOf, colorsOf, groupsListed, looksOf, referenceAmong });
