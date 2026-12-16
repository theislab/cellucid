import{f as Do,r as In,s as Dn}from"./chunk.V2MKS2RK.js";import{A as zt,B as jt,T as po,a as it,b as Fo,c as mt,d as Mt,fa as Oo,g as zo,ga as Kn,h as Tn,i as kn,j as Co,k as uo,l as Sn,m as No,n as Po,na as Hn,p as Rn,r as $n,s as Ln,t as Ft,u as ho,w as Io,x as Fn,y as Yt,z as _t}from"./chunk.WWMMUHUV.js";import{y as Nn}from"./chunk.3NGHPWCS.js";import{a as On}from"./chunk.RGHTEMMN.js";import{s as Pn}from"./chunk.25SVCL2J.js";import{f as At}from"./chunk.MQUS44GU.js";import{f as ct,g as Cn,h as Ct}from"./chunk.VOQH2BPX.js";import{i as Yn,q as jn,r as Bo}from"./chunk.A5SBWKMS.js";import{E as An,F as En,G as fo,Q as Lo,kb as Bn,lb as Un,mb as Wn,nb as Nt,ob as Xn,pb as Gn,u as _n,v as Ve}from"./chunk.MC5CGPOZ.js";import{b as Ue,e as ce}from"./chunk.FXTAA46M.js";import{b as gn}from"./chunk.6JCI2GKT.js";import{D as Lt,K as Mn,fa as zn,m as wn}from"./chunk.B75NT75Q.js";import{a as i}from"./chunk.BLB2Q6XA.js";var Uo=Object.freeze([.2126,.7152,.0722]),fa=.5,xt=Object.freeze({scheme:"light",text:"#111111",mutedText:"#6b7280",frame:"#e5e7eb",surface:"#ffffff",surfaceInk:"#111111",halo:"#ffffff"}),ua=Object.freeze({scheme:"dark",text:"#f3f4f6",mutedText:"#9ca3af",frame:"#374151",surface:"#111827",surfaceInk:"#f3f4f6",halo:"#111827"});function os({background:e,backgroundColor:t}){if(e==="transparent")return xt;let o=Ct(t);if(o===null)throw new TypeError("Figure ink requires an exact #RRGGBB background color.");return o[0]*Uo[0]+o[1]*Uo[1]+o[2]*Uo[2]>=fa?xt:ua}i(os,"resolveFigureInk");function Vn(e,t){let o=[[e,t]];for(;o.length>0;){let[n,a]=o.pop();if(n===a)continue;if(n===null||a===null||typeof n!="object"||typeof a!="object")return!1;let r=n instanceof Uint8Array;if(r!==a instanceof Uint8Array)return!1;if(r){if(n.length!==a.length)return!1;for(let c=0;c<n.length;c++)if(n[c]!==a[c])return!1;continue}let l=Array.isArray(n);if(l!==Array.isArray(a))return!1;if(l){if(n.length!==a.length)return!1;for(let c=0;c<n.length;c++)o.push([n[c],a[c]]);continue}let s=Object.keys(n),u=Object.keys(a);if(s.length!==u.length)return!1;for(let c of s){if(!Object.prototype.hasOwnProperty.call(a,c))return!1;o.push([n[c],a[c]])}}return!0}i(Vn,"areLegendModelsSemanticallyEqual");var ha=" (hidden)",Wo=4;function da(e,t,o){let n=[],a="";for(let r of e.split(" ")){let l=a===""?r:`${a} ${r}`;a!==""&&o(l)>t?(n.push(a),a=r):a=l}return a!==""&&n.push(a),n}i(da,"noteLines");var Xo=1.25;function qn(e){let t=Array.isArray(e)?e:[],o=Math.max(1,t.length-1);return t.map((n,a)=>{let r=String(n??"").trim(),l=/^(.*\S)\s+(-?\d+(?:\.\d+)?)%$/.exec(r),s=l===null?a/o:Number(l[2])/100;return{color:l===null?r:l[1],offset:Math.min(1,Math.max(0,s))}}).filter(n=>n.color!=="")}i(qn,"colorBarStops");function Zn(e){let t=(e?.categories||[]).length,o=e?.visible instanceof Uint8Array?e.visible:null,n=Array.isArray(e?.counts?.available)?e.counts.available:null,a=[];for(let r=0;r<t;r++)n!==null&&!(n[r]>0)||a.push({category:r,hidden:o!==null&&o[r]===0});return a}i(Zn,"legendEntries");var qe=8,_e=10,ot=6,mo=.5;function pa(e){return Math.round(e)}i(pa,"columnGapPx");var Et=8,Pt=12,Go=6,ma=12,Vt=.3,xa=.35;function It(e,t,o){let n=e+t/2;return{swatchY:n-_e/2,baseline:n+o*xa}}i(It,"entryPlacement");function Tt(e){return Math.max(14,Math.round(e*1.2))}i(Tt,"legendLineHeight");function ya(e,t){return e?Pn(String(e),t?.values??null):t?.kind==="continuous"?"Color scale":"Legend"}i(ya,"legendTitle");var va=4;function Jn(e){return`rgb(${At(e).sample(.6).map(t=>Math.round(Math.max(0,Math.min(1,t))*255)).join(",")})`}i(Jn,"vectorKeyArrowCss");function Qn(e){let t=At(e);return[0,.25,.5,.75,1].map(o=>({offset:o,color:`rgb(${t.sample(o).map(n=>Math.round(Math.max(0,Math.min(1,n))*255)).join(",")})`}))}i(Qn,"vectorKeyRampStops");function yt({model:e,fieldKey:t,fontPx:o,measureText:n,placement:a,extentPx:r,minWidth:l=0,highlight:s=null,vectorKey:u=null,pagaKey:c=null}){if(a!=="beside"&&a!=="below")throw new TypeError("A legend is planned beside or below its plot.");if(e==null&&s===null&&u===null&&c===null)throw new TypeError("A legend lists a model, the highlighted cells, a vector field's key, a PAGA graph's key, or several.");let h=Math.max(1,Number(r)||1),d=ya(t,e),w=n(d,o,600),y=qe+o+Et,M=Math.max(l,a==="below"?h:0),E=s===null?0:_e+ot+n(s.label,o),v=s===null?0:Et+Tt(o),x=i(U=>s===null?null:{label:s.label,color:s.color,top:U+Et},"highlightAt"),k=va*o,S=u===null?0:Math.max(_e*2+ot+n(u.label,o),k+ot+n(u.speed,o)),b=u===null?0:Et+Tt(o)*2,g=i(U=>u===null?null:{label:u.label,speed:u.speed,colormapId:u.colormapId,top:U+v+Et,rampWidth:k},"vectorAt"),z=c===null?0:_e*2+ot+n(c.label,o),R=c===null?0:Et+Tt(o),X=i(U=>c===null?null:{label:c.label,top:U+v+b+Et},"pagaAt"),F=v+b+R,L=i(U=>Math.ceil(Math.max(M,qe*2+Math.max(U,E,S,z),qe*2+w)),"boxWidth");if(e?.kind==="category"){let U=e.categories||[],j=Zn(e).map(({category:G,hidden:fe})=>({category:G,hidden:fe,label:`${U[G]===void 0?"":Nn(U[G])}${fe?ha:""}`})),O=j.length,H=0;for(let{label:G}of j){let fe=n(G,o);fe>H&&(H=fe)}let I=Tt(o),$=Math.ceil(_e+ot+H+pa(o)),C,_;if(a==="beside")C=Math.max(1,Math.floor((h-y-F-qe)/I)),_=Math.ceil(O/C);else{let G=Math.max(1,Math.floor((h-qe*2)/$));C=Math.max(1,Math.ceil(O/G)),_=Math.ceil(O/C)}let P=Math.min(O,C);return{kind:"category",title:d,fontPx:o,listTop:y,entries:j,lineHeight:I,columns:_,rowsPerColumn:C,columnWidth:$,highlight:x(y+P*I),vectorKey:g(y+P*I),pagaKey:X(y+P*I),width:L(_*$),height:Math.ceil(y+P*I+F+qe)}}if(e?.kind==="continuous"){let U=e.colorbar?.min??e.stats?.min,j=e.colorbar?.max??e.stats?.max,O=Lt(Number(U)),H=Lt(Number(j)),I=ga(e,U,j),$=i(Xe=>n(Xe,o),"measure"),C=0;if(I!==null)for(let Xe of I.split(" "))C=Math.max(C,$(Xe));let _=L(Math.max($(O)+ma+$(H),C)),P=_-qe*2,G=I===null?[]:da(I,P,$),fe=y+Pt+Go,ve=G.length===0?fe+o:fe+o*2+Wo+(G.length-1)*o*Xo;return{kind:"continuous",title:d,fontPx:o,listTop:y,barWidth:P,minText:O,maxText:H,noteLines:G,highlight:x(ve+o*Vt),vectorKey:g(ve+o*Vt),pagaKey:X(ve+o*Vt),width:_,height:Math.ceil(ve+o*Vt+F+qe)}}let B=qe+o*(1+Vt);return{kind:"other",title:d,fontPx:o,listTop:y,highlight:x(B),vectorKey:g(B),pagaKey:X(B),width:L(0),height:Math.ceil(B+F+qe)}}i(yt,"planLegend");function er(e,t,o){let n=t+qe,{swatchY:a,baseline:r}=It(o+e.highlight.top,Tt(e.fontPx),e.fontPx);return{itemX:n,swatchY:a,labelX:n+_e+ot,baseline:r}}i(er,"highlightPlacement");function tr(e,t,o){let n=t+qe,a=Tt(e.fontPx),r=It(o+e.vectorKey.top,a,e.fontPx),l=It(o+e.vectorKey.top+a,a,e.fontPx),s=r.swatchY+_e/2,u=n+_e*2,c=_e*.45;return{arrow:{x0:n,x1:u,y:s,head:c},labelX:u+ot,labelBaseline:r.baseline,ramp:{x:n,y:l.swatchY,width:e.vectorKey.rampWidth,height:_e},speedX:n+e.vectorKey.rampWidth+ot,speedBaseline:l.baseline}}i(tr,"vectorKeyPlacement");function or(e,t,o){let n=t+qe,{swatchY:a,baseline:r}=It(o+e.pagaKey.top,Tt(e.fontPx),e.fontPx),l=_e*.3;return{nodes:[n+l,n+_e*2-l],y:a+_e/2,radius:l,labelX:n+_e*2+ot,baseline:r}}i(or,"pagaKeyPlacement");function nr(e,t){if(!t||typeof t!="object")throw new TypeError("A figure legend is drawn from its plan (planLegend).");let o=e?.kind==="category"||e?.kind==="continuous"?e.kind:"other";if(t.kind!==o)throw new TypeError(`A ${o} legend cannot be drawn from a ${t.kind} plan.`);if(o==="category"){let n=Zn(e);if(t.entries.length!==n.length||t.entries.some((a,r)=>a.category!==n[r].category||a.hidden!==n[r].hidden))throw new TypeError("A category legend plan must list the entries of its model (legendEntries).")}}i(nr,"assertPlanOfModel");function ba(e){return e?.logEnabled===!0||e?.scale==="log"||e?.colorbar?.scale==="log"}i(ba,"isLogColorScale");function ga(e,t,o){let n=e?.geneSample??null,a=e?.zeroGray?.drawn===!0,r=n!==null?`${Dn(n)}. ${In(a)}`:a?"Gray: 0":null,l=[wa(e,t,o),r].filter(s=>s!==null);return l.length===0?null:l.join(" · ")}i(ga,"buildColorScaleNote");function wa(e,t,o){if(!ba(e))return e?.colorbar?.centered===!0?"Color scale centered at 0":null;let n=Number(t),a=Number(o);return Number.isFinite(n)&&Number.isFinite(a)&&n>0&&a>0?`Log10 color scale (midpoint ${Lt(Math.sqrt(n*a))})`:"Log10 color scale"}i(wa,"scaleNote");function rr(e){let t=null,o=null;for(let n of e){let a=n.scientificState.fieldKey,r=n.scientificState.legendModel;if(a===null||r===null)return null;if(t===null){t=a,o=r;continue}if(t!==a||!Vn(o,r))return null}return t===null||o===null?null:{fieldKey:t,model:o}}i(rr,"resolveSharedGridLegend");function xs({legendRect:e,legendPlan:t,model:o,fontFamily:n="Arial, Helvetica, sans-serif",idPrefix:a="legend",backgroundFill:r="#ffffff",ink:l=xt}){let s=l.mutedText,u=l.text,c=l.mutedText;if(!e)return{svg:"",defs:""};nr(o,t);let{x:h,y:d,width:w,height:y}=e,M=qe,E=t.fontPx,v=[],x=[];v.push(`<g font-family="${ce(n)}" font-size="${E}" fill="${l.text}">`);let k=r==="transparent"?"none":r;v.push(`<rect x="${h}" y="${d}" width="${w}" height="${y}" fill="${ce(k)}" stroke="${l.frame}" stroke-width="1"/>`),v.push(`<text x="${h+M}" y="${d+M+E}" font-weight="600">${ce(t.title)}</text>`);let S=d+t.listTop;if(t.kind==="category"){let{entries:b,rowsPerColumn:g,columnWidth:z,lineHeight:R}=t,X=o.colors;for(let F=0;F<b.length;F++){let L=Math.floor(F/g),B=F%g,U=h+M+L*z,{swatchY:j,baseline:O}=It(S+B*R,R,E),H=U+_e+ot,{category:I,hidden:$,label:C}=b[F];$?v.push(`<rect x="${U}" y="${j}" width="${_e}" height="${_e}" fill="none" stroke="${s}" stroke-width="1"/>`):v.push(`<rect x="${U}" y="${j}" width="${_e}" height="${_e}" fill="${Do(X,I)}" stroke="${u}" stroke-width="${mo}"/>`),v.push(`<text x="${H}" y="${O}" fill="${$?s:u}">${ce(C)}</text>`)}}else if(t.kind==="continuous"){let b=`${a}_grad`,g=qn(o.colorStops);x.push(`<linearGradient id="${b}" x1="0" x2="1" y1="0" y2="0">`);for(let F of g)x.push(`<stop offset="${+(F.offset*100).toFixed(3)}%" stop-color="${F.color}"/>`);x.push("</linearGradient>");let z=t.barWidth;v.push(`<rect x="${h+M}" y="${S}" width="${z}" height="${Pt}" fill="url(#${b})" stroke="${l.text}" stroke-width="0.5"/>`);let R=S+Pt+Go;v.push(`<text x="${h+M}" y="${R+E}" fill="${c}">${ce(t.minText)}</text>`),v.push(`<text x="${h+M+z}" y="${R+E}" text-anchor="end" fill="${c}">${ce(t.maxText)}</text>`);let X=R+E*2+Wo;t.noteLines.forEach((F,L)=>{v.push(`<text x="${h+M}" y="${X+L*E*Xo}" fill="${c}">${ce(F)}</text>`)})}if(t.highlight!==null){let{itemX:b,swatchY:g,labelX:z,baseline:R}=er(t,h,d);v.push(`<rect x="${b}" y="${g}" width="${_e}" height="${_e}" fill="${ce(t.highlight.color)}" stroke="${u}" stroke-width="${mo}"/>`),v.push(`<text x="${z}" y="${R}" fill="${u}">${ce(t.highlight.label)}</text>`)}if(t.vectorKey){let b=tr(t,h,d),g=Jn(t.vectorKey.colormapId),z=`${a}-vector-ramp`;x.push(`<linearGradient id="${ce(z)}">${Qn(t.vectorKey.colormapId).map(B=>`<stop offset="${B.offset}" stop-color="${B.color}"/>`).join("")}</linearGradient>`);let{x0:R,x1:X,y:F,head:L}=b.arrow;v.push(`<path d="M${R} ${F}L${X-L} ${F}" stroke="${g}" stroke-width="${Math.max(1,E*.12)}"/>`),v.push(`<polygon points="${X} ${F} ${X-L} ${F-L*.6} ${X-L} ${F+L*.6}" fill="${g}"/>`),v.push(`<text x="${b.labelX}" y="${b.labelBaseline}" fill="${u}">${ce(t.vectorKey.label)}</text>`),v.push(`<rect x="${b.ramp.x}" y="${b.ramp.y}" width="${b.ramp.width}" height="${b.ramp.height}" fill="url(#${ce(z)})"/>`),v.push(`<text x="${b.speedX}" y="${b.speedBaseline}" fill="${u}">${ce(t.vectorKey.speed)}</text>`)}if(t.pagaKey){let b=or(t,h,d),[g,z]=b.nodes;v.push(`<path d="M${g} ${b.y}L${z} ${b.y}" stroke="${u}" stroke-width="${Math.max(1,E*.1)}"/>`);for(let R of b.nodes)v.push(`<circle cx="${R}" cy="${b.y}" r="${b.radius}" fill="${u}"/>`);v.push(`<text x="${b.labelX}" y="${b.baseline}" fill="${u}">${ce(t.pagaKey.label)}</text>`)}return v.push("</g>"),{svg:v.join(""),defs:x.length?`<defs>${x.join("")}</defs>`:""}}i(xs,"renderSvgLegend");function ys({ctx:e,legendRect:t,legendPlan:o,model:n,fontFamily:a="Arial, Helvetica, sans-serif",backgroundFill:r="#ffffff",ink:l=xt}){let s=l.mutedText,u=l.text,c=l.mutedText;if(!e||!t)return;nr(n,o);let{x:h,y:d,width:w,height:y}=t,M=qe,E=o.fontPx;e.save(),r!=="transparent"&&(e.fillStyle=r,e.fillRect(h,d,w,y)),e.strokeStyle=l.frame,e.lineWidth=1,e.strokeRect(h,d,w,y),e.fillStyle=l.text,e.font=`600 ${E}px ${a}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(o.title,h+M,d+M+E);let v=d+o.listTop;if(e.font=`${E}px ${a}`,o.kind==="category"){let{entries:x,rowsPerColumn:k,columnWidth:S,lineHeight:b}=o,g=n.colors;for(let z=0;z<x.length;z++){let R=Math.floor(z/k),X=z%k,F=h+M+R*S,{swatchY:L,baseline:B}=It(v+X*b,b,E),U=F+_e+ot,{category:j,hidden:O,label:H}=x[z];O?(e.strokeStyle=s,e.lineWidth=1,e.strokeRect(F,L,_e,_e)):(e.fillStyle=Do(g,j),e.fillRect(F,L,_e,_e),e.strokeStyle=u,e.lineWidth=mo,e.strokeRect(F,L,_e,_e)),e.fillStyle=O?s:u,e.fillText(H,U,B)}}else if(o.kind==="continuous"){let x=o.barWidth,k=e.createLinearGradient(h+M,0,h+M+x,0);for(let b of qn(n.colorStops))k.addColorStop(b.offset,b.color);e.fillStyle=k,e.fillRect(h+M,v,x,Pt),e.strokeStyle=l.text,e.lineWidth=.5,e.strokeRect(h+M,v,x,Pt);let S=v+Pt+Go;e.fillStyle=c,e.textAlign="left",e.fillText(o.minText,h+M,S+E),e.textAlign="right",e.fillText(o.maxText,h+M+x,S+E),e.textAlign="left",o.noteLines.forEach((b,g)=>{e.fillText(b,h+M,S+E*2+Wo+g*E*Xo)})}if(o.highlight!==null){let{itemX:x,swatchY:k,labelX:S,baseline:b}=er(o,h,d);e.fillStyle=o.highlight.color,e.fillRect(x,k,_e,_e),e.strokeStyle=u,e.lineWidth=mo,e.strokeRect(x,k,_e,_e),e.fillStyle=u,e.textAlign="left",e.fillText(o.highlight.label,S,b)}if(o.vectorKey){let x=tr(o,h,d),k=Jn(o.vectorKey.colormapId),{x0:S,x1:b,y:g,head:z}=x.arrow;e.strokeStyle=k,e.fillStyle=k,e.lineWidth=Math.max(1,E*.12),e.beginPath(),e.moveTo(S,g),e.lineTo(b-z,g),e.stroke(),e.beginPath(),e.moveTo(b,g),e.lineTo(b-z,g-z*.6),e.lineTo(b-z,g+z*.6),e.closePath(),e.fill();let R=e.createLinearGradient(x.ramp.x,0,x.ramp.x+x.ramp.width,0);for(let X of Qn(o.vectorKey.colormapId))R.addColorStop(X.offset,X.color);e.fillStyle=R,e.fillRect(x.ramp.x,x.ramp.y,x.ramp.width,x.ramp.height),e.fillStyle=u,e.textAlign="left",e.fillText(o.vectorKey.label,x.labelX,x.labelBaseline),e.fillText(o.vectorKey.speed,x.speedX,x.speedBaseline)}if(o.pagaKey){let x=or(o,h,d),[k,S]=x.nodes;e.strokeStyle=u,e.fillStyle=u,e.lineWidth=Math.max(1,E*.1),e.beginPath(),e.moveTo(k,x.y),e.lineTo(S,x.y),e.stroke();for(let b of x.nodes)e.beginPath(),e.arc(b,x.y,x.radius,0,Math.PI*2),e.fill();e.textAlign="left",e.fillText(o.pagaKey.label,x.labelX,x.baseline)}e.restore()}i(ys,"drawCanvasLegend");function Qe(e,t){let[o,n,a]=t;return{x:e[0]*o+e[4]*n+e[8]*a+e[12],y:e[1]*o+e[5]*n+e[9]*a+e[13],z:e[2]*o+e[6]*n+e[10]*a+e[14],w:e[3]*o+e[7]*n+e[11]*a+e[15]}}i(Qe,"toClipSpace");function xo(e,t){let o=0,n=1,a=[[e.z+e.w,t.z+t.w],[e.w-e.z,t.w-t.z]];for(let[r,l]of a){if(r<0&&l<0)return null;if(r===l)continue;let s=r/(r-l);r<0?s>o&&(o=s):l<0&&s<n&&(n=s)}return n>o?[o,n]:null}i(xo,"clipSegmentDepthRange");function vt(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}i(vt,"lerpPoint");function yo({renderState:e,plotRect:t,crop:o=null}){let{source:n,scale:a,viewportToPlot:r}=Nt({renderState:e,plotRect:t,crop:o}),l=n.viewportWidth,s=n.viewportHeight,u=i(h=>h.w>1e-9?{x:(h.x/h.w*.5+.5)*l,y:(-h.y/h.w*.5+.5)*s}:null,"clipToViewport"),c=i(h=>{let d=u(h);return d===null?null:r(d.x,d.y)},"toPlot");return{viewportW:l,viewportH:s,srcX0:n.x,srcY0:n.y,srcW:n.width,srcH:n.height,scale:a,viewportToPlot:r,clipToViewport:u,toPlot:c}}i(yo,"createPlotProjection");function vo(e){let t=e[0],o=e[1],n=e[2],a=e[3],r=e[4],l=e[5],s=e[6],u=e[7],c=e[8],h=e[9],d=e[10],w=e[11],y=e[12],M=e[13],E=e[14],v=e[15],x=t*l-o*r,k=t*s-n*r,S=t*u-a*r,b=o*s-n*l,g=o*u-a*l,z=n*u-a*s,R=c*M-h*y,X=c*E-d*y,F=c*v-w*y,L=h*E-d*M,B=h*v-w*M,U=d*v-w*E,j=x*U-k*B+S*L+b*F-g*X+z*R;if(!Number.isFinite(j)||j===0)return null;let O=1/j;return[(l*U-s*B+u*L)*O,(n*B-o*U-a*L)*O,(M*z-E*g+v*b)*O,(d*g-h*z-w*b)*O,(s*F-r*U-u*X)*O,(t*U-n*F+a*X)*O,(E*S-y*z-v*k)*O,(c*z-d*S+w*k)*O,(r*B-l*F+u*R)*O,(o*F-t*B-a*R)*O,(y*g-M*S+v*x)*O,(h*S-c*g-w*x)*O,(l*X-r*L-s*R)*O,(t*L-o*X+n*R)*O,(M*k-y*b-E*x)*O,(c*b-h*k+d*x)*O]}i(vo,"invertMatrix4");function ar(e,t,o,n){let a=e[0]*t+e[4]*o+e[8]*n+e[12],r=e[1]*t+e[5]*o+e[9]*n+e[13],l=e[2]*t+e[6]*o+e[10]*n+e[14],s=e[3]*t+e[7]*o+e[11]*n+e[15];return Math.abs(s)>1e-12?[a/s,r/s,l/s]:null}i(ar,"unproject");function Ma(e,t,o,n,a){let r=ar(e,o,n,-1),l=ar(e,o,n,1);if(r===null||l===null)return null;let s=l[2]-r[2];if(s===0)return null;let u=(a-r[2])/s;if(!Number.isFinite(u))return null;let c=[r[0]+(l[0]-r[0])*u,r[1]+(l[1]-r[1])*u,a];return t[3]*c[0]+t[7]*c[1]+t[11]*c[2]+t[15]>0?c:null}i(Ma,"rayOnPlane");function cr({dimension:e,navigationMode:t}){return e<=2&&t==="planar"}i(cr,"figureViewHasAxes");function fr(e,t){return e.map(o=>t===!0&&cr({dimension:o.scientificState.dimensionLevel,navigationMode:o.cameraState.navigationMode}))}i(fr,"figurePanelAxes");function ur({renderState:e,crop:t=null,dimension:o,cameraState:n,normTransform:a}){let r=Bn({renderState:e,crop:t}),l=po(n,"Figure axis camera state"),s=2*r.x/r.viewportWidth-1,u=2*(r.x+r.width)/r.viewportWidth-1,c=1-2*r.y/r.viewportHeight,h=1-2*(r.y+r.height)/r.viewportHeight,d=[[s,h],[u,h],[s,c],[u,c]];if(!cr({dimension:o,navigationMode:l.navigationMode}))throw new RangeError("Only a 1-D or 2-D view seen planar has axes (figureViewHasAxes).");let w=e.mvpMatrix,y=vo(w);if(y===null)return null;let M=i((S,b)=>{let g=Ma(y,w,S,b,0);return g===null?null:Yn(g[0],g[1],a)},"toAxes"),E=1/0,v=-1/0,x=1/0,k=-1/0;for(let[S,b]of d){let g=M(S,b);if(g===null||!Number.isFinite(g.x)||!Number.isFinite(g.y))return null;g.x<E&&(E=g.x),g.x>v&&(v=g.x),g.y<x&&(x=g.y),g.y>k&&(k=g.y)}return!(v>E)||!(k>x)?null:{minX:E,maxX:v,minY:x,maxY:k}}i(ur,"computeSourceAxisBounds");function _a({ticks:e,step:t}){let o=0;for(let a of e)o=Math.max(o,Math.abs(a));let n=Mn(o,t);return e.map(a=>Lt(a,n))}i(_a,"tickLabels");var Aa=5,Ea=.5,Ta=[1,2,2.5,4,5];function ka(e){let t=Math.floor(wn(e)),o=+`1e${t}`,n=e/o;for(let a of Ta)if(a>n*(1+1e-9))return a*o;return+`1e${t+1}`}i(ka,"nextNiceStep");function Sa(e,t,o){if(!Number.isFinite(e)||!Number.isFinite(t)||!(t>e))throw new RangeError("Figure axis bounds must be finite with max above min.");if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis step must be a finite positive number.");let n=t-e,a=n*1e-9,r=[];for(let l=Math.ceil((e-a)/o);l*o<=t+a;l++)r.push(+(l*o).toFixed(12));return{labels:_a({ticks:r,step:o}),fractions:r.map(l=>Math.min(1,Math.max(0,(l-e)/n)))}}i(Sa,"axisTicksAtStep");function ir({min:e,max:t,lengthPx:o,direction:n,fontPx:a,measureText:r}){if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis length must be a finite positive number.");if(n!=="x"&&n!=="y")throw new TypeError('Figure axis direction must be "x" or "y".');let l=Math.max(4,a*Ea),s=i(d=>n==="x"?r(d,a):a,"extentOf"),u=i(d=>{let w=d.labels.map(s);for(let y=1;y<d.fractions.length;y++)if((d.fractions[y]-d.fractions[y-1])*o<(w[y-1]+w[y])/2+l)return!1;return!0},"fits"),c=On(e,t,Aa).step,h=null;for(;;){let d=Sa(e,t,c);if(d.labels.length>=2&&u(d))return d;if(d.labels.length===1&&h===null&&(h=d),c>=t-e)return h??d;c=ka(c)}}i(ir,"planAxisTicks");var sr=6,Dt=5,qt=.8,kt=.3,Ra=.35,$a=.3,La=.4,Fa=4;function lr(e,t){if(!(Number.isFinite(e)&&e>0))throw new RangeError(`Figure axes are drawn with a positive ${t} font size, not ${e}.`);return Math.max(6,Math.round(e))}i(lr,"axisFontOf");function Ko({bounds:e,plotWidth:t,plotHeight:o,xLabel:n="",yLabel:a="",tickFontPx:r,labelFontPx:l=null,measureText:s}){if(!(t>0)||!(o>0)||!Number.isFinite(t)||!Number.isFinite(o))throw new RangeError("Figure axes are planned for a plot of finite positive size.");let u=lr(r,"tick"),c=l===null?u:lr(l,"axis label"),h=ir({min:e.minX,max:e.maxX,lengthPx:t,direction:"x",fontPx:u,measureText:s}),d=ir({min:e.minY,max:e.maxY,lengthPx:o,direction:"y",fontPx:u,measureText:s}),w=String(n??"").trim(),y=String(a??"").trim(),M=Math.max(3,Math.round(u*$a)),E=Math.max(4,Math.round(c*La)),v=o+sr,x=-sr,k=[{x1:0,y1:v,x2:t,y2:v},{x1:x,y1:0,x2:x,y2:o}],S=[],b=x-Dt,g=t,z=0,R=v+Dt,X=i((I,$,C,_)=>{b=Math.min(b,I),g=Math.max(g,$),z=Math.min(z,C),R=Math.max(R,_)},"reach"),F=x-Dt-M,L=F,B=[];d.fractions.forEach((I,$)=>{let C=o-I*o;k.push({x1:x,y1:C,x2:x-Dt,y2:C});let _=C+Ra*u,P=F-s(d.labels[$],u);L=Math.min(L,P),S.push({text:d.labels[$],x:F,y:_,anchor:"end",fontPx:u,vertical:!1}),B.push({left:P,bottom:_+kt*u}),X(P,F,_-qt*u,_+kt*u)});let U=h.labels.map(I=>s(I,u)/2),j=v+Dt+M;h.fractions.forEach((I,$)=>{let C=I*t-U[$];for(let _ of B)C<F&&_.left<I*t+U[$]&&(j=Math.max(j,_.bottom+M))});let O=j+qt*u;if(h.fractions.forEach((I,$)=>{let C=I*t;k.push({x1:C,y1:v,x2:C,y2:v+Dt});let _=U[$];S.push({text:h.labels[$],x:C,y:O,anchor:"middle",fontPx:u,vertical:!1}),X(C-_,C+_,j,O+kt*u)}),w){let I=O+kt*u+E+qt*c,$=s(w,c)/2,C=Math.max(t/2,$);S.push({text:w,x:C,y:I,anchor:"middle",fontPx:c,vertical:!1}),X(C-$,C+$,I-qt*c,I+kt*c)}if(y){let I=L-E-kt*c,$=s(y,c)/2,C=Math.min(o/2,o-$);S.push({text:y,x:I,y:C,anchor:"middle",fontPx:c,vertical:!0}),X(I-qt*c,I+kt*c,C-$,C+$)}let H=i(I=>I>0?Math.ceil(I+Fa):0,"margin");return{plotWidth:t,plotHeight:o,lines:k,texts:S,margins:{left:H(-b),right:H(g-t),top:H(-z),bottom:H(R-o)}}}i(Ko,"planFigureAxes");function hr(e,t){if(Math.abs(t.width-e.plotWidth)>1e-6||Math.abs(t.height-e.plotHeight)>1e-6)throw new RangeError("Figure axes are drawn on the plot they were planned for (planFigureAxes).");let{x:o,y:n}=t;return{lines:e.lines.map(a=>({x1:a.x1+o,y1:a.y1+n,x2:a.x2+o,y2:a.y2+n})),texts:e.texts.map(a=>({...a,x:a.x+o,y:a.y+n}))}}i(hr,"placeFigureAxes");function Ls({plotRect:e,axes:t,fontFamily:o="Arial, Helvetica, sans-serif",color:n="#111"}){let{lines:a,texts:r}=hr(t,e),l=[`<g font-family="${ce(o)}" fill="${ce(n)}" stroke="${ce(n)}" stroke-width="1">`];for(let s of a)l.push(`<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}"/>`);for(let s of r){let u=s.vertical?` transform="rotate(-90 ${s.x} ${s.y})"`:"";l.push(`<text x="${s.x}" y="${s.y}" text-anchor="${s.anchor}" font-size="${s.fontPx}" stroke="none"${u}>${ce(s.text)}</text>`)}return l.push("</g>"),l.join("")}i(Ls,"renderSvgAxes");var za={middle:"center",end:"right"};function Fs({ctx:e,plotRect:t,axes:o,fontFamily:n="Arial, Helvetica, sans-serif",color:a="#111"}){let{lines:r,texts:l}=hr(o,t);e.save(),e.strokeStyle=a,e.fillStyle=a,e.lineWidth=1,e.textBaseline="alphabetic",e.beginPath();for(let s of r)e.moveTo(s.x1,s.y1),e.lineTo(s.x2,s.y2);e.stroke();for(let s of l)e.font=`${s.fontPx}px ${n}`,e.textAlign=za[s.anchor],s.vertical?(e.save(),e.translate(s.x,s.y),e.rotate(-Math.PI/2),e.fillText(s.text,0,0),e.restore()):e.fillText(s.text,s.x,s.y);e.restore()}i(Fs,"drawCanvasAxes");function Ca(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("Figure export panel index must be a non-negative integer.");let t=e,o="";do o=String.fromCharCode(65+t%26)+o,t=Math.floor(t/26)-1;while(t>=0);return o}i(Ca,"panelLetter");function dr(e,t){return`${Ca(t)}. ${String(e?.name??(e?.label||String(e?.id||"live")))}`}i(dr,"panelTitle");var Na=40,Pa=.5,Ia=.01,Da=.5;function pr({vectorField:e,positions:t,dimension:o,transparency:n,renderState:a,plotRect:r,crop:l=null}){let{label:s,colormapId:u,vectors:c,maxMagnitude:h,unitsPerRender:d}=e,{source:w,viewportToPlot:y}=Nt({renderState:a,plotRect:r,crop:l}),M=a.mvpMatrix,E=y(w.x,w.y),v=r.width/w.width,x=Math.max(r.width,r.height)/Na,k=Math.max(1,Math.round(r.width/x)),S=Math.max(1,Math.round(r.height/x)),b=r.width/k,g=r.height/S,z=Pa*Math.min(b,g),R=3*z,X=k*S,F=new Float64Array(X),L=new Float64Array(X*2),B=new Float64Array(X),U=new Float64Array(3),j=new Float64Array(3),O=h>0?.01/h:0,H=0,I=n.length;for(let te=0;te<I;te++){if(n[te]!==1)continue;let de=te*o,Fe=0,Ae=!0;for(let ge=0;ge<o;ge++){let Me=c[de+ge];Number.isFinite(Me)||(Ae=!1),Fe+=Me*Me}if(!Ae)continue;let T=t[de],Y=o>1?t[de+1]:0,Q=o>2?t[de+2]:0;if(!Xn(M,w,T,Y,Q,U))continue;let ne=c[de],ue=o>1?c[de+1]:0,re=o>2?c[de+2]:0,ie=0,V=0;if(O>0&&Fe>0){if(!Gn(M,w,T+ne*O,Y+ue*O,Q+re*O,j))continue;ie=(j[0]-U[0])*v/O,V=(j[1]-U[1])*v/O}H++;let Se=E.x+U[0]*v-r.x,Ee=E.y+U[1]*v-r.y,pe=Math.max(0,Math.ceil((Se-R)/b-.5)),be=Math.min(k-1,Math.floor((Se+R)/b-.5)),Ne=Math.max(0,Math.ceil((Ee-R)/g-.5)),Ie=Math.min(S-1,Math.floor((Ee+R)/g-.5)),Re=Math.sqrt(Fe);for(let ge=Ne;ge<=Ie;ge++){let Me=(ge+.5)*g-Ee;for(let Pe=pe;Pe<=be;Pe++){let De=(Pe+.5)*b-Se,Oe=De*De+Me*Me;if(Oe>R*R)continue;let K=Math.exp(-Oe/(2*z*z)),J=ge*k+Pe;F[J]+=K,L[J*2]+=K*ie,L[J*2+1]+=K*V,B[J]+=K*Re}}}let $={arrows:[],step:x,strokeWidth:Oa(x),speedMax:h*d,colormapId:u,label:s,cells:H};if(H===0)return $;let C=[...F].filter(te=>te>0).sort((te,de)=>te-de),_=C[Math.min(C.length-1,Math.floor(.99*(C.length-1)))],P=Ia*_,G=0,fe=0;for(let te=0;te<X;te++){if(!(F[te]>0)||F[te]<P)continue;let de=Math.max(1,F[te]);G+=Math.hypot(L[te*2],L[te*2+1])/de,fe++}if(!(G>0))return $;let ve=Da*Math.min(b,g)/(G/fe),Xe=At(u),Le=[];for(let te=0;te<X;te++){if(!(F[te]>0)||F[te]<P)continue;let de=Math.max(1,F[te]),Fe=L[te*2]/de*ve,Ae=L[te*2+1]/de*ve,T=Math.hypot(Fe,Ae);if(!(T>.05*b))continue;let Y=r.x+(te%k+.5)*b,Q=r.y+(Math.floor(te/k)+.5)*g,ne=Math.min(1,B[te]/F[te]/h),ue=Xe.sample(ne).map(re=>Math.round(Math.max(0,Math.min(1,re))*255));Le.push({x0:Y-Fe/2,y0:Q-Ae/2,x1:Y+Fe/2,y1:Q+Ae/2,head:Math.min(T*.45,.4*Math.min(b,g)),rgb:ue})}return{...$,arrows:Le}}i(pr,"planVectorFieldFigure");function Oa(e){return Math.max(.6,e*.07)}i(Oa,"strokeWidthOf");function mr(e){let t=e.x1-e.x0,o=e.y1-e.y0,n=Math.hypot(t,o),a=t/n,r=o/n,l=e.x1-a*e.head,s=e.y1-r*e.head,u=e.head*.5;return[e.x1,e.y1,l-r*u,s+a*u,l+r*u,s-a*u]}i(mr,"headOf");function xr(e){let t=e.x1-e.x0,o=e.y1-e.y0,n=Math.hypot(t,o);return[e.x1-t/n*e.head*.8,e.y1-o/n*e.head*.8]}i(xr,"shaftEnd");function Ba(e){return e===0?"0":e>=100?String(Math.round(e)):String(Number(e.toPrecision(3)))}i(Ba,"formatSpeed");function yr(e){return[`${e.label}: mean arrows of nearby cells`,`speed 0 – ${Ba(e.speedMax)}`]}i(yr,"vectorFieldKeyText");function vr(e){let[t,o]=yr({label:e.label,speedMax:e.maxMagnitude*e.unitsPerRender});return{label:t,speed:o,colormapId:e.colormapId}}i(vr,"vectorFieldLegendKey");var he=i(e=>e.toFixed(2),"f");function Ua(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:a,haloColor:r,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");let s=['<g class="cellucid-vector-field" stroke-linecap="round" stroke-linejoin="round">'],u=e.strokeWidth;for(let c of e.arrows){let[h,d]=xr(c),w=mr(c).map(he).join(" "),y=`rgb(${c.rgb.join(",")})`,M=ce(r);s.push(`<path d="M${he(c.x0)} ${he(c.y0)}L${he(h)} ${he(d)}" fill="none" stroke="${M}" stroke-width="${he(u*2.6)}"/><polygon points="${w}" fill="${M}" stroke="${M}" stroke-width="${he(u*1.6)}"/><path d="M${he(c.x0)} ${he(c.y0)}L${he(h)} ${he(d)}" fill="none" stroke="${y}" stroke-width="${he(u)}"/><polygon points="${w}" fill="${y}"/>`)}return s.push("</g>"),l&&s.push(Wa(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:a})),s.join("")}i(Ua,"renderSvgVectorField");function br(e,{plotRect:t,fontSizePx:o,measure:n}){let[a,r]=yr(e),l=Math.max(8,o*.85),s=l*.5,u=l*5,c=l*2.2,h=t.width-s*4-c,d=n(a,l)<=h?[a]:Kn(a,h,l,n),w=[...d,r],M=Math.max(...d.map(k=>n(k,l)+c),n(r,l)+u+l*.6)+s*2,E=l*(1.4*(w.length-1)+1.2)+s*2,v=Math.max(t.x+s,t.x+t.width-M-s),x=Math.max(t.y+s,t.y+t.height-E-s);return{lines:w,labelLines:d.length,size:l,pad:s,rampWidth:u,x:v,y:x,width:M,height:E}}i(br,"planVectorFieldKey");function gr(e,t){return e.length*t*.62}i(gr,"estimateTextWidth");function Wa(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:a}){if(e.arrows.length===0)return"";let r=br(e,{plotRect:t,fontSizePx:a,measure:gr}),l=At(e.colormapId),s=[0,.25,.5,.75,1].map(x=>{let k=l.sample(x).map(S=>Math.round(Math.max(0,Math.min(1,S))*255));return`<stop offset="${x}" stop-color="rgb(${k.join(",")})"/>`}).join(""),u=`cellucid-vector-ramp-${Math.round(r.x)}-${Math.round(r.y)}`,c=r.y+r.pad+r.size,h=i(x=>c+x*r.size*1.4,"lineAt"),d=h(r.labelLines),w=c-r.size*.35,y=l.sample(.6).map(x=>Math.round(Math.max(0,Math.min(1,x))*255)),M=r.x+r.pad,E=M+r.size*1.6,v=r.lines.slice(0,r.labelLines).map((x,k)=>`<text x="${he(E+r.size*.6)}" y="${he(h(k))}" fill="${ce(o.surfaceInk)}">${ce(x)}</text>`).join("");return`<g class="cellucid-vector-field-key" font-family="${ce(n)}" font-size="${he(r.size)}"><defs><linearGradient id="${u}">${s}</linearGradient></defs><rect x="${he(r.x)}" y="${he(r.y)}" width="${he(r.width)}" height="${he(r.height)}" rx="${he(r.size*.3)}" fill="${ce(o.surface)}" fill-opacity="0.85" stroke="${ce(o.frame)}"/><path d="M${he(M)} ${he(w)}L${he(E-r.size*.4)} ${he(w)}" stroke="rgb(${y.join(",")})" stroke-width="${he(Math.max(1,r.size*.12))}"/><polygon points="${he(E)} ${he(w)} ${he(E-r.size*.55)} ${he(w-r.size*.3)} ${he(E-r.size*.55)} ${he(w+r.size*.3)}" fill="rgb(${y.join(",")})"/>`+v+`<rect x="${he(M)}" y="${he(d-r.size*.75)}" width="${he(r.rampWidth)}" height="${he(r.size*.7)}" fill="url(#${u})"/><text x="${he(M+r.rampWidth+r.size*.6)}" y="${he(d)}" fill="${ce(o.surfaceInk)}">${ce(r.lines[r.labelLines])}</text></g>`}i(Wa,"renderSvgKey");function Xa(e,t,{plotRect:o,ink:n,fontFamily:a,fontSizePx:r,haloColor:l,inPlotKey:s}){if(typeof s!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.lineCap="round",e.lineJoin="round";let u=t.strokeWidth;for(let c of["halo","color"])for(let h of t.arrows){let[d,w]=xr(h),y=mr(h),M=c==="halo"?l:`rgb(${h.rgb.join(",")})`;e.strokeStyle=M,e.fillStyle=M,e.lineWidth=c==="halo"?u*2.6:u,e.beginPath(),e.moveTo(h.x0,h.y0),e.lineTo(d,w),e.stroke(),e.beginPath(),e.moveTo(y[0],y[1]),e.lineTo(y[2],y[3]),e.lineTo(y[4],y[5]),e.closePath(),e.fill(),c==="halo"&&(e.lineWidth=u*1.6,e.stroke())}if(s&&t.arrows.length>0){let c=br(t,{plotRect:o,fontSizePx:r,measure:i((S,b)=>(e.font=`${b}px ${a}`,Math.max(e.measureText(S).width,gr(S,b))),"measure")}),h=At(t.colormapId);e.globalAlpha=.85,e.fillStyle=n.surface,e.fillRect(c.x,c.y,c.width,c.height),e.globalAlpha=1,e.strokeStyle=n.frame,e.lineWidth=1,e.strokeRect(c.x,c.y,c.width,c.height);let d=c.y+c.pad+c.size,w=i(S=>d+S*c.size*1.4,"lineAt"),y=w(c.labelLines),M=d-c.size*.35,E=`rgb(${h.sample(.6).map(S=>Math.round(Math.max(0,Math.min(1,S))*255)).join(",")})`,v=c.x+c.pad,x=v+c.size*1.6;e.strokeStyle=E,e.fillStyle=E,e.lineWidth=Math.max(1,c.size*.12),e.beginPath(),e.moveTo(v,M),e.lineTo(x-c.size*.4,M),e.stroke(),e.beginPath(),e.moveTo(x,M),e.lineTo(x-c.size*.55,M-c.size*.3),e.lineTo(x-c.size*.55,M+c.size*.3),e.closePath(),e.fill();let k=e.createLinearGradient(v,0,v+c.rampWidth,0);for(let S of[0,.25,.5,.75,1])k.addColorStop(S,`rgb(${h.sample(S).map(b=>Math.round(Math.max(0,Math.min(1,b))*255)).join(",")})`);e.fillStyle=k,e.fillRect(v,y-c.size*.75,c.rampWidth,c.size*.7),e.fillStyle=n.surfaceInk,e.font=`${c.size}px ${a}`,e.textBaseline="alphabetic",e.textAlign="left",c.lines.slice(0,c.labelLines).forEach((S,b)=>e.fillText(S,x+c.size*.6,w(b))),e.fillText(c.lines[c.labelLines],v+c.rampWidth+c.size*.6,y)}e.restore()}i(Xa,"drawCanvasVectorField");function Us({data:e,dimension:t,renderState:o,plotRect:n,crop:a,ink:r,fontFamily:l,fontSizePx:s,haloColor:u,inPlotKey:c}){if(e.vectorField===null||e.vectorField===void 0)return"";let h=pr({vectorField:e.vectorField,positions:e.positions,dimension:t,transparency:e.transparency,renderState:o,plotRect:n,crop:a});return Ua(h,{plotRect:n,ink:r,fontFamily:l,fontSizePx:s,haloColor:u,inPlotKey:c})}i(Us,"vectorFieldSvgOf");function Ws(e,{data:t,dimension:o,renderState:n,plotRect:a,crop:r,ink:l,fontFamily:s,fontSizePx:u,haloColor:c,inPlotKey:h}){if(t.vectorField===null||t.vectorField===void 0)return;let d=pr({vectorField:t.vectorField,positions:t.positions,dimension:o,transparency:t.transparency,renderState:n,plotRect:a,crop:r});Xa(e,d,{plotRect:a,ink:l,fontFamily:s,fontSizePx:u,haloColor:c,inPlotKey:h})}i(Ws,"drawCanvasVectorFieldOf");var We=20,bo=34,Yo=14,Ot=16,Ga=10,_r=i(e=>Ga*e,"legendMinWidthBeside"),Ka=10,go=8,Ho=96,Ha=.5,Ar=80,Ya=64,bt=1e-6;function Er(e){let t=Number(e);return t>0?t:Yo}i(Er,"titleFontOf");function Tr(e){let t=Number(e);return t>0?t:12}i(Tr,"legendFontOf");function kr({width:e,height:t,plotAspect:o,title:n="",titleFontSizePx:a=Yo,axes:r=null,includeLegend:l=!0,legendPosition:s="right",legendModel:u=null,legendFieldKey:c=null,legendHighlight:h=null,legendVectorKey:d=null,legendPagaKey:w=null,legendFontSizePx:y=12,fontFamily:M="Arial, Helvetica, sans-serif",measureText:E=null}){let v=E??Oo(M),x=String(n||"").trim(),k=x!=="",S=Er(a),{width:b,height:g}=Wn({aspect:o,width:Math.max(1,Math.round(e)),height:Math.max(1,Math.round(t))}),z=r===null?null:Ko({...r,plotWidth:b,plotHeight:g,measureText:v}),R=i(ve=>Math.max(Ka,z===null?0:z.margins[ve]),"margin"),X=R("left"),F=R("right"),L=R("top"),B=R("bottom"),U=k?bo:0,j={x:We+X,y:We+U+L,width:b,height:g},O=j.x+b+F,H=j.y+g+B,I=null,$=null;if(l&&(u||h||d||w)){let ve=Tr(y);s==="right"?($=yt({model:u,fieldKey:c,fontPx:ve,measureText:v,placement:"beside",extentPx:g,minWidth:_r(ve),highlight:h,vectorKey:d,pagaKey:w}),I={x:O+Ot,y:j.y,width:$.width,height:$.height}):($=yt({model:u,fieldKey:c,fontPx:ve,measureText:v,placement:"below",extentPx:b,highlight:h,vectorKey:d,pagaKey:w}),I={x:j.x,y:H+Ot,width:$.width,height:$.height})}let C=k?v(x,S):0,_=Math.max(O,I?I.x+I.width:0,We+C),P=Math.max(H,I?I.y+I.height:0),G=Math.ceil(_+We),fe=Math.ceil(P+We);return{outerPadding:We,totalWidth:G,totalHeight:fe,titleFontPx:S,titleRect:k?{x:We,y:We,width:G-We*2,height:bo}:null,plotRect:j,axes:z,legendRect:I,legendPlan:$,vectorKeyInLegend:$!==null&&$.vectorKey!==null&&$.vectorKey!==void 0,pagaKeyInLegend:$!==null&&$.pagaKey!==null&&$.pagaKey!==void 0}}i(kr,"computeSingleViewLayout");function ja(e,t){return e.label===t.label&&e.speed===t.speed&&e.colormapId===t.colormapId}i(ja,"sameVectorKey");function Va(e,t){return e.label===t.label}i(Va,"samePagaKey");function wr(e,t){let o=e.filter(n=>n!==null);return o.length>0&&o.every(n=>t(n,o[0]))?o[0]:null}i(wr,"sharedKeyOf");function qa(e,t){if(!Number.isSafeInteger(e)||e<1)throw new RangeError("A grid figure arranges one or more panels.");if(!Number.isSafeInteger(t)||t<1)throw new RangeError("A grid figure needs its arrangement's columns (a whole number, at least 1).");let o=Math.min(t,e);return{cols:o,rows:Math.ceil(e/o)}}i(qa,"computeGridDims");function Za(e){return{padding:Ue(Math.round(e*.65),6,12),header:Math.max(18,Math.round(e*1.5))}}i(Za,"gridCellMetrics");function Ja({plotHeight:e,cols:t,rows:o,plotAspects:n,titleWidths:a,panelAxes:r,paneLegends:l,sharedLegend:s,legendPosition:u,metrics:c,legendFontPx:h,measure:d}){let{padding:w,header:y}=c,M=new Array(t).fill(0),E=new Array(t).fill(0),v=new Array(t).fill(0),x=new Array(t).fill(0),k=new Array(o).fill(0),S=new Array(o).fill(0),b=new Array(o).fill(0),g=new Array(o).fill(0),z=i(_=>_%t,"colOf"),R=i(_=>Math.floor(_/t),"rowOf"),X=n.map((_,P)=>{let G=z(P),fe=R(P);if(v[G]=Math.max(v[G],e*_),r[P]===null)return null;let ve=Ko({...r[P],plotWidth:e*_,plotHeight:e,measureText:d});return M[G]=Math.max(M[G],ve.margins.left),E[G]=Math.max(E[G],ve.margins.right),k[fe]=Math.max(k[fe],ve.margins.top),S[fe]=Math.max(S[fe],ve.margins.bottom),ve}),F=l.map((_,P)=>{if(_===null||_.side!=="right")return null;let G=yt({model:_.model,fieldKey:_.fieldKey,fontPx:h,measureText:d,placement:"beside",extentPx:e,minWidth:Ho,highlight:_.highlight,vectorKey:_.vectorKey,pagaKey:_.pagaKey});return x[z(P)]=Math.max(x[z(P)],go+G.width),g[R(P)]=Math.max(g[R(P)],G.height),G}),L=v.map((_,P)=>M[P]+_+E[P]+x[P]);a.forEach((_,P)=>{let G=z(P),fe=M[G]+(v[G]-e*n[P])/2;L[G]=Math.max(L[G],fe+_)});let B=i((_,P)=>yt({model:_.model,fieldKey:_.fieldKey,fontPx:h,measureText:d,placement:"below",extentPx:P,minWidth:Ho,highlight:_.highlight,vectorKey:_.vectorKey,pagaKey:_.pagaKey}),"planBelow");l.forEach((_,P)=>{if(_===null||_.side!=="below")return;let G=z(P);L[G]=Math.max(L[G],B(_,L[G]).width)}),l.forEach((_,P)=>{if(_===null||_.side!=="below")return;let G=B(_,L[z(P)]);F[P]=G,b[R(P)]=Math.max(b[R(P)],go+G.height)});let U=L.map(_=>w*2+_),j=S.map((_,P)=>w*2+y+k[P]+Math.max(e+_+b[P],g[P])),O=U.reduce((_,P)=>_+P,0),H=j.reduce((_,P)=>_+P,0),I=null,$=O,C=H;return s!==null&&u==="right"?(I=yt({model:s.model,fieldKey:s.fieldKey,fontPx:h,measureText:d,placement:"beside",extentPx:H-w*2-y-k[0],minWidth:_r(h),highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),$=O+Ot+I.width,C=Math.max(H,w+y+k[0]+I.height)):s!==null&&(I=yt({model:s.model,fieldKey:s.fieldKey,fontPx:h,measureText:d,placement:"below",extentPx:O-w*2,highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),$=Math.max(O,w*2+I.width),C=H+Ot+I.height),{plotHeight:e,axes:X,colAxisLeft:M,colAxisRight:E,colPlotWidth:v,rowAxisTop:k,rowAxisBottom:S,colWidths:U,rowHeights:j,gridWidth:O,gridHeight:H,plans:F,sharedPlan:I,contentWidth:$,contentHeight:C}}i(Ja,"composeGrid");function Sr({width:e,height:t,columns:o,views:n,plotAspects:a,panelAxes:r,title:l="",titleFontSizePx:s=Yo,includeLegend:u=!0,legendPosition:c="right",legendHighlight:h=null,legendVectorKeys:d=null,legendPagaKeys:w=null,fontSize:y,legendFontSizePx:M=12,fontFamily:E="Arial, Helvetica, sans-serif",measureText:v=null}){if(!Array.isArray(a)||a.length!==n.length)throw new TypeError("Grid figure layout requires one plot aspect per view.");if(!Array.isArray(r)||r.length!==n.length||r.some(K=>K!==null&&(typeof K!="object"||typeof K.bounds!="object"||K.bounds===null)))throw new TypeError("Grid figure layout requires what each panel's axes show, or null (figurePanelAxes).");if(h!==null&&(!Array.isArray(h.panels)||h.panels.length!==n.length))throw new TypeError("Grid figure layout requires whether each panel draws highlighted cells.");for(let K of a)if(!(typeof K=="number"&&Number.isFinite(K)&&K>0))throw new TypeError("A grid panel's plot aspect must be a finite positive number.");let x=v??Oo(E),k=String(l||"").trim(),S=k!=="",b=Er(s),g=Tr(M),z=S?bo:0,R=We,X=We+z,F=Math.max(1,Math.round(e)),L=Math.max(1,Math.round(t)),{cols:B,rows:U}=qa(n.length,o),j=Za(y),O=i(K=>h!==null&&h.panels[K]?h.entry:null,"highlightOf"),H=h!==null&&h.panels.some(Boolean)?h.entry:null;if(d!==null&&(!Array.isArray(d)||d.length!==n.length))throw new TypeError("Grid figure layout requires one vector field key (or null) per panel.");if(w!==null&&(!Array.isArray(w)||w.length!==n.length))throw new TypeError("Grid figure layout requires one PAGA graph key (or null) per panel.");let I=i(K=>u&&d!==null?d[K]??null:null,"vectorKeyOf"),$=i(K=>u&&w!==null?w[K]??null:null,"pagaKeyOf"),C=n.map((K,J)=>I(J)),_=n.map((K,J)=>$(J)),P=wr(C,ja),G=wr(_,Va),fe=u?rr(n):null,ve=n.every(K=>K.scientificState.legendModel==null),Xe=(C.every(K=>K===null)||P!==null)&&(_.every(K=>K===null)||G!==null),Le=fe!==null?{...fe,highlight:H,vectorKey:P,pagaKey:G}:u&&ve&&Xe&&(H!==null||P!==null||G!==null)?{fieldKey:null,model:null,highlight:H,vectorKey:P,pagaKey:G}:null,te=n.map((K,J)=>x(dr(K,J),y)),de=Ya;for(let K of a)de=Math.max(de,Ar/K);de=Math.ceil(de-bt);let Fe=i((K,J,we=Le)=>Ja({plotHeight:K,cols:B,rows:U,plotAspects:a,titleWidths:te,panelAxes:r,paneLegends:J,sharedLegend:we,legendPosition:c,metrics:j,legendFontPx:g,measure:x}),"compose"),Ae=i(K=>Math.max((We*2+K.contentWidth)/F,(We*2+z+K.contentHeight)/L),"overflowOf"),T=i((K,J,we=!0)=>Ae(Fe(K,J,we?Le:null))<=1+bt,"fitsAt"),Y=i((K,J=!0)=>{let we=i(le=>T(le,K,J),"fits"),Z=de;if(!we(Z))return Z;let se=Math.max(Z,L);if(we(se))return se;for(;se-Z>1;){let le=Math.floor((Z+se)/2);we(le)?Z=le:se=le}return Z},"largestFitting"),Q=Y(n.map(()=>null),!1),ne=n.map(()=>null);if(u&&Le===null){let K=n.map((we,Z)=>{let se=we.scientificState.legendModel??null,le=O(Z),q=I(Z),xe=$(Z);return se===null&&le===null&&q===null&&xe===null?null:{model:se,fieldKey:se===null?null:we.scientificState.fieldKey,highlight:le,vectorKey:q,pagaKey:xe}}),J=i(we=>K.map(Z=>Z===null?null:{...Z,side:we}),"sided");if(c==="right"){let we=K.map((Z,se)=>{if(Z===null)return null;let le=yt({model:Z.model,fieldKey:Z.fieldKey,fontPx:g,measureText:x,placement:"beside",extentPx:Q,minWidth:Ho,highlight:Z.highlight,vectorKey:Z.vectorKey,pagaKey:Z.pagaKey});return{...Z,side:le.width<=Q*a[se]?"right":"below"}});ne=re([we,J("right"),J("below")])}else ne=J("below")}function ue(K){return Math.max(Y(K),Math.min(Q,Math.ceil(Q*Ha-bt)),de)}i(ue,"heightFor");function re(K){let J=null;for(let we of K){let Z=ue(we),se=Math.max(1,Ae(Fe(Z,we)));if(se<=1+bt)return we;(J===null||se<J.overflow-bt||Math.abs(se-J.overflow)<=bt&&Z>J.plotHeight)&&(J={arrangement:we,plotHeight:Z,overflow:se})}return J.arrangement}i(re,"arrangementOf");let ie=ue(ne),V=Fe(ie,ne),{plotHeight:Se}=V,{padding:Ee,header:pe}=j,be=[],Ne=R;for(let K of V.colWidths)be.push(Ne),Ne+=K;let Ie=[],Re=X;for(let K of V.rowHeights)Ie.push(Re),Re+=K;let ge=n.map((K,J)=>{let we=J%B,Z=Math.floor(J/B),se=be[we],le=Ie[Z],q=Se*a[J],xe=se+Ee+V.colAxisLeft[we],oe={x:xe+(V.colPlotWidth[we]-q)/2,y:le+Ee+pe+V.rowAxisTop[Z],width:q,height:Se},me=ne[J],Be=V.plans[J],Ze=null;return me!==null&&me.side==="right"?Ze={x:xe+V.colPlotWidth[we]+V.colAxisRight[we]+go,y:oe.y,width:Be.width,height:Be.height}:me!==null&&(Ze={x:se+Ee,y:oe.y+Se+V.rowAxisBottom[Z]+go,width:Be.width,height:Be.height}),{legendModel:me?.model??null,legendFieldKey:me?.fieldKey??null,legendPlan:me===null?null:Be,legendSide:me?.side??null,labelX:oe.x,labelY:le+Ee+Math.min(y,pe),panelRect:{x:se+1,y:le+1,width:V.colWidths[we]-2,height:V.rowHeights[Z]-2},plotRect:oe,axes:V.axes[J],legendRect:Ze,vectorKeyInLegend:I(J)!==null&&(me!==null&&me.vectorKey!==null||Le!==null&&Le.vectorKey!==null),pagaKeyInLegend:$(J)!==null&&(me!==null&&me.pagaKey!==null||Le!==null&&Le.pagaKey!==null)}}),Me=null;V.sharedPlan!==null&&(Me=c==="right"?{x:R+V.gridWidth+Ot,y:X+Ee+pe+V.rowAxisTop[0],width:V.sharedPlan.width,height:V.sharedPlan.height}:{x:R+Ee,y:X+V.gridHeight+Ot,width:V.sharedPlan.width,height:V.sharedPlan.height});let Pe=S?x(k,b):0,De=Math.ceil(Math.max(R+V.contentWidth,We+Pe)+We-bt),Oe=Math.ceil(X+V.contentHeight+We-bt);return{outerPadding:We,totalWidth:De,totalHeight:Oe,plotHeight:Se,titleFontPx:b,titleRect:S?{x:We,y:We,width:De-We*2,height:bo}:null,sharedLegend:Le,sharedLegendRect:Me,sharedLegendPlan:V.sharedPlan,panes:ge}}i(Sr,"computeGridFigureLayout");function el(e,{includeLegend:t=e.options.includeLegend}={}){let o=e.options,n=e.views,a=o.crop,r=fr(n,o.includeAxes),l=n.map((y,M)=>{if(!r[M])return null;let E=ur({renderState:y.renderState,crop:a,dimension:y.scientificState.dimensionLevel,cameraState:y.cameraState,normTransform:y.scientificState.normTransform});return E===null?null:{bounds:E,xLabel:o.xLabel,yLabel:o.yLabel,tickFontPx:o.tickFontSizePx,labelFontPx:o.axisLabelFontSizePx}}),s=t?jn(e):null,u=n.map(y=>t&&y.data?.vectorField?vr(y.data.vectorField):null),c=n.map(y=>t&&y.data?.paga?Hn(y.data.paga):null),h=n.map(y=>Un({renderState:y.renderState,crop:a})),d={width:e.width,height:e.height,title:e.title.trim(),titleFontSizePx:o.titleFontSizePx,includeLegend:t,legendPosition:o.legendPosition,legendFontSizePx:o.legendFontSizePx,fontFamily:o.fontFamily};if(n.length===1){let y=n[0].scientificState,M={...d,plotAspect:h[0],axes:l[0],legendModel:t?y.legendModel:null,legendFieldKey:t?y.fieldKey:null,legendHighlight:s?.entry??null,legendVectorKey:u[0],legendPagaKey:c[0]};return{single:e.height===null?Qa(M):kr(M),grid:null}}let w={...d,columns:e.gridColumns,views:n,plotAspects:h,panelAxes:l,legendHighlight:s,legendVectorKeys:u,legendPagaKeys:c,fontSize:o.fontSizePx};return{single:null,grid:e.height===null?ei(w):Sr(w)}}i(el,"computeFigureLayout");function Rr(e,t){return e.totalWidth>=t?e:{...e,totalWidth:t,titleRect:e.titleRect===null?null:{...e.titleRect,width:t-e.outerPadding*2}}}i(Rr,"widenTo");function Qa(e){let t=Mr(e);if(t.totalWidth<=Math.round(e.width)||e.legendPosition!=="right"||t.legendRect===null)return{...t,legendMovedBelow:!1};let o=Mr({...e,legendPosition:"bottom"});return o.totalWidth<t.totalWidth?{...o,legendMovedBelow:!0}:{...t,legendMovedBelow:!1}}i(Qa,"fillSingleViewWidth");function Mr(e){let t=Math.max(1,Math.round(e.width)),o=e.plotAspect,n=Math.min(Ar,t),a=i(s=>kr({...e,width:s,height:Math.max(1,Math.ceil(s/o))}),"at"),r=t;for(;;){let s=a(r),u=s.totalWidth-t;if(u<=0)return Rr(s,t);let c=Math.min(r-1,r-u);if(c<n)break;r=c}let l=null;for(let s=n;;s=Math.min(t,Math.ceil(s*1.25))){let u=a(s);if((l===null||u.totalWidth<l.totalWidth)&&(l=u),s>=t)break}return l}i(Mr,"fillWithLegendAsAsked");function ei(e){let t=Math.max(1,Math.round(e.width)),o=Math.ceil(t/Math.min(...e.plotAspects))*Math.max(1,e.views.length);return Rr(Sr({...e,height:o+t}),t)}i(ei,"fillGridWidth");function wo(e){return Number(e)*180/Math.PI}i(wo,"toDegrees");function Mo(e){let t=Number(e);if(!Number.isFinite(t))return 0;for(;t<=-180;)t+=360;for(;t>180;)t-=360;return t}i(Mo,"normalizeDegrees");function Bt(e,t){let o=e,n=t[0],a=t[1],r=t[2];return[o[0]*n+o[4]*a+o[8]*r,o[1]*n+o[5]*a+o[9]*r,o[2]*n+o[6]*a+o[10]*r]}i(Bt,"transformDirection");function $r(e,t){return Math.sqrt(e*e+t*t)||1}i($r,"length2");function ti(e,t,o,n,a,r){let l=Ue(r,0,Math.min(n,a)/2);if(typeof e.roundRect=="function"){e.beginPath(),e.roundRect(t,o,n,a,l);return}e.beginPath(),e.moveTo(t+l,o),e.arcTo(t+n,o,t+n,o+a,l),e.arcTo(t+n,o+a,t,o+a,l),e.arcTo(t,o+a,t,o,l),e.arcTo(t,o,t+n,o,l),e.closePath()}i(ti,"beginRoundRectPath");function Lr(e,t){if(typeof t!="number"||!Number.isFinite(t)||t<=0)throw new TypeError("Orientation indicator plotScale must be a finite positive number.");return{x:0,y:0,width:e.width/t,height:e.height/t}}i(Lr,"viewportFrameOf");function Fr(e){let t=po(e,"Orientation-indicator camera state"),o=t.navigationMode;if(o==="orbit"){let n=t.orbit.theta,a=t.orbit.phi,r=Mo(wo(n)),l=Ue(Mo(90-wo(a)),-90,90);return[`az ${r.toFixed(0)}°`,`el ${l.toFixed(0)}°`]}if(o==="free"){let n=t.freefly.yaw,a=t.freefly.pitch,r=Mo(wo(n)),l=Ue(Mo(wo(a)),-90,90);return[`yaw ${r.toFixed(0)}°`,`pit ${l.toFixed(0)}°`]}return[]}i(Fr,"getAngleLines");function sl({plotRect:e,plotScale:t,viewMatrix:o,cameraState:n,fontFamily:a="Arial, Helvetica, sans-serif",fontSize:r=11,sizePx:l=null,marginPx:s=null,padPx:u=null,ink:c=xt}){let h=c.surfaceInk;if(!e||!o)return"";let d=Lr(e,t),w=Ue(Math.round(Number(r)||11),6,48),y=Ue(Math.round(Number.isFinite(s)?s:w*.9),8,18),M=Math.floor(Math.min(d.width,d.height)-y*2);if(!Number.isFinite(M)||M<50)return"";let E=Number.isFinite(l)?l:w*6.5,v=Ue(Math.round(E),76,Math.min(160,M)),x=Ue(Math.round(Number.isFinite(u)?u:w*.7),6,Math.max(6,Math.round(v*.18))),k=Math.max(2,Math.round(w/5)),S=Ue(Math.round(w*.55),6,10),b=d.x+d.width-v-y,g=d.y+y,z=b+v/2,R=Fr(n),X=Math.max(10,Math.round(w*1.15)),F=R.length?R.length*X+4:0,L=Math.max(1,v-x*2-F),B=g+x+L/2,U=Math.max(10,Math.min(v-x*2,L)*.38),j=Bt(o,[1,0,0]),O=Bt(o,[0,1,0]),H=Bt(o,[0,0,1]),I=[{name:"X",v:j,color:"#ef4444"},{name:"Y",v:O,color:"#22c55e"},{name:"Z",v:H,color:"#3b82f6"}];I.sort((C,_)=>(_.v[2]||0)-(C.v[2]||0));let $=[];$.push(`<g transform="translate(${e.x} ${e.y}) scale(${t})" font-family="${ce(a)}" font-size="${w}" fill="${ce(h)}">`),$.push(`<rect x="${b}" y="${g}" width="${v}" height="${v}" rx="${S}" fill="${c.surface}" fill-opacity="0.85" stroke="${c.frame}" stroke-width="1"/>`);for(let C of I){let _=C.v[0],P=C.v[1],G=C.v[2],fe=$r(_,P),ve=_/fe*U,Xe=-P/fe*U,Le=Ue(.35+(1-(G+1)/2)*.65,.35,1),te=z+ve,de=B+Xe,Fe=ve/Math.max(1e-6,U),Ae=Xe/Math.max(1e-6,U),T=Ue(Math.round(w*.55),5,10),Y=te+Fe*T,Q=de+Ae*T,ne=Fe>.25?"start":Fe<-.25?"end":"middle";$.push(`<line x1="${z}" y1="${B}" x2="${te}" y2="${de}" stroke="${C.color}" stroke-width="${k}" stroke-linecap="round" opacity="${Le.toFixed(3)}"/>`),$.push(`<text x="${Y}" y="${Q}" text-anchor="${ne}" dominant-baseline="middle" fill="${C.color}" font-weight="600" opacity="${Le.toFixed(3)}" stroke="none">${C.name}</text>`)}if(R.length){let C=g+v-x;for(let _=0;_<R.length;_++){let P=C-(R.length-1-_)*X;$.push(`<text x="${b+v/2}" y="${P}" text-anchor="middle" fill="${c.surfaceInk}" stroke="none">${ce(R[_])}</text>`)}}return $.push("</g>"),$.join("")}i(sl,"renderSvgOrientationIndicator");function ll({ctx:e,plotRect:t,plotScale:o,viewMatrix:n,cameraState:a,fontFamily:r="Arial, Helvetica, sans-serif",fontSize:l=11,sizePx:s=null,marginPx:u=null,padPx:c=null,ink:h=xt}){if(!e||!t||!n)return;let d=Lr(t,o),w=Ue(Math.round(Number(l)||11),6,48),y=Ue(Math.round(Number.isFinite(u)?u:w*.9),8,18),M=Math.floor(Math.min(d.width,d.height)-y*2);if(!Number.isFinite(M)||M<50)return;let E=Number.isFinite(s)?s:w*6.5,v=Ue(Math.round(E),76,Math.min(160,M)),x=Ue(Math.round(Number.isFinite(c)?c:w*.7),6,Math.max(6,Math.round(v*.18))),k=Math.max(2,Math.round(w/5)),S=Ue(Math.round(w*.55),6,10),b=d.x+d.width-v-y,g=d.y+y,z=b+v/2,R=Fr(a),X=Math.max(10,Math.round(w*1.15)),F=R.length?R.length*X+4:0,L=Math.max(1,v-x*2-F),B=g+x+L/2,U=Math.max(10,Math.min(v-x*2,L)*.38),j=Bt(n,[1,0,0]),O=Bt(n,[0,1,0]),H=Bt(n,[0,0,1]),I=[{name:"X",v:j,color:"#ef4444"},{name:"Y",v:O,color:"#22c55e"},{name:"Z",v:H,color:"#3b82f6"}];I.sort(($,C)=>(C.v[2]||0)-($.v[2]||0)),e.save(),e.translate(t.x,t.y),e.scale(o,o),e.globalAlpha=.85,e.fillStyle=h.surface,e.strokeStyle=h.frame,e.lineWidth=1,ti(e,b,g,v,v,S),e.fill(),e.globalAlpha=1,e.stroke();for(let $ of I){let C=$.v[0],_=$.v[1],P=$.v[2],G=$r(C,_),fe=C/G*U,ve=-_/G*U,Xe=Ue(.35+(1-(P+1)/2)*.65,.35,1),Le=z+fe,te=B+ve;e.globalAlpha=Xe,e.strokeStyle=$.color,e.lineWidth=k,e.beginPath(),e.moveTo(z,B),e.lineTo(Le,te),e.stroke();let de=fe/Math.max(1e-6,U),Fe=ve/Math.max(1e-6,U),Ae=Ue(Math.round(w*.55),5,10),T=Le+de*Ae,Y=te+Fe*Ae;e.fillStyle=$.color,e.font=`600 ${w}px ${r}`,e.textAlign=de>.25?"left":de<-.25?"right":"center",e.textBaseline="middle",e.fillText($.name,T,Y)}if(e.globalAlpha=1,R.length){e.fillStyle=h.surfaceInk,e.font=`${w}px ${r}`,e.textAlign="center",e.textBaseline="alphabetic";let $=g+v-x;for(let C=0;C<R.length;C++){let _=$-(R.length-1-C)*X;e.fillText(R[C],b+v/2,_)}}e.restore()}i(ll,"drawCanvasOrientationIndicator");function zr(e){return{points:!!e?.points,labels:!!e?.labels}}i(zr,"normalizeFlags");function Cr(e,t){if(!Array.isArray(e)||!Number.isFinite(t))return"";let o=e[t];return o==null?"":String(o)}i(Cr,"getLabelAtIndex");function ml({positions:e,colors:t,labelTexts:o=null,flags:n=null,renderState:a,plotRect:r,pointDiameterViewportPx:l,crop:s=null,fontFamily:u="Arial, Helvetica, sans-serif",labelFontSizePx:c=12,labelColor:h="#111",haloColor:d="#ffffff"}){let w=zr(n);if(!w.points&&!w.labels||!e||!t||!a?.mvpMatrix)return"";let y=Math.max(6,Math.round(Number(c)||12)),M=Math.max(1.5,Math.round(y*.28)),E=ce(h),v=[];return v.push(`<g font-family="${ce(u)}" fill="${ce(h)}">`),Bo({positions:e,dimension:3,colors:t,colorAlpha:"opacity",transparency:null,renderState:a,plotRect:r,pointDiameterViewportPx:l,lodMembership:null,crop:s,sortByDepth:!1,onPoint:i((x,k,S,b,g,z,R,X)=>{if(!(z<Lo)){if(w.points){let F=`rgb(${S},${b},${g})`,L=Math.max(.5,Math.min(2.5,R*.18));z>=.999?v.push(`<circle cx="${x.toFixed(2)}" cy="${k.toFixed(2)}" r="${R.toFixed(2)}" fill="${F}" stroke="${E}" stroke-width="${L.toFixed(2)}"/>`):v.push(`<circle cx="${x.toFixed(2)}" cy="${k.toFixed(2)}" r="${R.toFixed(2)}" fill="${F}" fill-opacity="${z.toFixed(3)}" stroke="${E}" stroke-width="${L.toFixed(2)}" stroke-opacity="${z.toFixed(3)}"/>`)}if(w.labels){let F=Cr(o,X);if(!F)return;let L=ce(F),B=x.toFixed(2),U=k.toFixed(2);v.push(`<text x="${B}" y="${U}" font-size="${y}" text-anchor="middle" dy="0.35em" stroke="${ce(d)}" stroke-width="${M}" stroke-linejoin="round" fill="none">${L}</text>`),v.push(`<text x="${B}" y="${U}" font-size="${y}" text-anchor="middle" dy="0.35em" fill="${ce(h)}">${L}</text>`)}}},"onPoint")}),v.push("</g>"),v.join("")}i(ml,"renderSvgCentroidOverlay");function xl({ctx:e,positions:t,colors:o,labelTexts:n=null,flags:a=null,renderState:r,plotRect:l,pointDiameterViewportPx:s,crop:u=null,fontFamily:c="Arial, Helvetica, sans-serif",labelFontSizePx:h=12,labelColor:d="#111",haloColor:w="rgba(255,255,255,0.95)"}){let y=zr(a);if(!y.points&&!y.labels||!e||!t||!o||!r?.mvpMatrix)return;let M=Math.max(6,Math.round(Number(h)||12)),E=Math.max(1,Math.round(M*.28)),v=Ct(d),x=v===null?[17,17,17]:v.map(k=>Math.round(k*255));e.save(),e.font=`${M}px ${c}`,e.textAlign="center",e.textBaseline="alphabetic",Bo({positions:t,dimension:3,colors:o,colorAlpha:"opacity",transparency:null,renderState:r,plotRect:l,pointDiameterViewportPx:s,lodMembership:null,crop:u,sortByDepth:!1,onPoint:i((k,S,b,g,z,R,X,F)=>{if(!(R<Lo)&&(y.points&&(e.fillStyle=`rgba(${b},${g},${z},${R})`,e.beginPath(),e.arc(k,S,X,0,Math.PI*2),e.fill(),e.strokeStyle=`rgba(${x[0]},${x[1]},${x[2]},${R})`,e.lineWidth=Math.max(.5,Math.min(2.5,X*.18)),e.stroke()),y.labels)){let L=Cr(n,F);if(!L)return;e.lineWidth=E,e.strokeStyle=w,e.fillStyle=d,e.strokeText(L,k,S+M*.35),e.fillText(L,k,S+M*.35)}},"onPoint")}),e.restore()}i(xl,"drawCanvasCentroidOverlay");var jo=64,Vo=40,Nr=24,Pr=12,Ir=.5/255,Dr=Math.log(it.ratio);function _o(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}i(_o,"mixRgb");function qo(e){if(e===0)return 1/0;let t=0,o=Math.abs(e);for(;o%it.ratio===0&&t<64;)o/=it.ratio,t+=1;return t}i(qo,"divisibilityDepth");function Br({appearance:e,renderState:t,plotRect:o,crop:n=null,surface:a}){let r=t?.backdrop;if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16||!Array.isArray(t.cameraPosition)||r===null||typeof r!="object")throw new TypeError("Studio backdrop export requires exact matrices, the camera position, and the pane backdrop.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Studio backdrop export requires a positive plot rectangle.");if(!Array.isArray(a?.rgb)||a.rgb.length!==3||typeof a.viewerPaper!="boolean")throw new TypeError("Studio backdrop export requires the resolved figure surface.");let l=e.palette,s=zo(l.ink),u=zo(l.glow),c=a.rgb,h=t.mvpMatrix,d=t.cameraPosition,w=r.pixelRatio,y=yo({renderState:t,plotRect:o,crop:n}),{viewportW:M,viewportH:E,srcX0:v,srcY0:x,srcW:k,srcH:S,scale:b}=y,g=vo(h);if(g===null)return null;let z=r.glowCenterX,R=Math.max(1-z,.001),X=a.viewerPaper,F=Rn(r.planarity,{}),L=F.floor,B=Ln(h,d,r,{}),U=B.gate*l.poolAlpha*L,j=B.axisAX*B.axisBY-B.axisBX*B.axisAY,O=i((T,Y)=>{let Q=T/M*2-1,ne=1-Y/E*2,ue=c;if(X){let re=Math.hypot((Q-z)/R,ne);ue=_o(ue,u,uo(re))}if(U>0){let re=Q-B.centerX,ie=ne-B.centerY,V=(B.axisBY*re-B.axisBX*ie)/j,Se=(-B.axisAY*re+B.axisAX*ie)/j;ue=_o(ue,s,uo(Math.hypot(V,Se))*U)}return ue},"baseAt"),H=i(T=>Math.max(Math.abs(s[0]-T[0]),Math.abs(s[1]-T[1]),Math.abs(s[2]-T[2])),"contrastAt"),I=i((T,Y)=>T[0]*Y[0]+T[1]*Y[1]+T[2]*Y[2],"dot3"),$=[];if(L>0&&$.push({normal:[0,1,0],offset:r.floorY,u:[1,0,0],v:[0,0,1],weight:L,lineMix:1,dotMix:0,surface:Fo.floor,floor:!0}),F.backdrop>0){let T=$n(t.viewMatrix,r,{});$.push({normal:[T.normalX,T.normalY,T.normalZ],offset:T.offset,u:[T.uX,T.uY,T.uZ],v:[T.vX,T.vY,T.vZ],weight:F.backdrop,lineMix:0,dotMix:1,surface:Fo.backdrop,floor:!1})}let C=i((T,Y,Q)=>[T.normal[0]*T.offset+T.u[0]*Y+T.v[0]*Q,T.normal[1]*T.offset+T.u[1]*Y+T.v[1]*Q,T.normal[2]*T.offset+T.u[2]*Y+T.v[2]*Q],"pointOn"),_=i((T,Y)=>{let Q=Y[0]-d[0],ne=Y[1]-d[1],ue=Y[2]-d[2],re=Math.hypot(Q,ne,ue);if(!(re>0))return 0;if(T.floor)return T.weight*Sn(Math.hypot(Y[0]-r.stageX,Y[2]-r.stageZ))*No(-ne/re)*Po(d[1]-T.offset);let ie=T.offset-I(T.normal,d),V=I(T.normal,[Q,ne,ue]);return ie*V<0?0:T.weight*No(Math.abs(V)/re)*Po(Math.abs(ie))},"fadeAt"),P=i((T,Y)=>{let Q=1e-4*Math.max(1,Math.hypot(Y[0]-d[0],Y[1]-d[1],Y[2]-d[2])),ne=y.clipToViewport(Qe(h,Y)),ue=Y.map((Re,ge)=>Re+T.u[ge]*Q),re=Y.map((Re,ge)=>Re+T.v[ge]*Q),ie=y.clipToViewport(Qe(h,ue)),V=y.clipToViewport(Qe(h,re));if(ne===null||ie===null||V===null)return null;let Se=(ie.x-ne.x)/Q,Ee=(ie.y-ne.y)/Q,pe=(V.x-ne.x)/Q,be=(V.y-ne.y)/Q,Ne=Math.abs(Se*be-pe*Ee);if(!(Ne>0))return null;let Ie=Math.max(Math.hypot(pe,be)/Ne,Math.hypot(Se,Ee)/Ne);return{screen:ne,footprint:Ie,level:kn(T.surface,Ie,w)}},"footprintAt"),G=[],fe=[];for(let T of $){let Y=[];for(let pe=0;pe<=Vo;pe++)for(let be=0;be<=jo;be++){let Ne=v+k*be/jo,Ie=x+S*pe/Vo,Re=Ne/M*2-1,ge=1-Ie/E*2,Me=[g[0]*Re+g[4]*ge+g[8]+g[12],g[1]*Re+g[5]*ge+g[9]+g[13],g[2]*Re+g[6]*ge+g[10]+g[14],g[3]*Re+g[7]*ge+g[11]+g[15]];if(!(Math.abs(Me[3])>0))continue;let Pe=[Me[0]/Me[3]-d[0],Me[1]/Me[3]-d[1],Me[2]/Me[3]-d[2]],De=I(T.normal,Pe);if(Math.abs(De)<1e-12)continue;let Oe=(T.offset-I(T.normal,d))/De;if(!(Oe>0))continue;let K=[d[0]+Pe[0]*Oe,d[1]+Pe[1]*Oe,d[2]+Pe[2]*Oe];if(_(T,K)<=0)continue;let J=P(T,K);J!==null&&Y.push({u:I(K,T.u),v:I(K,T.v),footprint:J.footprint,visibleFrom:Math.ceil(Math.log(it.fadeInFraction*T.surface.minCellCssPx*w*J.footprint/it.base)/Dr-1e-9)})}if(Y.length===0)continue;let Q=1/0,ne=1/0,ue=-1/0,re=1/0,ie=-1/0;for(let pe of Y)Q=Math.min(Q,pe.visibleFrom),ne=Math.min(ne,pe.u),ue=Math.max(ue,pe.u),re=Math.min(re,pe.v),ie=Math.max(ie,pe.v);let V=T.floor?2*Mt.outerRadius:Math.max(ue-ne,ie-re),Se=Math.max(Q,Math.ceil(Math.log(Math.max(V,it.base)/it.base)/Dr)+1),Ee=Math.max(k/jo,S/Vo);for(let pe=Q;pe<=Se;pe++){let be=Tn(pe),Ne=1/0,Ie=-1/0,Re=1/0,ge=-1/0,Me=0;for(let Z of Y)Z.visibleFrom>pe||(Ne=Math.min(Ne,Z.u),Ie=Math.max(Ie,Z.u),Re=Math.min(Re,Z.v),ge=Math.max(ge,Z.v),Me=Math.max(Me,1.5*Ee*Z.footprint));if(!(Ie>=Ne))continue;Ne-=Me,Ie+=Me,Re-=Me,ge+=Me,T.floor&&(Ne=Math.max(Ne,r.stageX-Mt.outerRadius),Ie=Math.min(Ie,r.stageX+Mt.outerRadius),Re=Math.max(Re,r.stageZ-Mt.outerRadius),ge=Math.min(ge,r.stageZ+Mt.outerRadius));let Pe=Math.ceil(Ne/be),De=Math.floor(Ie/be),Oe=Math.ceil(Re/be),K=Math.floor(ge/be);if(De<Pe||K<Oe)continue;let J=pe===Se,we=i(Z=>J||Z%it.ratio!==0,"ownsIndex");if(T.lineMix>0)for(let[Z,se,le,q,xe]of[[!0,Pe,De,Re,ge],[!1,Oe,K,Ne,Ie]])for(let oe=se;oe<=le;oe++){if(!we(oe))continue;let me=oe*be,Be=pe+qo(oe);ve(T,Z,me,Be,q,xe)}if(T.dotMix>0){let Z=[],se=0;for(let q of Y){if(q.visibleFrom>pe)continue;let xe=1.5*Ee*q.footprint,oe=Math.max(Pe,Math.ceil((q.u-xe)/be)),me=Math.min(De,Math.floor((q.u+xe)/be)),Be=Math.max(Oe,Math.ceil((q.v-xe)/be)),Ze=Math.min(K,Math.floor((q.v+xe)/be));me<oe||Ze<Be||(Z.push(oe,me,Be,Ze),se+=(me-oe+1)*(Ze-Be+1))}let le=i((q,xe)=>{let oe=qo(q);for(let me of xe)!J&&oe>0&&me%it.ratio===0||Xe(T,q*be,me*be,pe+Math.min(oe,qo(me)))},"emitRow");if((De-Pe+1)*(K-Oe+1)<=se){let q=[];for(let xe=Oe;xe<=K;xe++)q.push(xe);for(let xe=Pe;xe<=De;xe++)le(xe,q)}else{let q=new Map;for(let oe=0;oe<Z.length;oe+=4)for(let me=Z[oe];me<=Z[oe+1];me++){let Be=q.get(me);Be===void 0&&(Be=new Set,q.set(me,Be));for(let Ze=Z[oe+2];Ze<=Z[oe+3];Ze++)Be.add(Ze)}let xe=i((oe,me)=>oe-me,"ascending");for(let oe of[...q.keys()].sort(xe))le(oe,[...q.get(oe)].sort(xe))}}}}function ve(T,Y,Q,ne,ue,re){let ie=ue,V=re;if(T.floor){let se=Y?r.stageX:r.stageZ,le=Y?r.stageZ:r.stageX,q=Mt.outerRadius**2-(Q-se)**2;if(!(q>0))return;let xe=Math.sqrt(q);ie=Math.max(ie,le-xe),V=Math.min(V,le+xe)}if(!(V>ie))return;let Se=i(se=>Y?C(T,Q,se):C(T,se,Q),"pointAt"),Ee=Se(ie),pe=Se(V),be=xo(Qe(h,Ee),Qe(h,pe));if(be===null)return;let Ne=vt(Ee,pe,be[0]),Ie=vt(Ee,pe,be[1]),Re=[],ge=0,Me=0,Pe=!1;for(let se=0;se<=Nr;se++){let le=vt(Ne,Ie,se/Nr),q=P(T,le);if(q===null)return;let xe=Co({coarsestLevel:ne,level:q.level,footprint:q.footprint,pixelRatio:w,surface:T.surface,minorAlpha:l.lineMinorAlpha,majorAlpha:l.lineMajorAlpha}),oe=_(T,le)*T.lineMix*xe.strength,me=O(q.screen.x,q.screen.y);oe*H(me)>=Ir&&(Pe=!0),oe>ge&&(ge=oe,Me=xe.majorness),Re.push({plot:y.viewportToPlot(q.screen.x,q.screen.y),color:ct(_o(me,s,oe))})}if(!Pe)return;let De=Re[0].plot,Oe=Re[Re.length-1].plot,K=Oe.x-De.x,J=Oe.y-De.y,we=K*K+J*J;if(!(we>0))return;let Z=mt.lineWidthCssPx+(mt.majorLineWidthCssPx-mt.lineWidthCssPx)*Me;G.push({x1:De.x,y1:De.y,x2:Oe.x,y2:Oe.y,widthPx:Z*w*b,stops:Re.map(se=>({offset:Math.min(1,Math.max(0,((se.plot.x-De.x)*K+(se.plot.y-De.y)*J)/we)),color:se.color}))})}i(ve,"emitRule");function Xe(T,Y,Q,ne){let ue=C(T,Y,Q),re=P(T,ue);if(re===null)return;let ie=mt.majorDotRadiusCssPx*w;if(re.screen.x<v-ie||re.screen.x>v+k+ie||re.screen.y<x-ie||re.screen.y>x+S+ie)return;let V=Co({coarsestLevel:ne,level:re.level,footprint:re.footprint,pixelRatio:w,surface:T.surface,minorAlpha:l.dotMinorAlpha,majorAlpha:l.dotMajorAlpha}),Se=_(T,ue)*T.dotMix*V.strength,Ee=O(re.screen.x,re.screen.y);if(Se*H(Ee)<Ir)return;let pe=mt.dotRadiusCssPx+(mt.majorDotRadiusCssPx-mt.dotRadiusCssPx)*V.majorness,be=y.viewportToPlot(re.screen.x,re.screen.y);fe.push({cx:be.x,cy:be.y,r:pe*w*b,color:ct(_o(Ee,s,Se))})}i(Xe,"emitDot");let Le=.5*M*b,te=-.5*E*b,de=i((T,Y,Q,ne,ue,re)=>{let ie=y.viewportToPlot((T*.5+.5)*M,(.5-Y*.5)*E);return[Q*Le,ne*te,ue*Le,re*te,ie.x,ie.y]},"ellipseMatrix"),Fe=i((T,Y)=>{let Q=[];for(let ne=0;ne<=Pr;ne++){let ue=ne/Pr;Q.push({offset:ue,color:T,opacity:uo(ue)*Y})}return Q},"falloffStops"),Ae=[];return X&&Ae.push({matrix:de(z,0,R,0,0,1),stops:Fe(ct(u),1)}),U>0&&Ae.push({matrix:de(B.centerX,B.centerY,B.axisAX,B.axisAY,B.axisBX,B.axisBY),stops:Fe(ct(s),U)}),Ae.length===0&&G.length===0&&fe.length===0?null:{kind:"studio",rect:{x:o.x,y:o.y,width:o.width,height:o.height},gradients:Ae,segments:G,dots:fe}}i(Br,"buildStudioBackdropModel");function Or(e){return e.map(t=>`<stop offset="${t.offset.toFixed(4)}" stop-color="${t.color}"`+(t.opacity===void 0?"":` stop-opacity="${t.opacity.toFixed(5)}"`)+"/>").join("")}i(Or,"formatStops");function Ur(e,t){if(typeof t!="string"||!/^[A-Za-z][\w-]*$/.test(t))throw new TypeError("Studio backdrop SVG requires an exact element-id prefix.");let o=[],n=[],{rect:a}=e;if(e.gradients.forEach((r,l)=>{let s=`${t}-tone-${l}`;o.push(`<radialGradient id="${s}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${r.matrix.map(u=>u.toFixed(4)).join(" ")})">${Or(r.stops)}</radialGradient>`),n.push(`<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" fill="url(#${s})"/>`)}),e.segments.length>0&&(n.push('<g fill="none" stroke-linecap="butt">'),e.segments.forEach((r,l)=>{let s=`${t}-rule-${l}`;o.push(`<linearGradient id="${s}" gradientUnits="userSpaceOnUse" x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}">${Or(r.stops)}</linearGradient>`),n.push(`<line x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}" stroke="url(#${s})" stroke-width="${r.widthPx.toFixed(3)}"/>`)}),n.push("</g>")),e.dots.length>0){n.push('<g stroke="none">');for(let r of e.dots)n.push(`<circle cx="${r.cx.toFixed(2)}" cy="${r.cy.toFixed(2)}" r="${r.r.toFixed(3)}" fill="${r.color}"/>`);n.push("</g>")}return'<g class="cellucid-studio-backdrop">'+(o.length>0?`<defs>${o.join("")}</defs>`:"")+n.join("")+"</g>"}i(Ur,"renderSvgStudioBackdrop");function oi(e,t){if(t===void 0)return e;let[o,n,a]=Cn(e);return`rgba(${o}, ${n}, ${a}, ${t})`}i(oi,"canvasColor");function Wr({ctx:e,model:t}){e.save();let{rect:o}=t;for(let n of t.gradients){e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.transform(...n.matrix);let a=e.createRadialGradient(0,0,0,0,0,1);for(let r of n.stops)a.addColorStop(r.offset,oi(r.color,r.opacity));e.fillStyle=a,e.fill(),e.restore()}e.lineCap="butt";for(let n of t.segments){let a=e.createLinearGradient(n.x1,n.y1,n.x2,n.y2);for(let r of n.stops)a.addColorStop(r.offset,r.color);e.beginPath(),e.moveTo(n.x1,n.y1),e.lineTo(n.x2,n.y2),e.strokeStyle=a,e.lineWidth=n.widthPx,e.stroke()}for(let n of t.dots)e.beginPath(),e.arc(n.cx,n.cy,n.r,0,Math.PI*2),e.fillStyle=n.color,e.fill();e.restore()}i(Wr,"drawCanvasStudioBackdrop");var ni=.35,ri=.16,ai=.6,ii=.58,si=.5,li=.18,ci=.65,fi=.32,ui=.03,hi=.55,di=.55,Zo=Object.freeze([.2126,.7152,.0722]),pi=5,mi=.5,xi=.5*1.2,yi=1.4,vi=1.55,bi=-.2,gi=.05,wi=.01,Mi=Object.freeze(["x","y","z"]),_i=Object.freeze([Object.freeze({key:"bottom",fixedAxis:1,fixedSign:-1,axisA:0,axisB:2}),Object.freeze({key:"top",fixedAxis:1,fixedSign:1,axisA:0,axisB:2}),Object.freeze({key:"back",fixedAxis:2,fixedSign:-1,axisA:0,axisB:1}),Object.freeze({key:"front",fixedAxis:2,fixedSign:1,axisA:0,axisB:1}),Object.freeze({key:"left",fixedAxis:0,fixedSign:-1,axisA:1,axisB:2}),Object.freeze({key:"right",fixedAxis:0,fixedSign:1,axisA:1,axisB:2})]),Ai=0,Ei=1,Ti=2,ki=3;function Si(e,t,o){let n=Math.max(0,Math.min(1,(o-e)/(t-e)));return n*n*(3-2*n)}i(Si,"smoothstep");function Jo(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}i(Jo,"mixRgb");function Ut(e,t){if(!Array.isArray(e)&&!(e instanceof Float32Array)||e.length!==3||Array.from(e).some(o=>!Number.isFinite(o)||o<0||o>1))throw new TypeError(`${t} must contain exactly three 0..1 numbers.`);return[e[0],e[1],e[2]]}i(Ut,"assertRgb01");function Ri(e,t){let o=Math.round(e/t);if(o<1||Math.abs(o*t-e)>1e-6)throw new RangeError("Reference grid spacing must divide the grid half-extent exactly.");let n=[];for(let a=-o;a<=o;a++){let r=a===0,l=Math.abs(a)===o,s=a%pi===0,u=Ai;r?u=ki:l?u=Ti:s&&(u=Ei),n.push({coordinate:a*t,minor:!0,major:s,frame:l,origin:r,rank:u})}return n}i(Ri,"enumerateRuleCoordinates");function $i({rule:e,strengths:t,lineWidth:o,lineColor:n,axisColor:a,surfaceRgb:r,effectiveOpacity:l}){let s=[{half:mi,strength:t.minor,axis:!1}];e.major&&s.push({half:xi,strength:t.major,axis:!1}),e.frame&&s.push({half:yi,strength:t.frame,axis:!1}),e.origin&&s.push({half:vi,strength:t.axis,axis:!0});let u=[...new Set(s.map(h=>h.half))].sort((h,d)=>d-h),c=[];for(let h of u){let d=0,w=0;for(let E of s)E.half<h||(E.axis?w=E.strength:d+=E.strength);if(d=Math.min(1,d),d<=0&&w<=0)continue;let y=Jo(r,n,d);w>0&&(y=Jo(y,a,w));let M=Jo(r,y,l);c.push({halfWidthWorld:h*o,color:ct(M)})}return c}i($i,"buildRuleBands");function kl({appearance:e,background:t,backgroundColor:o}){if(e==null)return null;let n=[e.surfaceColor[0],e.surfaceColor[1],e.surfaceColor[2]];if(t==="transparent")return Object.freeze({rgb:n,viewerPaper:!1});let a=Ct(o);if(a===null)throw new TypeError("Reference grid export requires an exact #RRGGBB figure background.");return Object.freeze({rgb:a,viewerPaper:ct(a)===ct(n)})}i(kl,"resolveReferenceGridSurface");function Sl({appearance:e,renderState:t,plotRect:o,crop:n=null,surface:a}){if(e==null||e.kind==="look")return null;if(e.kind==="studio")return Br({appearance:e,renderState:t,plotRect:o,crop:n,surface:a});if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16)throw new TypeError("Reference grid export requires exact 16-value MVP and view matrices.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Reference grid export requires a positive plot rectangle.");let r=Ut(a?.rgb,"Reference grid surface color"),l=Ut(e.lineColor,"Reference grid line color"),s={x:Ut(e.axisColors.x,"Reference grid X-axis color"),y:Ut(e.axisColors.y,"Reference grid Y-axis color"),z:Ut(e.axisColors.z,"Reference grid Z-axis color")},u=Ut(e.surfaceColor,"Reference grid viewer surface color"),h=u[0]*Zo[0]+u[1]*Zo[1]+u[2]*Zo[2]>=di?1:0,d=e.size,w=e.spacing,y=e.lineWidth,M=e.opacity,E=t.mvpMatrix,v=t.viewMatrix,{toPlot:x}=yo({renderState:t,plotRect:o,crop:n}),k=[-v[2],-v[6],-v[10]],S=Ri(d,w),b=[],g=Math.max(o.width,o.height),z=o.x-g,R=o.x+o.width+g,X=o.y-g,F=o.y+o.height+g;for(let L of _i){let B=[0,0,0];B[L.fixedAxis]=L.fixedSign;let U=k[0]*B[0]+k[1]*B[1]+k[2]*B[2],j=Si(bi,gi,U);if(j<wi)continue;let O=M*j,H={minor:(ni+ri*h)*O**ai,major:ii*O**si,frame:li*O**ci,axis:(fi+ui*h)*O**hi},I=[];for(let[$,C]of[[L.axisA,L.axisB],[L.axisB,L.axisA]])for(let _ of S)I.push({rule:_,constantAxis:$,runningAxis:C});I.sort(($,C)=>$.rule.rank-C.rule.rank);for(let{rule:$,constantAxis:C,runningAxis:_}of I){let P=[0,0,0],G=[0,0,0];P[L.fixedAxis]=L.fixedSign*d,G[L.fixedAxis]=L.fixedSign*d,P[C]=$.coordinate,G[C]=$.coordinate,P[_]=-d,G[_]=d;let fe=Qe(E,P),ve=Qe(E,G),Xe=xo(fe,ve);if(Xe===null)continue;let[Le,te]=Xe,de=vt(P,G,Le),Fe=vt(P,G,te),Ae=x(Qe(E,de)),T=x(Qe(E,Fe));if(Ae===null||T===null||Ae.x<z&&T.x<z||Ae.x>R&&T.x>R||Ae.y<X&&T.y<X||Ae.y>F&&T.y>F)continue;let Y=vt(de,Fe,.5),Q=s[Mi[_]],ne=$i({rule:$,strengths:H,lineWidth:y,lineColor:l,axisColor:Q,surfaceRgb:r,effectiveOpacity:O});for(let ue of ne){let re=[...Y],ie=[...Y];re[C]-=ue.halfWidthWorld,ie[C]+=ue.halfWidthWorld;let V=x(Qe(E,re)),Se=x(Qe(E,ie));if(V===null||Se===null)continue;let Ee=Math.hypot(Se.x-V.x,Se.y-V.y);!Number.isFinite(Ee)||Ee<=0||b.push({x1:Ae.x,y1:Ae.y,x2:T.x,y2:T.y,widthPx:Ee,color:ue.color})}}}return b.length===0?null:{kind:"grid",segments:b}}i(Sl,"buildReferenceGridModel");function Rl(e,t){if(e===null)return"";if(e.kind==="studio")return Ur(e,t);let o=['<g class="cellucid-reference-grid" fill="none" stroke-linecap="butt">'];for(let n of e.segments)o.push(`<line x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}" stroke="${n.color}" stroke-width="${n.widthPx.toFixed(3)}"/>`);return o.push("</g>"),o.join("")}i(Rl,"renderSvgReferenceGrid");function $l({ctx:e,model:t}){if(t!==null){if(t.kind==="studio"){Wr({ctx:e,model:t});return}e.save(),e.lineCap="butt";for(let o of t.segments)e.beginPath(),e.moveTo(o.x1,o.y1),e.lineTo(o.x2,o.y2),e.strokeStyle=o.color,e.lineWidth=o.widthPx,e.stroke();e.restore()}}i($l,"drawCanvasReferenceGrid");var St=`#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec4 u_ndcTransform;
out vec2 v_ndc;
void main() {
  v_ndc = a_corner * u_ndcTransform.xy + u_ndcTransform.zw;
  gl_Position = vec4(a_corner, 1.0, 1.0);
}
`,Xr=`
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
`,Gr=`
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
`,Kr=`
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
`,Qo=`#version 300 es
precision highp float;
uniform int u_face;      // cube face 0..5, or -1 for the periodic tile
uniform float u_size;    // texels per side
out vec4 fragColor;
${Xr}
${Gr}
${Kr}
`,Li=`${Qo}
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
`,Fi=`${Qo}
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
`,zi=`${Qo}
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
`,Ao=`#version 300 es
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
${Xr}
${Gr}
${Kr}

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
`,Ci=`${Ao}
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
`,Ni=`${Ao}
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
  float inside = smoothstep(0.0, ${_t}, st.x) * smoothstep(0.0, ${_t}, st.y)
    * smoothstep(1.0, ${1-_t}, st.x) * smoothstep(1.0, ${1-_t}, st.y);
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
`,Pi=`${Ao}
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
`,Ii=`${Ao}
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
`,Di=`#version 300 es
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
`,Oi=`#version 300 es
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
`,Hr=Object.freeze({"bake:nebula":Object.freeze({vs:St,fs:Li}),"bake:abyss":Object.freeze({vs:St,fs:Fi}),"bake:aurora":Object.freeze({vs:St,fs:zi}),"draw:nebula":Object.freeze({vs:St,fs:Ci}),"draw:atelier":Object.freeze({vs:St,fs:Ni}),"draw:abyss":Object.freeze({vs:St,fs:Pi}),"draw:aurora":Object.freeze({vs:St,fs:Ii}),"draw:motes":Object.freeze({vs:Di,fs:Oi})});var Bi="(prefers-reduced-motion: reduce)",en=null;function Yr(){if(en!==null)return en;if(typeof globalThis.matchMedia!="function")return null;let e=globalThis.matchMedia(Bi);if(e===null||typeof e!="object"||typeof e.matches!="boolean")throw new TypeError("Reduced-motion preference requires an exact MediaQueryList.");return en=e,e}i(Yr,"preferenceMedia");function Nl(){return Yr()?.matches??!1}i(Nl,"prefersReducedMotion");function jr(e){if(typeof e!="function")throw new TypeError("A reduced-motion listener must be a function.");let t=Yr();if(t===null)return()=>{};if(typeof t.addEventListener!="function"||typeof t.removeEventListener!="function")throw new TypeError("Reduced-motion preference requires a MediaQueryList that announces changes.");let o=i(()=>e(t.matches),"onChange");return t.addEventListener("change",o),()=>t.removeEventListener("change",o)}i(jr,"onReducedMotionChange");var tn=9,Eo=10,Wt=11,Wi=Object.freeze([1,1,0,0]),Xi=8,on=Symbol("wait"),qr=131072,Gi=1024,Ki=128,Hi=16,Yi=2e3,gt=512,nn=3200,To=Object.freeze({nebula:{bake:"bake:nebula",draw:"draw:nebula",cube:"byte",tile:!0},atelier:{bake:null,draw:"draw:atelier",cube:null,tile:!1,shadow:!0},abyss:{bake:"bake:abyss",draw:"draw:abyss",cube:"byte",tile:!0,motes:!0},aurora:{bake:"bake:aurora",draw:"draw:aurora",cube:"byte",tile:!0}});function So(e){let t=So.f32??=new Float32Array(1),o=So.u32??=new Uint32Array(t.buffer);t[0]=e;let n=o[0],a=n>>>16&32768,r=(n>>>23&255)-127+15,l=n&8388607;if(r<=0)return r<-10?a:(l=(l|8388608)>>1-r,a|l+4096>>13);if(r>=31)return a|31744;let s=l+4096;return s&8388608?(r+=1,r>=31?a|31744:a|r<<10):a|r<<10|s>>13}i(So,"halfFromFloat");var Zr=64;function*rn(e,t,o,n,a){if(o<1)return;let r=o*2+1;for(let l=0;l<n;l++){for(let s=0;s<t;s++){let u=s*t,c=0;for(let h=-o;h<=o;h++)c+=e[u+Math.min(t-1,Math.max(0,h))];for(let h=0;h<t;h++){a[u+h]=c/r;let d=Math.min(t-1,h+o+1),w=Math.max(0,h-o);c+=e[u+d]-e[u+w]}(s+1)%Zr===0&&(yield)}for(let s=0;s<t;s++){let u=0;for(let c=-o;c<=o;c++)u+=a[Math.min(t-1,Math.max(0,c))*t+s];for(let c=0;c<t;c++){e[c*t+s]=u/r;let h=Math.min(t-1,c+o+1),d=Math.max(0,c-o);u+=a[h*t+s]-a[d*t+s]}(s+1)%Zr===0&&(yield)}}}i(rn,"boxBlur");var ko=Object.freeze({sharp:Object.freeze({share:.035,least:1,cast:!0}),soft:Object.freeze({share:.11,least:2,cast:!0}),occlusion:Object.freeze({share:.16,least:3,cast:!1})}),Xt=3,an=i((e,t)=>Math.max(e.least,Math.round(t*e.share)),"shadowBlurRadius");function Jr({extent:e,reach:t,size:o}){let n=(.5-_t)*o,a=0;for(let r of Object.values(ko))for(let l of[0,1]){let s=e[l]+(r.cast?t[l]:0),u=Math.min((n-1-Xt*r.least)/s,(n-1-Xt*.5)/(s+Xt*r.share));a=Math.max(a,o/(2*u))}return a}i(Jr,"shadowWindowHalf");function ji(e){if(!(e instanceof Uint8Array))return 0;let t=new Uint32Array(e.buffer,e.byteOffset,e.byteLength>>>2),o=2166136261^e.length;for(let n=0;n<t.length;n++)o=Math.imul(o^t[n],16777619);for(let n=t.length*4;n<e.length;n++)o=Math.imul(o^e[n],16777619);return o>>>0}i(ji,"visibilitySignature");function Qr(e,{invalidate:t,requestFrame:o,prefersReducedMotion:n,readViewSource:a}){let r=i(()=>performance.now(),"now"),l=e.getExtension("KHR_parallel_shader_compile"),s=Math.min(64,e.getParameter(e.ALIASED_POINT_SIZE_RANGE)[1]||64),u=!1,c=null,h=0,d=1,w=!1,y=null,M=0,E=0,v=!1,x=0,k=new Map,S=new Map,b=new Map,g=[],z=[],R=null,X=null,F={slices:0,maxSliceMs:0,totalMs:0};function L(){R!==null||u||(typeof requestIdleCallback=="function"?(X="idle",R=requestIdleCallback(U,{timeout:120})):(X="timeout",R=setTimeout(U,4)))}i(L,"scheduleSlice");function B(){R!==null&&(X==="idle"?cancelIdleCallback(R):clearTimeout(R),R=null)}i(B,"cancelSlice");function U(){if(R=null,u||g.length===0)return;let f=r(),m=!1;for(;g.length>0;){let A=g[0],D=r(),W;try{W=A.iterator.next()}catch($e){g.shift(),console.error(`[backdrop-looks] ${A.name} failed:`,$e);continue}let ae=r()-D;if(A.cpuMs+=ae,A.units+=1,ae>A.maxUnitMs&&(A.maxUnitMs=ae,A.maxUnitStage=A.stage),!W.done&&W.value===on){m=!0;break}if(W.done&&(g.shift(),A.doneAt=r(),z.push({name:A.name,units:A.units,cpuMs:+A.cpuMs.toFixed(2),maxUnitMs:+A.maxUnitMs.toFixed(2),maxUnitStage:A.maxUnitStage,wallMs:+(A.doneAt-A.startedAt).toFixed(1)}),z.length>40&&z.shift()),r()-f>=Xi)break}let p=r()-f;F.slices+=1,F.totalMs+=p,F.maxSliceMs=Math.max(F.maxSliceMs,p),g.length>0&&(m?(X="timeout",R=setTimeout(U,1)):L())}i(U,"runSlice");function j(f,m,p=!1){let A={name:f,iterator:null,cpuMs:0,units:0,maxUnitMs:0,maxUnitStage:null,stage:"start",startedAt:r(),doneAt:null,cancelled:!1,fence:null};return A.iterator=m(A),p?g.unshift(A):g.push(A),L(),A}i(j,"enqueue");function O(f){if(f==null)return;f.cancelled=!0,fo(e,f.fence),f.fence=null;let m=g.indexOf(f);m>=0&&g.splice(m,1)}i(O,"cancelJob");let H=e.createVertexArray(),I=e.createBuffer();e.bindVertexArray(H),e.bindBuffer(e.ARRAY_BUFFER,I),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);function $(){let f=new Float32Array(nn*4),m=1234567,p=i(()=>(m=Math.imul(m^m>>>15,2246822507)^Math.imul(m^m>>>13,3266489909),m^=m>>>16,(m>>>0)/4294967296),"random");for(let W=0;W<nn;W++)f[W*4]=p()*2-1,f[W*4+1]=p()*2-1,f[W*4+2]=p()*2-1,f[W*4+3]=p();let A=e.createVertexArray(),D=e.createBuffer();return e.bindVertexArray(A),e.bindBuffer(e.ARRAY_BUFFER,D),e.bufferData(e.ARRAY_BUFFER,f,e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,4,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null),x+=f.byteLength,{vao:A,buffer:D,bytes:f.byteLength}}i($,"createMotes");function C(f){f.motes!==null&&(e.deleteVertexArray(f.motes.vao),e.deleteBuffer(f.motes.buffer),x-=f.motes.bytes,f.motes=null)}i(C,"releaseMotes");let _=gn(e);function P(){return{framebuffer:e.getParameter(e.DRAW_FRAMEBUFFER_BINDING),viewport:_.viewport,program:e.getParameter(e.CURRENT_PROGRAM),vao:e.getParameter(e.VERTEX_ARRAY_BINDING),blend:_.isEnabled(e.BLEND),depth:_.isEnabled(e.DEPTH_TEST),scissor:_.isEnabled(e.SCISSOR_TEST),scissorBox:_.scissorBox,cull:_.isEnabled(e.CULL_FACE),activeTexture:_.activeTexture}}i(P,"saveState");function G(f){e.bindFramebuffer(e.DRAW_FRAMEBUFFER,f.framebuffer),e.viewport(f.viewport[0],f.viewport[1],f.viewport[2],f.viewport[3]),e.useProgram(f.program),e.bindVertexArray(f.vao),(f.blend?e.enable:e.disable).call(e,e.BLEND),(f.depth?e.enable:e.disable).call(e,e.DEPTH_TEST),(f.scissor?e.enable:e.disable).call(e,e.SCISSOR_TEST),e.scissor(f.scissorBox[0],f.scissorBox[1],f.scissorBox[2],f.scissorBox[3]),(f.cull?e.enable:e.disable).call(e,e.CULL_FACE),e.activeTexture(f.activeTexture)}i(G,"restoreState");function fe(f){let m=k.get(f);if(m)return m;let p=Hr[f],A=e.createShader(e.VERTEX_SHADER);e.shaderSource(A,p.vs),e.compileShader(A);let D=e.createShader(e.FRAGMENT_SHADER);e.shaderSource(D,p.fs),e.compileShader(D);let W=e.createProgram();return e.attachShader(W,A),e.attachShader(W,D),e.bindAttribLocation(W,0,f==="draw:motes"?"a_seed":"a_corner"),e.linkProgram(W),m={key:f,program:W,vs:A,fs:D,ready:!1,failed:!1,uniforms:new Map,startedAt:r(),readyAt:0},k.set(f,m),m}i(fe,"startProgram");function ve(f){if(f.ready||f.failed)return!0;if(l&&!e.getProgramParameter(f.program,l.COMPLETION_STATUS_KHR))return!1;if(!e.getProgramParameter(f.program,e.LINK_STATUS))return f.failed=!0,console.error(`[backdrop-looks] ${f.key} failed to link:`,e.getProgramInfoLog(f.program),e.getShaderInfoLog(f.vs),e.getShaderInfoLog(f.fs)),!0;let m=e.getProgramParameter(f.program,e.ACTIVE_UNIFORMS);for(let p=0;p<m;p++){let A=e.getActiveUniform(f.program,p),D=A.name.replace(/\[0\]$/,"");f.uniforms.set(D,e.getUniformLocation(f.program,A.name))}return f.ready=!0,f.readyAt=r(),!0}i(ve,"pollProgram");function*Xe(f){let m=f.map(fe);for(;!m.every(ve);)yield on;return m}i(Xe,"awaitPrograms");function Le(f,m){let p=e.createTexture();return e.activeTexture(e.TEXTURE0+m),e.bindTexture(f,p),p}i(Le,"createTexture");function te(f){let m=S.get(f);return m||(m={family:f,cube:null,cubeSize:0,candidateCube:null,tile:null,ready:!1,job:null,framebuffer:null,motes:null,stats:null},S.set(f,m)),m}i(te,"familyState");function*de(f,m,p){let A=m;for(p.stage="band-wait",p.fence=f;;){let D=En(e,f),W=r();if(D)return fo(e,f),p.fence=null,p.stage="bands",A-m+(W-A)/2;A=W,yield on}}i(de,"awaitFence");function*Fe(f,m,p,A,D,W,ae,$e){for(let N=0;N<D;N+=W){if(ae.cancelled)return!1;let ze=Math.min(W,D-N),Ce=r(),Te=P();e.bindFramebuffer(e.DRAW_FRAMEBUFFER,f.framebuffer),p>=0?e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+p,A,0):e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,A,0),e.viewport(0,0,D,D),e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.disable(e.CULL_FACE),e.enable(e.SCISSOR_TEST),e.scissor(0,N,D,ze),e.useProgram(m.program),e.uniform1i(m.uniforms.get("u_face"),p),e.uniform1f(m.uniforms.get("u_size"),D),e.bindVertexArray(H),e.drawArrays(e.TRIANGLES,0,3),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,null,0),p<0&&N+ze>=D&&(e.activeTexture(e.TEXTURE0+Eo),e.bindTexture(e.TEXTURE_2D,A),e.generateMipmap(e.TEXTURE_2D));let st=An(e);G(Te),$e.issueMs+=r()-Ce;let Ge=yield*de(st,Ce,ae);$e.gpuMs+=Ge,$e.maxBandMs=Math.max($e.maxBandMs,Ge),Ae.get($e).push(Ge/(D*ze)),$e.texels+=D*ze,$e.bands+=1}return!0}i(Fe,"bakeTarget");let Ae=new WeakMap;function T(f){let m=Ae.get(f).slice().sort((A,D)=>A-D),p=m.length>>1;return m.length%2===1?m[p]:(m[p-1]+m[p])/2}i(T,"texelRateOf");function Y(f,m){let p=m===null?qr:Math.min(qr,Hi/m);return Math.max(1,Math.min(f,Math.floor(p/f)))}i(Y,"rowsPerBandFor");function Q(f){let m=Le(e.TEXTURE_CUBE_MAP,tn);return e.texStorage2D(e.TEXTURE_CUBE_MAP,1,e.RGBA8,f,f),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),m}i(Q,"createCube");function*ne(f,m){let p=To[f],A=te(f),D={family:f,startedAt:m.startedAt,programsReadyMs:0,levels:[],cubeSize:0,texelRateMs:null,readyMs:0,wallMs:0,cpuMs:0,bytes:0};A.stats=D;let W=[p.draw];p.bake&&W.push(p.bake),p.motes&&W.push("draw:motes"),m.stage="compile";let ae=yield*Xe(W);if(m.stage="allocate",D.programsReadyMs=r()-m.startedAt,!ae.some($e=>$e.failed)){if(p.motes&&(A.motes??=$(),D.motesBytes=A.motes.bytes),p.bake){let $e=k.get(p.bake),N=Math.round(gt*gt*4*4/3),ze=i(ke=>{let at={size:ke,bands:0,gpuMs:0,maxBandMs:0,issueMs:0,texels:0,wallMs:0};return Ae.set(at,[]),at},"newLevel"),Ce=null;A.framebuffer??=e.createFramebuffer();let Te=Ki,st=P(),Ge=Q(Te);G(st),yield,m.stage="bands";let He=ze(Te),Ke=r();for(let ke=0;ke<6;ke++)if(!(yield*Fe(A,$e,ke,Ge,Te,Y(Te,Ce),m,He))){Ve(e,Ge);return}He.wallMs=r()-Ke,D.levels.push(He),Ce=T(He),D.texelRateMs=Ce,A.cube=Ge,A.cubeSize=Te,D.cubeSize=Te,D.bytes=Te*Te*6*4+N,x+=D.bytes;let lt=P();A.tile=Le(e.TEXTURE_2D,Eo),e.texStorage2D(e.TEXTURE_2D,Math.log2(gt)+1,e.RGBA8,gt,gt),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT),G(lt),yield;let et=ze(gt),rt=r();if(!(yield*Fe(A,$e,-1,A.tile,gt,Y(gt,Ce),m,et)))return;for(et.wallMs=r()-rt,D.tile=et,D.readyMs=r()-m.startedAt,A.ready=!0,d+=1,t(),V();Te<Gi;){let ke=Te*2;if(Ce*ke*ke*6>Yi)break;let Jt=P();Ge=Q(ke),G(Jt),A.candidateCube=Ge,yield,He=ze(ke);let wt=r(),tt=!0;for(let Rt=0;Rt<6&&tt;Rt++)tt=yield*Fe(A,$e,Rt,Ge,ke,Y(ke,Ce),m,He);if(!tt){Ve(e,Ge),A.candidateCube=null;return}He.wallMs=r()-wt,D.levels.push(He),Ce=T(He),D.texelRateMs=Ce,Ve(e,A.cube),A.cube=Ge,A.candidateCube=null,x+=ke*ke*6*4-Te*Te*6*4,D.bytes+=ke*ke*6*4-Te*Te*6*4,Te=ke,A.cubeSize=Te,D.cubeSize=Te,d+=1,t()}D.wallMs=r()-m.startedAt,D.cpuMs=m.cpuMs,A.job=null;return}D.wallMs=r()-m.startedAt,D.cpuMs=m.cpuMs,A.ready=!0,A.job=null,d+=1,t(),V()}}i(ne,"bakeFamily");function ue(f){let m=te(f);return m.ready||m.job!==null||(m.job=j(`bake ${f}`,p=>ne(f,p),!0)),m}i(ue,"ensureFamily");function re(f){for(let[m,p]of S)m!==f&&(O(p.job),p.job=null,(p.cube||p.tile)&&(x-=p.stats?.bytes??0),p.cube&&Ve(e,p.cube),p.candidateCube&&Ve(e,p.candidateCube),p.tile&&Ve(e,p.tile),p.framebuffer&&e.deleteFramebuffer(p.framebuffer),C(p),p.cube=null,p.cubeSize=0,p.candidateCube=null,p.tile=null,p.framebuffer=null,p.ready=!1);(f===null||!To[f].shadow)&&na()}i(re,"evictFamiliesExcept");let ie=new Set;function V(){for(let f of[...ie])f.check()&&(ie.delete(f),f.resolve())}i(V,"notifyReady");function Se(f){let m=b.get(f);return m||(m={generation:-1,tints:null,tintLook:null,tintJob:null,shadowKey:null,checkedKey:null,shadowJob:null,shadowTexture:null,shadowSpare:null,shadowPacked:null,shadowWindow:[0,0,1],shadowStats:null},b.set(f,m)),m}i(Se,"paneState");function Ee(f){return f.defaultTints.map(m=>Io(m,.85))}i(Ee,"lookTintsLinear");function*pe(f,m,p,A){let D=Se(f),W=Ee(p);if(m!==null&&m.colors instanceof Uint8Array&&m.colors.length>0){let ae=Fn(m.colors,m.visibility,3,65536);if(yield,A.cancelled)return;if(ae.colors.length>0){let $e=p.tone==="dark"?.8:.6;W=[0,1,2].map(N=>Io(ae.colors[Math.min(N,ae.colors.length-1)],$e))}}D.tints=W,D.tintLook=p.id,D.tintJob=null,V(),d+=1,t()}i(pe,"computeTints");function be(f,m){return f.tints===null||f.tintLook!==m.id?null:f.tints}i(be,"currentTints");function*Ne(f,m,p,A,D,W){let ae=Se(f),$e=r(),N=Yt;W.stage="shadow-allocate";let ze=new Float32Array(N*N),Ce=new Float32Array(N*N),Te=new Float32Array(N*N),st=new Float32Array(N*N),{positions:Ge,dimension:He,visibility:Ke}=m,lt=Math.floor(Ge.length/He),et,rt,ee,ke,at,Jt=0,wt=A?Math.max(p.extentZ*2+jt,jt):Math.max(p.extentY*2+.12,.12);if(A){let ye=[-.45,.55,.7];ke=-ye[0]/ye[2],at=-ye[1]/ye[2],Jt=p.stageZ-p.extentZ-jt,et=p.stageX,rt=p.centerY,ee=Jr({extent:[p.extentX,p.extentY],reach:[Math.abs(ke)*wt,Math.abs(at)*wt],size:N})}else ke=-zt[0]/zt[1],at=-zt[2]/zt[1],et=p.stageX,rt=p.stageZ,ee=Jr({extent:[p.extentX,p.extentZ],reach:[Math.abs(ke)*wt,Math.abs(at)*wt],size:N});let tt=N/(2*ee),Rt=et-ee,cn=rt-ee,Qt=Math.max(1,Math.floor(lt/2e6)),fn=4e4,un=0;W.stage="shadow-splat";for(let ye=0;ye<lt;ye+=fn*Qt){let Je=Math.min(lt,ye+fn*Qt);for(let Ye=ye;Ye<Je;Ye+=Qt){let ut=Ke===null||Ke[Ye]!==0?1:0;if(ut<=0)continue;let $t=Ye*He,je=Ge[$t],Kt=He>1?Ge[$t+1]:0,dn=He>2?Ge[$t+2]:0,pn,mn,Ht,oo,no;A?(Ht=dn-Jt,oo=je,no=Kt):(Ht=Kt-p.floorY,oo=je,no=dn),pn=oo+ke*Ht,mn=no+at*Ht,un+=ut;let $o=Math.min(1,Math.max(0,Ht/wt)),ro=(pn-Rt)*tt-.5,ao=(mn-cn)*tt-.5,ht=Math.floor(ro),dt=Math.floor(ao);if(ht>=0&&dt>=0&&ht<N-1&&dt<N-1){let io=ro-ht,so=ao-dt,pt=dt*N+ht,lo=ut*(1-$o),co=ut*$o,xn=(1-io)*(1-so),yn=io*(1-so),vn=(1-io)*so,bn=io*so;ze[pt]+=lo*xn,ze[pt+1]+=lo*yn,ze[pt+N]+=lo*vn,ze[pt+N+1]+=lo*bn,Ce[pt]+=co*xn,Ce[pt+1]+=co*yn,Ce[pt+N]+=co*vn,Ce[pt+N+1]+=co*bn}ro=(oo-Rt)*tt,ao=(no-cn)*tt,ht=ro|0,dt=ao|0,ht>=0&&dt>=0&&ht<N&&dt<N&&(Te[dt*N+ht]+=ut*Math.exp(-$o*2.2))}if(yield,W.cancelled)return}if(W.stage="shadow-blur",yield*rn(ze,N,an(ko.sharp,tt),Xt,st),W.cancelled||(yield*rn(Ce,N,an(ko.soft,tt),Xt,st),W.cancelled)||(yield*rn(Te,N,an(ko.occlusion,tt),Xt,st),W.cancelled))return;let hn=i(ye=>{let Je=0;for(let je=0;je<ye.length;je++)ye[je]>Je&&(Je=ye[je]);if(!(Je>0))return 1;let Ye=new Uint32Array(1024),ut=0;for(let je=0;je<ye.length;je++){let Kt=ye[je];Kt>0&&(Ye[Math.min(1023,Math.floor(Kt/Je*1024))]+=1,ut+=1)}let $t=ut*.97;for(let je=0;je<1024;je++)if($t-=Ye[je],$t<=0)return(je+1)/1024*Je;return Je},"percentile");for(let ye=0;ye<ze.length;ye++)ze[ye]+=Ce[ye]*.8;W.stage="shadow-normalise";let la=hn(ze);yield;let ca=hn(Te);yield;let eo=new Uint16Array(N*N*2),to=64;W.stage="shadow-pack";for(let ye=0;ye<N;ye+=to){let Je=Math.min(N,ye+to)*N;for(let Ye=ye*N;Ye<Je;Ye++)eo[Ye*2]=So(1-Math.exp(-1.4*ze[Ye]/la)),eo[Ye*2+1]=So(1-Math.exp(-1.2*Te[Ye]/ca));if(yield,W.cancelled)return}if(W.cancelled)return;W.stage="shadow-upload";let Gt=ae.shadowSpare;if(Gt===null){let ye=P();Gt=Le(e.TEXTURE_2D,Wt),e.texStorage2D(e.TEXTURE_2D,1,e.RG16F,N,N),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),G(ye),x+=N*N*4,ae.shadowSpare=Gt,yield}for(let ye=0;ye<N;ye+=to){if(W.cancelled)return;let Je=Math.min(to,N-ye),Ye=P();e.activeTexture(e.TEXTURE0+Wt),e.bindTexture(e.TEXTURE_2D,Gt),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texSubImage2D(e.TEXTURE_2D,0,0,ye,N,Je,e.RG,e.HALF_FLOAT,eo.subarray(ye*N*2,(ye+Je)*N*2)),G(Ye),yield}W.cancelled||(ae.shadowSpare=ae.shadowTexture,ae.shadowTexture=Gt,ae.shadowWindow=[et,rt,ee],ae.shadowPacked=eo,ae.shadowKey=D,V(),ae.shadowJob=null,ae.shadowStats={points:lt,visible:Math.round(un),stride:Qt,wallMs:r()-$e,cpuMs:W.cpuMs},d+=1,t())}i(Ne,"bakeShadow");function Ie(f,m,p,A){let D=Se(f),W=a(f),ae=W===null?0:W.generation;if((ae!==D.generation||D.tintLook!==m.id)&&D.tintJob===null&&(D.generation=ae,D.tintJob=j(`tints ${f}`,$e=>pe(f,W,m,$e))),To[m.program].shadow&&W!==null&&W.positions.length>0){D.positionsRef!==W.positions&&(D.positionsRef=W.positions,D.positionsEpoch=(D.positionsEpoch??0)+1);let $e=[D.positionsEpoch,W.positions.length,W.dimension,A?1:0,p.floorY.toFixed(5),p.stageX.toFixed(5),p.stageZ.toFixed(5)].join("|"),N=`${$e}|${ae}`;if(N!==D.checkedKey){D.checkedKey=N,O(D.shadowJob);let ze={...p};D.shadowJob=j(`shadow ${f}`,function*(Ce){Ce.stage="shadow-signature";let Te=`${$e}|${ji(W.visibility)}`;if(yield,!Ce.cancelled){if(Te===D.shadowKey){D.shadowJob=null;return}yield*Ne(f,W,ze,A,Te,Ce)}})}}return D}i(Ie,"syncPane");function Re(){return w&&c!==null&&!n()&&(typeof document>"u"||document.visibilityState!=="hidden")&&(c==="nebula"||c==="aurora-dark"||c.startsWith("abyss"))}i(Re,"ambientWanted");function ge(){if(y=null,!Re())return;let f=r();M+=Math.min(.1,(f-E)/1e3),E=f,d+=1,v=!0,o(),y=setTimeout(ge,1e3/30)}i(ge,"tickAmbient");function Me(){Re()?y===null&&(E=r(),y=setTimeout(ge,1e3/30)):y!==null&&(clearTimeout(y),y=null)}i(Me,"syncAmbient");let Pe=i(()=>Me(),"onVisibility");typeof document<"u"&&document.addEventListener("visibilitychange",Pe);let Oe=jr(i(()=>{Me(),n()&&h<1&&J()&&(h=1,d+=1,t())},"onReducedMotion"));function K(f){let m=f===null?null:f;if(m!==null&&!ho(m))throw new TypeError(`Unknown backdrop look "${f}".`);if(m===c)return;let p=c===null?null:Ft[c].program;if(c=m,d+=1,m!==null){let A=Ft[m].program;re(A),h=ue(A).ready&&p===A?1:0}else re(null),h=0;Me()}i(K,"setLook");function J(){if(c===null)return!1;let f=S.get(Ft[c].program);return f!==void 0&&f.ready}i(J,"isLookReady");function we(f){v=!1,c!==null&&J()&&h<1&&(h=n()?1:Math.min(1,h+f/.35),d+=1)}i(we,"advance");function Z(){return c===null?null:J()&&h<1?"backdrop-fade":null}i(Z,"frameCause");function se(){return v&&y!==null?"backdrop-motion":null}i(se,"motionCause");function le(f,m,p){let A=f.uniforms.get(m);A!==void 0&&e.uniform3f(A,p[0],p[1],p[2])}i(le,"setUniform3");function q(f,m,p){let A=f.uniforms.get(m);A!==void 0&&e.uniform1f(A,p)}i(q,"setUniform1");function xe(f,m,p){let A=f.uniforms.get(m);A!==void 0&&e.uniform4f(A,p[0],p[1],p[2],p[3])}i(xe,"setUniform4");let oe=null,me=null,Be=0;function Ze(){oe!==null&&Ve(e,oe),x-=Be,oe=null,me=null,Be=0}i(Ze,"releaseFrozenShadow");function ta(f){return f===null?{texture:null,window:[0,0,1],ready:!1}:(me!==f.packed&&(oe===null?(oe=Le(e.TEXTURE_2D,Wt),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)):(e.activeTexture(e.TEXTURE0+Wt),e.bindTexture(e.TEXTURE_2D,oe)),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texImage2D(e.TEXTURE_2D,0,e.RG16F,f.size,f.size,0,e.RG,e.HALF_FLOAT,f.packed),me=f.packed,x+=f.size*f.size*4-Be,Be=f.size*f.size*4),{texture:oe,window:f.window,ready:!0})}i(ta,"frozenShadow");let ft=[[0,0,0],[0,0,0],[0,0,0]];function oa(f){if(u||c===null)return!1;let m=Ft[c],p=m.program,A=S.get(p),D=To[p],W=f.frozen??null,ae=W===null?Ie(f.viewId,m,f.geometry,f.planar===1):null,$e=W===null?h:1;if(!A||!A.ready||$e<=0)return!1;let N=k.get(D.draw);if(!N||!N.ready)return!1;let ze=f.ndcTransform??Wi,Ce=W===null?M:W.time,Te=W!==null?W.tints:be(ae,m)??Ee(m);for(let ee=0;ee<3;ee++)ft[ee][0]=Te[ee][0],ft[ee][1]=Te[ee][1],ft[ee][2]=Te[ee][2];let st=_.isEnabled(e.BLEND),Ge=_.isEnabled(e.DEPTH_TEST),He=_.activeTexture,Ke=f.geometry;e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.depthMask(!1),e.useProgram(N.program),e.uniformMatrix4fv(N.uniforms.get("u_invMvp"),!1,f.invMvp),e.uniform3f(N.uniforms.get("u_eye"),f.eye[0],f.eye[1],f.eye[2]),q(N,"u_pixelRatio",f.pixelRatio);let lt=N.uniforms.get("u_viewport");lt!==void 0&&e.uniform2f(lt,f.viewportWidth,f.viewportHeight),q(N,"u_glowCenterX",f.glowCenterX),q(N,"u_opacity",$e),xe(N,"u_ndcTransform",ze);let et=m.surface;if(le(N,"u_surface",[et[0]/255,et[1]/255,et[2]/255]),q(N,"u_planar",f.planar),le(N,"u_stageCenter",[Ke.stageX,Ke.centerY,Ke.stageZ]),le(N,"u_stageExtent",[Ke.extentX,Ke.extentY,Ke.extentZ]),q(N,"u_floorY",Ke.floorY),q(N,"u_time",Ce),q(N,"u_ambient",W===null?y!==null?1:0:W.ambient),q(N,"u_dark",m.tone==="dark"?1:0),le(N,"u_tint0",ft[0]),le(N,"u_tint1",ft[1]),le(N,"u_tint2",ft[2]),A.cube){e.activeTexture(e.TEXTURE0+tn),e.bindTexture(e.TEXTURE_CUBE_MAP,A.cube);let ee=N.uniforms.get("u_sky");ee!==void 0&&e.uniform1i(ee,tn)}if(A.tile){e.activeTexture(e.TEXTURE0+Eo),e.bindTexture(e.TEXTURE_2D,A.tile);let ee=N.uniforms.get("u_tile");ee!==void 0&&e.uniform1i(ee,Eo)}if(D.shadow){let ee=W===null?{texture:ae.shadowTexture,window:ae.shadowWindow,ready:ae.shadowTexture!==null&&ae.shadowKey!==null}:ta(W.shadow);e.activeTexture(e.TEXTURE0+Wt),e.bindTexture(e.TEXTURE_2D,ee.texture);let ke=N.uniforms.get("u_shadow");ke!==void 0&&e.uniform1i(ke,Wt),le(N,"u_shadowWindow",ee.window),q(N,"u_shadowReady",ee.ready?1:0),le(N,"u_keyLight",zt),q(N,"u_paperGap",jt)}e.bindVertexArray(H),e.drawArrays(e.TRIANGLES,0,3);let rt=null;if(D.motes&&A.motes!==null){let ee=k.get("draw:motes");if(ee&&ee.ready){let ke=_.blendFunc;rt=[ke.srcRgb,ke.dstRgb,ke.srcAlpha,ke.dstAlpha],e.useProgram(ee.program),e.enable(e.BLEND),m.tone==="dark"?e.blendFuncSeparate(e.ONE,e.ONE,e.ZERO,e.ONE):e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE),e.uniformMatrix4fv(ee.uniforms.get("u_mvp"),!1,f.mvp),le(ee,"u_eye",f.eye),le(ee,"u_stageCenter",[Ke.stageX,Ke.centerY,Ke.stageZ]),le(ee,"u_stageExtent",[Ke.extentX,Ke.extentY,Ke.extentZ]),q(ee,"u_projScale",f.projection[5]),q(ee,"u_viewportHeight",f.viewportHeight),q(ee,"u_pixelRatio",f.pixelRatio),q(ee,"u_time",Ce),xe(ee,"u_ndcTransform",ze),q(ee,"u_planar",f.planar),q(ee,"u_dark",m.tone==="dark"?1:0),q(ee,"u_opacity",$e),q(ee,"u_maxPointSize",s),le(ee,"u_tint0",ft[0]),le(ee,"u_tint1",ft[1]),e.bindVertexArray(A.motes.vao),e.drawArrays(e.POINTS,0,nn)}}return e.bindVertexArray(null),e.depthMask(!0),(st?e.enable:e.disable).call(e,e.BLEND),rt!==null&&e.blendFuncSeparate(...rt),(Ge?e.enable:e.disable).call(e,e.DEPTH_TEST),e.activeTexture(He),!0}i(oa,"draw");function sn(f,m){O(m.shadowJob),m.shadowJob=null;for(let p of[m.shadowTexture,m.shadowSpare])p!==null&&(Ve(e,p),x-=Yt*Yt*4);m.shadowTexture=null,m.shadowSpare=null,m.shadowPacked=null,m.shadowKey=null,m.checkedKey=null,m.positionsRef=null,m.shadowStats=null,Ro.delete(f)}i(sn,"releaseShadow");function na(){for(let[f,m]of b)sn(f,m);Ze()}i(na,"releaseShadows");function ra(f){let m=b.get(f);m&&(O(m.tintJob),sn(f,m),b.delete(f))}i(ra,"forgetView");function ln(f){if(u)return;u=!0,B();let m=g.splice(0);y!==null&&clearTimeout(y),y=null,typeof document<"u"&&document.removeEventListener("visibilitychange",Pe),Oe();for(let p of ie)p.reject(new Error("Backdrop look renderer disposed."));if(ie.clear(),!!f){for(let p of m)fo(e,p.fence);for(let p of k.values())_n(e,p.program),e.deleteShader(p.vs),e.deleteShader(p.fs);for(let p of S.values())p.cube&&Ve(e,p.cube),p.candidateCube&&Ve(e,p.candidateCube),p.tile&&Ve(e,p.tile),p.framebuffer&&e.deleteFramebuffer(p.framebuffer),C(p);for(let p of b.values())p.shadowTexture&&Ve(e,p.shadowTexture),p.shadowSpare&&Ve(e,p.shadowSpare);oe&&Ve(e,oe),e.deleteVertexArray(H),e.deleteBuffer(I)}}i(ln,"teardown");function aa(){let f={};for(let[p,A]of S)f[p]={ready:A.ready,...A.stats??{}};let m={};for(let[p,A]of b)m[p]=A.shadowStats;return{activeId:c,opacity:h,version:d,textureBytes:x,jobsQueued:g.length,jobHistory:z.slice(),slices:{...F},families:f,shadows:m,ambient:y!==null,parallelCompile:l!==null,programs:[...k.values()].map(p=>({key:p.key,ready:p.ready,failed:p.failed,compileMs:p.readyAt?p.readyAt-p.startedAt:null}))}}i(aa,"getDiagnostics");function ia(f){if(c===null)return null;let m=Ft[c],p=b.get(f)??null,A=(p&&be(p,m))??null,D=m.program==="atelier"?p?.shadowPacked??null:null,W=y!==null?1:0,ae=Ro.get(f);if(ae!==void 0&&ae.id===c&&ae.tintsRef===A&&ae.packed===D&&ae.state.time===M&&ae.state.ambient===W)return ae.state;let $e=A??Ee(m),N=Object.freeze({id:c,tints:Object.freeze($e.map(ze=>Object.freeze([ze[0],ze[1],ze[2]]))),time:M,ambient:W,shadow:D===null?null:Object.freeze({packed:D,window:Object.freeze([...p.shadowWindow]),size:Yt})});return Ro.set(f,{id:c,tintsRef:A,packed:D,state:N}),N}i(ia,"getExportState");let Ro=new Map;function sa(){let f=i(()=>J(),"check");return f()?Promise.resolve():new Promise((m,p)=>ie.add({check:f,resolve:m,reject:p}))}return i(sa,"whenReady"),{setLook:K,advance:we,getExportState:ia,whenReady:sa,frameCause:Z,motionCause:se,draw:oa,forgetView:ra,dispose:i(()=>ln(!0),"dispose"),abandon:i(()=>ln(!1),"abandon"),isActive:i(()=>c!==null,"isActive"),setAmbientMotion(f){w=f===!0,Me()},getDiagnostics:aa}}i(Qr,"createBackdropLookRenderer");var Zt=null;function Vi(){if(Zt!==null&&!Zt.gl.isContextLost())return Zt;if(typeof document>"u")throw new Error("Figure export needs a document to draw the background look.");let e=document.createElement("canvas");e.width=1,e.height=1;let t=e.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,preserveDrawingBuffer:!0});if(!t)throw new Error("Figure export needs WebGL2 to draw the background look.");let o=Qr(t,{invalidate:i(()=>{},"invalidate"),prefersReducedMotion:i(()=>!0,"prefersReducedMotion"),readViewSource:i(()=>null,"readViewSource")});return Zt={canvas:e,gl:t,renderer:o},Zt}i(Vi,"getSharedContext");function qi(e){let t=new Float32Array(16),o=e[0],n=e[1],a=e[2],r=e[3],l=e[4],s=e[5],u=e[6],c=e[7],h=e[8],d=e[9],w=e[10],y=e[11],M=e[12],E=e[13],v=e[14],x=e[15],k=o*s-n*l,S=o*u-a*l,b=o*c-r*l,g=n*u-a*s,z=n*c-r*s,R=a*c-r*u,X=h*E-d*M,F=h*v-w*M,L=h*x-y*M,B=d*v-w*E,U=d*x-y*E,j=w*x-y*v,O=k*j-S*U+b*B+g*L-z*F+R*X;if(!Number.isFinite(O)||Math.abs(O)<1e-30)return null;let H=1/O;return t[0]=(s*j-u*U+c*B)*H,t[1]=(a*U-n*j-r*B)*H,t[2]=(E*R-v*z+x*g)*H,t[3]=(w*z-d*R-y*g)*H,t[4]=(u*L-l*j-c*F)*H,t[5]=(o*j-a*L+r*F)*H,t[6]=(v*b-M*R-x*S)*H,t[7]=(h*R-w*b+y*S)*H,t[8]=(l*U-s*L+c*X)*H,t[9]=(n*L-o*U-r*X)*H,t[10]=(M*z-E*b+x*k)*H,t[11]=(d*b-h*z-y*k)*H,t[12]=(s*F-l*B-u*X)*H,t[13]=(o*B-n*F+a*X)*H,t[14]=(E*S-M*g-v*k)*H,t[15]=(h*g-d*S+w*k)*H,t}i(qi,"invert4");async function ea({renderState:e,width:t,height:o,ndcTransform:n,pixelScale:a,signal:r=null}){let l=e?.backdrop?.look??null;if(l===null||!ho(l.id))throw new TypeError("Figure export render state names no background look.");if(!(Number.isInteger(t)&&t>0&&Number.isInteger(o)&&o>0))throw new TypeError("Figure export background-look raster needs a positive integer size.");let{canvas:s,gl:u,renderer:c}=Vi();c.setLook(l.id),await c.whenReady(),zn(r);let h=Math.min(u.getParameter(u.MAX_RENDERBUFFER_SIZE),...u.getParameter(u.MAX_VIEWPORT_DIMS)),d=Math.min(1,h/t,h/o),w=Math.max(1,Math.floor(t*d)),y=Math.max(1,Math.floor(o*d));s.width=w,s.height=y,u.viewport(0,0,w,y);let M=Float32Array.from(e.mvpMatrix),E=qi(M);if(E===null)throw new Error("Figure export cannot draw the background look: the camera is singular.");let v=e.backdrop,x=a*d;if(!c.draw({viewId:"figure-export",invMvp:E,mvp:M,projection:Float32Array.from(e.projectionMatrix),eye:Float32Array.from(e.cameraPosition),pixelRatio:v.pixelRatio*x,glowCenterX:v.glowCenterX,viewportWidth:e.viewportWidth*x,viewportHeight:e.viewportHeight*x,planar:v.planarity>=.5?1:0,geometry:v,ndcTransform:n,frozen:l}))throw new Error(`Figure export could not draw the "${l.id}" background look.`);let S=document.createElement("canvas");S.width=t,S.height=o;let b=S.getContext("2d");return b.imageSmoothingEnabled=!0,b.imageSmoothingQuality="high",b.drawImage(s,0,0,t,o),S}i(ea,"renderBackdropLookRaster");function Jl(e,t,o){return e?.kind==="look"&&t?.viewerPaper===!0&&o?.backdrop?.look!=null}i(Jl,"figureDrawsBackdropLook");function Zi({renderState:e,plotRect:t,crop:o=null}){let{source:n,scale:a}=Nt({renderState:e,plotRect:t,crop:o}),r=n.viewportWidth,l=n.viewportHeight;return{ndcTransform:[n.width/r,n.height/l,2*(n.x+n.width/2)/r-1,1-2*(n.y+n.height/2)/l],viewportPerPlot:1/a}}i(Zi,"resolveBackdropLookPlacement");async function Ji({renderState:e,plotRect:t,crop:o=null,width:n,height:a,signal:r=null}){let{ndcTransform:l,viewportPerPlot:s}=Zi({renderState:e,plotRect:t,crop:o}),u=n/t.width/s;return ea({renderState:e,width:n,height:a,ndcTransform:l,pixelScale:u,signal:r})}i(Ji,"renderBackdropLookForPlot");function Ql(e,t){return`<image class="cellucid-backdrop-look" x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}" href="${e}" preserveAspectRatio="none"/>`}i(Ql,"renderSvgBackdropLookImage");var nt={key:null,canvas:null,pending:null};function ec({renderState:e,plotRect:t,crop:o,width:n,height:a},r){let l=e.backdrop.look,s=JSON.stringify([l.id,l.tints,l.time,l.shadow?.window??null,Array.from(e.mvpMatrix),e.viewportWidth,e.viewportHeight,t,o,n,a]);return nt.key===s&&nt.canvas!==null?nt.canvas:(nt.pending!==s&&(nt.pending=s,Ji({renderState:e,plotRect:t,crop:o,width:n,height:a}).then(u=>{nt.pending===s&&(nt.key=s,nt.canvas=u,nt.pending=null,r())}).catch(u=>{nt.pending===s&&(nt.pending=null),console.warn("[FigureExport] Background-look preview failed:",u)})),null)}i(ec,"peekBackdropLookPreview");function Qi(e,t){let o=e.getTransform();if(o.b!==0||o.c!==0)throw new Error("A figure's plot rectangles are never rotated or skewed.");let n=Math.round(o.a*t.x+o.e),a=Math.round(o.d*t.y+o.f),r=Math.round(o.a*(t.x+t.width)+o.e),l=Math.round(o.d*(t.y+t.height)+o.f);return{x:n,y:a,width:Math.max(1,r-n),height:Math.max(1,l-a)}}i(Qi,"snapPlotRectToDevicePixels");function es(e,t,o){if(t.width!==o.width||t.height!==o.height)throw new Error("A figure's raster must match its device rectangle.");e.save(),e.setTransform(1,0,0,1,0,0),e.drawImage(t,o.x,o.y),e.restore()}i(es,"drawRasterAtDevicePixels");function nc(e,t,o,n){if(n){es(e,t,o);return}e.save(),e.setTransform(1,0,0,1,0,0),e.drawImage(t,o.x,o.y,o.width,o.height),e.restore()}i(nc,"drawPlotPoints");function rc(e,t,o){let{x:n,y:a,width:r,height:l}=Qi(e,t),s=Math.max(1,Math.round(e.getTransform().a));e.save(),e.setTransform(1,0,0,1,0,0),e.fillStyle=o,e.fillRect(n-s,a-s,r+2*s,s),e.fillRect(n-s,a+l,r+2*s,s),e.fillRect(n-s,a,s,l),e.fillRect(n+r,a,s,l),e.restore()}i(rc,"drawCanvasPlotFrame");function ac(e,t){return`<rect x="${e.x-.5}" y="${e.y-.5}" width="${e.width+1}" height="${e.height+1}" fill="none" stroke="${t}" stroke-width="1"/>`}i(ac,"svgPlotFrame");export{Nl as a,jr as b,Qr as c,os as d,xs as e,ys as f,cr as g,ur as h,Ls as i,Fs as j,Ca as k,dr as l,vr as m,Us as n,Ws as o,el as p,Qa as q,sl as r,ll as s,ml as t,xl as u,kl as v,Sl as w,Rl as x,$l as y,Jl as z,Ji as A,Ql as B,ec as C,Qi as D,es as E,nc as F,rc as G,ac as H};
