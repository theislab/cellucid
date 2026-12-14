// A modebar takes its colours from one style sheet per set of colours (its
// bar, icon, hovered and active icon colours), added the first time a modebar
// of that set is drawn and kept, the modebar carrying its class
// (`cellucidModebarStyle`), in place of a sheet per plot that each draw and
// each update added again and each purge took away: a sheet added to or taken
// from a page makes WebKit restyle the whole page (developer doc 40, a plot's
// picture: the plots at Suo's scale). Its rules are upstream's, under the
// class in place of the modebar's id, and outrank the bundle's own modebar
// rules as the id did. The modebar's test in
// `tests/browser/analysis-picture.spec.mjs` holds it.

/**
 * The class of a set of modebar colours, its sheet added the first time:
 * `t` is the hover-only selector prefix (or ""), `e` the layout's modebar
 * colours; `a` is Plotly's Lib.
 */
export const MODEBAR_STYLE = String.raw`var cellucidModebarStyles=new Map;function cellucidModebarStyle(t,e){var r=[t,e.bgcolor,e.color,e.activecolor].join("\n"),n=cellucidModebarStyles.get(r);if(void 0===n){n="modebar-style-"+cellucidModebarStyles.size,cellucidModebarStyles.set(r,n);var i=t||".js-plotly-plot .plotly ",o=".js-plotly-plot .plotly .modebar."+n;a.addRelatedStyleRule(n,i+".modebar."+n+" .modebar-group","background-color: "+e.bgcolor),a.addRelatedStyleRule(n,o+" .modebar-btn .icon path","fill: "+e.color),a.addRelatedStyleRule(n,o+" .modebar-btn:hover .icon path","fill: "+e.activecolor),a.addRelatedStyleRule(n,o+" .modebar-btn.active .icon path","fill: "+e.activecolor)}return n}`;

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'A modebar takes its colours from one kept style sheet per set of colours, by class, in place of a sheet per plot added on each draw and taken away on each purge.',
  edits: Object.freeze([
    // The modebar module.
    Object.freeze({
      upstream: String.raw`s=r(11506).version,l=new DOMParser;function u(t){`,
      patched: String.raw`s=r(11506).version,l=new DOMParser;${MODEBAR_STYLE}function u(t){`,
    }),
    // A modebar's update: its class in place of its own sheet.
    Object.freeze({
      upstream: String.raw`a.deleteRelatedStyleRule(i),a.addRelatedStyleRule(i,s+"#"+i+" .modebar-group","background-color: "+o.bgcolor),a.addRelatedStyleRule(i,"#"+i+" .modebar-btn .icon path","fill: "+o.color),a.addRelatedStyleRule(i,"#"+i+" .modebar-btn:hover .icon path","fill: "+o.activecolor),a.addRelatedStyleRule(i,"#"+i+" .modebar-btn.active .icon path","fill: "+o.activecolor);`,
      patched: String.raw`this.element.className+=" "+cellucidModebarStyle(s,o);`,
    }),
    // A modebar's destroy keeps the shared sheet.
    Object.freeze({
      upstream: String.raw`a.removeElement(this.container.querySelector(".modebar")),a.deleteRelatedStyleRule(this._uid)}`,
      patched: String.raw`a.removeElement(this.container.querySelector(".modebar"))}`,
    }),
  ]),
});
