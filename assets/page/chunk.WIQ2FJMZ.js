import{a as j,b as nt,g as pt,h as dt}from"./chunk.3GJXP5KE.js";import{L as F,Z as rt,na as lt,oa as at,qa as ct,ra as st,xa as ut,ya as ft}from"./chunk.2SKW3DYP.js";import{T as et,U as ot}from"./chunk.4F6YFJKX.js";import{a as x,b as J,c as Q,h as tt,j as O}from"./chunk.AL2K2IQY.js";import{f as U}from"./chunk.Q5234SZT.js";import{a as it}from"./chunk.F7ICGC53.js";import{a as Z,e as W}from"./chunk.XZ74K7CF.js";import{z as X}from"./chunk.B3JNRQUH.js";import{a as l}from"./chunk.BLB2Q6XA.js";var bt=Object.freeze(["tissue-image","cells","highlights","edges","vector-field","paga","cell-marker","centroids","projectiles","orbit-anchor"]),Tt=Object.freeze(["cell-marker","projectiles","orbit-anchor"]),Dt=Object.freeze(bt.filter(t=>!Tt.includes(t)));var Nt=.12,St=Object.freeze(U(j.onLight)),Ct=Object.freeze(U(j.onDark));function kt(t){return nt(t)?St:Ct}l(kt,"centroidOutlineColorFor");var zt=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed as uint8, auto-normalized by WebGL

uniform mat4 u_mvpMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_modelMatrix;
${et}
flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;

void main() {
  gl_Position = u_mvpMatrix * vec4(a_position, 1.0);

  // Eye-space depth for the sprite's size (as HP_VS_FULL)
  vec4 worldPos = u_modelMatrix * vec4(a_position, 1.0);
  vec4 eyePos = u_viewMatrix * worldPos;
  float eyeDepth = -eyePos.z;

  // The sprite of every point shader (rendering/point-sprite.js), with its cap.
  gl_PointSize = pointSpriteSize(eyeDepth);
  v_radiusPx = 0.5 * gl_PointSize;

  // Reject hidden centroids before rasterisation — see HP_VS_FULL. Zeroing the
  // size alone does not hide one: the driver clamps it back to a pixel.
  //
  // This branch is live. A category filtered down to no visible cells arrives
  // with alpha 0 (app/state/managers/field/summary.js), and the centroid pass
  // draws on the renderer's depthMask(true) (centroid-points.js), so
  // without this rejection the only thing keeping a hidden centroid from
  // writing depth over a visible point is the discard in CENTROID_FS below.
  if (a_color.a < 0.01) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_color = a_color.rgb;
  v_alpha = a_color.a;
}
`,Bt=`#version 300 es
precision highp float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

uniform float u_lightingStrength;
uniform vec3 u_outlineColor; // centroidOutlineColorFor() the pane's background

out vec4 fragColor;
${ot}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  if (v_alpha < 0.01 || coverage <= 0.0) discard;

  // Simple sphere shading
  vec3 normal = vec3(coord.x, -coord.y, sqrt(max(1.0 - r2, 0.0)));
  vec3 lightDir = normalize(vec3(0.5, 0.7, 0.5));
  float NdotL = max(dot(normal, lightDir), 0.0);
  float lighting = ${F.ambient.toFixed(2)} + ${F.diffuse.toFixed(2)} * NdotL;

  const float FILLED = ${(1-Nt).toFixed(2)};
  float filled = discCoverage(r2 / (FILLED * FILLED), v_radiusPx * FILLED);
  vec3 flatColor = mix(u_outlineColor, v_color, filled);

  fragColor = vec4(mix(flatColor, v_color * lighting, u_lightingStrength), v_alpha * coverage);
}
`;function ht({highlightArray:t,transparency:a,positions:r=null,dimension:s=0,lodMembership:p=null}){let o={highlighted:0,drawn:0,unplaced:0,hidden:0};if(!(t instanceof Uint8Array))return o;let c=r!==null&&W(r,s)>0?r:null,u=l(n=>(t[n]??0)>=x,"isHighlighted"),m=l(n=>c!==null&&Z(c,s,n),"isUnplaced"),I=l(n=>a!==null&&(a[n]??0)<O,"isHidden");for(let n=0;n<t.length;n++)u(n)&&(o.highlighted++,m(n)?o.unplaced++:I(n)?o.hidden++:o.drawn++);if(p!==null&&o.drawn>0){o.drawn=0;for(let n of p.indices)u(n)&&!m(n)&&!I(n)&&o.drawn++}return o}l(ht,"highlightedCellsDrawn");var wt=Object.freeze(rt.map(t=>Math.round(t*255))),At=`rgb(${wt.join(", ")})`;function Pt({pageName:t,cellCount:a}){if(!Number.isSafeInteger(a)||a<=0)return null;let r=String(t??"").trim(),s=X(a,"cell");return{label:r===""?`Highlighted (${s})`:`Highlighted: ${r} (${s})`,color:At}}l(Pt,"highlightLegendEntry");function ee({selection:t,views:a}){let r=Pt({pageName:t.pageName,cellCount:t.totalCount});if(r===null)return null;let s=a.map(p=>ht({highlightArray:t.highlightArray,transparency:p.data?.transparency??null,positions:p.data?.positions??null,dimension:p.scientificState.dimensionLevel}).drawn>0);return s.some(Boolean)?{entry:r,panels:s}:null}l(ee,"figureHighlightLegend");var Ht="Other cells";function oe(t,{colors:a,transparency:r,highlightArray:s,highlightedColorsShown:p}){if(t===null)return null;let o=t.kind==="category",c=o?t.categories.length:0,u=new Map,m=l((i,d,y)=>i<<16|d<<8|y,"keyOf"),I=m(128,128,128);for(let i=0;i<c;i++){let d=t.filterOn===!1&&t.visible?.[i]===0?I:m(t.colors[i*3],t.colors[i*3+1],t.colors[i*3+2]);u.has(d)||u.set(d,[]),u.get(d).push(i)}let n=new Uint8Array(c),_=0;for(let i=0;i<s.length;i++){if(r!==null&&r[i]<O)continue;if(s[i]<x){_++;continue}if(!p||!o)continue;let d=m(a[i*4],a[i*4+1],a[i*4+2]);for(let y of u.get(d)??[])n[y]=1}if(!o&&p)return t;let C=n.includes(1);if(_===0&&!C)return null;let b=_>0?1:0,T=new Uint8Array((c+b)*3);o&&T.set(t.colors.subarray(0,c*3)),_>0&&T.fill(lt,c*3);let L=new Uint8Array(c+b).fill(1);o&&t.visible instanceof Uint8Array&&L.set(t.visible.subarray(0,c));let v=Array.from(n,(i,d)=>i===1?Array.isArray(t.counts?.available)?t.counts.available[d]:1:0);return{kind:"category",categories:[...o?t.categories:[],..._>0?[Ht]:[]],order:[...o?t.order:[],..._>0?[c]:[]],colors:T,visible:L,filterOn:t.filterOn!==!1,counts:{...o?t.counts??{}:{},available:[...v,..._>0?[_]:[]]}}}l(oe,"emphasizedLegendModel");function ue({positions:t,dimension:a,colors:r,colorAlpha:s,transparency:p=null,renderState:o,plotRect:c,pointDiameterViewportPx:u,drawOrder:m=null,crop:I=null,sortByDepth:n=!1,pointLayers:_=null,highlightArray:C=null,onPoint:b,onHighlight:T}){let L=tt(s,"Figure-export projected colors")==="opacity",v=L?null:st(_,"Figure-export projected point layers"),i=v===null?null:v.unreadColor.map(e=>Math.round(e*255)),d=v===null?null:v.zeroColor.map(e=>Math.round(e*255));if(!(typeof u=="number"&&Number.isFinite(u)&&u>0))throw new RangeError("Figure-export point diameter must be a finite positive number.");let y=u*(v===null?1:v.readScale),gt=l(e=>v!==null&&r[e*4+3]===Q,"isUnread"),_t=l(e=>d!==null&&r[e*4+3]===J,"isZero");if(!t||!r||!o?.mvpMatrix)return{drawn:0,skipped:0};let z=l(e=>{let f=p?p[e]??1:L?r[e*4+3]/255:1;return Number.isFinite(f)?Math.min(1,Math.max(0,f)):1},"opacityOf"),B=it(t,a,"Figure-export projected positions",{allowEmpty:!0}),w=Math.min(B,Math.floor(r.length/4));at(m,{pointCount:B});let mt=o.mvpMatrix,{source:N,viewportToPlot:vt}=ut({renderState:o,plotRect:c,crop:I}),G=vt(N.x,N.y),Lt=G.x,It=G.y,Y=c.width/N.width,yt=c.height/N.height,Et=pt(o),xt=l((e,f,g,S)=>Et(e,f,g,S)*Y*.5,"radiusAt"),h=[0,0,0],E=new Float64Array(3),$=l(e=>{let f=e*a;return h[0]=t[f],h[1]=a>1?t[f+1]:0,h[2]=a>2?t[f+2]:0,ft(mt,N,h[0],h[1],h[2],E)},"project"),q=L?null:dt(o,r),P=l(e=>q===null?E[2]:q(e,h[0],h[1],h[2],y,E[2]),"depthOfDot"),Ot=ct({count:w,drawOrder:m,colors:L?null:r,isShown:l(e=>z(e)>=O,"isShown"),isHighlighted:C===null?null:e=>C[e]>=x,depthOf:n?(e,f)=>$(e)?f?E[2]:P(e):NaN:null}),H=0;for(let e of Ot){let f=e>=w,g=f?e-w:e;if(!$(g))continue;let S=Lt+E[0]*Y,D=It+E[1]*yt,V=gt(g),M=xt(h[0],h[1],h[2],V?u:y);if(f){T(S,D,M,g);continue}let K=z(g),R=g*4,A=V?i:_t(g)?d:null;A!==null?b(S,D,A[0],A[1],A[2],K,M,g,P(g)):b(S,D,r[R],r[R+1],r[R+2],K,M,g,P(g)),H++}return{drawn:H,skipped:Math.max(0,w-H)}}l(ue,"forEachProjectedPoint");export{Nt as a,kt as b,zt as c,Bt as d,bt as e,Dt as f,ht as g,wt as h,Pt as i,ee as j,oe as k,ue as l};
