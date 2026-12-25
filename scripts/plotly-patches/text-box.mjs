// A text's box is the cells its letters are drawn in, in every browser.
//
// Plotly asks for the box of whatever it places by its size in one function,
// `Drawing.bBox`: a note, a legend's names, an axis's, a title, a label at the
// pointer. Upstream answers with the element's client rectangle. For a text
// that is no one thing: Chromium's and WebKit's ends with the letters, while
// Firefox's is the part of the screen it may paint, which reaches past them on
// every side, by one pixel on Linux and by three on a Mac. A note is placed by
// its box's corner, so its words stood that much further right than the layout
// put them, and the last of a row ran past the figure. The room a layout
// reckons is of the words as they are drawn (`plots/text-measure.js`), so the
// box is too: a character's advance by its font's height (`getExtentOfChar`).
//
// A group's box is the one around what it holds, its texts by their cells and
// everything else by its client rectangle; one without a text, and one with
// MathJax, are upstream's.
//
// `tests/plotly-text-box-contract.test.mjs` runs the function below;
// `tests/browser/analysis-plot-label-collisions.spec.mjs` draws the plots, in
// Firefox with a Mac's rectangles (`tests/browser/helpers/mac-webkit.mjs`).

/**
 * The box of `t`, a child of Plotly's tester as its point `r` is, from
 * that point; null where it holds no letter to measure. The first and the last letter of a line written one way tell its
 * ends; of one broken, marked up or written from right to left in part, every letter is asked.
 */
export const TEXT_BOX = String.raw`function cellucidTextBox(t,r){var n="text"===t.nodeName,i=n?[t]:t.querySelectorAll("text"),a=null,o=1/0,s=1/0,l=-1/0,u=-1/0;function c(t,e,r,n){o=Math.min(o,t),s=Math.min(s,e),l=Math.max(l,r),u=Math.max(u,n)}for(var f=0;f<i.length;f++){var h=i[f],p=h.getNumberOfChars();if(p>0){a=a||r.getScreenCTM().inverse();for(var d=a.multiply(h.getScreenCTM()),q=h.firstElementChild||/[\u0590-\u08ff\ufb1d-\ufefc\ud802\ud803\ud83a\ud83b]/.test(h.textContent)?1:Math.max(1,p-1),v=0;v<p;v+=q){var g=h.getExtentOfChar(v),y=d.a*g.x+d.c*g.y+d.e,m=d.b*g.x+d.d*g.y+d.f,x=d.a*g.width,b=d.b*g.width,_=d.c*g.height,w=d.d*g.height;c(y+Math.min(x,0)+Math.min(_,0),m+Math.min(b,0)+Math.min(w,0),y+Math.max(x,0)+Math.max(_,0),m+Math.max(b,0)+Math.max(w,0))}}}if(null===a)return null;if(!n)for(var k=r.getBoundingClientRect(),T=t.querySelectorAll(":not(text):not(text *)"),A=0;A<T.length;A++)if(!T[A].firstElementChild){var M=T[A].getBoundingClientRect();(M.width||M.height)&&c(M.left-k.left,M.top-k.top,M.right-k.left,M.bottom-k.top)}return{height:u-s,width:l-o,left:o,top:s,right:l,bottom:u}}`;

/** Upstream's box of an element in the tester, and what is done with it after. */
export const UPSTREAM_BOX = 'var d=o.getBoundingClientRect(),v=x.testref.node().getBoundingClientRect();e||s.removeChild(o);var g={height:d.height,width:d.width,left:d.left-v.left,top:d.top-v.top,right:d.right-v.left,bottom:d.bottom-v.top};';

/** The same, asked only where the element holds no letter. */
export const BOX = 'var v=x.testref.node(),g=cellucidTextBox(o,v);if(null===g){var d=o.getBoundingClientRect();v=v.getBoundingClientRect(),g={height:d.height,width:d.width,left:d.left-v.left,top:d.top-v.top,right:d.right-v.left,bottom:d.bottom-v.top}}e||s.removeChild(o);';

/** @type {import('../build-plotly.mjs').PlotlyPatch} */
export default Object.freeze({
  summary: 'A text\'s box is the cells its letters are drawn in, in every browser, not the larger rectangle Firefox may paint.',
  edits: Object.freeze([
    Object.freeze({
      upstream: 'x.bBox=function(t,e,r){',
      patched: `x.bBox=function(t,e,r){${TEXT_BOX}`,
    }),
    Object.freeze({ upstream: UPSTREAM_BOX, patched: BOX }),
  ]),
});
