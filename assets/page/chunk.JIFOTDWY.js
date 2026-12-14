import{f as Po,r as zn,s as Nn}from"./chunk.HNICADKW.js";import{A as Ft,B as Yt,T as uo,a as at,b as $o,c as dt,d as wt,fa as Io,g as Lo,ga as Wn,h as _n,i as An,j as Fo,k as co,l as En,m as Co,n as zo,na as Xn,p as Tn,r as kn,s as Sn,t as Lt,u as fo,w as No,x as Rn,y as Ht,z as Mt}from"./chunk.QJRHWGGF.js";import{y as Fn}from"./chunk.3NGHPWCS.js";import{a as Pn}from"./chunk.RGHTEMMN.js";import{s as Cn}from"./chunk.25SVCL2J.js";import{f as _t}from"./chunk.THFQIDNZ.js";import{f as lt,g as Ln,h as Ct}from"./chunk.A4N42IMW.js";import{b as vn,k as Gn,s as Kn,t as Do}from"./chunk.DZNVVWPL.js";import{D as Mn,N as Ro,hb as In,ib as Dn,jb as On,kb as zt,lb as Bn,mb as Un,u as wn,v as qe}from"./chunk.GUNIN2Z2.js";import{b as Ue,e as se}from"./chunk.BNK67YQO.js";import{D as $t,K as gn,fa as $n,m as bn}from"./chunk.B75NT75Q.js";import{a as i}from"./chunk.BLB2Q6XA.js";var Oo=Object.freeze([.2126,.7152,.0722]),ia=.5,pt=Object.freeze({scheme:"light",text:"#111111",mutedText:"#6b7280",frame:"#e5e7eb",surface:"#ffffff",surfaceInk:"#111111",halo:"#ffffff"}),sa=Object.freeze({scheme:"dark",text:"#f3f4f6",mutedText:"#9ca3af",frame:"#374151",surface:"#111827",surfaceInk:"#f3f4f6",halo:"#111827"});function Ji({background:e,backgroundColor:t}){if(e==="transparent")return pt;let o=Ct(t);if(o===null)throw new TypeError("Figure ink requires an exact #RRGGBB background color.");return o[0]*Oo[0]+o[1]*Oo[1]+o[2]*Oo[2]>=ia?pt:sa}i(Ji,"resolveFigureInk");function Hn(e,t){let o=[[e,t]];for(;o.length>0;){let[n,a]=o.pop();if(n===a)continue;if(n===null||a===null||typeof n!="object"||typeof a!="object")return!1;let r=n instanceof Uint8Array;if(r!==a instanceof Uint8Array)return!1;if(r){if(n.length!==a.length)return!1;for(let c=0;c<n.length;c++)if(n[c]!==a[c])return!1;continue}let l=Array.isArray(n);if(l!==Array.isArray(a))return!1;if(l){if(n.length!==a.length)return!1;for(let c=0;c<n.length;c++)o.push([n[c],a[c]]);continue}let s=Object.keys(n),u=Object.keys(a);if(s.length!==u.length)return!1;for(let c of s){if(!Object.prototype.hasOwnProperty.call(a,c))return!1;o.push([n[c],a[c]])}}return!0}i(Hn,"areLegendModelsSemanticallyEqual");var la=" (hidden)",Bo=4;function ca(e,t,o){let n=[],a="";for(let r of e.split(" ")){let l=a===""?r:`${a} ${r}`;a!==""&&o(l)>t?(n.push(a),a=r):a=l}return a!==""&&n.push(a),n}i(ca,"noteLines");var Uo=1.25;function Yn(e){let t=Array.isArray(e)?e:[],o=Math.max(1,t.length-1);return t.map((n,a)=>{let r=String(n??"").trim(),l=/^(.*\S)\s+(-?\d+(?:\.\d+)?)%$/.exec(r),s=l===null?a/o:Number(l[2])/100;return{color:l===null?r:l[1],offset:Math.min(1,Math.max(0,s))}}).filter(n=>n.color!=="")}i(Yn,"colorBarStops");function jn(e){let t=(e?.categories||[]).length,o=e?.visible instanceof Uint8Array?e.visible:null,n=Array.isArray(e?.counts?.available)?e.counts.available:null,a=[];for(let r=0;r<t;r++)n!==null&&!(n[r]>0)||a.push({category:r,hidden:o!==null&&o[r]===0});return a}i(jn,"legendEntries");var Ze=8,Me=10,ot=6,ho=.5;function fa(e){return Math.round(e)}i(fa,"columnGapPx");var At=8,Nt=12,Wo=6,ua=12,jt=.3,ha=.35;function Pt(e,t,o){let n=e+t/2;return{swatchY:n-Me/2,baseline:n+o*ha}}i(Pt,"entryPlacement");function Et(e){return Math.max(14,Math.round(e*1.2))}i(Et,"legendLineHeight");function da(e,t){return e?Cn(String(e),t?.values??null):t?.kind==="continuous"?"Color scale":"Legend"}i(da,"legendTitle");var pa=4;function Vn(e){return`rgb(${_t(e).sample(.6).map(t=>Math.round(Math.max(0,Math.min(1,t))*255)).join(",")})`}i(Vn,"vectorKeyArrowCss");function qn(e){let t=_t(e);return[0,.25,.5,.75,1].map(o=>({offset:o,color:`rgb(${t.sample(o).map(n=>Math.round(Math.max(0,Math.min(1,n))*255)).join(",")})`}))}i(qn,"vectorKeyRampStops");function mt({model:e,fieldKey:t,fontPx:o,measureText:n,placement:a,extentPx:r,minWidth:l=0,highlight:s=null,vectorKey:u=null,pagaKey:c=null}){if(a!=="beside"&&a!=="below")throw new TypeError("A legend is planned beside or below its plot.");if(e==null&&s===null&&u===null&&c===null)throw new TypeError("A legend lists a model, the highlighted cells, a vector field's key, a PAGA graph's key, or several.");let h=Math.max(1,Number(r)||1),d=da(t,e),g=n(d,o,600),x=Ze+o+At,M=Math.max(l,a==="below"?h:0),A=s===null?0:Me+ot+n(s.label,o),y=s===null?0:At+Et(o),m=i(U=>s===null?null:{label:s.label,color:s.color,top:U+At},"highlightAt"),k=pa*o,S=u===null?0:Math.max(Me*2+ot+n(u.label,o),k+ot+n(u.speed,o)),v=u===null?0:At+Et(o)*2,b=i(U=>u===null?null:{label:u.label,speed:u.speed,colormapId:u.colormapId,top:U+y+At,rampWidth:k},"vectorAt"),C=c===null?0:Me*2+ot+n(c.label,o),R=c===null?0:At+Et(o),X=i(U=>c===null?null:{label:c.label,top:U+y+v+At},"pagaAt"),F=y+v+R,L=i(U=>Math.ceil(Math.max(M,Ze*2+Math.max(U,A,S,C),Ze*2+g)),"boxWidth");if(e?.kind==="category"){let U=e.categories||[],V=jn(e).map(({category:G,hidden:fe})=>({category:G,hidden:fe,label:`${U[G]===void 0?"":Fn(U[G])}${fe?la:""}`})),O=V.length,Y=0;for(let{label:G}of V){let fe=n(G,o);fe>Y&&(Y=fe)}let I=Et(o),$=Math.ceil(Me+ot+Y+fa(o)),z,_;if(a==="beside")z=Math.max(1,Math.floor((h-x-F-Ze)/I)),_=Math.ceil(O/z);else{let G=Math.max(1,Math.floor((h-Ze*2)/$));z=Math.max(1,Math.ceil(O/G)),_=Math.ceil(O/z)}let P=Math.min(O,z);return{kind:"category",title:d,fontPx:o,listTop:x,entries:V,lineHeight:I,columns:_,rowsPerColumn:z,columnWidth:$,highlight:m(x+P*I),vectorKey:b(x+P*I),pagaKey:X(x+P*I),width:L(_*$),height:Math.ceil(x+P*I+F+Ze)}}if(e?.kind==="continuous"){let U=e.colorbar?.min??e.stats?.min,V=e.colorbar?.max??e.stats?.max,O=$t(Number(U)),Y=$t(Number(V)),I=xa(e,U,V),$=i(Xe=>n(Xe,o),"measure"),z=0;if(I!==null)for(let Xe of I.split(" "))z=Math.max(z,$(Xe));let _=L(Math.max($(O)+ua+$(Y),z)),P=_-Ze*2,G=I===null?[]:ca(I,P,$),fe=x+Nt+Wo,xe=G.length===0?fe+o:fe+o*2+Bo+(G.length-1)*o*Uo;return{kind:"continuous",title:d,fontPx:o,listTop:x,barWidth:P,minText:O,maxText:Y,noteLines:G,highlight:m(xe+o*jt),vectorKey:b(xe+o*jt),pagaKey:X(xe+o*jt),width:_,height:Math.ceil(xe+o*jt+F+Ze)}}let B=Ze+o*(1+jt);return{kind:"other",title:d,fontPx:o,listTop:x,highlight:m(B),vectorKey:b(B),pagaKey:X(B),width:L(0),height:Math.ceil(B+F+Ze)}}i(mt,"planLegend");function Zn(e,t,o){let n=t+Ze,{swatchY:a,baseline:r}=Pt(o+e.highlight.top,Et(e.fontPx),e.fontPx);return{itemX:n,swatchY:a,labelX:n+Me+ot,baseline:r}}i(Zn,"highlightPlacement");function Jn(e,t,o){let n=t+Ze,a=Et(e.fontPx),r=Pt(o+e.vectorKey.top,a,e.fontPx),l=Pt(o+e.vectorKey.top+a,a,e.fontPx),s=r.swatchY+Me/2,u=n+Me*2,c=Me*.45;return{arrow:{x0:n,x1:u,y:s,head:c},labelX:u+ot,labelBaseline:r.baseline,ramp:{x:n,y:l.swatchY,width:e.vectorKey.rampWidth,height:Me},speedX:n+e.vectorKey.rampWidth+ot,speedBaseline:l.baseline}}i(Jn,"vectorKeyPlacement");function Qn(e,t,o){let n=t+Ze,{swatchY:a,baseline:r}=Pt(o+e.pagaKey.top,Et(e.fontPx),e.fontPx),l=Me*.3;return{nodes:[n+l,n+Me*2-l],y:a+Me/2,radius:l,labelX:n+Me*2+ot,baseline:r}}i(Qn,"pagaKeyPlacement");function er(e,t){if(!t||typeof t!="object")throw new TypeError("A figure legend is drawn from its plan (planLegend).");let o=e?.kind==="category"||e?.kind==="continuous"?e.kind:"other";if(t.kind!==o)throw new TypeError(`A ${o} legend cannot be drawn from a ${t.kind} plan.`);if(o==="category"){let n=jn(e);if(t.entries.length!==n.length||t.entries.some((a,r)=>a.category!==n[r].category||a.hidden!==n[r].hidden))throw new TypeError("A category legend plan must list the entries of its model (legendEntries).")}}i(er,"assertPlanOfModel");function ma(e){return e?.logEnabled===!0||e?.scale==="log"||e?.colorbar?.scale==="log"}i(ma,"isLogColorScale");function xa(e,t,o){let n=e?.geneSample??null,a=e?.zeroGray?.drawn===!0,r=n!==null?`${Nn(n)}. ${zn(a)}`:a?"Gray: 0":null,l=[ya(e,t,o),r].filter(s=>s!==null);return l.length===0?null:l.join(" · ")}i(xa,"buildColorScaleNote");function ya(e,t,o){if(!ma(e))return e?.colorbar?.centered===!0?"Color scale centered at 0":null;let n=Number(t),a=Number(o);return Number.isFinite(n)&&Number.isFinite(a)&&n>0&&a>0?`Log10 color scale (midpoint ${$t(Math.sqrt(n*a))})`:"Log10 color scale"}i(ya,"scaleNote");function tr(e){let t=null,o=null;for(let n of e){let a=n.scientificState.fieldKey,r=n.scientificState.legendModel;if(a===null||r===null)return null;if(t===null){t=a,o=r;continue}if(t!==a||!Hn(o,r))return null}return t===null||o===null?null:{fieldKey:t,model:o}}i(tr,"resolveSharedGridLegend");function hs({legendRect:e,legendPlan:t,model:o,fontFamily:n="Arial, Helvetica, sans-serif",idPrefix:a="legend",backgroundFill:r="#ffffff",ink:l=pt}){let s=l.mutedText,u=l.text,c=l.mutedText;if(!e)return{svg:"",defs:""};er(o,t);let{x:h,y:d,width:g,height:x}=e,M=Ze,A=t.fontPx,y=[],m=[];y.push(`<g font-family="${se(n)}" font-size="${A}" fill="${l.text}">`);let k=r==="transparent"?"none":r;y.push(`<rect x="${h}" y="${d}" width="${g}" height="${x}" fill="${se(k)}" stroke="${l.frame}" stroke-width="1"/>`),y.push(`<text x="${h+M}" y="${d+M+A}" font-weight="600">${se(t.title)}</text>`);let S=d+t.listTop;if(t.kind==="category"){let{entries:v,rowsPerColumn:b,columnWidth:C,lineHeight:R}=t,X=o.colors;for(let F=0;F<v.length;F++){let L=Math.floor(F/b),B=F%b,U=h+M+L*C,{swatchY:V,baseline:O}=Pt(S+B*R,R,A),Y=U+Me+ot,{category:I,hidden:$,label:z}=v[F];$?y.push(`<rect x="${U}" y="${V}" width="${Me}" height="${Me}" fill="none" stroke="${s}" stroke-width="1"/>`):y.push(`<rect x="${U}" y="${V}" width="${Me}" height="${Me}" fill="${Po(X,I)}" stroke="${u}" stroke-width="${ho}"/>`),y.push(`<text x="${Y}" y="${O}" fill="${$?s:u}">${se(z)}</text>`)}}else if(t.kind==="continuous"){let v=`${a}_grad`,b=Yn(o.colorStops);m.push(`<linearGradient id="${v}" x1="0" x2="1" y1="0" y2="0">`);for(let F of b)m.push(`<stop offset="${+(F.offset*100).toFixed(3)}%" stop-color="${F.color}"/>`);m.push("</linearGradient>");let C=t.barWidth;y.push(`<rect x="${h+M}" y="${S}" width="${C}" height="${Nt}" fill="url(#${v})" stroke="${l.text}" stroke-width="0.5"/>`);let R=S+Nt+Wo;y.push(`<text x="${h+M}" y="${R+A}" fill="${c}">${se(t.minText)}</text>`),y.push(`<text x="${h+M+C}" y="${R+A}" text-anchor="end" fill="${c}">${se(t.maxText)}</text>`);let X=R+A*2+Bo;t.noteLines.forEach((F,L)=>{y.push(`<text x="${h+M}" y="${X+L*A*Uo}" fill="${c}">${se(F)}</text>`)})}if(t.highlight!==null){let{itemX:v,swatchY:b,labelX:C,baseline:R}=Zn(t,h,d);y.push(`<rect x="${v}" y="${b}" width="${Me}" height="${Me}" fill="${se(t.highlight.color)}" stroke="${u}" stroke-width="${ho}"/>`),y.push(`<text x="${C}" y="${R}" fill="${u}">${se(t.highlight.label)}</text>`)}if(t.vectorKey){let v=Jn(t,h,d),b=Vn(t.vectorKey.colormapId),C=`${a}-vector-ramp`;m.push(`<linearGradient id="${se(C)}">${qn(t.vectorKey.colormapId).map(B=>`<stop offset="${B.offset}" stop-color="${B.color}"/>`).join("")}</linearGradient>`);let{x0:R,x1:X,y:F,head:L}=v.arrow;y.push(`<path d="M${R} ${F}L${X-L} ${F}" stroke="${b}" stroke-width="${Math.max(1,A*.12)}"/>`),y.push(`<polygon points="${X} ${F} ${X-L} ${F-L*.6} ${X-L} ${F+L*.6}" fill="${b}"/>`),y.push(`<text x="${v.labelX}" y="${v.labelBaseline}" fill="${u}">${se(t.vectorKey.label)}</text>`),y.push(`<rect x="${v.ramp.x}" y="${v.ramp.y}" width="${v.ramp.width}" height="${v.ramp.height}" fill="url(#${se(C)})"/>`),y.push(`<text x="${v.speedX}" y="${v.speedBaseline}" fill="${u}">${se(t.vectorKey.speed)}</text>`)}if(t.pagaKey){let v=Qn(t,h,d),[b,C]=v.nodes;y.push(`<path d="M${b} ${v.y}L${C} ${v.y}" stroke="${u}" stroke-width="${Math.max(1,A*.1)}"/>`);for(let R of v.nodes)y.push(`<circle cx="${R}" cy="${v.y}" r="${v.radius}" fill="${u}"/>`);y.push(`<text x="${v.labelX}" y="${v.baseline}" fill="${u}">${se(t.pagaKey.label)}</text>`)}return y.push("</g>"),{svg:y.join(""),defs:m.length?`<defs>${m.join("")}</defs>`:""}}i(hs,"renderSvgLegend");function ds({ctx:e,legendRect:t,legendPlan:o,model:n,fontFamily:a="Arial, Helvetica, sans-serif",backgroundFill:r="#ffffff",ink:l=pt}){let s=l.mutedText,u=l.text,c=l.mutedText;if(!e||!t)return;er(n,o);let{x:h,y:d,width:g,height:x}=t,M=Ze,A=o.fontPx;e.save(),r!=="transparent"&&(e.fillStyle=r,e.fillRect(h,d,g,x)),e.strokeStyle=l.frame,e.lineWidth=1,e.strokeRect(h,d,g,x),e.fillStyle=l.text,e.font=`600 ${A}px ${a}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(o.title,h+M,d+M+A);let y=d+o.listTop;if(e.font=`${A}px ${a}`,o.kind==="category"){let{entries:m,rowsPerColumn:k,columnWidth:S,lineHeight:v}=o,b=n.colors;for(let C=0;C<m.length;C++){let R=Math.floor(C/k),X=C%k,F=h+M+R*S,{swatchY:L,baseline:B}=Pt(y+X*v,v,A),U=F+Me+ot,{category:V,hidden:O,label:Y}=m[C];O?(e.strokeStyle=s,e.lineWidth=1,e.strokeRect(F,L,Me,Me)):(e.fillStyle=Po(b,V),e.fillRect(F,L,Me,Me),e.strokeStyle=u,e.lineWidth=ho,e.strokeRect(F,L,Me,Me)),e.fillStyle=O?s:u,e.fillText(Y,U,B)}}else if(o.kind==="continuous"){let m=o.barWidth,k=e.createLinearGradient(h+M,0,h+M+m,0);for(let v of Yn(n.colorStops))k.addColorStop(v.offset,v.color);e.fillStyle=k,e.fillRect(h+M,y,m,Nt),e.strokeStyle=l.text,e.lineWidth=.5,e.strokeRect(h+M,y,m,Nt);let S=y+Nt+Wo;e.fillStyle=c,e.textAlign="left",e.fillText(o.minText,h+M,S+A),e.textAlign="right",e.fillText(o.maxText,h+M+m,S+A),e.textAlign="left",o.noteLines.forEach((v,b)=>{e.fillText(v,h+M,S+A*2+Bo+b*A*Uo)})}if(o.highlight!==null){let{itemX:m,swatchY:k,labelX:S,baseline:v}=Zn(o,h,d);e.fillStyle=o.highlight.color,e.fillRect(m,k,Me,Me),e.strokeStyle=u,e.lineWidth=ho,e.strokeRect(m,k,Me,Me),e.fillStyle=u,e.textAlign="left",e.fillText(o.highlight.label,S,v)}if(o.vectorKey){let m=Jn(o,h,d),k=Vn(o.vectorKey.colormapId),{x0:S,x1:v,y:b,head:C}=m.arrow;e.strokeStyle=k,e.fillStyle=k,e.lineWidth=Math.max(1,A*.12),e.beginPath(),e.moveTo(S,b),e.lineTo(v-C,b),e.stroke(),e.beginPath(),e.moveTo(v,b),e.lineTo(v-C,b-C*.6),e.lineTo(v-C,b+C*.6),e.closePath(),e.fill();let R=e.createLinearGradient(m.ramp.x,0,m.ramp.x+m.ramp.width,0);for(let X of qn(o.vectorKey.colormapId))R.addColorStop(X.offset,X.color);e.fillStyle=R,e.fillRect(m.ramp.x,m.ramp.y,m.ramp.width,m.ramp.height),e.fillStyle=u,e.textAlign="left",e.fillText(o.vectorKey.label,m.labelX,m.labelBaseline),e.fillText(o.vectorKey.speed,m.speedX,m.speedBaseline)}if(o.pagaKey){let m=Qn(o,h,d),[k,S]=m.nodes;e.strokeStyle=u,e.fillStyle=u,e.lineWidth=Math.max(1,A*.1),e.beginPath(),e.moveTo(k,m.y),e.lineTo(S,m.y),e.stroke();for(let v of m.nodes)e.beginPath(),e.arc(v,m.y,m.radius,0,Math.PI*2),e.fill();e.textAlign="left",e.fillText(o.pagaKey.label,m.labelX,m.baseline)}e.restore()}i(ds,"drawCanvasLegend");function Qe(e,t){let[o,n,a]=t;return{x:e[0]*o+e[4]*n+e[8]*a+e[12],y:e[1]*o+e[5]*n+e[9]*a+e[13],z:e[2]*o+e[6]*n+e[10]*a+e[14],w:e[3]*o+e[7]*n+e[11]*a+e[15]}}i(Qe,"toClipSpace");function po(e,t){let o=0,n=1,a=[[e.z+e.w,t.z+t.w],[e.w-e.z,t.w-t.z]];for(let[r,l]of a){if(r<0&&l<0)return null;if(r===l)continue;let s=r/(r-l);r<0?s>o&&(o=s):l<0&&s<n&&(n=s)}return n>o?[o,n]:null}i(po,"clipSegmentDepthRange");function xt(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}i(xt,"lerpPoint");function mo({renderState:e,plotRect:t,crop:o=null}){let{source:n,scale:a,viewportToPlot:r}=zt({renderState:e,plotRect:t,crop:o}),l=n.viewportWidth,s=n.viewportHeight,u=i(h=>h.w>1e-9?{x:(h.x/h.w*.5+.5)*l,y:(-h.y/h.w*.5+.5)*s}:null,"clipToViewport"),c=i(h=>{let d=u(h);return d===null?null:r(d.x,d.y)},"toPlot");return{viewportW:l,viewportH:s,srcX0:n.x,srcY0:n.y,srcW:n.width,srcH:n.height,scale:a,viewportToPlot:r,clipToViewport:u,toPlot:c}}i(mo,"createPlotProjection");function xo(e){let t=e[0],o=e[1],n=e[2],a=e[3],r=e[4],l=e[5],s=e[6],u=e[7],c=e[8],h=e[9],d=e[10],g=e[11],x=e[12],M=e[13],A=e[14],y=e[15],m=t*l-o*r,k=t*s-n*r,S=t*u-a*r,v=o*s-n*l,b=o*u-a*l,C=n*u-a*s,R=c*M-h*x,X=c*A-d*x,F=c*y-g*x,L=h*A-d*M,B=h*y-g*M,U=d*y-g*A,V=m*U-k*B+S*L+v*F-b*X+C*R;if(!Number.isFinite(V)||V===0)return null;let O=1/V;return[(l*U-s*B+u*L)*O,(n*B-o*U-a*L)*O,(M*C-A*b+y*v)*O,(d*b-h*C-g*v)*O,(s*F-r*U-u*X)*O,(t*U-n*F+a*X)*O,(A*S-x*C-y*k)*O,(c*C-d*S+g*k)*O,(r*B-l*F+u*R)*O,(o*F-t*B-a*R)*O,(x*b-M*S+y*m)*O,(h*S-c*b-g*m)*O,(l*X-r*L-s*R)*O,(t*L-o*X+n*R)*O,(M*k-x*v-A*m)*O,(c*v-h*k+d*m)*O]}i(xo,"invertMatrix4");function or(e,t,o,n){let a=e[0]*t+e[4]*o+e[8]*n+e[12],r=e[1]*t+e[5]*o+e[9]*n+e[13],l=e[2]*t+e[6]*o+e[10]*n+e[14],s=e[3]*t+e[7]*o+e[11]*n+e[15];return Math.abs(s)>1e-12?[a/s,r/s,l/s]:null}i(or,"unproject");function va(e,t,o,n,a){let r=or(e,o,n,-1),l=or(e,o,n,1);if(r===null||l===null)return null;let s=l[2]-r[2];if(s===0)return null;let u=(a-r[2])/s;if(!Number.isFinite(u))return null;let c=[r[0]+(l[0]-r[0])*u,r[1]+(l[1]-r[1])*u,a];return t[3]*c[0]+t[7]*c[1]+t[11]*c[2]+t[15]>0?c:null}i(va,"rayOnPlane");function ir({dimension:e,navigationMode:t}){return e<=2&&t==="planar"}i(ir,"figureViewHasAxes");function sr(e,t){return e.map(o=>t===!0&&ir({dimension:o.scientificState.dimensionLevel,navigationMode:o.cameraState.navigationMode}))}i(sr,"figurePanelAxes");function lr({renderState:e,crop:t=null,dimension:o,cameraState:n,normTransform:a}){let r=In({renderState:e,crop:t}),l=uo(n,"Figure axis camera state"),s=2*r.x/r.viewportWidth-1,u=2*(r.x+r.width)/r.viewportWidth-1,c=1-2*r.y/r.viewportHeight,h=1-2*(r.y+r.height)/r.viewportHeight,d=[[s,h],[u,h],[s,c],[u,c]];if(!ir({dimension:o,navigationMode:l.navigationMode}))throw new RangeError("Only a 1-D or 2-D view seen planar has axes (figureViewHasAxes).");let g=e.mvpMatrix,x=xo(g);if(x===null)return null;let M=i((S,v)=>{let b=va(x,g,S,v,0);return b===null?null:Gn(b[0],b[1],a)},"toAxes"),A=1/0,y=-1/0,m=1/0,k=-1/0;for(let[S,v]of d){let b=M(S,v);if(b===null||!Number.isFinite(b.x)||!Number.isFinite(b.y))return null;b.x<A&&(A=b.x),b.x>y&&(y=b.x),b.y<m&&(m=b.y),b.y>k&&(k=b.y)}return!(y>A)||!(k>m)?null:{minX:A,maxX:y,minY:m,maxY:k}}i(lr,"computeSourceAxisBounds");function ba({ticks:e,step:t}){let o=0;for(let a of e)o=Math.max(o,Math.abs(a));let n=gn(o,t);return e.map(a=>$t(a,n))}i(ba,"tickLabels");var ga=5,wa=.5,Ma=[1,2,2.5,4,5];function _a(e){let t=Math.floor(bn(e)),o=+`1e${t}`,n=e/o;for(let a of Ma)if(a>n*(1+1e-9))return a*o;return+`1e${t+1}`}i(_a,"nextNiceStep");function Aa(e,t,o){if(!Number.isFinite(e)||!Number.isFinite(t)||!(t>e))throw new RangeError("Figure axis bounds must be finite with max above min.");if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis step must be a finite positive number.");let n=t-e,a=n*1e-9,r=[];for(let l=Math.ceil((e-a)/o);l*o<=t+a;l++)r.push(+(l*o).toFixed(12));return{labels:ba({ticks:r,step:o}),fractions:r.map(l=>Math.min(1,Math.max(0,(l-e)/n)))}}i(Aa,"axisTicksAtStep");function nr({min:e,max:t,lengthPx:o,direction:n,fontPx:a,measureText:r}){if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis length must be a finite positive number.");if(n!=="x"&&n!=="y")throw new TypeError('Figure axis direction must be "x" or "y".');let l=Math.max(4,a*wa),s=i(d=>n==="x"?r(d,a):a,"extentOf"),u=i(d=>{let g=d.labels.map(s);for(let x=1;x<d.fractions.length;x++)if((d.fractions[x]-d.fractions[x-1])*o<(g[x-1]+g[x])/2+l)return!1;return!0},"fits"),c=Pn(e,t,ga).step,h=null;for(;;){let d=Aa(e,t,c);if(d.labels.length>=2&&u(d))return d;if(d.labels.length===1&&h===null&&(h=d),c>=t-e)return h??d;c=_a(c)}}i(nr,"planAxisTicks");var rr=6,It=5,Vt=.8,Tt=.3,Ea=.35,Ta=.3,ka=.4,Sa=4;function ar(e,t){if(!(Number.isFinite(e)&&e>0))throw new RangeError(`Figure axes are drawn with a positive ${t} font size, not ${e}.`);return Math.max(6,Math.round(e))}i(ar,"axisFontOf");function Xo({bounds:e,plotWidth:t,plotHeight:o,xLabel:n="",yLabel:a="",tickFontPx:r,labelFontPx:l=null,measureText:s}){if(!(t>0)||!(o>0)||!Number.isFinite(t)||!Number.isFinite(o))throw new RangeError("Figure axes are planned for a plot of finite positive size.");let u=ar(r,"tick"),c=l===null?u:ar(l,"axis label"),h=nr({min:e.minX,max:e.maxX,lengthPx:t,direction:"x",fontPx:u,measureText:s}),d=nr({min:e.minY,max:e.maxY,lengthPx:o,direction:"y",fontPx:u,measureText:s}),g=String(n??"").trim(),x=String(a??"").trim(),M=Math.max(3,Math.round(u*Ta)),A=Math.max(4,Math.round(c*ka)),y=o+rr,m=-rr,k=[{x1:0,y1:y,x2:t,y2:y},{x1:m,y1:0,x2:m,y2:o}],S=[],v=m-It,b=t,C=0,R=y+It,X=i((I,$,z,_)=>{v=Math.min(v,I),b=Math.max(b,$),C=Math.min(C,z),R=Math.max(R,_)},"reach"),F=m-It-M,L=F,B=[];d.fractions.forEach((I,$)=>{let z=o-I*o;k.push({x1:m,y1:z,x2:m-It,y2:z});let _=z+Ea*u,P=F-s(d.labels[$],u);L=Math.min(L,P),S.push({text:d.labels[$],x:F,y:_,anchor:"end",fontPx:u,vertical:!1}),B.push({left:P,bottom:_+Tt*u}),X(P,F,_-Vt*u,_+Tt*u)});let U=h.labels.map(I=>s(I,u)/2),V=y+It+M;h.fractions.forEach((I,$)=>{let z=I*t-U[$];for(let _ of B)z<F&&_.left<I*t+U[$]&&(V=Math.max(V,_.bottom+M))});let O=V+Vt*u;if(h.fractions.forEach((I,$)=>{let z=I*t;k.push({x1:z,y1:y,x2:z,y2:y+It});let _=U[$];S.push({text:h.labels[$],x:z,y:O,anchor:"middle",fontPx:u,vertical:!1}),X(z-_,z+_,V,O+Tt*u)}),g){let I=O+Tt*u+A+Vt*c,$=s(g,c)/2,z=Math.max(t/2,$);S.push({text:g,x:z,y:I,anchor:"middle",fontPx:c,vertical:!1}),X(z-$,z+$,I-Vt*c,I+Tt*c)}if(x){let I=L-A-Tt*c,$=s(x,c)/2,z=Math.min(o/2,o-$);S.push({text:x,x:I,y:z,anchor:"middle",fontPx:c,vertical:!0}),X(I-Vt*c,I+Tt*c,z-$,z+$)}let Y=i(I=>I>0?Math.ceil(I+Sa):0,"margin");return{plotWidth:t,plotHeight:o,lines:k,texts:S,margins:{left:Y(-v),right:Y(b-t),top:Y(-C),bottom:Y(R-o)}}}i(Xo,"planFigureAxes");function cr(e,t){if(Math.abs(t.width-e.plotWidth)>1e-6||Math.abs(t.height-e.plotHeight)>1e-6)throw new RangeError("Figure axes are drawn on the plot they were planned for (planFigureAxes).");let{x:o,y:n}=t;return{lines:e.lines.map(a=>({x1:a.x1+o,y1:a.y1+n,x2:a.x2+o,y2:a.y2+n})),texts:e.texts.map(a=>({...a,x:a.x+o,y:a.y+n}))}}i(cr,"placeFigureAxes");function ks({plotRect:e,axes:t,fontFamily:o="Arial, Helvetica, sans-serif",color:n="#111"}){let{lines:a,texts:r}=cr(t,e),l=[`<g font-family="${se(o)}" fill="${se(n)}" stroke="${se(n)}" stroke-width="1">`];for(let s of a)l.push(`<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}"/>`);for(let s of r){let u=s.vertical?` transform="rotate(-90 ${s.x} ${s.y})"`:"";l.push(`<text x="${s.x}" y="${s.y}" text-anchor="${s.anchor}" font-size="${s.fontPx}" stroke="none"${u}>${se(s.text)}</text>`)}return l.push("</g>"),l.join("")}i(ks,"renderSvgAxes");var Ra={middle:"center",end:"right"};function Ss({ctx:e,plotRect:t,axes:o,fontFamily:n="Arial, Helvetica, sans-serif",color:a="#111"}){let{lines:r,texts:l}=cr(o,t);e.save(),e.strokeStyle=a,e.fillStyle=a,e.lineWidth=1,e.textBaseline="alphabetic",e.beginPath();for(let s of r)e.moveTo(s.x1,s.y1),e.lineTo(s.x2,s.y2);e.stroke();for(let s of l)e.font=`${s.fontPx}px ${n}`,e.textAlign=Ra[s.anchor],s.vertical?(e.save(),e.translate(s.x,s.y),e.rotate(-Math.PI/2),e.fillText(s.text,0,0),e.restore()):e.fillText(s.text,s.x,s.y);e.restore()}i(Ss,"drawCanvasAxes");function $a(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("Figure export panel index must be a non-negative integer.");let t=e,o="";do o=String.fromCharCode(65+t%26)+o,t=Math.floor(t/26)-1;while(t>=0);return o}i($a,"panelLetter");function fr(e,t){return`${$a(t)}. ${String(e?.name??(e?.label||String(e?.id||"live")))}`}i(fr,"panelTitle");var La=40,Fa=.5,Ca=.01,za=.5;function ur({vectorField:e,positions:t,dimension:o,transparency:n,renderState:a,plotRect:r,crop:l=null}){let{label:s,colormapId:u,vectors:c,maxMagnitude:h,unitsPerRender:d}=e,{source:g,viewportToPlot:x}=zt({renderState:a,plotRect:r,crop:l}),M=a.mvpMatrix,A=x(g.x,g.y),y=r.width/g.width,m=Math.max(r.width,r.height)/La,k=Math.max(1,Math.round(r.width/m)),S=Math.max(1,Math.round(r.height/m)),v=r.width/k,b=r.height/S,C=Fa*Math.min(v,b),R=3*C,X=k*S,F=new Float64Array(X),L=new Float64Array(X*2),B=new Float64Array(X),U=new Float64Array(3),V=new Float64Array(3),O=h>0?.01/h:0,Y=0,I=n.length;for(let oe=0;oe<I;oe++){if(n[oe]!==1)continue;let he=oe*o,Fe=0,_e=!0;for(let ye=0;ye<o;ye++){let $e=c[he+ye];Number.isFinite($e)||(_e=!1),Fe+=$e*$e}if(!_e)continue;let T=t[he],q=o>1?t[he+1]:0,J=o>2?t[he+2]:0;if(!Bn(M,g,T,q,J,U))continue;let ne=c[he],ae=o>1?c[he+1]:0,re=o>2?c[he+2]:0,ce=0,Z=0;if(O>0&&Fe>0){if(!Un(M,g,T+ne*O,q+ae*O,J+re*O,V))continue;ce=(V[0]-U[0])*y/O,Z=(V[1]-U[1])*y/O}Y++;let Re=A.x+U[0]*y-r.x,Te=A.y+U[1]*y-r.y,de=Math.max(0,Math.ceil((Re-R)/v-.5)),ge=Math.min(k-1,Math.floor((Re+R)/v-.5)),Pe=Math.max(0,Math.ceil((Te-R)/b-.5)),Ie=Math.min(S-1,Math.floor((Te+R)/b-.5)),we=Math.sqrt(Fe);for(let ye=Pe;ye<=Ie;ye++){let $e=(ye+.5)*b-Te;for(let Oe=de;Oe<=ge;Oe++){let De=(Oe+.5)*v-Re,ze=De*De+$e*$e;if(ze>R*R)continue;let K=Math.exp(-ze/(2*C*C)),Q=ye*k+Oe;F[Q]+=K,L[Q*2]+=K*ce,L[Q*2+1]+=K*Z,B[Q]+=K*we}}}let $={arrows:[],step:m,strokeWidth:Na(m),speedMax:h*d,colormapId:u,label:s,cells:Y};if(Y===0)return $;let z=[...F].filter(oe=>oe>0).sort((oe,he)=>oe-he),_=z[Math.min(z.length-1,Math.floor(.99*(z.length-1)))],P=Ca*_,G=0,fe=0;for(let oe=0;oe<X;oe++){if(!(F[oe]>0)||F[oe]<P)continue;let he=Math.max(1,F[oe]);G+=Math.hypot(L[oe*2],L[oe*2+1])/he,fe++}if(!(G>0))return $;let xe=za*Math.min(v,b)/(G/fe),Xe=_t(u),Le=[];for(let oe=0;oe<X;oe++){if(!(F[oe]>0)||F[oe]<P)continue;let he=Math.max(1,F[oe]),Fe=L[oe*2]/he*xe,_e=L[oe*2+1]/he*xe,T=Math.hypot(Fe,_e);if(!(T>.05*v))continue;let q=r.x+(oe%k+.5)*v,J=r.y+(Math.floor(oe/k)+.5)*b,ne=Math.min(1,B[oe]/F[oe]/h),ae=Xe.sample(ne).map(re=>Math.round(Math.max(0,Math.min(1,re))*255));Le.push({x0:q-Fe/2,y0:J-_e/2,x1:q+Fe/2,y1:J+_e/2,head:Math.min(T*.45,.4*Math.min(v,b)),rgb:ae})}return{...$,arrows:Le}}i(ur,"planVectorFieldFigure");function Na(e){return Math.max(.6,e*.07)}i(Na,"strokeWidthOf");function hr(e){let t=e.x1-e.x0,o=e.y1-e.y0,n=Math.hypot(t,o),a=t/n,r=o/n,l=e.x1-a*e.head,s=e.y1-r*e.head,u=e.head*.5;return[e.x1,e.y1,l-r*u,s+a*u,l+r*u,s-a*u]}i(hr,"headOf");function dr(e){let t=e.x1-e.x0,o=e.y1-e.y0,n=Math.hypot(t,o);return[e.x1-t/n*e.head*.8,e.y1-o/n*e.head*.8]}i(dr,"shaftEnd");function Pa(e){return e===0?"0":e>=100?String(Math.round(e)):String(Number(e.toPrecision(3)))}i(Pa,"formatSpeed");function pr(e){return[`${e.label}: mean arrows of nearby cells`,`speed 0 – ${Pa(e.speedMax)}`]}i(pr,"vectorFieldKeyText");function mr(e){let[t,o]=pr({label:e.label,speedMax:e.maxMagnitude*e.unitsPerRender});return{label:t,speed:o,colormapId:e.colormapId}}i(mr,"vectorFieldLegendKey");var ue=i(e=>e.toFixed(2),"f");function Ia(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:a,haloColor:r,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");let s=['<g class="cellucid-vector-field" stroke-linecap="round" stroke-linejoin="round">'],u=e.strokeWidth;for(let c of e.arrows){let[h,d]=dr(c),g=hr(c).map(ue).join(" "),x=`rgb(${c.rgb.join(",")})`,M=se(r);s.push(`<path d="M${ue(c.x0)} ${ue(c.y0)}L${ue(h)} ${ue(d)}" fill="none" stroke="${M}" stroke-width="${ue(u*2.6)}"/><polygon points="${g}" fill="${M}" stroke="${M}" stroke-width="${ue(u*1.6)}"/><path d="M${ue(c.x0)} ${ue(c.y0)}L${ue(h)} ${ue(d)}" fill="none" stroke="${x}" stroke-width="${ue(u)}"/><polygon points="${g}" fill="${x}"/>`)}return s.push("</g>"),l&&s.push(Da(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:a})),s.join("")}i(Ia,"renderSvgVectorField");function xr(e,{plotRect:t,fontSizePx:o,measure:n}){let[a,r]=pr(e),l=Math.max(8,o*.85),s=l*.5,u=l*5,c=l*2.2,h=t.width-s*4-c,d=n(a,l)<=h?[a]:Wn(a,h,l,n),g=[...d,r],M=Math.max(...d.map(k=>n(k,l)+c),n(r,l)+u+l*.6)+s*2,A=l*(1.4*(g.length-1)+1.2)+s*2,y=Math.max(t.x+s,t.x+t.width-M-s),m=Math.max(t.y+s,t.y+t.height-A-s);return{lines:g,labelLines:d.length,size:l,pad:s,rampWidth:u,x:y,y:m,width:M,height:A}}i(xr,"planVectorFieldKey");function yr(e,t){return e.length*t*.62}i(yr,"estimateTextWidth");function Da(e,{plotRect:t,ink:o,fontFamily:n,fontSizePx:a}){if(e.arrows.length===0)return"";let r=xr(e,{plotRect:t,fontSizePx:a,measure:yr}),l=_t(e.colormapId),s=[0,.25,.5,.75,1].map(m=>{let k=l.sample(m).map(S=>Math.round(Math.max(0,Math.min(1,S))*255));return`<stop offset="${m}" stop-color="rgb(${k.join(",")})"/>`}).join(""),u=`cellucid-vector-ramp-${Math.round(r.x)}-${Math.round(r.y)}`,c=r.y+r.pad+r.size,h=i(m=>c+m*r.size*1.4,"lineAt"),d=h(r.labelLines),g=c-r.size*.35,x=l.sample(.6).map(m=>Math.round(Math.max(0,Math.min(1,m))*255)),M=r.x+r.pad,A=M+r.size*1.6,y=r.lines.slice(0,r.labelLines).map((m,k)=>`<text x="${ue(A+r.size*.6)}" y="${ue(h(k))}" fill="${se(o.surfaceInk)}">${se(m)}</text>`).join("");return`<g class="cellucid-vector-field-key" font-family="${se(n)}" font-size="${ue(r.size)}"><defs><linearGradient id="${u}">${s}</linearGradient></defs><rect x="${ue(r.x)}" y="${ue(r.y)}" width="${ue(r.width)}" height="${ue(r.height)}" rx="${ue(r.size*.3)}" fill="${se(o.surface)}" fill-opacity="0.85" stroke="${se(o.frame)}"/><path d="M${ue(M)} ${ue(g)}L${ue(A-r.size*.4)} ${ue(g)}" stroke="rgb(${x.join(",")})" stroke-width="${ue(Math.max(1,r.size*.12))}"/><polygon points="${ue(A)} ${ue(g)} ${ue(A-r.size*.55)} ${ue(g-r.size*.3)} ${ue(A-r.size*.55)} ${ue(g+r.size*.3)}" fill="rgb(${x.join(",")})"/>`+y+`<rect x="${ue(M)}" y="${ue(d-r.size*.75)}" width="${ue(r.rampWidth)}" height="${ue(r.size*.7)}" fill="url(#${u})"/><text x="${ue(M+r.rampWidth+r.size*.6)}" y="${ue(d)}" fill="${se(o.surfaceInk)}">${se(r.lines[r.labelLines])}</text></g>`}i(Da,"renderSvgKey");function Oa(e,t,{plotRect:o,ink:n,fontFamily:a,fontSizePx:r,haloColor:l,inPlotKey:s}){if(typeof s!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.lineCap="round",e.lineJoin="round";let u=t.strokeWidth;for(let c of["halo","color"])for(let h of t.arrows){let[d,g]=dr(h),x=hr(h),M=c==="halo"?l:`rgb(${h.rgb.join(",")})`;e.strokeStyle=M,e.fillStyle=M,e.lineWidth=c==="halo"?u*2.6:u,e.beginPath(),e.moveTo(h.x0,h.y0),e.lineTo(d,g),e.stroke(),e.beginPath(),e.moveTo(x[0],x[1]),e.lineTo(x[2],x[3]),e.lineTo(x[4],x[5]),e.closePath(),e.fill(),c==="halo"&&(e.lineWidth=u*1.6,e.stroke())}if(s&&t.arrows.length>0){let c=xr(t,{plotRect:o,fontSizePx:r,measure:i((S,v)=>(e.font=`${v}px ${a}`,Math.max(e.measureText(S).width,yr(S,v))),"measure")}),h=_t(t.colormapId);e.globalAlpha=.85,e.fillStyle=n.surface,e.fillRect(c.x,c.y,c.width,c.height),e.globalAlpha=1,e.strokeStyle=n.frame,e.lineWidth=1,e.strokeRect(c.x,c.y,c.width,c.height);let d=c.y+c.pad+c.size,g=i(S=>d+S*c.size*1.4,"lineAt"),x=g(c.labelLines),M=d-c.size*.35,A=`rgb(${h.sample(.6).map(S=>Math.round(Math.max(0,Math.min(1,S))*255)).join(",")})`,y=c.x+c.pad,m=y+c.size*1.6;e.strokeStyle=A,e.fillStyle=A,e.lineWidth=Math.max(1,c.size*.12),e.beginPath(),e.moveTo(y,M),e.lineTo(m-c.size*.4,M),e.stroke(),e.beginPath(),e.moveTo(m,M),e.lineTo(m-c.size*.55,M-c.size*.3),e.lineTo(m-c.size*.55,M+c.size*.3),e.closePath(),e.fill();let k=e.createLinearGradient(y,0,y+c.rampWidth,0);for(let S of[0,.25,.5,.75,1])k.addColorStop(S,`rgb(${h.sample(S).map(v=>Math.round(Math.max(0,Math.min(1,v))*255)).join(",")})`);e.fillStyle=k,e.fillRect(y,x-c.size*.75,c.rampWidth,c.size*.7),e.fillStyle=n.surfaceInk,e.font=`${c.size}px ${a}`,e.textBaseline="alphabetic",e.textAlign="left",c.lines.slice(0,c.labelLines).forEach((S,v)=>e.fillText(S,m+c.size*.6,g(v))),e.fillText(c.lines[c.labelLines],y+c.rampWidth+c.size*.6,x)}e.restore()}i(Oa,"drawCanvasVectorField");function Is({data:e,dimension:t,renderState:o,plotRect:n,crop:a,ink:r,fontFamily:l,fontSizePx:s,haloColor:u,inPlotKey:c}){if(e.vectorField===null||e.vectorField===void 0)return"";let h=ur({vectorField:e.vectorField,positions:e.positions,dimension:t,transparency:e.transparency,renderState:o,plotRect:n,crop:a});return Ia(h,{plotRect:n,ink:r,fontFamily:l,fontSizePx:s,haloColor:u,inPlotKey:c})}i(Is,"vectorFieldSvgOf");function Ds(e,{data:t,dimension:o,renderState:n,plotRect:a,crop:r,ink:l,fontFamily:s,fontSizePx:u,haloColor:c,inPlotKey:h}){if(t.vectorField===null||t.vectorField===void 0)return;let d=ur({vectorField:t.vectorField,positions:t.positions,dimension:o,transparency:t.transparency,renderState:n,plotRect:a,crop:r});Oa(e,d,{plotRect:a,ink:l,fontFamily:s,fontSizePx:u,haloColor:c,inPlotKey:h})}i(Ds,"drawCanvasVectorFieldOf");var We=20,yo=34,Ko=14,Dt=16,Ba=10,gr=i(e=>Ba*e,"legendMinWidthBeside"),Ua=10,vo=8,Go=96,Wa=.5,wr=80,Xa=64,yt=1e-6;function Mr(e){let t=Number(e);return t>0?t:Ko}i(Mr,"titleFontOf");function _r(e){let t=Number(e);return t>0?t:12}i(_r,"legendFontOf");function Ar({width:e,height:t,plotAspect:o,title:n="",titleFontSizePx:a=Ko,axes:r=null,includeLegend:l=!0,legendPosition:s="right",legendModel:u=null,legendFieldKey:c=null,legendHighlight:h=null,legendVectorKey:d=null,legendPagaKey:g=null,legendFontSizePx:x=12,fontFamily:M="Arial, Helvetica, sans-serif",measureText:A=null}){let y=A??Io(M),m=String(n||"").trim(),k=m!=="",S=Mr(a),{width:v,height:b}=On({aspect:o,width:Math.max(1,Math.round(e)),height:Math.max(1,Math.round(t))}),C=r===null?null:Xo({...r,plotWidth:v,plotHeight:b,measureText:y}),R=i(xe=>Math.max(Ua,C===null?0:C.margins[xe]),"margin"),X=R("left"),F=R("right"),L=R("top"),B=R("bottom"),U=k?yo:0,V={x:We+X,y:We+U+L,width:v,height:b},O=V.x+v+F,Y=V.y+b+B,I=null,$=null;if(l&&(u||h||d||g)){let xe=_r(x);s==="right"?($=mt({model:u,fieldKey:c,fontPx:xe,measureText:y,placement:"beside",extentPx:b,minWidth:gr(xe),highlight:h,vectorKey:d,pagaKey:g}),I={x:O+Dt,y:V.y,width:$.width,height:$.height}):($=mt({model:u,fieldKey:c,fontPx:xe,measureText:y,placement:"below",extentPx:v,highlight:h,vectorKey:d,pagaKey:g}),I={x:V.x,y:Y+Dt,width:$.width,height:$.height})}let z=k?y(m,S):0,_=Math.max(O,I?I.x+I.width:0,We+z),P=Math.max(Y,I?I.y+I.height:0),G=Math.ceil(_+We),fe=Math.ceil(P+We);return{outerPadding:We,totalWidth:G,totalHeight:fe,titleFontPx:S,titleRect:k?{x:We,y:We,width:G-We*2,height:yo}:null,plotRect:V,axes:C,legendRect:I,legendPlan:$,vectorKeyInLegend:$!==null&&$.vectorKey!==null&&$.vectorKey!==void 0,pagaKeyInLegend:$!==null&&$.pagaKey!==null&&$.pagaKey!==void 0}}i(Ar,"computeSingleViewLayout");function Ga(e,t){return e.label===t.label&&e.speed===t.speed&&e.colormapId===t.colormapId}i(Ga,"sameVectorKey");function Ka(e,t){return e.label===t.label}i(Ka,"samePagaKey");function vr(e,t){let o=e.filter(n=>n!==null);return o.length>0&&o.every(n=>t(n,o[0]))?o[0]:null}i(vr,"sharedKeyOf");function Ha(e,t){if(!Number.isSafeInteger(e)||e<1)throw new RangeError("A grid figure arranges one or more panels.");if(!Number.isSafeInteger(t)||t<1)throw new RangeError("A grid figure needs its arrangement's columns (a whole number, at least 1).");let o=Math.min(t,e);return{cols:o,rows:Math.ceil(e/o)}}i(Ha,"computeGridDims");function Ya(e){return{padding:Ue(Math.round(e*.65),6,12),header:Math.max(18,Math.round(e*1.5))}}i(Ya,"gridCellMetrics");function ja({plotHeight:e,cols:t,rows:o,plotAspects:n,titleWidths:a,panelAxes:r,paneLegends:l,sharedLegend:s,legendPosition:u,metrics:c,legendFontPx:h,measure:d}){let{padding:g,header:x}=c,M=new Array(t).fill(0),A=new Array(t).fill(0),y=new Array(t).fill(0),m=new Array(t).fill(0),k=new Array(o).fill(0),S=new Array(o).fill(0),v=new Array(o).fill(0),b=new Array(o).fill(0),C=i(_=>_%t,"colOf"),R=i(_=>Math.floor(_/t),"rowOf"),X=n.map((_,P)=>{let G=C(P),fe=R(P);if(y[G]=Math.max(y[G],e*_),r[P]===null)return null;let xe=Xo({...r[P],plotWidth:e*_,plotHeight:e,measureText:d});return M[G]=Math.max(M[G],xe.margins.left),A[G]=Math.max(A[G],xe.margins.right),k[fe]=Math.max(k[fe],xe.margins.top),S[fe]=Math.max(S[fe],xe.margins.bottom),xe}),F=l.map((_,P)=>{if(_===null||_.side!=="right")return null;let G=mt({model:_.model,fieldKey:_.fieldKey,fontPx:h,measureText:d,placement:"beside",extentPx:e,minWidth:Go,highlight:_.highlight,vectorKey:_.vectorKey,pagaKey:_.pagaKey});return m[C(P)]=Math.max(m[C(P)],vo+G.width),b[R(P)]=Math.max(b[R(P)],G.height),G}),L=y.map((_,P)=>M[P]+_+A[P]+m[P]);a.forEach((_,P)=>{let G=C(P),fe=M[G]+(y[G]-e*n[P])/2;L[G]=Math.max(L[G],fe+_)});let B=i((_,P)=>mt({model:_.model,fieldKey:_.fieldKey,fontPx:h,measureText:d,placement:"below",extentPx:P,minWidth:Go,highlight:_.highlight,vectorKey:_.vectorKey,pagaKey:_.pagaKey}),"planBelow");l.forEach((_,P)=>{if(_===null||_.side!=="below")return;let G=C(P);L[G]=Math.max(L[G],B(_,L[G]).width)}),l.forEach((_,P)=>{if(_===null||_.side!=="below")return;let G=B(_,L[C(P)]);F[P]=G,v[R(P)]=Math.max(v[R(P)],vo+G.height)});let U=L.map(_=>g*2+_),V=S.map((_,P)=>g*2+x+k[P]+Math.max(e+_+v[P],b[P])),O=U.reduce((_,P)=>_+P,0),Y=V.reduce((_,P)=>_+P,0),I=null,$=O,z=Y;return s!==null&&u==="right"?(I=mt({model:s.model,fieldKey:s.fieldKey,fontPx:h,measureText:d,placement:"beside",extentPx:Y-g*2-x-k[0],minWidth:gr(h),highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),$=O+Dt+I.width,z=Math.max(Y,g+x+k[0]+I.height)):s!==null&&(I=mt({model:s.model,fieldKey:s.fieldKey,fontPx:h,measureText:d,placement:"below",extentPx:O-g*2,highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),$=Math.max(O,g*2+I.width),z=Y+Dt+I.height),{plotHeight:e,axes:X,colAxisLeft:M,colAxisRight:A,colPlotWidth:y,rowAxisTop:k,rowAxisBottom:S,colWidths:U,rowHeights:V,gridWidth:O,gridHeight:Y,plans:F,sharedPlan:I,contentWidth:$,contentHeight:z}}i(ja,"composeGrid");function Er({width:e,height:t,columns:o,views:n,plotAspects:a,panelAxes:r,title:l="",titleFontSizePx:s=Ko,includeLegend:u=!0,legendPosition:c="right",legendHighlight:h=null,legendVectorKeys:d=null,legendPagaKeys:g=null,fontSize:x,legendFontSizePx:M=12,fontFamily:A="Arial, Helvetica, sans-serif",measureText:y=null}){if(!Array.isArray(a)||a.length!==n.length)throw new TypeError("Grid figure layout requires one plot aspect per view.");if(!Array.isArray(r)||r.length!==n.length||r.some(K=>K!==null&&(typeof K!="object"||typeof K.bounds!="object"||K.bounds===null)))throw new TypeError("Grid figure layout requires what each panel's axes show, or null (figurePanelAxes).");if(h!==null&&(!Array.isArray(h.panels)||h.panels.length!==n.length))throw new TypeError("Grid figure layout requires whether each panel draws highlighted cells.");for(let K of a)if(!(typeof K=="number"&&Number.isFinite(K)&&K>0))throw new TypeError("A grid panel's plot aspect must be a finite positive number.");let m=y??Io(A),k=String(l||"").trim(),S=k!=="",v=Mr(s),b=_r(M),C=S?yo:0,R=We,X=We+C,F=Math.max(1,Math.round(e)),L=Math.max(1,Math.round(t)),{cols:B,rows:U}=Ha(n.length,o),V=Ya(x),O=i(K=>h!==null&&h.panels[K]?h.entry:null,"highlightOf"),Y=h!==null&&h.panels.some(Boolean)?h.entry:null;if(d!==null&&(!Array.isArray(d)||d.length!==n.length))throw new TypeError("Grid figure layout requires one vector field key (or null) per panel.");if(g!==null&&(!Array.isArray(g)||g.length!==n.length))throw new TypeError("Grid figure layout requires one PAGA graph key (or null) per panel.");let I=i(K=>u&&d!==null?d[K]??null:null,"vectorKeyOf"),$=i(K=>u&&g!==null?g[K]??null:null,"pagaKeyOf"),z=n.map((K,Q)=>I(Q)),_=n.map((K,Q)=>$(Q)),P=vr(z,Ga),G=vr(_,Ka),fe=u?tr(n):null,xe=n.every(K=>K.scientificState.legendModel==null),Xe=(z.every(K=>K===null)||P!==null)&&(_.every(K=>K===null)||G!==null),Le=fe!==null?{...fe,highlight:Y,vectorKey:P,pagaKey:G}:u&&xe&&Xe&&(Y!==null||P!==null||G!==null)?{fieldKey:null,model:null,highlight:Y,vectorKey:P,pagaKey:G}:null,oe=n.map((K,Q)=>m(fr(K,Q),x)),he=Xa;for(let K of a)he=Math.max(he,wr/K);he=Math.ceil(he-yt);let Fe=i((K,Q,ve=Le)=>ja({plotHeight:K,cols:B,rows:U,plotAspects:a,titleWidths:oe,panelAxes:r,paneLegends:Q,sharedLegend:ve,legendPosition:c,metrics:V,legendFontPx:b,measure:m}),"compose"),_e=i(K=>Math.max((We*2+K.contentWidth)/F,(We*2+C+K.contentHeight)/L),"overflowOf"),T=i((K,Q,ve=!0)=>_e(Fe(K,Q,ve?Le:null))<=1+yt,"fitsAt"),q=i((K,Q=!0)=>{let ve=i(ke=>T(ke,K,Q),"fits"),H=he;if(!ve(H))return H;let j=Math.max(H,L);if(ve(j))return j;for(;j-H>1;){let ke=Math.floor((H+j)/2);ve(ke)?H=ke:j=ke}return H},"largestFitting"),J=q(n.map(()=>null),!1),ne=n.map(()=>null);if(u&&Le===null){let K=n.map((ve,H)=>{let j=ve.scientificState.legendModel??null,ke=O(H),ee=I(H),pe=$(H);return j===null&&ke===null&&ee===null&&pe===null?null:{model:j,fieldKey:j===null?null:ve.scientificState.fieldKey,highlight:ke,vectorKey:ee,pagaKey:pe}}),Q=i(ve=>K.map(H=>H===null?null:{...H,side:ve}),"sided");if(c==="right"){let ve=K.map((H,j)=>{if(H===null)return null;let ke=mt({model:H.model,fieldKey:H.fieldKey,fontPx:b,measureText:m,placement:"beside",extentPx:J,minWidth:Go,highlight:H.highlight,vectorKey:H.vectorKey,pagaKey:H.pagaKey});return{...H,side:ke.width<=J*a[j]?"right":"below"}});ne=re([ve,Q("right"),Q("below")])}else ne=Q("below")}function ae(K){return Math.max(q(K),Math.min(J,Math.ceil(J*Wa-yt)),he)}i(ae,"heightFor");function re(K){let Q=null;for(let ve of K){let H=ae(ve),j=Math.max(1,_e(Fe(H,ve)));if(j<=1+yt)return ve;(Q===null||j<Q.overflow-yt||Math.abs(j-Q.overflow)<=yt&&H>Q.plotHeight)&&(Q={arrangement:ve,plotHeight:H,overflow:j})}return Q.arrangement}i(re,"arrangementOf");let ce=ae(ne),Z=Fe(ce,ne),{plotHeight:Re}=Z,{padding:Te,header:de}=V,ge=[],Pe=R;for(let K of Z.colWidths)ge.push(Pe),Pe+=K;let Ie=[],we=X;for(let K of Z.rowHeights)Ie.push(we),we+=K;let ye=n.map((K,Q)=>{let ve=Q%B,H=Math.floor(Q/B),j=ge[ve],ke=Ie[H],ee=Re*a[Q],pe=j+Te+Z.colAxisLeft[ve],le={x:pe+(Z.colPlotWidth[ve]-ee)/2,y:ke+Te+de+Z.rowAxisTop[H],width:ee,height:Re},be=ne[Q],Ge=Z.plans[Q],Be=null;return be!==null&&be.side==="right"?Be={x:pe+Z.colPlotWidth[ve]+Z.colAxisRight[ve]+vo,y:le.y,width:Ge.width,height:Ge.height}:be!==null&&(Be={x:j+Te,y:le.y+Re+Z.rowAxisBottom[H]+vo,width:Ge.width,height:Ge.height}),{legendModel:be?.model??null,legendFieldKey:be?.fieldKey??null,legendPlan:be===null?null:Ge,legendSide:be?.side??null,labelX:le.x,labelY:ke+Te+Math.min(x,de),panelRect:{x:j+1,y:ke+1,width:Z.colWidths[ve]-2,height:Z.rowHeights[H]-2},plotRect:le,axes:Z.axes[Q],legendRect:Be,vectorKeyInLegend:I(Q)!==null&&(be!==null&&be.vectorKey!==null||Le!==null&&Le.vectorKey!==null),pagaKeyInLegend:$(Q)!==null&&(be!==null&&be.pagaKey!==null||Le!==null&&Le.pagaKey!==null)}}),$e=null;Z.sharedPlan!==null&&($e=c==="right"?{x:R+Z.gridWidth+Dt,y:X+Te+de+Z.rowAxisTop[0],width:Z.sharedPlan.width,height:Z.sharedPlan.height}:{x:R+Te,y:X+Z.gridHeight+Dt,width:Z.sharedPlan.width,height:Z.sharedPlan.height});let Oe=S?m(k,v):0,De=Math.ceil(Math.max(R+Z.contentWidth,We+Oe)+We-yt),ze=Math.ceil(X+Z.contentHeight+We-yt);return{outerPadding:We,totalWidth:De,totalHeight:ze,plotHeight:Re,titleFontPx:v,titleRect:S?{x:We,y:We,width:De-We*2,height:yo}:null,sharedLegend:Le,sharedLegendRect:$e,sharedLegendPlan:Z.sharedPlan,panes:ye}}i(Er,"computeGridFigureLayout");function qs(e,{includeLegend:t=e.options.includeLegend}={}){let o=e.options,n=e.views,a=o.crop,r=sr(n,o.includeAxes),l=n.map((x,M)=>{if(!r[M])return null;let A=lr({renderState:x.renderState,crop:a,dimension:x.scientificState.dimensionLevel,cameraState:x.cameraState,normTransform:x.scientificState.normTransform});return A===null?null:{bounds:A,xLabel:o.xLabel,yLabel:o.yLabel,tickFontPx:o.tickFontSizePx,labelFontPx:o.axisLabelFontSizePx}}),s=t?Kn(e):null,u=n.map(x=>t&&x.data?.vectorField?mr(x.data.vectorField):null),c=n.map(x=>t&&x.data?.paga?Xn(x.data.paga):null),h=n.map(x=>Dn({renderState:x.renderState,crop:a})),d={width:e.width,height:e.height,title:e.title.trim(),titleFontSizePx:o.titleFontSizePx,includeLegend:t,legendPosition:o.legendPosition,legendFontSizePx:o.legendFontSizePx,fontFamily:o.fontFamily};if(n.length===1){let x=n[0].scientificState,M={...d,plotAspect:h[0],axes:l[0],legendModel:t?x.legendModel:null,legendFieldKey:t?x.fieldKey:null,legendHighlight:s?.entry??null,legendVectorKey:u[0],legendPagaKey:c[0]};return{single:e.height===null?Va(M):Ar(M),grid:null}}let g={...d,columns:e.gridColumns,views:n,plotAspects:h,panelAxes:l,legendHighlight:s,legendVectorKeys:u,legendPagaKeys:c,fontSize:o.fontSizePx};return{single:null,grid:e.height===null?qa(g):Er(g)}}i(qs,"computeFigureLayout");function Tr(e,t){return e.totalWidth>=t?e:{...e,totalWidth:t,titleRect:e.titleRect===null?null:{...e.titleRect,width:t-e.outerPadding*2}}}i(Tr,"widenTo");function Va(e){let t=br(e);if(t.totalWidth<=Math.round(e.width)||e.legendPosition!=="right"||t.legendRect===null)return{...t,legendMovedBelow:!1};let o=br({...e,legendPosition:"bottom"});return o.totalWidth<t.totalWidth?{...o,legendMovedBelow:!0}:{...t,legendMovedBelow:!1}}i(Va,"fillSingleViewWidth");function br(e){let t=Math.max(1,Math.round(e.width)),o=e.plotAspect,n=Math.min(wr,t),a=i(s=>Ar({...e,width:s,height:Math.max(1,Math.ceil(s/o))}),"at"),r=t;for(;;){let s=a(r),u=s.totalWidth-t;if(u<=0)return Tr(s,t);let c=Math.min(r-1,r-u);if(c<n)break;r=c}let l=null;for(let s=n;;s=Math.min(t,Math.ceil(s*1.25))){let u=a(s);if((l===null||u.totalWidth<l.totalWidth)&&(l=u),s>=t)break}return l}i(br,"fillWithLegendAsAsked");function qa(e){let t=Math.max(1,Math.round(e.width)),o=Math.ceil(t/Math.min(...e.plotAspects))*Math.max(1,e.views.length);return Tr(Er({...e,height:o+t}),t)}i(qa,"fillGridWidth");function bo(e){return Number(e)*180/Math.PI}i(bo,"toDegrees");function go(e){let t=Number(e);if(!Number.isFinite(t))return 0;for(;t<=-180;)t+=360;for(;t>180;)t-=360;return t}i(go,"normalizeDegrees");function Ot(e,t){let o=e,n=t[0],a=t[1],r=t[2];return[o[0]*n+o[4]*a+o[8]*r,o[1]*n+o[5]*a+o[9]*r,o[2]*n+o[6]*a+o[10]*r]}i(Ot,"transformDirection");function kr(e,t){return Math.sqrt(e*e+t*t)||1}i(kr,"length2");function Za(e,t,o,n,a,r){let l=Ue(r,0,Math.min(n,a)/2);if(typeof e.roundRect=="function"){e.beginPath(),e.roundRect(t,o,n,a,l);return}e.beginPath(),e.moveTo(t+l,o),e.arcTo(t+n,o,t+n,o+a,l),e.arcTo(t+n,o+a,t,o+a,l),e.arcTo(t,o+a,t,o,l),e.arcTo(t,o,t+n,o,l),e.closePath()}i(Za,"beginRoundRectPath");function Sr(e,t){if(typeof t!="number"||!Number.isFinite(t)||t<=0)throw new TypeError("Orientation indicator plotScale must be a finite positive number.");return{x:0,y:0,width:e.width/t,height:e.height/t}}i(Sr,"viewportFrameOf");function Rr(e){let t=uo(e,"Orientation-indicator camera state"),o=t.navigationMode;if(o==="orbit"){let n=t.orbit.theta,a=t.orbit.phi,r=go(bo(n)),l=Ue(go(90-bo(a)),-90,90);return[`az ${r.toFixed(0)}°`,`el ${l.toFixed(0)}°`]}if(o==="free"){let n=t.freefly.yaw,a=t.freefly.pitch,r=go(bo(n)),l=Ue(go(bo(a)),-90,90);return[`yaw ${r.toFixed(0)}°`,`pit ${l.toFixed(0)}°`]}return[]}i(Rr,"getAngleLines");function nl({plotRect:e,plotScale:t,viewMatrix:o,cameraState:n,fontFamily:a="Arial, Helvetica, sans-serif",fontSize:r=11,sizePx:l=null,marginPx:s=null,padPx:u=null,ink:c=pt}){let h=c.surfaceInk;if(!e||!o)return"";let d=Sr(e,t),g=Ue(Math.round(Number(r)||11),6,48),x=Ue(Math.round(Number.isFinite(s)?s:g*.9),8,18),M=Math.floor(Math.min(d.width,d.height)-x*2);if(!Number.isFinite(M)||M<50)return"";let A=Number.isFinite(l)?l:g*6.5,y=Ue(Math.round(A),76,Math.min(160,M)),m=Ue(Math.round(Number.isFinite(u)?u:g*.7),6,Math.max(6,Math.round(y*.18))),k=Math.max(2,Math.round(g/5)),S=Ue(Math.round(g*.55),6,10),v=d.x+d.width-y-x,b=d.y+x,C=v+y/2,R=Rr(n),X=Math.max(10,Math.round(g*1.15)),F=R.length?R.length*X+4:0,L=Math.max(1,y-m*2-F),B=b+m+L/2,U=Math.max(10,Math.min(y-m*2,L)*.38),V=Ot(o,[1,0,0]),O=Ot(o,[0,1,0]),Y=Ot(o,[0,0,1]),I=[{name:"X",v:V,color:"#ef4444"},{name:"Y",v:O,color:"#22c55e"},{name:"Z",v:Y,color:"#3b82f6"}];I.sort((z,_)=>(_.v[2]||0)-(z.v[2]||0));let $=[];$.push(`<g transform="translate(${e.x} ${e.y}) scale(${t})" font-family="${se(a)}" font-size="${g}" fill="${se(h)}">`),$.push(`<rect x="${v}" y="${b}" width="${y}" height="${y}" rx="${S}" fill="${c.surface}" fill-opacity="0.85" stroke="${c.frame}" stroke-width="1"/>`);for(let z of I){let _=z.v[0],P=z.v[1],G=z.v[2],fe=kr(_,P),xe=_/fe*U,Xe=-P/fe*U,Le=Ue(.35+(1-(G+1)/2)*.65,.35,1),oe=C+xe,he=B+Xe,Fe=xe/Math.max(1e-6,U),_e=Xe/Math.max(1e-6,U),T=Ue(Math.round(g*.55),5,10),q=oe+Fe*T,J=he+_e*T,ne=Fe>.25?"start":Fe<-.25?"end":"middle";$.push(`<line x1="${C}" y1="${B}" x2="${oe}" y2="${he}" stroke="${z.color}" stroke-width="${k}" stroke-linecap="round" opacity="${Le.toFixed(3)}"/>`),$.push(`<text x="${q}" y="${J}" text-anchor="${ne}" dominant-baseline="middle" fill="${z.color}" font-weight="600" opacity="${Le.toFixed(3)}" stroke="none">${z.name}</text>`)}if(R.length){let z=b+y-m;for(let _=0;_<R.length;_++){let P=z-(R.length-1-_)*X;$.push(`<text x="${v+y/2}" y="${P}" text-anchor="middle" fill="${c.surfaceInk}" stroke="none">${se(R[_])}</text>`)}}return $.push("</g>"),$.join("")}i(nl,"renderSvgOrientationIndicator");function rl({ctx:e,plotRect:t,plotScale:o,viewMatrix:n,cameraState:a,fontFamily:r="Arial, Helvetica, sans-serif",fontSize:l=11,sizePx:s=null,marginPx:u=null,padPx:c=null,ink:h=pt}){if(!e||!t||!n)return;let d=Sr(t,o),g=Ue(Math.round(Number(l)||11),6,48),x=Ue(Math.round(Number.isFinite(u)?u:g*.9),8,18),M=Math.floor(Math.min(d.width,d.height)-x*2);if(!Number.isFinite(M)||M<50)return;let A=Number.isFinite(s)?s:g*6.5,y=Ue(Math.round(A),76,Math.min(160,M)),m=Ue(Math.round(Number.isFinite(c)?c:g*.7),6,Math.max(6,Math.round(y*.18))),k=Math.max(2,Math.round(g/5)),S=Ue(Math.round(g*.55),6,10),v=d.x+d.width-y-x,b=d.y+x,C=v+y/2,R=Rr(a),X=Math.max(10,Math.round(g*1.15)),F=R.length?R.length*X+4:0,L=Math.max(1,y-m*2-F),B=b+m+L/2,U=Math.max(10,Math.min(y-m*2,L)*.38),V=Ot(n,[1,0,0]),O=Ot(n,[0,1,0]),Y=Ot(n,[0,0,1]),I=[{name:"X",v:V,color:"#ef4444"},{name:"Y",v:O,color:"#22c55e"},{name:"Z",v:Y,color:"#3b82f6"}];I.sort(($,z)=>(z.v[2]||0)-($.v[2]||0)),e.save(),e.translate(t.x,t.y),e.scale(o,o),e.globalAlpha=.85,e.fillStyle=h.surface,e.strokeStyle=h.frame,e.lineWidth=1,Za(e,v,b,y,y,S),e.fill(),e.globalAlpha=1,e.stroke();for(let $ of I){let z=$.v[0],_=$.v[1],P=$.v[2],G=kr(z,_),fe=z/G*U,xe=-_/G*U,Xe=Ue(.35+(1-(P+1)/2)*.65,.35,1),Le=C+fe,oe=B+xe;e.globalAlpha=Xe,e.strokeStyle=$.color,e.lineWidth=k,e.beginPath(),e.moveTo(C,B),e.lineTo(Le,oe),e.stroke();let he=fe/Math.max(1e-6,U),Fe=xe/Math.max(1e-6,U),_e=Ue(Math.round(g*.55),5,10),T=Le+he*_e,q=oe+Fe*_e;e.fillStyle=$.color,e.font=`600 ${g}px ${r}`,e.textAlign=he>.25?"left":he<-.25?"right":"center",e.textBaseline="middle",e.fillText($.name,T,q)}if(e.globalAlpha=1,R.length){e.fillStyle=h.surfaceInk,e.font=`${g}px ${r}`,e.textAlign="center",e.textBaseline="alphabetic";let $=b+y-m;for(let z=0;z<R.length;z++){let _=$-(R.length-1-z)*X;e.fillText(R[z],v+y/2,_)}}e.restore()}i(rl,"drawCanvasOrientationIndicator");function $r(e){return{points:!!e?.points,labels:!!e?.labels}}i($r,"normalizeFlags");function Lr(e,t){if(!Array.isArray(e)||!Number.isFinite(t))return"";let o=e[t];return o==null?"":String(o)}i(Lr,"getLabelAtIndex");function ul({positions:e,colors:t,labelTexts:o=null,flags:n=null,renderState:a,plotRect:r,pointDiameterViewportPx:l,crop:s=null,fontFamily:u="Arial, Helvetica, sans-serif",labelFontSizePx:c=12,labelColor:h="#111",haloColor:d="#ffffff"}){let g=$r(n);if(!g.points&&!g.labels||!e||!t||!a?.mvpMatrix)return"";let x=Math.max(6,Math.round(Number(c)||12)),M=Math.max(1.5,Math.round(x*.28)),A=se(h),y=[];return y.push(`<g font-family="${se(u)}" fill="${se(h)}">`),Do({positions:e,dimension:3,colors:t,colorAlpha:"opacity",transparency:null,renderState:a,plotRect:r,pointDiameterViewportPx:l,lodMembership:null,crop:s,sortByDepth:!1,onPoint:i((m,k,S,v,b,C,R,X)=>{if(!(C<Ro)){if(g.points){let F=`rgb(${S},${v},${b})`,L=Math.max(.5,Math.min(2.5,R*.18));C>=.999?y.push(`<circle cx="${m.toFixed(2)}" cy="${k.toFixed(2)}" r="${R.toFixed(2)}" fill="${F}" stroke="${A}" stroke-width="${L.toFixed(2)}"/>`):y.push(`<circle cx="${m.toFixed(2)}" cy="${k.toFixed(2)}" r="${R.toFixed(2)}" fill="${F}" fill-opacity="${C.toFixed(3)}" stroke="${A}" stroke-width="${L.toFixed(2)}" stroke-opacity="${C.toFixed(3)}"/>`)}if(g.labels){let F=Lr(o,X);if(!F)return;let L=se(F),B=m.toFixed(2),U=k.toFixed(2);y.push(`<text x="${B}" y="${U}" font-size="${x}" text-anchor="middle" dy="0.35em" stroke="${se(d)}" stroke-width="${M}" stroke-linejoin="round" fill="none">${L}</text>`),y.push(`<text x="${B}" y="${U}" font-size="${x}" text-anchor="middle" dy="0.35em" fill="${se(h)}">${L}</text>`)}}},"onPoint")}),y.push("</g>"),y.join("")}i(ul,"renderSvgCentroidOverlay");function hl({ctx:e,positions:t,colors:o,labelTexts:n=null,flags:a=null,renderState:r,plotRect:l,pointDiameterViewportPx:s,crop:u=null,fontFamily:c="Arial, Helvetica, sans-serif",labelFontSizePx:h=12,labelColor:d="#111",haloColor:g="rgba(255,255,255,0.95)"}){let x=$r(a);if(!x.points&&!x.labels||!e||!t||!o||!r?.mvpMatrix)return;let M=Math.max(6,Math.round(Number(h)||12)),A=Math.max(1,Math.round(M*.28)),y=Ct(d),m=y===null?[17,17,17]:y.map(k=>Math.round(k*255));e.save(),e.font=`${M}px ${c}`,e.textAlign="center",e.textBaseline="alphabetic",Do({positions:t,dimension:3,colors:o,colorAlpha:"opacity",transparency:null,renderState:r,plotRect:l,pointDiameterViewportPx:s,lodMembership:null,crop:u,sortByDepth:!1,onPoint:i((k,S,v,b,C,R,X,F)=>{if(!(R<Ro)&&(x.points&&(e.fillStyle=`rgba(${v},${b},${C},${R})`,e.beginPath(),e.arc(k,S,X,0,Math.PI*2),e.fill(),e.strokeStyle=`rgba(${m[0]},${m[1]},${m[2]},${R})`,e.lineWidth=Math.max(.5,Math.min(2.5,X*.18)),e.stroke()),x.labels)){let L=Lr(n,F);if(!L)return;e.lineWidth=A,e.strokeStyle=g,e.fillStyle=d,e.strokeText(L,k,S+M*.35),e.fillText(L,k,S+M*.35)}},"onPoint")}),e.restore()}i(hl,"drawCanvasCentroidOverlay");var Ho=64,Yo=40,Fr=24,Cr=12,zr=.5/255,Nr=Math.log(at.ratio);function wo(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}i(wo,"mixRgb");function jo(e){if(e===0)return 1/0;let t=0,o=Math.abs(e);for(;o%at.ratio===0&&t<64;)o/=at.ratio,t+=1;return t}i(jo,"divisibilityDepth");function Ir({appearance:e,renderState:t,plotRect:o,crop:n=null,surface:a}){let r=t?.backdrop;if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16||!Array.isArray(t.cameraPosition)||r===null||typeof r!="object")throw new TypeError("Studio backdrop export requires exact matrices, the camera position, and the pane backdrop.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Studio backdrop export requires a positive plot rectangle.");if(!Array.isArray(a?.rgb)||a.rgb.length!==3||typeof a.viewerPaper!="boolean")throw new TypeError("Studio backdrop export requires the resolved figure surface.");let l=e.palette,s=Lo(l.ink),u=Lo(l.glow),c=a.rgb,h=t.mvpMatrix,d=t.cameraPosition,g=r.pixelRatio,x=mo({renderState:t,plotRect:o,crop:n}),{viewportW:M,viewportH:A,srcX0:y,srcY0:m,srcW:k,srcH:S,scale:v}=x,b=xo(h);if(b===null)return null;let C=r.glowCenterX,R=Math.max(1-C,.001),X=a.viewerPaper,F=Tn(r.planarity,{}),L=F.floor,B=Sn(h,d,r,{}),U=B.gate*l.poolAlpha*L,V=B.axisAX*B.axisBY-B.axisBX*B.axisAY,O=i((T,q)=>{let J=T/M*2-1,ne=1-q/A*2,ae=c;if(X){let re=Math.hypot((J-C)/R,ne);ae=wo(ae,u,co(re))}if(U>0){let re=J-B.centerX,ce=ne-B.centerY,Z=(B.axisBY*re-B.axisBX*ce)/V,Re=(-B.axisAY*re+B.axisAX*ce)/V;ae=wo(ae,s,co(Math.hypot(Z,Re))*U)}return ae},"baseAt"),Y=i(T=>Math.max(Math.abs(s[0]-T[0]),Math.abs(s[1]-T[1]),Math.abs(s[2]-T[2])),"contrastAt"),I=i((T,q)=>T[0]*q[0]+T[1]*q[1]+T[2]*q[2],"dot3"),$=[];if(L>0&&$.push({normal:[0,1,0],offset:r.floorY,u:[1,0,0],v:[0,0,1],weight:L,lineMix:1,dotMix:0,surface:$o.floor,floor:!0}),F.backdrop>0){let T=kn(t.viewMatrix,r,{});$.push({normal:[T.normalX,T.normalY,T.normalZ],offset:T.offset,u:[T.uX,T.uY,T.uZ],v:[T.vX,T.vY,T.vZ],weight:F.backdrop,lineMix:0,dotMix:1,surface:$o.backdrop,floor:!1})}let z=i((T,q,J)=>[T.normal[0]*T.offset+T.u[0]*q+T.v[0]*J,T.normal[1]*T.offset+T.u[1]*q+T.v[1]*J,T.normal[2]*T.offset+T.u[2]*q+T.v[2]*J],"pointOn"),_=i((T,q)=>{let J=q[0]-d[0],ne=q[1]-d[1],ae=q[2]-d[2],re=Math.hypot(J,ne,ae);if(!(re>0))return 0;if(T.floor)return T.weight*En(Math.hypot(q[0]-r.stageX,q[2]-r.stageZ))*Co(-ne/re)*zo(d[1]-T.offset);let ce=T.offset-I(T.normal,d),Z=I(T.normal,[J,ne,ae]);return ce*Z<0?0:T.weight*Co(Math.abs(Z)/re)*zo(Math.abs(ce))},"fadeAt"),P=i((T,q)=>{let J=1e-4*Math.max(1,Math.hypot(q[0]-d[0],q[1]-d[1],q[2]-d[2])),ne=x.clipToViewport(Qe(h,q)),ae=q.map((we,ye)=>we+T.u[ye]*J),re=q.map((we,ye)=>we+T.v[ye]*J),ce=x.clipToViewport(Qe(h,ae)),Z=x.clipToViewport(Qe(h,re));if(ne===null||ce===null||Z===null)return null;let Re=(ce.x-ne.x)/J,Te=(ce.y-ne.y)/J,de=(Z.x-ne.x)/J,ge=(Z.y-ne.y)/J,Pe=Math.abs(Re*ge-de*Te);if(!(Pe>0))return null;let Ie=Math.max(Math.hypot(de,ge)/Pe,Math.hypot(Re,Te)/Pe);return{screen:ne,footprint:Ie,level:An(T.surface,Ie,g)}},"footprintAt"),G=[],fe=[];for(let T of $){let q=[];for(let de=0;de<=Yo;de++)for(let ge=0;ge<=Ho;ge++){let Pe=y+k*ge/Ho,Ie=m+S*de/Yo,we=Pe/M*2-1,ye=1-Ie/A*2,$e=[b[0]*we+b[4]*ye+b[8]+b[12],b[1]*we+b[5]*ye+b[9]+b[13],b[2]*we+b[6]*ye+b[10]+b[14],b[3]*we+b[7]*ye+b[11]+b[15]];if(!(Math.abs($e[3])>0))continue;let Oe=[$e[0]/$e[3]-d[0],$e[1]/$e[3]-d[1],$e[2]/$e[3]-d[2]],De=I(T.normal,Oe);if(Math.abs(De)<1e-12)continue;let ze=(T.offset-I(T.normal,d))/De;if(!(ze>0))continue;let K=[d[0]+Oe[0]*ze,d[1]+Oe[1]*ze,d[2]+Oe[2]*ze];if(_(T,K)<=0)continue;let Q=P(T,K);Q!==null&&q.push({u:I(K,T.u),v:I(K,T.v),footprint:Q.footprint,visibleFrom:Math.ceil(Math.log(at.fadeInFraction*T.surface.minCellCssPx*g*Q.footprint/at.base)/Nr-1e-9)})}if(q.length===0)continue;let J=1/0,ne=1/0,ae=-1/0,re=1/0,ce=-1/0;for(let de of q)J=Math.min(J,de.visibleFrom),ne=Math.min(ne,de.u),ae=Math.max(ae,de.u),re=Math.min(re,de.v),ce=Math.max(ce,de.v);let Z=T.floor?2*wt.outerRadius:Math.max(ae-ne,ce-re),Re=Math.max(J,Math.ceil(Math.log(Math.max(Z,at.base)/at.base)/Nr)+1),Te=Math.max(k/Ho,S/Yo);for(let de=J;de<=Re;de++){let ge=_n(de),Pe=1/0,Ie=-1/0,we=1/0,ye=-1/0,$e=0;for(let H of q)H.visibleFrom>de||(Pe=Math.min(Pe,H.u),Ie=Math.max(Ie,H.u),we=Math.min(we,H.v),ye=Math.max(ye,H.v),$e=Math.max($e,1.5*Te*H.footprint));if(!(Ie>=Pe))continue;Pe-=$e,Ie+=$e,we-=$e,ye+=$e,T.floor&&(Pe=Math.max(Pe,r.stageX-wt.outerRadius),Ie=Math.min(Ie,r.stageX+wt.outerRadius),we=Math.max(we,r.stageZ-wt.outerRadius),ye=Math.min(ye,r.stageZ+wt.outerRadius));let Oe=Math.ceil(Pe/ge),De=Math.floor(Ie/ge),ze=Math.ceil(we/ge),K=Math.floor(ye/ge);if(De<Oe||K<ze)continue;let Q=de===Re,ve=i(H=>Q||H%at.ratio!==0,"ownsIndex");if(T.lineMix>0)for(let[H,j,ke,ee,pe]of[[!0,Oe,De,we,ye],[!1,ze,K,Pe,Ie]])for(let le=j;le<=ke;le++){if(!ve(le))continue;let be=le*ge,Ge=de+jo(le);xe(T,H,be,Ge,ee,pe)}if(T.dotMix>0){let H=[],j=0;for(let ee of q){if(ee.visibleFrom>de)continue;let pe=1.5*Te*ee.footprint,le=Math.max(Oe,Math.ceil((ee.u-pe)/ge)),be=Math.min(De,Math.floor((ee.u+pe)/ge)),Ge=Math.max(ze,Math.ceil((ee.v-pe)/ge)),Be=Math.min(K,Math.floor((ee.v+pe)/ge));be<le||Be<Ge||(H.push(le,be,Ge,Be),j+=(be-le+1)*(Be-Ge+1))}let ke=i((ee,pe)=>{let le=jo(ee);for(let be of pe)!Q&&le>0&&be%at.ratio===0||Xe(T,ee*ge,be*ge,de+Math.min(le,jo(be)))},"emitRow");if((De-Oe+1)*(K-ze+1)<=j){let ee=[];for(let pe=ze;pe<=K;pe++)ee.push(pe);for(let pe=Oe;pe<=De;pe++)ke(pe,ee)}else{let ee=new Map;for(let le=0;le<H.length;le+=4)for(let be=H[le];be<=H[le+1];be++){let Ge=ee.get(be);Ge===void 0&&(Ge=new Set,ee.set(be,Ge));for(let Be=H[le+2];Be<=H[le+3];Be++)Ge.add(Be)}let pe=i((le,be)=>le-be,"ascending");for(let le of[...ee.keys()].sort(pe))ke(le,[...ee.get(le)].sort(pe))}}}}function xe(T,q,J,ne,ae,re){let ce=ae,Z=re;if(T.floor){let j=q?r.stageX:r.stageZ,ke=q?r.stageZ:r.stageX,ee=wt.outerRadius**2-(J-j)**2;if(!(ee>0))return;let pe=Math.sqrt(ee);ce=Math.max(ce,ke-pe),Z=Math.min(Z,ke+pe)}if(!(Z>ce))return;let Re=i(j=>q?z(T,J,j):z(T,j,J),"pointAt"),Te=Re(ce),de=Re(Z),ge=po(Qe(h,Te),Qe(h,de));if(ge===null)return;let Pe=xt(Te,de,ge[0]),Ie=xt(Te,de,ge[1]),we=[],ye=0,$e=0,Oe=!1;for(let j=0;j<=Fr;j++){let ke=xt(Pe,Ie,j/Fr),ee=P(T,ke);if(ee===null)return;let pe=Fo({coarsestLevel:ne,level:ee.level,footprint:ee.footprint,pixelRatio:g,surface:T.surface,minorAlpha:l.lineMinorAlpha,majorAlpha:l.lineMajorAlpha}),le=_(T,ke)*T.lineMix*pe.strength,be=O(ee.screen.x,ee.screen.y);le*Y(be)>=zr&&(Oe=!0),le>ye&&(ye=le,$e=pe.majorness),we.push({plot:x.viewportToPlot(ee.screen.x,ee.screen.y),color:lt(wo(be,s,le))})}if(!Oe)return;let De=we[0].plot,ze=we[we.length-1].plot,K=ze.x-De.x,Q=ze.y-De.y,ve=K*K+Q*Q;if(!(ve>0))return;let H=dt.lineWidthCssPx+(dt.majorLineWidthCssPx-dt.lineWidthCssPx)*$e;G.push({x1:De.x,y1:De.y,x2:ze.x,y2:ze.y,widthPx:H*g*v,stops:we.map(j=>({offset:Math.min(1,Math.max(0,((j.plot.x-De.x)*K+(j.plot.y-De.y)*Q)/ve)),color:j.color}))})}i(xe,"emitRule");function Xe(T,q,J,ne){let ae=z(T,q,J),re=P(T,ae);if(re===null)return;let ce=dt.majorDotRadiusCssPx*g;if(re.screen.x<y-ce||re.screen.x>y+k+ce||re.screen.y<m-ce||re.screen.y>m+S+ce)return;let Z=Fo({coarsestLevel:ne,level:re.level,footprint:re.footprint,pixelRatio:g,surface:T.surface,minorAlpha:l.dotMinorAlpha,majorAlpha:l.dotMajorAlpha}),Re=_(T,ae)*T.dotMix*Z.strength,Te=O(re.screen.x,re.screen.y);if(Re*Y(Te)<zr)return;let de=dt.dotRadiusCssPx+(dt.majorDotRadiusCssPx-dt.dotRadiusCssPx)*Z.majorness,ge=x.viewportToPlot(re.screen.x,re.screen.y);fe.push({cx:ge.x,cy:ge.y,r:de*g*v,color:lt(wo(Te,s,Re))})}i(Xe,"emitDot");let Le=.5*M*v,oe=-.5*A*v,he=i((T,q,J,ne,ae,re)=>{let ce=x.viewportToPlot((T*.5+.5)*M,(.5-q*.5)*A);return[J*Le,ne*oe,ae*Le,re*oe,ce.x,ce.y]},"ellipseMatrix"),Fe=i((T,q)=>{let J=[];for(let ne=0;ne<=Cr;ne++){let ae=ne/Cr;J.push({offset:ae,color:T,opacity:co(ae)*q})}return J},"falloffStops"),_e=[];return X&&_e.push({matrix:he(C,0,R,0,0,1),stops:Fe(lt(u),1)}),U>0&&_e.push({matrix:he(B.centerX,B.centerY,B.axisAX,B.axisAY,B.axisBX,B.axisBY),stops:Fe(lt(s),U)}),_e.length===0&&G.length===0&&fe.length===0?null:{kind:"studio",rect:{x:o.x,y:o.y,width:o.width,height:o.height},gradients:_e,segments:G,dots:fe}}i(Ir,"buildStudioBackdropModel");function Pr(e){return e.map(t=>`<stop offset="${t.offset.toFixed(4)}" stop-color="${t.color}"`+(t.opacity===void 0?"":` stop-opacity="${t.opacity.toFixed(5)}"`)+"/>").join("")}i(Pr,"formatStops");function Dr(e,t){if(typeof t!="string"||!/^[A-Za-z][\w-]*$/.test(t))throw new TypeError("Studio backdrop SVG requires an exact element-id prefix.");let o=[],n=[],{rect:a}=e;if(e.gradients.forEach((r,l)=>{let s=`${t}-tone-${l}`;o.push(`<radialGradient id="${s}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${r.matrix.map(u=>u.toFixed(4)).join(" ")})">${Pr(r.stops)}</radialGradient>`),n.push(`<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" fill="url(#${s})"/>`)}),e.segments.length>0&&(n.push('<g fill="none" stroke-linecap="butt">'),e.segments.forEach((r,l)=>{let s=`${t}-rule-${l}`;o.push(`<linearGradient id="${s}" gradientUnits="userSpaceOnUse" x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}">${Pr(r.stops)}</linearGradient>`),n.push(`<line x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}" stroke="url(#${s})" stroke-width="${r.widthPx.toFixed(3)}"/>`)}),n.push("</g>")),e.dots.length>0){n.push('<g stroke="none">');for(let r of e.dots)n.push(`<circle cx="${r.cx.toFixed(2)}" cy="${r.cy.toFixed(2)}" r="${r.r.toFixed(3)}" fill="${r.color}"/>`);n.push("</g>")}return'<g class="cellucid-studio-backdrop">'+(o.length>0?`<defs>${o.join("")}</defs>`:"")+n.join("")+"</g>"}i(Dr,"renderSvgStudioBackdrop");function Ja(e,t){if(t===void 0)return e;let[o,n,a]=Ln(e);return`rgba(${o}, ${n}, ${a}, ${t})`}i(Ja,"canvasColor");function Or({ctx:e,model:t}){e.save();let{rect:o}=t;for(let n of t.gradients){e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.transform(...n.matrix);let a=e.createRadialGradient(0,0,0,0,0,1);for(let r of n.stops)a.addColorStop(r.offset,Ja(r.color,r.opacity));e.fillStyle=a,e.fill(),e.restore()}e.lineCap="butt";for(let n of t.segments){let a=e.createLinearGradient(n.x1,n.y1,n.x2,n.y2);for(let r of n.stops)a.addColorStop(r.offset,r.color);e.beginPath(),e.moveTo(n.x1,n.y1),e.lineTo(n.x2,n.y2),e.strokeStyle=a,e.lineWidth=n.widthPx,e.stroke()}for(let n of t.dots)e.beginPath(),e.arc(n.cx,n.cy,n.r,0,Math.PI*2),e.fillStyle=n.color,e.fill();e.restore()}i(Or,"drawCanvasStudioBackdrop");var Qa=.35,ei=.16,ti=.6,oi=.58,ni=.5,ri=.18,ai=.65,ii=.32,si=.03,li=.55,ci=.55,Vo=Object.freeze([.2126,.7152,.0722]),fi=5,ui=.5,hi=.5*1.2,di=1.4,pi=1.55,mi=-.2,xi=.05,yi=.01,vi=Object.freeze(["x","y","z"]),bi=Object.freeze([Object.freeze({key:"bottom",fixedAxis:1,fixedSign:-1,axisA:0,axisB:2}),Object.freeze({key:"top",fixedAxis:1,fixedSign:1,axisA:0,axisB:2}),Object.freeze({key:"back",fixedAxis:2,fixedSign:-1,axisA:0,axisB:1}),Object.freeze({key:"front",fixedAxis:2,fixedSign:1,axisA:0,axisB:1}),Object.freeze({key:"left",fixedAxis:0,fixedSign:-1,axisA:1,axisB:2}),Object.freeze({key:"right",fixedAxis:0,fixedSign:1,axisA:1,axisB:2})]),gi=0,wi=1,Mi=2,_i=3;function Ai(e,t,o){let n=Math.max(0,Math.min(1,(o-e)/(t-e)));return n*n*(3-2*n)}i(Ai,"smoothstep");function qo(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}i(qo,"mixRgb");function Bt(e,t){if(!Array.isArray(e)&&!(e instanceof Float32Array)||e.length!==3||Array.from(e).some(o=>!Number.isFinite(o)||o<0||o>1))throw new TypeError(`${t} must contain exactly three 0..1 numbers.`);return[e[0],e[1],e[2]]}i(Bt,"assertRgb01");function Ei(e,t){let o=Math.round(e/t);if(o<1||Math.abs(o*t-e)>1e-6)throw new RangeError("Reference grid spacing must divide the grid half-extent exactly.");let n=[];for(let a=-o;a<=o;a++){let r=a===0,l=Math.abs(a)===o,s=a%fi===0,u=gi;r?u=_i:l?u=Mi:s&&(u=wi),n.push({coordinate:a*t,minor:!0,major:s,frame:l,origin:r,rank:u})}return n}i(Ei,"enumerateRuleCoordinates");function Ti({rule:e,strengths:t,lineWidth:o,lineColor:n,axisColor:a,surfaceRgb:r,effectiveOpacity:l}){let s=[{half:ui,strength:t.minor,axis:!1}];e.major&&s.push({half:hi,strength:t.major,axis:!1}),e.frame&&s.push({half:di,strength:t.frame,axis:!1}),e.origin&&s.push({half:pi,strength:t.axis,axis:!0});let u=[...new Set(s.map(h=>h.half))].sort((h,d)=>d-h),c=[];for(let h of u){let d=0,g=0;for(let A of s)A.half<h||(A.axis?g=A.strength:d+=A.strength);if(d=Math.min(1,d),d<=0&&g<=0)continue;let x=qo(r,n,d);g>0&&(x=qo(x,a,g));let M=qo(r,x,l);c.push({halfWidthWorld:h*o,color:lt(M)})}return c}i(Ti,"buildRuleBands");function _l({appearance:e,background:t,backgroundColor:o}){if(e==null)return null;let n=[e.surfaceColor[0],e.surfaceColor[1],e.surfaceColor[2]];if(t==="transparent")return Object.freeze({rgb:n,viewerPaper:!1});let a=Ct(o);if(a===null)throw new TypeError("Reference grid export requires an exact #RRGGBB figure background.");return Object.freeze({rgb:a,viewerPaper:lt(a)===lt(n)})}i(_l,"resolveReferenceGridSurface");function Al({appearance:e,renderState:t,plotRect:o,crop:n=null,surface:a}){if(e==null||e.kind==="look")return null;if(e.kind==="studio")return Ir({appearance:e,renderState:t,plotRect:o,crop:n,surface:a});if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16)throw new TypeError("Reference grid export requires exact 16-value MVP and view matrices.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Reference grid export requires a positive plot rectangle.");let r=Bt(a?.rgb,"Reference grid surface color"),l=Bt(e.lineColor,"Reference grid line color"),s={x:Bt(e.axisColors.x,"Reference grid X-axis color"),y:Bt(e.axisColors.y,"Reference grid Y-axis color"),z:Bt(e.axisColors.z,"Reference grid Z-axis color")},u=Bt(e.surfaceColor,"Reference grid viewer surface color"),h=u[0]*Vo[0]+u[1]*Vo[1]+u[2]*Vo[2]>=ci?1:0,d=e.size,g=e.spacing,x=e.lineWidth,M=e.opacity,A=t.mvpMatrix,y=t.viewMatrix,{toPlot:m}=mo({renderState:t,plotRect:o,crop:n}),k=[-y[2],-y[6],-y[10]],S=Ei(d,g),v=[],b=Math.max(o.width,o.height),C=o.x-b,R=o.x+o.width+b,X=o.y-b,F=o.y+o.height+b;for(let L of bi){let B=[0,0,0];B[L.fixedAxis]=L.fixedSign;let U=k[0]*B[0]+k[1]*B[1]+k[2]*B[2],V=Ai(mi,xi,U);if(V<yi)continue;let O=M*V,Y={minor:(Qa+ei*h)*O**ti,major:oi*O**ni,frame:ri*O**ai,axis:(ii+si*h)*O**li},I=[];for(let[$,z]of[[L.axisA,L.axisB],[L.axisB,L.axisA]])for(let _ of S)I.push({rule:_,constantAxis:$,runningAxis:z});I.sort(($,z)=>$.rule.rank-z.rule.rank);for(let{rule:$,constantAxis:z,runningAxis:_}of I){let P=[0,0,0],G=[0,0,0];P[L.fixedAxis]=L.fixedSign*d,G[L.fixedAxis]=L.fixedSign*d,P[z]=$.coordinate,G[z]=$.coordinate,P[_]=-d,G[_]=d;let fe=Qe(A,P),xe=Qe(A,G),Xe=po(fe,xe);if(Xe===null)continue;let[Le,oe]=Xe,he=xt(P,G,Le),Fe=xt(P,G,oe),_e=m(Qe(A,he)),T=m(Qe(A,Fe));if(_e===null||T===null||_e.x<C&&T.x<C||_e.x>R&&T.x>R||_e.y<X&&T.y<X||_e.y>F&&T.y>F)continue;let q=xt(he,Fe,.5),J=s[vi[_]],ne=Ti({rule:$,strengths:Y,lineWidth:x,lineColor:l,axisColor:J,surfaceRgb:r,effectiveOpacity:O});for(let ae of ne){let re=[...q],ce=[...q];re[z]-=ae.halfWidthWorld,ce[z]+=ae.halfWidthWorld;let Z=m(Qe(A,re)),Re=m(Qe(A,ce));if(Z===null||Re===null)continue;let Te=Math.hypot(Re.x-Z.x,Re.y-Z.y);!Number.isFinite(Te)||Te<=0||v.push({x1:_e.x,y1:_e.y,x2:T.x,y2:T.y,widthPx:Te,color:ae.color})}}}return v.length===0?null:{kind:"grid",segments:v}}i(Al,"buildReferenceGridModel");function El(e,t){if(e===null)return"";if(e.kind==="studio")return Dr(e,t);let o=['<g class="cellucid-reference-grid" fill="none" stroke-linecap="butt">'];for(let n of e.segments)o.push(`<line x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}" stroke="${n.color}" stroke-width="${n.widthPx.toFixed(3)}"/>`);return o.push("</g>"),o.join("")}i(El,"renderSvgReferenceGrid");function Tl({ctx:e,model:t}){if(t!==null){if(t.kind==="studio"){Or({ctx:e,model:t});return}e.save(),e.lineCap="butt";for(let o of t.segments)e.beginPath(),e.moveTo(o.x1,o.y1),e.lineTo(o.x2,o.y2),e.strokeStyle=o.color,e.lineWidth=o.widthPx,e.stroke();e.restore()}}i(Tl,"drawCanvasReferenceGrid");var kt=`#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec4 u_ndcTransform;
out vec2 v_ndc;
void main() {
  v_ndc = a_corner * u_ndcTransform.xy + u_ndcTransform.zw;
  gl_Position = vec4(a_corner, 1.0, 1.0);
}
`,Br=`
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
`,Ur=`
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
`,Wr=`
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
`,Zo=`#version 300 es
precision highp float;
uniform int u_face;      // cube face 0..5, or -1 for the periodic tile
uniform float u_size;    // texels per side
out vec4 fragColor;
${Br}
${Ur}
${Wr}
`,ki=`${Zo}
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
`,Si=`${Zo}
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
`,Ri=`${Zo}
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
`,Mo=`#version 300 es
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
${Br}
${Ur}
${Wr}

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
`,$i=`${Mo}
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
`,Li=`${Mo}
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
  float inside = smoothstep(0.0, ${Mt}, st.x) * smoothstep(0.0, ${Mt}, st.y)
    * smoothstep(1.0, ${1-Mt}, st.x) * smoothstep(1.0, ${1-Mt}, st.y);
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
`,Fi=`${Mo}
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
`,Ci=`${Mo}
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
`,zi=`#version 300 es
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
`,Ni=`#version 300 es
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
`,Xr=Object.freeze({"bake:nebula":Object.freeze({vs:kt,fs:ki}),"bake:abyss":Object.freeze({vs:kt,fs:Si}),"bake:aurora":Object.freeze({vs:kt,fs:Ri}),"draw:nebula":Object.freeze({vs:kt,fs:$i}),"draw:atelier":Object.freeze({vs:kt,fs:Li}),"draw:abyss":Object.freeze({vs:kt,fs:Fi}),"draw:aurora":Object.freeze({vs:kt,fs:Ci}),"draw:motes":Object.freeze({vs:zi,fs:Ni})});var Pi="(prefers-reduced-motion: reduce)",Jo=null;function Gr(){if(Jo!==null)return Jo;if(typeof globalThis.matchMedia!="function")return null;let e=globalThis.matchMedia(Pi);if(e===null||typeof e!="object"||typeof e.matches!="boolean")throw new TypeError("Reduced-motion preference requires an exact MediaQueryList.");return Jo=e,e}i(Gr,"preferenceMedia");function Ll(){return Gr()?.matches??!1}i(Ll,"prefersReducedMotion");function Kr(e){if(typeof e!="function")throw new TypeError("A reduced-motion listener must be a function.");let t=Gr();if(t===null)return()=>{};if(typeof t.addEventListener!="function"||typeof t.removeEventListener!="function")throw new TypeError("Reduced-motion preference requires a MediaQueryList that announces changes.");let o=i(()=>e(t.matches),"onChange");return t.addEventListener("change",o),()=>t.removeEventListener("change",o)}i(Kr,"onReducedMotionChange");var Qo=9,_o=10,Ut=11,Di=Object.freeze([1,1,0,0]),Oi=8,en=Symbol("wait"),Yr=131072,Bi=1024,Ui=128,Wi=16,Xi=2e3,vt=512,tn=3200,Ao=Object.freeze({nebula:{bake:"bake:nebula",draw:"draw:nebula",cube:"byte",tile:!0},atelier:{bake:null,draw:"draw:atelier",cube:null,tile:!1,shadow:!0},abyss:{bake:"bake:abyss",draw:"draw:abyss",cube:"byte",tile:!0,motes:!0},aurora:{bake:"bake:aurora",draw:"draw:aurora",cube:"byte",tile:!0}});function To(e){let t=To.f32??=new Float32Array(1),o=To.u32??=new Uint32Array(t.buffer);t[0]=e;let n=o[0],a=n>>>16&32768,r=(n>>>23&255)-127+15,l=n&8388607;if(r<=0)return r<-10?a:(l=(l|8388608)>>1-r,a|l+4096>>13);if(r>=31)return a|31744;let s=l+4096;return s&8388608?(r+=1,r>=31?a|31744:a|r<<10):a|r<<10|s>>13}i(To,"halfFromFloat");var jr=64;function*on(e,t,o,n,a){if(o<1)return;let r=o*2+1;for(let l=0;l<n;l++){for(let s=0;s<t;s++){let u=s*t,c=0;for(let h=-o;h<=o;h++)c+=e[u+Math.min(t-1,Math.max(0,h))];for(let h=0;h<t;h++){a[u+h]=c/r;let d=Math.min(t-1,h+o+1),g=Math.max(0,h-o);c+=e[u+d]-e[u+g]}(s+1)%jr===0&&(yield)}for(let s=0;s<t;s++){let u=0;for(let c=-o;c<=o;c++)u+=a[Math.min(t-1,Math.max(0,c))*t+s];for(let c=0;c<t;c++){e[c*t+s]=u/r;let h=Math.min(t-1,c+o+1),d=Math.max(0,c-o);u+=a[h*t+s]-a[d*t+s]}(s+1)%jr===0&&(yield)}}}i(on,"boxBlur");var Eo=Object.freeze({sharp:Object.freeze({share:.035,least:1,cast:!0}),soft:Object.freeze({share:.11,least:2,cast:!0}),occlusion:Object.freeze({share:.16,least:3,cast:!1})}),Wt=3,nn=i((e,t)=>Math.max(e.least,Math.round(t*e.share)),"shadowBlurRadius");function Vr({extent:e,reach:t,size:o}){let n=(.5-Mt)*o,a=0;for(let r of Object.values(Eo))for(let l of[0,1]){let s=e[l]+(r.cast?t[l]:0),u=Math.min((n-1-Wt*r.least)/s,(n-1-Wt*.5)/(s+Wt*r.share));a=Math.max(a,o/(2*u))}return a}i(Vr,"shadowWindowHalf");function Gi(e){if(!(e instanceof Uint8Array))return 0;let t=new Uint32Array(e.buffer,e.byteOffset,e.byteLength>>>2),o=2166136261^e.length;for(let n=0;n<t.length;n++)o=Math.imul(o^t[n],16777619);for(let n=t.length*4;n<e.length;n++)o=Math.imul(o^e[n],16777619);return o>>>0}i(Gi,"visibilitySignature");function qr(e,{invalidate:t,requestFrame:o,prefersReducedMotion:n,readViewSource:a}){let r=i(()=>performance.now(),"now"),l=e.getExtension("KHR_parallel_shader_compile"),s=Math.min(64,e.getParameter(e.ALIASED_POINT_SIZE_RANGE)[1]||64),u=!1,c=null,h=0,d=1,g=!1,x=null,M=0,A=0,y=!1,m=0,k=new Map,S=new Map,v=new Map,b=[],C=[],R=null,X=null,F={slices:0,maxSliceMs:0,totalMs:0};function L(){R!==null||u||(typeof requestIdleCallback=="function"?(X="idle",R=requestIdleCallback(U,{timeout:120})):(X="timeout",R=setTimeout(U,4)))}i(L,"scheduleSlice");function B(){R!==null&&(X==="idle"?cancelIdleCallback(R):clearTimeout(R),R=null)}i(B,"cancelSlice");function U(){if(R=null,u||b.length===0)return;let f=r(),p=!1;for(;b.length>0;){let E=b[0],D=r(),W;try{W=E.iterator.next()}catch(Se){b.shift(),console.error(`[backdrop-looks] ${E.name} failed:`,Se);continue}let ie=r()-D;if(E.cpuMs+=ie,E.units+=1,ie>E.maxUnitMs&&(E.maxUnitMs=ie,E.maxUnitStage=E.stage),!W.done&&W.value===en){p=!0;break}if(W.done&&(b.shift(),E.doneAt=r(),C.push({name:E.name,units:E.units,cpuMs:+E.cpuMs.toFixed(2),maxUnitMs:+E.maxUnitMs.toFixed(2),maxUnitStage:E.maxUnitStage,wallMs:+(E.doneAt-E.startedAt).toFixed(1)}),C.length>40&&C.shift()),r()-f>=Oi)break}let w=r()-f;F.slices+=1,F.totalMs+=w,F.maxSliceMs=Math.max(F.maxSliceMs,w),b.length>0&&(p?(X="timeout",R=setTimeout(U,1)):L())}i(U,"runSlice");function V(f,p,w=!1){let E={name:f,iterator:null,cpuMs:0,units:0,maxUnitMs:0,maxUnitStage:null,stage:"start",startedAt:r(),doneAt:null,cancelled:!1};return E.iterator=p(E),w?b.unshift(E):b.push(E),L(),E}i(V,"enqueue");function O(f){if(f==null)return;f.cancelled=!0;let p=b.indexOf(f);p>=0&&b.splice(p,1)}i(O,"cancelJob");let Y=e.createVertexArray(),I=e.createBuffer();e.bindVertexArray(Y),e.bindBuffer(e.ARRAY_BUFFER,I),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);function $(){let f=new Float32Array(tn*4),p=1234567,w=i(()=>(p=Math.imul(p^p>>>15,2246822507)^Math.imul(p^p>>>13,3266489909),p^=p>>>16,(p>>>0)/4294967296),"random");for(let W=0;W<tn;W++)f[W*4]=w()*2-1,f[W*4+1]=w()*2-1,f[W*4+2]=w()*2-1,f[W*4+3]=w();let E=e.createVertexArray(),D=e.createBuffer();return e.bindVertexArray(E),e.bindBuffer(e.ARRAY_BUFFER,D),e.bufferData(e.ARRAY_BUFFER,f,e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,4,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null),m+=f.byteLength,{vao:E,buffer:D,bytes:f.byteLength}}i($,"createMotes");function z(f){f.motes!==null&&(e.deleteVertexArray(f.motes.vao),e.deleteBuffer(f.motes.buffer),m-=f.motes.bytes,f.motes=null)}i(z,"releaseMotes");let _=vn(e);function P(){return{framebuffer:e.getParameter(e.DRAW_FRAMEBUFFER_BINDING),viewport:_.viewport,program:e.getParameter(e.CURRENT_PROGRAM),vao:e.getParameter(e.VERTEX_ARRAY_BINDING),blend:_.isEnabled(e.BLEND),depth:_.isEnabled(e.DEPTH_TEST),scissor:_.isEnabled(e.SCISSOR_TEST),scissorBox:_.scissorBox,cull:_.isEnabled(e.CULL_FACE),activeTexture:_.activeTexture}}i(P,"saveState");function G(f){e.bindFramebuffer(e.DRAW_FRAMEBUFFER,f.framebuffer),e.viewport(f.viewport[0],f.viewport[1],f.viewport[2],f.viewport[3]),e.useProgram(f.program),e.bindVertexArray(f.vao),(f.blend?e.enable:e.disable).call(e,e.BLEND),(f.depth?e.enable:e.disable).call(e,e.DEPTH_TEST),(f.scissor?e.enable:e.disable).call(e,e.SCISSOR_TEST),e.scissor(f.scissorBox[0],f.scissorBox[1],f.scissorBox[2],f.scissorBox[3]),(f.cull?e.enable:e.disable).call(e,e.CULL_FACE),e.activeTexture(f.activeTexture)}i(G,"restoreState");function fe(f){let p=k.get(f);if(p)return p;let w=Xr[f],E=e.createShader(e.VERTEX_SHADER);e.shaderSource(E,w.vs),e.compileShader(E);let D=e.createShader(e.FRAGMENT_SHADER);e.shaderSource(D,w.fs),e.compileShader(D);let W=e.createProgram();return e.attachShader(W,E),e.attachShader(W,D),e.bindAttribLocation(W,0,f==="draw:motes"?"a_seed":"a_corner"),e.linkProgram(W),p={key:f,program:W,vs:E,fs:D,ready:!1,failed:!1,uniforms:new Map,startedAt:r(),readyAt:0},k.set(f,p),p}i(fe,"startProgram");function xe(f){if(f.ready||f.failed)return!0;if(l&&!e.getProgramParameter(f.program,l.COMPLETION_STATUS_KHR))return!1;if(!e.getProgramParameter(f.program,e.LINK_STATUS))return f.failed=!0,console.error(`[backdrop-looks] ${f.key} failed to link:`,e.getProgramInfoLog(f.program),e.getShaderInfoLog(f.vs),e.getShaderInfoLog(f.fs)),!0;let p=e.getProgramParameter(f.program,e.ACTIVE_UNIFORMS);for(let w=0;w<p;w++){let E=e.getActiveUniform(f.program,w),D=E.name.replace(/\[0\]$/,"");f.uniforms.set(D,e.getUniformLocation(f.program,E.name))}return f.ready=!0,f.readyAt=r(),!0}i(xe,"pollProgram");function*Xe(f){let p=f.map(fe);for(;!p.every(xe);)yield en;return p}i(Xe,"awaitPrograms");function Le(f,p){let w=e.createTexture();return e.activeTexture(e.TEXTURE0+p),e.bindTexture(f,w),w}i(Le,"createTexture");function oe(f){let p=S.get(f);return p||(p={family:f,cube:null,cubeSize:0,candidateCube:null,tile:null,ready:!1,job:null,framebuffer:null,motes:null,stats:null},S.set(f,p)),p}i(oe,"familyState");function*he(f,p,w){let E=p;for(w.stage="band-wait";;){let D=Mn(e,f),W=r();if(D)return e.deleteSync(f),w.stage="bands",E-p+(W-E)/2;E=W,yield en}}i(he,"awaitFence");function*Fe(f,p,w,E,D,W,ie,Se){for(let N=0;N<D;N+=W){if(ie.cancelled)return!1;let Ce=Math.min(W,D-N),Ne=r(),Ae=P();e.bindFramebuffer(e.DRAW_FRAMEBUFFER,f.framebuffer),w>=0?e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+w,E,0):e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,E,0),e.viewport(0,0,D,D),e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.disable(e.CULL_FACE),e.enable(e.SCISSOR_TEST),e.scissor(0,N,D,Ce),e.useProgram(p.program),e.uniform1i(p.uniforms.get("u_face"),w),e.uniform1f(p.uniforms.get("u_size"),D),e.bindVertexArray(Y),e.drawArrays(e.TRIANGLES,0,3),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,null,0),w<0&&N+Ce>=D&&(e.activeTexture(e.TEXTURE0+_o),e.bindTexture(e.TEXTURE_2D,E),e.generateMipmap(e.TEXTURE_2D));let it=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0);e.flush(),G(Ae),Se.issueMs+=r()-Ne;let Ke=yield*he(it,Ne,ie);Se.gpuMs+=Ke,Se.maxBandMs=Math.max(Se.maxBandMs,Ke),Se.texels+=D*Ce,Se.bands+=1}return!0}i(Fe,"bakeTarget");function _e(f,p){let w=p===null?Yr:Math.min(Yr,Wi/p);return Math.max(1,Math.min(f,Math.floor(w/f)))}i(_e,"rowsPerBandFor");function T(f){let p=Le(e.TEXTURE_CUBE_MAP,Qo);return e.texStorage2D(e.TEXTURE_CUBE_MAP,1,e.RGBA8,f,f),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),p}i(T,"createCube");function*q(f,p){let w=Ao[f],E=oe(f),D={family:f,startedAt:p.startedAt,programsReadyMs:0,levels:[],cubeSize:0,texelRateMs:null,readyMs:0,wallMs:0,cpuMs:0,bytes:0};E.stats=D;let W=[w.draw];w.bake&&W.push(w.bake),w.motes&&W.push("draw:motes"),p.stage="compile";let ie=yield*Xe(W);if(p.stage="allocate",D.programsReadyMs=r()-p.startedAt,!ie.some(Se=>Se.failed)){if(w.motes&&(E.motes??=$(),D.motesBytes=E.motes.bytes),w.bake){let Se=k.get(w.bake),N=Math.round(vt*vt*4*4/3),Ce=i(Ee=>({size:Ee,bands:0,gpuMs:0,maxBandMs:0,issueMs:0,texels:0,wallMs:0}),"newLevel"),Ne=null;E.framebuffer??=e.createFramebuffer();let Ae=Ui,it=P(),Ke=T(Ae);G(it),yield,p.stage="bands";let He=Ce(Ae),Ye=r();for(let Ee=0;Ee<6;Ee++)if(!(yield*Fe(E,Se,Ee,Ke,Ae,_e(Ae,Ne),p,He))){qe(e,Ke);return}He.wallMs=r()-Ye,D.levels.push(He),Ne=He.gpuMs/He.texels,D.texelRateMs=Ne,E.cube=Ke,E.cubeSize=Ae,D.cubeSize=Ae,D.bytes=Ae*Ae*6*4+N,m+=D.bytes;let st=P();E.tile=Le(e.TEXTURE_2D,_o),e.texStorage2D(e.TEXTURE_2D,Math.log2(vt)+1,e.RGBA8,vt,vt),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT),G(st),yield;let et=Ce(vt),rt=r();if(!(yield*Fe(E,Se,-1,E.tile,vt,_e(vt,Ne),p,et)))return;for(et.wallMs=r()-rt,D.tile=et,D.readyMs=r()-p.startedAt,E.ready=!0,d+=1,t(),re();Ae<Bi;){let Ee=Ae*2;if(Ne*Ee*Ee*6>Xi)break;let Zt=P();Ke=T(Ee),G(Zt),E.candidateCube=Ke,yield,He=Ce(Ee);let gt=r(),tt=!0;for(let St=0;St<6&&tt;St++)tt=yield*Fe(E,Se,St,Ke,Ee,_e(Ee,Ne),p,He);if(!tt){qe(e,Ke),E.candidateCube=null;return}He.wallMs=r()-gt,D.levels.push(He),Ne=He.gpuMs/He.texels,D.texelRateMs=Ne,qe(e,E.cube),E.cube=Ke,E.candidateCube=null,m+=Ee*Ee*6*4-Ae*Ae*6*4,D.bytes+=Ee*Ee*6*4-Ae*Ae*6*4,Ae=Ee,E.cubeSize=Ae,D.cubeSize=Ae,d+=1,t()}D.wallMs=r()-p.startedAt,D.cpuMs=p.cpuMs,E.job=null;return}D.wallMs=r()-p.startedAt,D.cpuMs=p.cpuMs,E.ready=!0,E.job=null,d+=1,t(),re()}}i(q,"bakeFamily");function J(f){let p=oe(f);return p.ready||p.job!==null||(p.job=V(`bake ${f}`,w=>q(f,w),!0)),p}i(J,"ensureFamily");function ne(f){for(let[p,w]of S)p!==f&&(O(w.job),w.job=null,(w.cube||w.tile)&&(m-=w.stats?.bytes??0),w.cube&&qe(e,w.cube),w.candidateCube&&qe(e,w.candidateCube),w.tile&&qe(e,w.tile),w.framebuffer&&e.deleteFramebuffer(w.framebuffer),z(w),w.cube=null,w.cubeSize=0,w.candidateCube=null,w.tile=null,w.framebuffer=null,w.ready=!1);(f===null||!Ao[f].shadow)&&Qr()}i(ne,"evictFamiliesExcept");let ae=new Set;function re(){for(let f of[...ae])f.check()&&(ae.delete(f),f.resolve())}i(re,"notifyReady");function ce(f){let p=v.get(f);return p||(p={generation:-1,tints:null,tintLook:null,tintJob:null,shadowKey:null,checkedKey:null,shadowJob:null,shadowTexture:null,shadowSpare:null,shadowPacked:null,shadowWindow:[0,0,1],shadowStats:null},v.set(f,p)),p}i(ce,"paneState");function Z(f){return f.defaultTints.map(p=>No(p,.85))}i(Z,"lookTintsLinear");function*Re(f,p,w,E){let D=ce(f),W=Z(w);if(p!==null&&p.colors instanceof Uint8Array&&p.colors.length>0){let ie=Rn(p.colors,p.visibility,3,65536);if(yield,E.cancelled)return;if(ie.colors.length>0){let Se=w.tone==="dark"?.8:.6;W=[0,1,2].map(N=>No(ie.colors[Math.min(N,ie.colors.length-1)],Se))}}D.tints=W,D.tintLook=w.id,D.tintJob=null,re(),d+=1,t()}i(Re,"computeTints");function Te(f,p){return f.tints===null||f.tintLook!==p.id?null:f.tints}i(Te,"currentTints");function*de(f,p,w,E,D,W){let ie=ce(f),Se=r(),N=Ht;W.stage="shadow-allocate";let Ce=new Float32Array(N*N),Ne=new Float32Array(N*N),Ae=new Float32Array(N*N),it=new Float32Array(N*N),{positions:Ke,dimension:He,visibility:Ye}=p,st=Math.floor(Ke.length/He),et,rt,te,Ee,bt,Zt=0,gt=E?Math.max(w.extentZ*2+Yt,Yt):Math.max(w.extentY*2+.12,.12);if(E){let me=[-.45,.55,.7];Ee=-me[0]/me[2],bt=-me[1]/me[2],Zt=w.stageZ-w.extentZ-Yt,et=w.stageX,rt=w.centerY,te=Vr({extent:[w.extentX,w.extentY],reach:[Math.abs(Ee)*gt,Math.abs(bt)*gt],size:N})}else Ee=-Ft[0]/Ft[1],bt=-Ft[2]/Ft[1],et=w.stageX,rt=w.stageZ,te=Vr({extent:[w.extentX,w.extentZ],reach:[Math.abs(Ee)*gt,Math.abs(bt)*gt],size:N});let tt=N/(2*te),St=et-te,sn=rt-te,Jt=Math.max(1,Math.floor(st/2e6)),ln=4e4,cn=0;W.stage="shadow-splat";for(let me=0;me<st;me+=ln*Jt){let Je=Math.min(st,me+ln*Jt);for(let je=me;je<Je;je+=Jt){let ct=Ye===null||Ye[je]!==0?1:0;if(ct<=0)continue;let Rt=je*He,Ve=Ke[Rt],Gt=He>1?Ke[Rt+1]:0,un=He>2?Ke[Rt+2]:0,hn,dn,Kt,to,oo;E?(Kt=un-Zt,to=Ve,oo=Gt):(Kt=Gt-w.floorY,to=Ve,oo=un),hn=to+Ee*Kt,dn=oo+bt*Kt,cn+=ct;let So=Math.min(1,Math.max(0,Kt/gt)),no=(hn-St)*tt-.5,ro=(dn-sn)*tt-.5,ft=Math.floor(no),ut=Math.floor(ro);if(ft>=0&&ut>=0&&ft<N-1&&ut<N-1){let ao=no-ft,io=ro-ut,ht=ut*N+ft,so=ct*(1-So),lo=ct*So,pn=(1-ao)*(1-io),mn=ao*(1-io),xn=(1-ao)*io,yn=ao*io;Ce[ht]+=so*pn,Ce[ht+1]+=so*mn,Ce[ht+N]+=so*xn,Ce[ht+N+1]+=so*yn,Ne[ht]+=lo*pn,Ne[ht+1]+=lo*mn,Ne[ht+N]+=lo*xn,Ne[ht+N+1]+=lo*yn}no=(to-St)*tt,ro=(oo-sn)*tt,ft=no|0,ut=ro|0,ft>=0&&ut>=0&&ft<N&&ut<N&&(Ae[ut*N+ft]+=ct*Math.exp(-So*2.2))}if(yield,W.cancelled)return}if(W.stage="shadow-blur",yield*on(Ce,N,nn(Eo.sharp,tt),Wt,it),W.cancelled||(yield*on(Ne,N,nn(Eo.soft,tt),Wt,it),W.cancelled)||(yield*on(Ae,N,nn(Eo.occlusion,tt),Wt,it),W.cancelled))return;let fn=i(me=>{let Je=0;for(let Ve=0;Ve<me.length;Ve++)me[Ve]>Je&&(Je=me[Ve]);if(!(Je>0))return 1;let je=new Uint32Array(1024),ct=0;for(let Ve=0;Ve<me.length;Ve++){let Gt=me[Ve];Gt>0&&(je[Math.min(1023,Math.floor(Gt/Je*1024))]+=1,ct+=1)}let Rt=ct*.97;for(let Ve=0;Ve<1024;Ve++)if(Rt-=je[Ve],Rt<=0)return(Ve+1)/1024*Je;return Je},"percentile");for(let me=0;me<Ce.length;me++)Ce[me]+=Ne[me]*.8;W.stage="shadow-normalise";let ra=fn(Ce);yield;let aa=fn(Ae);yield;let Qt=new Uint16Array(N*N*2),eo=64;W.stage="shadow-pack";for(let me=0;me<N;me+=eo){let Je=Math.min(N,me+eo)*N;for(let je=me*N;je<Je;je++)Qt[je*2]=To(1-Math.exp(-1.4*Ce[je]/ra)),Qt[je*2+1]=To(1-Math.exp(-1.2*Ae[je]/aa));if(yield,W.cancelled)return}if(W.cancelled)return;W.stage="shadow-upload";let Xt=ie.shadowSpare;if(Xt===null){let me=P();Xt=Le(e.TEXTURE_2D,Ut),e.texStorage2D(e.TEXTURE_2D,1,e.RG16F,N,N),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),G(me),m+=N*N*4,ie.shadowSpare=Xt,yield}for(let me=0;me<N;me+=eo){if(W.cancelled)return;let Je=Math.min(eo,N-me),je=P();e.activeTexture(e.TEXTURE0+Ut),e.bindTexture(e.TEXTURE_2D,Xt),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texSubImage2D(e.TEXTURE_2D,0,0,me,N,Je,e.RG,e.HALF_FLOAT,Qt.subarray(me*N*2,(me+Je)*N*2)),G(je),yield}W.cancelled||(ie.shadowSpare=ie.shadowTexture,ie.shadowTexture=Xt,ie.shadowWindow=[et,rt,te],ie.shadowPacked=Qt,ie.shadowKey=D,re(),ie.shadowJob=null,ie.shadowStats={points:st,visible:Math.round(cn),stride:Jt,wallMs:r()-Se,cpuMs:W.cpuMs},d+=1,t())}i(de,"bakeShadow");function ge(f,p,w,E){let D=ce(f),W=a(f),ie=W===null?0:W.generation;if((ie!==D.generation||D.tintLook!==p.id)&&D.tintJob===null&&(D.generation=ie,D.tintJob=V(`tints ${f}`,Se=>Re(f,W,p,Se))),Ao[p.program].shadow&&W!==null&&W.positions.length>0){D.positionsRef!==W.positions&&(D.positionsRef=W.positions,D.positionsEpoch=(D.positionsEpoch??0)+1);let Se=[D.positionsEpoch,W.positions.length,W.dimension,E?1:0,w.floorY.toFixed(5),w.stageX.toFixed(5),w.stageZ.toFixed(5)].join("|"),N=`${Se}|${ie}`;if(N!==D.checkedKey){D.checkedKey=N,O(D.shadowJob);let Ce={...w};D.shadowJob=V(`shadow ${f}`,function*(Ne){Ne.stage="shadow-signature";let Ae=`${Se}|${Gi(W.visibility)}`;if(yield,!Ne.cancelled){if(Ae===D.shadowKey){D.shadowJob=null;return}yield*de(f,W,Ce,E,Ae,Ne)}})}}return D}i(ge,"syncPane");function Pe(){return g&&c!==null&&!n()&&(typeof document>"u"||document.visibilityState!=="hidden")&&(c==="nebula"||c==="aurora-dark"||c.startsWith("abyss"))}i(Pe,"ambientWanted");function Ie(){if(x=null,!Pe())return;let f=r();M+=Math.min(.1,(f-A)/1e3),A=f,d+=1,y=!0,o(),x=setTimeout(Ie,1e3/30)}i(Ie,"tickAmbient");function we(){Pe()?x===null&&(A=r(),x=setTimeout(Ie,1e3/30)):x!==null&&(clearTimeout(x),x=null)}i(we,"syncAmbient");let ye=i(()=>we(),"onVisibility");typeof document<"u"&&document.addEventListener("visibilitychange",ye);let Oe=Kr(i(()=>{we(),n()&&h<1&&ze()&&(h=1,d+=1,t())},"onReducedMotion"));function De(f){let p=f===null?null:f;if(p!==null&&!fo(p))throw new TypeError(`Unknown backdrop look "${f}".`);if(p===c)return;let w=c===null?null:Lt[c].program;if(c=p,d+=1,p!==null){let E=Lt[p].program;ne(E),h=J(E).ready&&w===E?1:0}else ne(null),h=0;we()}i(De,"setLook");function ze(){if(c===null)return!1;let f=S.get(Lt[c].program);return f!==void 0&&f.ready}i(ze,"isLookReady");function K(f){y=!1,c!==null&&ze()&&h<1&&(h=n()?1:Math.min(1,h+f/.35),d+=1)}i(K,"advance");function Q(){return c===null?null:ze()&&h<1?"backdrop-fade":null}i(Q,"frameCause");function ve(){return y&&x!==null?"backdrop-motion":null}i(ve,"motionCause");function H(f,p,w){let E=f.uniforms.get(p);E!==void 0&&e.uniform3f(E,w[0],w[1],w[2])}i(H,"setUniform3");function j(f,p,w){let E=f.uniforms.get(p);E!==void 0&&e.uniform1f(E,w)}i(j,"setUniform1");function ke(f,p,w){let E=f.uniforms.get(p);E!==void 0&&e.uniform4f(E,w[0],w[1],w[2],w[3])}i(ke,"setUniform4");let ee=null,pe=null,le=0;function be(){ee!==null&&qe(e,ee),m-=le,ee=null,pe=null,le=0}i(be,"releaseFrozenShadow");function Ge(f){return f===null?{texture:null,window:[0,0,1],ready:!1}:(pe!==f.packed&&(ee===null?(ee=Le(e.TEXTURE_2D,Ut),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)):(e.activeTexture(e.TEXTURE0+Ut),e.bindTexture(e.TEXTURE_2D,ee)),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texImage2D(e.TEXTURE_2D,0,e.RG16F,f.size,f.size,0,e.RG,e.HALF_FLOAT,f.packed),pe=f.packed,m+=f.size*f.size*4-le,le=f.size*f.size*4),{texture:ee,window:f.window,ready:!0})}i(Ge,"frozenShadow");let Be=[[0,0,0],[0,0,0],[0,0,0]];function Jr(f){if(u||c===null)return!1;let p=Lt[c],w=p.program,E=S.get(w),D=Ao[w],W=f.frozen??null,ie=W===null?ge(f.viewId,p,f.geometry,f.planar===1):null,Se=W===null?h:1;if(!E||!E.ready||Se<=0)return!1;let N=k.get(D.draw);if(!N||!N.ready)return!1;let Ce=f.ndcTransform??Di,Ne=W===null?M:W.time,Ae=W!==null?W.tints:Te(ie,p)??Z(p);for(let te=0;te<3;te++)Be[te][0]=Ae[te][0],Be[te][1]=Ae[te][1],Be[te][2]=Ae[te][2];let it=_.isEnabled(e.BLEND),Ke=_.isEnabled(e.DEPTH_TEST),He=_.activeTexture,Ye=f.geometry;e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.depthMask(!1),e.useProgram(N.program),e.uniformMatrix4fv(N.uniforms.get("u_invMvp"),!1,f.invMvp),e.uniform3f(N.uniforms.get("u_eye"),f.eye[0],f.eye[1],f.eye[2]),j(N,"u_pixelRatio",f.pixelRatio);let st=N.uniforms.get("u_viewport");st!==void 0&&e.uniform2f(st,f.viewportWidth,f.viewportHeight),j(N,"u_glowCenterX",f.glowCenterX),j(N,"u_opacity",Se),ke(N,"u_ndcTransform",Ce);let et=p.surface;if(H(N,"u_surface",[et[0]/255,et[1]/255,et[2]/255]),j(N,"u_planar",f.planar),H(N,"u_stageCenter",[Ye.stageX,Ye.centerY,Ye.stageZ]),H(N,"u_stageExtent",[Ye.extentX,Ye.extentY,Ye.extentZ]),j(N,"u_floorY",Ye.floorY),j(N,"u_time",Ne),j(N,"u_ambient",W===null?x!==null?1:0:W.ambient),j(N,"u_dark",p.tone==="dark"?1:0),H(N,"u_tint0",Be[0]),H(N,"u_tint1",Be[1]),H(N,"u_tint2",Be[2]),E.cube){e.activeTexture(e.TEXTURE0+Qo),e.bindTexture(e.TEXTURE_CUBE_MAP,E.cube);let te=N.uniforms.get("u_sky");te!==void 0&&e.uniform1i(te,Qo)}if(E.tile){e.activeTexture(e.TEXTURE0+_o),e.bindTexture(e.TEXTURE_2D,E.tile);let te=N.uniforms.get("u_tile");te!==void 0&&e.uniform1i(te,_o)}if(D.shadow){let te=W===null?{texture:ie.shadowTexture,window:ie.shadowWindow,ready:ie.shadowTexture!==null&&ie.shadowKey!==null}:Ge(W.shadow);e.activeTexture(e.TEXTURE0+Ut),e.bindTexture(e.TEXTURE_2D,te.texture);let Ee=N.uniforms.get("u_shadow");Ee!==void 0&&e.uniform1i(Ee,Ut),H(N,"u_shadowWindow",te.window),j(N,"u_shadowReady",te.ready?1:0),H(N,"u_keyLight",Ft),j(N,"u_paperGap",Yt)}e.bindVertexArray(Y),e.drawArrays(e.TRIANGLES,0,3);let rt=null;if(D.motes&&E.motes!==null){let te=k.get("draw:motes");if(te&&te.ready){let Ee=_.blendFunc;rt=[Ee.srcRgb,Ee.dstRgb,Ee.srcAlpha,Ee.dstAlpha],e.useProgram(te.program),e.enable(e.BLEND),p.tone==="dark"?e.blendFuncSeparate(e.ONE,e.ONE,e.ZERO,e.ONE):e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE),e.uniformMatrix4fv(te.uniforms.get("u_mvp"),!1,f.mvp),H(te,"u_eye",f.eye),H(te,"u_stageCenter",[Ye.stageX,Ye.centerY,Ye.stageZ]),H(te,"u_stageExtent",[Ye.extentX,Ye.extentY,Ye.extentZ]),j(te,"u_projScale",f.projection[5]),j(te,"u_viewportHeight",f.viewportHeight),j(te,"u_pixelRatio",f.pixelRatio),j(te,"u_time",Ne),ke(te,"u_ndcTransform",Ce),j(te,"u_planar",f.planar),j(te,"u_dark",p.tone==="dark"?1:0),j(te,"u_opacity",Se),j(te,"u_maxPointSize",s),H(te,"u_tint0",Be[0]),H(te,"u_tint1",Be[1]),e.bindVertexArray(E.motes.vao),e.drawArrays(e.POINTS,0,tn)}}return e.bindVertexArray(null),e.depthMask(!0),(it?e.enable:e.disable).call(e,e.BLEND),rt!==null&&e.blendFuncSeparate(...rt),(Ke?e.enable:e.disable).call(e,e.DEPTH_TEST),e.activeTexture(He),!0}i(Jr,"draw");function rn(f,p){O(p.shadowJob),p.shadowJob=null;for(let w of[p.shadowTexture,p.shadowSpare])w!==null&&(qe(e,w),m-=Ht*Ht*4);p.shadowTexture=null,p.shadowSpare=null,p.shadowPacked=null,p.shadowKey=null,p.checkedKey=null,p.positionsRef=null,p.shadowStats=null,ko.delete(f)}i(rn,"releaseShadow");function Qr(){for(let[f,p]of v)rn(f,p);be()}i(Qr,"releaseShadows");function ea(f){let p=v.get(f);p&&(O(p.tintJob),rn(f,p),v.delete(f))}i(ea,"forgetView");function an(f){if(!u){u=!0,B(),b.length=0,x!==null&&clearTimeout(x),x=null,typeof document<"u"&&document.removeEventListener("visibilitychange",ye),Oe();for(let p of ae)p.reject(new Error("Backdrop look renderer disposed."));if(ae.clear(),!!f){for(let p of k.values())wn(e,p.program),e.deleteShader(p.vs),e.deleteShader(p.fs);for(let p of S.values())p.cube&&qe(e,p.cube),p.candidateCube&&qe(e,p.candidateCube),p.tile&&qe(e,p.tile),p.framebuffer&&e.deleteFramebuffer(p.framebuffer),z(p);for(let p of v.values())p.shadowTexture&&qe(e,p.shadowTexture),p.shadowSpare&&qe(e,p.shadowSpare);ee&&qe(e,ee),e.deleteVertexArray(Y),e.deleteBuffer(I)}}}i(an,"teardown");function ta(){let f={};for(let[w,E]of S)f[w]={ready:E.ready,...E.stats??{}};let p={};for(let[w,E]of v)p[w]=E.shadowStats;return{activeId:c,opacity:h,version:d,textureBytes:m,jobsQueued:b.length,jobHistory:C.slice(),slices:{...F},families:f,shadows:p,ambient:x!==null,parallelCompile:l!==null,programs:[...k.values()].map(w=>({key:w.key,ready:w.ready,failed:w.failed,compileMs:w.readyAt?w.readyAt-w.startedAt:null}))}}i(ta,"getDiagnostics");function oa(f){if(c===null)return null;let p=Lt[c],w=v.get(f)??null,E=(w&&Te(w,p))??null,D=p.program==="atelier"?w?.shadowPacked??null:null,W=x!==null?1:0,ie=ko.get(f);if(ie!==void 0&&ie.id===c&&ie.tintsRef===E&&ie.packed===D&&ie.state.time===M&&ie.state.ambient===W)return ie.state;let Se=E??Z(p),N=Object.freeze({id:c,tints:Object.freeze(Se.map(Ce=>Object.freeze([Ce[0],Ce[1],Ce[2]]))),time:M,ambient:W,shadow:D===null?null:Object.freeze({packed:D,window:Object.freeze([...w.shadowWindow]),size:Ht})});return ko.set(f,{id:c,tintsRef:E,packed:D,state:N}),N}i(oa,"getExportState");let ko=new Map;function na(){let f=i(()=>ze(),"check");return f()?Promise.resolve():new Promise((p,w)=>ae.add({check:f,resolve:p,reject:w}))}return i(na,"whenReady"),{setLook:De,advance:K,getExportState:oa,whenReady:na,frameCause:Q,motionCause:ve,draw:Jr,forgetView:ea,dispose:i(()=>an(!0),"dispose"),abandon:i(()=>an(!1),"abandon"),isActive:i(()=>c!==null,"isActive"),setAmbientMotion(f){g=f===!0,we()},getDiagnostics:ta}}i(qr,"createBackdropLookRenderer");var qt=null;function Ki(){if(qt!==null&&!qt.gl.isContextLost())return qt;if(typeof document>"u")throw new Error("Figure export needs a document to draw the background look.");let e=document.createElement("canvas");e.width=1,e.height=1;let t=e.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,preserveDrawingBuffer:!0});if(!t)throw new Error("Figure export needs WebGL2 to draw the background look.");let o=qr(t,{invalidate:i(()=>{},"invalidate"),prefersReducedMotion:i(()=>!0,"prefersReducedMotion"),readViewSource:i(()=>null,"readViewSource")});return qt={canvas:e,gl:t,renderer:o},qt}i(Ki,"getSharedContext");function Hi(e){let t=new Float32Array(16),o=e[0],n=e[1],a=e[2],r=e[3],l=e[4],s=e[5],u=e[6],c=e[7],h=e[8],d=e[9],g=e[10],x=e[11],M=e[12],A=e[13],y=e[14],m=e[15],k=o*s-n*l,S=o*u-a*l,v=o*c-r*l,b=n*u-a*s,C=n*c-r*s,R=a*c-r*u,X=h*A-d*M,F=h*y-g*M,L=h*m-x*M,B=d*y-g*A,U=d*m-x*A,V=g*m-x*y,O=k*V-S*U+v*B+b*L-C*F+R*X;if(!Number.isFinite(O)||Math.abs(O)<1e-30)return null;let Y=1/O;return t[0]=(s*V-u*U+c*B)*Y,t[1]=(a*U-n*V-r*B)*Y,t[2]=(A*R-y*C+m*b)*Y,t[3]=(g*C-d*R-x*b)*Y,t[4]=(u*L-l*V-c*F)*Y,t[5]=(o*V-a*L+r*F)*Y,t[6]=(y*v-M*R-m*S)*Y,t[7]=(h*R-g*v+x*S)*Y,t[8]=(l*U-s*L+c*X)*Y,t[9]=(n*L-o*U-r*X)*Y,t[10]=(M*C-A*v+m*k)*Y,t[11]=(d*v-h*C-x*k)*Y,t[12]=(s*F-l*B-u*X)*Y,t[13]=(o*B-n*F+a*X)*Y,t[14]=(A*S-M*b-y*k)*Y,t[15]=(h*b-d*S+g*k)*Y,t}i(Hi,"invert4");async function Zr({renderState:e,width:t,height:o,ndcTransform:n,pixelScale:a,signal:r=null}){let l=e?.backdrop?.look??null;if(l===null||!fo(l.id))throw new TypeError("Figure export render state names no background look.");if(!(Number.isInteger(t)&&t>0&&Number.isInteger(o)&&o>0))throw new TypeError("Figure export background-look raster needs a positive integer size.");let{canvas:s,gl:u,renderer:c}=Ki();c.setLook(l.id),await c.whenReady(),$n(r);let h=Math.min(u.getParameter(u.MAX_RENDERBUFFER_SIZE),...u.getParameter(u.MAX_VIEWPORT_DIMS)),d=Math.min(1,h/t,h/o),g=Math.max(1,Math.floor(t*d)),x=Math.max(1,Math.floor(o*d));s.width=g,s.height=x,u.viewport(0,0,g,x);let M=Float32Array.from(e.mvpMatrix),A=Hi(M);if(A===null)throw new Error("Figure export cannot draw the background look: the camera is singular.");let y=e.backdrop,m=a*d;if(!c.draw({viewId:"figure-export",invMvp:A,mvp:M,projection:Float32Array.from(e.projectionMatrix),eye:Float32Array.from(e.cameraPosition),pixelRatio:y.pixelRatio*m,glowCenterX:y.glowCenterX,viewportWidth:e.viewportWidth*m,viewportHeight:e.viewportHeight*m,planar:y.planarity>=.5?1:0,geometry:y,ndcTransform:n,frozen:l}))throw new Error(`Figure export could not draw the "${l.id}" background look.`);let S=document.createElement("canvas");S.width=t,S.height=o;let v=S.getContext("2d");return v.imageSmoothingEnabled=!0,v.imageSmoothingQuality="high",v.drawImage(s,0,0,t,o),S}i(Zr,"renderBackdropLookRaster");function jl(e,t,o){return e?.kind==="look"&&t?.viewerPaper===!0&&o?.backdrop?.look!=null}i(jl,"figureDrawsBackdropLook");function Yi({renderState:e,plotRect:t,crop:o=null}){let{source:n,scale:a}=zt({renderState:e,plotRect:t,crop:o}),r=n.viewportWidth,l=n.viewportHeight;return{ndcTransform:[n.width/r,n.height/l,2*(n.x+n.width/2)/r-1,1-2*(n.y+n.height/2)/l],viewportPerPlot:1/a}}i(Yi,"resolveBackdropLookPlacement");async function ji({renderState:e,plotRect:t,crop:o=null,width:n,height:a,signal:r=null}){let{ndcTransform:l,viewportPerPlot:s}=Yi({renderState:e,plotRect:t,crop:o}),u=n/t.width/s;return Zr({renderState:e,width:n,height:a,ndcTransform:l,pixelScale:u,signal:r})}i(ji,"renderBackdropLookForPlot");function Vl(e,t){return`<image class="cellucid-backdrop-look" x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}" href="${e}" preserveAspectRatio="none"/>`}i(Vl,"renderSvgBackdropLookImage");var nt={key:null,canvas:null,pending:null};function ql({renderState:e,plotRect:t,crop:o,width:n,height:a},r){let l=e.backdrop.look,s=JSON.stringify([l.id,l.tints,l.time,l.shadow?.window??null,Array.from(e.mvpMatrix),e.viewportWidth,e.viewportHeight,t,o,n,a]);return nt.key===s&&nt.canvas!==null?nt.canvas:(nt.pending!==s&&(nt.pending=s,ji({renderState:e,plotRect:t,crop:o,width:n,height:a}).then(u=>{nt.pending===s&&(nt.key=s,nt.canvas=u,nt.pending=null,r())}).catch(u=>{nt.pending===s&&(nt.pending=null),console.warn("[FigureExport] Background-look preview failed:",u)})),null)}i(ql,"peekBackdropLookPreview");function Vi(e,t){let o=e.getTransform();if(o.b!==0||o.c!==0)throw new Error("A figure's plot rectangles are never rotated or skewed.");let n=Math.round(o.a*t.x+o.e),a=Math.round(o.d*t.y+o.f),r=Math.round(o.a*(t.x+t.width)+o.e),l=Math.round(o.d*(t.y+t.height)+o.f);return{x:n,y:a,width:Math.max(1,r-n),height:Math.max(1,l-a)}}i(Vi,"snapPlotRectToDevicePixels");function qi(e,t,o){if(t.width!==o.width||t.height!==o.height)throw new Error("A figure's raster must match its device rectangle.");e.save(),e.setTransform(1,0,0,1,0,0),e.drawImage(t,o.x,o.y),e.restore()}i(qi,"drawRasterAtDevicePixels");function Ql(e,t,o,n){if(n){qi(e,t,o);return}e.save(),e.setTransform(1,0,0,1,0,0),e.drawImage(t,o.x,o.y,o.width,o.height),e.restore()}i(Ql,"drawPlotPoints");function ec(e,t,o){let{x:n,y:a,width:r,height:l}=Vi(e,t),s=Math.max(1,Math.round(e.getTransform().a));e.save(),e.setTransform(1,0,0,1,0,0),e.fillStyle=o,e.fillRect(n-s,a-s,r+2*s,s),e.fillRect(n-s,a+l,r+2*s,s),e.fillRect(n-s,a,s,l),e.fillRect(n+r,a,s,l),e.restore()}i(ec,"drawCanvasPlotFrame");function tc(e,t){return`<rect x="${e.x-.5}" y="${e.y-.5}" width="${e.width+1}" height="${e.height+1}" fill="none" stroke="${t}" stroke-width="1"/>`}i(tc,"svgPlotFrame");export{Ll as a,Kr as b,qr as c,Ji as d,hs as e,ds as f,ir as g,lr as h,ks as i,Ss as j,$a as k,fr as l,mr as m,Is as n,Ds as o,qs as p,Va as q,nl as r,rl as s,ul as t,hl as u,_l as v,Al as w,El as x,Tl as y,jl as z,ji as A,Vl as B,ql as C,Vi as D,qi as E,Ql as F,ec as G,tc as H};
