import{b as mt,d as _t}from"./chunk.6WYIDSD3.js";import{a as Te,e as Ze}from"./chunk.UPUR6UHT.js";import{c as $e}from"./chunk.TRS73IUK.js";import{v as gt,w as C}from"./chunk.B75NT75Q.js";import{a as i}from"./chunk.BLB2Q6XA.js";var Re=Object.freeze(["full","sculpted","light","ultralight","ink"]),kr="full",Br=Object.freeze({full:Object.freeze({fog:!0,fogAlpha:!0,sphere:!0,ink:!1}),sculpted:Object.freeze({fog:!0,fogAlpha:!1,sphere:!0,ink:!1}),light:Object.freeze({fog:!1,fogAlpha:!1,sphere:!1,ink:!1}),ultralight:Object.freeze({fog:!1,fogAlpha:!1,sphere:!1,ink:!1}),ink:Object.freeze({fog:!0,fogAlpha:!0,sphere:!1,ink:!0})}),rr=`${Re.slice(0,-1).map(e=>`"${e}"`).join(", ")}, or "${Re.at(-1)}"`;function Ur(e){return Re.includes(e)}i(Ur,"isShaderQuality");function wt(){return rr}i(wt,"describeShaderQualities");var Qe=new Set([1,2,3]),bt=new Set(Re),yt=Object.freeze(["pointSize","sizeAttenuation","viewportHeight","viewportWidth","fov","lightingStrength","fogDensity","cameraDistance","pointSizeMax"]),xt=Object.freeze([Object.freeze(["mvpMatrix",16]),Object.freeze(["viewMatrix",16]),Object.freeze(["modelMatrix",16]),Object.freeze(["projectionMatrix",16]),Object.freeze(["fogColor",3]),Object.freeze(["lightDir",3]),Object.freeze(["cameraPosition",3])]);function Et(e,t="Renderer dimensionLevel"){if(!Number.isInteger(e)||!Qe.has(e))throw new RangeError(`${t} is required and must be exactly 1, 2, or 3; received ${String(e)}.`);return e}i(Et,"requireDimensionLevel");function or(e,t="Renderer viewId"){if(typeof e!="string"||e.length===0)throw new TypeError(`${t} must be a non-empty string.`);return e}i(or,"requireViewId");function nr(e,t="Renderer quality"){if(!bt.has(e))throw new RangeError(`${t} must be exactly ${wt()}; received ${String(e)}.`);return e}i(nr,"requireShaderQuality");function Vr(e,t){if(!Number.isFinite(e))throw new TypeError(`${t} must be a finite number; received ${String(e)}.`);return e}i(Vr,"requireFiniteNumber");function ir(e,t,r){if(!Array.isArray(e)&&!ArrayBuffer.isView(e)||e.length!==t)throw new TypeError(`${r} must contain exactly ${t} numeric values.`);for(let o=0;o<t;o++)if(!Number.isFinite(e[o]))throw new TypeError(`${r}[${o}] must be a finite number; received ${String(e[o])}.`);return e}i(ir,"requireNumericVector");function ae(e){return e===null?"HighPerfRenderer render":`HighPerfRenderer snapshot "${e}"`}i(ae,"getRenderContractOwner");function ar(e,t){if(!Array.isArray(e)&&!ArrayBuffer.isView(e)||e.length!==t)return!1;for(let r=0;r<t;r++)if(!Number.isFinite(e[r]))return!1;return!0}i(ar,"hasExactFiniteVector");function Xr(e,t=null){if(e===null||typeof e!="object"||Array.isArray(e))throw new TypeError(`${ae(t)} parameters must be an object.`);for(let r=0;r<xt.length;r++){let o=xt[r];ar(e[o[0]],o[1])||ir(e[o[0]],o[1],`${ae(t)} ${o[0]}`)}for(let r=0;r<yt.length;r++){let o=yt[r],n=e[o];if(!Number.isFinite(n))throw new TypeError(`${ae(t)} ${o} must be a finite number; received ${String(n)}.`)}if(!Number.isInteger(e.forceLOD)||e.forceLOD<-1)throw new RangeError(`${ae(t)} forceLOD must be an integer greater than or equal to -1.`);if(typeof e.autoFog!="boolean")throw new TypeError(`${ae(t)} autoFog must be a boolean.`);if(typeof e.useAlphaTexture!="boolean")throw new TypeError(`${ae(t)} useAlphaTexture must be a boolean.`);if(e.multisampled!==void 0&&typeof e.multisampled!="boolean")throw new TypeError(`${ae(t)} multisampled must be a boolean when given.`);return bt.has(e.quality)||nr(e.quality,`${ae(t)} quality`),(typeof e.viewId!="string"||e.viewId.length===0)&&or(e.viewId,`${ae(t)} viewId`),Qe.has(e.dimensionLevel)||Et(e.dimensionLevel,`${ae(t)} dimensionLevel`),e}i(Xr,"requireRenderContract");function Kr(e,t,r,o,n,s){let a=Et(r,`${s} dimensionLevel`);if(!(t instanceof Float32Array)||t.length!==e*a)throw new TypeError(`${s} positions must be a Float32Array with exactly ${C(e*a,"value")} (${a} per point).`);if(!(o instanceof Uint8Array)||o.length!==e*4)throw new TypeError(`${s} colors must be an RGBA Uint8Array with exactly ${C(e*4,"byte")}.`);if(n!==null&&(!(n instanceof Uint8Array)||n.length!==e))throw new TypeError(`${s} alpha values must be null or a Uint8Array with exactly ${C(e,"entry","entries")}.`);return{alphas:n,colors:o,positions:t}}i(Kr,"requireSnapshotPointData");function Zr(e,t,r){if(!(t instanceof Uint8Array)||t.length!==e*4)throw new TypeError(`${r} colors must be an RGBA Uint8Array with exactly ${C(e*4,"byte")}.`);return t}i(Zr,"requireSnapshotColors");var vt=255;function Ge(e){return Number.isFinite(e)?C(e,"cell"):`${String(e)} (not a count of cells)`}i(Ge,"cellsOf");function Pe(e,{pointCount:t,dimensionLevel:r=null,requireIndices:o=!1,owner:n}){if(e===null)return null;if(e===void 0||typeof e!="object"||Array.isArray(e)||!Object.isFrozen(e))throw new TypeError(`${n} must be null or one frozen level-of-detail membership.`);let{admissionLevels:s,count:a,generationToken:l,indices:u,lodLevel:f}=e;if(!Number.isSafeInteger(e.pointCount)||e.pointCount!==t||!Qe.has(e.dimensionLevel)||r!==null&&e.dimensionLevel!==r)throw new RangeError(`${n} describes ${Ge(e.pointCount)} in ${String(e.dimensionLevel)}D, not the view's ${Ge(t)}${r===null?"":` in ${r}D`}.`);if(!Number.isInteger(f)||f<0||f>=vt||!Number.isSafeInteger(a)||a<0||a>t)throw new RangeError(`${n} must name a reduced level below ${vt} drawing at most ${Ge(t)}.`);if(l===null||typeof l!="object"||!Object.isFrozen(l))throw new TypeError(`${n} generationToken must be one frozen object.`);if(s!==null&&(!(s instanceof Uint8Array)||s.length!==t))throw new TypeError(`${n} admissionLevels must be null or one byte a cell.`);if(u!==null&&(!(u instanceof Uint32Array)||u.length!==a)||o&&u===null)throw new TypeError(`${n} indices must be ${o?"":"null or "}the level's ${Ge(a)} as a Uint32Array.`);return e}i(Pe,"requireLodMembership");function Qr(e,t){if(e===null)return!0;let r=e.admissionLevels;return r===null?t<e.count:r[t]<=e.lodLevel}i(Qr,"lodMembershipAdmits");function Jr(e,t,r){if(!(t instanceof Uint8Array)||t.length!==e)throw new TypeError(`${r} alpha values must be a Uint8Array with exactly ${C(e,"entry","entries")}.`);return t}i(Jr,"requireSnapshotAlphas");var Ie=3,ee=254,F=253;function St(e,t){if(e!=="layer"&&e!=="opacity")throw new TypeError(`${t} must say what its colors' alpha byte is: 'layer' or 'opacity', not ${String(e)}.`);return e}i(St,"requireColorAlphaMeaning");var lr=new Uint8Array(Uint32Array.of(1).buffer)[0]===1,sr=Object.freeze({layered:!1,unread:0});function Je(e){let t=!1,r=0;if(e.byteOffset%4===0){let o=new Uint32Array(e.buffer,e.byteOffset,e.length>>>2),n=lr?24:0;for(let s=0;s<o.length;s++){let a=o[s]>>>n&255;a!==255&&(t=!0,a===F&&r++)}}else for(let o=3;o<e.length;o+=4)e[o]!==255&&(t=!0,e[o]===F&&r++);return t?Object.freeze({layered:t,unread:r}):sr}i(Je,"colorLayersOf");var k=Math.fround((Ie-.5)/255);function oo(e,t,r){if(!(e instanceof Uint8Array)||e.length!==t)throw new TypeError(`${r} must be a Uint8Array with exactly ${C(t,"entry","entries")}.`);let o=ur(e);if(o>=0)throw new RangeError(`${r} entry ${o} must be exactly 0 or 1.`);return e}i(oo,"requirePointTransparency");function cr(e,t,r){for(let o=t;o<r;o++)if((e[o]&4278124286)!==0)return o;return-1}i(cr,"firstNonBinaryWord");function ur(e){let t=e.length,r=Math.min(t,4-(e.byteOffset&3)&3);for(let n=0;n<r;n++)if(e[n]>1)return n;let o=t-r>>>2;if(o>0){let n=new Uint32Array(e.buffer,e.byteOffset+r,o),s=cr(n,0,o);if(s>=0){let a=r+s*4;for(;e[a]<=1;)a++;return a}}for(let n=r+o*4;n<t;n++)if(e[n]>1)return n;return-1}i(ur,"firstNonBinaryByte");function ao(e){if(e.byteOffset%4!==0||e.length%4!==0)throw new TypeError("Neutral gray fill requires a word-aligned RGBA8 array.");let t=new Uint32Array(Uint8Array.of(211,211,211,255).buffer)[0];return new Uint32Array(e.buffer,e.byteOffset,e.length>>>2).fill(t),e}i(ao,"fillNeutralGray");function ke(e,t){return e/Math.max(2*Math.tan(t*.5),1e-6)*.01}i(ke,"pointScaleFor");function fr(e){let t=e.getParameter(e.ALIASED_POINT_SIZE_RANGE),r=Array.isArray(t)||ArrayBuffer.isView(t)?Number(t[1]):Number.NaN;return Number.isFinite(r)&&r>0?r:null}i(fr,"gpuPointSizeMax");function co(e){let t=fr(e);return t===null?160:Math.min(160,t)}i(co,"pointSpriteCap");function Be(e,{pointSize:t,pointScale:r,sizeAttenuation:o,pointSizeMax:n}){let s=t*r/Math.max(e,.001),a=t*(1-o)+s*o;return Math.min(Math.max(a,.5),n)}i(Be,"pointSpriteSize");var ve=`
// Point sprite sizing, shared by every point shader (rendering/point-sprite.js).
uniform float u_pointSize;
// The largest sprite this pass draws, in the pixels it draws into: the
// viewer's cap (rendering/point-sprite.js, bounded by the GPU), times a
// figure export's raster scale.
uniform float u_pointSizeMax;
uniform float u_sizeAttenuation;
// Pixels per world unit of point size at unit eye depth:
// viewportHeight / (2 tan(fov / 2)) * 0.01.
uniform float u_pointScale;

float pointSpriteSize(float eyeDepth) {
  float perspectiveSize = (u_pointSize * u_pointScale) / max(eyeDepth, 0.001);
  return clamp(mix(u_pointSize, perspectiveSize, u_sizeAttenuation), ${.5.toFixed(1)}, u_pointSizeMax);
}
`,be=`
// Pixels per unit of (1 - r^2) / 2 across the disc rim: one pixel wide from a
// radius of four pixels, narrower below so the smallest points stay crisp
// (rendering/point-sprite.js).
float rimSharpness(float radiusPx) {
  return 0.5 * max(radiusPx, 8.0 - radiusPx);
}

// The share of the pixel at squared sprite radius r2 the disc covers.
float discCoverage(float r2, float radiusPx) {
  return clamp((1.0 - r2) * rimSharpness(radiusPx) + 0.5, 0.0, 1.0);
}
`;var At=3;function te(e,t,{positive:r=!1}={}){if(!Number.isFinite(e)||r&&e<=0)throw new RangeError(`${t} must be a ${r?"positive ":""}finite number.`);return e}i(te,"requireFinite");function hr(e){if(e===null||typeof e!="object"||Array.isArray(e)||Object.getPrototypeOf(e)!==Object.prototype)throw new TypeError("Picking input must be one plain object.");let{dimension:t,lodMembership:r=null,positions:o,spatialIndex:n=null,transparency:s,mvpMatrix:a,cursor:l,pane:u,pointSize:f,sizeAttenuation:d,fov:g,pointSizeMax:y,pointLayers:c=null}=e;if(t!==1&&t!==2&&t!==3)throw new RangeError("Picking dimension must be exactly 1, 2, or 3.");if(!(o instanceof Float32Array)||o.length%t!==0)throw new TypeError("Picking positions must contain exactly dimension Float32 values per point.");let h=o.length/t;if(!(s instanceof Uint8Array)||s.length!==h)throw new TypeError("Picking transparency must be a Uint8Array matching the point count.");if(!Array.isArray(a)&&!ArrayBuffer.isView(a)||a.length!==16)throw new TypeError("Picking mvpMatrix must hold exactly 16 values.");for(let p=0;p<16;p++)te(a[p],`Picking mvpMatrix[${p}]`);if(l===null||typeof l!="object")throw new TypeError("Picking cursor must be an object.");if(te(l.x,"Picking cursor.x"),te(l.y,"Picking cursor.y"),u===null||typeof u!="object")throw new TypeError("Picking pane must be an object.");if(te(u.cssWidth,"Picking pane.cssWidth",{positive:!0}),te(u.cssHeight,"Picking pane.cssHeight",{positive:!0}),te(u.framebufferHeight,"Picking pane.framebufferHeight",{positive:!0}),te(f,"Picking pointSize",{positive:!0}),te(d,"Picking sizeAttenuation"),te(g,"Picking fov",{positive:!0}),te(y,"Picking pointSizeMax",{positive:!0}),c!==null){if(typeof c!="object"||!(c.colors instanceof Uint8Array)||c.colors.length!==h*4||typeof c.readEveryLevel!="boolean")throw new TypeError("Picking pointLayers must be null or {colors: RGBA8 of every point, readEveryLevel, readPointSize}.");te(c.readPointSize,"Picking pointLayers.readPointSize",{positive:!0})}if(n!==null&&(typeof n!="object"||n.pointCount!==h||n.positions!==o||n.dimensionLevel!==t||typeof n.visitProjectedRectCandidates!="function"))throw new TypeError("Picking spatialIndex must be null or an exact matching spatial owner.");return{dimension:t,lodMembership:Pe(r,{pointCount:h,dimensionLevel:t,owner:"Picking lodMembership"}),pointCount:h,positions:o,spatialIndex:n,transparency:s,mvpMatrix:a,cursor:l,pane:u,pointSize:f,sizeAttenuation:d,fov:g,pointSizeMax:y,pointLayers:c}}i(hr,"requireScreenPickInput");function et({w:e,pointSize:t,sizeAttenuation:r,fov:o,framebufferHeight:n,devicePixelRatio:s,pointSizeMax:a}){return Be(e,{pointSize:t,pointScale:ke(n,o),sizeAttenuation:r,pointSizeMax:a})/2/s}i(et,"drawnPointRadiusCss");function mo(e){let{dimension:t,lodMembership:r,pointCount:o,positions:n,spatialIndex:s,transparency:a,mvpMatrix:l,cursor:u,pane:f,pointSize:d,sizeAttenuation:g,fov:y,pointSizeMax:c,pointLayers:h}=hr(e),p=r===null?null:r.admissionLevels,m=r===null?-1:r.lodLevel,_=r===null||p!==null?o:r.count,{cssWidth:w,cssHeight:x,framebufferHeight:E}=f,B=E/x,H={w:1,pointSize:d,sizeAttenuation:g,fov:y,framebufferHeight:E,devicePixelRatio:B,pointSizeMax:c},oe=h===null?null:h.colors,$=h!==null&&h.readEveryLevel,M=h===null?d:h.readPointSize,q=t<3,V=-1,G=1/0,_e=1/0,Q=1/0,R=1/0,J=-1,se=1/0,ce=1/0,D=1/0,Le=0,ue=i(L=>{Le++;let O=oe===null?255:oe[L*4+3],N=O===F?2:O===ee?1:0,U=N!==2;if(!(U&&$)&&(p!==null?p[L]>m:L>=_)||!(a[L]>=k))return;let de=L*t,S=n[de],v=t>1?n[de+1]:0,T=t>2?n[de+2]:0,b=l[3]*S+l[7]*v+l[11]*T+l[15];if(!(b>0))return;let j=(l[2]*S+l[6]*v+l[10]*T+l[14])/b;if(j<-1||j>1)return;let X=(l[0]*S+l[4]*v+l[8]*T+l[12])/b,K=(l[1]*S+l[5]*v+l[9]*T+l[13])/b,fe=(X*.5+.5)*w-u.x,Y=(.5-K*.5)*x-u.y,W=Math.hypot(fe,Y);H.w=b,H.pointSize=U?M:d;let he=et(H);if(W<=he){let A=q?N:U?0:1,P=q?0:N;(A<G||A===G&&(b<Q-1e-6*Q||Math.abs(b-Q)<=1e-6*Q&&(P<_e||P===_e&&(W<R||W===R&&L<V))))&&(V=L,G=A,_e=P,Q=b,R=W);return}let we=W-he;we>At||(we<se||we===se&&L<J)&&(J=L,se=we,ce=W,D=b)},"evaluatePoint");if(s===null){let L=r===null||p===null?null:r.indices;if(L===null||$){let O=$?o:_;for(let N=0;N<O;N++)ue(N)}else for(let O=0;O<L.length;O++){let N=L[O];if(N>=o||p[N]>m)throw new RangeError(`Picking LOD compact index ${O} does not name an admitted source point.`);ue(N)}}else{let L=c/2/B+At,O=u.x/w*2-1,N=1-u.y/x*2,U=L/w*2,de=L/x*2;s.visitProjectedRectCandidates(l,{minX:O-U,maxX:O+U,minY:N-de,maxY:N+de},ue)}return V!==-1?{cellIndex:V,examinedPointCount:Le,screenDistance:R,depth:Q}:{cellIndex:J,examinedPointCount:Le,screenDistance:J===-1?1/0:ce,depth:J===-1?1/0:D}}i(mo,"findScreenSpacePick");var Lt=100-Ee([211/255,211/255,211/255]),dr=8,pr=.4,Tt=8192,gr=8,mr=4/Math.PI*Math.log(1/(1-pr));function rt(e){return e<=.04045?e/12.92:((e+.055)/1.055)**2.4}i(rt,"srgbToLinear");function Ee(e){let t=.2126*rt(e[0])+.7152*rt(e[1])+.0722*rt(e[2]);return t>216/24389?116*Math.cbrt(t)-16:24389/27*t}i(Ee,"lightnessOf");function ot(e,t){if(e===null||typeof e!="object"||e.length<3)throw new TypeError(`${t} must hold three channels from 0 to 1.`);for(let r=0;r<3;r++)if(!(e[r]>=0&&e[r]<=1))throw new RangeError(`${t} channel ${r} must be from 0 to 1, not ${e[r]}.`);return e}i(ot,"requireRgb01");function It(e){let t=Math.min(100,Math.max(0,e)),r=t>8?((t+16)/116)**3:t*(27/24389),o=r<=.0031308?12.92*r:1.055*r**(1/2.4)-.055;return Math.min(1,Math.max(0,o))}i(It,"greyOfLightness");function Ue(e,t=new Float32Array(3)){ot(e,"The background of the gray for 0");let r=Ee(e),o=It(r>=50?r-Lt:r+Lt);return t[0]=o,t[1]=o,t[2]=o,t}i(Ue,"zeroCellColor");function nt(e,t=new Float32Array(3)){ot(e,"The background of cells not read");let r=Ue(e)[0],o=Ee(e),n=Math.abs(Ee([r,r,r])-o),s=Math.min(dr,n/2),a=[0,0,0],l=i(d=>{for(let g=0;g<3;g++)a[g]=e[g]+(r-e[g])*d;return a},"mixAt"),u=0,f=1;if(n>0)for(let d=0;d<40;d++){let g=(u+f)/2;Math.abs(Ee(l(g))-o)<s?u=g:f=g}return l(u),t[0]=a[0],t[1]=a[1],t[2]=a[2],t}i(nt,"unreadCellColor");var Rt=Object.freeze({onLight:15,onDark:92});function bo(e,t=new Float32Array(3)){ot(e,"The background of the neutral ink");let r=It(Ee(e)>=50?Rt.onLight:Rt.onDark);return t[0]=r,t[1]=r,t[2]=r,t}i(bo,"neutralInkColor");function Eo(e){let t=i(r=>Object.freeze(Array.from(r,o=>Math.round(o*255))),"bytes");return Object.freeze({zero:t(Ue(e)),unread:t(nt(e))})}i(Eo,"cellLayerColors");function So(e,t,r){let o=t*4,n=e[o+3];return n===ee?Array.from(r.zero):n===F?Array.from(r.unread):[e[o],e[o+1],e[o+2]]}i(So,"drawnCellRgb");function Ao(e,t){let r=e.length>>>2,o=r-t;if(!(t>0)||o<0)return null;let n=Math.min(r,Tt),s=new Uint32Array(n);for(let d=0;d<n;d++)s[d]=Math.floor((d+.5)*r/n);let a=Math.min(o,Tt),l=new Uint32Array(a),u=0,f=0;for(let d=0;d<r&&u<a;d++)e[d*4+3]!==F&&(Math.floor((u+.5)*o/a)===f&&(l[u++]=d),f++);return Object.freeze({pointCount:r,readCount:o,all:s,read:l})}i(Ao,"readCellProbes");var le={x:new Float32Array(0),y:new Float32Array(0),grid:new Uint8Array(0)};function Pt(e,t,r){let{positions:o,dimension:n,transparency:s,mvpMatrix:a,width:l,height:u}=t;if(s!==null&&s[e]===0)return!1;let f=e*n,d=o[f],g=n>1?o[f+1]:0,y=n>2?o[f+2]:0,c=a[3]*d+a[7]*g+a[11]*y+a[15];if(!(c>0))return!1;let h=(a[0]*d+a[4]*g+a[8]*y+a[12])/c,p=(a[1]*d+a[5]*g+a[9]*y+a[13])/c,m=(a[2]*d+a[6]*g+a[10]*y+a[14])/c;return h>=-1&&h<=1&&p>=-1&&p<=1&&m>=-1&&m<=1?(r[0]=(h*.5+.5)*l,r[1]=(.5-p*.5)*u,r[2]=c,!0):!1}i(Pt,"projectProbe");function Lo(e,t){if(e===null)return 1;let{height:r,pointSize:o,sizeAttenuation:n,fov:s,pointSizeMax:a}=t,l=t.readShare??1,u=e.all.length;le.x.length<u&&(le.x=new Float32Array(u),le.y=new Float32Array(u));let f=[0,0,0],d=0,g=1/0,y=-1/0,c=1/0,h=-1/0;for(let R=0;R<u;R++)Pt(e.all[R],t,f)&&(le.x[d]=f[0],le.y[d]=f[1],d++,f[0]<g&&(g=f[0]),f[0]>y&&(y=f[0]),f[1]<c&&(c=f[1]),f[1]>h&&(h=f[1]));let p={w:1,pointSize:o,sizeAttenuation:n,fov:s,framebufferHeight:r,devicePixelRatio:1,pointSizeMax:a},m=0,_=0;for(let R=0;R<e.read.length;R++)Pt(e.read[R],t,f)&&(m++,p.w=f[2],_+=2*et(p));if(d===0||m===0)return 1;let w=_/m,x=e.readCount*l*m/e.read.length,E=e.pointCount*d/u,B=Math.max(1,Math.floor(Math.sqrt(d/gr))),H=Math.max((y-g)/B,w),oe=Math.max((h-c)/B,w),$=Math.max(1,Math.ceil((y-g)/H)),M=Math.max(1,Math.ceil((h-c)/oe));le.grid.length<$*M&&(le.grid=new Uint8Array($*M));let q=le.grid;q.fill(0,0,$*M);let V=0;for(let R=0;R<d;R++){let J=Math.min($-1,Math.floor((le.x[R]-g)/H)),ce=Math.min(M-1,Math.floor((le.y[R]-c)/oe))*$+J;q[ce]===0&&(q[ce]=1,V++)}let G=V*H*oe,_e=Math.sqrt(mr*G/x)/w,Q=Math.sqrt(Math.max(1,E/x));return Math.min(Q,Math.max(1,_e))}i(Lo,"readCellSizeMultiplier");function je(e,{pointCount:t=null,dimensionLevel:r=null,label:o="Figure-export LOD membership"}={}){return Pe(e,{pointCount:t??e?.pointCount,dimensionLevel:r,requireIndices:!0,owner:o})}i(je,"assertLodMembership");function Oo(e,t,{pointCount:r,dimensionLevel:o,label:n}){let s=Pe(e,{pointCount:r,dimensionLevel:o,owner:n});if(s===null)return null;let a=it(t,{pointCount:r,label:`${n} draw order`}),l;if(s.indices!==null)l=new Uint32Array(s.indices);else if(a!==null)l=a.slice(0,s.count);else{l=new Uint32Array(s.count);for(let u=0;u<s.count;u++)l[u]=u}return Object.freeze({admissionLevels:s.admissionLevels,count:s.count,dimensionLevel:s.dimensionLevel,generationToken:Object.freeze({}),indices:l,lodLevel:s.lodLevel,pointCount:s.pointCount})}i(Oo,"ownedLodMembership");function Mo(e,t){return e===null||t===null?e===null&&t===null:typeof e=="object"&&!Array.isArray(e)&&Object.isFrozen(e)&&Number.isSafeInteger(e.admittedCount)&&e.admittedCount===t.count&&e.dimensionLevel===t.dimensionLevel&&e.generationToken===t.generationToken&&e.lodLevel===t.lodLevel&&e.pointCount===t.pointCount}i(Mo,"matchesLodMembershipPresentation");function it(e,{pointCount:t,label:r="Figure export draw order"}){if(e===null)return null;if(!(e instanceof Uint32Array)||e.length!==t)throw new TypeError(`${r} must be null or a Uint32Array of ${t} source indices.`);return e}i(it,"assertDrawOrder");function Ct(e,t,r=null,o=!1){let n=e?.indices??t??null;if(r===null)return n;let s=Je(r);if(!s.layered)return n;let a=s.unread>0&&o&&e!==null?t:n,l=n===null?r.length>>>2:n.length,u=a===null?r.length>>>2:a.length,f=0;for(let h=0;h<l;h++)r[(n===null?h:n[h])*4+3]===F&&f++;let d=u;if(a!==n||s.unread>0){d=0;for(let h=0;h<u;h++)r[(a===null?h:a[h])*4+3]!==F&&d++}let g=$e(Uint32Array,f+d),y=0,c=i((h,p,m)=>{for(let _=0;_<p;_++){let w=h===null?_:h[_];r[w*4+3]===m&&(g[y++]=w)}},"take");c(n,l,F),c(a,u,ee);for(let h=0;h<u;h++){let p=a===null?h:a[h],m=r[p*4+3];m!==F&&m!==ee&&(g[y++]=p)}return g}i(Ct,"drawnSequence");function at(e,t){if(e===null)return null;if(typeof e!="object"||!(Number.isFinite(e.readScale)&&e.readScale>=1)||typeof e.readEveryLevel!="boolean"||!Array.isArray(e.unreadColor)||e.unreadColor.length!==3||!e.unreadColor.every(r=>r>=0&&r<=1)||!Array.isArray(e.zeroColor)||e.zeroColor.length!==3||!e.zeroColor.every(r=>r>=0&&r<=1))throw new TypeError(`${t} must be null or {readScale >= 1, readEveryLevel, unreadColor, zeroColor: three channels 0..1 each}.`);return e}i(at,"requireFigurePointLayers");function Fo(e,t,r){if(e===null)return null;let{layered:o,unread:n}=Je(e);return o?at({readScale:n>0?t.readScale:1,readEveryLevel:n>0&&t.readEveryLevel,unreadColor:Array.from(nt(r)),zeroColor:Array.from(Ue(r))},"Figure point layers"):null}i(Fo,"figurePointLayersOf");var _r=1e-6;function ge(e,t){if(typeof e!="number"||!Number.isFinite(e)||e<=0)throw new TypeError(`${t} must be a finite positive number.`);return e}i(ge,"requirePositive");function Ye({renderState:e,crop:t=null}){let r=ge(e?.viewportWidth,"Figure source viewport width"),o=ge(e?.viewportHeight,"Figure source viewport height"),n=_t(mt(t),r,o);return Object.freeze({viewportWidth:r,viewportHeight:o,x:n===null?0:n.x,y:n===null?0:n.y,width:n===null?r:n.width,height:n===null?o:n.height})}i(Ye,"figureSourceRect");function Go({renderState:e,crop:t=null}){let r=Ye({renderState:e,crop:t});return r.width/r.height}i(Go,"figureSourceAspect");function ko({aspect:e,width:t,height:r}){return ge(e,"Figure plot aspect"),ge(t,"Figure plot box width"),ge(r,"Figure plot box height"),t/r<=e?{width:t,height:t/e}:{width:r*e,height:r}}i(ko,"fitPlotSize");function Nt({renderState:e,plotRect:t,crop:r=null}){let o=Ye({renderState:e,crop:r}),n=ge(t?.width,"Figure plot width")/o.width,s=ge(t?.height,"Figure plot height")/o.height;if(Math.abs(n/s-1)>_r)throw new RangeError("Figure plot rectangle must have its view's aspect (fitPlotSize); a figure is never letterboxed.");let a=t.x-o.x*n,l=t.y-o.y*s;return{source:o,scale:n,viewportToPlot:i((u,f)=>({x:a+u*n,y:l+f*s}),"viewportToPlot")}}i(Nt,"createPlotPlacement");function ye(e,t,r,o,n,s){let a=e[3]*r+e[7]*o+e[11]*n+e[15];if(!(a>0)||a===1/0)return!1;let l=(e[0]*r+e[4]*o+e[8]*n+e[12])/a,u=(e[1]*r+e[5]*o+e[9]*n+e[13])/a,f=(e[2]*r+e[6]*o+e[10]*n+e[14])/a;if(!(l>=-1&&l<=1&&u>=-1&&u<=1&&f>=-1&&f<=1))return!1;let d=(l*.5+.5)*t.viewportWidth-t.x,g=(.5-u*.5)*t.viewportHeight-t.y;return d>=0&&d<=t.width&&g>=0&&g<=t.height?(s[0]=d,s[1]=g,s[2]=f,!0):!1}i(ye,"projectIntoSource");function Bo(e,t,r,o,n,s){let a=e[3]*r+e[7]*o+e[11]*n+e[15];return!(a>0)||a===1/0?!1:(s[0]=((e[0]*r+e[4]*o+e[8]*n+e[12])/a*.5+.5)*t.viewportWidth-t.x,s[1]=(.5-(e[1]*r+e[5]*o+e[9]*n+e[13])/a*.5)*t.viewportHeight-t.y,!0)}i(Bo,"projectOntoSource");function Uo(e){return{x:e.x/e.viewportWidth,y:e.y/e.viewportHeight,width:e.width/e.viewportWidth,height:e.height/e.viewportHeight}}i(Uo,"sourceRect01");function jo({source:e,deviceWidth:t,deviceHeight:r,zoomLimit:o}){ge(o,"Figure raster zoom limit");for(let[u,f]of[["width",t],["height",r]])if(!Number.isSafeInteger(f)||f<=0)throw new TypeError(`Figure raster device ${u} must be a positive integer.`);let n=Math.min(t/e.width,r/e.height);if(n<=o)return{width:t,height:r,zoom:n,exact:!0};let s=o/n,a=Math.max(1,Math.round(t*s)),l=Math.max(1,Math.round(r*s));return{width:a,height:l,zoom:Math.min(a/e.width,l/e.height),exact:!1}}i(jo,"planPlotRaster");function qo(e,t,r){let o=e[r*t];return o!==o}i(qo,"isUnplacedCell");var We=new WeakMap,lt=new WeakSet;function Vo(e){return lt.has(e)}i(Vo,"isProvenCellRows");function Ot(e){lt.add(e)}i(Ot,"markProvenCellRows");function Xo(e,t){if(!Number.isSafeInteger(t)||t<0)throw new RangeError(`An unplaced-cell count is a whole number of cells, not ${String(t)}.`);We.set(e,t)}i(Xo,"publishUnplacedCount");function Mt(e,t){let r=We.get(e);if(r===void 0){r=0;for(let o=0;o<e.length;o+=t){let n=e[o];n!==n&&r++}We.set(e,r)}return r}i(Mt,"unplacedCountOf");function Ko(e,t,r){let o=0;for(let n=0;n<e.length;n+=t){let s=e[n];if(s!==s){for(let a=1;a<t;a++){let l=e[n+a];if(l===l)throw new RangeError(`${r}: cell ${n/t} is NaN in one axis but not in every axis.`)}o++;continue}for(let a=0;a<t;a++)if(!Number.isFinite(e[n+a]))throw new RangeError(`${r} value ${n+a} must be finite, or NaN in every axis of an unplaced cell.`)}return We.set(e,o),lt.add(e),e}i(Ko,"requirePlacedOrUnplacedRows");var wr=Float32Array.BYTES_PER_ELEMENT;function yr(e,t="Position dimension"){if(e!==1&&e!==2&&e!==3)throw new RangeError(`${t} must be exactly 1, 2, or 3.`);return e}i(yr,"requirePositionDimension");function Se(e,t,r="Positions",{allowEmpty:o=!1,pointCount:n=null}={}){let s=yr(t,`${r} dimension`);if(!(e instanceof Float32Array)||e.length%s!==0||!o&&e.length===0)throw new TypeError(`${r} must be a ${o?"":"non-empty "}Float32Array with exactly ${C(s,"value")} per point.`);let a=e.length/s;if(n!==null&&a!==n)throw new RangeError(`${r} must contain exactly ${C(n*s,"value")} (${C(n,"point")} of ${s}); received ${e.length}.`);return a}i(Se,"requirePositionArray");function tn(e,t,r,o){let n=r*t;return o[0]=e[n],o[1]=t>1?e[n+1]:0,o[2]=t>2?e[n+2]:0,o}i(tn,"readPositionXYZ");var st=new WeakMap,Ft=new WeakSet;function rn(e){return Ft.has(e)}i(rn,"isProvenFiniteFloat32Array");function on(e){Ft.add(e)}i(on,"markProvenFiniteFloat32Array");function nn(e,t,r){Se(e,t,"Bounds positions");let o=[0,0,0],n=[0,0,0];for(let s=0;s<3;s++)if(o[s]=r.min[s],n[s]=r.max[s],!Number.isFinite(o[s])||!Number.isFinite(n[s])||o[s]>n[s]||s>=t&&(o[s]!==0||n[s]!==0))throw new RangeError("Published position bounds must be finite, ordered, and zero on absent axes.");st.set(e,{dimension:t,bounds:Object.freeze({min:Object.freeze(o),max:Object.freeze(n)})}),Ot(e)}i(nn,"publishPositionBounds");function an(e,t){Se(e,t,"Bounds positions");let r=st.get(e);if(r!==void 0&&r.dimension===t)return r.bounds;let o=[0,0,0],n=[0,0,0];for(let a=0;a<t;a++){let l=1/0,u=-1/0;for(let f=a;f<e.length;f+=t){let d=e[f];d<l&&(l=d),d>u&&(u=d)}o[a]=l<=u?l:0,n[a]=l<=u?u:0}let s=Object.freeze({min:Object.freeze(o),max:Object.freeze(n)});return st.set(e,{dimension:t,bounds:s}),s}i(an,"readPositionBounds");function ln(e,t){return e*t*wr}i(ln,"positionByteLength");function sn(e,t=3){if(t!==1&&t!==2&&t!==3)throw new RangeError("normalizePositions dimension must be exactly 1, 2, or 3.");if(!e||e.length===0)return{center:[0,0,0],scale:1};if(e.length%t!==0)throw new RangeError(`normalizePositions received ${C(e.length,"value")}, which is not a whole number of ${t}-component points.`);let r=[1/0,1/0,1/0],o=[-1/0,-1/0,-1/0];for(let c=0;c<t;c++){let h=1/0,p=-1/0;for(let m=c;m<e.length;m+=t){let _=e[m];_<h&&(h=_),_>p&&(p=_)}r[c]=h,o[c]=p}for(let c=t;c<3;c++)r[c]=0,o[c]=0;let n=.5*(r[0]+o[0]),s=.5*(r[1]+o[1]),a=.5*(r[2]+o[2]),l=[n,s,a],u=o[0]-r[0],f=o[1]-r[1],d=o[2]-r[2],g=Math.max(u,f,d);g===0&&(g=1);let y=2/g;for(let c=0;c<t;c++){let h=l[c];for(let p=c;p<e.length;p+=t)e[p]=(e[p]-h)*y}return{center:l,scale:y}}i(sn,"normalizePositions");function pn(e,t,r){if(!Number.isFinite(e)||!Number.isFinite(t))throw new TypeError("Figure-export coordinates must be finite numbers.");if(r===null||typeof r!="object"||Array.isArray(r)||Object.getPrototypeOf(r)!==Object.prototype||Object.keys(r).sort().join(",")!=="center,scale"||!Array.isArray(r.center)||r.center.length!==3||r.center.some(s=>!Number.isFinite(s))||!Number.isFinite(r.scale)||r.scale<=0)throw new TypeError("Figure-export normalization transform must contain exact finite center and positive scale values.");let{scale:o,center:n}=r;return{x:e/o+n[0],y:t/o+n[1]}}i(pn,"denormalizeXY");function gn({positions:e,dimension:t,transparency:r=null,lodMembership:o=null,mvpMatrix:n,viewportWidth:s,viewportHeight:a,crop:l=null}){if(!e||!n)return!1;let u=Ye({renderState:{viewportWidth:s,viewportHeight:a},crop:l}),f=Se(e,t,"Figure-export positions",{allowEmpty:!0});je(o,{pointCount:f});let d=o?.indices??null,g=d?.length??f,y=new Float64Array(3);for(let c=0;c<g;c++){let h=d===null?c:d[c],p=r?r[h]??1:1;if((Number.isFinite(p)?p:1)<k)continue;let _=h*t,w=e[_],x=t>1?e[_+1]:0,E=t>2?e[_+2]:0;if(ye(n,u,w,x,E,y))return!0}return!1}i(gn,"sourceHasDrawnCells");var ct=8,ut=6,xr=90;function Dt({highlightArray:e,transparency:t,lodMembership:r=null}){if(!(e instanceof Uint8Array))return 0;let o=0;if(r!==null){let n=r.indices;for(let s=0;s<n.length;s++){let a=n[s];(e[a]??0)<Ie||t!==null&&(t[a]??0)<k||o++}return o}for(let n=0;n<e.length;n++)e[n]<Ie||t!==null&&(t[n]??0)<k||o++;return o}i(Dt,"countHighlightedVisiblePoints");function vn({count:e,plotRect:t,fontSizePx:r}){if(!Number.isSafeInteger(e)||e<=0)return null;let o=`n = ${gt(e)} selected`,n=Math.max(16,Math.round(r*1.35)),s=Math.min(Math.max(1,t.width-ct*2),Math.max(xr,Math.round(o.length*(r*.62)+ut*2))),a=t.x+ct,l=t.y+ct;return{label:o,x:a,y:l,width:s,height:n,textX:a+ut,textY:l+n-ut}}i(vn,"buildSelectionBadge");function bn(e,t,r,o){return`<g font-family="${Ze(t)}" font-size="${r}" fill="${o.surfaceInk}"><rect x="${e.x}" y="${e.y}" width="${e.width}" height="${e.height}" fill="${o.surface}" fill-opacity="0.85" stroke="${o.frame}" stroke-width="1"/><text x="${e.textX}" y="${e.textY}" stroke="none">${Ze(e.label)}</text></g>`}i(bn,"renderSvgSelectionBadge");function En(e,t,r,o,n){e.save(),e.globalAlpha=.85,e.fillStyle=n.surface,e.fillRect(t.x,t.y,t.width,t.height),e.globalAlpha=1,e.strokeStyle=n.frame,e.lineWidth=1,e.strokeRect(t.x,t.y,t.width,t.height),e.fillStyle=n.surfaceInk,e.font=`${o}px ${r}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(t.label,t.textX,t.textY),e.restore()}i(En,"drawCanvasSelectionBadge");var Ce=`
// Atmospheric fog (Beer-Lambert), shared by every fogged layer (fog-shaders.js).
// u_fogScale = log2(e) * extinction / span, zero when fog is off.
uniform float u_fogNear;
uniform float u_fogScale;

float fogTransmittance(float viewDistance) {
  return exp2(-u_fogScale * max(viewDistance - u_fogNear, 0.0));
}

// The opacity fog leaves a translucent layer: it fades toward what is behind.
float fogOpacity(float transmittance) {
  return transmittance * (0.1 + 0.9 * transmittance);
}
`;function vr(e,t,r){let o=Math.max(r-t,1e-4);return e*e*.6*Math.LOG2E/o}i(vr,"fogScale");function Ln(e,t,r,o,n,s){t!==null&&e.uniform1f(t,n),r!==null&&e.uniform1f(r,vr(o,n,s))}i(Ln,"writeFogUniforms");function Tn(e){return e*(.1+.9*e)}i(Tn,"fogOpacityAt");var Ne=`
// The texel of item \`index\` in a linear texture (rendering/linear-texture.js):
// shape.x = log2(width), shape.y = rows per layer. (\`layout\` is a GLSL
// keyword, which Firefox's compiler rejects as a name.)
ivec3 linearTexel(int index, ivec2 shape) {
  int row = index >> shape.x;
  int layer = row / shape.y;
  return ivec3(index & ((1 << shape.x) - 1), row - layer * shape.y, layer);
}
`;function zt(e){return 31-Math.clz32(e)}i(zt,"floorLog2");function br(e,t,r){if(!Number.isSafeInteger(e)||e<0)throw new RangeError(`Linear texture item count must be a non-negative safe integer, not ${e}.`);if(!Number.isSafeInteger(t)||t<=0)throw new RangeError("Linear texture needs a positive MAX_TEXTURE_SIZE.");if(!Number.isSafeInteger(r)||r<=0)throw new RangeError("Linear texture needs a positive MAX_ARRAY_TEXTURE_LAYERS.");let o=Math.max(1,e),n=zt(t),s=o<=1?0:zt(o-1)+1,a=Math.min(n,s),l=Math.ceil(o/2**a),u=l===1?o:2**a,f=Math.ceil(l/t);if(f>r)throw new RangeError(`${C(e,"item")} need ${f} texture layers; this GPU allows ${r}.`);let d=Math.ceil(l/f);if(o>2**31-1)throw new RangeError(`${C(e,"item")} exceed the shader's integer index range.`);return Object.freeze({itemCount:e,width:u,widthShift:a,rowsPerLayer:d,layers:f,rows:l,texels:u*d*f})}i(br,"planLinearTexture");function Cn(e,t){if(!Number.isSafeInteger(t)||t<0||t>e.texels)throw new RangeError(`A linear texture of ${C(e.texels,"texel")} cannot hold ${Number.isSafeInteger(t)?C(t,"item"):String(t)}.`);return Object.freeze({...e,itemCount:t,rows:Math.ceil(Math.max(1,t)/e.width)})}i(Cn,"resizedLinearPlan");function Nn(e,t){return br(t,e.getParameter(e.MAX_TEXTURE_SIZE),e.getParameter(e.MAX_ARRAY_TEXTURE_LAYERS))}i(Nn,"planLinearTextureFor");function On(e,t,r){let o=e.TEXTURE_2D_ARRAY;e.texParameteri(o,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(o,e.TEXTURE_MAG_FILTER,e.NEAREST),e.texParameteri(o,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(o,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),e.texStorage3D(o,1,t,r.width,r.rowsPerLayer,r.layers)}i(On,"allocateLinearTexture");function Mn(e,t,r,o,n,s,a=0,l=t.rows){let u=t.itemCount,f=t.width,d=Math.min(l,Math.ceil(u/f)),g=n.length>=d*f*s?d:Math.floor(u/f),y=0,c=Math.max(0,a);for(;c<d;){let h=Math.floor(c/t.rowsPerLayer),p=Math.min(d,(h+1)*t.rowsPerLayer),m=c-h*t.rowsPerLayer,_=Math.min(p,g);if(c<_){let B=c*f*s,H=_*f*s;e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,m,h,f,_-c,1,r,o,n,B),y+=(H-B)*n.BYTES_PER_ELEMENT,c=_;continue}let w=u-c*f,x=c*f*s,E=x+w*s;e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,m,h,w,1,1,r,o,n,x),y+=(E-x)*n.BYTES_PER_ELEMENT,c+=1}return y}i(Mn,"writeLinearTextureRows");function Fn(e,t,r,o,n,s,a,l,u=0){if(!(Number.isSafeInteger(a)&&Number.isSafeInteger(l)&&a>=0&&l>=a&&l<=t.itemCount))throw new RangeError(`Linear texture items [${a}, ${l}) are outside its ${t.itemCount}.`);if(!(Number.isSafeInteger(u)&&u>=0&&u<=a&&(l-u)*s<=n.length))throw new RangeError(`Linear texture items [${a}, ${l}) are not all in data holding items from ${u}.`);let f=t.width,d=0,g=a,y=i((c,h)=>{let p=Math.floor(c/f),m=Math.floor(p/t.rowsPerLayer);e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,c-p*f,p-m*t.rowsPerLayer,m,h,1,1,r,o,n,(c-u)*s),d+=h*s*n.BYTES_PER_ELEMENT},"writeRun");if(g%f!==0&&g<l){let c=Math.min(l,(Math.floor(g/f)+1)*f)-g;y(g,c),g+=c}for(;l-g>=f;){let c=g/f,h=Math.floor(c/t.rowsPerLayer),p=Math.min(Math.floor((l-g)/f),(h+1)*t.rowsPerLayer-c);e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,c-h*t.rowsPerLayer,h,f,p,1,r,o,n,(g-u)*s),d+=p*f*s*n.BYTES_PER_ELEMENT,g+=p*f}return g<l&&y(g,l-g),d}i(Fn,"writeLinearTextureItems");function Dn(e,t,r){t!==null&&e.uniform2i(t,r.widthShift,r.rowsPerLayer)}i(Dn,"setLinearLayoutUniform");var Er=3e38,Ae=`
// A cell its embedding does not place (rendering/unplaced-positions.js):
// rejected before rasterization.
bool isUnplacedPosition(vec3 position) { return abs(position.x) > 1.0e38; }
`;function kn(e,t){return Ht(e,t,Er)}i(kn,"positionsForGpu");function Bn(e,t){return Ht(e,t,0)}i(Bn,"vectorsForGpu");function Ht(e,t,r){if(Mt(e,t)===0)return e;let o=$e(Float32Array,e.length);o.set(e);for(let n=0;n<o.length;n+=t){let s=o[n];s!==s&&o.fill(r,n,n+t)}return o}i(Ht,"rowsForGpu");var Xn=2,$t=Object.freeze({ambient:.5,diffuse:.5}),qe=$t.ambient.toFixed(2),Ve=$t.diffuse.toFixed(2),Kn=`#version 300 es
precision highp float;

// Two vertex streams: position (float32, 1-3 components; missing axes read as 0)
// and color.rgba (uint8 normalized)
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${ve}
${Ce}
// Alpha in source order, one R8 texel a point, as a linear texture
// (rendering/linear-texture.js), for alpha-only updates.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
// The store order's slot map (slot -> source point), R32UI, so the alpha of
// a point drawn from a reordered store is found exactly at any index. Slots
// from u_orderedSlots on hold their own point (rendering/high-perf/
// store-order.js); 0 for a store in source order.
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
// The first slot of the store segment drawn: gl_VertexID counts from it
// (rendering/high-perf/point-store-segments.js).
uniform int u_slotBase;
// Which cells this pass draws, by the layer their color's alpha byte names
// (alpha-visibility.js): 0 every one; 1 the grey beneath the colored cells
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (255); 3 the cells not read
// (UNREAD_ALPHA_BYTE, 253). A field with lower layers is drawn a layer a
// pass, bottom first (3, 1, 2), so each lies over the one before in 2-D
// blending and wins depth ties in 3-D, at every level of detail and culled
// range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// The cells of this draw lie beneath the others (pass 1, or a figure's first
// range): with depth tested, each yields to any cell up to one drawn point
// diameter behind it, so an expressing cell on the same surface as the grey
// around it shows in 3-D too, while a cell well in front still occludes.
uniform bool u_yieldDepth;
${Ne}
${Ae}

flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;
// Fog transmittance (1 is unfogged), and the opacity it leaves a translucent
// point (fog-shaders.js). Full thins the point by the opacity; Sculpted is
// opaque and mixes its color by the transmittance.
flat out float v_fogT;
flat out float v_fogOpacity;

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // Fetch alpha from texture if enabled, otherwise use vertex attribute
  float alpha;
  if (u_useAlphaTex) {
    // Integer addressing throughout: a float index loses exactness at 2^24.
    int slot = u_slotBase + gl_VertexID;
    int origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
    alpha = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;
  } else {
    alpha = a_color.a;
  }

  // The sprite: perspective size and the cap (rendering/point-sprite.js).
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject invisible points before rasterisation.
  //
  // Shrinking the point is not enough: ALIASED_POINT_SIZE_RANGE starts at 1.0
  // on this driver, so gl_PointSize = 0.0 is clamped back to one pixel and the
  // point is assembled, rasterised, and shaded before the fragment discard
  // throws it away. Moving the vertex outside the clip volume rejects it up
  // front, which is what makes hiding cells cheaper than showing them instead
  // of more expensive. The size is still zeroed as a second line of defence.
  if (u_yieldDepth) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && layer != 255) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_fogT = fogTransmittance(length(eyePos.xyz));
  v_fogOpacity = fogOpacity(v_fogT);

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`,Zn=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;

void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  // One discard for both cases: a hidden point (second line of defence
  // behind HP_VS_FULL's clip-volume rejection) and a sprite corner outside the
  // disc. Two separate discards, the first ahead of everything else, cost more
  // on a dense antialiased frame for the same pixels (measured:
  // 28_decisions_rendering_layers.md).
  if (v_alpha < 0.01 || r2 > 1.0) discard;

  // Sphere normal for lighting
  vec3 normal = vec3(coord.x, -coord.y, sqrt(1.0 - r2));

  // Blinn-Phong (FULL_LIGHTING), white specular of exponent 32 (five
  // squarings) and weight 0.3.
  float NdotL = max(dot(normal, u_lightDir), 0.0);
  float specular = max(dot(normal, u_halfDir), 0.0);
  specular *= specular; specular *= specular; specular *= specular;
  specular *= specular; specular *= specular;
  vec3 litColor = v_color * (${qe} + ${Ve} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = vec4(shadedColor, v_alpha * v_fogOpacity);
}
`,Qn=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;
${be}
void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // The cases in which HP_FS_FULL discards, as a fragment that blends to
  // nothing: a hidden point and the sprite corners outside the disc.
  bool covered = v_alpha >= 0.01 && coverage > 0.0;

  vec3 normal = vec3(coord.x, -coord.y, sqrt(max(1.0 - r2, 0.0)));
  float NdotL = max(dot(normal, u_lightDir), 0.0);
  float specular = max(dot(normal, u_halfDir), 0.0);
  specular *= specular; specular *= specular; specular *= specular;
  specular *= specular; specular *= specular;
  vec3 litColor = v_color * (${qe} + ${Ve} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = covered ? vec4(shadedColor, v_alpha * v_fogOpacity * coverage) : vec4(0.0);
}
`,Jn=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${ve}

// Alpha in source order, one R8 texel a point, as a linear texture
// (rendering/linear-texture.js), for alpha-only updates.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
// The store order's slot map (slot -> source point), R32UI, so the alpha of
// a point drawn from a reordered store is found exactly at any index. Slots
// from u_orderedSlots on hold their own point (rendering/high-perf/
// store-order.js); 0 for a store in source order.
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
// The first slot of the store segment drawn: gl_VertexID counts from it
// (rendering/high-perf/point-store-segments.js).
uniform int u_slotBase;
// Which cells this pass draws, by the layer their color's alpha byte names
// (alpha-visibility.js): 0 every one; 1 the grey beneath the colored cells
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (255); 3 the cells not read
// (UNREAD_ALPHA_BYTE, 253). A field with lower layers is drawn a layer a
// pass, bottom first (3, 1, 2), so each lies over the one before in 2-D
// blending and wins depth ties in 3-D, at every level of detail and culled
// range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// The cells of this draw lie beneath the others (pass 1, or a figure's first
// range): with depth tested, each yields to any cell up to one drawn point
// diameter behind it, so an expressing cell on the same surface as the grey
// around it shows in 3-D too, while a cell well in front still occludes.
uniform bool u_yieldDepth;
${Ne}
${Ae}

flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;

void main() {
  // The same two products as HP_VS_FULL, not one model-view-projection
  // product: depth is then bit-identical across qualities, so the same point
  // wins every near-tie in every quality.
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // Fetch alpha from texture if enabled
  float alpha;
  if (u_useAlphaTex) {
    // Integer addressing throughout: a float index loses exactness at 2^24.
    int slot = u_slotBase + gl_VertexID;
    int origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
    alpha = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;
  } else {
    alpha = a_color.a;
  }

  // The same sprite as HP_VS_FULL and HP_VS_HIGHLIGHT (one GLSL function,
  // rendering/point-sprite.js). Shader quality selects shading, never
  // geometry: a higher ceiling here would make "light" and "ultralight" draw
  // larger points than "full" at close range, which is both a different
  // picture and, because point area is quadratic in the size, more fill
  // (measured: 28_decisions_rendering_layers.md).
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject invisible points before rasterisation — see HP_VS_FULL. This shader
  // also backs the ultralight program, whose fragment shader does not discard,
  // so without the clip rejection a hidden point still writes depth and
  // occludes the visible points behind it.
  if (u_yieldDepth) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && layer != 255) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`,ei=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  // One discard for a hidden point and a corner outside the disc; see
  // HP_FS_FULL.
  if (v_alpha < 0.01 || r2 > 1.0) discard;

  fragColor = vec4(v_color, v_alpha);
}
`,ti=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;
${be}
void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // The cases in which HP_FS_LIGHT discards, as a fragment that blends to
  // nothing: a hidden point (the vertex shader has already moved it out of
  // the clip volume, so this is the second line of defence), and the sprite
  // corners outside the disc. The rim between is antialiased
  // (discCoverage, rendering/point-sprite.js).
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(v_color, v_alpha * coverage) : vec4(0.0);
}
`,ri=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  fragColor = vec4(v_color, v_alpha);
}
`,z=Object.freeze({skyAmbient:1,groundAmbient:.5,ambientWeight:.25,wrap:.25,diffuseWeight:1,edgeOcclusion:.22,sheenWeight:.45}),me=i(e=>{let t=String(e);return t.includes(".")||t.includes("e")?t:`${t}.0`},"GLSL_FLOAT"),Gt=`${be}
// Sculpted lighting of one sphere normal, in linear light, before the
// centre normalisation. Mirrors sculptedCenterShade() in JavaScript.
float sculptedShade(vec3 normal, out float sky) {
  sky = normal.y * 0.5 + 0.5;
  float ambient = mix(${me(z.groundAmbient)}, ${me(z.skyAmbient)}, sky);
  float wrapped = clamp(
    (dot(normal, u_lightDir) + ${me(z.wrap)}) * ${me(1/(1+z.wrap))},
    0.0,
    1.0
  );
  float occlusion = mix(${me(z.edgeOcclusion)}, 1.0, smoothstep(0.0, 0.75, normal.z));
  return (
    ${me(z.ambientWeight)} * ambient +
    ${me(z.diffuseWeight)} * wrapped * wrapped
  ) * occlusion;
}

vec3 sculptedColor(vec2 coord, float r2) {
  // The antialiased rim reaches half a pixel past the silhouette; there the
  // normal is the silhouette's own, not a longer-than-unit vector that would
  // light the rim brighter than the sphere.
  vec2 disc = coord * inversesqrt(max(r2, 1.0));
  vec3 normal = vec3(disc.x, -disc.y, sqrt(max(1.0 - r2, 0.0)));
  vec3 albedo = v_color * v_color;
  float sky;
  float shade = sculptedShade(normal, sky) * u_invCenterShade;
  // Gloss: exponent 32 (five squarings), faded in between sprite radii of two
  // and six pixels.
  float gloss = max(dot(normal, u_halfDir), 0.0);
  gloss *= gloss; gloss *= gloss; gloss *= gloss; gloss *= gloss; gloss *= gloss;
  gloss *= smoothstep(2.0, 6.0, v_radiusPx);
  vec3 lit = albedo * shade
    + (${me(z.sheenWeight)} * gloss) * mix(vec3(1.0), albedo, 0.25);
  vec3 shaded = sqrt(lit);
  return mix(u_fogColor, mix(v_color, shaded, u_lightingStrength), v_fogT);
}
`,oi=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogT;

uniform float u_lightingStrength;
uniform vec3 u_fogColor;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;
uniform float u_invCenterShade;
uniform float u_coverageFloor;

out vec4 fragColor;
${Gt}
void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  // One discard: a hidden point (second line of defence behind HP_VS_FULL's
  // clip-volume rejection) and a fragment outside the disc's coverage.
  if (v_alpha < 0.01 || coverage <= u_coverageFloor) discard;
  fragColor = vec4(
    sculptedColor(coord, r2),
    u_coverageFloor > 0.0 ? 1.0 : coverage
  );
}
`,ni=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogT;

uniform float u_lightingStrength;
uniform vec3 u_fogColor;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;
uniform float u_invCenterShade;

out vec4 fragColor;
${Gt}
void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(sculptedColor(coord, r2), v_alpha * coverage) : vec4(0.0);
}
`;function Sr(e){let r=z.groundAmbient+(z.skyAmbient-z.groundAmbient)*.5,o=Math.min(1,Math.max(0,(e[2]+z.wrap)/(1+z.wrap)));return z.ambientWeight*r+z.diffuseWeight*o*o}i(Sr,"sculptedCenterShade");function kt(e,t,r,o,n,s){let a=e.modelView,l=t,u=r;for(let h=0;h<4;h++){let p=u[h*4],m=u[h*4+1],_=u[h*4+2],w=u[h*4+3];a[h*4]=l[0]*p+l[4]*m+l[8]*_+l[12]*w,a[h*4+1]=l[1]*p+l[5]*m+l[9]*_+l[13]*w,a[h*4+2]=l[2]*p+l[6]*m+l[10]*_+l[14]*w,a[h*4+3]=l[3]*p+l[7]*m+l[11]*_+l[15]*w}let f=o[0],d=o[1],g=o[2]+1,y=Math.hypot(f,d,g),c=e.halfDir;return y>0?(c[0]=f/y,c[1]=d/y,c[2]=g/y):(c[0]=0,c[1]=0,c[2]=1),e.invCenterShade=1/Sr(o),ke(n,s)}i(kt,"writePointShaderFrame");var ii=Object.freeze({full:Object.freeze({scale:1.75,ringWidth:.42,haloStrength:.65,haloShape:0,ringStyle:0,animated:!0}),sculpted:Object.freeze({scale:1.75,ringWidth:.42,haloStrength:.65,haloShape:0,ringStyle:0,animated:!1}),light:Object.freeze({scale:1.7,ringWidth:.44,haloStrength:.6,haloShape:0,ringStyle:1,animated:!1}),ultralight:Object.freeze({scale:1.65,ringWidth:.46,haloStrength:.55,haloShape:.35,ringStyle:2,animated:!1}),ink:Object.freeze({scale:1.7,ringWidth:.44,haloStrength:.6,haloShape:0,ringStyle:1,animated:!1})}),ht=Object.freeze([.4,.85,1]),Ar=Object.freeze([0,0,0]),Lr=Object.freeze([1,1,1]),ft=i(e=>e<=.04045?e/12.92:((e+.055)/1.055)**2.4,"linearChannel");function Tr(e){return(.2126*ft(e[0])+.7152*ft(e[1])+.0722*ft(e[2])+.05)**2>=.05*1.05?Ar:Lr}i(Tr,"highlightRingColorFor");var ai=Tr(ht),Bt=1.08,Ut=1.65;function li({scale:e,ringWidth:t}){let r=Bt/e,o=(r*Ut-r)*.5*(.5+t*.5),n=r+o*2;if(n>.95){let s=.95/n;r*=s,n*=s}return{inner:r*e,outer:n*e}}i(li,"highlightRingRadii");function si(e){return .5+.5*Math.sin(e*4)}i(si,"highlightGlowAt");var ci=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed - we only use alpha for visibility

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${ve}
uniform float u_highlightScale; // How much larger the highlight ring is (e.g., 1.5)
// The GPU's largest point (ALIASED_POINT_SIZE_RANGE[1]), in the pixels drawn into.
uniform float u_gpuPointSizeMax;

${Ce}
${Ae}
flat out float v_alpha;
flat out float v_fogOpacity; // The opacity fog leaves this ring (fog-shaders.js)

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // The dot's own sprite (rendering/point-sprite.js: the same function as
  // the point shaders), so the ring sits on the dot at every depth.
  float dotSize = pointSpriteSize(eyeDepth);

  // The ring is a constant multiple of the dot, within the GPU's largest
  // point (u_gpuPointSizeMax: asking for more is undefined, not clamped).
  gl_PointSize = clamp(dotSize * u_highlightScale, 1.0, u_gpuPointSizeMax);

  v_fogOpacity = fogOpacity(fogTransmittance(length(eyePos.xyz)));

  // Reject unhighlighted points before rasterisation — see HP_VS_FULL. Zeroing
  // the size alone does not hide anything: the driver clamps it back to one
  // pixel, so the point is still assembled, rasterised and shaded.
  //
  // Two facts elsewhere make that harmless, and this shader relies on
  // neither. Both producers pack only points at or above MIN_VISIBLE_ALPHA_BYTE
  // — 3/255 = 0.0118, above this 0.01 threshold — so nothing can reach this
  // branch (highlight-renderer.js, and the figure-export path in
  // app/ui/modules/figure-export/utils/webgl-point-rasterizer.js); and both draw
  // sites run depthMask(false). A producer that stops compacting, or a pass that
  // starts writing depth, is then a change to those files and not to this one.
  if (a_color.a < 0.01 || isUnplacedPosition(a_position)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_alpha = a_color.a;
}
`,ui=`#version 300 es
precision highp float;

flat in float v_alpha;
flat in float v_fogOpacity; // The opacity fog leaves this ring (HP_VS_HIGHLIGHT)

uniform vec3 u_highlightColor; // The dot (HIGHLIGHT_COLOR)
// The ring around it (highlightRingColorFor(u_highlightColor)): black around
// a light dot, so the pair reads against any coloring.
uniform vec3 u_highlightRingColor;
uniform float u_ringWidth;
uniform float u_haloStrength;
uniform float u_haloShape; // 0 = circle, 1 = square
uniform float u_highlightScale;
uniform float u_ringStyle; // 0 = 3D torus, 1 = flat circle, 2 = flat square
uniform float u_time; // For the ring shimmer
// The pulse: 0.5 + 0.5 sin(4 t), evaluated once per draw on the CPU.
uniform float u_glow;


// Lighting uniforms (same as HP_FS_FULL)
uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;

void main() {
  if (v_alpha < 0.01) discard;

  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float rCircle = length(coord);
  float rSquare = max(abs(coord.x), abs(coord.y));
  float baseR = (u_ringStyle > 1.5) ? rSquare : rCircle;
  float shapeR = (u_ringStyle > 1.5) ? rSquare : mix(rCircle, rSquare, u_haloShape);

  if (shapeR > 1.0) discard;

  // === CONSTANT MULTIPLIER RING GEOMETRY ===
  // Inner radius = where the dot ends (1/highlightScale) with small gap
  // Outer radius = innerRadius * constant ring ratio
  // This ensures consistent proportions at ALL zoom levels

  // highlightRingRadii() is this geometry for a vector figure.
  const float INNER_GAP = ${Bt.toFixed(2)};      // 8% gap between dot edge and ring inner edge
  const float RING_RATIO = ${Ut.toFixed(2)};     // Outer radius is 65% larger than inner radius

  // The dot occupies radius (1/u_highlightScale) in normalized sprite coords
  // Add small gap so ring doesn't touch the dot
  float innerRadius = (1.0 / u_highlightScale) * INNER_GAP;

  // Outer radius is constant multiple of inner
  float outerRadius = innerRadius * RING_RATIO;

  // Derive tube geometry from inner/outer
  float tubeRadius = (outerRadius - innerRadius) * 0.5;
  float majorRadius = innerRadius + tubeRadius;

  // Apply u_ringWidth as a scaling factor on tube thickness
  tubeRadius *= (0.5 + u_ringWidth * 0.5);
  // Recalculate outer after adjusting tube
  outerRadius = innerRadius + tubeRadius * 2.0;
  majorRadius = innerRadius + tubeRadius;

  // Clamp to ensure ring stays within sprite bounds
  if (outerRadius > 0.95) {
    float scale = 0.95 / outerRadius;
    innerRadius *= scale;
    outerRadius *= scale;
    tubeRadius *= scale;
    majorRadius = innerRadius + tubeRadius;
  }

  float radial = length(coord);
  float aa = fwidth(radial) * 1.5 + 0.003;

  // The dot radius in normalized coords (where the actual dot ends)
  float dotRadius = 1.0 / u_highlightScale;

  if (u_ringStyle < 0.5) {
    // ============================================
    // 3D TORUS RING + DOT - Full quality
    // Renders BOTH the dot and the ring around it
    // ============================================

    // Check if we're inside the DOT area (extends to innerRadius to fill gap)
    // This prevents underlying main point colors bleeding through when zoomed in close
    bool inDot = radial < innerRadius;

    // Distance from the ring's center circle
    float distFromRing = abs(radial - majorRadius);

    // Check if we're within the ring tube
    bool inRing = distFromRing <= tubeRadius + aa * 2.0;

    // Discard if outside both dot and ring (no outer glow)
    if (!inDot && !inRing) discard;

    vec3 finalColor;
    float finalAlpha;

    if (inDot) {
      // === RENDER THE DOT (including gap region up to innerRadius) ===
      // Scale coord to dot's local space, same approach as HP_FS_FULL
      // Gap region (radial > dotRadius) gets z=0 edge lighting naturally
      vec2 localCoord = coord / dotRadius;
      float localR2 = dot(localCoord, localCoord);
      float z = sqrt(max(1.0 - localR2, 0.0));
      vec3 normal = vec3(localCoord.x, -localCoord.y, z);

      // Glow factor: 0.0 = normal (matches unhighlighted cells), 1.0 = full glow
      float glowFactor = u_glow;

      // === BASE LIGHTING (exactly matches HP_FS_FULL at glowFactor=0) ===
      float NdotL = max(dot(normal, u_lightDir), 0.0);
      float ambient = ${qe};
      float diffuse = ${Ve} * NdotL;
      float specularBase = max(dot(normal, u_halfDir), 0.0);
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase;
      float specular = specularBase * 0.3;

      // Lit color (same formula as HP_FS_FULL)
      vec3 litColor = u_highlightColor * (ambient + diffuse) + vec3(specular);
      // Apply lighting strength (same as HP_FS_FULL)
      vec3 baseColor = mix(u_highlightColor, litColor, u_lightingStrength);

      // === GLOW ADDITIONS (only when glowFactor > 0) ===
      // Extra brightness
      float extraBrightness = glowFactor * 0.3;
      // Extra specular
      float extraSpecular = glowFactor * 0.2 * specularBase;
      // Rim glow
      float rimFactor = 1.0 - z;
      float rimGlow = glowFactor * rimFactor * 0.25;
      // Subtle emission
      float emission = glowFactor * 0.1;

      vec3 dotColor = baseColor * (1.0 + extraBrightness) + vec3(extraSpecular) + u_highlightColor * (rimGlow + emission);

      finalColor = dotColor;

      // Hard edge at dot boundary - no soft fade
      finalAlpha = (radial <= dotRadius) ? v_alpha : 0.0;

    } else if (inRing) {
      // === RENDER THE RING ===
      // Calculate the "height" on the torus surface (circular cross-section)
      float tubeT = distFromRing / tubeRadius;
      float zNorm = sqrt(max(1.0 - tubeT * tubeT, 0.0));

      // Normal calculation for torus surface
      vec2 radialDir = coord / max(radial, 0.001);
      float radialSign = sign(radial - majorRadius);

      vec3 normal = normalize(vec3(
        radialDir * radialSign * tubeT,
        zNorm
      ));

      // Glow factor synced with dot (0.0 = dim, 1.0 = full glow)
      float glowFactor = u_glow;
      float shimmer = 0.5 + 0.5 * sin(u_time * 8.0 + radial * 3.14159);

      // === BASE LIGHTING (same formula as HP_FS_FULL at glowFactor=0) ===
      float NdotL = max(dot(normal, u_lightDir), 0.0);
      float ambient = ${qe};
      float diffuse = ${Ve} * NdotL;
      float specularBase = max(dot(normal, u_halfDir), 0.0);
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase; specularBase *= specularBase;
      specularBase *= specularBase;
      float specular = specularBase * 0.3;

      // Lit ring color (same formula as HP_FS_FULL): a black ring keeps
      // only its specular sheen.
      vec3 litColor = u_highlightRingColor * (ambient + diffuse) + vec3(specular);
      // Apply lighting strength (same as HP_FS_FULL)
      vec3 baseColor = mix(u_highlightRingColor, litColor, u_lightingStrength);

      // === GLOW ADDITIONS (only when glowFactor > 0) ===
      float facing = 1.0 - max(normal.z, 0.0);
      float fresnel = facing * facing * facing;
      vec3 warmWhite = vec3(1.0, 0.98, 0.95);

      // Extra brightness
      float extraBrightness = glowFactor * 0.4;
      // Extra specular with shimmer
      float extraSpec = glowFactor * shimmer * specularBase * 0.5;
      // Rim glow
      float rimGlow = glowFactor * fresnel * 0.4;
      // Subtle emission
      float emission = glowFactor * 0.15;

      vec3 ringColor = baseColor * (1.0 + extraBrightness) + warmWhite * extraSpec;
      ringColor = mix(ringColor, u_highlightRingColor * 1.3, rimGlow);
      ringColor += u_highlightRingColor * emission;

      // Hard edge on tube boundary - no soft fade that creates white outline
      bool withinTube = distFromRing <= tubeRadius;

      finalColor = ringColor;
      finalAlpha = withinTube ? (0.95 * v_alpha) : 0.0;
    }

    if (finalAlpha < 0.01) discard;

    // Fog thins the ring toward whatever is behind it (fog-shaders.js).
    fragColor = vec4(finalColor, v_fogOpacity * finalAlpha);
    return;
  }

  // ============================================
  // FLAT RING + DOT VARIANTS (Light/Ultralight quality)
  // Minimal cost: flat colors, no shading calculations
  // High-contrast center for popup effect
  // ============================================

  // Center highlight radius (40% of dot for visible pop)
  float centerRadius = innerRadius * 0.4;

  // CENTER - high contrast bright spot (circle or square based on mode)
  if (baseR < centerRadius) {
    // Bright center: boost highlight color
    vec3 centerColor = min(u_highlightColor * 1.4 + vec3(0.15), vec3(1.0));
    fragColor = vec4(centerColor, v_alpha);
    return;
  }

  // DOT AREA - standard highlight color
  if (baseR < innerRadius) {
    fragColor = vec4(u_highlightColor, v_alpha);
    return;
  }

  // RING AREA - flat fill in the ring color
  if (baseR <= outerRadius) {
    fragColor = vec4(u_highlightRingColor, v_alpha * 0.95);
    return;
  }

  discard;
}
`;function mi(e,t){if(!Te(e)||e<=0)throw new RangeError("Figure-export point diameter must be a finite positive number.");if(!Te(t)||t<=0)throw new RangeError("Figure-export viewport scale must be a finite positive number.");return e*t}i(mi,"scalePointDiameterToRaster");function Rr(e){let t={modelView:new Float32Array(16),halfDir:new Float32Array(3),invCenterShade:1},r=kt(t,e.viewMatrix,e.modelMatrix,e.lightDir,e.viewportHeight,e.fov);return{modelView:t.modelView,pointScale:r}}i(Rr,"paneFrame");function jt(e){let t=e?.sizeAttenuation;if(!Te(t)||t<0||t>1)throw new RangeError("Figure-export size attenuation must be a number from 0 to 1.");if(!Te(e.pointSizeMax)||e.pointSizeMax<=0)throw new RangeError("Figure-export point size cap must be a finite positive number.");let{modelView:r,pointScale:o}=Rr(e),n={pointSize:0,pointScale:o,sizeAttenuation:t,pointSizeMax:e.pointSizeMax};return(s,a,l,u)=>(n.pointSize=u,Be(-(r[2]*s+r[6]*a+r[10]*l+r[14]),n))}i(jt,"createViewportPointDiameter");var Wt=Object.freeze(["BLEND","CULL_FACE","DEPTH_TEST","DITHER","POLYGON_OFFSET_FILL","RASTERIZER_DISCARD","SAMPLE_ALPHA_TO_COVERAGE","SAMPLE_COVERAGE","SCISSOR_TEST","STENCIL_TEST"]),qt=Symbol("forget"),Yt=new WeakMap;function Pr(e){let t=new Map,r=new Set;for(let c of Wt)Number.isInteger(e[c])&&r.add(e[c]);let o=new Map,n=i(()=>{t.clear(),o.clear()},"forget"),s=i((c,h)=>(o.has(c)||o.set(c,h()),o.get(c)),"read"),a=i((c,h)=>{let p=e[c];typeof p=="function"&&(e[c]=i(function(..._){let w=Reflect.apply(p,e,_);return h(..._),w},"shadowedSetter"))},"wrap");a("enable",c=>{r.has(c)&&t.set(c,!0)}),a("disable",c=>{r.has(c)&&t.set(c,!1)}),a("activeTexture",c=>{o.set("activeTexture",c)});let l=i((c,h)=>{let p=o.get(c);return p===void 0&&(p=h(),o.set(c,p)),p},"kept"),u=i((c,h,p,m,_)=>{c[0]=h,c[1]=p,c[2]=m,c[3]=_},"writeFour");a("viewport",(c,h,p,m)=>{u(l("viewport",()=>new Int32Array(4)),c,h,p,m)}),a("scissor",(c,h,p,m)=>{u(l("scissorBox",()=>new Int32Array(4)),c,h,p,m)}),a("colorMask",(c,h,p,m)=>{u(l("colorMask",()=>new Array(4)),!!c,!!h,!!p,!!m)}),a("clearColor",(c,h,p,m)=>{u(l("clearColor",()=>new Array(4)),Math.fround(c),Math.fround(h),Math.fround(p),Math.fround(m))});let f=i((c,h,p,m)=>{let _=l("blendFunc",()=>({srcRgb:0,dstRgb:0,srcAlpha:0,dstAlpha:0}));_.srcRgb=c,_.dstRgb=h,_.srcAlpha=p,_.dstAlpha=m},"writeBlendFunc");a("blendFunc",(c,h)=>{f(c,h,c,h)}),a("blendFuncSeparate",f);let d=i((c,h)=>{let p=l("blendEquation",()=>({rgb:0,alpha:0}));p.rgb=c,p.alpha=h},"writeBlendEquation");a("blendEquation",c=>{d(c,c)}),a("blendEquationSeparate",d),a("depthMask",c=>{o.set("depthMask",!!c)});let g=i((c,h,p,m,_,w)=>{let x=`generic${h}`,E=o.get(x);E instanceof c||(E=new c(4),o.set(x,E)),u(E,p,m,_,w)},"writeGeneric");return a("vertexAttrib4f",(c,h,p,m,_)=>{g(Float32Array,c,h,p,m,_)}),a("vertexAttribI4i",(c,h,p,m,_)=>{g(Int32Array,c,h,p,m,_)}),a("vertexAttribI4ui",(c,h,p,m,_)=>{g(Uint32Array,c,h,p,m,_)}),Object.freeze({[qt]:n,isEnabled(c){if(!r.has(c))throw new RangeError(`The WebGL state shadow does not track capability 0x${Number(c).toString(16)}.`);return t.has(c)||t.set(c,e.isEnabled(c)===!0),t.get(c)},get activeTexture(){return s("activeTexture",()=>e.getParameter(e.ACTIVE_TEXTURE))},get viewport(){return Int32Array.from(s("viewport",()=>Int32Array.from(e.getParameter(e.VIEWPORT))))},get scissorBox(){return Int32Array.from(s("scissorBox",()=>Int32Array.from(e.getParameter(e.SCISSOR_BOX))))},get colorMask(){return[...s("colorMask",()=>Array.from(e.getParameter(e.COLOR_WRITEMASK),Boolean))]},get clearColor(){return[...s("clearColor",()=>Array.from(e.getParameter(e.COLOR_CLEAR_VALUE)))]},get blendFunc(){return{...s("blendFunc",()=>({srcRgb:e.getParameter(e.BLEND_SRC_RGB),dstRgb:e.getParameter(e.BLEND_DST_RGB),srcAlpha:e.getParameter(e.BLEND_SRC_ALPHA),dstAlpha:e.getParameter(e.BLEND_DST_ALPHA)}))}},get blendEquation(){return{...s("blendEquation",()=>({rgb:e.getParameter(e.BLEND_EQUATION_RGB),alpha:e.getParameter(e.BLEND_EQUATION_ALPHA)}))}},get depthMask(){return s("depthMask",()=>e.getParameter(e.DEPTH_WRITEMASK)===!0)},genericAttribute(c){let h=o.get(`generic${c}`)??Float32Array.of(0,0,0,1);return new h.constructor(h)}})}i(Pr,"createShadow");function yi(e){let t=Ir(e);t[qt]();for(let r of Wt)Number.isInteger(e[r])&&t.isEnabled(e[r]);for(let r of["activeTexture","viewport","scissorBox","colorMask","clearColor","blendFunc","blendEquation","depthMask"])t[r]}i(yi,"primeGlState");function Ir(e){let t=Yt.get(e);return t===void 0&&(t=Pr(e),Yt.set(e,t)),t}i(Ir,"glStateOf");function Xe(e,t){return e instanceof Error?e:new Error(t)}i(Xe,"asError");function re(e,t,r){try{t()}catch(o){e.push(Xe(o,r))}}i(re,"attemptCleanup");function Oe(e,t){throw e.length===1?e[0]:new AggregateError(e,t)}i(Oe,"throwTransactionFailure");function Vt(e,t,r){let o=null;try{if(o=e.createShader(t),!o)throw new Error("Required WebGL shader allocation failed.");if(e.shaderSource(o,r),e.compileShader(o),!e.getShaderParameter(o,e.COMPILE_STATUS)){let n=e.getShaderInfoLog(o);throw new Error(`Could not compile shader:
`+n)}return o}catch(n){let s=[Xe(n,"WebGL shader creation failed with a non-Error value.")];o&&re(s,()=>e.deleteShader(o),"WebGL shader rollback failed with a non-Error value."),Oe(s,"WebGL shader creation and rollback failed.")}}i(Vt,"createShader");function Kt(e,t,r,o,n){let s=null,a=null,l=null;try{if(s=Vt(e,e.VERTEX_SHADER,t),a=Vt(e,e.FRAGMENT_SHADER,r),l=e.createProgram(),!l)throw new Error("Could not allocate the required WebGL program.");if(e.attachShader(l,s),e.attachShader(l,a),o(l),e.linkProgram(l),!e.getProgramParameter(l,e.LINK_STATUS)){let y=e.getProgramInfoLog(l);throw new Error(`${n}:
${y}`)}let u=[],f=s;s=null,re(u,()=>e.deleteShader(f),"WebGL vertex-shader cleanup failed with a non-Error value.");let d=a;if(a=null,re(u,()=>e.deleteShader(d),"WebGL fragment-shader cleanup failed with a non-Error value."),u.length>0){let y=l;l=null,re(u,()=>e.deleteProgram(y),"WebGL program rollback failed with a non-Error value."),Oe(u,"WebGL program linked but shader cleanup failed.")}let g=l;return l=null,g}catch(u){let f=[Xe(u,"WebGL program creation failed with a non-Error value.")];l&&re(f,()=>e.deleteProgram(l),"WebGL program rollback failed with a non-Error value."),a&&re(f,()=>e.deleteShader(a),"WebGL fragment-shader rollback failed with a non-Error value."),s&&re(f,()=>e.deleteShader(s),"WebGL vertex-shader rollback failed with a non-Error value."),Oe(f,"WebGL program creation and rollback failed.")}}i(Kt,"createLinkedProgram");function Cr(e,t){t!==null&&(e.getParameter(e.CURRENT_PROGRAM)===t&&e.useProgram(null),e.deleteProgram(t))}i(Cr,"deleteProgramReleasingUse");var Zt=new WeakSet;function Nr(e,t){t!=null&&(e.deleteTexture(t),Zt.add(t))}i(Nr,"deleteTextureTracked");function bi(e){return e!==null&&Zt.has(e)?null:e}i(bi,"restorableTexture");function Ei(e,t,r){return typeof r?.delete=="function"&&r.gl===e?r.deleted!==!0:typeof e[t]=="function"?e[t](r):!0}i(Ei,"isGlObjectAlive");function Si(e,t,r){typeof r?.delete=="function"&&r.gl===e?r.delete():t==="deleteProgram"?Cr(e,r):t==="deleteTexture"?Nr(e,r):e[t](r)}i(Si,"deleteGlObject");function Ai(e,t,r){return Kt(e,t,r,()=>{},"Could not link program")}i(Ai,"createProgram");function Li(e,t,r,o,n=void 0){let s=n??e.INTERLEAVED_ATTRIBS;return Kt(e,t,r,a=>e.transformFeedbackVaryings(a,o,s),"Could not link transform feedback program")}i(Li,"createTransformFeedbackProgram");function Ti(e,t){let r=new Map,o=[],n=i((l,u)=>{let f=`${l}:${u}`,d=r.get(f);if(d!==void 0)return d;if(d=e.createShader(l),!d)throw new Error("Required WebGL shader allocation failed.");return r.set(f,d),e.shaderSource(d,u),e.compileShader(d),d},"shaderOf"),s=i((l,u)=>{for(let[f,d,g]of[[e.VERTEX_SHADER,l.vs,"vertex"],[e.FRAGMENT_SHADER,l.fs,"fragment"]]){let y=r.get(`${f}:${d}`);if(!e.getShaderParameter(y,e.COMPILE_STATUS))return`Could not compile the ${l.label} ${g} shader:
${e.getShaderInfoLog(y)}`}return`Could not link the ${l.label} program:
${e.getProgramInfoLog(u)}`},"diagnose");try{for(let l of t){let u=n(e.VERTEX_SHADER,l.vs),f=n(e.FRAGMENT_SHADER,l.fs),d=e.createProgram();if(!d)throw new Error("Could not allocate the required WebGL program.");o.push(d),e.attachShader(d,u),e.attachShader(d,f),l.varyings&&e.transformFeedbackVaryings(d,l.varyings,l.bufferMode??e.INTERLEAVED_ATTRIBS),e.linkProgram(d)}t.forEach((l,u)=>{if(!e.getProgramParameter(o[u],e.LINK_STATUS))throw new Error(s(l,o[u]))})}catch(l){let u=[Xe(l,"WebGL program batch failed with a non-Error value.")];for(let f of o)re(u,()=>e.deleteProgram(f),"WebGL program rollback failed with a non-Error value.");for(let f of r.values())re(u,()=>e.deleteShader(f),"WebGL shader rollback failed with a non-Error value.");Oe(u,"WebGL program batch creation and rollback failed.")}let a=[];for(let l of r.values())re(a,()=>e.deleteShader(l),"WebGL shader cleanup failed with a non-Error value.");if(a.length>0){for(let l of o)re(a,()=>e.deleteProgram(l),"WebGL program rollback failed with a non-Error value.");Oe(a,"WebGL programs linked but shader cleanup failed.")}return o}i(Ti,"createProgramBatch");function Ri(e){e.enable(e.BLEND),e.blendEquation(e.FUNC_ADD),e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA)}i(Ri,"configureStraightAlphaBlending");function Pi(e,t){return e.clientWaitSync(t,e.SYNC_FLUSH_COMMANDS_BIT,0)!==e.TIMEOUT_EXPIRED}i(Pi,"fenceHasPassed");var Xt=16777216;function Ii(e,t,r){let o=0;for(let n=0;n<r;n+=Xt)e.drawArrays(e.POINTS,t+n,Math.min(Xt,r-n)),o++;return o}i(Ii,"drawPointsInSegments");function Ci(e,t,r){if(!r)throw new TypeError("A vertex attribute is released onto a buffer the vertex array may keep, never onto none.");e.bindBuffer(e.ARRAY_BUFFER,r),e.vertexAttribPointer(t,1,e.UNSIGNED_BYTE,!1,0,0),e.disableVertexAttribArray(t),e.bindBuffer(e.ARRAY_BUFFER,null)}i(Ci,"releaseVertexAttribute");var Or=typeof ResizeObserverEntry=="function"&&"devicePixelContentBoxSize"in ResizeObserverEntry.prototype;function dt(e,t){let r=e.getBoundingClientRect();return{width:Math.max(0,Math.round(r.right*t)-Math.round(r.left*t)),height:Math.max(0,Math.round(r.bottom*t)-Math.round(r.top*t))}}i(dt,"snappedDevicePixelSize");function Ni(e,t=null){let r=window.devicePixelRatio||1,o=e.clientWidth,n=e.clientHeight,s=dt(e,r),a=s.width,l=s.height,u=Object.freeze({get cssHeight(){return n},get cssWidth(){return o},get height(){return l},get width(){return a}}),f=null,d=null,g=new Set,y=!0,c=i(()=>{r=window.devicePixelRatio||1;let w=dt(e,r);a=w.width,l=w.height,t?.()},"updateDimensions"),h=i(w=>{if(!y)return;let x=w[0];r=window.devicePixelRatio||1,o=x.contentRect.width,n=x.contentRect.height;let E=dt(e,r);a=E.width,l=E.height,t?.()},"handleResize"),p=i(w=>{w.mediaQuery.removeEventListener("change",w.handler),g.delete(w)},"retireDprRegistration"),m=i(()=>{if(!y)return;let w=window.devicePixelRatio||1,x={handler:null,mediaQuery:window.matchMedia(`(resolution: ${w}dppx)`)};x.handler=()=>{!y||d!==x||(c(),m())},g.add(x);try{x.mediaQuery.addEventListener("change",x.handler)}catch(E){try{p(x)}catch(B){throw new AggregateError([E,B],"Canvas DPR-listener setup and rollback both failed.")}throw E}d=x;for(let E of g)if(E!==x)try{p(E)}catch{}},"armDprMonitor"),_=i(()=>{y=!1,d=null;let w=[];if(f!==null)try{f.disconnect(),f=null}catch(x){w.push(x)}for(let x of g)try{p(x)}catch(E){w.push(E)}if(w.length>0)throw new AggregateError(w,`Canvas resize subscription retains ${w.length} pending cleanup failure(s).`)},"disconnectResizeSources");try{f=new ResizeObserver(h),f.observe(e,Or?{box:"device-pixel-content-box"}:void 0),m()}catch(w){let x=[];try{_()}catch(E){x.push(E)}throw x.length>0?new AggregateError([w,...x],"Canvas resize-observer construction and rollback both failed."):w}return{getSize(){return(e.width!==a||e.height!==l)&&(e.width=a,e.height=l),u},disconnect(){_()}}}i(Ni,"createCanvasResizeObserver");var Qt=`
// A cell's layer, by its color's alpha byte (rendering/alpha-visibility.js).
const int BENEATH_LAYER = ${ee};
const int UNREAD_LAYER = ${F};

int cellLayerOf(vec4 color) {
  return int(color.a * 255.0 + 0.5);
}
`,Di=`
// The colors of the lower layers, made from the view's background
// (rendering/read-cell-layer.js, cellLayerColors): the grey of the cells with
// no value and the fade of the cells not read. Their own RGB bytes are not
// drawn.
uniform vec3 u_zeroColor;
uniform vec3 u_unreadColor;

vec3 layerColorOf(int layer, vec3 rgb) {
  return layer == BENEATH_LAYER ? u_zeroColor : (layer == UNREAD_LAYER ? u_unreadColor : rgb);
}
`;var Mr=.85,pt=8,Me=Object.freeze({colors:0,values:1}),Fr=i(e=>Number.isInteger(e)?e.toFixed(1):String(e),"glslFloat"),Jt=`
const int INK_MIX_COLORS = ${Me.colors};
const int INK_MIX_VALUES = ${Me.values};

vec3 linearOf(vec3 displayRgb) {
  return mix(displayRgb / 12.92, pow((displayRgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, displayRgb));
}

vec3 displayOf(vec3 linearRgb) {
  vec3 c = clamp(linearRgb, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`,Ui=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA8; the alpha byte names the layer

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${ve}
${Ce}
// Alpha in source order, one R8 texel a point (rendering/linear-texture.js),
// and the store order's slot map, as the point programs read them.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
uniform int u_slotBase;
// Which layer this pass draws, as the point programs: 0 every one; 1 the
// cells beneath; 2 the coloured cells; 3 the cells not read.
uniform int u_drawPass;
// The ink one drawn point of this pass deposits per pixel it covers: the
// cells it stands for over its sprite's area multiplier.
uniform float u_inkWeight;
// What a coloured cell adds to the colour sum (INK_MIXES): its colour, or
// its position on the colour map, one R32F texel a cell in source order (a
// linear texture, as the alpha), read only for that mix.
uniform int u_inkMix;
uniform highp sampler2DArray u_valueTex;
uniform ivec2 u_valueLayout;
${Ne}
${Ae}
${Qt}
${Jt}

flat out vec3 v_sample;
flat out float v_deposit;
// 0 a coloured cell, 1 beneath, 2 not read.
flat out float v_layer;
// The sprite's radius in pixels; 0 for a sprite drawn as one whole pixel.
flat out float v_radiusPx;

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;
  float eyeDepth = -eyePos.z;

  // Whether the cell is shown (its transparency, 0 or 1); without the
  // texture every cell is. Its color's alpha byte is its layer, never its
  // visibility (rendering/alpha-visibility.js).
  float visible = 1.0;
  bool byValue = u_inkMix == INK_MIX_VALUES;
  int origIdx = 0;
  if (u_useAlphaTex || byValue) {
    int slot = u_slotBase + gl_VertexID;
    origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
  }
  if (u_useAlphaTex) visible = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;

  float size = pointSpriteSize(eyeDepth);
  // A disc under one pixel's area is drawn as the one pixel its centre falls
  // in, carrying its true area: the rasterizer gives no sprite less than a
  // pixel, so without this a level of detail whose sprites shrink below a
  // pixel would deposit more than its cells stand for.
  float area = 0.25 * 3.14159265 * size * size;
  bool whole = area < 1.0;
  gl_PointSize = whole ? 1.0 : size;

  int layer = cellLayerOf(a_color);
  bool coloured = layer != BENEATH_LAYER && layer != UNREAD_LAYER;
  if (visible < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != BENEATH_LAYER) || (u_drawPass == 2 && !coloured)
    || (u_drawPass == 3 && layer != UNREAD_LAYER)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_deposit = u_inkWeight * fogOpacity(fogTransmittance(length(eyePos.xyz))) * (whole ? area : 1.0);
  v_layer = coloured ? 0.0 : (layer == BENEATH_LAYER ? 1.0 : 2.0);
  v_sample = byValue
    ? vec3(clamp(texelFetch(u_valueTex, linearTexel(origIdx, u_valueLayout), 0).r, 0.0, 1.0), 0.0, 0.0)
    : linearOf(a_color.rgb);
  v_radiusPx = whole ? 0.0 : 0.5 * size;
}
`,ji=`#version 300 es
precision highp float;

flat in vec3 v_sample;
flat in float v_deposit;
flat in float v_layer;
flat in float v_radiusPx;

layout(location = 0) out vec4 o_coloured;
layout(location = 1) out vec4 o_lower;
${be}
void main() {
  float coverage = 1.0;
  if (v_radiusPx > 0.0) {
    vec2 coord = gl_PointCoord * 2.0 - 1.0;
    coverage = discCoverage(dot(coord, coord), v_radiusPx);
  }
  float w = v_deposit * coverage;
  o_coloured = v_layer == 0.0 ? vec4(v_sample * w, w) : vec4(0.0);
  o_lower = v_layer == 1.0 ? vec4(w, 0.0, 0.0, 0.0) : (v_layer == 2.0 ? vec4(0.0, w, 0.0, 0.0) : vec4(0.0));
}
`,Yi=`#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
uniform ivec4 u_region;
uniform float u_readShare;

out vec4 o_block;

void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * ${pt};
  float total = 0.0;
  float texels = 0.0;
  for (int y = 0; y < ${pt}; y++) {
    for (int x = 0; x < ${pt}; x++) {
      ivec2 local = first + ivec2(x, y);
      if (any(greaterThanEqual(local, u_region.zw))) continue;
      ivec2 at = u_region.xy + local;
      vec2 lower = texelFetch(u_lower, at, 0).rg;
      total += (texelFetch(u_coloured, at, 0).a + lower.r) * u_readShare + lower.g;
      texels += 1.0;
    }
  }
  o_block = total > 0.0 ? vec4(total, total * log(total / texels), 0.0, 0.0) : vec4(0.0);
}
`,Wi=`#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
// 1×1: (Σ S, Σ S ln(S/n)) over the pane's blocks.
uniform sampler2D u_typical;
// The ink's strength, 1 for the typical cell at TYPICAL_INK.
uniform float u_strength;
// The colors of the lower layers over the frame's background
// (rendering/read-cell-layer.js), as the point looks draw them.
uniform vec3 u_zeroColor;
uniform vec3 u_unreadColor;
// When no field colors the cells, their ink is u_neutralInk.
uniform bool u_neutral;
uniform vec3 u_neutralInk;
// The mix the cells were summed in (INK_MIXES), and for the mix of values
// the colour map's stops, left to right, one RGBA32F texel each (display
// values), between which it is linear as the map's own sampler is
// (data/palettes.js).
uniform int u_inkMix;
uniform sampler2D u_colorMap;
${Jt}

vec3 colorMapAt(float t) {
  int last = textureSize(u_colorMap, 0).x - 1;
  float x = clamp(t, 0.0, 1.0) * float(last);
  int below = min(int(floor(x)), last);
  int above = min(below + 1, last);
  vec3 low = texelFetch(u_colorMap, ivec2(below, 0), 0).rgb;
  vec3 high = texelFetch(u_colorMap, ivec2(above, 0), 0).rgb;
  return low + (high - low) * (x - float(below));
}

out vec4 fragColor;

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 coloured = texelFetch(u_coloured, at, 0);
  vec2 lower = texelFetch(u_lower, at, 0).rg;
  vec2 typical = texelFetch(u_typical, ivec2(0), 0).rg;
  // -ln(1 - TYPICAL_INK) / W_typ; a pane with no ink has no density to read.
  float k = typical.r > 0.0
    ? u_strength * ${Fr(-Math.log(1-Mr))} / exp(typical.g / typical.r)
    : 0.0;
  float unread = 1.0 - exp(-k * lower.g);
  float beneath = 1.0 - exp(-k * lower.r);
  float ink = 1.0 - exp(-k * coloured.a);
  vec3 mean = coloured.a > 0.0 ? coloured.rgb / coloured.a : vec3(0.0);
  vec3 colour = u_neutral ? u_neutralInk : (u_inkMix == INK_MIX_VALUES ? colorMapAt(mean.r) : displayOf(mean));
  vec3 premultiplied = u_unreadColor * unread;
  float alpha = unread;
  premultiplied = u_zeroColor * beneath + premultiplied * (1.0 - beneath);
  alpha = beneath + alpha * (1.0 - beneath);
  premultiplied = colour * ink + premultiplied * (1.0 - ink);
  alpha = ink + alpha * (1.0 - ink);
  fragColor = vec4(premultiplied, alpha);
}
`;var Dr=Object.freeze({field:"categorical"}),zr=Object.freeze({field:"none"}),er=new WeakSet;function Ki(e){if(e===null||typeof e!="object")throw new TypeError('An ink coloring is {field: "none" | "categorical" | "continuous", ...}.');if(er.has(e))return e;let{field:t}=e;if(t==="none")return zr;if(t==="categorical")return Dr;if(t!=="continuous")throw new RangeError(`An ink coloring's field is "none", "categorical" or "continuous", not ${String(t)}.`);let{cells:r,colorMap:o,readValues:n}=e;if(!Number.isSafeInteger(r)||r<0)throw new RangeError(`A continuous ink coloring names the cells it describes, a whole number, not ${String(r)}.`);if(typeof n!="function")throw new TypeError("A continuous ink coloring reads its cells' positions on the colour map through readValues().");if(!Array.isArray(o)||o.length<2)throw new TypeError("A continuous ink coloring's colour map is two stops or more.");let s=o.map((l,u)=>{if(l===null||typeof l!="object"||l.length!==3)throw new TypeError(`Colour map stop ${u} is three channels from 0 to 1.`);let f=Array.from(l);if(!f.every(d=>d>=0&&d<=1))throw new RangeError(`Colour map stop ${u} has a channel outside 0 to 1.`);return Object.freeze(f)}),a=Object.freeze({field:"continuous",cells:r,colorMap:Object.freeze(s),readValues:n});return er.add(a),a}i(Ki,"requireInkColoring");function Zi(e,t,r){return e.field==="continuous"&&e.cells===r?t:"colors"}i(Zi,"inkMixOf");function Qi(e){if(typeof e!="string"||!Object.hasOwn(Me,e))throw new RangeError(`The ink mixes ${Object.keys(Me).map(t=>`"${t}"`).join(" or ")}, not ${String(e)}.`);return e}i(Qi,"requireInkMix");function Ji(e){if(typeof e!="number"||!(Number.isFinite(e)&&e>0))throw new RangeError(`The ink's strength is a finite number above 0, not ${String(e)}.`);return e}i(Ji,"requireInkStrength");var ea="values",ta=1;var Hr=Object.freeze(ht.map(e=>Math.round(e*255))),$r=`rgb(${Hr.join(", ")})`;function Gr({pageName:e,cellCount:t}){if(!Number.isSafeInteger(t)||t<=0)return null;let r=String(e??"").trim(),o=C(t,"cell");return{label:r===""?`Highlighted (${o})`:`Highlighted: ${r} (${o})`,color:$r}}i(Gr,"highlightLegendEntry");function la({selection:e,views:t}){let r=Gr({pageName:e.pageName,cellCount:e.totalCount});if(r===null)return null;let o=t.map(n=>Dt({highlightArray:e.highlightArray,transparency:n.data?.transparency??null,lodMembership:n.scientificState.lodMembership??null})>0);return o.some(Boolean)?{entry:r,panels:o}:null}i(la,"figureHighlightLegend");function ga({positions:e,dimension:t,colors:r,colorAlpha:o,transparency:n=null,renderState:s,plotRect:a,pointDiameterViewportPx:l,lodMembership:u=null,drawOrder:f=null,crop:d=null,sortByDepth:g=!1,depthBins:y=256,pointLayers:c=null,onPoint:h}){let p=St(o,"Figure-export projected colors")==="opacity",m=p?null:at(c,"Figure-export projected point layers"),_=m===null?null:m.unreadColor.map(S=>Math.round(S*255)),w=m===null?null:m.zeroColor.map(S=>Math.round(S*255));if(!(typeof l=="number"&&Number.isFinite(l)&&l>0))throw new RangeError("Figure-export point diameter must be a finite positive number.");let x=l*(m===null?1:m.readScale),E=i(S=>m!==null&&r[S*4+3]===F,"isUnread"),B=i(S=>w!==null&&r[S*4+3]===ee,"isZero");if(!e||!r||!s?.mvpMatrix)return{drawn:0,skipped:0};let H=i(S=>n?n[S]??1:p?r[S*4+3]/255:1,"opacityOf"),oe=Se(e,t,"Figure-export projected positions",{allowEmpty:!0}),$=Math.min(oe,Math.floor(r.length/4));je(u,{pointCount:oe}),it(f,{pointCount:oe});let M=Ct(u,f,p?null:r,m?.readEveryLevel===!0),q=M?.length??$,V=s.mvpMatrix,{source:G,viewportToPlot:_e}=Nt({renderState:s,plotRect:a,crop:d}),Q=_e(G.x,G.y),R=Q.x,J=Q.y,se=a.width/G.width,ce=a.height/G.height,D=new Float64Array(3),Le=jt(s),ue=i((S,v,T,b)=>Le(S,v,T,b)*se*.5,"radiusAt"),L=0,O=$-q,N=[0,0],U=[0,0,0],de=i(S=>{let v=H(S),T=Number.isFinite(v)?v:1;if(T<0?T=0:T>1&&(T=1),T<k)return 0;let b=S*t,j=e[b],X=t>1?e[b+1]:0,K=t>2?e[b+2]:0;return ye(V,G,j,X,K,D)?(N[0]=R+D[0]*se,N[1]=J+D[1]*ce,U[0]=j,U[1]=X,U[2]=K,T):0},"project");if(g){let S=0;if(m!==null)for(let A=0;A<q;A++){let P=M===null?A:M[A];if(!E(P))break;let ne=de(P);ne!==0&&(h(N[0],N[1],_[0],_[1],_[2],ne,ue(U[0],U[1],U[2],l),P),S++)}let v=y|0;v<16?v=16:v>1024&&(v=1024);let T=new Uint32Array(v),b=0;for(let A=0;A<q;A++){let P=M===null?A:M[A];if(E(P))continue;let ne=H(P),I=Number.isFinite(ne)?ne:1;if(I<0?I=0:I>1&&(I=1),I<k)continue;let ie=P*t,pe=e[ie],Fe=t>1?e[ie+1]:0,De=t>2?e[ie+2]:0;if(!ye(V,G,pe,Fe,De,D))continue;let Z=(D[2]+1)*.5*v|0;Z<0?Z=0:Z>=v&&(Z=v-1),T[Z]++,b++}if(b===0)return{drawn:S,skipped:$-S};let j=new Uint32Array(v),X=0;for(let A=0;A<v;A++)j[A]=X,X+=T[A],T[A]=0;let K=new Float32Array(b),fe=new Float32Array(b),Y=new Uint8Array(b*4),W=new Float32Array(b),he=new Float32Array(b),we=new Uint32Array(b);for(let A=0;A<q;A++){let P=M===null?A:M[A];if(E(P))continue;let ne=H(P),I=Number.isFinite(ne)?ne:1;if(I<0?I=0:I>1&&(I=1),I<k)continue;let ie=P*t,pe=e[ie],Fe=t>1?e[ie+1]:0,De=t>2?e[ie+2]:0;if(!ye(V,G,pe,Fe,De,D))continue;let Z=(D[2]+1)*.5*v|0;Z<0?Z=0:Z>=v&&(Z=v-1);let xe=j[Z]+T[Z]++;K[xe]=R+D[0]*se,fe[xe]=J+D[1]*ce;let ze=P*4,He=xe*4,Ke=B(P);Y[He]=Ke?w[0]:r[ze],Y[He+1]=Ke?w[1]:r[ze+1],Y[He+2]=Ke?w[2]:r[ze+2],Y[He+3]=r[ze+3],W[xe]=I,he[xe]=ue(pe,Fe,De,x),we[xe]=P}for(let A=v-1;A>=0;A--){let P=j[A],ne=P+T[A];for(let I=P;I<ne;I++){let ie=W[I];if(ie<k)continue;let pe=I*4;h(K[I],fe[I],Y[pe],Y[pe+1],Y[pe+2],ie,he[I],we[I]),L++}}return L+=S,O=Math.max(0,$-L),{drawn:L,skipped:O}}for(let S=0;S<q;S++){let v=M===null?S:M[S],T=H(v),b=Number.isFinite(T)?T:1;if(b<0?b=0:b>1&&(b=1),b<k){O++;continue}let j=v*t,X=e[j],K=t>1?e[j+1]:0,fe=t>2?e[j+2]:0;if(!ye(V,G,X,K,fe,D)){O++;continue}let Y=R+D[0]*se,W=J+D[1]*ce,he=v*4;E(v)?h(Y,W,_[0],_[1],_[2],b,ue(X,K,fe,l),v):B(v)?h(Y,W,w[0],w[1],w[2],b,ue(X,K,fe,x),v):h(Y,W,r[he],r[he+1],r[he+2],b,ue(X,K,fe,x),v),L++}return{drawn:L,skipped:O}}i(ga,"forEachProjectedPoint");export{yi as a,Ir as b,Ce as c,vr as d,Ln as e,Tn as f,Ne as g,Cn as h,Nn as i,On as j,Mn as k,Fn as l,Dn as m,qo as n,Vo as o,Ot as p,Xo as q,Mt as r,Ko as s,Ae as t,kn as u,Bn as v,Cr as w,Nr as x,bi as y,Ei as z,Si as A,Ai as B,Li as C,Ti as D,Ri as E,Pi as F,Xt as G,Ii as H,Ci as I,Ni as J,Ie as K,ee as L,F as M,St as N,Je as O,k as P,oo as Q,ur as R,Re as S,kr as T,Br as U,Ur as V,wt as W,Et as X,or as Y,nr as Z,Vr as _,ir as $,Xr as aa,Kr as ba,Zr as ca,vt as da,Pe as ea,Qr as fa,Jr as ga,ke as ha,fr as ia,co as ja,ve as ka,Xn as la,$t as ma,Kn as na,Zn as oa,Qn as pa,Jn as qa,ei as ra,ti as sa,ri as ta,oi as ua,ni as va,kt as wa,ii as xa,ht as ya,Tr as za,ai as Aa,li as Ba,si as Ca,ci as Da,ui as Ea,Qt as Fa,Di as Ga,ao as Ha,mo as Ia,Ue as Ja,nt as Ka,bo as La,Eo as Ma,So as Na,Ao as Oa,Lo as Pa,pt as Qa,Me as Ra,Ui as Sa,ji as Ta,Yi as Ua,Wi as Va,Dr as Wa,zr as Xa,Ki as Ya,Zi as Za,Qi as _a,Ji as $a,ea as ab,ta as bb,Se as cb,tn as db,rn as eb,on as fb,nn as gb,an as hb,ln as ib,sn as jb,je as kb,Oo as lb,Mo as mb,it as nb,Ct as ob,at as pb,Fo as qb,Ye as rb,Go as sb,ko as tb,Nt as ub,ye as vb,Bo as wb,Uo as xb,jo as yb,pn as zb,gn as Ab,Dt as Bb,vn as Cb,bn as Db,En as Eb,Hr as Fb,Gr as Gb,la as Hb,mi as Ib,jt as Jb,ga as Kb};
