import{b as Ue,d as je}from"./chunk.6WYIDSD3.js";import{a as re}from"./chunk.BNK67YQO.js";import{c as pe}from"./chunk.TRS73IUK.js";import{w as T}from"./chunk.B75NT75Q.js";import{a}from"./chunk.BLB2Q6XA.js";var oe=Object.freeze(["full","sculpted","light","ultralight","ink"]),or="full",ir=Object.freeze({full:Object.freeze({fog:!0,fogAlpha:!0,sphere:!0,ink:!1}),sculpted:Object.freeze({fog:!0,fogAlpha:!1,sphere:!0,ink:!1}),light:Object.freeze({fog:!1,fogAlpha:!1,sphere:!1,ink:!1}),ultralight:Object.freeze({fog:!1,fogAlpha:!1,sphere:!1,ink:!1}),ink:Object.freeze({fog:!0,fogAlpha:!0,sphere:!1,ink:!0})}),St=`${oe.slice(0,-1).map(e=>`"${e}"`).join(", ")}, or "${oe.at(-1)}"`;function nr(e){return oe.includes(e)}a(nr,"isShaderQuality");function Be(){return St}a(Be,"describeShaderQualities");var Ae=new Set([1,2,3]),qe=new Set(oe),We=Object.freeze(["pointSize","sizeAttenuation","viewportHeight","viewportWidth","fov","lightingStrength","fogDensity","cameraDistance","pointSizeMax"]),Ye=Object.freeze([Object.freeze(["mvpMatrix",16]),Object.freeze(["viewMatrix",16]),Object.freeze(["modelMatrix",16]),Object.freeze(["projectionMatrix",16]),Object.freeze(["fogColor",3]),Object.freeze(["lightDir",3]),Object.freeze(["cameraPosition",3])]);function Xe(e,t="Renderer dimensionLevel"){if(!Number.isInteger(e)||!Ae.has(e))throw new RangeError(`${t} is required and must be exactly 1, 2, or 3; received ${String(e)}.`);return e}a(Xe,"requireDimensionLevel");function Et(e,t="Renderer viewId"){if(typeof e!="string"||e.length===0)throw new TypeError(`${t} must be a non-empty string.`);return e}a(Et,"requireViewId");function Lt(e,t="Renderer quality"){if(!qe.has(e))throw new RangeError(`${t} must be exactly ${Be()}; received ${String(e)}.`);return e}a(Lt,"requireShaderQuality");function ur(e,t){if(!Number.isFinite(e))throw new TypeError(`${t} must be a finite number; received ${String(e)}.`);return e}a(ur,"requireFiniteNumber");function Tt(e,t,r){if(!Array.isArray(e)&&!ArrayBuffer.isView(e)||e.length!==t)throw new TypeError(`${r} must contain exactly ${t} numeric values.`);for(let o=0;o<t;o++)if(!Number.isFinite(e[o]))throw new TypeError(`${r}[${o}] must be a finite number; received ${String(e[o])}.`);return e}a(Tt,"requireNumericVector");function N(e){return e===null?"HighPerfRenderer render":`HighPerfRenderer snapshot "${e}"`}a(N,"getRenderContractOwner");function At(e,t){if(!Array.isArray(e)&&!ArrayBuffer.isView(e)||e.length!==t)return!1;for(let r=0;r<t;r++)if(!Number.isFinite(e[r]))return!1;return!0}a(At,"hasExactFiniteVector");function fr(e,t=null){if(e===null||typeof e!="object"||Array.isArray(e))throw new TypeError(`${N(t)} parameters must be an object.`);for(let r=0;r<Ye.length;r++){let o=Ye[r];At(e[o[0]],o[1])||Tt(e[o[0]],o[1],`${N(t)} ${o[0]}`)}for(let r=0;r<We.length;r++){let o=We[r],i=e[o];if(!Number.isFinite(i))throw new TypeError(`${N(t)} ${o} must be a finite number; received ${String(i)}.`)}if(!Number.isInteger(e.forceLOD)||e.forceLOD<-1)throw new RangeError(`${N(t)} forceLOD must be an integer greater than or equal to -1.`);if(typeof e.autoFog!="boolean")throw new TypeError(`${N(t)} autoFog must be a boolean.`);if(typeof e.useAlphaTexture!="boolean")throw new TypeError(`${N(t)} useAlphaTexture must be a boolean.`);if(e.multisampled!==void 0&&typeof e.multisampled!="boolean")throw new TypeError(`${N(t)} multisampled must be a boolean when given.`);return qe.has(e.quality)||Lt(e.quality,`${N(t)} quality`),(typeof e.viewId!="string"||e.viewId.length===0)&&Et(e.viewId,`${N(t)} viewId`),Ae.has(e.dimensionLevel)||Xe(e.dimensionLevel,`${N(t)} dimensionLevel`),e}a(fr,"requireRenderContract");function hr(e,t,r,o,i,s){let l=Xe(r,`${s} dimensionLevel`);if(!(t instanceof Float32Array)||t.length!==e*l)throw new TypeError(`${s} positions must be a Float32Array with exactly ${T(e*l,"value")} (${l} per point).`);if(!(o instanceof Uint8Array)||o.length!==e*4)throw new TypeError(`${s} colors must be an RGBA Uint8Array with exactly ${T(e*4,"byte")}.`);if(i!==null&&(!(i instanceof Uint8Array)||i.length!==e))throw new TypeError(`${s} alpha values must be null or a Uint8Array with exactly ${T(e,"entry","entries")}.`);return{alphas:i,colors:o,positions:t}}a(hr,"requireSnapshotPointData");function dr(e,t,r){if(!(t instanceof Uint8Array)||t.length!==e*4)throw new TypeError(`${r} colors must be an RGBA Uint8Array with exactly ${T(e*4,"byte")}.`);return t}a(dr,"requireSnapshotColors");var Ve=255;function ge(e){return Number.isFinite(e)?T(e,"cell"):`${String(e)} (not a count of cells)`}a(ge,"cellsOf");function ie(e,{pointCount:t,dimensionLevel:r=null,requireIndices:o=!1,owner:i}){if(e===null)return null;if(e===void 0||typeof e!="object"||Array.isArray(e)||!Object.isFrozen(e))throw new TypeError(`${i} must be null or one frozen level-of-detail membership.`);let{admissionLevels:s,count:l,generationToken:n,indices:u,lodLevel:c}=e;if(!Number.isSafeInteger(e.pointCount)||e.pointCount!==t||!Ae.has(e.dimensionLevel)||r!==null&&e.dimensionLevel!==r)throw new RangeError(`${i} describes ${ge(e.pointCount)} in ${String(e.dimensionLevel)}D, not the view's ${ge(t)}${r===null?"":` in ${r}D`}.`);if(!Number.isInteger(c)||c<0||c>=Ve||!Number.isSafeInteger(l)||l<0||l>t)throw new RangeError(`${i} must name a reduced level below ${Ve} drawing at most ${ge(t)}.`);if(n===null||typeof n!="object"||!Object.isFrozen(n))throw new TypeError(`${i} generationToken must be one frozen object.`);if(s!==null&&(!(s instanceof Uint8Array)||s.length!==t))throw new TypeError(`${i} admissionLevels must be null or one byte a cell.`);if(u!==null&&(!(u instanceof Uint32Array)||u.length!==l)||o&&u===null)throw new TypeError(`${i} indices must be ${o?"":"null or "}the level's ${ge(l)} as a Uint32Array.`);return e}a(ie,"requireLodMembership");function pr(e,t){if(e===null)return!0;let r=e.admissionLevels;return r===null?t<e.count:r[t]<=e.lodLevel}a(pr,"lodMembershipAdmits");function gr(e,t,r){if(!(t instanceof Uint8Array)||t.length!==e)throw new TypeError(`${r} alpha values must be a Uint8Array with exactly ${T(e,"entry","entries")}.`);return t}a(gr,"requireSnapshotAlphas");var Ke=3,F=254,A=253;function yr(e,t){if(e!=="layer"&&e!=="opacity")throw new TypeError(`${t} must say what its colors' alpha byte is: 'layer' or 'opacity', not ${String(e)}.`);return e}a(yr,"requireColorAlphaMeaning");var Rt=new Uint8Array(Uint32Array.of(1).buffer)[0]===1,Pt=Object.freeze({layered:!1,unread:0});function Re(e){let t=!1,r=0;if(e.byteOffset%4===0){let o=new Uint32Array(e.buffer,e.byteOffset,e.length>>>2),i=Rt?24:0;for(let s=0;s<o.length;s++){let l=o[s]>>>i&255;l!==255&&(t=!0,l===A&&r++)}}else for(let o=3;o<e.length;o+=4)e[o]!==255&&(t=!0,e[o]===A&&r++);return t?Object.freeze({layered:t,unread:r}):Pt}a(Re,"colorLayersOf");var Pe=Math.fround((Ke-.5)/255);function vr(e,t,r){if(!(e instanceof Uint8Array)||e.length!==t)throw new TypeError(`${r} must be a Uint8Array with exactly ${T(t,"entry","entries")}.`);let o=Ct(e);if(o>=0)throw new RangeError(`${r} entry ${o} must be exactly 0 or 1.`);return e}a(vr,"requirePointTransparency");function It(e,t,r){for(let o=t;o<r;o++)if((e[o]&4278124286)!==0)return o;return-1}a(It,"firstNonBinaryWord");function Ct(e){let t=e.length,r=Math.min(t,4-(e.byteOffset&3)&3);for(let i=0;i<r;i++)if(e[i]>1)return i;let o=t-r>>>2;if(o>0){let i=new Uint32Array(e.buffer,e.byteOffset+r,o),s=It(i,0,o);if(s>=0){let l=r+s*4;for(;e[l]<=1;)l++;return l}}for(let i=r+o*4;i<t;i++)if(e[i]>1)return i;return-1}a(Ct,"firstNonBinaryByte");function Sr(e){if(e.byteOffset%4!==0||e.length%4!==0)throw new TypeError("Neutral gray fill requires a word-aligned RGBA8 array.");let t=new Uint32Array(Uint8Array.of(211,211,211,255).buffer)[0];return new Uint32Array(e.buffer,e.byteOffset,e.length>>>2).fill(t),e}a(Sr,"fillNeutralGray");function _e(e,t){return e/Math.max(2*Math.tan(t*.5),1e-6)*.01}a(_e,"pointScaleFor");function Nt(e){let t=e.getParameter(e.ALIASED_POINT_SIZE_RANGE),r=Array.isArray(t)||ArrayBuffer.isView(t)?Number(t[1]):Number.NaN;return Number.isFinite(r)&&r>0?r:null}a(Nt,"gpuPointSizeMax");function Tr(e){let t=Nt(e);return t===null?160:Math.min(160,t)}a(Tr,"pointSpriteCap");function me(e,{pointSize:t,pointScale:r,sizeAttenuation:o,pointSizeMax:i}){let s=t*r/Math.max(e,.001),l=t*(1-o)+s*o;return Math.min(Math.max(l,.5),i)}a(me,"pointSpriteSize");var X=`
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
`,K=`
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
`;var Qe=3;function P(e,t,{positive:r=!1}={}){if(!Number.isFinite(e)||r&&e<=0)throw new RangeError(`${t} must be a ${r?"positive ":""}finite number.`);return e}a(P,"requireFinite");function Ot(e){if(e===null||typeof e!="object"||Array.isArray(e)||Object.getPrototypeOf(e)!==Object.prototype)throw new TypeError("Picking input must be one plain object.");let{dimension:t,lodMembership:r=null,positions:o,spatialIndex:i=null,transparency:s,mvpMatrix:l,cursor:n,pane:u,pointSize:c,sizeAttenuation:f,fov:d,pointSizeMax:g,pointLayers:p=null}=e;if(t!==1&&t!==2&&t!==3)throw new RangeError("Picking dimension must be exactly 1, 2, or 3.");if(!(o instanceof Float32Array)||o.length%t!==0)throw new TypeError("Picking positions must contain exactly dimension Float32 values per point.");let h=o.length/t;if(!(s instanceof Uint8Array)||s.length!==h)throw new TypeError("Picking transparency must be a Uint8Array matching the point count.");if(!Array.isArray(l)&&!ArrayBuffer.isView(l)||l.length!==16)throw new TypeError("Picking mvpMatrix must hold exactly 16 values.");for(let _=0;_<16;_++)P(l[_],`Picking mvpMatrix[${_}]`);if(n===null||typeof n!="object")throw new TypeError("Picking cursor must be an object.");if(P(n.x,"Picking cursor.x"),P(n.y,"Picking cursor.y"),u===null||typeof u!="object")throw new TypeError("Picking pane must be an object.");if(P(u.cssWidth,"Picking pane.cssWidth",{positive:!0}),P(u.cssHeight,"Picking pane.cssHeight",{positive:!0}),P(u.framebufferHeight,"Picking pane.framebufferHeight",{positive:!0}),P(c,"Picking pointSize",{positive:!0}),P(f,"Picking sizeAttenuation"),P(d,"Picking fov",{positive:!0}),P(g,"Picking pointSizeMax",{positive:!0}),p!==null){if(typeof p!="object"||!(p.colors instanceof Uint8Array)||p.colors.length!==h*4||typeof p.readEveryLevel!="boolean")throw new TypeError("Picking pointLayers must be null or {colors: RGBA8 of every point, readEveryLevel, readPointSize}.");P(p.readPointSize,"Picking pointLayers.readPointSize",{positive:!0})}if(i!==null&&(typeof i!="object"||i.pointCount!==h||i.positions!==o||i.dimensionLevel!==t||typeof i.visitProjectedRectCandidates!="function"))throw new TypeError("Picking spatialIndex must be null or an exact matching spatial owner.");return{dimension:t,lodMembership:ie(r,{pointCount:h,dimensionLevel:t,owner:"Picking lodMembership"}),pointCount:h,positions:o,spatialIndex:i,transparency:s,mvpMatrix:l,cursor:n,pane:u,pointSize:c,sizeAttenuation:f,fov:d,pointSizeMax:g,pointLayers:p}}a(Ot,"requireScreenPickInput");function Ie({w:e,pointSize:t,sizeAttenuation:r,fov:o,framebufferHeight:i,devicePixelRatio:s,pointSizeMax:l}){return me(e,{pointSize:t,pointScale:_e(i,o),sizeAttenuation:r,pointSizeMax:l})/2/s}a(Ie,"drawnPointRadiusCss");function Nr(e){let{dimension:t,lodMembership:r,pointCount:o,positions:i,spatialIndex:s,transparency:l,mvpMatrix:n,cursor:u,pane:c,pointSize:f,sizeAttenuation:d,fov:g,pointSizeMax:p,pointLayers:h}=Ot(e),_=r===null?null:r.admissionLevels,y=r===null?-1:r.lodLevel,v=r===null||_!==null?o:r.count,{cssWidth:m,cssHeight:w,framebufferHeight:x}=c,C=x/w,M={w:1,pointSize:f,sizeAttenuation:d,fov:g,framebufferHeight:x,devicePixelRatio:C,pointSizeMax:p},j=h===null?null:h.colors,D=h!==null&&h.readEveryLevel,B=h===null?f:h.readPointSize,W=t<3,k=-1,J=1/0,ee=1/0,G=1/0,b=1/0,U=-1,ce=1/0,te=1/0,He=1/0,Se=0,Ee=a(S=>{Se++;let R=j===null?255:j[S*4+3],L=R===A?2:R===F?1:0,Y=L!==2;if(!(Y&&D)&&(_!==null?_[S]>y:S>=v)||!(l[S]>=Pe))return;let V=S*t,ue=i[V],fe=t>1?i[V+1]:0,he=t>2?i[V+2]:0,z=n[3]*ue+n[7]*fe+n[11]*he+n[15];if(!(z>0))return;let $e=(n[2]*ue+n[6]*fe+n[10]*he+n[14])/z;if($e<-1||$e>1)return;let yt=(n[0]*ue+n[4]*fe+n[8]*he+n[12])/z,vt=(n[1]*ue+n[5]*fe+n[9]*he+n[13])/z,xt=(yt*.5+.5)*m-u.x,bt=(.5-vt*.5)*w-u.y,q=Math.hypot(xt,bt);M.w=z,M.pointSize=Y?B:f;let ke=Ie(M);if(q<=ke){let Le=W?L:Y?0:1,Te=W?0:L;(Le<J||Le===J&&(z<G-1e-6*G||Math.abs(z-G)<=1e-6*G&&(Te<ee||Te===ee&&(q<b||q===b&&S<k))))&&(k=S,J=Le,ee=Te,G=z,b=q);return}let de=q-ke;de>Qe||(de<ce||de===ce&&S<U)&&(U=S,ce=de,te=q,He=z)},"evaluatePoint");if(s===null){let S=r===null||_===null?null:r.indices;if(S===null||D){let R=D?o:v;for(let L=0;L<R;L++)Ee(L)}else for(let R=0;R<S.length;R++){let L=S[R];if(L>=o||_[L]>y)throw new RangeError(`Picking LOD compact index ${R} does not name an admitted source point.`);Ee(L)}}else{let S=p/2/C+Qe,R=u.x/m*2-1,L=1-u.y/w*2,Y=S/m*2,V=S/w*2;s.visitProjectedRectCandidates(n,{minX:R-Y,maxX:R+Y,minY:L-V,maxY:L+V},Ee)}return k!==-1?{cellIndex:k,examinedPointCount:Se,screenDistance:b,depth:G}:{cellIndex:U,examinedPointCount:Se,screenDistance:U===-1?1/0:te,depth:U===-1?1/0:He}}a(Nr,"findScreenSpacePick");var Ze=100-Q([211/255,211/255,211/255]),Mt=8,Dt=.4,Je=8192,zt=8,Ft=4/Math.PI*Math.log(1/(1-Dt));function Ne(e){return e<=.04045?e/12.92:((e+.055)/1.055)**2.4}a(Ne,"srgbToLinear");function Q(e){let t=.2126*Ne(e[0])+.7152*Ne(e[1])+.0722*Ne(e[2]);return t>216/24389?116*Math.cbrt(t)-16:24389/27*t}a(Q,"lightnessOf");function Oe(e,t){if(e===null||typeof e!="object"||e.length<3)throw new TypeError(`${t} must hold three channels from 0 to 1.`);for(let r=0;r<3;r++)if(!(e[r]>=0&&e[r]<=1))throw new RangeError(`${t} channel ${r} must be from 0 to 1, not ${e[r]}.`);return e}a(Oe,"requireRgb01");function rt(e){let t=Math.min(100,Math.max(0,e)),r=t>8?((t+16)/116)**3:t*(27/24389),o=r<=.0031308?12.92*r:1.055*r**(1/2.4)-.055;return Math.min(1,Math.max(0,o))}a(rt,"greyOfLightness");function we(e,t=new Float32Array(3)){Oe(e,"The background of the gray for 0");let r=Q(e),o=rt(r>=50?r-Ze:r+Ze);return t[0]=o,t[1]=o,t[2]=o,t}a(we,"zeroCellColor");function Me(e,t=new Float32Array(3)){Oe(e,"The background of cells not read");let r=we(e)[0],o=Q(e),i=Math.abs(Q([r,r,r])-o),s=Math.min(Mt,i/2),l=[0,0,0],n=a(f=>{for(let d=0;d<3;d++)l[d]=e[d]+(r-e[d])*f;return l},"mixAt"),u=0,c=1;if(i>0)for(let f=0;f<40;f++){let d=(u+c)/2;Math.abs(Q(n(d))-o)<s?u=d:c=d}return n(u),t[0]=l[0],t[1]=l[1],t[2]=l[2],t}a(Me,"unreadCellColor");var et=Object.freeze({onLight:15,onDark:92});function Gr(e,t=new Float32Array(3)){Oe(e,"The background of the neutral ink");let r=rt(Q(e)>=50?et.onLight:et.onDark);return t[0]=r,t[1]=r,t[2]=r,t}a(Gr,"neutralInkColor");function Hr(e){let t=a(r=>Object.freeze(Array.from(r,o=>Math.round(o*255))),"bytes");return Object.freeze({zero:t(we(e)),unread:t(Me(e))})}a(Hr,"cellLayerColors");function $r(e,t,r){let o=t*4,i=e[o+3];return i===F?Array.from(r.zero):i===A?Array.from(r.unread):[e[o],e[o+1],e[o+2]]}a($r,"drawnCellRgb");function kr(e,t){let r=e.length>>>2,o=r-t;if(!(t>0)||o<0)return null;let i=Math.min(r,Je),s=new Uint32Array(i);for(let f=0;f<i;f++)s[f]=Math.floor((f+.5)*r/i);let l=Math.min(o,Je),n=new Uint32Array(l),u=0,c=0;for(let f=0;f<r&&u<l;f++)e[f*4+3]!==A&&(Math.floor((u+.5)*o/l)===c&&(n[u++]=f),c++);return Object.freeze({pointCount:r,readCount:o,all:s,read:n})}a(kr,"readCellProbes");var O={x:new Float32Array(0),y:new Float32Array(0),grid:new Uint8Array(0)};function tt(e,t,r){let{positions:o,dimension:i,transparency:s,mvpMatrix:l,width:n,height:u}=t;if(s!==null&&s[e]===0)return!1;let c=e*i,f=o[c],d=i>1?o[c+1]:0,g=i>2?o[c+2]:0,p=l[3]*f+l[7]*d+l[11]*g+l[15];if(!(p>0))return!1;let h=(l[0]*f+l[4]*d+l[8]*g+l[12])/p,_=(l[1]*f+l[5]*d+l[9]*g+l[13])/p,y=(l[2]*f+l[6]*d+l[10]*g+l[14])/p;return h>=-1&&h<=1&&_>=-1&&_<=1&&y>=-1&&y<=1?(r[0]=(h*.5+.5)*n,r[1]=(.5-_*.5)*u,r[2]=p,!0):!1}a(tt,"projectProbe");function Ur(e,t){if(e===null)return 1;let{height:r,pointSize:o,sizeAttenuation:i,fov:s,pointSizeMax:l}=t,n=t.readShare??1,u=e.all.length;O.x.length<u&&(O.x=new Float32Array(u),O.y=new Float32Array(u));let c=[0,0,0],f=0,d=1/0,g=-1/0,p=1/0,h=-1/0;for(let b=0;b<u;b++)tt(e.all[b],t,c)&&(O.x[f]=c[0],O.y[f]=c[1],f++,c[0]<d&&(d=c[0]),c[0]>g&&(g=c[0]),c[1]<p&&(p=c[1]),c[1]>h&&(h=c[1]));let _={w:1,pointSize:o,sizeAttenuation:i,fov:s,framebufferHeight:r,devicePixelRatio:1,pointSizeMax:l},y=0,v=0;for(let b=0;b<e.read.length;b++)tt(e.read[b],t,c)&&(y++,_.w=c[2],v+=2*Ie(_));if(f===0||y===0)return 1;let m=v/y,w=e.readCount*n*y/e.read.length,x=e.pointCount*f/u,C=Math.max(1,Math.floor(Math.sqrt(f/zt))),M=Math.max((g-d)/C,m),j=Math.max((h-p)/C,m),D=Math.max(1,Math.ceil((g-d)/M)),B=Math.max(1,Math.ceil((h-p)/j));O.grid.length<D*B&&(O.grid=new Uint8Array(D*B));let W=O.grid;W.fill(0,0,D*B);let k=0;for(let b=0;b<f;b++){let U=Math.min(D-1,Math.floor((O.x[b]-d)/M)),te=Math.min(B-1,Math.floor((O.y[b]-p)/j))*D+U;W[te]===0&&(W[te]=1,k++)}let J=k*M*j,ee=Math.sqrt(Ft*J/w)/m,G=Math.sqrt(Math.max(1,x/w));return Math.min(G,Math.max(1,ee))}a(Ur,"readCellSizeMultiplier");function Xr(e,{pointCount:t=null,dimensionLevel:r=null,label:o="Figure-export LOD membership"}={}){return ie(e,{pointCount:t??e?.pointCount,dimensionLevel:r,requireIndices:!0,owner:o})}a(Xr,"assertLodMembership");function Kr(e,t,{pointCount:r,dimensionLevel:o,label:i}){let s=ie(e,{pointCount:r,dimensionLevel:o,owner:i});if(s===null)return null;let l=Gt(t,{pointCount:r,label:`${i} draw order`}),n;if(s.indices!==null)n=new Uint32Array(s.indices);else if(l!==null)n=l.slice(0,s.count);else{n=new Uint32Array(s.count);for(let u=0;u<s.count;u++)n[u]=u}return Object.freeze({admissionLevels:s.admissionLevels,count:s.count,dimensionLevel:s.dimensionLevel,generationToken:Object.freeze({}),indices:n,lodLevel:s.lodLevel,pointCount:s.pointCount})}a(Kr,"ownedLodMembership");function Qr(e,t){return e===null||t===null?e===null&&t===null:typeof e=="object"&&!Array.isArray(e)&&Object.isFrozen(e)&&Number.isSafeInteger(e.admittedCount)&&e.admittedCount===t.count&&e.dimensionLevel===t.dimensionLevel&&e.generationToken===t.generationToken&&e.lodLevel===t.lodLevel&&e.pointCount===t.pointCount}a(Qr,"matchesLodMembershipPresentation");function Gt(e,{pointCount:t,label:r="Figure export draw order"}){if(e===null)return null;if(!(e instanceof Uint32Array)||e.length!==t)throw new TypeError(`${r} must be null or a Uint32Array of ${t} source indices.`);return e}a(Gt,"assertDrawOrder");function Zr(e,t,r=null,o=!1){let i=e?.indices??t??null;if(r===null)return i;let s=Re(r);if(!s.layered)return i;let l=s.unread>0&&o&&e!==null?t:i,n=i===null?r.length>>>2:i.length,u=l===null?r.length>>>2:l.length,c=0;for(let h=0;h<n;h++)r[(i===null?h:i[h])*4+3]===A&&c++;let f=u;if(l!==i||s.unread>0){f=0;for(let h=0;h<u;h++)r[(l===null?h:l[h])*4+3]!==A&&f++}let d=pe(Uint32Array,c+f),g=0,p=a((h,_,y)=>{for(let v=0;v<_;v++){let m=h===null?v:h[v];r[m*4+3]===y&&(d[g++]=m)}},"take");p(i,n,A),p(l,u,F);for(let h=0;h<u;h++){let _=l===null?h:l[h],y=r[_*4+3];y!==A&&y!==F&&(d[g++]=_)}return d}a(Zr,"drawnSequence");function Ht(e,t){if(e===null)return null;if(typeof e!="object"||!(Number.isFinite(e.readScale)&&e.readScale>=1)||typeof e.readEveryLevel!="boolean"||!Array.isArray(e.unreadColor)||e.unreadColor.length!==3||!e.unreadColor.every(r=>r>=0&&r<=1)||!Array.isArray(e.zeroColor)||e.zeroColor.length!==3||!e.zeroColor.every(r=>r>=0&&r<=1))throw new TypeError(`${t} must be null or {readScale >= 1, readEveryLevel, unreadColor, zeroColor: three channels 0..1 each}.`);return e}a(Ht,"requireFigurePointLayers");function Jr(e,t,r){if(e===null)return null;let{layered:o,unread:i}=Re(e);return o?Ht({readScale:i>0?t.readScale:1,readEveryLevel:i>0&&t.readEveryLevel,unreadColor:Array.from(Me(r)),zeroColor:Array.from(we(r))},"Figure point layers"):null}a(Jr,"figurePointLayersOf");var $t=1e-6;function H(e,t){if(typeof e!="number"||!Number.isFinite(e)||e<=0)throw new TypeError(`${t} must be a finite positive number.`);return e}a(H,"requirePositive");function ot({renderState:e,crop:t=null}){let r=H(e?.viewportWidth,"Figure source viewport width"),o=H(e?.viewportHeight,"Figure source viewport height"),i=je(Ue(t),r,o);return Object.freeze({viewportWidth:r,viewportHeight:o,x:i===null?0:i.x,y:i===null?0:i.y,width:i===null?r:i.width,height:i===null?o:i.height})}a(ot,"figureSourceRect");function io({renderState:e,crop:t=null}){let r=ot({renderState:e,crop:t});return r.width/r.height}a(io,"figureSourceAspect");function no({aspect:e,width:t,height:r}){return H(e,"Figure plot aspect"),H(t,"Figure plot box width"),H(r,"Figure plot box height"),t/r<=e?{width:t,height:t/e}:{width:r*e,height:r}}a(no,"fitPlotSize");function ao({renderState:e,plotRect:t,crop:r=null}){let o=ot({renderState:e,crop:r}),i=H(t?.width,"Figure plot width")/o.width,s=H(t?.height,"Figure plot height")/o.height;if(Math.abs(i/s-1)>$t)throw new RangeError("Figure plot rectangle must have its view's aspect (fitPlotSize); a figure is never letterboxed.");let l=t.x-o.x*i,n=t.y-o.y*s;return{source:o,scale:i,viewportToPlot:a((u,c)=>({x:l+u*i,y:n+c*s}),"viewportToPlot")}}a(ao,"createPlotPlacement");function lo(e,t,r,o,i,s){let l=e[3]*r+e[7]*o+e[11]*i+e[15];if(!(l>0)||l===1/0)return!1;let n=(e[0]*r+e[4]*o+e[8]*i+e[12])/l,u=(e[1]*r+e[5]*o+e[9]*i+e[13])/l,c=(e[2]*r+e[6]*o+e[10]*i+e[14])/l;if(!(n>=-1&&n<=1&&u>=-1&&u<=1&&c>=-1&&c<=1))return!1;let f=(n*.5+.5)*t.viewportWidth-t.x,d=(.5-u*.5)*t.viewportHeight-t.y;return f>=0&&f<=t.width&&d>=0&&d<=t.height?(s[0]=f,s[1]=d,s[2]=c,!0):!1}a(lo,"projectIntoSource");function so(e,t,r,o,i,s){let l=e[3]*r+e[7]*o+e[11]*i+e[15];return!(l>0)||l===1/0?!1:(s[0]=((e[0]*r+e[4]*o+e[8]*i+e[12])/l*.5+.5)*t.viewportWidth-t.x,s[1]=(.5-(e[1]*r+e[5]*o+e[9]*i+e[13])/l*.5)*t.viewportHeight-t.y,!0)}a(so,"projectOntoSource");function co(e){return{x:e.x/e.viewportWidth,y:e.y/e.viewportHeight,width:e.width/e.viewportWidth,height:e.height/e.viewportHeight}}a(co,"sourceRect01");function uo({source:e,deviceWidth:t,deviceHeight:r,zoomLimit:o}){H(o,"Figure raster zoom limit");for(let[u,c]of[["width",t],["height",r]])if(!Number.isSafeInteger(c)||c<=0)throw new TypeError(`Figure raster device ${u} must be a positive integer.`);let i=Math.min(t/e.width,r/e.height);if(i<=o)return{width:t,height:r,zoom:i,exact:!0};let s=o/i,l=Math.max(1,Math.round(t*s)),n=Math.max(1,Math.round(r*s));return{width:l,height:n,zoom:Math.min(l/e.width,n/e.height),exact:!1}}a(uo,"planPlotRaster");var ne=`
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
`;function kt(e,t,r){let o=Math.max(r-t,1e-4);return e*e*.6*Math.LOG2E/o}a(kt,"fogScale");function po(e,t,r,o,i,s){t!==null&&e.uniform1f(t,i),r!==null&&e.uniform1f(r,kt(o,i,s))}a(po,"writeFogUniforms");function go(e){return e*(.1+.9*e)}a(go,"fogOpacityAt");var ae=`
// The texel of item \`index\` in a linear texture (rendering/linear-texture.js):
// shape.x = log2(width), shape.y = rows per layer. (\`layout\` is a GLSL
// keyword, which Firefox's compiler rejects as a name.)
ivec3 linearTexel(int index, ivec2 shape) {
  int row = index >> shape.x;
  int layer = row / shape.y;
  return ivec3(index & ((1 << shape.x) - 1), row - layer * shape.y, layer);
}
`;function it(e){return 31-Math.clz32(e)}a(it,"floorLog2");function Ut(e,t,r){if(!Number.isSafeInteger(e)||e<0)throw new RangeError(`Linear texture item count must be a non-negative safe integer, not ${e}.`);if(!Number.isSafeInteger(t)||t<=0)throw new RangeError("Linear texture needs a positive MAX_TEXTURE_SIZE.");if(!Number.isSafeInteger(r)||r<=0)throw new RangeError("Linear texture needs a positive MAX_ARRAY_TEXTURE_LAYERS.");let o=Math.max(1,e),i=it(t),s=o<=1?0:it(o-1)+1,l=Math.min(i,s),n=Math.ceil(o/2**l),u=n===1?o:2**l,c=Math.ceil(n/t);if(c>r)throw new RangeError(`${T(e,"item")} need ${c} texture layers; this GPU allows ${r}.`);let f=Math.ceil(n/c);if(o>2**31-1)throw new RangeError(`${T(e,"item")} exceed the shader's integer index range.`);return Object.freeze({itemCount:e,width:u,widthShift:l,rowsPerLayer:f,layers:c,rows:n,texels:u*f*c})}a(Ut,"planLinearTexture");function yo(e,t){if(!Number.isSafeInteger(t)||t<0||t>e.texels)throw new RangeError(`A linear texture of ${T(e.texels,"texel")} cannot hold ${Number.isSafeInteger(t)?T(t,"item"):String(t)}.`);return Object.freeze({...e,itemCount:t,rows:Math.ceil(Math.max(1,t)/e.width)})}a(yo,"resizedLinearPlan");function vo(e,t){return Ut(t,e.getParameter(e.MAX_TEXTURE_SIZE),e.getParameter(e.MAX_ARRAY_TEXTURE_LAYERS))}a(vo,"planLinearTextureFor");function xo(e,t,r){let o=e.TEXTURE_2D_ARRAY;e.texParameteri(o,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(o,e.TEXTURE_MAG_FILTER,e.NEAREST),e.texParameteri(o,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(o,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),e.texStorage3D(o,1,t,r.width,r.rowsPerLayer,r.layers)}a(xo,"allocateLinearTexture");function bo(e,t,r,o,i,s,l=0,n=t.rows){let u=t.itemCount,c=t.width,f=Math.min(n,Math.ceil(u/c)),d=i.length>=f*c*s?f:Math.floor(u/c),g=0,p=Math.max(0,l);for(;p<f;){let h=Math.floor(p/t.rowsPerLayer),_=Math.min(f,(h+1)*t.rowsPerLayer),y=p-h*t.rowsPerLayer,v=Math.min(_,d);if(p<v){let C=p*c*s,M=v*c*s;e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,y,h,c,v-p,1,r,o,i,C),g+=(M-C)*i.BYTES_PER_ELEMENT,p=v;continue}let m=u-p*c,w=p*c*s,x=w+m*s;e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,y,h,m,1,1,r,o,i,w),g+=(x-w)*i.BYTES_PER_ELEMENT,p+=1}return g}a(bo,"writeLinearTextureRows");function So(e,t,r,o,i,s,l,n,u=0){if(!(Number.isSafeInteger(l)&&Number.isSafeInteger(n)&&l>=0&&n>=l&&n<=t.itemCount))throw new RangeError(`Linear texture items [${l}, ${n}) are outside its ${t.itemCount}.`);if(!(Number.isSafeInteger(u)&&u>=0&&u<=l&&(n-u)*s<=i.length))throw new RangeError(`Linear texture items [${l}, ${n}) are not all in data holding items from ${u}.`);let c=t.width,f=0,d=l,g=a((p,h)=>{let _=Math.floor(p/c),y=Math.floor(_/t.rowsPerLayer);e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,p-_*c,_-y*t.rowsPerLayer,y,h,1,1,r,o,i,(p-u)*s),f+=h*s*i.BYTES_PER_ELEMENT},"writeRun");if(d%c!==0&&d<n){let p=Math.min(n,(Math.floor(d/c)+1)*c)-d;g(d,p),d+=p}for(;n-d>=c;){let p=d/c,h=Math.floor(p/t.rowsPerLayer),_=Math.min(Math.floor((n-d)/c),(h+1)*t.rowsPerLayer-p);e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,p-h*t.rowsPerLayer,h,c,_,1,r,o,i,(d-u)*s),f+=_*c*s*i.BYTES_PER_ELEMENT,d+=_*c}return d<n&&g(d,n-d),f}a(So,"writeLinearTextureItems");function Eo(e,t,r){t!==null&&e.uniform2i(t,r.widthShift,r.rowsPerLayer)}a(Eo,"setLinearLayoutUniform");function Ao(e,t,r){let o=e[r*t];return o!==o}a(Ao,"isUnplacedCell");var ye=new WeakMap,De=new WeakSet;function Ro(e){return De.has(e)}a(Ro,"isProvenCellRows");function Po(e){De.add(e)}a(Po,"markProvenCellRows");function Io(e,t){if(!Number.isSafeInteger(t)||t<0)throw new RangeError(`An unplaced-cell count is a whole number of cells, not ${String(t)}.`);ye.set(e,t)}a(Io,"publishUnplacedCount");function nt(e,t){let r=ye.get(e);if(r===void 0){r=0;for(let o=0;o<e.length;o+=t){let i=e[o];i!==i&&r++}ye.set(e,r)}return r}a(nt,"unplacedCountOf");function Co(e,t,r){let o=0;for(let i=0;i<e.length;i+=t){let s=e[i];if(s!==s){for(let l=1;l<t;l++){let n=e[i+l];if(n===n)throw new RangeError(`${r}: cell ${i/t} is NaN in one axis but not in every axis.`)}o++;continue}for(let l=0;l<t;l++)if(!Number.isFinite(e[i+l]))throw new RangeError(`${r} value ${i+l} must be finite, or NaN in every axis of an unplaced cell.`)}return ye.set(e,o),De.add(e),e}a(Co,"requirePlacedOrUnplacedRows");var jt=3e38,Z=`
// A cell its embedding does not place (rendering/unplaced-positions.js):
// rejected before rasterization.
bool isUnplacedPosition(vec3 position) { return abs(position.x) > 1.0e38; }
`;function zo(e,t){return at(e,t,jt)}a(zo,"positionsForGpu");function Fo(e,t){return at(e,t,0)}a(Fo,"vectorsForGpu");function at(e,t,r){if(nt(e,t)===0)return e;let o=pe(Float32Array,e.length);o.set(e);for(let i=0;i<o.length;i+=t){let s=o[i];s!==s&&o.fill(r,i,i+t)}return o}a(at,"rowsForGpu");var Bo=2,lt=Object.freeze({ambient:.5,diffuse:.5}),ve=lt.ambient.toFixed(2),xe=lt.diffuse.toFixed(2),Wo=`#version 300 es
precision highp float;

// Two vertex streams: position (float32, 1-3 components; missing axes read as 0)
// and color.rgba (uint8 normalized)
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${X}
${ne}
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
${ae}
${Z}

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
`,Yo=`#version 300 es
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
  vec3 litColor = v_color * (${ve} + ${xe} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = vec4(shadedColor, v_alpha * v_fogOpacity);
}
`,Vo=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;
${K}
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
  vec3 litColor = v_color * (${ve} + ${xe} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = covered ? vec4(shadedColor, v_alpha * v_fogOpacity * coverage) : vec4(0.0);
}
`,qo=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${X}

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
${ae}
${Z}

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
`,Xo=`#version 300 es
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
`,Ko=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;
${K}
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
`,Qo=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  fragColor = vec4(v_color, v_alpha);
}
`,E=Object.freeze({skyAmbient:1,groundAmbient:.5,ambientWeight:.25,wrap:.25,diffuseWeight:1,edgeOcclusion:.22,sheenWeight:.45}),$=a(e=>{let t=String(e);return t.includes(".")||t.includes("e")?t:`${t}.0`},"GLSL_FLOAT"),st=`${K}
// Sculpted lighting of one sphere normal, in linear light, before the
// centre normalisation. Mirrors sculptedCenterShade() in JavaScript.
float sculptedShade(vec3 normal, out float sky) {
  sky = normal.y * 0.5 + 0.5;
  float ambient = mix(${$(E.groundAmbient)}, ${$(E.skyAmbient)}, sky);
  float wrapped = clamp(
    (dot(normal, u_lightDir) + ${$(E.wrap)}) * ${$(1/(1+E.wrap))},
    0.0,
    1.0
  );
  float occlusion = mix(${$(E.edgeOcclusion)}, 1.0, smoothstep(0.0, 0.75, normal.z));
  return (
    ${$(E.ambientWeight)} * ambient +
    ${$(E.diffuseWeight)} * wrapped * wrapped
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
    + (${$(E.sheenWeight)} * gloss) * mix(vec3(1.0), albedo, 0.25);
  vec3 shaded = sqrt(lit);
  return mix(u_fogColor, mix(v_color, shaded, u_lightingStrength), v_fogT);
}
`,Zo=`#version 300 es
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
${st}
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
`,Jo=`#version 300 es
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
${st}
void main() {
  vec2 coord = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(sculptedColor(coord, r2), v_alpha * coverage) : vec4(0.0);
}
`;function Bt(e){let r=E.groundAmbient+(E.skyAmbient-E.groundAmbient)*.5,o=Math.min(1,Math.max(0,(e[2]+E.wrap)/(1+E.wrap)));return E.ambientWeight*r+E.diffuseWeight*o*o}a(Bt,"sculptedCenterShade");function ct(e,t,r,o,i,s){let l=e.modelView,n=t,u=r;for(let h=0;h<4;h++){let _=u[h*4],y=u[h*4+1],v=u[h*4+2],m=u[h*4+3];l[h*4]=n[0]*_+n[4]*y+n[8]*v+n[12]*m,l[h*4+1]=n[1]*_+n[5]*y+n[9]*v+n[13]*m,l[h*4+2]=n[2]*_+n[6]*y+n[10]*v+n[14]*m,l[h*4+3]=n[3]*_+n[7]*y+n[11]*v+n[15]*m}let c=o[0],f=o[1],d=o[2]+1,g=Math.hypot(c,f,d),p=e.halfDir;return g>0?(p[0]=c/g,p[1]=f/g,p[2]=d/g):(p[0]=0,p[1]=0,p[2]=1),e.invCenterShade=1/Bt(o),_e(i,s)}a(ct,"writePointShaderFrame");var ei=Object.freeze({full:Object.freeze({scale:1.75,ringWidth:.42,haloStrength:.65,haloShape:0,ringStyle:0,animated:!0}),sculpted:Object.freeze({scale:1.75,ringWidth:.42,haloStrength:.65,haloShape:0,ringStyle:0,animated:!1}),light:Object.freeze({scale:1.7,ringWidth:.44,haloStrength:.6,haloShape:0,ringStyle:1,animated:!1}),ultralight:Object.freeze({scale:1.65,ringWidth:.46,haloStrength:.55,haloShape:.35,ringStyle:2,animated:!1}),ink:Object.freeze({scale:1.7,ringWidth:.44,haloStrength:.6,haloShape:0,ringStyle:1,animated:!1})}),Wt=Object.freeze([.4,.85,1]),Yt=Object.freeze([0,0,0]),Vt=Object.freeze([1,1,1]),ze=a(e=>e<=.04045?e/12.92:((e+.055)/1.055)**2.4,"linearChannel");function qt(e){return(.2126*ze(e[0])+.7152*ze(e[1])+.0722*ze(e[2])+.05)**2>=.05*1.05?Yt:Vt}a(qt,"highlightRingColorFor");var ti=qt(Wt),ut=1.08,ft=1.65;function ri({scale:e,ringWidth:t}){let r=ut/e,o=(r*ft-r)*.5*(.5+t*.5),i=r+o*2;if(i>.95){let s=.95/i;r*=s,i*=s}return{inner:r*e,outer:i*e}}a(ri,"highlightRingRadii");function oi(e){return .5+.5*Math.sin(e*4)}a(oi,"highlightGlowAt");var ii=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed - we only use alpha for visibility

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${X}
uniform float u_highlightScale; // How much larger the highlight ring is (e.g., 1.5)
// The GPU's largest point (ALIASED_POINT_SIZE_RANGE[1]), in the pixels drawn into.
uniform float u_gpuPointSizeMax;

${ne}
${Z}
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
`,ni=`#version 300 es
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
  const float INNER_GAP = ${ut.toFixed(2)};      // 8% gap between dot edge and ring inner edge
  const float RING_RATIO = ${ft.toFixed(2)};     // Outer radius is 65% larger than inner radius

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
      float ambient = ${ve};
      float diffuse = ${xe} * NdotL;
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
      float ambient = ${ve};
      float diffuse = ${xe} * NdotL;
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
`;function fi(e,t){if(!re(e)||e<=0)throw new RangeError("Figure-export point diameter must be a finite positive number.");if(!re(t)||t<=0)throw new RangeError("Figure-export viewport scale must be a finite positive number.");return e*t}a(fi,"scalePointDiameterToRaster");function Xt(e){let t={modelView:new Float32Array(16),halfDir:new Float32Array(3),invCenterShade:1},r=ct(t,e.viewMatrix,e.modelMatrix,e.lightDir,e.viewportHeight,e.fov);return{modelView:t.modelView,pointScale:r}}a(Xt,"paneFrame");function hi(e){let t=e?.sizeAttenuation;if(!re(t)||t<0||t>1)throw new RangeError("Figure-export size attenuation must be a number from 0 to 1.");if(!re(e.pointSizeMax)||e.pointSizeMax<=0)throw new RangeError("Figure-export point size cap must be a finite positive number.");let{modelView:r,pointScale:o}=Xt(e),i={pointSize:0,pointScale:o,sizeAttenuation:t,pointSizeMax:e.pointSizeMax};return(s,l,n,u)=>(i.pointSize=u,me(-(r[2]*s+r[6]*l+r[10]*n+r[14]),i))}a(hi,"createViewportPointDiameter");function be(e,t){return e instanceof Error?e:new Error(t)}a(be,"asError");function I(e,t,r){try{t()}catch(o){e.push(be(o,r))}}a(I,"attemptCleanup");function le(e,t){throw e.length===1?e[0]:new AggregateError(e,t)}a(le,"throwTransactionFailure");function ht(e,t,r){let o=null;try{if(o=e.createShader(t),!o)throw new Error("Required WebGL shader allocation failed.");if(e.shaderSource(o,r),e.compileShader(o),!e.getShaderParameter(o,e.COMPILE_STATUS)){let i=e.getShaderInfoLog(o);throw new Error(`Could not compile shader:
`+i)}return o}catch(i){let s=[be(i,"WebGL shader creation failed with a non-Error value.")];o&&I(s,()=>e.deleteShader(o),"WebGL shader rollback failed with a non-Error value."),le(s,"WebGL shader creation and rollback failed.")}}a(ht,"createShader");function pt(e,t,r,o,i){let s=null,l=null,n=null;try{if(s=ht(e,e.VERTEX_SHADER,t),l=ht(e,e.FRAGMENT_SHADER,r),n=e.createProgram(),!n)throw new Error("Could not allocate the required WebGL program.");if(e.attachShader(n,s),e.attachShader(n,l),o(n),e.linkProgram(n),!e.getProgramParameter(n,e.LINK_STATUS)){let g=e.getProgramInfoLog(n);throw new Error(`${i}:
${g}`)}let u=[],c=s;s=null,I(u,()=>e.deleteShader(c),"WebGL vertex-shader cleanup failed with a non-Error value.");let f=l;if(l=null,I(u,()=>e.deleteShader(f),"WebGL fragment-shader cleanup failed with a non-Error value."),u.length>0){let g=n;n=null,I(u,()=>e.deleteProgram(g),"WebGL program rollback failed with a non-Error value."),le(u,"WebGL program linked but shader cleanup failed.")}let d=n;return n=null,d}catch(u){let c=[be(u,"WebGL program creation failed with a non-Error value.")];n&&I(c,()=>e.deleteProgram(n),"WebGL program rollback failed with a non-Error value."),l&&I(c,()=>e.deleteShader(l),"WebGL fragment-shader rollback failed with a non-Error value."),s&&I(c,()=>e.deleteShader(s),"WebGL vertex-shader rollback failed with a non-Error value."),le(c,"WebGL program creation and rollback failed.")}}a(pt,"createLinkedProgram");function Kt(e,t){t!==null&&(e.getParameter(e.CURRENT_PROGRAM)===t&&e.useProgram(null),e.deleteProgram(t))}a(Kt,"deleteProgramReleasingUse");var gt=new WeakSet;function Qt(e,t){t!=null&&(e.deleteTexture(t),gt.add(t))}a(Qt,"deleteTextureTracked");function gi(e){return e!==null&&gt.has(e)?null:e}a(gi,"restorableTexture");function _i(e,t,r){return typeof r?.delete=="function"&&r.gl===e?r.deleted!==!0:typeof e[t]=="function"?e[t](r):!0}a(_i,"isGlObjectAlive");function mi(e,t,r){typeof r?.delete=="function"&&r.gl===e?r.delete():t==="deleteProgram"?Kt(e,r):t==="deleteTexture"?Qt(e,r):e[t](r)}a(mi,"deleteGlObject");function wi(e,t,r){return pt(e,t,r,()=>{},"Could not link program")}a(wi,"createProgram");function yi(e,t,r,o,i=void 0){let s=i??e.INTERLEAVED_ATTRIBS;return pt(e,t,r,l=>e.transformFeedbackVaryings(l,o,s),"Could not link transform feedback program")}a(yi,"createTransformFeedbackProgram");function vi(e,t){let r=new Map,o=[],i=a((n,u)=>{let c=`${n}:${u}`,f=r.get(c);if(f!==void 0)return f;if(f=e.createShader(n),!f)throw new Error("Required WebGL shader allocation failed.");return r.set(c,f),e.shaderSource(f,u),e.compileShader(f),f},"shaderOf"),s=a((n,u)=>{for(let[c,f,d]of[[e.VERTEX_SHADER,n.vs,"vertex"],[e.FRAGMENT_SHADER,n.fs,"fragment"]]){let g=r.get(`${c}:${f}`);if(!e.getShaderParameter(g,e.COMPILE_STATUS))return`Could not compile the ${n.label} ${d} shader:
${e.getShaderInfoLog(g)}`}return`Could not link the ${n.label} program:
${e.getProgramInfoLog(u)}`},"diagnose");try{for(let n of t){let u=i(e.VERTEX_SHADER,n.vs),c=i(e.FRAGMENT_SHADER,n.fs),f=e.createProgram();if(!f)throw new Error("Could not allocate the required WebGL program.");o.push(f),e.attachShader(f,u),e.attachShader(f,c),n.varyings&&e.transformFeedbackVaryings(f,n.varyings,n.bufferMode??e.INTERLEAVED_ATTRIBS),e.linkProgram(f)}t.forEach((n,u)=>{if(!e.getProgramParameter(o[u],e.LINK_STATUS))throw new Error(s(n,o[u]))})}catch(n){let u=[be(n,"WebGL program batch failed with a non-Error value.")];for(let c of o)I(u,()=>e.deleteProgram(c),"WebGL program rollback failed with a non-Error value.");for(let c of r.values())I(u,()=>e.deleteShader(c),"WebGL shader rollback failed with a non-Error value.");le(u,"WebGL program batch creation and rollback failed.")}let l=[];for(let n of r.values())I(l,()=>e.deleteShader(n),"WebGL shader cleanup failed with a non-Error value.");if(l.length>0){for(let n of o)I(l,()=>e.deleteProgram(n),"WebGL program rollback failed with a non-Error value.");le(l,"WebGL programs linked but shader cleanup failed.")}return o}a(vi,"createProgramBatch");function xi(e){e.enable(e.BLEND),e.blendEquation(e.FUNC_ADD),e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA)}a(xi,"configureStraightAlphaBlending");function bi(e,t){return e.clientWaitSync(t,e.SYNC_FLUSH_COMMANDS_BIT,0)!==e.TIMEOUT_EXPIRED}a(bi,"fenceHasPassed");var dt=16777216;function Si(e,t,r){let o=0;for(let i=0;i<r;i+=dt)e.drawArrays(e.POINTS,t+i,Math.min(dt,r-i)),o++;return o}a(Si,"drawPointsInSegments");function Ei(e,t,r){if(!r)throw new TypeError("A vertex attribute is released onto a buffer the vertex array may keep, never onto none.");e.bindBuffer(e.ARRAY_BUFFER,r),e.vertexAttribPointer(t,1,e.UNSIGNED_BYTE,!1,0,0),e.disableVertexAttribArray(t),e.bindBuffer(e.ARRAY_BUFFER,null)}a(Ei,"releaseVertexAttribute");var Zt=typeof ResizeObserverEntry=="function"&&"devicePixelContentBoxSize"in ResizeObserverEntry.prototype;function Fe(e,t){let r=e.getBoundingClientRect();return{width:Math.max(0,Math.round(r.right*t)-Math.round(r.left*t)),height:Math.max(0,Math.round(r.bottom*t)-Math.round(r.top*t))}}a(Fe,"snappedDevicePixelSize");function Li(e,t=null){let r=window.devicePixelRatio||1,o=e.clientWidth,i=e.clientHeight,s=Fe(e,r),l=s.width,n=s.height,u=Object.freeze({get cssHeight(){return i},get cssWidth(){return o},get height(){return n},get width(){return l}}),c=null,f=null,d=new Set,g=!0,p=a(()=>{r=window.devicePixelRatio||1;let m=Fe(e,r);l=m.width,n=m.height,t?.()},"updateDimensions"),h=a(m=>{if(!g)return;let w=m[0];r=window.devicePixelRatio||1,o=w.contentRect.width,i=w.contentRect.height;let x=Fe(e,r);l=x.width,n=x.height,t?.()},"handleResize"),_=a(m=>{m.mediaQuery.removeEventListener("change",m.handler),d.delete(m)},"retireDprRegistration"),y=a(()=>{if(!g)return;let m=window.devicePixelRatio||1,w={handler:null,mediaQuery:window.matchMedia(`(resolution: ${m}dppx)`)};w.handler=()=>{!g||f!==w||(p(),y())},d.add(w);try{w.mediaQuery.addEventListener("change",w.handler)}catch(x){try{_(w)}catch(C){throw new AggregateError([x,C],"Canvas DPR-listener setup and rollback both failed.")}throw x}f=w;for(let x of d)if(x!==w)try{_(x)}catch{}},"armDprMonitor"),v=a(()=>{g=!1,f=null;let m=[];if(c!==null)try{c.disconnect(),c=null}catch(w){m.push(w)}for(let w of d)try{_(w)}catch(x){m.push(x)}if(m.length>0)throw new AggregateError(m,`Canvas resize subscription retains ${m.length} pending cleanup failure(s).`)},"disconnectResizeSources");try{c=new ResizeObserver(h),c.observe(e,Zt?{box:"device-pixel-content-box"}:void 0),y()}catch(m){let w=[];try{v()}catch(x){w.push(x)}throw w.length>0?new AggregateError([m,...w],"Canvas resize-observer construction and rollback both failed."):m}return{getSize(){return(e.width!==l||e.height!==n)&&(e.width=l,e.height=n),u},disconnect(){v()}}}a(Li,"createCanvasResizeObserver");var _t=`
// A cell's layer, by its color's alpha byte (rendering/alpha-visibility.js).
const int BENEATH_LAYER = ${F};
const int UNREAD_LAYER = ${A};

int cellLayerOf(vec4 color) {
  return int(color.a * 255.0 + 0.5);
}
`,Pi=`
// The colors of the lower layers, made from the view's background
// (rendering/read-cell-layer.js, cellLayerColors): the grey of the cells with
// no value and the fade of the cells not read. Their own RGB bytes are not
// drawn.
uniform vec3 u_zeroColor;
uniform vec3 u_unreadColor;

vec3 layerColorOf(int layer, vec3 rgb) {
  return layer == BENEATH_LAYER ? u_zeroColor : (layer == UNREAD_LAYER ? u_unreadColor : rgb);
}
`;var Jt=.85,Ge=8,se=Object.freeze({colors:0,values:1}),er=a(e=>Number.isInteger(e)?e.toFixed(1):String(e),"glslFloat"),mt=`
const int INK_MIX_COLORS = ${se.colors};
const int INK_MIX_VALUES = ${se.values};

vec3 linearOf(vec3 displayRgb) {
  return mix(displayRgb / 12.92, pow((displayRgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, displayRgb));
}

vec3 displayOf(vec3 linearRgb) {
  vec3 c = clamp(linearRgb, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`,zi=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA8; the alpha byte names the layer

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${X}
${ne}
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
${ae}
${Z}
${_t}
${mt}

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
`,Fi=`#version 300 es
precision highp float;

flat in vec3 v_sample;
flat in float v_deposit;
flat in float v_layer;
flat in float v_radiusPx;

layout(location = 0) out vec4 o_coloured;
layout(location = 1) out vec4 o_lower;
${K}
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
`,Gi=`#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
uniform ivec4 u_region;
uniform float u_readShare;

out vec4 o_block;

void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * ${Ge};
  float total = 0.0;
  float texels = 0.0;
  for (int y = 0; y < ${Ge}; y++) {
    for (int x = 0; x < ${Ge}; x++) {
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
`,Hi=`#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
// 1×1: (sum of S, sum of S ln(S/n)) over the pane's blocks.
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
${mt}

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
    ? u_strength * ${er(-Math.log(1-Jt))} / exp(typical.g / typical.r)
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
`;var tr=Object.freeze({field:"categorical"}),rr=Object.freeze({field:"none"}),wt=new WeakSet;function ji(e){if(e===null||typeof e!="object")throw new TypeError('An ink coloring is {field: "none" | "categorical" | "continuous", ...}.');if(wt.has(e))return e;let{field:t}=e;if(t==="none")return rr;if(t==="categorical")return tr;if(t!=="continuous")throw new RangeError(`An ink coloring's field is "none", "categorical" or "continuous", not ${String(t)}.`);let{cells:r,colorMap:o,readValues:i}=e;if(!Number.isSafeInteger(r)||r<0)throw new RangeError(`A continuous ink coloring names the cells it describes, a whole number, not ${String(r)}.`);if(typeof i!="function")throw new TypeError("A continuous ink coloring reads its cells' positions on the colour map through readValues().");if(!Array.isArray(o)||o.length<2)throw new TypeError("A continuous ink coloring's colour map is two stops or more.");let s=o.map((n,u)=>{if(n===null||typeof n!="object"||n.length!==3)throw new TypeError(`Colour map stop ${u} is three channels from 0 to 1.`);let c=Array.from(n);if(!c.every(f=>f>=0&&f<=1))throw new RangeError(`Colour map stop ${u} has a channel outside 0 to 1.`);return Object.freeze(c)}),l=Object.freeze({field:"continuous",cells:r,colorMap:Object.freeze(s),readValues:i});return wt.add(l),l}a(ji,"requireInkColoring");function Bi(e,t,r){return e.field==="continuous"&&e.cells===r?t:"colors"}a(Bi,"inkMixOf");function Wi(e){if(typeof e!="string"||!Object.hasOwn(se,e))throw new RangeError(`The ink mixes ${Object.keys(se).map(t=>`"${t}"`).join(" or ")}, not ${String(e)}.`);return e}a(Wi,"requireInkMix");function Yi(e){if(typeof e!="number"||!(Number.isFinite(e)&&e>0))throw new RangeError(`The ink's strength is a finite number above 0, not ${String(e)}.`);return e}a(Yi,"requireInkStrength");var Vi="values",qi=1;export{ne as a,kt as b,po as c,go as d,ae as e,yo as f,vo as g,xo as h,bo as i,So as j,Eo as k,Ao as l,Ro as m,Po as n,Io as o,nt as p,Co as q,Z as r,zo as s,Fo as t,Kt as u,Qt as v,gi as w,_i as x,mi as y,wi as z,yi as A,vi as B,xi as C,bi as D,dt as E,Si as F,Ei as G,Li as H,Ke as I,F as J,A as K,yr as L,Re as M,Pe as N,vr as O,Ct as P,oe as Q,or as R,ir as S,nr as T,Be as U,Xe as V,Et as W,Lt as X,ur as Y,Tt as Z,fr as _,hr as $,dr as aa,Ve as ba,ie as ca,pr as da,gr as ea,_e as fa,Nt as ga,Tr as ha,X as ia,Bo as ja,lt as ka,Wo as la,Yo as ma,Vo as na,qo as oa,Xo as pa,Ko as qa,Qo as ra,Zo as sa,Jo as ta,ct as ua,ei as va,Wt as wa,qt as xa,ti as ya,ri as za,oi as Aa,ii as Ba,ni as Ca,_t as Da,Pi as Ea,Sr as Fa,Nr as Ga,we as Ha,Me as Ia,Gr as Ja,Hr as Ka,$r as La,kr as Ma,Ur as Na,Ge as Oa,se as Pa,zi as Qa,Fi as Ra,Gi as Sa,Hi as Ta,tr as Ua,rr as Va,ji as Wa,Bi as Xa,Wi as Ya,Yi as Za,Vi as _a,qi as $a,Xr as ab,Kr as bb,Qr as cb,Gt as db,Zr as eb,Ht as fb,Jr as gb,ot as hb,io as ib,no as jb,ao as kb,lo as lb,so as mb,co as nb,uo as ob,fi as pb,hi as qb};
