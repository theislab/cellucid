import{a as Br}from"./chunk.DH34AN2N.js";import{b as wr}from"./chunk.FD6HXPMQ.js";import{g as kr}from"./chunk.224REPYP.js";import{c as Sr,d as $r}from"./chunk.CANMPGEZ.js";import{D as Tr,i as Rt}from"./chunk.OQWEXROV.js";import{h as Er}from"./chunk.K2TDI7RK.js";import{a as rr,g as Dr,j as Ur,l as Wr}from"./chunk.WIQ2FJMZ.js";import{a as Wt,b as Or}from"./chunk.JFSCDW2O.js";import{A as tn,B as br,C as oo,D as $t,E as Ut,F as no,c as lt,d as Vo,e as vt,f as St,fa as Ir,i as qo,j as dr,k as mr,l as Zo,m as Eo,n as pr,o as Jo,p as Qo,r as xr,t as yr,u as gr,v as vr,w as en,x as bt,y as To}from"./chunk.VXMOHKH6.js";import{N as ar,O as sr,P as lr,T as cr,U as eo,V as to,W as fr,e as Dt}from"./chunk.WKCNN36A.js";import{c as J}from"./chunk.KOLSNAWR.js";import{A as Ar,y as Mr}from"./chunk.IQH4UMC7.js";import{B as _r}from"./chunk.FA4DCR5N.js";import{f as zr}from"./chunk.3GJXP5KE.js";import{Da as ot,Ea as ko,Fa as _t,Ga as So,H as or,Ha as $o,I as ht,ta as Rr,ua as Lr,va as Cr,wa as Fr,xa as wt,ya as Nr,za as Pr}from"./chunk.2SKW3DYP.js";import{F as Jn,G as Qn,H as Mo,Q as er,R as tr,da as ur,ea as hr,p as Yn,q as jn,r as Vn,s as qn,v as Zn,w as tt}from"./chunk.4F6YFJKX.js";import{d as it,e as Ao,f as nr}from"./chunk.Q5234SZT.js";import{j as jo,k as ir}from"./chunk.XZ74K7CF.js";import{c as Je}from"./chunk.MZESBOJP.js";import{b as Wn}from"./chunk.SNVVQTGX.js";import{I as gt,R as Hn,j as Gn,y as Kn}from"./chunk.B3JNRQUH.js";import{A as ze,B as Xn,i as Ho,n as Yo}from"./chunk.EGI63DP7.js";import{a}from"./chunk.BLB2Q6XA.js";function la(e){let t=/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(e),o=t===null?Ao(e):t.slice(1).map(Number);if(o===null)throw new ze("color-ramp-stop",`A color ramp's stop is rgb(r, g, b) or hex, not "${e}".`);return o}a(la,"channelsOf");function ca(e,t){let o=e.findIndex(s=>s.offset>t),n=e[o===-1?e.length-1:o],i=o===-1?n:e[Math.max(0,o-1)],r=n.offset>i.offset?(t-i.offset)/(n.offset-i.offset):0;return`rgb(${i.channels.map((s,l)=>Math.round(s+(n.channels[l]-s)*r)).join(", ")})`}a(ca,"colorAt");function ro(e,{x:t,y:o,width:n,height:i},r){if(r.length===0)return;let s=r.map(({offset:y,color:b})=>({offset:y,channels:la(b)})),{a:l,d:f,e:c,f:u}=e.getTransform(),[d,m,x,w]=[l*t+c,l*(t+n)+c,f*o+u,f*(o+i)+u];e.save(),e.setTransform(1,0,0,1,0,0);for(let y=Math.floor(d);y<m;y++){let[b,g]=[Math.max(d,y),Math.min(m,y+1)];e.fillStyle=ca(s,Math.min(1,Math.max(0,(y+.5-d)/(m-d)))),e.fillRect(b,x,g-b,w-x)}e.restore()}a(ro,"fillColorRamp");function Ro(e,t){let o=[[e,t]];for(;o.length>0;){let[n,i]=o.pop();if(n===i)continue;if(n===null||i===null||typeof n!="object"||typeof i!="object")return!1;let r=n instanceof Uint8Array;if(r!==i instanceof Uint8Array)return!1;if(r){if(n.length!==i.length)return!1;for(let c=0;c<n.length;c++)if(n[c]!==i[c])return!1;continue}let s=Array.isArray(n);if(s!==Array.isArray(i))return!1;if(s){if(n.length!==i.length)return!1;for(let c=0;c<n.length;c++)o.push([n[c],i[c]]);continue}let l=Object.keys(n),f=Object.keys(i);if(l.length!==f.length)return!1;for(let c of l){if(!Object.prototype.hasOwnProperty.call(i,c))return!1;o.push([n[c],i[c]])}}return!0}a(Ro,"areLegendModelsSemanticallyEqual");var fa=" (hidden)",nn=4;function ua(e,t,o){let n=[],i="";for(let r of e.split(" ")){let s=i===""?r:`${i} ${r}`;i!==""&&o(s)>t?(n.push(i),i=r):i=s}return i!==""&&n.push(i),n}a(ua,"noteLines");var rn=1.25;function Xr(e){let t=Array.isArray(e)?e:[],o=Math.max(1,t.length-1);return t.map((n,i)=>{let r=String(n??"").trim(),s=/^(.*\S)\s+(-?\d+(?:\.\d+)?)%$/.exec(r),l=s===null?i/o:Number(s[2])/100;return{color:s===null?r:s[1],offset:Math.min(1,Math.max(0,l))}}).filter(n=>n.color!=="")}a(Xr,"colorBarStops");function Ft(e){if(e?.kind!=="category")return[];let t=e.filterOn!==!1,o=e.visible instanceof Uint8Array?e.visible:null,n=Array.isArray(e.counts?.available)?e.counts.available:null,i=[];for(let r of e.order){if(n!==null&&!(n[r]>0))continue;let s=o!==null&&o[r]===0;i.push({category:r,hidden:s&&t,grayed:s&&!t})}return i}a(Ft,"legendEntries");function Gr(e,{category:t,grayed:o}){return o?`rgb(${128}, ${128}, ${128})`:kr(e,t)}a(Gr,"swatchCssOf");var Ve=8,_e=10,at=6,Lo=.5;function ha(e){return Math.round(e)}a(ha,"columnGapPx");var Lt=8,Gt=12,an=6,da=12,Xt=.3,ma=.35;function Kt(e,t,o){let n=e+t/2;return{swatchY:n-_e/2,baseline:n+o*ma}}a(Kt,"entryPlacement");function Ct(e){return Math.max(14,Math.round(e*1.2))}a(Ct,"legendLineHeight");function pa(e,t){return t?.predictedBy?Mr(t.predictedBy):e?Tr(String(e),t?.values??null,{counts:t?.rawCounts===!0}):t?.kind==="continuous"?"Color scale":"Legend"}a(pa,"legendTitle");var xa=4;function Kr(e){return`rgb(${Rt(e).sample(.6).map(t=>Math.round(Math.max(0,Math.min(1,t))*255)).join(",")})`}a(Kr,"vectorKeyArrowCss");function Hr(e){let t=Rt(e);return[0,.25,.5,.75,1].map(o=>({offset:o,color:`rgb(${t.sample(o).map(n=>Math.round(Math.max(0,Math.min(1,n))*255)).join(",")})`}))}a(Hr,"vectorKeyRampStops");function Mt({model:e,fieldKey:t,fontPx:o,measureText:n,placement:i,extentPx:r,minWidth:s=0,highlight:l=null,vectorKey:f=null,pagaKey:c=null}){if(i!=="beside"&&i!=="below")throw new ze("legend-placement","A legend is planned beside or below its plot.");if(e==null&&l===null&&f===null&&c===null)throw new ze("legend-content","A legend lists a model, the highlighted cells, a vector field's key, a PAGA graph's key, or several.");let u=Math.max(1,Number(r)||1),d=pa(t,e),m=n(d,o,600),x=Ve+o+Lt,w=Math.max(s,i==="below"?u:0),y=e?.missing??null,b=a(F=>F===null?0:_e+at+n(F.label,o),"rowWidth"),g=a(F=>F===null?0:Lt+Ct(o),"rowSpace"),E=a((F,X)=>F===null?null:{label:F.label,color:F.color,top:X+Lt},"rowAt"),k=a(F=>E(y,F),"missingAt"),_=a(F=>E(l,F+g(y)),"highlightAt"),T=Math.max(b(y),b(l)),S=g(y)+g(l),N=xa*o,B=f===null?0:Math.max(_e*2+at+n(f.label,o),N+at+n(f.speed,o)),$=f===null?0:Lt+Ct(o)*2,R=a(F=>f===null?null:{label:f.label,speed:f.speed,colormapId:f.colormapId,top:F+S+Lt,rampWidth:N},"vectorAt"),I=c===null?0:_e*2+at+n(c.label,o),le=c===null?0:Lt+Ct(o),he=a(F=>c===null?null:{label:c.label,top:F+S+$+Lt},"pagaAt"),ie=S+$+le,Y=a(F=>Math.ceil(Math.max(w,Ve*2+Math.max(F,T,B,I),Ve*2+m)),"boxWidth");if(e?.kind==="category"){let F=e.categories||[],X=Ft(e).map(({category:W,hidden:C,grayed:O})=>({category:W,hidden:C,grayed:O,label:`${F[W]===void 0?"":Ar(F[W])}${C?fa:""}`})),ae=X.length,ge=0;for(let{label:W}of X){let C=n(W,o);C>ge&&(ge=C)}let V=Ct(o),ne=Math.ceil(_e+at+ge+ha(o)),Z,ke;if(i==="beside")Z=Math.max(1,Math.floor((u-x-ie-Ve)/V)),ke=Math.ceil(ae/Z);else{let W=Math.max(1,Math.floor((u-Ve*2)/ne));Z=Math.max(1,Math.ceil(ae/W)),ke=Math.ceil(ae/Z)}let Se=Math.min(ae,Z);return{kind:"category",title:d,fontPx:o,listTop:x,entries:X,lineHeight:V,columns:ke,rowsPerColumn:Z,columnWidth:ne,missing:k(x+Se*V),highlight:_(x+Se*V),vectorKey:R(x+Se*V),pagaKey:he(x+Se*V),width:Y(ke*ne),height:Math.ceil(x+Se*V+ie+Ve)}}if(e?.kind==="continuous"){let F=e.colorbar?.min??e.stats?.min,X=e.colorbar?.max??e.stats?.max,ae=gt(Number(F)),ge=gt(Number(X)),V=ya(e,F,X),ne=a(D=>n(D,o),"measure"),Z=0;if(V!==null)for(let D of V.split(" "))Z=Math.max(Z,ne(D));let ke=Y(Math.max(ne(ae)+da+ne(ge),Z)),Se=ke-Ve*2,W=V===null?[]:ua(V,Se,ne),C=x+Gt+an,O=W.length===0?C+o:C+o*2+nn+(W.length-1)*o*rn;return{kind:"continuous",title:d,fontPx:o,listTop:x,barWidth:Se,minText:ae,maxText:ge,noteLines:W,missing:k(O+o*Xt),highlight:_(O+o*Xt),vectorKey:R(O+o*Xt),pagaKey:he(O+o*Xt),width:ke,height:Math.ceil(O+o*Xt+ie+Ve)}}let G=Ve+o*(1+Xt);return{kind:"other",title:d,fontPx:o,listTop:x,missing:null,highlight:_(G),vectorKey:R(G),pagaKey:he(G),width:Y(0),height:Math.ceil(G+ie+Ve)}}a(Mt,"planLegend");function Yr(e,t,o){let n=t+Ve;return[e.missing,e.highlight].filter(i=>i!==null).map(({label:i,color:r,top:s})=>({label:i,color:r,itemX:n,labelX:n+_e+at,...Kt(o+s,Ct(e.fontPx),e.fontPx)}))}a(Yr,"rowsUnderList");function jr(e,t,o){let n=t+Ve,i=Ct(e.fontPx),r=Kt(o+e.vectorKey.top,i,e.fontPx),s=Kt(o+e.vectorKey.top+i,i,e.fontPx),l=r.swatchY+_e/2,f=n+_e*2,c=_e*.45;return{arrow:{x0:n,x1:f,y:l,head:c},labelX:f+at,labelBaseline:r.baseline,ramp:{x:n,y:s.swatchY,width:e.vectorKey.rampWidth,height:_e},speedX:n+e.vectorKey.rampWidth+at,speedBaseline:s.baseline}}a(jr,"vectorKeyPlacement");function Vr(e,t,o){let n=t+Ve,{swatchY:i,baseline:r}=Kt(o+e.pagaKey.top,Ct(e.fontPx),e.fontPx),s=_e*.3;return{nodes:[n+s,n+_e*2-s],y:i+_e/2,radius:s,labelX:n+_e*2+at,baseline:r}}a(Vr,"pagaKeyPlacement");function qr(e,t){if(!t||typeof t!="object")throw new ze("legend-plan","A figure legend is drawn from its plan (planLegend).");let o=e?.kind==="category"||e?.kind==="continuous"?e.kind:"other";if(t.kind!==o)throw new ze("legend-plan-kind",`A ${o} legend cannot be drawn from a ${t.kind} plan.`);if(o==="category"){let n=Ft(e);if(t.entries.length!==n.length||t.entries.some((i,r)=>i.category!==n[r].category||i.hidden!==n[r].hidden||i.grayed!==n[r].grayed))throw new ze("legend-entries","A category legend plan must list the entries of its model (legendEntries).")}if(t.missing===null!=((e?.missing??null)===null))throw new ze("legend-missing","A legend plan must have the entry for cells without a value its model has.")}a(qr,"assertPlanOfModel");function Zr(e){return e?.logEnabled===!0||e?.scale==="log"||e?.colorbar?.scale==="log"}a(Zr,"isLogColorScale");function ya(e,t,o){let n=e?.geneSample??null,i=ga(e),r=n!==null?`${$r(n)}. ${Sr(i)}`:i!==null?`Gray: ${i}`:null,s=[va(e,t,o),r].filter(l=>l!==null);return s.length===0?null:s.join(" · ")}a(ya,"buildColorScaleNote");function ga(e){return e?.zeroGray?.drawn===!0?"0":!Zr(e)||!(e.stats?.min<=0)?null:e.stats.min<0?"0 and below":"0"}a(ga,"grayValues");function va(e,t,o){if(!Zr(e)){let{centered:r=!1,ends:s=null}=e?.colorbar??{},l=[...r===!0?["Color scale centered at 0"]:[],...s===null?[]:[Er(s)]];return l.length===0?null:l.join(" · ")}let n=Number(t),i=Number(o);return Number.isFinite(n)&&Number.isFinite(i)&&n>0&&i>0?`Log10 color scale (midpoint ${gt(Math.sqrt(n*i))})`:"Log10 color scale"}a(va,"scaleNote");function ba(e,t){if(e?.kind!=="category"||t?.kind!=="category")return Ro({...e,missing:null},{...t,missing:null});if(!Ro(e.categories,t.categories)||!Ro(e.colors,t.colors))return!1;let[o,n]=[Ft(e),Ft(t)];if(e.filterOn!==!1!=(t.filterOn!==!1)&&[...o,...n].some(({grayed:r})=>r))return!1;let i=new Map(n.map(({category:r,hidden:s,grayed:l})=>[r,s||l]));return o.every(({category:r,hidden:s,grayed:l})=>!i.has(r)||i.get(r)===(s||l))}a(ba,"drawnAlike");function wa(e,t){let o=_a(e,t);return e.missing==null&&t.missing!=null?{...o,missing:t.missing}:o}a(wa,"legendOfBoth");function _a(e,t){if(e.kind!=="category")return e;let o=[...Ft(e),...Ft(t)],n=new Map(o.map(({category:r,hidden:s,grayed:l})=>[r,s||l]));if(n.size===Ft(e).length)return e;let i=e.categories.length;return{...e,filterOn:!o.some(({grayed:r})=>r),visible:Uint8Array.from({length:i},(r,s)=>n.get(s)===!0?0:1),counts:{...e.counts,available:Array.from({length:i},(r,s)=>n.has(s)?1:0)}}}a(_a,"categoriesOfBoth");function Jr(e){let t=null,o=null;for(let n of e){let i=n.scientificState.fieldKey,r=n.scientificState.legendModel;if(i===null||r===null)return null;if(t===null){t=i,o=r;continue}if(t!==i||!ba(o,r))return null;o=wa(o,r)}return t===null||o===null?null:{fieldKey:t,model:o}}a(Jr,"resolveSharedGridLegend");function Cl({legendRect:e,legendPlan:t,model:o,fontFamily:n="Arial, Helvetica, sans-serif",idPrefix:i="legend",backgroundFill:r="#ffffff",ink:s=Wt}){let l=s.mutedText,f=s.text,c=s.mutedText;if(!e)return{svg:"",defs:""};qr(o,t);let{x:u,y:d,width:m,height:x}=e,w=Ve,y=t.fontPx,b=[],g=[];b.push(`<g font-family="${J(n)}" font-size="${y}" fill="${s.text}">`);let E=r==="transparent"?"none":r;b.push(`<rect x="${u}" y="${d}" width="${m}" height="${x}" fill="${J(E)}" stroke="${s.frame}" stroke-width="1"/>`),b.push(`<text x="${u+w}" y="${d+w+y}" font-weight="600">${J(t.title)}</text>`);let k=d+t.listTop;if(t.kind==="category"){let{entries:_,rowsPerColumn:T,columnWidth:S,lineHeight:N}=t,B=o.colors;for(let $=0;$<_.length;$++){let R=Math.floor($/T),I=$%T,le=u+w+R*S,{swatchY:he,baseline:ie}=Kt(k+I*N,N,y),Y=le+_e+at,{hidden:G,label:F}=_[$];G?b.push(`<rect x="${le}" y="${he}" width="${_e}" height="${_e}" fill="none" stroke="${l}" stroke-width="1"/>`):b.push(`<rect x="${le}" y="${he}" width="${_e}" height="${_e}" fill="${Gr(B,_[$])}" stroke="${f}" stroke-width="${Lo}"/>`),b.push(`<text x="${Y}" y="${ie}" fill="${G?l:f}">${J(F)}</text>`)}}else if(t.kind==="continuous"){let _=`${i}_grad`,T=Xr(o.colorStops);g.push(`<linearGradient id="${_}" x1="0" x2="1" y1="0" y2="0">`);for(let $ of T)g.push(`<stop offset="${+($.offset*100).toFixed(3)}%" stop-color="${$.color}"/>`);g.push("</linearGradient>");let S=t.barWidth;b.push(`<rect x="${u+w}" y="${k}" width="${S}" height="${Gt}" fill="url(#${_})" stroke="${s.text}" stroke-width="0.5"/>`);let N=k+Gt+an;b.push(`<text x="${u+w}" y="${N+y}" fill="${c}">${J(t.minText)}</text>`),b.push(`<text x="${u+w+S}" y="${N+y}" text-anchor="end" fill="${c}">${J(t.maxText)}</text>`);let B=N+y*2+nn;t.noteLines.forEach(($,R)=>{b.push(`<text x="${u+w}" y="${B+R*y*rn}" fill="${c}">${J($)}</text>`)})}for(let{label:_,color:T,itemX:S,swatchY:N,labelX:B,baseline:$}of Yr(t,u,d))b.push(`<rect x="${S}" y="${N}" width="${_e}" height="${_e}" fill="${J(T)}" stroke="${f}" stroke-width="${Lo}"/>`),b.push(`<text x="${B}" y="${$}" fill="${f}">${J(_)}</text>`);if(t.vectorKey){let _=jr(t,u,d),T=Kr(t.vectorKey.colormapId),S=`${i}-vector-ramp`;g.push(`<linearGradient id="${J(S)}">${Hr(t.vectorKey.colormapId).map(I=>`<stop offset="${I.offset}" stop-color="${I.color}"/>`).join("")}</linearGradient>`);let{x0:N,x1:B,y:$,head:R}=_.arrow;b.push(`<path d="M${N} ${$}L${B-R} ${$}" stroke="${T}" stroke-width="${Math.max(1,y*.12)}"/>`),b.push(`<polygon points="${B} ${$} ${B-R} ${$-R*.6} ${B-R} ${$+R*.6}" fill="${T}"/>`),b.push(`<text x="${_.labelX}" y="${_.labelBaseline}" fill="${f}">${J(t.vectorKey.label)}</text>`),b.push(`<rect x="${_.ramp.x}" y="${_.ramp.y}" width="${_.ramp.width}" height="${_.ramp.height}" fill="url(#${J(S)})"/>`),b.push(`<text x="${_.speedX}" y="${_.speedBaseline}" fill="${f}">${J(t.vectorKey.speed)}</text>`)}if(t.pagaKey){let _=Vr(t,u,d),[T,S]=_.nodes;b.push(`<path d="M${T} ${_.y}L${S} ${_.y}" stroke="${f}" stroke-width="${Math.max(1,y*.1)}"/>`);for(let N of _.nodes)b.push(`<circle cx="${N}" cy="${_.y}" r="${_.radius}" fill="${f}"/>`);b.push(`<text x="${_.labelX}" y="${_.baseline}" fill="${f}">${J(t.pagaKey.label)}</text>`)}return b.push("</g>"),{svg:b.join(""),defs:g.length?`<defs>${g.join("")}</defs>`:""}}a(Cl,"renderSvgLegend");function Fl({ctx:e,legendRect:t,legendPlan:o,model:n,fontFamily:i="Arial, Helvetica, sans-serif",backgroundFill:r="#ffffff",ink:s=Wt}){let l=s.mutedText,f=s.text,c=s.mutedText;if(!e||!t)return;qr(n,o);let{x:u,y:d,width:m,height:x}=t,w=Ve,y=o.fontPx;e.save(),r!=="transparent"&&(e.fillStyle=r,e.fillRect(u,d,m,x)),e.strokeStyle=s.frame,e.lineWidth=1,e.strokeRect(u,d,m,x),e.fillStyle=s.text,e.font=`600 ${y}px ${i}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(o.title,u+w,d+w+y);let b=d+o.listTop;if(e.font=`${y}px ${i}`,o.kind==="category"){let{entries:g,rowsPerColumn:E,columnWidth:k,lineHeight:_}=o,T=n.colors;for(let S=0;S<g.length;S++){let N=Math.floor(S/E),B=S%E,$=u+w+N*k,{swatchY:R,baseline:I}=Kt(b+B*_,_,y),le=$+_e+at,{hidden:he,label:ie}=g[S];he?(e.strokeStyle=l,e.lineWidth=1,e.strokeRect($,R,_e,_e)):(e.fillStyle=Gr(T,g[S]),e.fillRect($,R,_e,_e),e.strokeStyle=f,e.lineWidth=Lo,e.strokeRect($,R,_e,_e)),e.fillStyle=he?l:f,e.fillText(ie,le,I)}}else if(o.kind==="continuous"){let g=o.barWidth;ro(e,{x:u+w,y:b,width:g,height:Gt},Xr(n.colorStops)),e.strokeStyle=s.text,e.lineWidth=.5,e.strokeRect(u+w,b,g,Gt);let E=b+Gt+an;e.fillStyle=c,e.textAlign="left",e.fillText(o.minText,u+w,E+y),e.textAlign="right",e.fillText(o.maxText,u+w+g,E+y),e.textAlign="left",o.noteLines.forEach((k,_)=>{e.fillText(k,u+w,E+y*2+nn+_*y*rn)})}for(let{label:g,color:E,itemX:k,swatchY:_,labelX:T,baseline:S}of Yr(o,u,d))e.fillStyle=E,e.fillRect(k,_,_e,_e),e.strokeStyle=f,e.lineWidth=Lo,e.strokeRect(k,_,_e,_e),e.fillStyle=f,e.textAlign="left",e.fillText(g,T,S);if(o.vectorKey){let g=jr(o,u,d),E=Kr(o.vectorKey.colormapId),{x0:k,x1:_,y:T,head:S}=g.arrow;e.strokeStyle=E,e.fillStyle=E,e.lineWidth=Math.max(1,y*.12),e.beginPath(),e.moveTo(k,T),e.lineTo(_-S,T),e.stroke(),e.beginPath(),e.moveTo(_,T),e.lineTo(_-S,T-S*.6),e.lineTo(_-S,T+S*.6),e.closePath(),e.fill(),ro(e,g.ramp,Hr(o.vectorKey.colormapId)),e.fillStyle=f,e.textAlign="left",e.fillText(o.vectorKey.label,g.labelX,g.labelBaseline),e.fillText(o.vectorKey.speed,g.speedX,g.speedBaseline)}if(o.pagaKey){let g=Vr(o,u,d),[E,k]=g.nodes;e.strokeStyle=f,e.fillStyle=f,e.lineWidth=Math.max(1,y*.1),e.beginPath(),e.moveTo(E,g.y),e.lineTo(k,g.y),e.stroke();for(let _ of g.nodes)e.beginPath(),e.arc(_,g.y,g.radius,0,Math.PI*2),e.fill();e.textAlign="left",e.fillText(o.pagaKey.label,g.labelX,g.baseline)}e.restore()}a(Fl,"drawCanvasLegend");function Qr(e,t,o,n){let i=e[0]*t+e[4]*o+e[8]*n+e[12],r=e[1]*t+e[5]*o+e[9]*n+e[13],s=e[2]*t+e[6]*o+e[10]*n+e[14],l=e[3]*t+e[7]*o+e[11]*n+e[15];return Math.abs(l)>1e-12?[i/l,r/l,s/l]:null}a(Qr,"unproject");function Ma(e,t,o,n,i){let r=Qr(e,o,n,-1),s=Qr(e,o,n,1);if(r===null||s===null)return null;let l=s[2]-r[2];if(l===0)return null;let f=(i-r[2])/l;if(!Number.isFinite(f))return null;let c=[r[0]+(s[0]-r[0])*f,r[1]+(s[1]-r[1])*f,i];return t[3]*c[0]+t[7]*c[1]+t[11]*c[2]+t[15]>0?c:null}a(Ma,"rayOnPlane");function ni({dimension:e,navigationMode:t}){return e<=2&&t==="planar"}a(ni,"figureViewHasAxes");function ri({xLabel:e,yLabel:t},o){return{xLabel:e.trim()||o[0],yLabel:t.trim()||(o[1]??"")}}a(ri,"figureAxisTitles");function ii(e,t){return e.map(o=>t===!0&&ni({dimension:o.scientificState.dimensionLevel,navigationMode:o.cameraState.navigationMode}))}a(ii,"figurePanelAxes");function ai({renderState:e,crop:t=null,dimension:o,cameraState:n,normTransform:i}){let r=Rr({renderState:e,crop:t}),s=Dt(n,"Figure axis camera state"),l=2*r.x/r.viewportWidth-1,f=2*(r.x+r.width)/r.viewportWidth-1,c=1-2*r.y/r.viewportHeight,u=1-2*(r.y+r.height)/r.viewportHeight,d=[[l,u],[f,u],[l,c],[f,c]];if(!ni({dimension:o,navigationMode:s.navigationMode}))throw Object.assign(new RangeError("Only a 1D or 2D view seen planar has axes (figureViewHasAxes)."),{code:"figure-axes-view"});let m=ir(i,"The transform of a figure's axes"),x=e.mvpMatrix,w=$o(x);if(w===null)return null;let y=a((_,T)=>{let S=Ma(w,x,_,T,0);return S===null?null:{x:jo(S[0],0,m),y:jo(S[1],1,m)}},"toAxes"),b=1/0,g=-1/0,E=1/0,k=-1/0;for(let[_,T]of d){let S=y(_,T);if(S===null||!Number.isFinite(S.x)||!Number.isFinite(S.y))return null;S.x<b&&(b=S.x),S.x>g&&(g=S.x),S.y<E&&(E=S.y),S.y>k&&(k=S.y)}return!(g>b)||!(k>E)?null:{minX:b,maxX:g,minY:E,maxY:k,...m.turned===!0?{yDown:!0}:{},...o===1?{xOnly:!0}:{}}}a(ai,"computeSourceAxisBounds");function Aa({ticks:e,step:t}){let o=0;for(let i of e)o=Math.max(o,Math.abs(i));let n=Hn(o,t);return e.map(i=>gt(i,n))}a(Aa,"tickLabels");var Ea=5,Ta=.5,ka=[1,2,2.5,4,5];function Sa(e){let t=Math.floor(Gn(e)),o=+`1e${t}`,n=e/o;for(let i of ka)if(i>n*(1+1e-9))return i*o;return+`1e${t+1}`}a(Sa,"nextNiceStep");function $a(e,t,o){if(!Number.isFinite(e)||!Number.isFinite(t)||!(t>e))throw Object.assign(new RangeError("Figure axis bounds must be finite with max above min."),{code:"figure-axis-bounds"});if(!(o>0)||!Number.isFinite(o))throw Object.assign(new RangeError("Figure axis step must be a finite positive number."),{code:"figure-axis-step"});let n=t-e,i=n*1e-9,r=[];for(let s=Math.ceil((e-i)/o);s*o<=t+i;s++)r.push(+(s*o).toFixed(12));return{labels:Aa({ticks:r,step:o}),fractions:r.map(s=>Math.min(1,Math.max(0,(s-e)/n)))}}a($a,"axisTicksAtStep");function ei({min:e,max:t,lengthPx:o,direction:n,fontPx:i,measureText:r}){if(!(o>0)||!Number.isFinite(o))throw Object.assign(new RangeError("Figure axis length must be a finite positive number."),{code:"figure-axis-length"});if(n!=="x"&&n!=="y")throw new ze("figure-axis-direction",'Figure axis direction must be "x" or "y".');let s=Math.max(4,i*Ta),l=a(d=>n==="x"?r(d,i):i,"extentOf"),f=a(d=>{let m=d.labels.map(l);for(let x=1;x<d.fractions.length;x++)if((d.fractions[x]-d.fractions[x-1])*o<(m[x-1]+m[x])/2+s)return!1;return!0},"fits"),c=Br(e,t,Ea).step,u=null;for(;;){let d=$a(e,t,c);if(d.labels.length>=2&&f(d))return d;if(d.labels.length===1&&u===null&&(u=d),c>=t-e)return u??d;c=Sa(c)}}a(ei,"planAxisTicks");var ti=6,Ht=5,io=.8,Nt=.3,Ra=.35,La=.3,Ca=.4,Fa=4;function oi(e,t){if(!(Number.isFinite(e)&&e>0))throw Object.assign(new RangeError(`Figure axes are drawn with a positive ${t} font size, not ${e}.`),{code:"figure-axis-font-size"});return e}a(oi,"axisFontOf");function sn({bounds:e,plotWidth:t,plotHeight:o,xLabel:n="",yLabel:i="",tickFontPx:r,labelFontPx:s=null,measureText:l}){if(!(t>0)||!(o>0)||!Number.isFinite(t)||!Number.isFinite(o))throw Object.assign(new RangeError("Figure axes are planned for a plot of finite positive size."),{code:"figure-axes-plot-size"});let f=oi(r,"tick"),c=s===null?f:oi(s,"axis label"),u=ei({min:e.minX,max:e.maxX,lengthPx:t,direction:"x",fontPx:f,measureText:l}),d=e.xOnly===!0?{labels:[],fractions:[]}:ei({min:e.minY,max:e.maxY,lengthPx:o,direction:"y",fontPx:f,measureText:l}),m=String(n??"").trim(),x=String(i??"").trim(),w=Math.max(3,Math.round(f*La)),y=Math.max(4,Math.round(c*Ca)),b=o+ti,g=-ti,E=[{x1:0,y1:b,x2:t,y2:b},...e.xOnly===!0?[]:[{x1:g,y1:0,x2:g,y2:o}]],k=[],_=e.xOnly===!0?0:g-Ht,T=t,S=0,N=b+Ht,B=a((G,F,X,ae)=>{_=Math.min(_,G),T=Math.max(T,F),S=Math.min(S,X),N=Math.max(N,ae)},"reach"),$=g-Ht-w,R=$,I=[];d.fractions.forEach((G,F)=>{let X=e.yDown===!0?G*o:o-G*o;E.push({x1:g,y1:X,x2:g-Ht,y2:X});let ae=X+Ra*f,ge=$-l(d.labels[F],f);R=Math.min(R,ge),k.push({text:d.labels[F],x:$,y:ae,anchor:"end",fontPx:f,vertical:!1}),I.push({left:ge,bottom:ae+Nt*f}),B(ge,$,ae-io*f,ae+Nt*f)});let le=u.labels.map(G=>l(G,f)/2),he=b+Ht+w;u.fractions.forEach((G,F)=>{let X=G*t-le[F];for(let ae of I)X<$&&ae.left<G*t+le[F]&&(he=Math.max(he,ae.bottom+w))});let ie=he+io*f;if(u.fractions.forEach((G,F)=>{let X=G*t;E.push({x1:X,y1:b,x2:X,y2:b+Ht});let ae=le[F];k.push({text:u.labels[F],x:X,y:ie,anchor:"middle",fontPx:f,vertical:!1}),B(X-ae,X+ae,he,ie+Nt*f)}),m){let G=ie+Nt*f+y+io*c,F=l(m,c)/2,X=Math.max(t/2,F);k.push({text:m,x:X,y:G,anchor:"middle",fontPx:c,vertical:!1}),B(X-F,X+F,G-io*c,G+Nt*c)}if(x){let G=R-y-Nt*c,F=l(x,c)/2,X=Math.min(o/2,o-F);k.push({text:x,x:G,y:X,anchor:"middle",fontPx:c,vertical:!0}),B(G-io*c,G+Nt*c,X-F,X+F)}let Y=a(G=>G>0?Math.ceil(G+Fa):0,"margin");return{plotWidth:t,plotHeight:o,lines:E,texts:k,margins:{left:Y(-_),right:Y(T-t),top:Y(-S),bottom:Y(N-o)}}}a(sn,"planFigureAxes");function si(e,t){if(Math.abs(t.width-e.plotWidth)>1e-6||Math.abs(t.height-e.plotHeight)>1e-6)throw Object.assign(new RangeError("Figure axes are drawn on the plot they were planned for (planFigureAxes)."),{code:"figure-axes-other-plot"});let{x:o,y:n}=t;return{lines:e.lines.map(i=>({x1:i.x1+o,y1:i.y1+n,x2:i.x2+o,y2:i.y2+n})),texts:e.texts.map(i=>({...i,x:i.x+o,y:i.y+n}))}}a(si,"placeFigureAxes");function Kl({plotRect:e,axes:t,fontFamily:o="Arial, Helvetica, sans-serif",color:n="#111"}){let{lines:i,texts:r}=si(t,e),s=[`<g font-family="${J(o)}" fill="${J(n)}" stroke="${J(n)}" stroke-width="1">`];for(let l of i)s.push(`<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}"/>`);for(let l of r){let f=l.vertical?` transform="rotate(-90 ${l.x} ${l.y})"`:"";s.push(`<text x="${l.x}" y="${l.y}" text-anchor="${l.anchor}" font-size="${l.fontPx}" stroke="none"${f}>${J(l.text)}</text>`)}return s.push("</g>"),s.join("")}a(Kl,"renderSvgAxes");var Na={middle:"center",end:"right"};function Hl({ctx:e,plotRect:t,axes:o,fontFamily:n="Arial, Helvetica, sans-serif",color:i="#111"}){let{lines:r,texts:s}=si(o,t);e.save(),e.strokeStyle=i,e.fillStyle=i,e.lineWidth=1,e.textBaseline="alphabetic",e.beginPath();for(let l of r)e.moveTo(l.x1,l.y1),e.lineTo(l.x2,l.y2);e.stroke();for(let l of s)e.font=`${l.fontPx}px ${n}`,e.textAlign=Na[l.anchor],l.vertical?(e.save(),e.translate(l.x,l.y),e.rotate(-Math.PI/2),e.fillText(l.text,0,0),e.restore()):e.fillText(l.text,l.x,l.y);e.restore()}a(Hl,"drawCanvasAxes");var Pa=40,Ia=.5,za=.01,Oa=.5;function li({vectorField:e,positions:t,dimension:o,transparency:n,renderState:i,plotRect:r,crop:s=null}){let{label:l,colormapId:f,vectors:c,maxMagnitude:u,unitsPerRender:d}=e,{source:m,viewportToPlot:x}=wt({renderState:i,plotRect:r,crop:s}),w=i.mvpMatrix,y=x(m.x,m.y),b=r.width/m.width,g=Math.max(r.width,r.height)/Pa,E=Math.max(1,Math.round(r.width/g)),k=Math.max(1,Math.round(r.height/g)),_=r.width/E,T=r.height/k,S=Ia*Math.min(_,T),N=3*S,B=E*k,$=new Float64Array(B),R=new Float64Array(B*2),I=new Float64Array(B),le=new Float64Array(3),he=new Float64Array(3),ie=u>0?.01/u:0,Y=0,G=n.length;for(let W=0;W<G;W++){if(n[W]!==1)continue;let C=W*o,O=0,D=!0;for(let ve=0;ve<o;ve++){let Te=c[C+ve];Number.isFinite(Te)||(D=!1),O+=Te*Te}if(!D)continue;let A=t[C],U=o>1?t[C+1]:0,Q=o>2?t[C+2]:0;if(!Nr(w,m,A,U,Q,le))continue;let ue=c[C],ce=o>1?c[C+1]:0,ee=o>2?c[C+2]:0,de=0,Ee=0;if(ie>0&&O>0){if(!Pr(w,m,A+ue*ie,U+ce*ie,Q+ee*ie,he))continue;de=(he[0]-le[0])*b/ie,Ee=(he[1]-le[1])*b/ie}Y++;let Ce=y.x+le[0]*b-r.x,q=y.y+le[1]*b-r.y,me=Math.max(0,Math.ceil((Ce-N)/_-.5)),pe=Math.min(E-1,Math.floor((Ce+N)/_-.5)),Me=Math.max(0,Math.ceil((q-N)/T-.5)),Fe=Math.min(k-1,Math.floor((q+N)/T-.5)),Ae=Math.sqrt(O);for(let ve=Me;ve<=Fe;ve++){let Te=(ve+.5)*T-q;for(let Be=me;Be<=pe;Be++){let De=(Be+.5)*_-Ce,We=De*De+Te*Te;if(We>N*N)continue;let Ne=Math.exp(-We/(2*S*S)),Ge=ve*E+Be;$[Ge]+=Ne,R[Ge*2]+=Ne*de,R[Ge*2+1]+=Ne*Ee,I[Ge]+=Ne*Ae}}}let F={arrows:[],step:g,strokeWidth:Ba(g),speedMax:u*d,colormapId:f,label:l,cells:Y};if(Y===0)return F;let X=[...$].filter(W=>W>0).sort((W,C)=>W-C),ae=X[Math.min(X.length-1,Math.floor(.99*(X.length-1)))],ge=za*ae,V=0,ne=0;for(let W=0;W<B;W++){if(!($[W]>0)||$[W]<ge)continue;let C=Math.max(1,$[W]);V+=Math.hypot(R[W*2],R[W*2+1])/C,ne++}if(!(V>0))return F;let Z=Oa*Math.min(_,T)/(V/ne),ke=Rt(f),Se=[];for(let W=0;W<B;W++){if(!($[W]>0)||$[W]<ge)continue;let C=Math.max(1,$[W]),O=R[W*2]/C*Z,D=R[W*2+1]/C*Z,A=Math.hypot(O,D);if(!(A>.05*_))continue;let U=r.x+(W%E+.5)*_,Q=r.y+(Math.floor(W/E)+.5)*T,ue=Math.min(1,I[W]/$[W]/u),ce=ke.sample(ue).map(ee=>Math.round(Math.max(0,Math.min(1,ee))*255));Se.push({x0:U-O/2,y0:Q-D/2,x1:U+O/2,y1:Q+D/2,head:Math.min(A*.45,.4*Math.min(_,T)),rgb:ce})}return{...F,arrows:Se}}a(li,"planVectorFieldFigure");function Ba(e){return Math.max(.6,e*.07)}a(Ba,"strokeWidthOf");function ci(e){let t=e.x1-e.x0,o=e.y1-e.y0,n=Math.hypot(t,o),i=t/n,r=o/n,s=e.x1-i*e.head,l=e.y1-r*e.head,f=e.head*.5;return[e.x1,e.y1,s-r*f,l+i*f,s+r*f,l-i*f]}a(ci,"headOf");function fi(e){let t=e.x1-e.x0,o=e.y1-e.y0,n=Math.hypot(t,o);return[e.x1-t/n*e.head*.8,e.y1-o/n*e.head*.8]}a(fi,"shaftEnd");function ui(e){return[`${e.label}: mean arrows of nearby cells`,`speed 0 – ${gt(e.speedMax)}`]}a(ui,"vectorFieldKeyText");function hi(e){let[t,o]=ui({label:e.label,speedMax:e.maxMagnitude*e.unitsPerRender});return{label:t,speed:o,colormapId:e.colormapId}}a(hi,"vectorFieldLegendKey");var ye=a(e=>e.toFixed(2),"f");function Da(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:i,haloColor:r,inPlotKey:s}){if(typeof s!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");let l=['<g class="cellucid-vector-field" stroke-linecap="round" stroke-linejoin="round">'],f=e.strokeWidth;for(let c of e.arrows){let[u,d]=fi(c),m=ci(c).map(ye).join(" "),x=`rgb(${c.rgb.join(",")})`,w=J(r);l.push(`<path d="M${ye(c.x0)} ${ye(c.y0)}L${ye(u)} ${ye(d)}" fill="none" stroke="${w}" stroke-width="${ye(f*2.6)}"/><polygon points="${m}" fill="${w}" stroke="${w}" stroke-width="${ye(f*1.6)}"/><path d="M${ye(c.x0)} ${ye(c.y0)}L${ye(u)} ${ye(d)}" fill="none" stroke="${x}" stroke-width="${ye(f)}"/><polygon points="${m}" fill="${x}"/>`)}return l.push("</g>"),s&&l.push(Ua(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:i})),l.join("")}a(Da,"renderSvgVectorField");function di(e,{plotRect:t,fontSizePx:o,measure:n}){let[i,r]=ui(e),s=Math.max(8,o*.85),l=s*.5,f=s*5,c=s*2.2,u=t.width-l*4-c,d=n(i,s)<=u?[i]:fr(i,u,s,n),m=[...d,r],w=Math.max(...d.map(E=>n(E,s)+c),n(r,s)+f+s*.6)+l*2,y=s*(1.4*(m.length-1)+1.2)+l*2,b=Math.max(t.x+l,t.x+t.width-w-l),g=Math.max(t.y+l,t.y+t.height-y-l);return{lines:m,labelLines:d.length,size:s,pad:l,rampWidth:f,x:b,y:g,width:w,height:y}}a(di,"planVectorFieldKey");function mi(e,t){return e.length*t*.62}a(mi,"estimateTextWidth");function Ua(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:i}){if(e.arrows.length===0)return"";let r=di(e,{plotRect:t,fontSizePx:i,measure:mi}),s=Rt(e.colormapId),l=[0,.25,.5,.75,1].map(g=>{let E=s.sample(g).map(k=>Math.round(Math.max(0,Math.min(1,k))*255));return`<stop offset="${g}" stop-color="rgb(${E.join(",")})"/>`}).join(""),f=`cellucid-vector-ramp-${Math.round(r.x)}-${Math.round(r.y)}`,c=r.y+r.pad+r.size,u=a(g=>c+g*r.size*1.4,"lineAt"),d=u(r.labelLines),m=c-r.size*.35,x=s.sample(.6).map(g=>Math.round(Math.max(0,Math.min(1,g))*255)),w=r.x+r.pad,y=w+r.size*1.6,b=r.lines.slice(0,r.labelLines).map((g,E)=>`<text x="${ye(y+r.size*.6)}" y="${ye(u(E))}" fill="${J(o.surfaceInk)}">${J(g)}</text>`).join("");return`<g class="cellucid-vector-field-key" font-family="${J(n)}" font-size="${ye(r.size)}"><defs><linearGradient id="${f}">${l}</linearGradient></defs><rect x="${ye(r.x)}" y="${ye(r.y)}" width="${ye(r.width)}" height="${ye(r.height)}" rx="${ye(r.size*.3)}" fill="${J(o.surface)}" fill-opacity="0.85" stroke="${J(o.frame)}"/><path d="M${ye(w)} ${ye(m)}L${ye(y-r.size*.4)} ${ye(m)}" stroke="rgb(${x.join(",")})" stroke-width="${ye(Math.max(1,r.size*.12))}"/><polygon points="${ye(y)} ${ye(m)} ${ye(y-r.size*.55)} ${ye(m-r.size*.3)} ${ye(y-r.size*.55)} ${ye(m+r.size*.3)}" fill="rgb(${x.join(",")})"/>`+b+`<rect x="${ye(w)}" y="${ye(d-r.size*.75)}" width="${ye(r.rampWidth)}" height="${ye(r.size*.7)}" fill="url(#${f})"/><text x="${ye(w+r.rampWidth+r.size*.6)}" y="${ye(d)}" fill="${J(o.surfaceInk)}">${J(r.lines[r.labelLines])}</text></g>`}a(Ua,"renderSvgKey");function Wa(e,t,{plotRect:o,ink:n,fontFamily:i,fontSizePx:r,haloColor:s,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.lineCap="round",e.lineJoin="round";let f=t.strokeWidth;for(let c of["halo","color"])for(let u of t.arrows){let[d,m]=fi(u),x=ci(u),w=c==="halo"?s:`rgb(${u.rgb.join(",")})`;e.strokeStyle=w,e.fillStyle=w,e.lineWidth=c==="halo"?f*2.6:f,e.beginPath(),e.moveTo(u.x0,u.y0),e.lineTo(d,m),e.stroke(),e.beginPath(),e.moveTo(x[0],x[1]),e.lineTo(x[2],x[3]),e.lineTo(x[4],x[5]),e.closePath(),e.fill(),c==="halo"&&(e.lineWidth=f*1.6,e.stroke())}if(l&&t.arrows.length>0){let c=di(t,{plotRect:o,fontSizePx:r,measure:a((E,k)=>(e.font=`${k}px ${i}`,Math.max(e.measureText(E).width,mi(E,k))),"measure")}),u=Rt(t.colormapId);e.globalAlpha=.85,e.fillStyle=n.surface,e.fillRect(c.x,c.y,c.width,c.height),e.globalAlpha=1,e.strokeStyle=n.frame,e.lineWidth=1,e.strokeRect(c.x,c.y,c.width,c.height);let d=c.y+c.pad+c.size,m=a(E=>d+E*c.size*1.4,"lineAt"),x=m(c.labelLines),w=d-c.size*.35,y=`rgb(${u.sample(.6).map(E=>Math.round(Math.max(0,Math.min(1,E))*255)).join(",")})`,b=c.x+c.pad,g=b+c.size*1.6;e.strokeStyle=y,e.fillStyle=y,e.lineWidth=Math.max(1,c.size*.12),e.beginPath(),e.moveTo(b,w),e.lineTo(g-c.size*.4,w),e.stroke(),e.beginPath(),e.moveTo(g,w),e.lineTo(g-c.size*.55,w-c.size*.3),e.lineTo(g-c.size*.55,w+c.size*.3),e.closePath(),e.fill(),ro(e,{x:b,y:x-c.size*.75,width:c.rampWidth,height:c.size*.7},[0,.25,.5,.75,1].map(E=>({offset:E,color:`rgb(${u.sample(E).map(k=>Math.round(Math.max(0,Math.min(1,k))*255)).join(",")})`}))),e.fillStyle=n.surfaceInk,e.font=`${c.size}px ${i}`,e.textBaseline="alphabetic",e.textAlign="left",c.lines.slice(0,c.labelLines).forEach((E,k)=>e.fillText(E,g+c.size*.6,m(k))),e.fillText(c.lines[c.labelLines],b+c.rampWidth+c.size*.6,x)}e.restore()}a(Wa,"drawCanvasVectorField");function tc({data:e,dimension:t,renderState:o,plotRect:n,crop:i,ink:r,fontFamily:s,fontSizePx:l,haloColor:f,inPlotKey:c}){if(e.vectorField===null||e.vectorField===void 0)return"";let u=li({vectorField:e.vectorField,positions:e.positions,dimension:t,transparency:e.transparency,renderState:o,plotRect:n,crop:i});return Da(u,{plotRect:n,ink:r,fontFamily:s,fontSizePx:l,haloColor:f,inPlotKey:c})}a(tc,"vectorFieldSvgOf");function oc(e,{data:t,dimension:o,renderState:n,plotRect:i,crop:r,ink:s,fontFamily:l,fontSizePx:f,haloColor:c,inPlotKey:u}){if(t.vectorField===null||t.vectorField===void 0)return;let d=li({vectorField:t.vectorField,positions:t.positions,dimension:o,transparency:t.transparency,renderState:n,plotRect:i,crop:r});Wa(e,d,{plotRect:i,ink:s,fontFamily:l,fontSizePx:f,haloColor:c,inPlotKey:u})}a(oc,"drawCanvasVectorFieldOf");function Xa(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("Figure export panel index must be a non-negative integer.");let t=e,o="";do o=String.fromCharCode(65+t%26)+o,t=Math.floor(t/26)-1;while(t>=0);return o}a(Xa,"panelLetter");function pi(e){let t=e?.scientificState;return t?.embedding===void 0?null:`${t.embedding.name} ${t.dimensionLevel}D`}a(pi,"shownRepresentation");function Co(e,t,o){let n=String(e?.name??(e?.label||String(e?.id||"live"))),i=pi(e),r=i!==null&&o.some(s=>pi(s)!==i);return`${Xa(t)}. ${r?`${i} · ${n}`:n}`}a(Co,"panelTitle");var Qe=20,Fo=34,cn=14,Yt=16,Ga=10,yi=a(e=>Ga*e,"legendMinWidthBeside"),Ka=10,Ha=Object.freeze({outer:Qe,plot:Ka}),Ya=Object.freeze({outer:1,plot:1}),No=8,ln=96,ja=.5,gi=80,Va=64,At=1e-6;function vi(e){let t=Number(e);return t>0?t:cn}a(vi,"titleFontOf");function bi(e){let t=Number(e);return t>0?t:12}a(bi,"legendFontOf");function fn({width:e,height:t,plotAspect:o,title:n="",titleFontSizePx:i=cn,axes:r=null,includeLegend:s=!0,legendPosition:l="right",legendModel:f=null,legendFieldKey:c=null,legendHighlight:u=null,legendVectorKey:d=null,legendPagaKey:m=null,legendFontSizePx:x=12,fontFamily:w="Arial, Helvetica, sans-serif",measureText:y=null,figure:b=null,panel:g=!1}){let E=g?Ya:Ha,{outer:k}=E,_=y??to(w),T=String(n||"").trim(),S=T!=="",N=vi(i),{width:B,height:$}=Fr({aspect:o,width:Math.max(1,Math.round(e)),height:Math.max(1,Math.round(t))}),R=r===null?null:sn({...r,plotWidth:B,plotHeight:$,measureText:_}),I=a(D=>Math.max(E.plot,R===null?0:R.margins[D]),"margin"),le=I("left"),he=I("right"),ie=I("top"),Y=I("bottom"),G=S?Fo:0,F={x:k+le,y:k+G+ie,width:B,height:$},X=F.x+B+he,ae=F.y+$+Y,ge=f?.kind==="category"?(b?.width??0)-F.x-k:0,V=(b?.height??0)-F.y-k,ne=null,Z=null;if(s&&(f||u||d||m)){let D=bi(x);l==="right"?(Z=Mt({model:f,fieldKey:c,fontPx:D,measureText:_,placement:"beside",extentPx:Math.max($,V),minWidth:yi(D),highlight:u,vectorKey:d,pagaKey:m}),ne={x:X+Yt,y:F.y,width:Z.width,height:Z.height}):(Z=Mt({model:f,fieldKey:c,fontPx:D,measureText:_,placement:"below",extentPx:Math.max(B,ge),highlight:u,vectorKey:d,pagaKey:m}),ne={x:F.x,y:ae+Yt,width:Z.width,height:Z.height})}let ke=S?_(T,N):0,Se=Math.max(X,ne?ne.x+ne.width:0,k+ke),W=Math.max(ae,ne?ne.y+ne.height:0),C=Math.ceil(Se+k),O=Math.ceil(W+k);return{outerPadding:k,totalWidth:C,totalHeight:O,titleFontPx:N,titleRect:S?{x:k,y:k,width:C-k*2,height:Fo}:null,plotRect:F,axes:R,legendRect:ne,legendPlan:Z,vectorKeyInLegend:Z!==null&&Z.vectorKey!==null&&Z.vectorKey!==void 0,pagaKeyInLegend:Z!==null&&Z.pagaKey!==null&&Z.pagaKey!==void 0}}a(fn,"computeSingleViewLayout");function qa(e,t){return e.label===t.label&&e.speed===t.speed&&e.colormapId===t.colormapId}a(qa,"sameVectorKey");function Za(e,t){return e.label===t.label}a(Za,"samePagaKey");function xi(e,t){let o=e.filter(n=>n!==null);return o.length>0&&o.every(n=>t(n,o[0]))?o[0]:null}a(xi,"sharedKeyOf");function Ja(e,t){if(!Number.isSafeInteger(e)||e<1)throw Object.assign(new RangeError("A grid figure arranges one or more panels."),{code:"figure-grid-panel-count"});if(!Number.isSafeInteger(t)||t<1)throw Object.assign(new RangeError("A grid figure needs its arrangement's columns (a whole number, at least 1)."),{code:"figure-grid-columns"});let o=Math.min(t,e);return{cols:o,rows:Math.ceil(e/o)}}a(Ja,"computeGridDims");function Qa(e){return{padding:Je(Math.round(e*.65),6,12),header:Math.max(18,Math.round(e*1.5))}}a(Qa,"gridCellMetrics");function es({plotHeight:e,cols:t,rows:o,plotAspects:n,titleWidths:i,panelAxes:r,paneLegends:s,sharedLegend:l,legendPosition:f,metrics:c,legendFontPx:u,measure:d,figure:m}){let{padding:x,header:w}=c,y=a(C=>C.model?.kind==="category","isCategories"),b=a(C=>C.reduce((O,D)=>O+D,0),"sumOf"),g=new Array(t).fill(0),E=new Array(t).fill(0),k=new Array(t).fill(0),_=new Array(t).fill(0),T=new Array(o).fill(0),S=new Array(o).fill(0),N=new Array(o).fill(0),B=new Array(o).fill(0),$=a(C=>C%t,"colOf"),R=a(C=>Math.floor(C/t),"rowOf"),I=n.map((C,O)=>{let D=$(O),A=R(O);if(k[D]=Math.max(k[D],e*C),r[O]===null)return null;let U=sn({...r[O],plotWidth:e*C,plotHeight:e,measureText:d});return g[D]=Math.max(g[D],U.margins.left),E[D]=Math.max(E[D],U.margins.right),T[A]=Math.max(T[A],U.margins.top),S[A]=Math.max(S[A],U.margins.bottom),U}),le=S.map((C,O)=>x*2+w+T[O]+e+C),he=m.height===null||s.some(C=>C?.side==="below")?0:Math.max(0,m.height-b(le))/o,ie=s.map((C,O)=>{if(C===null||C.side!=="right")return null;let D=Mt({model:C.model,fieldKey:C.fieldKey,fontPx:u,measureText:d,placement:"beside",extentPx:e+(y(C)?he:0),minWidth:ln,highlight:C.highlight,vectorKey:C.vectorKey,pagaKey:C.pagaKey});return _[$(O)]=Math.max(_[$(O)],No+D.width),B[R(O)]=Math.max(B[R(O)],D.height),D}),Y=k.map((C,O)=>g[O]+C+E[O]+_[O]);i.forEach((C,O)=>{let D=$(O),A=g[D]+(k[D]-e*n[O])/2;Y[D]=Math.max(Y[D],A+C)});let G=a((C,O)=>Mt({model:C.model,fieldKey:C.fieldKey,fontPx:u,measureText:d,placement:"below",extentPx:O,minWidth:ln,highlight:C.highlight,vectorKey:C.vectorKey,pagaKey:C.pagaKey}),"planBelow");s.forEach((C,O)=>{if(C===null||C.side!=="below")return;let D=$(O);Y[D]=Math.max(Y[D],G(C,Y[D]).width)});let F=new Set(s.flatMap((C,O)=>C?.side==="below"&&y(C)?[$(O)]:[])),X=m.width===null?0:Math.max(0,m.width-b(Y)-x*2*t)/Math.max(1,F.size),ae=[...Y];s.forEach((C,O)=>{if(C===null||C.side!=="below")return;let D=$(O),A=y(C)?Math.floor(ae[D]+X):0,U=G(C,Math.max(ae[D],A));ie[O]=U,A>ae[D]&&(Y[D]=Math.max(Y[D],U.width)),N[R(O)]=Math.max(N[R(O)],No+U.height)});let ge=Y.map(C=>x*2+C),V=S.map((C,O)=>x*2+w+T[O]+Math.max(e+C+N[O],B[O])),ne=b(ge),Z=b(V),ke=null,Se=ne,W=Z;return l!==null&&f==="right"?(ke=Mt({model:l.model,fieldKey:l.fieldKey,fontPx:u,measureText:d,placement:"beside",extentPx:Math.max(Z-x*2,y(l)?(m.height??0)-x:0)-w-T[0],minWidth:yi(u),highlight:l.highlight,vectorKey:l.vectorKey,pagaKey:l.pagaKey}),Se=ne+Yt+ke.width,W=Math.max(Z,x+w+T[0]+ke.height)):l!==null&&(ke=Mt({model:l.model,fieldKey:l.fieldKey,fontPx:u,measureText:d,placement:"below",extentPx:Math.max(ne,y(l)?m.width??0:0)-x*2,highlight:l.highlight,vectorKey:l.vectorKey,pagaKey:l.pagaKey}),Se=Math.max(ne,x*2+ke.width),W=Z+Yt+ke.height),{plotHeight:e,axes:I,colAxisLeft:g,colAxisRight:E,colPlotWidth:k,rowAxisTop:T,rowAxisBottom:S,colWidths:ge,rowHeights:V,gridWidth:ne,gridHeight:Z,plans:ie,sharedPlan:ke,contentWidth:Se,contentHeight:W}}a(es,"composeGrid");function wi({width:e,height:t,columns:o,views:n,plotAspects:i,panelAxes:r,title:s="",titleFontSizePx:l=cn,includeLegend:f=!0,legendPosition:c="right",legendHighlight:u=null,legendVectorKeys:d=null,legendPagaKeys:m=null,fontSize:x,legendFontSizePx:w=12,fontFamily:y="Arial, Helvetica, sans-serif",measureText:b=null,figure:g=null}){if(!Array.isArray(i)||i.length!==n.length)throw new ze("figure-grid-aspects","Grid figure layout requires one plot aspect per view.");if(!Array.isArray(r)||r.length!==n.length||r.some(K=>K!==null&&(typeof K!="object"||typeof K.bounds!="object"||K.bounds===null)))throw new ze("figure-grid-axes","Grid figure layout requires what each panel's axes show, or null (figurePanelAxes).");if(u!==null&&(!Array.isArray(u.panels)||u.panels.length!==n.length))throw new ze("figure-grid-highlighted","Grid figure layout requires whether each panel draws highlighted cells.");for(let K of i)if(!(typeof K=="number"&&Number.isFinite(K)&&K>0))throw new ze("figure-grid-aspect","A grid panel's plot aspect must be a finite positive number.");let E=b??to(y),k=String(s||"").trim(),_=k!=="",T=vi(l),S=bi(w),N=_?Fo:0,B=Qe,$=Qe+N,R=Math.max(1,Math.round(e)),I=Math.max(1,Math.round(t)),{cols:le,rows:he}=Ja(n.length,o),ie=Qa(x),Y=a(K=>u!==null&&u.panels[K]?u.entry:null,"highlightOf"),G=u!==null&&u.panels.some(Boolean)?u.entry:null;if(d!==null&&(!Array.isArray(d)||d.length!==n.length))throw new ze("figure-grid-vector-fields","Grid figure layout requires one vector field key (or null) per panel.");if(m!==null&&(!Array.isArray(m)||m.length!==n.length))throw new ze("figure-grid-paga","Grid figure layout requires one PAGA graph key (or null) per panel.");let F=a(K=>f&&d!==null?d[K]??null:null,"vectorKeyOf"),X=a(K=>f&&m!==null?m[K]??null:null,"pagaKeyOf"),ae=n.map((K,H)=>F(H)),ge=n.map((K,H)=>X(H)),V=xi(ae,qa),ne=xi(ge,Za),Z=f?Jr(n):null,ke=n.every(K=>K.scientificState.legendModel==null),Se=(ae.every(K=>K===null)||V!==null)&&(ge.every(K=>K===null)||ne!==null),W=Z!==null?{...Z,highlight:G,vectorKey:V,pagaKey:ne}:f&&ke&&Se&&(G!==null||V!==null||ne!==null)?{fieldKey:null,model:null,highlight:G,vectorKey:V,pagaKey:ne}:null,C=n.map((K,H)=>E(Co(K,H,n),x)),O=Va;for(let K of i)O=Math.max(O,gi/K);O=Math.ceil(O-At);let D={width:g===null?null:g.width-Qe*2,height:g===null||g.height===null?null:g.height-Qe*2-N},A=a((K,H,re=W)=>es({plotHeight:K,cols:le,rows:he,plotAspects:i,titleWidths:C,panelAxes:r,paneLegends:H,sharedLegend:re,legendPosition:c,metrics:ie,legendFontPx:S,measure:E,figure:D}),"compose"),U=a(K=>Math.max((Qe*2+K.contentWidth)/R,(Qe*2+N+K.contentHeight)/I),"overflowOf"),Q=a((K,H,re=!0)=>U(A(K,H,re?W:null))<=1+At,"fitsAt"),ue=a((K,H=!0)=>{let re=a(te=>Q(te,K,H),"fits"),se=O;if(!re(se))return se;let j=Math.max(se,I);if(re(j))return j;for(;j-se>1;){let te=Math.floor((se+j)/2);re(te)?se=te:j=te}return se},"largestFitting"),ce=ue(n.map(()=>null),!1),ee=n.map(()=>null);if(f&&W===null){let K=n.map((re,se)=>{let j=re.scientificState.legendModel??null,te=Y(se),xe=F(se),$e=X(se);return j===null&&te===null&&xe===null&&$e===null?null:{model:j,fieldKey:j===null?null:re.scientificState.fieldKey,highlight:te,vectorKey:xe,pagaKey:$e}}),H=a(re=>K.map(se=>se===null?null:{...se,side:re}),"sided");if(c==="right"){let re=K.map((se,j)=>{if(se===null)return null;let te=Mt({model:se.model,fieldKey:se.fieldKey,fontPx:S,measureText:E,placement:"beside",extentPx:ce,minWidth:ln,highlight:se.highlight,vectorKey:se.vectorKey,pagaKey:se.pagaKey});return{...se,side:te.width<=ce*i[j]?"right":"below"}});ee=Ee([re,H("right"),H("below")])}else ee=H("below")}function de(K){let H=ue(K);return D.height!==null?H:Math.max(H,Math.min(ce,Math.ceil(ce*ja-At)),O)}a(de,"heightFor");function Ee(K){let H=null;for(let re of K){let se=de(re),j=Math.max(1,U(A(se,re)));if(D.height===null&&j<=1+At)return re;(H===null||j<H.overflow-At||Math.abs(j-H.overflow)<=At&&se>H.plotHeight)&&(H={arrangement:re,plotHeight:se,overflow:j})}return H.arrangement}a(Ee,"arrangementOf");let Ce=de(ee),q=A(Ce,ee),{plotHeight:me}=q,{padding:pe,header:Me}=ie,Fe=[],Ae=B;for(let K of q.colWidths)Fe.push(Ae),Ae+=K;let ve=[],Te=$;for(let K of q.rowHeights)ve.push(Te),Te+=K;let Be=n.map((K,H)=>{let re=H%le,se=Math.floor(H/le),j=Fe[re],te=ve[se],xe=me*i[H],$e=j+pe+q.colAxisLeft[re],He={x:$e+(q.colPlotWidth[re]-xe)/2,y:te+pe+Me+q.rowAxisTop[se],width:xe,height:me},we=ee[H],Oe=q.plans[H],It=null;return we!==null&&we.side==="right"?It={x:$e+q.colPlotWidth[re]+q.colAxisRight[re]+No,y:He.y,width:Oe.width,height:Oe.height}:we!==null&&(It={x:j+pe,y:He.y+me+q.rowAxisBottom[se]+No,width:Oe.width,height:Oe.height}),{legendModel:we?.model??null,legendFieldKey:we?.fieldKey??null,legendPlan:we===null?null:Oe,legendSide:we?.side??null,labelX:He.x,labelY:te+pe+Math.min(x,Me),panelRect:{x:j+1,y:te+1,width:q.colWidths[re]-2,height:q.rowHeights[se]-2},plotRect:He,axes:q.axes[H],legendRect:It,vectorKeyInLegend:F(H)!==null&&(we!==null&&we.vectorKey!==null||W!==null&&W.vectorKey!==null),pagaKeyInLegend:X(H)!==null&&(we!==null&&we.pagaKey!==null||W!==null&&W.pagaKey!==null)}}),De=null;q.sharedPlan!==null&&(De=c==="right"?{x:B+q.gridWidth+Yt,y:$+pe+Me+q.rowAxisTop[0],width:q.sharedPlan.width,height:q.sharedPlan.height}:{x:B+pe,y:$+q.gridHeight+Yt,width:q.sharedPlan.width,height:q.sharedPlan.height});let We=_?E(k,T):0,Ne=Math.ceil(Math.max(B+q.contentWidth,Qe+We)+Qe-At),Ge=Math.ceil($+q.contentHeight+Qe-At);return{outerPadding:Qe,totalWidth:Ne,totalHeight:Ge,plotHeight:me,titleFontPx:T,titleRect:_?{x:Qe,y:Qe,width:Ne-Qe*2,height:Fo}:null,sharedLegend:W,sharedLegendRect:De,sharedLegendPlan:q.sharedPlan,panes:Be}}a(wi,"computeGridFigureLayout");function yc(e,{includeLegend:t=e.options.includeLegend}={}){let o=e.options,n=e.views,i=o.crop,r=ii(n,o.includeAxes),s=n.map((x,w)=>{if(!r[w])return null;let y=ai({renderState:x.renderState,crop:i,dimension:x.scientificState.dimensionLevel,cameraState:x.cameraState,normTransform:x.scientificState.normTransform});return y===null?null:{bounds:y,...ri(o,x.scientificState.embedding.components),tickFontPx:o.tickFontSizePx,labelFontPx:o.axisLabelFontSizePx}}),l=t?Ur(e):null,f=n.map(x=>t&&x.data?.vectorField?hi(x.data.vectorField):null),c=n.map(x=>t&&x.data?.paga?Ir(x.data.paga):null),u=n.map(x=>Cr({renderState:x.renderState,crop:i})),d={width:e.width,height:e.height,title:e.title.trim(),titleFontSizePx:o.titleFontSizePx,includeLegend:t,legendPosition:o.legendPosition,legendFontSizePx:o.legendFontSizePx,fontFamily:o.fontFamily};if(n.length===1){let x=n[0].scientificState,w={...d,plotAspect:u[0],axes:s[0],legendModel:t?x.legendModel:null,legendFieldKey:t?x.fieldKey:null,legendHighlight:l?.entry??null,legendVectorKey:f[0],legendPagaKey:c[0],panel:o.sizeOf==="panel"};return{single:o.sizeOf==="plot"?fn(w):ts(w),grid:null}}let m={...d,columns:e.gridColumns,views:n,plotAspects:u,panelAxes:s,legendHighlight:l,legendVectorKeys:f,legendPagaKeys:c,fontSize:o.fontSizePx};return{single:null,grid:o.sizeOf==="figure"?is(m):wi(m)}}a(yc,"computeFigureLayout");var so=a((e,{width:t,height:o})=>e.totalWidth<=t&&(o===null||e.totalHeight<=o),"within"),Po=a((e,{width:t,height:o})=>Math.max(e.totalWidth/t,o===null?0:e.totalHeight/o),"excessOf"),_i=a(({width:e,height:t})=>({width:Math.max(1,Math.round(e)),height:t===null?null:Math.max(1,Math.round(t))}),"askedSize");function Io(e,{width:t,height:o}){let n=Math.max(e.totalWidth,t);return{...e,totalWidth:n,totalHeight:Math.max(e.totalHeight,o??0),titleRect:e.titleRect===null?null:{...e.titleRect,width:n-e.outerPadding*2}}}a(Io,"widenTo");function ts(e){let t=_i(e);if(e.panel===!0)return ns(e,t);let o=ao(e,t);if(so(o,t)||e.legendPosition!=="right"||o.legendRect===null)return{...Io(o,t),legendMovedBelow:!1};let n=ao({...e,legendPosition:"bottom"},t),i=Po(n,t)<Po(o,t);return{...Io(i?n:o,t),legendMovedBelow:i}}a(ts,"fillSingleViewFigure");var os=1/2;function ns(e,t){let{width:o}=t,n=a((d,m)=>ao({...e,legendPosition:d},{width:o,height:m}),"laid"),i=a((d,m)=>({...Io(d,{width:o,height:null}),legendMovedBelow:m!==e.legendPosition}),"as"),{plotRect:r}=ao({...e,includeLegend:!1},t);for(let d of new Set([e.legendPosition,"bottom"])){let m=n(d,t.height);if(m.legendRect===null||so(m,t)&&m.plotRect.width>=r.width*os)return i(m,d)}let s=a(d=>fn({...e,legendPosition:"bottom",width:d,height:Math.ceil(d/e.plotAspect),figure:{width:o,height:null}}),"over"),l=Math.max(r.width,Math.min(ao({...e,includeLegend:!1},{width:o,height:null}).plotRect.width,Math.ceil(s(r.width).legendRect.height*e.plotAspect))),f=s(l),c=e.legendPosition==="right"?rs(d=>n("right",d),{width:o,height:t.height??0},l):null;if(c===null)return i(f,"bottom");let u=Math.max(c.totalHeight,f.totalHeight);return n("right",u).plotRect.width>n("bottom",u).plotRect.width?i(c,"right"):i(f,"bottom")}a(ns,"fillPanel");function rs(e,{width:t,height:o},n){let i=a((f,c)=>so(f,{width:t,height:c})&&f.plotRect.width>=n,"gives"),r=e(Number.MAX_SAFE_INTEGER);if(!i(r,null))return null;let[s,l]=[o,r.totalHeight];for(;l-s>1;){let f=Math.floor((s+l)/2),c=e(f);i(c,f)?[l,r]=[f,c]:s=f}return r}a(rs,"leastBeside");function ao(e,t){let{width:o,height:n}=t,i=e.plotAspect,r=Math.min(gi,o),s=a(u=>fn({...e,width:u,height:Math.max(1,Math.ceil(u/i)),figure:t}),"at"),l=o,f=o+1;for(;;){let u=s(l);if(so(u,t)){for(let x=l+1;x<f;x+=1){let w=s(x);if(!so(w,t))break;u=w}return u}f=l;let d=n===null?0:Math.floor((u.totalHeight-n-1)*i),m=l-Math.max(1,u.totalWidth-o,d);if(m<r)break;l=m}let c=null;for(let u=r;;u=Math.min(o,Math.ceil(u*1.25))){let d=s(u);if((c===null||Po(d,t)<Po(c,t))&&(c=d),u>=o)break}return c}a(ao,"fillWithLegendAsAsked");function is(e){let t=_i(e),o=Math.ceil(t.width/Math.min(...e.plotAspects))*Math.max(1,e.views.length);return Io(wi({...e,height:t.height??o+t.width,figure:t}),t)}a(is,"fillGridFigure");function Ai({positions:e,colors:t,labelTexts:o,labelCells:n,renderState:i,plotRect:r,crop:s,fontFamily:l,labelFontSizePx:f,taken:c}){let u=[];if(!e||!t||!i?.mvpMatrix)return{labels:[],leftOut:0};let d=to(l),m=a(b=>d(b,f),"measure"),x=cr(o,ar(f,r.width),m);Wr({positions:e,dimension:3,colors:t,colorAlpha:"opacity",renderState:i,plotRect:r,pointDiameterViewportPx:zr(i),crop:s,onPoint:a((b,g,E,k,_,T,S,N)=>{let B=x[N];B&&u.push({text:B,x:b,y:g,cells:n[N]})},"onPoint")}),u.sort((b,g)=>g.cells-b.cells);let w=lr(u.map(({text:b,x:g,y:E})=>sr({x:g,y:E},m(b),f)),null,{left:r.x,top:r.y,right:r.x+r.width,bottom:r.y+r.height},c),y=u.flatMap(({text:b},g)=>{let E=w[g];return E===null?[]:[{text:b,...E}]});return{labels:y,leftOut:u.length-y.length}}a(Ai,"centroidLabelsOf");function kc({labels:e,fontFamily:t,labelFontSizePx:o,labelColor:n,haloColor:i}){let r=Math.max(1.5,Math.round(o*.28));if(e.length===0)return"";let s=[],l=e.map(({line:f})=>f===null?"":`M${f.from.x.toFixed(2)} ${f.from.y.toFixed(2)}L${f.to.x.toFixed(2)} ${f.to.y.toFixed(2)}`).join("");if(l!==""){let f=.07*o;for(let[c,u]of[[i,f+r],[n,f]])s.push(`<path d="${l}" stroke="${J(c)}" stroke-width="${u.toFixed(2)}" fill="none"/>`)}for(let{text:f,x:c,y:u}of e){let d=`x="${c.toFixed(2)}" y="${u.toFixed(2)}" font-size="${o}" text-anchor="middle" dy="0.35em"`;s.push(`<text ${d} stroke="${J(i)}" stroke-width="${r}" stroke-linejoin="round" fill="none">${J(f)}</text>`,`<text ${d} fill="${J(n)}">${J(f)}</text>`)}return`<g font-family="${J(t)}" fill="${J(n)}">${s.join("")}</g>`}a(kc,"renderSvgCentroidLabels");function Mi(e,{x:t,y:o,radius:n,rgb:i},r){let s=n*rr;e.fillStyle=`rgb(${i.join(",")})`,e.strokeStyle=r,e.lineWidth=s,e.beginPath(),e.arc(t,o,n-s/2,0,Math.PI*2),e.fill(),e.stroke()}a(Mi,"fillDisc");function Sc(e,t,o){for(let n of t){let{x:i,y:r,radius:s,opacity:l,covers:f}=n;if(e.save(),e.globalAlpha*=l,f.length===0)Mi(e,n,o);else{let{a:c,d:u,e:d,f:m}=e.getTransform(),x=Math.floor((i-s)*c+d),w=Math.floor((r-s)*u+m),y=new OffscreenCanvas(Math.ceil(2*s*c)+1,Math.ceil(2*s*u)+1),b=y.getContext("2d");b.setTransform(c,0,0,u,d-x,m-w),Mi(b,n,o),b.globalCompositeOperation="destination-out",b.beginPath();for(let g=0;g<f.length;g+=3)b.moveTo(f[g]+f[g+2],f[g+1]),b.arc(f[g],f[g+1],f[g+2],0,Math.PI*2);b.fill(),e.setTransform(1,0,0,1,0,0),e.drawImage(y,x,w)}e.restore()}}a(Sc,"drawCanvasCentroidDiscs");function $c({ctx:e,labels:t,fontFamily:o,labelFontSizePx:n,labelColor:i,haloColor:r}){let s=Math.max(1,Math.round(n*.28));e.save(),e.font=`${n}px ${o}`,e.textAlign="center",e.textBaseline="alphabetic",e.lineWidth=s,e.strokeStyle=r,e.fillStyle=i,e.beginPath();for(let{line:l}of t)l!==null&&(e.moveTo(l.from.x,l.from.y),e.lineTo(l.to.x,l.to.y));for(let[l,f]of[[r,.07*n+s],[i,.07*n]])e.strokeStyle=l,e.lineWidth=f,e.stroke();e.lineWidth=s,e.strokeStyle=r;for(let{text:l,x:f,y:c}of t)e.strokeText(l,f,c+n*.35),e.fillText(l,f,c+n*.35);e.restore()}a($c,"drawCanvasCentroidLabels");function zo(e){return Number(e)*180/Math.PI}a(zo,"toDegrees");function Oo(e){let t=Number(e);if(!Number.isFinite(t))return 0;for(;t<=-180;)t+=360;for(;t>180;)t-=360;return t}a(Oo,"normalizeDegrees");function hn(e,t){let o=e,n=t[0],i=t[1],r=t[2];return[o[0]*n+o[4]*i+o[8]*r,o[1]*n+o[5]*i+o[9]*r,o[2]*n+o[6]*i+o[10]*r]}a(hn,"transformDirection");function as(e,t){return Math.sqrt(e*e+t*t)||1}a(as,"length2");function ss(e,t,o,n,i,r){let s=Je(r,0,Math.min(n,i)/2);if(typeof e.roundRect=="function"){e.beginPath(),e.roundRect(t,o,n,i,s);return}e.beginPath(),e.moveTo(t+s,o),e.arcTo(t+n,o,t+n,o+i,s),e.arcTo(t+n,o+i,t,o+i,s),e.arcTo(t,o+i,t,o,s),e.arcTo(t,o,t+n,o,s),e.closePath()}a(ss,"beginRoundRectPath");var ls=.25;function dn({plotRect:e,plotScale:t,...o}){if(typeof t!="number"||!Number.isFinite(t)||t<=0)throw new ze("orientation-plot-scale","Orientation indicator plotScale must be a finite positive number.");let n=a(f=>fs({plotRect:{x:0,y:0,width:e.width/f,height:e.height/f},...o}),"layoutAt"),i=n(1),r=i===null?0:ls*Math.min(e.width,e.height)/i.height,s=Math.max(t,Math.min(1,r)),l=n(s);return l===null?null:{scale:s,...l}}a(dn,"placeBadge");function Ei(e){let t=dn(e);if(t===null)return null;let o=e.plotRect.x+t.x*t.scale,n=e.plotRect.y+t.y*t.scale;return{left:o,top:n,right:o+t.width*t.scale,bottom:n+t.height*t.scale}}a(Ei,"orientationBox");function cs(e){let t=Dt(e,"Orientation-indicator camera state"),o=t.navigationMode;if(o==="orbit"){let n=t.orbit.theta,i=t.orbit.phi,r=Oo(zo(n)),s=Je(Oo(90-zo(i)),-90,90);return[`az ${r.toFixed(0)}°`,`el ${s.toFixed(0)}°`]}if(o==="free"){let n=t.freefly.yaw,i=t.freefly.pitch,r=Oo(zo(n)),s=Je(Oo(zo(i)),-90,90);return[`yaw ${r.toFixed(0)}°`,`pit ${s.toFixed(0)}°`]}return[]}a(cs,"getAngleLines");function fs({plotRect:e,fontSize:t,sizePx:o,marginPx:n,padPx:i,cameraState:r,embeddingName:s}){let l=Je(Math.round(Number(t)||11),6,48),f=Je(Math.round(Number.isFinite(n)?n:l*.9),8,18),c=Math.floor(Math.min(e.width,e.height)-f*2);if(!Number.isFinite(c)||c<50)return null;let u=Number.isFinite(o)?o:l*7,d=Je(Math.round(u),76,Math.min(160,c)),m=Je(Math.round(Number.isFinite(i)?i:l*.7),6,Math.max(6,Math.round(d*.18))),x=typeof s=="string"&&s.trim()!=="",w=[...x?[s.trim()]:[],...cs(r)],y=Math.max(10,Math.round(l*1.15)),b=d+(x?y:0),g=Math.max(0,...w.map($=>eo($,l))),E=Math.max(d,Math.ceil(g+m*2)),k=e.x+e.width-E-f,_=e.y+f,T=w.length?(w.length-1)*y+l*.75:0,S=b-m-T,N=Je(Math.round(l*.55),5,10),B=N+l*.4+m/3;return{fs:l,x:k,y:_,width:E,height:b,cx:k+E/2,cy:_+S/2,radius:Math.max(10,Math.min(d*.38,S/2-B)),labelPad:N,axisStrokeWidth:Math.max(2,Math.round(l/5)),cornerR:Je(Math.round(l*.55),6,10),lines:w,lineH:y,baseY:_+b-m}}a(fs,"badgeLayout");function Ti(e,{cx:t,cy:o,radius:n,labelPad:i}){return[{name:"X",v:hn(e,[1,0,0]),color:"#ef4444"},{name:"Y",v:hn(e,[0,1,0]),color:"#22c55e"},{name:"Z",v:hn(e,[0,0,1]),color:"#3b82f6"}].sort((r,s)=>(s.v[2]||0)-(r.v[2]||0)).map(({name:r,v:s,color:l})=>{let f=as(s[0],s[1]),c=s[0]/f,u=-s[1]/f;return{name:r,color:l,opacity:Je(.35+(1-(s[2]+1)/2)*.65,.35,1),x2:t+c*n,y2:o+u*n,lx:t+c*(n+i),ly:o+u*(n+i),side:c>.25?"start":c<-.25?"end":"middle"}})}a(Ti,"axisMarks");function ki(e){return Je(Math.round(e*.9),6,22)}a(ki,"orientationFontSize");function Oc({plotRect:e,plotScale:t,viewMatrix:o,cameraState:n,fontFamily:i="Arial, Helvetica, sans-serif",fontSize:r=11,sizePx:s=null,marginPx:l=null,padPx:f=null,embeddingName:c=null,ink:u=Wt}){let d=u.surfaceInk;if(!e||!o)return"";let m=dn({plotRect:e,plotScale:t,fontSize:r,sizePx:s,marginPx:l,padPx:f,cameraState:n,embeddingName:c});if(m===null)return"";let{scale:x,fs:w,x:y,y:b,width:g,height:E,cx:k,cy:_,axisStrokeWidth:T,cornerR:S,lines:N,lineH:B,baseY:$}=m,R=[];R.push(`<g transform="translate(${e.x} ${e.y}) scale(${x})" font-family="${J(i)}" font-size="${w}" fill="${J(d)}">`),R.push(`<rect x="${y}" y="${b}" width="${g}" height="${E}" rx="${S}" fill="${u.surface}" fill-opacity="0.85" stroke="${u.frame}" stroke-width="1"/>`);for(let I of Ti(o,m))R.push(`<line x1="${k}" y1="${_}" x2="${I.x2}" y2="${I.y2}" stroke="${I.color}" stroke-width="${T}" stroke-linecap="round" opacity="${I.opacity.toFixed(3)}"/>`),R.push(`<text x="${I.lx}" y="${I.ly}" text-anchor="${I.side}" dominant-baseline="middle" fill="${I.color}" font-weight="600" opacity="${I.opacity.toFixed(3)}" stroke="none">${I.name}</text>`);for(let I=0;I<N.length;I++){let le=$-(N.length-1-I)*B;R.push(`<text x="${k}" y="${le}" text-anchor="middle" fill="${u.surfaceInk}" stroke="none">${J(N[I])}</text>`)}return R.push("</g>"),R.join("")}a(Oc,"renderSvgOrientationIndicator");function Bc({ctx:e,plotRect:t,plotScale:o,viewMatrix:n,cameraState:i,fontFamily:r="Arial, Helvetica, sans-serif",fontSize:s=11,sizePx:l=null,marginPx:f=null,padPx:c=null,embeddingName:u=null,ink:d=Wt}){if(!e||!t||!n)return;let m=dn({plotRect:t,plotScale:o,fontSize:s,sizePx:l,marginPx:f,padPx:c,cameraState:i,embeddingName:u});if(m===null)return;let{scale:x,fs:w,x:y,y:b,width:g,height:E,cx:k,cy:_,axisStrokeWidth:T,cornerR:S,lines:N,lineH:B,baseY:$}=m;e.save(),e.translate(t.x,t.y),e.scale(x,x),e.globalAlpha=.85,e.fillStyle=d.surface,e.strokeStyle=d.frame,e.lineWidth=1,ss(e,y,b,g,E,S),e.fill(),e.globalAlpha=1,e.stroke();for(let R of Ti(n,m))e.globalAlpha=R.opacity,e.strokeStyle=R.color,e.lineWidth=T,e.beginPath(),e.moveTo(k,_),e.lineTo(R.x2,R.y2),e.stroke(),e.fillStyle=R.color,e.font=`600 ${w}px ${r}`,e.textAlign=R.side==="middle"?"center":R.side==="start"?"left":"right",e.textBaseline="middle",e.fillText(R.name,R.lx,R.ly);e.globalAlpha=1,e.fillStyle=d.surfaceInk,e.font=`${w}px ${r}`,e.textAlign="center",e.textBaseline="alphabetic";for(let R=0;R<N.length;R++){let I=$-(N.length-1-R)*B;e.fillText(N[R],k,I)}e.restore()}a(Bc,"drawCanvasOrientationIndicator");var mn=64,pn=40,Si=24,$i=12,Ri=.5/255,Li=Math.log(lt.ratio);function xn(e){if(e===0)return 1/0;let t=0,o=Math.abs(e);for(;o%lt.ratio===0&&t<64;)o/=lt.ratio,t+=1;return t}a(xn,"divisibilityDepth");function Fi({appearance:e,renderState:t,plotRect:o,crop:n=null,surface:i}){let r=t?.backdrop;if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16||!Array.isArray(t.cameraPosition)||r===null||typeof r!="object")throw new ze("studio-backdrop-input","Studio backdrop export requires exact matrices, the camera position, and the pane backdrop.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new ze("studio-backdrop-rectangle","Studio backdrop export requires a positive plot rectangle.");if(!Array.isArray(i?.rgb)||i.rgb.length!==3||typeof i.viewerPaper!="boolean")throw new ze("studio-backdrop-surface","Studio backdrop export requires the resolved figure surface.");let s=e.palette,l=qo(s.ink),f=qo(s.glow),c=i.rgb,u=t.mvpMatrix,d=t.cameraPosition,m=r.pixelRatio,x=So({renderState:t,plotRect:o,crop:n}),{viewportW:w,viewportH:y,srcX0:b,srcY0:g,srcW:E,srcH:k,scale:_}=x,T=$o(u);if(T===null)return null;let S=r.glowCenterX,N=Math.max(1-S,.001),B=i.viewerPaper,$=xr(r.planarity,{}),R=$.floor,I=gr(u,d,r,{}),le=I.gate*s.poolAlpha*R,he=I.axisAX*I.axisBY-I.axisBX*I.axisAY,ie=a((A,U)=>{let Q=A/w*2-1,ue=1-U/y*2,ce=c;if(B){let ee=Math.hypot((Q-S)/N,ue);ce=ht(ce,f,Eo(ee))}if(le>0){let ee=Q-I.centerX,de=ue-I.centerY,Ee=(I.axisBY*ee-I.axisBX*de)/he,Ce=(-I.axisAY*ee+I.axisAX*de)/he;ce=ht(ce,l,Eo(Math.hypot(Ee,Ce))*le)}return ce},"baseAt"),Y=a(A=>Math.max(Math.abs(l[0]-A[0]),Math.abs(l[1]-A[1]),Math.abs(l[2]-A[2])),"contrastAt"),G=a((A,U)=>A[0]*U[0]+A[1]*U[1]+A[2]*U[2],"dot3"),F=[];if(R>0&&F.push({normal:[0,1,0],offset:r.floorY,u:[1,0,0],v:[0,0,1],weight:R,lineMix:1,dotMix:0,surface:Vo.floor,floor:!0}),$.backdrop>0){let A=yr(t.viewMatrix,r,{});F.push({normal:[A.normalX,A.normalY,A.normalZ],offset:A.offset,u:[A.uX,A.uY,A.uZ],v:[A.vX,A.vY,A.vZ],weight:$.backdrop,lineMix:0,dotMix:1,surface:Vo.backdrop,floor:!1})}let X=a((A,U,Q)=>[A.normal[0]*A.offset+A.u[0]*U+A.v[0]*Q,A.normal[1]*A.offset+A.u[1]*U+A.v[1]*Q,A.normal[2]*A.offset+A.u[2]*U+A.v[2]*Q],"pointOn"),ae=a((A,U)=>{let Q=U[0]-d[0],ue=U[1]-d[1],ce=U[2]-d[2],ee=Math.hypot(Q,ue,ce);if(!(ee>0))return 0;if(A.floor)return A.weight*pr(Math.hypot(U[0]-r.stageX,U[2]-r.stageZ))*Jo(-ue/ee)*Qo(d[1]-A.offset);let de=A.offset-G(A.normal,d),Ee=G(A.normal,[Q,ue,ce]);return de*Ee<0?0:A.weight*Jo(Math.abs(Ee)/ee)*Qo(Math.abs(de))},"fadeAt"),ge=a((A,U)=>{let Q=1e-4*Math.max(1,Math.hypot(U[0]-d[0],U[1]-d[1],U[2]-d[2])),ue=x.clipToViewport(ot(u,U)),ce=U.map((Ae,ve)=>Ae+A.u[ve]*Q),ee=U.map((Ae,ve)=>Ae+A.v[ve]*Q),de=x.clipToViewport(ot(u,ce)),Ee=x.clipToViewport(ot(u,ee));if(ue===null||de===null||Ee===null)return null;let Ce=(de.x-ue.x)/Q,q=(de.y-ue.y)/Q,me=(Ee.x-ue.x)/Q,pe=(Ee.y-ue.y)/Q,Me=Math.abs(Ce*pe-me*q);if(!(Me>0))return null;let Fe=Math.max(Math.hypot(me,pe)/Me,Math.hypot(Ce,q)/Me);return{screen:ue,footprint:Fe,level:mr(A.surface,Fe,m)}},"footprintAt"),V=[],ne=[];for(let A of F){let U=[];for(let me=0;me<=pn;me++)for(let pe=0;pe<=mn;pe++){let Me=b+E*pe/mn,Fe=g+k*me/pn,Ae=Me/w*2-1,ve=1-Fe/y*2,Te=[T[0]*Ae+T[4]*ve+T[8]+T[12],T[1]*Ae+T[5]*ve+T[9]+T[13],T[2]*Ae+T[6]*ve+T[10]+T[14],T[3]*Ae+T[7]*ve+T[11]+T[15]];if(!(Math.abs(Te[3])>0))continue;let Be=[Te[0]/Te[3]-d[0],Te[1]/Te[3]-d[1],Te[2]/Te[3]-d[2]],De=G(A.normal,Be);if(Math.abs(De)<1e-12)continue;let We=(A.offset-G(A.normal,d))/De;if(!(We>0))continue;let Ne=[d[0]+Be[0]*We,d[1]+Be[1]*We,d[2]+Be[2]*We];if(ae(A,Ne)<=0)continue;let Ge=ge(A,Ne);Ge!==null&&U.push({u:G(Ne,A.u),v:G(Ne,A.v),footprint:Ge.footprint,visibleFrom:Math.ceil(Math.log(lt.fadeInFraction*A.surface.minCellCssPx*m*Ge.footprint/lt.base)/Li-1e-9)})}if(U.length===0)continue;let Q=1/0,ue=1/0,ce=-1/0,ee=1/0,de=-1/0;for(let me of U)Q=Math.min(Q,me.visibleFrom),ue=Math.min(ue,me.u),ce=Math.max(ce,me.u),ee=Math.min(ee,me.v),de=Math.max(de,me.v);let Ee=A.floor?2*St.outerRadius:Math.max(ce-ue,de-ee),Ce=Math.max(Q,Math.ceil(Math.log(Math.max(Ee,lt.base)/lt.base)/Li)+1),q=Math.max(E/mn,k/pn);for(let me=Q;me<=Ce;me++){let pe=dr(me),Me=1/0,Fe=-1/0,Ae=1/0,ve=-1/0,Te=0;for(let H of U)H.visibleFrom>me||(Me=Math.min(Me,H.u),Fe=Math.max(Fe,H.u),Ae=Math.min(Ae,H.v),ve=Math.max(ve,H.v),Te=Math.max(Te,1.5*q*H.footprint));if(!(Fe>=Me))continue;Me-=Te,Fe+=Te,Ae-=Te,ve+=Te,A.floor&&(Me=Math.max(Me,r.stageX-St.outerRadius),Fe=Math.min(Fe,r.stageX+St.outerRadius),Ae=Math.max(Ae,r.stageZ-St.outerRadius),ve=Math.min(ve,r.stageZ+St.outerRadius));let Be=Math.ceil(Me/pe),De=Math.floor(Fe/pe),We=Math.ceil(Ae/pe),Ne=Math.floor(ve/pe);if(De<Be||Ne<We)continue;let Ge=me===Ce,K=a(H=>Ge||H%lt.ratio!==0,"ownsIndex");if(A.lineMix>0)for(let[H,re,se,j,te]of[[!0,Be,De,Ae,ve],[!1,We,Ne,Me,Fe]])for(let xe=re;xe<=se;xe++){if(!K(xe))continue;let $e=xe*pe,He=me+xn(xe);Z(A,H,$e,He,j,te)}if(A.dotMix>0){let H=[],re=0;for(let j of U){if(j.visibleFrom>me)continue;let te=1.5*q*j.footprint,xe=Math.max(Be,Math.ceil((j.u-te)/pe)),$e=Math.min(De,Math.floor((j.u+te)/pe)),He=Math.max(We,Math.ceil((j.v-te)/pe)),we=Math.min(Ne,Math.floor((j.v+te)/pe));$e<xe||we<He||(H.push(xe,$e,He,we),re+=($e-xe+1)*(we-He+1))}let se=a((j,te)=>{let xe=xn(j);for(let $e of te)!Ge&&xe>0&&$e%lt.ratio===0||ke(A,j*pe,$e*pe,me+Math.min(xe,xn($e)))},"emitRow");if((De-Be+1)*(Ne-We+1)<=re){let j=[];for(let te=We;te<=Ne;te++)j.push(te);for(let te=Be;te<=De;te++)se(te,j)}else{let j=new Map;for(let xe=0;xe<H.length;xe+=4)for(let $e=H[xe];$e<=H[xe+1];$e++){let He=j.get($e);He===void 0&&(He=new Set,j.set($e,He));for(let we=H[xe+2];we<=H[xe+3];we++)He.add(we)}let te=a((xe,$e)=>xe-$e,"ascending");for(let xe of[...j.keys()].sort(te))se(xe,[...j.get(xe)].sort(te))}}}}function Z(A,U,Q,ue,ce,ee){let de=ce,Ee=ee;if(A.floor){let re=U?r.stageX:r.stageZ,se=U?r.stageZ:r.stageX,j=St.outerRadius**2-(Q-re)**2;if(!(j>0))return;let te=Math.sqrt(j);de=Math.max(de,se-te),Ee=Math.min(Ee,se+te)}if(!(Ee>de))return;let Ce=a(re=>U?X(A,Q,re):X(A,re,Q),"pointAt"),q=Ce(de),me=Ce(Ee),pe=ko(ot(u,q),ot(u,me));if(pe===null)return;let Me=_t(q,me,pe[0]),Fe=_t(q,me,pe[1]),Ae=[],ve=0,Te=0,Be=!1;for(let re=0;re<=Si;re++){let se=_t(Me,Fe,re/Si),j=ge(A,se);if(j===null)return;let te=Zo({coarsestLevel:ue,level:j.level,footprint:j.footprint,pixelRatio:m,surface:A.surface,minorAlpha:s.lineMinorAlpha,majorAlpha:s.lineMajorAlpha}),xe=ae(A,se)*A.lineMix*te.strength,$e=ie(j.screen.x,j.screen.y);xe*Y($e)>=Ri&&(Be=!0),xe>ve&&(ve=xe,Te=te.majorness),Ae.push({plot:x.viewportToPlot(j.screen.x,j.screen.y),color:it(ht($e,l,xe))})}if(!Be)return;let De=Ae[0].plot,We=Ae[Ae.length-1].plot,Ne=We.x-De.x,Ge=We.y-De.y,K=Ne*Ne+Ge*Ge;if(!(K>0))return;let H=vt.lineWidthCssPx+(vt.majorLineWidthCssPx-vt.lineWidthCssPx)*Te;V.push({x1:De.x,y1:De.y,x2:We.x,y2:We.y,widthPx:H*m*_,stops:Ae.map(re=>({offset:Math.min(1,Math.max(0,((re.plot.x-De.x)*Ne+(re.plot.y-De.y)*Ge)/K)),color:re.color}))})}a(Z,"emitRule");function ke(A,U,Q,ue){let ce=X(A,U,Q),ee=ge(A,ce);if(ee===null)return;let de=vt.majorDotRadiusCssPx*m;if(ee.screen.x<b-de||ee.screen.x>b+E+de||ee.screen.y<g-de||ee.screen.y>g+k+de)return;let Ee=Zo({coarsestLevel:ue,level:ee.level,footprint:ee.footprint,pixelRatio:m,surface:A.surface,minorAlpha:s.dotMinorAlpha,majorAlpha:s.dotMajorAlpha}),Ce=ae(A,ce)*A.dotMix*Ee.strength,q=ie(ee.screen.x,ee.screen.y);if(Ce*Y(q)<Ri)return;let me=vt.dotRadiusCssPx+(vt.majorDotRadiusCssPx-vt.dotRadiusCssPx)*Ee.majorness,pe=x.viewportToPlot(ee.screen.x,ee.screen.y);ne.push({cx:pe.x,cy:pe.y,r:me*m*_,color:it(ht(q,l,Ce))})}a(ke,"emitDot");let Se=.5*w*_,W=-.5*y*_,C=a((A,U,Q,ue,ce,ee)=>{let de=x.viewportToPlot((A*.5+.5)*w,(.5-U*.5)*y);return[Q*Se,ue*W,ce*Se,ee*W,de.x,de.y]},"ellipseMatrix"),O=a((A,U)=>{let Q=[];for(let ue=0;ue<=$i;ue++){let ce=ue/$i;Q.push({offset:ce,color:A,opacity:Eo(ce)*U})}return Q},"falloffStops"),D=[];return B&&D.push({matrix:C(S,0,N,0,0,1),stops:O(it(f),1)}),le>0&&D.push({matrix:C(I.centerX,I.centerY,I.axisAX,I.axisAY,I.axisBX,I.axisBY),stops:O(it(l),le)}),D.length===0&&V.length===0&&ne.length===0?null:{kind:"studio",rect:{x:o.x,y:o.y,width:o.width,height:o.height},gradients:D,segments:V,dots:ne}}a(Fi,"buildStudioBackdropModel");function Ci(e){return e.map(t=>`<stop offset="${t.offset.toFixed(4)}" stop-color="${t.color}"`+(t.opacity===void 0?"":` stop-opacity="${t.opacity.toFixed(5)}"`)+"/>").join("")}a(Ci,"formatStops");function Ni(e,t){if(typeof t!="string"||!/^[A-Za-z][\w-]*$/.test(t))throw new ze("studio-backdrop-prefix","Studio backdrop SVG requires an exact element-id prefix.");let o=[],n=[],{rect:i}=e;if(e.gradients.forEach((r,s)=>{let l=`${t}-tone-${s}`;o.push(`<radialGradient id="${l}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${r.matrix.map(f=>f.toFixed(4)).join(" ")})">${Ci(r.stops)}</radialGradient>`),n.push(`<rect x="${i.x}" y="${i.y}" width="${i.width}" height="${i.height}" fill="url(#${l})"/>`)}),e.segments.length>0&&(n.push('<g fill="none" stroke-linecap="butt">'),e.segments.forEach((r,s)=>{let l=`${t}-rule-${s}`;o.push(`<linearGradient id="${l}" gradientUnits="userSpaceOnUse" x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}">${Ci(r.stops)}</linearGradient>`),n.push(`<line x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}" stroke="url(#${l})" stroke-width="${r.widthPx.toFixed(3)}"/>`)}),n.push("</g>")),e.dots.length>0){n.push('<g stroke="none">');for(let r of e.dots)n.push(`<circle cx="${r.cx.toFixed(2)}" cy="${r.cy.toFixed(2)}" r="${r.r.toFixed(3)}" fill="${r.color}"/>`);n.push("</g>")}return'<g class="cellucid-studio-backdrop">'+(o.length>0?`<defs>${o.join("")}</defs>`:"")+n.join("")+"</g>"}a(Ni,"renderSvgStudioBackdrop");function us(e,t){if(t===void 0)return e;let[o,n,i]=Ao(e);return`rgba(${o}, ${n}, ${i}, ${t})`}a(us,"canvasColor");function Pi({ctx:e,model:t}){e.save();let{rect:o}=t;for(let n of t.gradients){e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.transform(...n.matrix);let i=e.createRadialGradient(0,0,0,0,0,1);for(let r of n.stops)i.addColorStop(r.offset,us(r.color,r.opacity));e.fillStyle=i,e.fill(),e.restore()}e.lineCap="butt";for(let n of t.segments){let i=e.createLinearGradient(n.x1,n.y1,n.x2,n.y2);for(let r of n.stops)i.addColorStop(r.offset,r.color);e.beginPath(),e.moveTo(n.x1,n.y1),e.lineTo(n.x2,n.y2),e.strokeStyle=i,e.lineWidth=n.widthPx,e.stroke()}for(let n of t.dots)e.beginPath(),e.arc(n.cx,n.cy,n.r,0,Math.PI*2),e.fillStyle=n.color,e.fill();e.restore()}a(Pi,"drawCanvasStudioBackdrop");var hs=.35,ds=.16,ms=.6,ps=.58,xs=.5,ys=.18,gs=.65,vs=.32,bs=.03,ws=.55,_s=.55,yn=Object.freeze([.2126,.7152,.0722]),Ms=5,As=.5,Es=.5*1.2,Ts=1.4,ks=1.55,Ss=-.2,$s=.05,Rs=.01,Ls=Object.freeze(["x","y","z"]),Cs=Object.freeze([Object.freeze({key:"bottom",fixedAxis:1,fixedSign:-1,axisA:0,axisB:2}),Object.freeze({key:"top",fixedAxis:1,fixedSign:1,axisA:0,axisB:2}),Object.freeze({key:"back",fixedAxis:2,fixedSign:-1,axisA:0,axisB:1}),Object.freeze({key:"front",fixedAxis:2,fixedSign:1,axisA:0,axisB:1}),Object.freeze({key:"left",fixedAxis:0,fixedSign:-1,axisA:1,axisB:2}),Object.freeze({key:"right",fixedAxis:0,fixedSign:1,axisA:1,axisB:2})]),Fs=0,Ns=1,Ps=2,Is=3;function jt(e,t){if(!Array.isArray(e)&&!(e instanceof Float32Array)||e.length!==3||Array.from(e).some(o=>!Number.isFinite(o)||o<0||o>1))throw new TypeError(`${t} must contain exactly three 0..1 numbers.`);return[e[0],e[1],e[2]]}a(jt,"assertRgb01");function zs(e,t){let o=Math.round(e/t);if(o<1||Math.abs(o*t-e)>1e-6)throw new RangeError("Reference grid spacing must divide the grid half-extent exactly.");let n=[];for(let i=-o;i<=o;i++){let r=i===0,s=Math.abs(i)===o,l=i%Ms===0,f=Fs;r?f=Is:s?f=Ps:l&&(f=Ns),n.push({coordinate:i*t,minor:!0,major:l,frame:s,origin:r,rank:f})}return n}a(zs,"enumerateRuleCoordinates");function Os({rule:e,strengths:t,lineWidth:o,lineColor:n,axisColor:i,surfaceRgb:r,effectiveOpacity:s}){let l=[{half:As,strength:t.minor,axis:!1}];e.major&&l.push({half:Es,strength:t.major,axis:!1}),e.frame&&l.push({half:Ts,strength:t.frame,axis:!1}),e.origin&&l.push({half:ks,strength:t.axis,axis:!0});let f=[...new Set(l.map(u=>u.half))].sort((u,d)=>d-u),c=[];for(let u of f){let d=0,m=0;for(let y of l)y.half<u||(y.axis?m=y.strength:d+=y.strength);if(d=Math.min(1,d),d<=0&&m<=0)continue;let x=ht(r,n,d);m>0&&(x=ht(x,i,m));let w=ht(r,x,s);c.push({halfWidthWorld:u*o,color:it(w)})}return c}a(Os,"buildRuleBands");function Ii({appearance:e,background:t,backgroundColor:o}){if(e==null)return null;let n=[e.surfaceColor[0],e.surfaceColor[1],e.surfaceColor[2]];if(t==="transparent")return Object.freeze({rgb:n,viewerPaper:!1});let i=nr(o);if(i===null)throw new TypeError("Reference grid export requires an exact #RRGGBB figure background.");return Object.freeze({rgb:i,viewerPaper:it(i)===it(n)})}a(Ii,"resolveReferenceGridSurface");function Qc({appearance:e,renderState:t,plotRect:o,crop:n=null,surface:i}){if(e==null||e.kind==="look")return null;if(e.kind==="studio")return Fi({appearance:e,renderState:t,plotRect:o,crop:n,surface:i});if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16)throw new TypeError("Reference grid export requires exact 16-value MVP and view matrices.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Reference grid export requires a positive plot rectangle.");let r=jt(i?.rgb,"Reference grid surface color"),s=jt(e.lineColor,"Reference grid line color"),l={x:jt(e.axisColors.x,"Reference grid X-axis color"),y:jt(e.axisColors.y,"Reference grid Y-axis color"),z:jt(e.axisColors.z,"Reference grid Z-axis color")},f=jt(e.surfaceColor,"Reference grid viewer surface color"),u=f[0]*yn[0]+f[1]*yn[1]+f[2]*yn[2]>=_s?1:0,d=e.size,m=e.spacing,x=e.lineWidth,w=e.opacity,y=t.mvpMatrix,b=t.viewMatrix,{toPlot:g}=So({renderState:t,plotRect:o,crop:n}),E=[-b[2],-b[6],-b[10]],k=zs(d,m),_=[],T=Math.max(o.width,o.height),S=o.x-T,N=o.x+o.width+T,B=o.y-T,$=o.y+o.height+T;for(let R of Cs){let I=[0,0,0];I[R.fixedAxis]=R.fixedSign;let le=E[0]*I[0]+E[1]*I[1]+E[2]*I[2],he=or(Ss,$s,le);if(he<Rs)continue;let ie=w*he,Y={minor:(hs+ds*u)*ie**ms,major:ps*ie**xs,frame:ys*ie**gs,axis:(vs+bs*u)*ie**ws},G=[];for(let[F,X]of[[R.axisA,R.axisB],[R.axisB,R.axisA]])for(let ae of k)G.push({rule:ae,constantAxis:F,runningAxis:X});G.sort((F,X)=>F.rule.rank-X.rule.rank);for(let{rule:F,constantAxis:X,runningAxis:ae}of G){let ge=[0,0,0],V=[0,0,0];ge[R.fixedAxis]=R.fixedSign*d,V[R.fixedAxis]=R.fixedSign*d,ge[X]=F.coordinate,V[X]=F.coordinate,ge[ae]=-d,V[ae]=d;let ne=ot(y,ge),Z=ot(y,V),ke=ko(ne,Z);if(ke===null)continue;let[Se,W]=ke,C=_t(ge,V,Se),O=_t(ge,V,W),D=g(ot(y,C)),A=g(ot(y,O));if(D===null||A===null||D.x<S&&A.x<S||D.x>N&&A.x>N||D.y<B&&A.y<B||D.y>$&&A.y>$)continue;let U=_t(C,O,.5),Q=l[Ls[ae]],ue=Os({rule:F,strengths:Y,lineWidth:x,lineColor:s,axisColor:Q,surfaceRgb:r,effectiveOpacity:ie});for(let ce of ue){let ee=[...U],de=[...U];ee[X]-=ce.halfWidthWorld,de[X]+=ce.halfWidthWorld;let Ee=g(ot(y,ee)),Ce=g(ot(y,de));if(Ee===null||Ce===null)continue;let q=Math.hypot(Ce.x-Ee.x,Ce.y-Ee.y);!Number.isFinite(q)||q<=0||_.push({x1:D.x,y1:D.y,x2:A.x,y2:A.y,widthPx:q,color:ce.color})}}}return _.length===0?null:{kind:"grid",segments:_}}a(Qc,"buildReferenceGridModel");function ef(e,t){if(e===null)return"";if(e.kind==="studio")return Ni(e,t);let o=['<g class="cellucid-reference-grid" fill="none" stroke-linecap="butt">'];for(let n of e.segments)o.push(`<line x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}" stroke="${n.color}" stroke-width="${n.widthPx.toFixed(3)}"/>`);return o.push("</g>"),o.join("")}a(ef,"renderSvgReferenceGrid");function tf({ctx:e,model:t}){if(t!==null){if(t.kind==="studio"){Pi({ctx:e,model:t});return}e.save(),e.lineCap="butt";for(let o of t.segments)e.beginPath(),e.moveTo(o.x1,o.y1),e.lineTo(o.x2,o.y2),e.strokeStyle=o.color,e.lineWidth=o.widthPx,e.stroke();e.restore()}}a(tf,"drawCanvasReferenceGrid");function vn(e,t,o){let n=e[15];return e[3]!==0||e[7]!==0||!(n>0)?0:Math.hypot(e[0]*t,e[1]*o)/(2*n)}a(vn,"flatUnitLength");var gn=Object.freeze([[1e6,"m"],[1e3,"mm"],[1,"µm"],[.001,"nm"]]);function bn(e,t){let o=t/e;if(!(e>0)||!(o>0)||!Number.isFinite(o))return null;let n=Math.floor(Math.log10(o)+1e-9),r=([5,2,1].find(f=>f*10**n<=o*(1+1e-9))??1)*10**n,[s,l]=gn.find(([f])=>r>=f*(1-1e-9))??gn[gn.length-1];return{length:r*e,text:`${Number((r/s).toPrecision(1))} ${l}`}}a(bn,"scaleBarOf");var zi=16,Bs=6;function rf({layer:e,mvpMatrix:t,getLayoutKeys:o}){let n=new Map,i=new Map,r=a(c=>n.get(c)??null,"lengthOf");function s(){let c=e.ownerDocument.createElement("div");c.className="scale-bar",c.setAttribute("role","img");let u=e.ownerDocument.createElement("span"),d=e.ownerDocument.createElement("span");return d.className="scale-bar-line",c.append(u,d),e.appendChild(c),{bar:c,text:u,line:d}}a(s,"createBar");function l(c){c.elements!==null&&!c.elements.bar.hidden&&(c.elements.bar.hidden=!0)}a(l,"hide");function f(c,u){let d=r(o().get(c))??0,m=d>0&&u.unit>0?bn(u.unit*d,u.room):null;if(m===null){l(u);return}u.elements??=s();let{bar:x,text:w,line:y}=u.elements;u.text!==m.text&&(u.text=m.text,w.textContent=m.text,x.setAttribute("aria-label",`Scale bar: ${m.text}`)),u.length!==m.length&&(u.length=m.length,y.style.width=`${m.length}px`),(u.shownLeft!==u.left||u.shownTop!==u.top)&&(u.shownLeft=u.left,u.shownTop=u.top,x.style.left=`${u.left}px`,x.style.top=`min(${u.top}px, 100% - ${Bs}px)`),x.hidden&&(x.hidden=!1)}return a(f,"write"),{publish(c){for(let[u,d]of c)if(typeof u!="string"||!(Number.isFinite(d)&&d>0))throw new TypeError("A scale bar needs the length of a micrometer in the drawn space, by layout key.");n=new Map(c);for(let[u,d]of i)d.presented&&f(u,d)},lengthOf:r,place(c,u){if(!e)return;let d=i.get(c);d===void 0&&(d={unit:0,room:0,left:0,top:0,shownLeft:NaN,shownTop:NaN,text:null,length:NaN,presented:!0,elements:null},i.set(c,d)),d.unit=vn(t,u.cssWidth,u.cssHeight),d.room=Math.min(u.visibleCssWidth,u.visibleCssHeight)*.2,d.left=u.visibleCssLeft+zi,d.top=u.visibleCssTop+u.visibleCssHeight-zi,d.presented=!0,f(c,d)},keepOnly(c){for(let[u,d]of i)c.includes(u)||(d.presented=!1,l(d),o().has(u)||(d.elements?.bar.remove(),i.delete(u)))},retire(){for(let c of i.values())c.elements?.bar.remove();i.clear(),n=new Map}}}a(rf,"createScaleBars");var Us=1,Ws=.25,Xs=.4;function Oi({micrometerLength:e,renderState:t,plotRect:o,crop:n,fontSizePx:i,inPlot:r}){if(e===null)return null;let{scale:s}=wt({renderState:t,plotRect:o,crop:n}),l=vn(t.mvpMatrix,t.viewportWidth,t.viewportHeight)*s,f=bn(l*e,Math.min(o.width,o.height)*.2);if(f===null)return null;let c=i*Us,u=i*Ws,d=Math.max(f.length,eo(f.text,i)),m=o.width-d,w=o.x+(r.pagaKey?r.vectorKey?m/2:m-c:c)+(d-f.length)/2,y=o.y+o.height-c-u;return{text:f.text,x:w,y,length:f.length,thickness:u,textX:w+f.length/2,textY:y-i*Xs}}a(Oi,"planFigureScaleBar");function Bi({text:e,x:t,y:o,length:n,thickness:i,textX:r,textY:s},l){let f=eo(e,l)/2;return{left:Math.min(t,r-f),right:Math.max(t+n,r+f),top:s-l,bottom:o+i}}a(Bi,"scaleBarBox");function hf(e,{fontFamily:t,fontSizePx:o,color:n,haloColor:i}){let r=o*.25;return`<g class="cellucid-scale-bar" fill="${n}"><rect x="${e.x}" y="${e.y}" width="${e.length}" height="${e.thickness}" stroke="${i}" stroke-width="${r/2}" paint-order="stroke"/><text x="${e.textX}" y="${e.textY}" text-anchor="middle" font-family="${J(t)}" font-size="${o}" stroke="${i}" stroke-width="${r}" stroke-linejoin="round" paint-order="stroke">${J(e.text)}</text></g>`}a(hf,"renderSvgScaleBar");function df(e,t,{fontFamily:o,fontSizePx:n,color:i,haloColor:r}){let s=n*.25;e.save(),e.fillStyle=i,e.strokeStyle=r,e.lineJoin="round",e.lineWidth=s/2,e.strokeRect(t.x,t.y,t.length,t.thickness),e.fillRect(t.x,t.y,t.length,t.thickness),e.font=`${n}px ${o}`,e.textAlign="center",e.textBaseline="alphabetic",e.lineWidth=s,e.strokeText(t.text,t.textX,t.textY),e.fillText(t.text,t.textX,t.textY),e.restore()}a(df,"drawCanvasScaleBar");var wn=8,_n=6,Gs=90;function Di({count:e,plotRect:t,fontSizePx:o}){if(!Number.isSafeInteger(e)||e<=0)return null;let n=`n = ${Kn(e)} selected`,i=Math.max(16,Math.round(o*1.35)),r=Math.min(Math.max(1,t.width-wn*2),Math.max(Gs,Math.round(n.length*(o*.62)+_n*2))),s=t.x+wn,l=t.y+wn;return{label:n,x:s,y:l,width:r,height:i,textX:s+_n,textY:l+i-_n}}a(Di,"buildSelectionBadge");function gf(e,t,o,n){return`<g font-family="${J(t)}" font-size="${o}" fill="${n.surfaceInk}"><rect x="${e.x}" y="${e.y}" width="${e.width}" height="${e.height}" fill="${n.surface}" fill-opacity="0.85" stroke="${n.frame}" stroke-width="1"/><text x="${e.textX}" y="${e.textY}" stroke="none">${J(e.label)}</text></g>`}a(gf,"renderSvgSelectionBadge");function vf(e,t,o,n,i){e.save(),e.globalAlpha=.85,e.fillStyle=i.surface,e.fillRect(t.x,t.y,t.width,t.height),e.globalAlpha=1,e.strokeStyle=i.frame,e.lineWidth=1,e.strokeRect(t.x,t.y,t.width,t.height),e.fillStyle=i.surfaceInk,e.font=`${n}px ${o}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(t.label,t.textX,t.textY),e.restore()}a(vf,"drawCanvasSelectionBadge");function Nf(e){let{options:t,selection:o,views:n}=e,{background:i,referenceGrid:r}=t,s=it(n[0].renderState.bgColor);if(s===null)throw new Error("A figure's render state has no exact viewer background color.");let l=i==="custom"?t.backgroundColor:i==="viewer"?s:"#ffffff",f=Or({background:i,backgroundColor:l});return{background:i,backgroundColor:l,ink:f,haloColor:i==="transparent"?f.halo:l,legendFill:i==="transparent"?"transparent":l,fontFamily:t.fontFamily,fontSizePx:t.fontSizePx,centroidLabelFontSizePx:t.centroidLabelFontSizePx,crop:t.crop,referenceGrid:r,referenceGridSurface:Ii({appearance:r,background:i,backgroundColor:l}),emphasizeSelection:t.emphasizeSelection&&o.totalCount>0,selectionMutedOpacity:t.selectionMutedOpacity,highlightArray:o.highlightArray}}a(Nf,"figureStyleOf");function Mn(e){return`legend_${_r(String(e?.datasetId||e?.datasetName||"cellucid"))}`}a(Mn,"legendIdPrefix");function Ks({plotRect:e,renderState:t,crop:o,fontSizePx:n,orientation:i,highlighted:r,micrometerLength:s,inPlot:l}){return{orientation:i===null?null:{...i,plotRect:e,plotScale:wt({renderState:t,plotRect:e,crop:o}).scale,viewMatrix:t.viewMatrix,fontSize:ki(n)},badge:Di({count:r,plotRect:e,fontSizePx:n}),scaleBar:Oi({micrometerLength:s,renderState:t,plotRect:e,crop:o,fontSizePx:n,inPlot:l})}}a(Ks,"plotCornersOf");function Hs({orientation:e,badge:t,scaleBar:o},n){return[e===null?null:Ei(e),t===null?null:{left:t.x,top:t.y,right:t.x+t.width,bottom:t.y+t.height},o===null?null:Bi(o,n)].filter(i=>i!==null)}a(Hs,"cornerBoxes");function Pf(e,{single:t,grid:o},n){let{meta:i,options:r,selection:s,views:l}=e,{crop:f,fontSizePx:c}=r;return l.map((u,d)=>{let{data:m,renderState:x,scientificState:w}=u,y=t??o.panes[d],{plotRect:b}=y,g=w.dimensionLevel,E=Dt(u.cameraState,`Figure camera state for "${u.id}"`),k=t===null?y.legendModel:r.includeLegend?w.legendModel:null,_=Ks({plotRect:b,renderState:x,crop:f,fontSizePx:c,orientation:!r.showOrientation||g<=2||E.navigationMode==="planar"?null:{cameraState:E,embeddingName:w.embedding.name},highlighted:n.emphasizeSelection?Dr({highlightArray:s.highlightArray,transparency:m.transparency,positions:m.positions,dimension:g}).drawn:0,micrometerLength:w.micrometerLength,inPlot:{pagaKey:m.paga!==null&&!y.pagaKeyInLegend,vectorKey:m.vectorField!==null&&!y.vectorKeyInLegend}});return{key:t===null?String(d):"single",view:u,dimension:g,plotRect:b,panelRect:t===null?y.panelRect:null,axes:y.axes,vectorKeyInLegend:y.vectorKeyInLegend,pagaKeyInLegend:y.pagaKeyInLegend,..._,centroidLabels:m.centroidFlags.labels?Ai({positions:m.centroidPositions,colors:m.centroidColors,labelTexts:m.centroidLabelTexts,labelCells:m.centroidLabelCells,renderState:x,plotRect:b,crop:f,fontFamily:r.fontFamily,labelFontSizePx:r.centroidLabelFontSizePx,taken:Hs(_,c)}):{labels:[],leftOut:0},legend:y.legendRect===null?null:{legendRect:y.legendRect,legendPlan:y.legendPlan,model:k,idPrefix:t===null?`${Mn(i)}_panel${d}`:Mn(i)},label:t===null?{text:Co(u,d,l),x:y.labelX,y:y.labelY}:null}})}a(Pf,"figurePlotsOf");function If(e,{grid:t}){return t===null||t.sharedLegendRect===null?null:{legendRect:t.sharedLegendRect,legendPlan:t.sharedLegendPlan,model:t.sharedLegend.model,idPrefix:Mn(e.meta)}}a(If,"sharedFigureLegend");var Pt=`#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec4 u_ndcTransform;
out vec2 v_ndc;
void main() {
  v_ndc = a_corner * u_ndcTransform.xy + u_ndcTransform.zw;
  gl_Position = vec4(a_corner, 1.0, 1.0);
}
`,Ui=`
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
vec3 noiseGrad(vec3 c, vec2 per) {
  c.xy = mod(c.xy, per);
  return hash33(c) * 2.0 - 1.0;
}
// Gradient noise, about -1..1, periodic in x and y with period per.
float gnoise(vec3 p, vec2 per) {
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(noiseGrad(i, per), f);
  float n100 = dot(noiseGrad(i + vec3(1, 0, 0), per), f - vec3(1, 0, 0));
  float n010 = dot(noiseGrad(i + vec3(0, 1, 0), per), f - vec3(0, 1, 0));
  float n110 = dot(noiseGrad(i + vec3(1, 1, 0), per), f - vec3(1, 1, 0));
  float n001 = dot(noiseGrad(i + vec3(0, 0, 1), per), f - vec3(0, 0, 1));
  float n101 = dot(noiseGrad(i + vec3(1, 0, 1), per), f - vec3(1, 0, 1));
  float n011 = dot(noiseGrad(i + vec3(0, 1, 1), per), f - vec3(0, 1, 1));
  float n111 = dot(noiseGrad(i + vec3(1, 1, 1), per), f - vec3(1, 1, 1));
  return 1.7 * mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}
// Fractal sum; every octave doubles the frequency and the period, so a
// periodic input stays periodic.
float fbm(vec3 p, vec2 per, int octaves) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 9; i++) {
    if (i >= octaves) break;
    sum += amp * gnoise(p, per);
    norm += amp;
    p = vec3(p.xy * 2.0, p.z * 2.0 + 1.31);
    per *= 2.0;
    amp *= 0.5;
  }
  return sum / norm;
}
float ridged(vec3 p, vec2 per, int octaves) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  float prev = 1.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(gnoise(p, per));
    n *= n;
    sum += amp * n * prev;
    prev = clamp(n * 1.6, 0.0, 1.0);
    norm += amp;
    p = vec3(p.xy * 2.0, p.z * 2.0 + 0.77);
    per *= 2.0;
    amp *= 0.5;
  }
  return sum / norm;
}
`,Wi=`
vec3 cubeFaceDir(int face, vec2 uv) {
  if (face == 0) return vec3(1.0, -uv.y, -uv.x);
  if (face == 1) return vec3(-1.0, -uv.y, uv.x);
  if (face == 2) return vec3(uv.x, 1.0, uv.y);
  if (face == 3) return vec3(uv.x, -1.0, -uv.y);
  if (face == 4) return vec3(uv.x, -uv.y, 1.0);
  return vec3(-uv.x, -uv.y, -1.0);
}
// Inverse of cubeFaceDir: the face and its uv (-1..1) of a direction.
int cubeFaceOf(vec3 d, out vec2 uv) {
  vec3 a = abs(d);
  if (a.x >= a.y && a.x >= a.z) {
    uv = d.x > 0.0 ? vec2(-d.z, -d.y) / a.x : vec2(d.z, -d.y) / a.x;
    return d.x > 0.0 ? 0 : 1;
  }
  if (a.y >= a.z) {
    uv = d.y > 0.0 ? vec2(d.x, d.z) / a.y : vec2(d.x, -d.z) / a.y;
    return d.y > 0.0 ? 2 : 3;
  }
  uv = d.z > 0.0 ? vec2(d.x, -d.y) / a.z : vec2(-d.x, -d.y) / a.z;
  return d.z > 0.0 ? 4 : 5;
}
`,Xi=`
// x: present (0/1), y: magnitude 0..1, z: color temperature 0..1; dir out.
vec3 starInCell(int face, vec2 cell, float cells, float probability, float seed, out vec3 dir) {
  vec3 key = vec3(cell, float(face) * 131.0 + seed);
  float h = hash13(key);
  vec2 jitter = 0.25 + 0.5 * hash22(cell + vec2(float(face) * 17.0 + seed, seed * 3.1));
  vec2 st = (cell + jitter) / cells;
  vec2 uv = st * 2.0 - 1.0;
  dir = normalize(cubeFaceDir(face, uv));
  float present = step(h, probability);
  float magnitude = hash13(key + 19.7);
  return vec3(present, magnitude, hash13(key + 5.3));
}
vec3 starTint(float temperature) {
  return mix(vec3(0.62, 0.74, 1.0), vec3(1.0, 0.80, 0.58), temperature);
}
`,An=`#version 300 es
precision highp float;
uniform int u_face;      // cube face 0..5, or -1 for the periodic tile
uniform float u_size;    // texels per side
out vec4 fragColor;
${Ui}
${Wi}
${Xi}
`,Ys=`${An}
const vec3 BAND_NORMAL = vec3(0.3283, 0.8536, -0.4048);
const float BRIGHT_CELLS = 40.0;

// Halos of the bright stars around a direction: the 3x3 cells of its face.
float starHalos(vec3 d) {
  vec2 uv;
  int face = cubeFaceOf(d, uv);
  vec2 st = uv * 0.5 + 0.5;
  vec2 base = floor(st * BRIGHT_CELLS);
  float band = exp(-pow(dot(d, BAND_NORMAL) / 0.34, 2.0));
  float halo = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 cell = base + vec2(x, y);
      if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= BRIGHT_CELLS || cell.y >= BRIGHT_CELLS) continue;
      vec3 sd;
      vec3 star = starInCell(face, cell, BRIGHT_CELLS, 0.05 + 0.16 * band, 3.0, sd);
      if (star.x < 0.5) continue;
      float m = pow(star.y, 5.0);
      float ang = length(sd - d);
      float sigma = 0.0035 + 0.006 * m;
      halo += m * (exp(-ang * ang / (sigma * sigma)) * 2.4
        + 0.10 / (1.0 + pow(ang / (0.010 + 0.02 * m), 2.0)));
    }
  }
  return halo;
}

vec4 nebulaField(vec3 p, vec2 per, float band) {
  vec3 w = vec3(
    fbm(p + vec3(3.1, 7.7, 1.3), per, 5),
    fbm(p + vec3(8.4, 2.2, 5.9), per, 5),
    fbm(p + vec3(1.9, 4.6, 9.3), per, 5)
  );
  vec3 pw = p + w * 1.15;
  float large = fbm(pw, per, 7);
  float cloudA = smoothstep(-0.10, 0.70, large + band * 0.38 - 0.08);
  cloudA *= cloudA;
  float second = fbm(vec3(pw.xy * 2.0, pw.z * 2.0) + vec3(11.1, 3.3, 7.7), per * 2.0, 6);
  float cloudB = smoothstep(-0.05, 0.6, second) * smoothstep(-0.45, 0.35, large);
  float filaments = ridged(vec3(pw.xy * 3.0, pw.z * 3.0) + vec3(5.0, 1.0, 2.0), per * 3.0, 6);
  filaments = pow(filaments, 3.0) * smoothstep(-0.35, 0.45, large);
  float dustNoise = fbm(vec3(p.xy * 2.0, p.z * 2.0) + w * 1.6 + vec3(4.2, 0.4, 2.9), per * 2.0, 7);
  float dust = smoothstep(0.02, 0.5, dustNoise) * (0.4 + 0.6 * band);
  return vec4(cloudA, clamp(cloudB * 0.75 + filaments * 1.4, 0.0, 2.0), dust, 0.0);
}

void main() {
  vec2 st = gl_FragCoord.xy / u_size;
  if (u_face < 0) {
    // Periodic tile for the near layer of planar panes: wisps and dust.
    vec2 per = vec2(4.0);
    vec3 p = vec3(st * per, 0.37);
    vec4 field = nebulaField(p, per, 0.3);
    fragColor = vec4(clamp(field.r, 0.0, 1.0), clamp(field.g * 0.5, 0.0, 1.0), field.b, 1.0);
    return;
  }
  vec3 d = normalize(cubeFaceDir(u_face, st * 2.0 - 1.0));
  float band = exp(-pow(dot(d, BAND_NORMAL) / 0.34, 2.0));
  vec4 field = nebulaField(d * 2.1, vec2(1e4), band);
  // RGBA8: filaments (0..2) stored halved, halo glow (HDR) as g / (1 + g).
  float halo = starHalos(d);
  fragColor = vec4(field.r, clamp(field.g * 0.5, 0.0, 1.0), field.b, halo / (1.0 + halo));
}
`,js=`${An}
const vec3 SUN = vec3(0.2357, 0.9428, 0.2357);

// Shafts: noise around the sun axis, so every shaft converges on the sun.
vec4 abyssSky(vec3 d) {
  vec3 t1 = normalize(cross(SUN, vec3(0.0, 0.0, 1.0)));
  vec3 t2 = cross(SUN, t1);
  float ang = acos(clamp(dot(d, SUN), -1.0, 1.0));
  vec2 around = normalize(vec2(dot(d, t1), dot(d, t2)) + 1e-6);
  vec2 per = vec2(1e4);
  // Shaft pattern: noise on a circle, stretched along the shaft.
  float broad = fbm(vec3(around * 3.2, ang * 0.35), per, 4);
  float fine = fbm(vec3(around * 11.0, ang * 0.6 + 4.0), per, 4);
  float shaftsBroad = smoothstep(0.0, 0.55, broad);
  float shaftsFine = smoothstep(0.05, 0.6, fine);
  // Shafts fade away from the sun and break up along their length.
  float along = 0.6 + 0.4 * fbm(d * 3.0 + vec3(2.0, 7.0, 1.0), per, 3);
  float fade = exp(-ang * 1.15);
  // Caustic net near the surface: ridged noise on the plane above.
  float caustic = 0.0;
  if (d.y > 0.05) {
    vec2 plane = d.xz / d.y;
    caustic = pow(ridged(vec3(plane * 2.4, 0.5), per, 4), 3.0) * smoothstep(0.05, 0.6, d.y);
  }
  float murk = fbm(d * 1.6 + vec3(9.0, 3.0, 5.0), per, 6);
  return vec4(
    shaftsBroad * fade * along,
    caustic,
    murk * 0.5 + 0.5,
    shaftsFine * fade * along
  );
}

// A periodic caustic web: the bright borders of a domain-warped cellular
// pattern with "cells" cells per tile side.
float causticWeb(vec2 st, float cells) {
  vec2 per = vec2(cells);
  vec2 p = st * cells;
  vec2 w = p + 0.38 * vec2(gnoise(vec3(p, 1.3), per), gnoise(vec3(p, 7.1), per));
  vec2 i = floor(w);
  vec2 f = w - i;
  float f1 = 8.0;
  float f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 h = hash22(mod(i + o, per) + 0.5);
      vec2 r = o + 0.5 + 0.42 * sin(6.2831 * h) - f;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
    }
  }
  return exp(-(sqrt(f2) - sqrt(f1)) * 10.0);
}

void main() {
  vec2 st = gl_FragCoord.xy / u_size;
  if (u_face < 0) {
    vec2 per = vec2(4.0);
    vec3 p = vec3(st * per, 0.61);
    float murk = fbm(p, per, 6) * 0.5 + 0.5;
    fragColor = vec4(murk, causticWeb(st, 8.0), causticWeb(st + 0.37, 5.0), 1.0);
    return;
  }
  vec3 d = normalize(cubeFaceDir(u_face, st * 2.0 - 1.0));
  fragColor = clamp(abyssSky(d), 0.0, 1.0);
}
`,Vs=`${An}
const vec3 SUN = vec3(0.7894, 0.1105, -0.6039);

float cloudDensity(vec3 p, vec2 per) {
  // Offset so the field is not centred on a gap: the sky straight overhead
  // (all a camera below the data sees) carries clouds too.
  p += vec3(4.7, 0.0, 2.3);
  float base = fbm(p * vec3(0.55, 1.4, 0.55), per, 6);
  float detail = fbm(p * 1.9 + vec3(3.0, 1.0, 7.0), per, 4);
  return clamp((base * 0.85 + detail * 0.25 + 0.13) * 2.4, 0.0, 1.0);
}

// The upper clouds: a slab between heights 1.0 and 1.35, ray-marched.
vec2 upperClouds(vec3 d) {
  if (d.y < 0.015) return vec2(0.0, 0.0);
  vec2 per = vec2(1e4);
  float t0 = 1.0 / d.y;
  float t1 = 1.35 / d.y;
  float steps = 10.0;
  float dt = (t1 - t0) / steps;
  float transmittance = 1.0;
  float light = 0.0;
  for (int i = 0; i < 10; i++) {
    float t = t0 + (float(i) + 0.5) * dt;
    vec3 p = d * t;
    float far = smoothstep(4.0, 22.0, t);
    float dens = cloudDensity(p * 1.6, per) * (1.0 - far * 0.75);
    if (dens < 0.01) continue;
    float toward = cloudDensity(p * 1.6 + SUN * 0.3, per);
    float lit = exp(-toward * 2.2) * 0.85 + 0.15;
    float absorb = 1.0 - exp(-dens * dt * 7.0);
    light += transmittance * absorb * lit;
    transmittance *= 1.0 - absorb;
    if (transmittance < 0.02) break;
  }
  float opacity = (1.0 - transmittance) * smoothstep(0.015, 0.12, d.y);
  return vec2(opacity, opacity > 1e-3 ? light / (1.0 - transmittance) : 0.0);
}

// Aurora curtains: luminous vertical sheets hanging between two heights,
// whose ground tracks are wavy curves, ray-marched from below so their
// folds and rays read in true perspective. x: emission, y: mean height
// fraction (0 at the bright lower edge, 1 at the top).
vec2 curtains(vec3 d) {
  if (d.y < 0.02) return vec2(0.0);
  vec2 per = vec2(1e4);
  const float BASE = 1.7;
  const float TOP = 3.6;
  float t0 = BASE / d.y;
  float t1 = TOP / d.y;
  float dt = (t1 - t0) / 24.0;
  float glow = 0.0;
  float heightSum = 0.0;
  for (int i = 0; i < 24; i++) {
    float t = t0 + (float(i) + 0.5) * dt;
    vec3 p = d * t;
    float h = (p.y - BASE) / (TOP - BASE);
    float sheet = 0.0;
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      float z0 = k == 0 ? -1.4 : (k == 1 ? -5.5 : 4.0);
      float curve = z0
        + 1.5 * sin(p.x * 0.33 + fk * 2.1)
        + 1.3 * fbm(vec3(p.x * 0.22, fk * 4.0, 0.5), per, 2);
      float dist = abs(p.z - curve);
      float width = 0.10 + 0.015 * t;
      float rays = 0.25 + 0.75 * smoothstep(-0.25, 0.6, fbm(vec3(p.x * 5.0 + fk * 9.0, fk * 3.0, h * 0.7), per, 3));
      sheet += exp(-dist * dist / (width * width)) * rays * (1.0 - 0.25 * fk);
    }
    float profile = exp(-h * 2.4) * (1.0 - exp(-h * 30.0));
    float e = sheet * profile * dt;
    glow += e;
    heightSum += e * h;
  }
  float fade = smoothstep(0.02, 0.14, d.y);
  return vec2(clamp(glow * 5.0, 0.0, 1.0) * fade, glow > 1e-4 ? heightSum / glow : 0.0);
}

void main() {
  vec2 st = gl_FragCoord.xy / u_size;
  if (u_face < 0) {
    // Periodic cloud tile: density, top-lit shading, a second layer.
    vec2 per = vec2(4.0);
    vec3 p = vec3(st * per, 0.29);
    float dens = clamp(fbm(p, per, 7) * 1.9 + 0.12, 0.0, 1.0);
    float lit = clamp(0.55 + (dens - clamp(fbm(p + vec3(0.06, 0.09, 0.0), per, 7) * 1.9 + 0.12, 0.0, 1.0)) * 6.0, 0.0, 1.0);
    float second = clamp(fbm(vec3(st * per * 2.0, 3.7), per * 2.0, 6) * 1.8 + 0.05, 0.0, 1.0);
    fragColor = vec4(dens, lit, second, 1.0);
    return;
  }
  vec3 d = normalize(cubeFaceDir(u_face, st * 2.0 - 1.0));
  vec2 clouds = upperClouds(d);
  vec2 aurora = curtains(d);
  fragColor = vec4(clouds, aurora);
}
`,Bo=`#version 300 es
precision highp float;
in vec2 v_ndc;
uniform mat4 u_invMvp;        // pane NDC -> model space
uniform vec3 u_eye;           // camera, model space
uniform float u_pixelRatio;   // device px per CSS px
uniform vec2 u_viewport;      // pane size, device px
uniform float u_glowCenterX;  // NDC x of the presented area's centre
uniform float u_opacity;      // fade-in 0..1
uniform vec3 u_surface;       // clear color (sRGB)
uniform float u_planar;       // 1: planar pane (virtual sky camera + near tile)
uniform vec3 u_stageCenter;
uniform vec3 u_stageExtent;
uniform float u_floorY;
uniform float u_time;         // ambient clock, seconds (frozen when still)
uniform float u_ambient;      // 1 while ambient motion runs
uniform float u_dark;         // 1: dark twin
uniform vec3 u_tint0;         // data tints, linear, luminance 1
uniform vec3 u_tint1;
uniform vec3 u_tint2;
out vec4 fragColor;
${Ui}
${Wi}
${Xi}

vec3 toSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// Soft knee on luminance: large areas can approach but never pass cap.
vec3 kneeLuminance(vec3 c, float cap) {
  float y = luma(c);
  float target = cap * (1.0 - exp(-y / cap));
  return c * (target / max(y, 1e-7));
}
// Light twins: the floor is the mirror image, measured down from white.
vec3 floorLuminance(vec3 c, float floorY) {
  float y = luma(c);
  float lifted = 1.0 - (1.0 - floorY) * (1.0 - exp(-(1.0 - y) / (1.0 - floorY)));
  return c * (max(lifted, 0.0) / max(y, 1e-7));
}
vec3 viewRay() {
  vec4 far = u_invMvp * vec4(v_ndc, 1.0, 1.0);
  return normalize(far.xyz / far.w - u_eye);
}
// 0 at the centre of the presented area, 1 at its corners.
float vignetteRadius() {
  vec2 q = vec2(
    (v_ndc.x - u_glowCenterX) / max(1.0 - u_glowCenterX, 1e-3),
    v_ndc.y
  );
  return clamp(length(q) / 1.41421, 0.0, 1.5);
}
// The planar far layer: the sky seen through a virtual camera that turns
// slowly as the pane pans (yaw with x, a bounded pitch with y) and widens a
// little with zoom, so a pan is seamless forever.
vec3 virtualSkyRay(float pitchBias) {
  float aspect = u_viewport.x / max(u_viewport.y, 1.0);
  float zoom = clamp(pow(max(u_eye.z - u_stageCenter.z, 0.05) / 3.0, 0.12), 0.7, 1.4);
  float tanHalf = 0.42 * zoom;
  vec3 r = normalize(vec3(v_ndc.x * aspect * tanHalf, v_ndc.y * tanHalf, -1.0));
  float yaw = (u_eye.x - u_stageCenter.x) / 9.0;
  float pitch = pitchBias + 0.45 * tanh((u_eye.y - u_stageCenter.y) / 12.0);
  float cp = cos(pitch), sp = sin(pitch);
  // Pitch up: the forward axis (-z) turns toward +y.
  r = vec3(r.x, cp * r.y - sp * r.z, sp * r.y + cp * r.z);
  float cy = cos(yaw), sy = sin(yaw);
  return vec3(cy * r.x + sy * r.z, r.y, -sy * r.x + cy * r.z);
}
// Where the view ray meets the plane z = (back of the data) - depth.
vec2 planarLayer(vec3 ray, float depth) {
  float z = u_stageCenter.z - u_stageExtent.z - depth;
  float rz = abs(ray.z) < 1e-5 ? -1e-5 : ray.z;
  float t = max((z - u_eye.z) / rz, 0.0);
  return (u_eye + ray * t).xy;
}
// A horizon dip: the sky's horizon sits below the eye, as it does from
// altitude, so a camera looking down on the data still sees sky.
vec3 dipped(vec3 d, float k) {
  return normalize(d + vec3(0.0, k, 0.0));
}
// How far a view ray passes from the data, in units of the data's size:
// below 1 the ray crosses the cloud.
float stageMiss(vec3 ray) {
  vec3 toStage = u_stageCenter - u_eye;
  float along = max(dot(toStage, ray), 0.0);
  return length(toStage - ray * along) / (length(u_stageExtent) * 1.05 + 0.15);
}
// Two-hash triangular dither of about one code value.
vec3 dither(vec3 srgb, float amount) {
  float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float b = hash12(gl_FragCoord.xy + 71.3);
  return srgb + (a + b - 1.0) * amount / 255.0;
}
vec4 finish(vec3 linear, float grain) {
  vec3 srgb = toSrgb(linear);
  srgb = mix(u_surface, srgb, u_opacity);
  return vec4(dither(srgb, grain), 1.0);
}
// Crisp star cores of one cell layer around a direction, round on screen,
// never narrower than one device pixel.
vec3 starCores(vec3 d, float cells, float probability, float seed, float gain, float pixelAngle, float twinkle) {
  vec2 uv;
  int face = cubeFaceOf(d, uv);
  vec2 cell = floor((uv * 0.5 + 0.5) * cells);
  vec3 sd;
  vec3 star = starInCell(face, cell, cells, probability, seed, sd);
  if (star.x < 0.5) return vec3(0.0);
  float ang = length(sd - d);
  float m = pow(star.y, 3.0);
  float sigma = max(pixelAngle * 0.62, pixelAngle * u_pixelRatio * (0.38 + 0.55 * m));
  float core = exp(-0.5 * ang * ang / (sigma * sigma));
  float flicker = 1.0 + twinkle * 0.45 * sin(u_time * (1.1 + 2.3 * star.z) + 40.0 * star.y);
  return starTint(star.z) * core * (0.08 + m) * gain * flicker;
}
`,qs=`${Bo}
uniform samplerCube u_sky;
uniform sampler2D u_tile;

const vec3 BAND_NORMAL = vec3(0.3283, 0.8536, -0.4048);
const vec3 DEEP = vec3(0.0011, 0.0013, 0.0034);
const vec3 BAND_LIFT = vec3(0.0042, 0.0040, 0.0062);

// Data tints graded toward the classic emission palette (H-alpha rose,
// O-III teal), so a field of warm colors never turns the sky to mud.
vec3 grade(vec3 tint, vec3 cosmic) {
  vec3 t = mix(tint, cosmic, 0.5);
  return t / max(luma(t), 1e-3);
}

// detail: fine fBm evaluated per fragment, finer than the cube's texels, so
// the clouds stay crisp at 4K and DPR 2 (-1..1, faded out where it would alias).
vec3 nebulaColor(vec4 s, float band, float detail) {
  float a = s.r * (1.0 + 0.45 * detail);
  float b = s.g * 2.0 * (1.0 + 0.6 * detail);
  float dust = clamp(s.b * (1.0 - 0.35 * detail), 0.0, 1.0);
  vec3 t0 = grade(u_tint0, vec3(1.0, 0.32, 0.45) / 0.49);
  vec3 t1 = grade(u_tint1, vec3(0.25, 0.75, 1.0) / 0.66);
  vec3 t2 = grade(u_tint2, vec3(0.75, 0.55, 1.0) / 0.62);
  vec3 col = DEEP + BAND_LIFT * band * (1.0 - 0.8 * dust);
  vec3 emission = t0 * (a * 0.012 + a * a * 0.060)
    + t1 * (b * 0.010 + b * b * 0.042)
    + t2 * a * b * 0.034
    + vec3(1.0, 0.95, 0.92) * pow(a * b, 2.0) * 0.050;
  emission *= 1.0 - 0.92 * dust;
  col *= 1.0 - 0.6 * dust;
  col += emission;
  return kneeLuminance(col, 0.042);
}

// Fine filament structure below the cube's resolution: two octaves of
// gradient noise on the sphere, faded out where a pixel spans an octave.
float nebulaDetail(vec3 d, float pixelAngle) {
  vec2 per = vec2(1e4);
  float n = gnoise(d * 22.0 + vec3(3.1, 1.7, 5.3), per) * 0.65
    + gnoise(d * 47.0 + vec3(9.2, 4.4, 0.6), per) * 0.35 * (1.0 - smoothstep(0.004, 0.012, pixelAngle));
  return n * (1.0 - smoothstep(0.012, 0.04, pixelAngle));
}

vec3 nebulaStars(vec3 d, float band, float pixelAngle, float twinkle) {
  return starCores(d, 40.0, 0.05 + 0.16 * band, 3.0, 1.0, pixelAngle, twinkle)
    + starCores(d, 130.0, 0.05 + 0.12 * band, 11.0, 0.22, pixelAngle, twinkle)
    + starCores(d, 360.0, 0.03 + 0.20 * band, 23.0, 0.05, pixelAngle * 1.4, 0.0);
}

void main() {
  vec3 ray = viewRay();
  float twinkle = u_ambient;
  // Stars dim behind the data cloud, so no star can pass for a cell.
  float behind = mix(0.35, 1.0, smoothstep(0.55, 1.5, stageMiss(ray)));
  vec3 col;
  if (u_planar < 0.5) {
    float pixelAngle = max(length(fwidth(ray)), 1e-6);
    vec3 d = ray;
    vec4 s = texture(u_sky, d);
    float band = exp(-pow(dot(d, BAND_NORMAL) / 0.34, 2.0));
    col = nebulaColor(s, band, nebulaDetail(d, pixelAngle));
    // Near layer: a dust shell around the stage, which slides against the
    // sky as the camera moves.
    vec3 oc = u_eye - u_stageCenter;
    float radius = max(7.5, length(u_stageExtent) * 3.0);
    float bq = dot(oc, ray);
    float cq = dot(oc, oc) - radius * radius;
    float disc = bq * bq - cq;
    if (disc > 0.0) {
      float t = -bq + sqrt(disc);
      vec3 shell = normalize(oc + ray * t);
      vec4 near = texture(u_sky, vec3(shell.z, shell.x, -shell.y));
      float wisp = smoothstep(0.3, 0.9, near.b) * (0.4 + 0.6 * near.r);
      col *= 1.0 - 0.45 * wisp;
    }
    float glow = s.a / max(1.0 - s.a, 1e-3);
    col += kneeLuminance(vec3(0.85, 0.90, 1.0) * glow * 0.020, 0.045) * behind;
    col += nebulaStars(d, band, pixelAngle, twinkle) * behind;
  } else {
    // Far: the sky through the virtual camera. Near: wisps and stars on a
    // plane behind the data, with true parallax.
    vec3 d = virtualSkyRay(0.0);
    float skyPixel = max(length(fwidth(d)), 1e-6);
    vec4 s = texture(u_sky, d);
    float band = exp(-pow(dot(d, BAND_NORMAL) / 0.34, 2.0));
    col = nebulaColor(s, band, nebulaDetail(d, skyPixel));
    float glow = s.a / max(1.0 - s.a, 1e-3);
    col += kneeLuminance(vec3(0.85, 0.90, 1.0) * glow * 0.020, 0.045) * behind;
    col += (starCores(d, 40.0, 0.05 + 0.16 * band, 3.0, 1.0, skyPixel, twinkle)
      + starCores(d, 130.0, 0.05 + 0.12 * band, 11.0, 0.22, skyPixel, twinkle)) * behind;
    vec2 nearUv = planarLayer(ray, 2.6) / 7.0;
    vec4 tile = texture(u_tile, nearUv);
    float wisp = smoothstep(0.3, 0.95, tile.b);
    col *= 1.0 - 0.40 * wisp;
    col += grade(u_tint0, vec3(1.0, 0.32, 0.45) / 0.49) * 0.0035 * smoothstep(0.4, 1.0, tile.r) * (1.0 - wisp);
    // Near stars on the same plane: cells in plane units.
    vec2 p = planarLayer(ray, 2.6) * 6.0;
    float px = max(length(fwidth(p)), 1e-6);
    vec2 cell = floor(p);
    float h = hash12(cell + 7.0);
    if (h < 0.05) {
      vec2 centre = cell + 0.25 + 0.5 * hash22(cell + 3.0);
      float m = pow(hash12(cell + 13.0), 3.0);
      float sigma = max(px * 0.62, px * u_pixelRatio * (0.4 + 0.5 * m));
      float dist = length(p - centre);
      float flicker = 1.0 + twinkle * 0.45 * sin(u_time * (1.3 + 24.0 * h) + 9.0 * m);
      col += starTint(hash12(cell + 29.0)) * exp(-0.5 * dist * dist / (sigma * sigma)) * (0.06 + 0.6 * m) * flicker * behind;
    }
  }
  // Vignette: the frame falls off toward its corners.
  float v = vignetteRadius();
  col *= 1.0 - 0.55 * smoothstep(0.35, 1.15, v);
  fragColor = finish(col, 1.0);
}
`,Zs=`${Bo}
uniform sampler2D u_shadow;    // r: cast shadow, g: ambient occlusion, 0..1
uniform vec3 u_shadowWindow;   // centre u, centre v, half size
uniform float u_shadowReady;
uniform vec3 u_keyLight;       // toward the key light, unit
uniform float u_paperGap;

const vec3 PAPER = vec3(0.880, 0.858, 0.822);   // warm paper
const vec3 KEY = vec3(1.0, 0.962, 0.900);
const vec3 FILL = vec3(0.925, 0.950, 1.0);

vec2 shadowAt(vec2 uv) {
  vec2 st = (uv - u_shadowWindow.xy) / (2.0 * u_shadowWindow.z) + 0.5;
  float inside = smoothstep(0.0, ${$t}, st.x) * smoothstep(0.0, ${$t}, st.y)
    * smoothstep(1.0, ${1-$t}, st.x) * smoothstep(1.0, ${1-$t}, st.y);
  return texture(u_shadow, st).rg * inside * u_shadowReady;
}

// Paper tooth anchored to the surface: fades out before it can alias.
float paperGrain(vec2 uv) {
  vec2 p = uv * 190.0;
  float footprint = length(fwidth(p));
  float fibres = gnoise(vec3(p * vec2(1.0, 0.35), 0.5), vec2(1e4)) * 0.6
    + gnoise(vec3(p * 2.3, 2.5), vec2(1e4)) * 0.4;
  return fibres * (1.0 - smoothstep(0.35, 0.9, footprint));
}

// A shadowed patch of paper: darker, and cooler (lit by the fill only).
vec3 applyShadow(vec3 c, vec2 s) {
  float occlusion = clamp(0.30 * s.r + 0.20 * s.g, 0.0, 0.42);
  vec3 shaded = c * mix(vec3(1.0), vec3(0.97, 0.985, 1.0), smoothstep(0.0, 0.3, occlusion));
  return shaded * (1.0 - occlusion);
}

void main() {
  vec3 ray = viewRay();
  vec3 col;
  float reach = max(max(u_stageExtent.x, u_stageExtent.z), 0.6) * 2.4;
  if (u_planar < 0.5) {
    // An infinite cyclorama: the floor sweeps up into the wall at the
    // horizon with no edge; both meet the same horizon color.
    float height = u_eye.y - u_floorY;
    float rise = clamp(ray.y, -1.0, 1.0);
    vec2 keyDir = normalize(u_keyLight.xz + 1e-5);
    vec2 heading = normalize(ray.xz + 1e-5);
    float keySide = 0.5 + 0.5 * dot(heading, keyDir);
    vec3 horizon = PAPER * mix(FILL, KEY, keySide) * 0.90;
    // The wall: a soft key-lit sweep, brightest low on the key side, falling
    // off upward (and, seen from below the floor, downward) into a cool top.
    float sweep = exp(-pow((abs(rise) - 0.12) / 0.45, 2.0));
    float keyLobe = pow(max(dot(heading, keyDir), 0.0), 3.0);
    vec3 wall = horizon * (0.93 + 0.07 * sweep + 0.07 * keyLobe * sweep)
      * mix(vec3(1.0), FILL * 0.86, smoothstep(0.1, 1.0, abs(rise)));
    col = wall;
    // The floor point, and its grain, in uniform control flow so the
    // grain's derivatives are defined.
    float t = min(abs(height) / max(abs(rise), 1e-4), 1e4);
    vec2 uv = (u_eye + ray * t).xz;
    float grain = paperGrain(uv);
    if (rise < 0.0 && height > 0.0) {
      // A key pool on the floor, off-centre toward the light, falling away
      // to the horizon tone; the side away from the key is cooler.
      vec2 poolCentre = u_stageCenter.xz + u_keyLight.xz * reach * 0.35;
      vec2 offset = uv - poolCentre;
      float pool = exp(-dot(offset, offset) / (reach * reach));
      float wide = exp(-dot(offset, offset) / (reach * reach * 9.0));
      float side = dot(normalize(offset + 1e-5), keyDir) * smoothstep(0.0, reach, length(offset));
      vec3 lightColor = mix(FILL, KEY, 0.55 + 0.45 * side);
      vec3 floorColor = PAPER * lightColor * (0.86 + 0.08 * wide + 0.12 * pool);
      floorColor = applyShadow(floorColor, shadowAt(uv));
      floorColor *= 1.0 + 0.010 * grain;
      // The cove: the floor blends into the horizon color as it nears
      // grazing, so floor and wall meet without an edge.
      float cove = 1.0 - smoothstep(0.0, 0.30, -rise);
      col = mix(floorColor, horizon, cove);
    } else if (rise > 0.0 && height < 0.0) {
      // Below the stage, looking up: the floor is a sheet of paper lit from
      // above, glowing through, with the data's shadow showing through it as
      // a soft, cool silhouette.
      vec2 offset = uv - (u_stageCenter.xz + u_keyLight.xz * reach * 0.35);
      float glowPool = exp(-dot(offset, offset) / (reach * reach * 2.2));
      vec3 backlit = PAPER * mix(vec3(1.0), KEY, 0.6) * (0.93 + 0.11 * glowPool);
      vec2 s = shadowAt(uv);
      float through = clamp(0.24 * s.r + 0.12 * s.g, 0.0, 0.32);
      backlit = mix(backlit, backlit * FILL * 0.92, smoothstep(0.0, 0.25, through));
      backlit *= 1.0 - through;
      backlit *= 1.0 + 0.012 * grain;
      float cove = 1.0 - smoothstep(0.0, 0.30, rise);
      col = mix(backlit, horizon, cove);
    }
  } else {
    // Paper behind the data with true parallax; the data hovers above it.
    vec2 uv = planarLayer(ray, u_paperGap);
    float grain = paperGrain(uv * 0.8);
    float extent = max(max(u_stageExtent.x, u_stageExtent.y), 0.6);
    vec2 centre = u_stageCenter.xy + vec2(-0.30, 0.38) * extent;
    vec2 offset = (uv - centre) / extent;
    float pool = exp(-dot(offset, offset) / 2.2);
    float wide = exp(-dot(offset, offset) / 14.0);
    vec2 keyDir = normalize(vec2(-0.45, 0.55));
    float side = dot(normalize(offset + 1e-5), keyDir) * smoothstep(0.0, 2.0, length(offset));
    col = PAPER * mix(FILL, KEY, 0.55 + 0.45 * side) * (0.86 + 0.08 * wide + 0.11 * pool);
    col = applyShadow(col, shadowAt(uv));
    col *= 1.0 + 0.012 * grain;
  }
  float v = vignetteRadius();
  col *= 1.0 - 0.07 * smoothstep(0.3, 1.2, v);
  col = floorLuminance(col, 0.62);
  // Fine paper grain over the whole frame doubles as the anti-banding dither.
  fragColor = finish(col, 1.6);
}
`,Js=`${Bo}
uniform samplerCube u_sky;     // r: broad shafts, g: caustics, b: murk, a: fine shafts
uniform sampler2D u_tile;      // r: murk, g: caustics (periodic)

const vec3 SUN = vec3(0.2357, 0.9428, 0.2357);
const float DIP = 0.55;

vec3 water(vec3 d, vec4 s, float planarMurk) {
  float rise = d.y;
  vec3 top, horizon, depth, shaftColor, causticColor;
  if (u_dark > 0.5) {
    top = vec3(0.012, 0.050, 0.068);
    horizon = vec3(0.0035, 0.0160, 0.0250);
    depth = vec3(0.0005, 0.0018, 0.0036);
    shaftColor = vec3(0.020, 0.080, 0.085);
    causticColor = vec3(0.012, 0.050, 0.050);
  } else {
    top = vec3(0.90, 0.98, 0.96);
    horizon = vec3(0.56, 0.81, 0.83);
    depth = vec3(0.40, 0.69, 0.74);
    shaftColor = vec3(0.36, 0.28, 0.18);
    causticColor = vec3(0.20, 0.17, 0.12);
  }
  vec3 col = rise > 0.0
    ? mix(horizon, top, pow(smoothstep(0.0, 1.0, rise), 0.7))
    : mix(horizon, depth, smoothstep(0.0, 0.75, -rise));
  float murk = mix(s.b, planarMurk, u_planar);
  col *= 0.84 + 0.32 * murk;
  float shafts = s.r * 0.85 + s.a * 0.6;
  shafts *= smoothstep(-0.55, 0.15, rise);
  float sunAngle = acos(clamp(dot(d, SUN), -1.0, 1.0));
  float sunGlow = exp(-sunAngle * sunAngle / 0.20);
  if (u_dark > 0.5) {
    col += shaftColor * shafts;
    col += causticColor * s.g;
    col += shaftColor * 0.7 * sunGlow;
    col = kneeLuminance(col, 0.046);
  } else {
    col += shaftColor * shafts * 0.40;
    col += causticColor * s.g * 0.8;
    // The sunlit surface overhead, rippled: darker troughs between the
    // bright caustic crests.
    col = mix(col, col * vec3(0.84, 0.93, 0.96), (1.0 - s.g) * smoothstep(0.25, 0.8, rise) * 0.55);
    col += vec3(0.14, 0.10, 0.05) * sunGlow;
    col = floorLuminance(col, 0.62);
  }
  return col;
}

// Sunlit shallows only: a sandy floor below the stage under a caustic web,
// sliding with true parallax and fading into turquoise water.
vec3 sandFloor(vec2 uv, float distance, vec3 waterColor) {
  // Two baked web layers (tile .g and .b) drifting against each other.
  float drift = u_time * 0.02;
  float caustic = texture(u_tile, uv * 1.3 / 8.0 + vec2(drift, 0.3 * drift)).g * 0.65
    + texture(u_tile, uv * 2.3 / 5.0 + vec2(0.37 - 0.7 * drift, drift)).b * 0.35;
  float ripple = texture(u_tile, uv / 6.0).r;
  vec3 sand = vec3(0.94, 0.86, 0.70) * (0.92 + 0.10 * ripple);
  vec3 lit = sand + vec3(0.18, 0.18, 0.14) * pow(caustic, 1.5);
  // Shallow water over the sand: a light turquoise cast, deepening with distance.
  lit *= vec3(0.90, 0.98, 0.97);
  float fog = 1.0 - exp(-distance / 11.0);
  return mix(lit, waterColor, clamp(fog, 0.0, 1.0));
}

vec3 seaFloor(vec3 ray, vec3 waterColor) {
  // The sand lies under the stage, and sinks under a camera that dives
  // below the data, so there is always a sea floor beneath the viewer.
  float floorY = min(u_floorY - 1.2, u_eye.y - 1.2);
  if (u_dark > 0.5 || ray.y >= -0.01) return waterColor;
  float t = (floorY - u_eye.y) / ray.y;
  vec2 uv = (u_eye + ray * t).xz;
  return sandFloor(uv, t, waterColor);
}

void main() {
  vec3 ray = viewRay();
  vec3 col;
  vec3 tint = u_tint0 * 0.6 + u_tint1 * 0.4;
  tint /= max(luma(tint), 1e-3);
  if (u_planar < 0.5) {
    vec3 d = dipped(ray, DIP);
    vec4 s = texture(u_sky, d);
    col = water(d, s, 0.5);
    col = seaFloor(ray, col);
  } else {
    // Looking up toward the surface, where the rays converge.
    vec3 d = virtualSkyRay(0.85);
    vec4 s = texture(u_sky, d);
    vec2 near = planarLayer(ray, 3.5) / 9.0;
    vec4 tile = texture(u_tile, near);
    col = water(d, s, tile.r);
    if (u_dark > 0.5) {
      float ca = texture(u_tile, planarLayer(ray, 1.2) / 3.0).b;
      float fromTop = smoothstep(-1.2, 1.0, v_ndc.y);
      col += vec3(0.004, 0.018, 0.018) * ca * fromTop;
    } else {
      // Looking straight down into the shallows: sand under the data.
      vec2 sand = planarLayer(ray, 1.4);
      float depth = max(u_eye.z - (u_stageCenter.z - u_stageExtent.z - 1.4), 0.5);
      col = sandFloor(sand, depth * 0.6, col);
    }
  }
  // A faint bioluminescent haze behind the data, in the data's own hues.
  float miss = stageMiss(ray);
  float haze = exp(-miss * miss * 1.4);
  if (u_dark > 0.5) {
    col += mix(vec3(0.010, 0.040, 0.042), tint * 0.022, 0.5) * haze * 0.6;
  } else {
    col = mix(col, col * mix(vec3(1.0), tint, 0.08), haze * 0.7);
  }
  float v = vignetteRadius();
  col *= 1.0 - (u_dark > 0.5 ? 0.6 : 0.08) * smoothstep(0.3, 1.2, v);
  fragColor = finish(col, u_dark > 0.5 ? 1.0 : 1.4);
}
`,Qs=`${Bo}
uniform samplerCube u_sky;    // r: cloud opacity, g: cloud lit, b: curtain, a: curtain height
uniform sampler2D u_tile;     // r: cloud density, g: top-lit, b: second layer

const vec3 SUN = vec3(0.7894, 0.1105, -0.6039);
const float DIP = 0.55;

vec3 sky(vec3 d, vec4 s, float pixelAngle, float behind) {
  float rise = d.y;
  float sunAngle = acos(clamp(dot(d, SUN), -1.0, 1.0));
  vec3 col;
  if (u_dark > 0.5) {
    vec3 zenith = vec3(0.0010, 0.0017, 0.0050);
    vec3 horizon = vec3(0.0055, 0.0085, 0.0165);
    col = mix(horizon, zenith, pow(smoothstep(0.0, 1.0, abs(rise)), 0.6));
    // Moon haze where the sun would be.
    col += vec3(0.010, 0.013, 0.020) * exp(-sunAngle / 0.35);
    // Stars, hidden behind clouds and fading into the horizon haze.
    float starVis = (1.0 - 0.6 * s.r) * smoothstep(0.02, 0.25, rise) * behind;
    col += starCores(d, 120.0, 0.14, 41.0, 0.22, pixelAngle, u_ambient) * starVis;
    col += starCores(d, 44.0, 0.10, 7.0, 0.85, pixelAngle, u_ambient) * starVis;
    // The curtains: green at the foot, violet into the top; the data's
    // hue nudges the green.
    vec3 green = mix(vec3(0.020, 0.115, 0.060), u_tint0 * 0.08, 0.2);
    vec3 violet = mix(vec3(0.055, 0.018, 0.090), u_tint1 * 0.06, 0.2);
    vec3 aurora = mix(green, violet, smoothstep(0.12, 0.55, s.a)) * s.b * 1.8;
    // Airglow: a faint green band along the horizon under the curtains.
    col += vec3(0.002, 0.007, 0.004) * exp(-abs(rise) / 0.08);
    // Night clouds are thin veils: the curtains show through them.
    float veil = s.r * 0.6;
    col += aurora * (1.0 - 0.6 * veil);
    // Night clouds: dark, rimmed by aurora light.
    vec3 cloud = vec3(0.0028, 0.0038, 0.0068) + green * 0.22 * s.g;
    col = mix(col, cloud, veil * 0.85);
    col = kneeLuminance(col, 0.046);
  } else {
    vec3 zenith = vec3(0.50, 0.65, 0.92);
    vec3 horizon = vec3(1.0, 0.82, 0.66);
    col = mix(horizon, zenith, pow(smoothstep(0.0, 1.0, max(rise, 0.0)), 0.5));
    // A rose band just above the horizon, as at dawn.
    col += vec3(0.10, 0.015, 0.06) * exp(-pow((rise - 0.10) / 0.09, 2.0));
    // Sun haze: a wide warm bloom and a soft core.
    col += vec3(0.30, 0.15, 0.03) * exp(-sunAngle / 0.38);
    col += vec3(0.30, 0.24, 0.14) * exp(-sunAngle * sunAngle / 0.004);
    // Clouds lit pink-gold on the sun side, lavender in their shade.
    float sunSide = 0.5 + 0.5 * dot(normalize(d.xz + 1e-5), normalize(SUN.xz));
    vec3 litColor = mix(vec3(1.0, 0.96, 0.97), vec3(1.0, 0.85, 0.70), sunSide * sunSide);
    vec3 shadeColor = vec3(0.62, 0.62, 0.80);
    vec3 cloud = mix(shadeColor, litColor, smoothstep(0.15, 0.85, s.g));
    col = mix(col, cloud, clamp(s.r * 1.25, 0.0, 0.95));
    col = floorLuminance(col, 0.62);
  }
  return col;
}

// The sea of clouds below the horizon: two world-anchored tiles on planes
// under the stage, so it slides with parallax; it melts into the haze.
vec3 cloudSea(vec3 d, vec3 haze) {
  // Under the stage, and always under the camera: seen from below the data
  // the sea of clouds stays below the horizon.
  float seaY = min(u_floorY - 2.5, u_eye.y - 2.0);
  float drop = max(u_eye.y - seaY, 0.5);
  float t = drop / max(-d.y, 1e-3);
  vec2 uv = u_eye.xz + d.xz * t;
  vec4 a = texture(u_tile, uv / 14.0);
  vec4 b = texture(u_tile, uv / 5.5 + 0.31);
  float dens = smoothstep(0.18, 0.70, a.r * 0.75 + b.b * 0.35);
  float lit = mix(a.g, b.g, 0.35);
  float fog = 1.0 - exp(-t / 26.0);
  vec3 col;
  if (u_dark > 0.5) {
    vec3 gap = vec3(0.0016, 0.0024, 0.0052);
    vec3 top = vec3(0.0050, 0.0085, 0.0125) + vec3(0.003, 0.020, 0.011) * lit;
    col = mix(gap, top, dens);
  } else {
    vec3 gap = vec3(0.64, 0.68, 0.84);
    float sunSide = 0.5 + 0.5 * dot(normalize(d.xz + 1e-5), normalize(SUN.xz));
    vec3 top = mix(vec3(0.76, 0.75, 0.86), mix(vec3(1.0, 0.96, 0.94), vec3(1.0, 0.88, 0.76), sunSide), smoothstep(0.2, 0.8, lit));
    col = mix(gap, top, dens);
  }
  return mix(col, haze, clamp(fog, 0.0, 1.0));
}

void main() {
  vec3 ray = viewRay();
  vec3 col;
  float behind = mix(0.35, 1.0, smoothstep(0.55, 1.5, stageMiss(ray)));
  if (u_planar < 0.5) {
    vec3 d = dipped(ray, DIP);
    float pixelAngle = max(length(fwidth(d)), 1e-6);
    vec4 s = texture(u_sky, d);
    vec3 skyColor = sky(d, s, pixelAngle, behind);
    if (d.y >= 0.0) {
      col = skyColor;
    } else {
      vec3 horizonDir = normalize(vec3(d.x, 0.004, d.z));
      vec3 haze = sky(horizonDir, texture(u_sky, horizonDir), pixelAngle, 0.0);
      col = cloudSea(d, haze);
    }
  } else {
    vec3 d = virtualSkyRay(0.30);
    float pixelAngle = max(length(fwidth(d)), 1e-6);
    vec4 s = texture(u_sky, d);
    col = sky(d, s, pixelAngle, behind);
    // A drifting cloud layer on a plane behind the data.
    vec2 near = planarLayer(ray, 3.2) / 8.0;
    vec4 tile = texture(u_tile, near);
    float dens = smoothstep(0.42, 0.95, tile.r) * smoothstep(-1.1, 0.4, v_ndc.y);
    vec3 cloud = u_dark > 0.5
      ? vec3(0.0035, 0.0050, 0.0085) + vec3(0.002, 0.014, 0.008) * tile.g
      : mix(vec3(0.78, 0.77, 0.85), vec3(1.0, 0.94, 0.89), tile.g);
    col = mix(col, cloud, dens * 0.55);
  }
  float v = vignetteRadius();
  col *= 1.0 - (u_dark > 0.5 ? 0.5 : 0.07) * smoothstep(0.3, 1.2, v);
  fragColor = finish(col, u_dark > 0.5 ? 1.0 : 1.4);
}
`,el=`#version 300 es
precision highp float;
layout(location = 0) in vec4 a_seed;   // xyz: -1..1, w: 0..1 (population, size)
uniform mat4 u_mvp;
uniform vec3 u_eye;
uniform vec3 u_stageCenter;
uniform vec3 u_stageExtent;
uniform float u_projScale;     // projection[5]
uniform float u_viewportHeight;
uniform float u_pixelRatio;
uniform float u_time;
uniform float u_planar;
uniform float u_maxPointSize;
uniform vec4 u_ndcTransform;   // pane NDC = raster NDC * xy + zw (see COMMON_VS)
out float v_glow;
out float v_alpha;
out float v_hue;
out float v_blur;
void main() {
  vec3 ext = max(u_stageExtent, vec3(0.25));
  vec3 pos;
  float attendant = step(a_seed.w, 0.28);
  float drift = u_time * (0.010 + 0.012 * fract(a_seed.w * 7.0));
  float boxFade = 1.0;
  if (attendant > 0.5) {
    // Attendants: a loose shell hugging the data cloud.
    vec3 dir = normalize(a_seed.xyz + 1e-4);
    float r = 0.9 + 0.9 * fract(a_seed.w * 13.7);
    pos = u_stageCenter + dir * ext * r * 1.2;
    pos.y -= mod(drift, 0.6) - 0.3;
  } else {
    // Ambient: a box that wraps around the camera, so the snow never ends.
    float box = 12.0;
    vec3 p = a_seed.xyz * box * 0.5;
    p.y -= drift * 3.0;
    vec3 rel = mod(p - u_eye + box * 0.5, box) - box * 0.5;
    pos = u_eye + rel;
    boxFade = 1.0 - smoothstep(0.30, 0.5, max(max(abs(rel.x), abs(rel.y)), abs(rel.z)) / box);
  }
  if (u_planar > 0.5) {
    // Keep planar snow behind the data plane.
    float back = u_stageCenter.z - u_stageExtent.z - 0.15;
    pos.z = min(pos.z, back - 0.05 - 3.0 * fract(a_seed.w * 31.3));
  }
  vec4 clip = u_mvp * vec4(pos, 1.0);
  float worldSize = 0.006 + 0.012 * fract(a_seed.w * 53.1);
  float size = worldSize * u_projScale * u_viewportHeight * 0.5 / max(clip.w, 1e-3);
  float minimum = 1.0 * u_pixelRatio;
  float device = max(size, minimum);
  // Near motes turn into soft bokeh: bigger, blurrier, fainter.
  float blur = smoothstep(1.6, 0.3, clip.w);
  float bokeh = device * (1.0 + 5.0 * blur);
  float drawn = min(bokeh * 2.6, u_maxPointSize);
  gl_PointSize = drawn;
  // Into the target's own clip space (identity on screen).
  gl_Position = vec4((clip.xy - u_ndcTransform.zw * clip.w) / u_ndcTransform.xy, clip.zw);
  // Energy kept roughly constant as a mote grows; dimmed when below 1 px.
  float coverage = clamp(size / minimum, 0.2, 1.0) * (device * device) / (bokeh * bokeh);
  vec3 rel = (pos - u_stageCenter) / (ext * 1.1 + 0.15);
  float spread = length(rel);
  v_glow = exp(-max(spread - 0.8, 0.0) * 2.2);
  float tooNear = smoothstep(0.12, 0.45, clip.w);
  v_alpha = coverage * tooNear * boxFade * (clip.w > 0.0 ? 1.0 : 0.0);
  v_hue = fract(a_seed.w * 97.3);
  v_blur = blur;
}
`,tl=`#version 300 es
precision highp float;
in float v_glow;
in float v_alpha;
in float v_hue;
in float v_blur;
uniform float u_dark;
uniform float u_opacity;
uniform vec3 u_tint0;
uniform vec3 u_tint1;
out vec4 fragColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c) * 6.76;     // sprite is 2.6x the mote
  float sharpness = mix(2.2, 0.55, v_blur);
  float core = exp(-r2 * sharpness);
  float halo = exp(-r2 * 0.35) * 0.25;
  vec3 tint = mix(u_tint0, u_tint1, step(0.5, v_hue));
  tint /= max(dot(tint, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  if (u_dark > 0.5) {
    // Additive light: faint cyan snow that blooms in the data's hues
    // near the cloud.
    vec3 snow = vec3(0.09, 0.20, 0.22);
    vec3 bloom = mix(vec3(0.15, 0.85, 0.85), tint * 0.5, 0.55);
    vec3 col = snow * core * 0.32 + bloom * (core + halo) * v_glow * 0.22;
    fragColor = vec4(sqrt(col) * 0.55 * v_alpha * u_opacity, 1.0);
  } else {
    // Sunlit specks: soft and slightly darker; near the data they catch its hue.
    vec3 speck = mix(vec3(0.42, 0.56, 0.57), sqrt(tint * 0.25), v_glow * 0.6);
    float a = (core * 0.22 + halo * 0.10 * v_glow) * v_alpha * u_opacity;
    fragColor = vec4(speck * a, a);
  }
}
`,Gi=Object.freeze({"bake:nebula":Object.freeze({vs:Pt,fs:Ys}),"bake:abyss":Object.freeze({vs:Pt,fs:js}),"bake:aurora":Object.freeze({vs:Pt,fs:Vs}),"draw:nebula":Object.freeze({vs:Pt,fs:qs}),"draw:atelier":Object.freeze({vs:Pt,fs:Zs}),"draw:abyss":Object.freeze({vs:Pt,fs:Js}),"draw:aurora":Object.freeze({vs:Pt,fs:Qs}),"draw:motes":Object.freeze({vs:el,fs:tl})});var En=9,Do=10,Vt=11,ol=Object.freeze([1,1,0,0]),nl=8,Tn=Symbol("wait"),Ki=131072,rl=1024,il=128,al=16,sl=2e3,Et=512,kn=3200,ll=64,lo=Object.freeze({nebula:{bake:"bake:nebula",draw:"draw:nebula",cube:"byte",tile:!0},atelier:{bake:null,draw:"draw:atelier",cube:null,tile:!1,shadow:!0},abyss:{bake:"bake:abyss",draw:"draw:abyss",cube:"byte",tile:!0,motes:!0},aurora:{bake:"bake:aurora",draw:"draw:aurora",cube:"byte",tile:!0}});function Wo(e){let t=Wo.f32??=new Float32Array(1),o=Wo.u32??=new Uint32Array(t.buffer);t[0]=e;let n=o[0],i=n>>>16&32768,r=(n>>>23&255)-127+15,s=n&8388607;if(r<=0)return r<-10?i:(s=(s|8388608)>>1-r,i|s+4096>>13);if(r>=31)return i|31744;let l=s+4096;return l&8388608?(r+=1,r>=31?i|31744:i|r<<10):i|r<<10|l>>13}a(Wo,"halfFromFloat");var Hi=64;function*Sn(e,t,o,n,i){if(o<1)return;let r=o*2+1;for(let s=0;s<n;s++){for(let l=0;l<t;l++){let f=l*t,c=0;for(let u=-o;u<=o;u++)c+=e[f+Math.min(t-1,Math.max(0,u))];for(let u=0;u<t;u++){i[f+u]=c/r;let d=Math.min(t-1,u+o+1),m=Math.max(0,u-o);c+=e[f+d]-e[f+m]}(l+1)%Hi===0&&(yield)}for(let l=0;l<t;l++){let f=0;for(let c=-o;c<=o;c++)f+=i[Math.min(t-1,Math.max(0,c))*t+l];for(let c=0;c<t;c++){e[c*t+l]=f/r;let u=Math.min(t-1,c+o+1),d=Math.max(0,c-o);f+=i[u*t+l]-i[d*t+l]}(l+1)%Hi===0&&(yield)}}}a(Sn,"boxBlur");var Uo=Object.freeze({sharp:Object.freeze({share:.035,least:1,cast:!0}),soft:Object.freeze({share:.11,least:2,cast:!0}),occlusion:Object.freeze({share:.16,least:3,cast:!1})}),qt=3,$n=a((e,t)=>Math.max(e.least,Math.round(t*e.share)),"shadowBlurRadius");function Yi({extent:e,reach:t,size:o}){let n=(.5-$t)*o,i=0;for(let r of Object.values(Uo))for(let s of[0,1]){let l=e[s]+(r.cast?t[s]:0),f=Math.min((n-1-qt*r.least)/l,(n-1-qt*.5)/(l+qt*r.share));i=Math.max(i,o/(2*f))}return i}a(Yi,"shadowWindowHalf");function cl(e){if(!(e instanceof Uint8Array))return 0;let t=new Uint32Array(e.buffer,e.byteOffset,e.byteLength>>>2),o=2166136261^e.length;for(let n=0;n<t.length;n++)o=Math.imul(o^t[n],16777619);for(let n=t.length*4;n<e.length;n++)o=Math.imul(o^e[n],16777619);return o>>>0}a(cl,"visibilitySignature");function ji(e,{invalidate:t,requestFrame:o,prefersReducedMotion:n,readViewSource:i,onBakeFailed:r=a(()=>{},"onBakeFailed")}){let s=a(()=>performance.now(),"now"),l=Yn(e),f=er(e),c=a(h=>tr(f,h,ll),"moteCap"),u=!1,d=null,m=0,x=1,w=!1,y=null,b=0,g=0,E=!1,k=0,_=new Map,T=new Map,S=new Map,N=[],B=[],$=null,R=null,I={slices:0,maxSliceMs:0,totalMs:0};function le(){$!==null||u||(typeof requestIdleCallback=="function"?(R="idle",$=requestIdleCallback(ie,{timeout:120})):(R="timeout",$=setTimeout(ie,4)))}a(le,"scheduleSlice");function he(){$!==null&&(R==="idle"?cancelIdleCallback($):clearTimeout($),$=null)}a(he,"cancelSlice");function ie(){if($=null,u||N.length===0)return;let h=s(),p=!1;for(;N.length>0;){let M=N[0],P=s(),z;try{z=M.iterator.next()}catch(Re){N[0]===M&&N.shift(),console.error(`[backdrop-looks] ${M.name} failed:`,Re);continue}let fe=s()-P;if(M.cpuMs+=fe,M.units+=1,fe>M.maxUnitMs&&(M.maxUnitMs=fe,M.maxUnitStage=M.stage),!z.done&&z.value===Tn){p=!0;break}if(z.done&&(N.shift(),M.doneAt=s(),B.push({name:M.name,units:M.units,cpuMs:+M.cpuMs.toFixed(2),maxUnitMs:+M.maxUnitMs.toFixed(2),maxUnitStage:M.maxUnitStage,wallMs:+(M.doneAt-M.startedAt).toFixed(1)}),B.length>40&&B.shift()),s()-h>=nl)break}let v=s()-h;I.slices+=1,I.totalMs+=v,I.maxSliceMs=Math.max(I.maxSliceMs,v),N.length>0&&(p?(R="timeout",$=setTimeout(ie,1)):le())}a(ie,"runSlice");function Y(h,p,v=!1){let M={name:h,iterator:null,cpuMs:0,units:0,maxUnitMs:0,maxUnitStage:null,stage:"start",startedAt:s(),doneAt:null,cancelled:!1,fence:null};return M.iterator=p(M),v?N.unshift(M):N.push(M),le(),M}a(Y,"enqueue");function G(h){if(h==null)return;h.cancelled=!0,Mo(e,h.fence),h.fence=null;let p=N.indexOf(h);p>=0&&N.splice(p,1)}a(G,"cancelJob");let F=e.createVertexArray(),X=e.createBuffer();e.bindVertexArray(F),e.bindBuffer(e.ARRAY_BUFFER,X),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);function ae(){let h=new Float32Array(kn*4),p=1234567,v=a(()=>(p=Math.imul(p^p>>>15,2246822507)^Math.imul(p^p>>>13,3266489909),p^=p>>>16,(p>>>0)/4294967296),"random");for(let z=0;z<kn;z++)h[z*4]=v()*2-1,h[z*4+1]=v()*2-1,h[z*4+2]=v()*2-1,h[z*4+3]=v();let M=e.createVertexArray(),P=e.createBuffer();return e.bindVertexArray(M),e.bindBuffer(e.ARRAY_BUFFER,P),e.bufferData(e.ARRAY_BUFFER,h,e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,4,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null),k+=h.byteLength,{vao:M,buffer:P,bytes:h.byteLength}}a(ae,"createMotes");function ge(h){h.motes!==null&&(e.deleteVertexArray(h.motes.vao),e.deleteBuffer(h.motes.buffer),k-=h.motes.bytes,h.motes=null)}a(ge,"releaseMotes");let V=Wn(e);function ne(){return{framebuffer:e.getParameter(e.DRAW_FRAMEBUFFER_BINDING),viewport:V.viewport,program:e.getParameter(e.CURRENT_PROGRAM),vao:e.getParameter(e.VERTEX_ARRAY_BINDING),blend:V.isEnabled(e.BLEND),depth:V.isEnabled(e.DEPTH_TEST),scissor:V.isEnabled(e.SCISSOR_TEST),scissorBox:V.scissorBox,cull:V.isEnabled(e.CULL_FACE),activeTexture:V.activeTexture}}a(ne,"saveState");function Z(h){e.bindFramebuffer(e.DRAW_FRAMEBUFFER,h.framebuffer),e.viewport(h.viewport[0],h.viewport[1],h.viewport[2],h.viewport[3]),e.useProgram(h.program),e.bindVertexArray(h.vao),(h.blend?e.enable:e.disable).call(e,e.BLEND),(h.depth?e.enable:e.disable).call(e,e.DEPTH_TEST),(h.scissor?e.enable:e.disable).call(e,e.SCISSOR_TEST),e.scissor(h.scissorBox[0],h.scissorBox[1],h.scissorBox[2],h.scissorBox[3]),(h.cull?e.enable:e.disable).call(e,e.CULL_FACE),e.activeTexture(h.activeTexture)}a(Z,"restoreState");function ke(h){let p=_.get(h);if(p&&!p.failed)return p;p&&Se(p);let v=Gi[h],M=e.createShader(e.VERTEX_SHADER);e.shaderSource(M,v.vs),e.compileShader(M);let P=e.createShader(e.FRAGMENT_SHADER);e.shaderSource(P,v.fs),e.compileShader(P);let z=e.createProgram();return e.attachShader(z,M),e.attachShader(z,P),e.bindAttribLocation(z,0,h==="draw:motes"?"a_seed":"a_corner"),jn(e,z),p={key:h,program:z,vs:M,fs:P,ready:!1,failed:!1,uniforms:new Map,startedAt:s(),readyAt:0},_.set(h,p),p}a(ke,"startProgram");function Se(h){Zn(e,h.program),e.deleteShader(h.vs),e.deleteShader(h.fs)}a(Se,"deleteProgram");function W(h){if(h.ready||h.failed)return!0;if(!Vn(e,h.program))return!1;if(!qn(e,h.program))return h.failed=!0,console.error(`[backdrop-looks] ${h.key} failed to link:`,e.getProgramInfoLog(h.program),e.getShaderInfoLog(h.vs),e.getShaderInfoLog(h.fs)),!0;let p=e.getProgramParameter(h.program,e.ACTIVE_UNIFORMS);for(let v=0;v<p;v++){let M=e.getActiveUniform(h.program,v),P=M.name.replace(/\[0\]$/,"");h.uniforms.set(P,e.getUniformLocation(h.program,M.name))}return h.ready=!0,h.readyAt=s(),!0}a(W,"pollProgram");function*C(h){let p=h.map(ke);for(;!p.every(W);)yield Tn;return p}a(C,"awaitPrograms");function O(h,p){let v=e.createTexture();return e.activeTexture(e.TEXTURE0+p),e.bindTexture(h,v),v}a(O,"createTexture");function D(h){let p=T.get(h);return p||(p={family:h,cube:null,cubeSize:0,candidateCube:null,tile:null,ready:!1,job:null,framebuffer:null,motes:null,stats:null},T.set(h,p)),p}a(D,"familyState");function*A(h,p,v){let M=p;for(v.stage="band-wait",v.fence=h;;){let P=Qn(e,h),z=s();if(P)return Mo(e,h),v.fence=null,v.stage="bands",M-p+(z-M)/2;M=z,yield Tn}}a(A,"awaitFence");function*U(h,p,v,M,P,z,fe,Re){for(let L=0;L<P;L+=z){if(fe.cancelled)return!1;let Pe=Math.min(z,P-L),Ke=s(),Xe=ne();e.bindFramebuffer(e.DRAW_FRAMEBUFFER,h.framebuffer),v>=0?e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+v,M,0):e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,M,0),e.viewport(0,0,P,P),e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.disable(e.CULL_FACE),e.enable(e.SCISSOR_TEST),e.scissor(0,L,P,Pe),e.useProgram(p.program),e.uniform1i(p.uniforms.get("u_face"),v),e.uniform1f(p.uniforms.get("u_size"),P),e.bindVertexArray(F),e.drawArrays(e.TRIANGLES,0,3),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,null,0),v<0&&L+Pe>=P&&(e.activeTexture(e.TEXTURE0+Do),e.bindTexture(e.TEXTURE_2D,M),e.generateMipmap(e.TEXTURE_2D));let Ie=Jn(e);Z(Xe),Re.issueMs+=s()-Ke;let nt=yield*A(Ie,Ke,fe);Re.gpuMs+=nt,Re.maxBandMs=Math.max(Re.maxBandMs,nt),Q.get(Re).push(nt/(P*Pe)),Re.texels+=P*Pe,Re.bands+=1}return!0}a(U,"bakeTarget");let Q=new WeakMap;function ue(h){let p=Q.get(h).slice().sort((M,P)=>M-P),v=p.length>>1;return p.length%2===1?p[v]:(p[v-1]+p[v])/2}a(ue,"texelRateOf");function ce(h,p){let v=p===null?Ki:Math.min(Ki,al/p);return Math.max(1,Math.min(h,Math.floor(v/h)))}a(ce,"rowsPerBandFor");function ee(h){let p=O(e.TEXTURE_CUBE_MAP,En);return e.texStorage2D(e.TEXTURE_CUBE_MAP,1,e.RGBA8,h,h),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),p}a(ee,"createCube");function*de(h,p){let v=lo[h],M=D(h),P={family:h,startedAt:p.startedAt,programsReadyMs:0,levels:[],cubeSize:0,texelRateMs:null,readyMs:0,wallMs:0,cpuMs:0,bytes:0};M.stats=P;let z=[v.draw];v.bake&&z.push(v.bake),v.motes&&z.push("draw:motes"),p.stage="compile";let fe=yield*C(z);p.stage="allocate",P.programsReadyMs=s()-p.startedAt;let Re=fe.filter(L=>L.failed);if(Re.length>0)throw new Xn("backdrop-look-program",`The background look's ${Re.map(L=>L.key).join(", ")} did not link.`);if(v.motes&&(M.motes??=ae(),P.motesBytes=M.motes.bytes),v.bake){let L=_.get(v.bake),Pe=Math.round(Et*Et*4*4/3),Ke=a(Ue=>{let Tt={size:Ue,bands:0,gpuMs:0,maxBandMs:0,issueMs:0,texels:0,wallMs:0};return Q.set(Tt,[]),Tt},"newLevel"),Xe=null;M.framebuffer??=e.createFramebuffer();let Ie=il,nt=ne(),qe=ee(Ie);M.candidateCube=qe,Z(nt),yield,p.stage="bands";let Le=Ke(Ie),ft=s();for(let Ue=0;Ue<6;Ue++)if(!(yield*U(M,L,Ue,qe,Ie,ce(Ie,Xe),p,Le)))return;Le.wallMs=s()-ft,P.levels.push(Le),Xe=ue(Le),P.texelRateMs=Xe,M.cube=qe,M.candidateCube=null,M.cubeSize=Ie,P.cubeSize=Ie,P.bytes=Ie*Ie*6*4+Pe,k+=P.bytes;let st=ne();M.tile=O(e.TEXTURE_2D,Do),e.texStorage2D(e.TEXTURE_2D,Math.log2(Et)+1,e.RGBA8,Et,Et),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT),Z(st),yield;let rt=Ke(Et),oe=s();if(!(yield*U(M,L,-1,M.tile,Et,ce(Et,Xe),p,rt)))return;for(rt.wallMs=s()-oe,P.tile=rt,P.readyMs=s()-p.startedAt,M.ready=!0,x+=1,t(),Fe();Ie<rl;){let Ue=Ie*2;if(Xe*Ue*Ue*6>sl)break;let kt=ne();qe=ee(Ue),Z(kt),M.candidateCube=qe,yield,Le=Ke(Ue);let ut=s(),zt=!0;for(let Ot=0;Ot<6&&zt;Ot++)zt=yield*U(M,L,Ot,qe,Ue,ce(Ue,Xe),p,Le);if(!zt)return;Le.wallMs=s()-ut,P.levels.push(Le),Xe=ue(Le),P.texelRateMs=Xe,tt(e,M.cube),M.cube=qe,M.candidateCube=null,k+=Ue*Ue*6*4-Ie*Ie*6*4,P.bytes+=Ue*Ue*6*4-Ie*Ie*6*4,Ie=Ue,M.cubeSize=Ie,P.cubeSize=Ie,x+=1,t()}P.wallMs=s()-p.startedAt,P.cpuMs=p.cpuMs,M.job=null;return}P.wallMs=s()-p.startedAt,P.cpuMs=p.cpuMs,M.ready=!0,M.job=null,x+=1,t(),Fe()}a(de,"bakeFamily");function Ee(h){let p=D(h);return p.ready||p.job!==null||(p.job=Y(`bake ${h}`,function*(v){try{yield*de(h,v)}catch(M){throw Ce(p,M),M}},!0)),p}a(Ee,"ensureFamily");function Ce(h,p){if(h.ready){h.job=null,q(h);return}me(h),Me.size===0&&r(p);for(let v of Me)v.reject(p);Me.clear()}a(Ce,"bakeFailed");function q(h){h.candidateCube&&tt(e,h.candidateCube),h.candidateCube=null}a(q,"releaseCandidate");function me(h){G(h.job),h.job=null,(h.cube||h.tile)&&(k-=h.stats?.bytes??0),h.cube&&tt(e,h.cube),q(h),h.tile&&tt(e,h.tile),h.framebuffer&&e.deleteFramebuffer(h.framebuffer),ge(h),h.cube=null,h.cubeSize=0,h.tile=null,h.framebuffer=null,h.ready=!1}a(me,"releaseFamily");function pe(h){for(let[p,v]of T)p!==h&&me(v);(h===null||!lo[h].shadow)&&ea()}a(pe,"evictFamiliesExcept");let Me=new Set;function Fe(){for(let h of[...Me])h.check()&&(Me.delete(h),h.resolve())}a(Fe,"notifyReady");function Ae(h){let p=S.get(h);return p||(p={generation:-1,tints:null,tintLook:null,tintJob:null,shadowKey:null,checkedKey:null,shadowJob:null,shadowTexture:null,shadowSpare:null,shadowPacked:null,shadowWindow:[0,0,1],shadowStats:null},S.set(h,p)),p}a(Ae,"paneState");function ve(h){return h.defaultTints.map(p=>tn(p,.85))}a(ve,"lookTintsLinear");function*Te(h,p,v,M){let P=Ae(h),z=ve(v);if(p!==null&&p.colors instanceof Uint8Array&&p.colors.length>0){let fe=br(p.colors,p.visibility,3,65536);if(yield,M.cancelled)return;if(fe.colors.length>0){let Re=v.tone==="dark"?.8:.6;z=[0,1,2].map(L=>tn(fe.colors[Math.min(L,fe.colors.length-1)],Re))}}P.tints=z,P.tintLook=v.id,P.tintJob=null,Fe(),x+=1,t()}a(Te,"computeTints");function Be(h,p){return h.tints===null||h.tintLook!==p.id?null:h.tints}a(Be,"currentTints");function*De(h,p,v,M,P,z){let fe=Ae(h),Re=s(),L=oo;z.stage="shadow-allocate";let Pe=new Float32Array(L*L),Ke=new Float32Array(L*L),Xe=new Float32Array(L*L),Ie=new Float32Array(L*L),{positions:nt,dimension:qe,visibility:Le}=p,ft=Math.floor(nt.length/qe),st,rt,oe,Ze,Ue,Tt=0,kt=M?Math.max(v.extentZ*2+no,no):Math.max(v.extentY*2+.12,.12);if(M){let be=[-.45,.55,.7];Ze=-be[0]/be[2],Ue=-be[1]/be[2],Tt=v.stageZ-v.extentZ-no,st=v.stageX,rt=v.centerY,oe=Yi({extent:[v.extentX,v.extentY],reach:[Math.abs(Ze)*kt,Math.abs(Ue)*kt],size:L})}else Ze=-Ut[0]/Ut[1],Ue=-Ut[2]/Ut[1],st=v.stageX,rt=v.stageZ,oe=Yi({extent:[v.extentX,v.extentZ],reach:[Math.abs(Ze)*kt,Math.abs(Ue)*kt],size:L});let ut=L/(2*oe),zt=st-oe,Ot=rt-oe,uo=Math.max(1,Math.floor(ft/2e6)),Cn=4e4,Fn=0;z.stage="shadow-splat";for(let be=0;be<ft;be+=Cn*uo){let et=Math.min(ft,be+Cn*uo);for(let Ye=be;Ye<et;Ye+=uo){let mt=Le===null||Le[Ye]!==0?1:0;if(mt<=0)continue;let Bt=Ye*qe,je=nt[Bt],Jt=qe>1?nt[Bt+1]:0,Pn=qe>2?nt[Bt+2]:0,In,zn,Qt,po,xo;M?(Qt=Pn-Tt,po=je,xo=Jt):(Qt=Jt-v.floorY,po=je,xo=Pn),In=po+Ze*Qt,zn=xo+Ue*Qt,Fn+=mt;let Ko=Math.min(1,Math.max(0,Qt/kt)),yo=(In-zt)*ut-.5,go=(zn-Ot)*ut-.5,pt=Math.floor(yo),xt=Math.floor(go);if(pt>=0&&xt>=0&&pt<L-1&&xt<L-1){let vo=yo-pt,bo=go-xt,yt=xt*L+pt,wo=mt*(1-Ko),_o=mt*Ko,On=(1-vo)*(1-bo),Bn=vo*(1-bo),Dn=(1-vo)*bo,Un=vo*bo;Pe[yt]+=wo*On,Pe[yt+1]+=wo*Bn,Pe[yt+L]+=wo*Dn,Pe[yt+L+1]+=wo*Un,Ke[yt]+=_o*On,Ke[yt+1]+=_o*Bn,Ke[yt+L]+=_o*Dn,Ke[yt+L+1]+=_o*Un}yo=(po-zt)*ut,go=(xo-Ot)*ut,pt=yo|0,xt=go|0,pt>=0&&xt>=0&&pt<L&&xt<L&&(Xe[xt*L+pt]+=mt*Math.exp(-Ko*2.2))}if(yield,z.cancelled)return}if(z.stage="shadow-blur",yield*Sn(Pe,L,$n(Uo.sharp,ut),qt,Ie),z.cancelled||(yield*Sn(Ke,L,$n(Uo.soft,ut),qt,Ie),z.cancelled)||(yield*Sn(Xe,L,$n(Uo.occlusion,ut),qt,Ie),z.cancelled))return;let Nn=a(be=>{let et=0;for(let je=0;je<be.length;je++)be[je]>et&&(et=be[je]);if(!(et>0))return 1;let Ye=new Uint32Array(1024),mt=0;for(let je=0;je<be.length;je++){let Jt=be[je];Jt>0&&(Ye[Math.min(1023,Math.floor(Jt/et*1024))]+=1,mt+=1)}let Bt=mt*.97;for(let je=0;je<1024;je++)if(Bt-=Ye[je],Bt<=0)return(je+1)/1024*et;return et},"percentile");for(let be=0;be<Pe.length;be++)Pe[be]+=Ke[be]*.8;z.stage="shadow-normalise";let aa=Nn(Pe);yield;let sa=Nn(Xe);yield;let ho=new Uint16Array(L*L*2),mo=64;z.stage="shadow-pack";for(let be=0;be<L;be+=mo){let et=Math.min(L,be+mo)*L;for(let Ye=be*L;Ye<et;Ye++)ho[Ye*2]=Wo(1-Math.exp(-1.4*Pe[Ye]/aa)),ho[Ye*2+1]=Wo(1-Math.exp(-1.2*Xe[Ye]/sa));if(yield,z.cancelled)return}if(z.cancelled)return;z.stage="shadow-upload";let Zt=fe.shadowSpare;if(Zt===null){let be=ne();Zt=O(e.TEXTURE_2D,Vt),e.texStorage2D(e.TEXTURE_2D,1,e.RG16F,L,L),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),Z(be),k+=L*L*4,fe.shadowSpare=Zt,yield}for(let be=0;be<L;be+=mo){if(z.cancelled)return;let et=Math.min(mo,L-be),Ye=ne();e.activeTexture(e.TEXTURE0+Vt),e.bindTexture(e.TEXTURE_2D,Zt),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texSubImage2D(e.TEXTURE_2D,0,0,be,L,et,e.RG,e.HALF_FLOAT,ho.subarray(be*L*2,(be+et)*L*2)),Z(Ye),yield}z.cancelled||(fe.shadowSpare=fe.shadowTexture,fe.shadowTexture=Zt,fe.shadowWindow=[st,rt,oe],fe.shadowPacked=ho,fe.shadowKey=P,Fe(),fe.shadowJob=null,fe.shadowStats={points:ft,visible:Math.round(Fn),stride:uo,wallMs:s()-Re,cpuMs:z.cpuMs},x+=1,t())}a(De,"bakeShadow");function We(h,p,v,M){let P=Ae(h),z=i(h),fe=z===null?0:z.generation;if((fe!==P.generation||P.tintLook!==p.id)&&P.tintJob===null&&(P.generation=fe,P.tintJob=Y(`tints ${h}`,Re=>Te(h,z,p,Re))),lo[p.program].shadow&&z!==null&&z.positions.length>0){P.positionsRef!==z.positions&&(P.positionsRef=z.positions,P.positionsEpoch=(P.positionsEpoch??0)+1);let Re=[P.positionsEpoch,z.positions.length,z.dimension,M?1:0,v.floorY.toFixed(5),v.stageX.toFixed(5),v.stageZ.toFixed(5)].join("|"),L=`${Re}|${fe}`;if(L!==P.checkedKey){P.checkedKey=L,G(P.shadowJob);let Pe={...v};P.shadowJob=Y(`shadow ${h}`,function*(Ke){Ke.stage="shadow-signature";let Xe=`${Re}|${cl(z.visibility)}`;if(yield,!Ke.cancelled){if(Xe===P.shadowKey){P.shadowJob=null;return}yield*De(h,z,Pe,M,Xe,Ke)}})}}return P}a(We,"syncPane");function Ne(){return w&&d!==null&&!n()&&(typeof document>"u"||document.visibilityState!=="hidden")&&(d==="nebula"||d==="aurora-dark"||d.startsWith("abyss"))}a(Ne,"ambientWanted");function Ge(){if(y=null,!Ne())return;let h=s();b+=Math.min(.1,(h-g)/1e3),g=h,x+=1,E=!0,o(),y=setTimeout(Ge,1e3/en)}a(Ge,"tickAmbient");function K(){Ne()?y===null&&(g=s(),y=setTimeout(Ge,1e3/en)):y!==null&&(clearTimeout(y),y=null)}a(K,"syncAmbient");let H=a(()=>K(),"onVisibility");typeof document<"u"&&document.addEventListener("visibilitychange",H);let se=wr(a(()=>{K(),n()&&m<1&&te()&&(m=1,x+=1,t())},"onReducedMotion"));function j(h){let p=h===null?null:h;if(p!==null&&!To(p))throw new TypeError(`Unknown backdrop look "${h}".`);if(p===d)return;let v=d===null?null:bt[d].program;if(d=p,x+=1,p!==null){let M=bt[p].program;pe(M),m=Ee(M).ready&&v===M?1:0}else pe(null),m=0;K()}a(j,"setLook");function te(){if(d===null)return!1;let h=T.get(bt[d].program);return h!==void 0&&h.ready}a(te,"isLookReady");function xe(h){E=!1,d!==null&&te()&&m<1&&(m=n()?1:Math.min(1,m+h/vr),x+=1)}a(xe,"advance");function $e(){return d===null?null:te()&&m<1?"backdrop-fade":null}a($e,"frameCause");function He(){return E&&y!==null?"backdrop-motion":null}a(He,"motionCause");function we(h,p,v){let M=h.uniforms.get(p);M!==void 0&&e.uniform3f(M,v[0],v[1],v[2])}a(we,"setUniform3");function Oe(h,p,v){let M=h.uniforms.get(p);M!==void 0&&e.uniform1f(M,v)}a(Oe,"setUniform1");function It(h,p,v){let M=h.uniforms.get(p);M!==void 0&&e.uniform4f(M,v[0],v[1],v[2],v[3])}a(It,"setUniform4");let ct=null,Xo=null,fo=0;function Zi(){ct!==null&&tt(e,ct),k-=fo,ct=null,Xo=null,fo=0}a(Zi,"releaseFrozenShadow");function Ji(h){return h===null?{texture:null,window:[0,0,1],ready:!1}:(Xo!==h.packed&&(ct===null?(ct=O(e.TEXTURE_2D,Vt),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)):(e.activeTexture(e.TEXTURE0+Vt),e.bindTexture(e.TEXTURE_2D,ct)),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texImage2D(e.TEXTURE_2D,0,e.RG16F,h.size,h.size,0,e.RG,e.HALF_FLOAT,h.packed),Xo=h.packed,k+=h.size*h.size*4-fo,fo=h.size*h.size*4),{texture:ct,window:h.window,ready:!0})}a(Ji,"frozenShadow");let dt=[[0,0,0],[0,0,0],[0,0,0]];function Qi(h){if(u||d===null)return!1;let p=bt[d],v=p.program,M=T.get(v),P=lo[v],z=h.frozen??null,fe=z===null?We(h.viewId,p,h.geometry,h.planar===1):null,Re=z===null?m:1;if(!M||!M.ready||Re<=0)return!1;let L=_.get(P.draw);if(!L||!L.ready)return!1;let Pe=h.ndcTransform??ol,Ke=z===null?b:z.time,Xe=z!==null?z.tints:Be(fe,p)??ve(p);for(let oe=0;oe<3;oe++)dt[oe][0]=Xe[oe][0],dt[oe][1]=Xe[oe][1],dt[oe][2]=Xe[oe][2];let Ie=V.isEnabled(e.BLEND),nt=V.isEnabled(e.DEPTH_TEST),qe=V.activeTexture,Le=h.geometry;e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.depthMask(!1),e.useProgram(L.program),e.uniformMatrix4fv(L.uniforms.get("u_invMvp"),!1,h.invMvp),e.uniform3f(L.uniforms.get("u_eye"),h.eye[0],h.eye[1],h.eye[2]),Oe(L,"u_pixelRatio",h.pixelRatio);let ft=L.uniforms.get("u_viewport");ft!==void 0&&e.uniform2f(ft,h.viewportWidth,h.viewportHeight),Oe(L,"u_glowCenterX",h.glowCenterX),Oe(L,"u_opacity",Re),It(L,"u_ndcTransform",Pe);let st=p.surface;if(we(L,"u_surface",[st[0]/255,st[1]/255,st[2]/255]),Oe(L,"u_planar",h.planar),we(L,"u_stageCenter",[Le.stageX,Le.centerY,Le.stageZ]),we(L,"u_stageExtent",[Le.extentX,Le.extentY,Le.extentZ]),Oe(L,"u_floorY",Le.floorY),Oe(L,"u_time",Ke),Oe(L,"u_ambient",z===null?y!==null?1:0:z.ambient),Oe(L,"u_dark",p.tone==="dark"?1:0),we(L,"u_tint0",dt[0]),we(L,"u_tint1",dt[1]),we(L,"u_tint2",dt[2]),M.cube){e.activeTexture(e.TEXTURE0+En),e.bindTexture(e.TEXTURE_CUBE_MAP,M.cube);let oe=L.uniforms.get("u_sky");oe!==void 0&&e.uniform1i(oe,En)}if(M.tile){e.activeTexture(e.TEXTURE0+Do),e.bindTexture(e.TEXTURE_2D,M.tile);let oe=L.uniforms.get("u_tile");oe!==void 0&&e.uniform1i(oe,Do)}if(P.shadow){let oe=z===null?{texture:fe.shadowTexture,window:fe.shadowWindow,ready:fe.shadowTexture!==null&&fe.shadowKey!==null}:Ji(z.shadow);e.activeTexture(e.TEXTURE0+Vt),e.bindTexture(e.TEXTURE_2D,oe.texture);let Ze=L.uniforms.get("u_shadow");Ze!==void 0&&e.uniform1i(Ze,Vt),we(L,"u_shadowWindow",oe.window),Oe(L,"u_shadowReady",oe.ready?1:0),we(L,"u_keyLight",Ut),Oe(L,"u_paperGap",no)}e.bindVertexArray(F),e.drawArrays(e.TRIANGLES,0,3);let rt=null;if(P.motes&&M.motes!==null){let oe=_.get("draw:motes");if(oe&&oe.ready){let Ze=V.blendFunc;rt=[Ze.srcRgb,Ze.dstRgb,Ze.srcAlpha,Ze.dstAlpha],e.useProgram(oe.program),e.enable(e.BLEND),p.tone==="dark"?e.blendFuncSeparate(e.ONE,e.ONE,e.ZERO,e.ONE):e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE),e.uniformMatrix4fv(oe.uniforms.get("u_mvp"),!1,h.mvp),we(oe,"u_eye",h.eye),we(oe,"u_stageCenter",[Le.stageX,Le.centerY,Le.stageZ]),we(oe,"u_stageExtent",[Le.extentX,Le.extentY,Le.extentZ]),Oe(oe,"u_projScale",h.projection[5]),Oe(oe,"u_viewportHeight",h.viewportHeight),Oe(oe,"u_pixelRatio",h.pixelRatio),Oe(oe,"u_time",Ke),It(oe,"u_ndcTransform",Pe),Oe(oe,"u_planar",h.planar),Oe(oe,"u_dark",p.tone==="dark"?1:0),Oe(oe,"u_opacity",Re),Oe(oe,"u_maxPointSize",c(h.pixelRatio)),we(oe,"u_tint0",dt[0]),we(oe,"u_tint1",dt[1]),e.bindVertexArray(M.motes.vao),e.drawArrays(e.POINTS,0,kn)}}return e.bindVertexArray(null),e.depthMask(!0),(Ie?e.enable:e.disable).call(e,e.BLEND),rt!==null&&e.blendFuncSeparate(...rt),(nt?e.enable:e.disable).call(e,e.DEPTH_TEST),e.activeTexture(qe),!0}a(Qi,"draw");function Rn(h,p){G(p.shadowJob),p.shadowJob=null;for(let v of[p.shadowTexture,p.shadowSpare])v!==null&&(tt(e,v),k-=oo*oo*4);p.shadowTexture=null,p.shadowSpare=null,p.shadowPacked=null,p.shadowKey=null,p.checkedKey=null,p.positionsRef=null,p.shadowStats=null,Go.delete(h)}a(Rn,"releaseShadow");function ea(){for(let[h,p]of S)Rn(h,p);Zi()}a(ea,"releaseShadows");function ta(h){let p=S.get(h);p&&(G(p.tintJob),Rn(h,p),S.delete(h))}a(ta,"forgetView");function Ln(h){if(u)return;u=!0,he();let p=N.splice(0);y!==null&&clearTimeout(y),y=null,typeof document<"u"&&document.removeEventListener("visibilitychange",H),se();for(let v of Me)v.reject(new Error("Backdrop look renderer disposed."));if(Me.clear(),!!h){for(let v of p)Mo(e,v.fence);for(let v of _.values())Se(v);for(let v of T.values())v.cube&&tt(e,v.cube),v.candidateCube&&tt(e,v.candidateCube),v.tile&&tt(e,v.tile),v.framebuffer&&e.deleteFramebuffer(v.framebuffer),ge(v);for(let v of S.values())v.shadowTexture&&tt(e,v.shadowTexture),v.shadowSpare&&tt(e,v.shadowSpare);ct&&tt(e,ct),e.deleteVertexArray(F),e.deleteBuffer(X)}}a(Ln,"teardown");function oa(){let h={};for(let[v,M]of T)h[v]={ready:M.ready,...M.stats??{}};let p={};for(let[v,M]of S)p[v]=M.shadowStats;return{activeId:d,opacity:m,version:x,textureBytes:k,jobsQueued:N.length,jobHistory:B.slice(),slices:{...I},families:h,shadows:p,ambient:y!==null,parallelCompile:l,programs:[..._.values()].map(v=>({key:v.key,ready:v.ready,failed:v.failed,compileMs:v.readyAt?v.readyAt-v.startedAt:null}))}}a(oa,"getDiagnostics");function na(h){if(d===null)return null;let p=bt[d],v=S.get(h)??null,M=(v&&Be(v,p))??null,P=p.program==="atelier"?v?.shadowPacked??null:null,z=y!==null?1:0,fe=Go.get(h);if(fe!==void 0&&fe.id===d&&fe.tintsRef===M&&fe.packed===P&&fe.state.time===b&&fe.state.ambient===z)return fe.state;let Re=M??ve(p),L=Object.freeze({id:d,tints:Object.freeze(Re.map(Pe=>Object.freeze([Pe[0],Pe[1],Pe[2]]))),time:b,ambient:z,shadow:P===null?null:Object.freeze({packed:P,window:Object.freeze([...v.shadowWindow]),size:oo})});return Go.set(h,{id:d,tintsRef:M,packed:P,state:L}),L}a(na,"getExportState");let Go=new Map;function ra(){let h=a(()=>te(),"check");return h()?Promise.resolve():(d!==null&&Ee(bt[d].program),new Promise((p,v)=>Me.add({check:h,resolve:p,reject:v})))}a(ra,"whenReady");function ia(h,p){return lo[bt[h].program].motes?f===null?1:Math.max(1,f/c(p)):1/0}return a(ia,"spriteScaleLimit"),{setLook:j,spriteScaleLimit:ia,advance:xe,getExportState:na,whenReady:ra,frameCause:$e,motionCause:He,draw:Qi,forgetView:ta,dispose:a(()=>Ln(!0),"dispose"),abandon:a(()=>Ln(!1),"abandon"),isActive:a(()=>d!==null,"isActive"),setAmbientMotion(h){w=h===!0,K()},getDiagnostics:oa}}a(ji,"createBackdropLookRenderer");var co=null,Vi=Promise.resolve();function fl(){if(co!==null&&!co.gl.isContextLost())return co;if(typeof document>"u")throw new Error("Figure export needs a document to draw the background look.");let e=document.createElement("canvas");e.width=1,e.height=1;let t=e.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,preserveDrawingBuffer:!0});if(!t)throw new Error("Figure export needs WebGL2 to draw the background look.");let o=ji(t,{invalidate:a(()=>{},"invalidate"),prefersReducedMotion:a(()=>!0,"prefersReducedMotion"),readViewSource:a(()=>null,"readViewSource")});return co={canvas:e,gl:t,renderer:o},co}a(fl,"getSharedContext");function ul(e){let t=new Float32Array(16),o=e[0],n=e[1],i=e[2],r=e[3],s=e[4],l=e[5],f=e[6],c=e[7],u=e[8],d=e[9],m=e[10],x=e[11],w=e[12],y=e[13],b=e[14],g=e[15],E=o*l-n*s,k=o*f-i*s,_=o*c-r*s,T=n*f-i*l,S=n*c-r*l,N=i*c-r*f,B=u*y-d*w,$=u*b-m*w,R=u*g-x*w,I=d*b-m*y,le=d*g-x*y,he=m*g-x*b,ie=E*he-k*le+_*I+T*R-S*$+N*B;if(!Number.isFinite(ie)||Math.abs(ie)<1e-30)return null;let Y=1/ie;return t[0]=(l*he-f*le+c*I)*Y,t[1]=(i*le-n*he-r*I)*Y,t[2]=(y*N-b*S+g*T)*Y,t[3]=(m*S-d*N-x*T)*Y,t[4]=(f*R-s*he-c*$)*Y,t[5]=(o*he-i*R+r*$)*Y,t[6]=(b*_-w*N-g*k)*Y,t[7]=(u*N-m*_+x*k)*Y,t[8]=(s*le-l*R+c*B)*Y,t[9]=(n*R-o*le-r*B)*Y,t[10]=(w*S-y*_+g*E)*Y,t[11]=(d*_-u*S-x*E)*Y,t[12]=(l*$-s*I-f*B)*Y,t[13]=(o*I-n*$+i*B)*Y,t[14]=(y*k-w*T-b*E)*Y,t[15]=(u*T-d*k+m*E)*Y,t}a(ul,"invert4");function qi(e){let t=Vi.then(()=>hl(e));return Vi=t.then(()=>{},()=>{}),Yo(t,e.signal)}a(qi,"renderBackdropLookRaster");async function hl({renderState:e,width:t,height:o,ndcTransform:n,pixelScale:i,signal:r=null}){let s=e?.backdrop?.look??null;if(s===null||!To(s.id))throw new TypeError("Figure export render state names no background look.");if(!(Number.isInteger(t)&&t>0&&Number.isInteger(o)&&o>0))throw new TypeError("Figure export background-look raster needs a positive integer size.");Ho(r);let{canvas:l,gl:f,renderer:c}=fl();c.setLook(s.id);try{await Yo(c.whenReady(),r)}catch(b){throw Ho(r),Object.assign(new Error("The figure's background could not be drawn on this graphics card. Export the figure again, or choose another background.",{cause:b}),{code:"backdrop-look-failed"})}let u=e.backdrop,d=Math.min(f.getParameter(f.MAX_RENDERBUFFER_SIZE),...f.getParameter(f.MAX_VIEWPORT_DIMS)),m=Math.min(1,d/t,d/o,c.spriteScaleLimit(s.id,u.pixelRatio)/i),x=Math.max(1,Math.floor(t*m)),w=Math.max(1,Math.floor(o*m)),y={picture:"The figure's background",width:x,height:w,code:"backdrop-look-memory"};try{if(l.width=x,l.height=w,f.drawingBufferWidth!==x||f.drawingBufferHeight!==w)throw ur(y);f.viewport(0,0,x,w);let b=Float32Array.from(e.mvpMatrix),g=ul(b);if(g===null)throw new Error("Figure export cannot draw the background look: the camera is singular.");let E=i*m;if(!c.draw({viewId:"figure-export",invMvp:g,mvp:b,projection:Float32Array.from(e.projectionMatrix),eye:Float32Array.from(e.cameraPosition),pixelRatio:u.pixelRatio*E,glowCenterX:u.glowCenterX,viewportWidth:e.viewportWidth*E,viewportHeight:e.viewportHeight*E,planar:u.planarity>=.5?1:0,geometry:u,ndcTransform:n,frozen:s}))throw new Error(`Figure export could not draw the "${s.id}" background look.`);hr(f,y);let _=document.createElement("canvas");_.width=t,_.height=o;let T=_.getContext("2d");return T.imageSmoothingEnabled=!0,T.imageSmoothingQuality="high",T.drawImage(l,0,0,t,o),_}catch(b){throw c.setLook(null),b}finally{l.width=1,l.height=1}}a(hl,"drawRaster");function ru(e,t,o){return e?.kind==="look"&&t?.viewerPaper===!0&&o?.backdrop?.look!=null}a(ru,"figureDrawsBackdropLook");async function iu({renderState:e,plotRect:t,crop:o=null,width:n,height:i,signal:r=null}){let{source:s,scale:l}=wt({renderState:e,plotRect:t,crop:o}),f=n/t.width*l;return qi({renderState:e,width:n,height:i,ndcTransform:Lr(s),pixelScale:f,signal:r})}a(iu,"renderBackdropLookForPlot");function au(e,t){return`<image class="cellucid-backdrop-look" x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}" href="${e}" preserveAspectRatio="none"/>`}a(au,"renderSvgBackdropLookImage");function su(e){let{look:t}=e.backdrop;return JSON.stringify([t.id,t.tints,t.time,t.shadow?.window??null,Array.from(e.mvpMatrix),e.viewportWidth,e.viewportHeight])}a(su,"backdropLookKey");export{rf as a,ji as b,Ft as c,Cl as d,Fl as e,ni as f,ri as g,ai as h,Kl as i,Hl as j,Xa as k,hi as l,tc as m,oc as n,yc as o,ts as p,Ai as q,kc as r,Sc as s,$c as t,Oc as u,Bc as v,Ii as w,Qc as x,ef as y,tf as z,hf as A,df as B,gf as C,vf as D,Nf as E,Ks as F,Hs as G,Pf as H,If as I,ru as J,iu as K,au as L,su as M};
