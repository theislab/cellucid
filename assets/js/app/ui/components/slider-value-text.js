/**
 * @fileoverview What a slider says it stands at.
 *
 * A range input says its position, and the position is often not what the row
 * shows beside it: a point size of 0.75 stands at 23, a grid of 48³ at 37. Every
 * slider written in `index.html` therefore says the text of its readout
 * (`.slider-value` in the same `.slider-row`) as its `aria-valuetext`, whoever
 * writes that text. A slider built by script says it as it draws it
 * (`createSliderField` in `controls.js`).
 *
 * @module ui/components/slider-value-text
 */

/**
 * Keep each slider's `aria-valuetext` at the text of its readout.
 *
 * @param {{root: Document}} options
 * @returns {{destroy: () => void}}
 */
export function initSliderValueTexts({ root }) {
  /** @type {Map<Element, HTMLInputElement>} */
  const sliderOf = new Map();
  const say = readout => sliderOf.get(readout).setAttribute('aria-valuetext', readout.textContent.trim());
  const watch = new root.defaultView.MutationObserver(records => {
    for (const readout of new Set(records.map(record => record.target))) say(readout);
  });
  for (const readout of root.querySelectorAll('.slider-row .slider-value')) {
    const slider = readout.closest('.slider-row').querySelector('input[type="range"]');
    if (slider === null) continue;
    sliderOf.set(readout, slider);
    say(readout);
    // `textContent` replaces the readout's text node: a change of its children.
    watch.observe(readout, { childList: true });
  }
  return { destroy: () => watch.disconnect() };
}
