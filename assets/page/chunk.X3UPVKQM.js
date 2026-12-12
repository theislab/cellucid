import{E as nr,Q as En,R as _n,y as So}from"./chunk.RNMXDR4W.js";import{a as Mn}from"./chunk.RGHTEMMN.js";import{s as vn}from"./chunk.25SVCL2J.js";import{d as xn,f as mt,g as wn,h as Et,n as Ct}from"./chunk.6NUMVZ2I.js";import{$a as bn,B as fn,E as un,F as hn,Hb as Fn,Kb as ir,P as or,S as dn,U as To,_a as gn,b as an,kb as Tn,nb as Sn,rb as $n,sb as kn,t as cn,tb as Rn,ub as _t,vb as On,w as ro,wb as $o,x as ot,za as pn,zb as zn}from"./chunk.OCROIPRL.js";import{b as An}from"./chunk.6WYIDSD3.js";import{b as je,e as q}from"./chunk.UPUR6UHT.js";import{D as At,K as ln,T as Mo,W as Ve,ea as rr,fa as mn,ha as no,ja as yn,m as sn,w as pt}from"./chunk.B75NT75Q.js";import{a}from"./chunk.BLB2Q6XA.js";var Ln=new Set(["orbit","planar","free"]),Ba=Object.freeze(["navigationMode","orbit","freefly"]),Ga=Object.freeze(["radius","targetRadius","theta","phi","target"]),ja=Object.freeze(["position","yaw","pitch"]);function ar(e,t){if(e===null||typeof e!="object"||Array.isArray(e)||Object.getPrototypeOf(e)!==Object.prototype)return!1;let o=0;for(let r in e)Object.hasOwn(e,r)&&o++;if(o!==t.length)return!1;for(let r=0;r<t.length;r++)if(!Object.prototype.propertyIsEnumerable.call(e,t[r]))return!1;return!0}a(ar,"hasExactKeys");function Cn(e){return Array.isArray(e)&&e.length===3&&Number.isFinite(e[0])&&Number.isFinite(e[1])&&Number.isFinite(e[2])}a(Cn,"isFiniteVec3");function ef(e){if(!Ln.has(e))throw new RangeError(`Navigation mode must be exactly "orbit", "planar", or "free"; received ${String(e)}.`);return e}a(ef,"assertNavigationMode");function Ua(e){if(!ar(e,Ba)||!Ln.has(e.navigationMode))return!1;let t=e.orbit,o=e.freefly;return!!(ar(t,Ga)&&Number.isFinite(t.radius)&&t.radius>0&&Number.isFinite(t.targetRadius)&&t.targetRadius>0&&Number.isFinite(t.theta)&&Number.isFinite(t.phi)&&Cn(t.target)&&ar(o,ja)&&Cn(o.position)&&Number.isFinite(o.yaw)&&Number.isFinite(o.pitch))}a(Ua,"isExactCameraState");function ut(e,t="Camera state"){if(!Ua(e))throw new TypeError(`${t} must contain an exact navigationMode plus complete orbit and freefly state.`);return e}a(ut,"assertCameraState");function tf(e,t="Camera state"){let o=ut(e,t);return{navigationMode:o.navigationMode,orbit:{radius:o.orbit.radius,targetRadius:o.orbit.targetRadius,theta:o.orbit.theta,phi:o.orbit.phi,target:[...o.orbit.target]},freefly:{position:[...o.freefly.position],yaw:o.freefly.yaw,pitch:o.freefly.pitch}}}a(tf,"cloneCameraState");function Pn(e,t){return e[0]===t[0]&&e[1]===t[1]&&e[2]===t[2]}a(Pn,"sameVec3");function of(e,t){let o=ut(e,"Compared camera state"),r=ut(t,"Compared camera state");return o.navigationMode!==r.navigationMode||!Pn(o.orbit.target,r.orbit.target)?!1:o.navigationMode==="free"?Pn(o.freefly.position,r.freefly.position)&&o.freefly.yaw===r.freefly.yaw&&o.freefly.pitch===r.freefly.pitch:o.orbit.radius===r.orbit.radius&&o.orbit.targetRadius===r.orbit.targetRadius&&o.orbit.theta===r.orbit.theta&&o.orbit.phi===r.orbit.phi}a(of,"cameraStatesHaveSamePose");var Ka=3,Wa=Math.PI/4,Xa=Math.PI/4;function rf(){let e=Ka,t=Wa,o=Xa,r=[0,0,0],i=[e*Math.sin(o)*Math.cos(t),e*Math.cos(o),e*Math.sin(o)*Math.sin(t)],n=[r[0]+i[0],r[1]+i[1],r[2]+i[2]],l=[-i[0]/e,-i[1]/e,-i[2]/e];return{orbit:{radius:e,theta:t,phi:o,target:r},freefly:{position:n,yaw:Math.atan2(l[2],l[0]),pitch:Math.asin(l[1])}}}a(rf,"createDefaultCameraPose");function Ya({navigationMode:e,target:t,radius:o,theta:r,phi:i}){if(e!=="orbit"&&e!=="planar")throw new RangeError(`An orbit pose is navigated by orbit or planar; received ${String(e)}.`);let n=e==="planar"?[0,0,o]:[o*Math.sin(i)*Math.cos(r),o*Math.cos(i),o*Math.sin(i)*Math.sin(r)],l=n.map(s=>-s/o);return ut({navigationMode:e,orbit:{radius:o,targetRadius:o,theta:r,phi:i,target:[t[0],t[1],t[2]]},freefly:{position:[t[0]+n[0],t[1]+n[1],t[2]+n[2]],yaw:Math.atan2(l[2],l[0]),pitch:Math.asin(Math.max(-1,Math.min(1,l[1])))}},"Orbit camera pose")}a(Ya,"cameraStateForOrbitPose");function nf(e){if(e.navigationMode==="free")return e;let{freefly:t}=Ya({navigationMode:e.navigationMode,target:e.orbit.target,radius:e.orbit.radius,theta:e.orbit.theta,phi:e.orbit.phi}),o=Math.max(1,e.orbit.radius),r=a((n,l)=>Math.abs(Math.atan2(Math.sin(n-l),Math.cos(n-l))),"angle");return t.position.every((n,l)=>Math.abs(n-e.freefly.position[l])<=1e-4*o)&&r(t.yaw,e.freefly.yaw)<=1e-4&&Math.abs(t.pitch-e.freefly.pitch)<=1e-4?e:{navigationMode:e.navigationMode,orbit:e.orbit,freefly:t}}a(nf,"cameraInStep");function In(e,t,o){if(!Number.isSafeInteger(e)||e<0)throw new RangeError(`An array of ${o}s holds a non-negative whole number of them.`);let r=new ArrayBuffer(e*t);return{capacity:e,floats:new Float32Array(r),bytes:new Uint8Array(r)}}a(In,"createInstanceRecords");function Nn(e,{noun:t,vertexSource:o,fragmentSource:r,corners:i,cornerSize:n,mode:l,instanceBytes:s,attributes:f}){let c=i.length/n,u=fn(e,o,r),h={mvpMatrix:e.getUniformLocation(u,"u_mvpMatrix"),viewportSize:e.getUniformLocation(u,"u_viewportSize"),pixelRatio:e.getUniformLocation(u,"u_pixelRatio")},y=e.createBuffer();if(y===null)throw ro(e,u),new Error(`The ${t} program could not allocate its shape.`);e.bindBuffer(e.ARRAY_BUFFER,y),e.bufferData(e.ARRAY_BUFFER,i,e.STATIC_DRAW),e.bindBuffer(e.ARRAY_BUFFER,null);let g=new Set;function v(d){if(u===null)throw new Error(`${d}: the ${t} program is gone.`)}a(v,"requireProgram");function _(d,m){if(!g.has(d))throw new Error(`${m}: the batch is not one of this program's.`)}return a(_,"requireBatch"),{createBatch(){v(`A ${t} batch`);let d=e.createVertexArray(),m=e.createBuffer();if(d===null||m===null)throw d!==null&&e.deleteVertexArray(d),m!==null&&e.deleteBuffer(m),new Error(`A ${t} batch could not allocate its buffers.`);e.bindVertexArray(d),e.bindBuffer(e.ARRAY_BUFFER,y),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,n,e.FLOAT,!1,0,0),e.bindBuffer(e.ARRAY_BUFFER,m);for(let{location:M,size:x,offset:A,bytes:S=!1}of f)e.enableVertexAttribArray(M),e.vertexAttribPointer(M,x,S?e.UNSIGNED_BYTE:e.FLOAT,S,s,A),e.vertexAttribDivisor(M,1);e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);let E={vao:d,buffer:m,bufferBytes:0,count:0};return g.add(E),E},uploadBatch(d,m,E){if(_(d,`A ${t} upload`),!Number.isSafeInteger(E)||E<0||E>m.capacity)throw new RangeError(`A ${t} upload takes up to ${pt(m.capacity,t)}; received ${E}.`);let M=E*s;e.bindBuffer(e.ARRAY_BUFFER,d.buffer),M>d.bufferBytes?(e.bufferData(e.ARRAY_BUFFER,m.bytes,e.DYNAMIC_DRAW,0,M),d.bufferBytes=M):M>0&&e.bufferSubData(e.ARRAY_BUFFER,0,m.bytes,0,M),e.bindBuffer(e.ARRAY_BUFFER,null),d.count=E},drawBatch(d,m){return _(d,`A ${t} draw`),v(`A ${t} draw`),d.count===0?0:(e.useProgram(u),un(e),e.disable(e.DEPTH_TEST),e.uniformMatrix4fv(h.mvpMatrix,!1,m.mvpMatrix),e.uniform2f(h.viewportSize,m.viewportWidth,m.viewportHeight),e.uniform1f(h.pixelRatio,m.devicePixelRatio),e.bindVertexArray(d.vao),e.drawArraysInstanced(e[l],0,c,d.count),e.bindVertexArray(null),e.enable(e.DEPTH_TEST),d.count)},deleteBatch(d){_(d,`A ${t} batch's deletion`),g.delete(d),d.vao!==null&&e.deleteVertexArray(d.vao),d.buffer!==null&&e.deleteBuffer(d.buffer),d.vao=null,d.buffer=null,d.bufferBytes=0,d.count=0},dispose(){for(let d of[...g])this.deleteBatch(d);y!==null&&e.deleteBuffer(y),y=null,u!==null&&ro(e,u),u=null},handleContextLost(){for(let d of g)d.vao=null,d.buffer=null,d.bufferBytes=0,d.count=0;g.clear(),y=null,u=null}}}a(Nn,"createInstancedProgram");var Ro=36,Ha=Ro/4,ko=3,Dn=24,Bn=28,Gn=32,lr=Object.freeze([0,0,0,0]),Va=`#version 300 es
precision highp float;

// Location 0 explicitly: a draw whose attribute 0 is not an enabled array
// makes Firefox on desktop OpenGL emulate one per vertex, at real cost.
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec3 a_center;
// radius, stroke, halo: CSS pixels.
layout(location = 2) in vec3 a_shape;
layout(location = 3) in vec4 a_fill;
layout(location = 4) in vec4 a_stroke;
layout(location = 5) in vec4 a_halo;

uniform mat4 u_mvpMatrix;
// The pane's framebuffer, in device pixels.
uniform vec2 u_viewportSize;
// Device pixels a CSS pixel.
uniform float u_pixelRatio;
${cn}
out vec2 v_offset;
flat out vec3 v_shape;
flat out vec4 v_fill;
flat out vec4 v_stroke;
flat out vec4 v_halo;

void main() {
  vec4 clip = u_mvpMatrix * vec4(a_center, 1.0);
  if (isUnplacedPosition(a_center) || clip.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 shape = a_shape * u_pixelRatio;
  // The quad reaches one pixel past the halo, where the outer edge fades out.
  vec2 offset = a_corner * (shape.x + shape.z + 1.0);
  gl_Position = vec4(clip.xy + offset / u_viewportSize * 2.0 * clip.w, 0.0, clip.w);
  v_offset = offset;
  v_shape = shape;
  v_fill = a_fill;
  v_stroke = a_stroke;
  v_halo = a_halo;
}
`,Za=`#version 300 es
precision highp float;

in vec2 v_offset;
flat in vec3 v_shape;
flat in vec4 v_fill;
flat in vec4 v_stroke;
flat in vec4 v_halo;
out vec4 outColor;

// How much of the band [inner, outer] (device pixels from the centre) covers
// this pixel: 1 inside, 0 outside, linear over the pixel across each edge.
float band(float distance, float inner, float outer) {
  return clamp(outer - distance + 0.5, 0.0, 1.0) * clamp(distance - inner + 0.5, 0.0, 1.0);
}

// src over dst, dst premultiplied.
vec4 over(vec4 dst, vec4 src, float coverage) {
  float alpha = src.a * coverage;
  return vec4(src.rgb * alpha + dst.rgb * (1.0 - alpha), alpha + dst.a * (1.0 - alpha));
}

void main() {
  float distance = length(v_offset);
  float radius = v_shape.x;
  float stroke = v_shape.y;
  float halo = v_shape.z;
  float inner = radius - stroke;
  vec4 color = vec4(0.0);
  color = over(color, v_halo, band(distance, inner - halo, radius + halo));
  color = over(color, v_stroke, band(distance, inner, radius));
  color = over(color, v_fill, band(distance, -1.0, inner));
  if (color.a <= 0.0) discard;
  // Straight alpha, as the scene's blending takes it.
  outColor = vec4(color.rgb / color.a, color.a);
}
`;function pf(e){return In(e,Ro,"disc")}a(pf,"createDiscInstances");function sr(e,t,o,r){if(o===null||typeof o!="object"||o.length!==4)throw new TypeError(`A disc's ${r} is four bytes, RGBA.`);for(let i=0;i<4;i++){let n=o[i];if(!Number.isInteger(n)||n<0||n>255)throw new RangeError(`A disc's ${r} is four bytes, RGBA, from 0 to 255.`);e[t+i]=n}}a(sr,"writeColor");function mf(e,t,o){if(!Number.isSafeInteger(t)||t<0||t>=e.capacity)throw new RangeError(`Disc ${t} is outside the ${e.capacity} discs of its array.`);let{radius:r,stroke:i,halo:n}=o;if(!(r>0&&i>=0&&i<=r&&n>=0&&Number.isFinite(r+i+n)))throw new RangeError("A disc has a positive radius, a stroke no wider than it and a non-negative halo.");let l=e.floats,s=t*Ha;l[s]=o.x,l[s+1]=o.y,l[s+2]=o.z,l[s+ko]=r,l[s+ko+1]=i,l[s+ko+2]=n;let f=t*Ro;sr(e.bytes,f+Dn,o.fill,"fill"),sr(e.bytes,f+Bn,o.strokeColor,"stroke"),sr(e.bytes,f+Gn,o.haloColor,"halo")}a(mf,"writeDisc");function yf(e){return Nn(e,{noun:"disc",vertexSource:Va,fragmentSource:Za,corners:new Float32Array([-1,-1,1,-1,-1,1,1,1]),cornerSize:2,mode:"TRIANGLE_STRIP",instanceBytes:Ro,attributes:[{location:1,size:3,offset:0},{location:2,size:3,offset:ko*4},{location:3,size:4,offset:Dn,bytes:!0},{location:4,size:4,offset:Bn,bytes:!0},{location:5,size:4,offset:Gn,bytes:!0}]})}a(yf,"createDiscProgram");var jn=Object.freeze(["connectivities","tree","transitions"]),Af=Object.freeze({edges:"connectivities",threshold:.01,nodeSize:1,edgeWidth:1,opacity:.85}),qa=4,Ja=14,Un=1.25,Qa=2.5,es=.75,ts=6,Kn=.35,os=4,rs=2.5,ns=.45,Wn=Object.freeze({light:Object.freeze([48,53,60]),dark:Object.freeze([215,219,224])});function Yn(e){if(e===null||typeof e!="object"||e.length!==3)throw new TypeError("A surface's background is three numbers, RGB from 0 to 1.");for(let o=0;o<3;o++){let r=e[o];if(!(r>=0&&r<=1))throw new RangeError("A surface's background is three numbers, RGB from 0 to 1.")}return pn(e)[0]===0?Wn.light:Wn.dark}a(Yn,"pagaInk");var Hn=new WeakSet;function Vn(e){return typeof e=="object"&&e!==null&&Hn.has(e)}a(Vn,"isPagaPlan");function is(e){if(e===null||typeof e!="object")throw new TypeError("A PAGA plan's style is an object.");let{edges:t,threshold:o,nodeSize:r,edgeWidth:i,opacity:n}=e;if(!jn.includes(t))throw new RangeError(`A PAGA plan draws one of ${jn.join(", ")}; received ${String(t)}.`);if(!(Number.isFinite(o)&&o>=0))throw new RangeError("A PAGA plan's threshold is a finite number of at least 0.");for(let[l,s]of[["node size",r],["edge width",i]])if(!(Number.isFinite(s)&&s>0))throw new RangeError(`A PAGA plan's ${l} is a finite number above 0.`);if(!(n>0&&n<=1))throw new RangeError("A PAGA plan's opacity is above 0 and at most 1.");return Object.freeze({edges:t,threshold:o,nodeSize:r,edgeWidth:i,opacity:n})}a(is,"requireStyle");function Xn(e,t,o){if(e===null)return null;if(typeof e!="object"||e.length!==t)throw new RangeError(`A PAGA plan's ${o} hold one number a group, ${t}.`);for(let r=0;r<t;r++)if(!(Number.isFinite(e[r])&&e[r]>=0))throw new RangeError(`A PAGA plan's ${o} hold a finite number of at least 0 a group; group ${r} holds ${e[r]}.`);return e}a(Xn,"requireCounts");function as(e,t){if(e===null||typeof e!="object"||e.length!==3)throw new TypeError(`Group ${t}'s color is three bytes, RGB.`);for(let o=0;o<3;o++){let r=e[o];if(!Number.isInteger(r)||r<0||r>255)throw new RangeError(`Group ${t}'s color is three bytes, RGB, from 0 to 255.`)}return Object.freeze([e[0],e[1],e[2],255])}a(as,"requireRgb");var ss=a(e=>Math.min(1,Math.max(0,e)),"unitWeight");function ls(e,t){if(t==="transitions"){let r=e.transitions;if(r===null)throw new RangeError("This graph of groups records no transitions.");return{a:r.from,b:r.to,w:r.w,arrow:!0}}let o=t==="tree"?e.tree:e.connectivities;if(o===null)throw new RangeError("This graph of groups records no tree.");return{...o,arrow:!1}}a(ls,"edgesOfKind");function Ef({record:e,categories:t,centroids:o,sizes:r,colors:i,visibleCounts:n,style:l,layoutKey:s,dimension:f}){let c=e?.n;if(!Number.isSafeInteger(c)||c<1)throw new TypeError("A PAGA plan is made of a graph of at least one group.");if(!Array.isArray(t))throw new TypeError("A PAGA plan's categories are its groups field's, an array.");if(t.length!==c)throw new RangeError(`A PAGA plan's record has ${pt(c,"group")} and its groups field ${pt(t.length,"category","categories")}: only a record aligned with its field is drawn.`);if(typeof s!="string"||s.length===0)throw new TypeError("A PAGA plan names the layout its centroids are of.");if(f!==1&&f!==2&&f!==3)throw new RangeError("A PAGA plan's view has 1, 2 or 3 dimensions.");let u=is(l),h=Xn(r,c,"sizes"),y=Xn(n,c,"visible counts");if(!Array.isArray(i)||i.length!==c)throw new RangeError(`A PAGA plan's colors are one a group, ${c}.`);let g=i.map(as),v=new Map(t.map((w,k)=>[w,k]));if(v.size!==c)throw new RangeError("A PAGA plan's categories are distinct.");let _=new Array(c);for(let w of o){let k=v.get(w.category);if(k===void 0)throw new RangeError(`A centroid names the category ${String(w.category)}, which the groups field does not hold.`);if(_[k]!==void 0)throw new RangeError(`Two centroids name the category ${String(w.category)}.`);let N=[0,0,0];if(w.position?.length!==f)throw new RangeError(`A centroid of a ${f}-dimensional view has ${f} numbers.`);for(let L=0;L<f;L++){let Y=w.position[L];if(!Number.isFinite(Y))throw new RangeError(`The centroid of ${String(w.category)} is not a finite position.`);N[L]=Y}if(!(Number.isSafeInteger(w.n_points)&&w.n_points>=0))throw new RangeError(`The centroid of ${String(w.category)} holds no count of cells: ${w.n_points}.`);_[k]={position:N,cells:w.n_points}}let d=a(w=>h!==null?h[w]:_[w]?.cells??0,"cellsOf"),m=0;for(let w=0;w<c;w++)m=Math.max(m,d(w));let E=[],M=new Int32Array(c).fill(-1);for(let w=0;w<c;w++){let k=_[w];if(k===void 0)continue;let N=m>0?d(w)/m:0;M[w]=E.length,E.push(Object.freeze({group:w,position:Object.freeze(k.position),radiusPx:u.nodeSize*(qa+Ja*Math.sqrt(N)),rgba:g[w],hollow:y!==null&&y[w]===0}))}let x=ls(e,u.edges),A=Math.fround(u.threshold),S=[],$=0;for(let w=0;w<x.w.length;w++){let k=x.w[w];if(!(k>=A))continue;let N=x.a[w],L=x.b[w];if(!(N<c&&L<c))throw new RangeError(`An edge of this graph names a group outside its ${c}.`);let Y=M[N],B=M[L];if(Y<0||B<0){$+=1;continue}let U=ss(k),P=u.edgeWidth*Math.max(es,ts*U),F=E[Y].hollow||E[B].hollow,C=x.arrow?os+rs*P:0;S.push(Object.freeze({a:Y,b:B,weight:k,widthPx:P,alpha:u.opacity*(Kn+(1-Kn)*U)*(F?.5:1),arrow:x.arrow,headLengthPx:C,headHalfWidthPx:C*ns}))}let I=Object.freeze({layoutKey:s,dimension:f,style:u,nodes:Object.freeze(E),edges:Object.freeze(S),dropped:Object.freeze({groups:c-E.length,edges:$})});return Hn.add(I),I}a(Ef,"planPagaGraph");function Zn(e,t){let o=[t[0],t[1],t[2],255];return e.hollow?{radius:e.radiusPx,stroke:Math.min(Qa,e.radiusPx),halo:Un,fill:lr,strokeColor:e.rgba,haloColor:o}:{radius:e.radiusPx,stroke:Math.min(Un,e.radiusPx),halo:0,fill:e.rgba,strokeColor:o,haloColor:lr}}a(Zn,"pagaNodeDisc");function qn(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("A node order holds a non-negative whole number of nodes.");return{capacity:e,order:new Uint32Array(e),depth:new Float64Array(e),spare:new Uint32Array(e)}}a(qn,"createPagaNodeOrder");function Jn(e,t,o){let r=e.nodes.length;if(r>o.capacity)throw new RangeError(`A node order of ${pt(o.capacity,"node")} cannot order ${r}.`);let{order:i,depth:n}=o;for(let c=0;c<r;c++)i[c]=c;if(e.dimension<3)return i;let l=t;for(let c=0;c<r;c++){let u=e.nodes[c].position,h=u[0],y=u[1],g=u[2],v=l[3]*h+l[7]*y+l[11]*g+l[15];n[c]=v>0?(l[2]*h+l[6]*y+l[10]*g+l[14])/v:1/0}let s=i,f=o.spare;for(let c=1;c<r;c*=2){for(let h=0;h<r;h+=2*c){let y=Math.min(h+c,r),g=Math.min(h+2*c,r),v=h,_=y;for(let d=h;d<g;d++)v<y&&(_>=g||n[s[v]]>=n[s[_]])?f[d]=s[v++]:f[d]=s[_++]}let u=s;s=f,f=u}if(s!==i)for(let c=0;c<r;c++)i[c]=s[c];return i}a(Jn,"orderPagaNodes");var Oo={wide:1.3,upper:.85,lowerOrDigit:.7,narrow:.45},cs=1.1;function fs(e,t,o=400){let r=0;for(let i of String(e??""))/[MWmw@%&]/.test(i)||i.codePointAt(0)>126?r+=Oo.wide:/[A-Z]/.test(i)?r+=Oo.upper:/[a-z0-9]/.test(i)?r+=Oo.lowerOrDigit:r+=Oo.narrow;return r*t*(o>=600?cs:1)}a(fs,"estimateTextWidth");var zo=null,cr="";function us(){if(zo!==null)return zo;if(typeof OffscreenCanvas!="function")return null;let e=null;try{e=new OffscreenCanvas(1,1).getContext("2d")}catch{return null}return e===null||typeof e.measureText!="function"?null:(zo=e,cr="",zo)}a(us,"canvasContext");function io(e){let t=String(e||"Arial, Helvetica, sans-serif");return(o,r,i=400)=>{let n=us();if(n===null)return fs(o,r,i);let l=`${i===400?"":`${i} `}${r}px ${t}`;return l!==cr&&(n.font=l,cr=l),n.measureText(String(o??"")).width}}a(io,"figureTextMeasure");function Fo(e,t,o,r){let i=[];for(let n of String(e).split(" ")){let l=i.length-1;l>=0&&r(`${i[l]} ${n}`,o)<=t?i[l]=`${i[l]} ${n}`:i.push(n)}return i}a(Fo,"wrapWords");var hs="velocity-overlay-enabled",ds="toggle-connectivity";function Qn(e){if(e===null||typeof e!="object"||typeof e.getElementById!="function")return null;let t=e.getElementById(hs);return t===null||typeof t!="object"||typeof t.checked!="boolean"?null:t.checked}a(Qn,"readVelocityOverlayEnabled");var ps=Object.freeze({connectivities:Object.freeze(["edge","edges"]),tree:Object.freeze(["tree edge","tree edges"]),transitions:Object.freeze(["transition","transitions"])});function fr({edges:e,threshold:t},o=null){let r=ps[e];if(r===void 0)throw new RangeError(`A PAGA graph draws edges of a kind it knows; received ${String(e)}.`);return`${o===null?r[1]:pt(o,r[0],r[1])} ≥ ${At(t)}`}a(fr,"pagaEdgesText");function kf(e){return`The PAGA graph ${e.name} of ${e.groups} is drawn as on screen: ${pt(e.nodes,"group")}, ${fr(e,e.drawnEdges)}.`}a(kf,"pagaDrawnText");var ms="paga-overlay-enabled";function ys(e){if(e===null||typeof e!="object"||typeof e.getElementById!="function")return null;let t=e.getElementById(ms);return t===null||typeof t!="object"||typeof t.checked!="boolean"?null:t.checked}a(ys,"readPagaOverlayEnabled");var gs="velocity-field",bs="velocity-colormap";function Rf(e){let t=xs(e);if(t===null)return null;let o=e.getElementById(bs);if(o===null||typeof o!="object"||typeof o.value!="string"||o.value.length===0)throw new TypeError("The vector field's color scheme control cannot be read.");return{fieldId:t,colormapId:o.value}}a(Rf,"readShownVectorFieldOverlay");function xs(e){if(Qn(e)!==!0)return null;let t=e.getElementById(gs);return t===null||typeof t!="object"||typeof t.value!="string"?null:t.value.length>0?t.value:null}a(xs,"readShownVectorFieldId");function Of({documentRef:e,connectivityVisible:t}){if(typeof t!="boolean")throw new TypeError("Figure export overlay fidelity requires an exact connectivity visibility boolean.");let o=[];return t&&o.push({title:"Connectivity overlay not exported",detail:'Connectivity edges are enabled in the viewer, but figure export renders the point layer only, so the exported figure would omit the edges the active view shows. Turn "Show connectivity edges" off before exporting.',fix:{label:"edges",controlId:ds}}),Qn(e)===null&&o.push({title:"Velocity overlay state unavailable",detail:"Figure export draws the point layer only, and the velocity-overlay control could not be read, so whether the viewer is drawing a vector field cannot be confirmed. Reload the page and export again."}),ys(e)===null&&o.push({title:"PAGA overlay state unavailable",detail:"The PAGA graph's control could not be read, so whether the viewer is drawing the graph, which the figure draws as the screen does, cannot be confirmed. Reload the page and export again."}),o}a(Of,"buildOverlayFidelityWarnings");var ur=Object.freeze(["categories","groups","name","plan"]);function ei(e,t,o){if(e===null)return null;if(e===void 0||typeof e!="object"||Array.isArray(e))throw new TypeError(`${o} must be a view's PAGA graph or null.`);let r=Object.keys(e).sort();if(r.length!==ur.length||r.some((f,c)=>f!==ur[c]))throw new TypeError(`${o} must have exactly ${ur.join(", ")}.`);let{plan:i,name:n,groups:l,categories:s}=e;if(!Vn(i))throw new TypeError(`${o}.plan must be a plan the PAGA overlay draws (planPagaGraph).`);if(i.dimension!==t)throw new RangeError(`${o}.plan is of a ${i.dimension}-dimensional view; its view has ${t}.`);for(let[f,c]of[["name",n],["groups",l]])if(typeof c!="string"||c.length===0)throw new TypeError(`${o}.${f} must be a non-empty string.`);if(!Array.isArray(s)||i.nodes.some(f=>f.group>=s.length))throw new TypeError(`${o}.categories must name every group of its plan.`);return e}a(ei,"assertFigurePagaGraph");var hr=a((e,t)=>So(e.categories[t]),"groupName");function ti(e){let{plan:t}=e;return{name:e.name,groups:e.groups,edges:t.style.edges,threshold:t.style.threshold,nodes:t.nodes.length,drawnEdges:t.edges.length}}a(ti,"pagaProvenance");function dr(e){return{label:`PAGA graph: ${e.name} of ${e.groups}, ${fr(e.plan.style)}`}}a(dr,"pagaLegendKey");function ws(e,t){if(e==="transparent")return[1,1,1];let o=Et(t);if(o===null)throw new TypeError("A figure's PAGA graph needs its paper as an exact #RRGGBB color.");return o}a(ws,"paperOf");var Co=a(e=>`rgb(${e[0]},${e[1]},${e[2]})`,"cssOf");function oi({graph:e,renderState:t,plotRect:o,crop:r=null,background:i,backgroundColor:n,leastLine:l=0}){if(!(Number.isFinite(l)&&l>=0))throw new TypeError("A figure's PAGA graph takes the least width of a line as plot units, 0 or more (leastLine).");let{plan:s}=e,{source:f,scale:c}=_t({renderState:t,plotRect:o,crop:r}),u=t.backdrop?.pixelRatio;if(!(Number.isFinite(u)&&u>0))throw new TypeError("A figure's PAGA graph needs its pane's device pixels a CSS pixel (renderState.backdrop.pixelRatio).");let h=u*c,y=Yn(ws(i,n)),g=Co(y),v=t.mvpMatrix,_=s.nodes.length,d=new Float64Array(_*2),m=new Uint8Array(_),E=new Float64Array(3);for(let S=0;S<_;S++){let[$,I,w]=s.nodes[S].position;$o(v,f,$,I,w,E)&&(m[S]=1,d[S*2]=o.x+E[0]*c,d[S*2+1]=o.y+E[1]*c)}let M=[];for(let S of s.edges){if(!m[S.a]||!m[S.b])continue;let $=d[S.a*2],I=d[S.a*2+1],w=d[S.b*2],k=d[S.b*2+1],N=s.nodes[S.a].radiusPx*h,L=s.nodes[S.b].radiusPx*h,Y=S.headLengthPx*h,B=Math.hypot(w-$,k-I);if(B<=N+L+Y)continue;let U=(w-$)/B,P=(k-I)/B,F=L+Y,C=S.headHalfWidthPx*h;M.push({x0:$+U*N,y0:I+P*N,x1:w-U*F,y1:k-P*F,width:Math.max(S.widthPx*u*c,c,l),opacity:Math.round(S.alpha*255)/255,head:S.arrow?[w-U*L,k-P*L,w-U*F-P*C,k-P*F+U*C,w-U*F+P*C,k-P*F-U*C]:null,from:hr(e,s.nodes[S.a].group),to:hr(e,s.nodes[S.b].group),arrow:S.arrow})}let x=[],A=Jn(s,v,qn(_));for(let S=0;S<_;S++){let $=A[S];if(!m[$])continue;let I=s.nodes[$],w=Zn(I,y),k=Math.max(w.stroke*h,l);x.push({x:d[$*2],y:d[$*2+1],radius:Math.max(w.radius*h,k),stroke:k,halo:w.halo>0?Math.max(w.halo*h,l):0,fill:w.fill[3]===0?null:Co(w.fill),strokeColor:Co(w.strokeColor),haloColor:w.halo>0&&w.haloColor[3]>0?Co(w.haloColor):null,group:hr(e,I.group),hollow:I.hollow})}return{ink:g,edges:M,nodes:x,key:dr(e)}}a(oi,"planPagaFigure");var Se=a(e=>e.toFixed(2),"f"),vs=a(e=>`${e.from} ${e.arrow?"→":"–"} ${e.to}`,"edgeName");function ri(e,{plotRect:t,fontFamily:o,fontSizePx:r}){let i=io(o),n=Math.max(8,r*.85),l=n*.5,s=n*2.2,f=t.width-l*4-s,c=e.key.label,u=i(c,n)<=f?[c]:Fo(c,f,n,i),h=s+Math.max(...u.map(d=>i(d,n)))+l*2,y=n*(1.4*(u.length-1)+1.2)+l*2,g=t.x+l,v=Math.max(t.y+l,t.y+t.height-y-l),_=v+l+n;return{lines:u,size:n,pad:l,glyph:s,x:g,y:v,width:h,height:y,firstBaseline:_,glyphY:_-n*.35}}a(ri,"planInPlotKey");function ni(e){let t=e.size*.28,o=e.x+e.pad+t,r=e.x+e.pad+e.size*1.6-t;return{r:t,x0:o,x1:r,y:e.glyphY}}a(ni,"glyphShapes");function As(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i,inPlotKey:n}){if(typeof n!="boolean")throw new TypeError("A PAGA graph is drawn with its key in the plot or in the legend (inPlotKey).");let l=['<g class="cellucid-paga">'],s=q(e.ink);for(let f of e.edges){let c=f.opacity.toFixed(4);l.push(`<g data-edge="${q(vs(f))}"><line x1="${Se(f.x0)}" y1="${Se(f.y0)}" x2="${Se(f.x1)}" y2="${Se(f.y1)}" stroke="${s}" stroke-width="${Se(f.width)}" stroke-opacity="${c}"/>`+(f.head===null?"":`<polygon points="${f.head.map(Se).join(" ")}" fill="${s}" fill-opacity="${c}"/>`)+"</g>")}for(let f of e.nodes){let c=Se(f.radius-f.stroke/2);l.push(`<g data-group="${q(f.group)}">`+(f.haloColor===null?"":`<circle cx="${Se(f.x)}" cy="${Se(f.y)}" r="${c}" fill="none" stroke="${q(f.haloColor)}" stroke-width="${Se(f.stroke+f.halo*2)}"/>`)+`<circle cx="${Se(f.x)}" cy="${Se(f.y)}" r="${c}" fill="${f.fill===null?"none":q(f.fill)}" stroke="${q(f.strokeColor)}" stroke-width="${Se(f.stroke)}"/></g>`)}if(l.push("</g>"),n){let f=ri(e,{plotRect:t,fontFamily:r,fontSizePx:i}),c=ni(f),u=f.x+f.pad+f.glyph;l.push(`<g class="cellucid-paga-key" font-family="${q(r)}" font-size="${Se(f.size)}"><rect x="${Se(f.x)}" y="${Se(f.y)}" width="${Se(f.width)}" height="${Se(f.height)}" rx="${Se(f.size*.3)}" fill="${q(o.surface)}" fill-opacity="0.85" stroke="${q(o.frame)}"/><line x1="${Se(c.x0)}" y1="${Se(c.y)}" x2="${Se(c.x1)}" y2="${Se(c.y)}" stroke="${q(o.surfaceInk)}" stroke-width="${Se(Math.max(1,f.size*.12))}"/>`+[c.x0,c.x1].map(h=>`<circle cx="${Se(h)}" cy="${Se(c.y)}" r="${Se(c.r)}" fill="${q(o.surface)}" stroke="${q(o.surfaceInk)}" stroke-width="${Se(Math.max(1,f.size*.1))}"/>`).join("")+f.lines.map((h,y)=>`<text x="${Se(u)}" y="${Se(f.firstBaseline+y*f.size*1.4)}" fill="${q(o.surfaceInk)}">${q(h)}</text>`).join("")+"</g>")}return l.join("")}a(As,"renderSvgPaga");function Es(e,t,{plotRect:o,ink:r,fontFamily:i,fontSizePx:n,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A PAGA graph is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.clip(),e.lineCap="butt",e.strokeStyle=t.ink,e.fillStyle=t.ink;for(let s of t.edges)e.globalAlpha=s.opacity,e.lineWidth=s.width,e.beginPath(),e.moveTo(s.x0,s.y0),e.lineTo(s.x1,s.y1),e.stroke(),s.head!==null&&(e.beginPath(),e.moveTo(s.head[0],s.head[1]),e.lineTo(s.head[2],s.head[3]),e.lineTo(s.head[4],s.head[5]),e.closePath(),e.fill());e.globalAlpha=1;for(let s of t.nodes){let f=s.radius-s.stroke/2;s.haloColor!==null&&(e.strokeStyle=s.haloColor,e.lineWidth=s.stroke+s.halo*2,e.beginPath(),e.arc(s.x,s.y,f,0,Math.PI*2),e.stroke()),e.beginPath(),e.arc(s.x,s.y,f,0,Math.PI*2),s.fill!==null&&(e.fillStyle=s.fill,e.fill()),e.strokeStyle=s.strokeColor,e.lineWidth=s.stroke,e.stroke()}if(l){let s=ri(t,{plotRect:o,fontFamily:i,fontSizePx:n}),f=ni(s);e.globalAlpha=.85,e.fillStyle=r.surface,e.fillRect(s.x,s.y,s.width,s.height),e.globalAlpha=1,e.strokeStyle=r.frame,e.lineWidth=1,e.strokeRect(s.x,s.y,s.width,s.height),e.strokeStyle=r.surfaceInk,e.lineWidth=Math.max(1,s.size*.12),e.beginPath(),e.moveTo(f.x0,f.y),e.lineTo(f.x1,f.y),e.stroke(),e.lineWidth=Math.max(1,s.size*.1),e.fillStyle=r.surface;for(let c of[f.x0,f.x1])e.beginPath(),e.arc(c,f.y,f.r,0,Math.PI*2),e.fill(),e.stroke();e.fillStyle=r.surfaceInk,e.font=`${s.size}px ${i}`,e.textBaseline="alphabetic",e.textAlign="left",s.lines.forEach((c,u)=>e.fillText(c,s.x+s.pad+s.glyph,s.firstBaseline+u*s.size*1.4))}e.restore()}a(Es,"drawCanvasPaga");function Gf({data:e,renderState:t,plotRect:o,crop:r,background:i,backgroundColor:n,leastLine:l,ink:s,fontFamily:f,fontSizePx:c,inPlotKey:u}){if(e.paga===null||e.paga===void 0)return"";let h=oi({graph:e.paga,renderState:t,plotRect:o,crop:r,background:i,backgroundColor:n,leastLine:l});return As(h,{plotRect:o,ink:s,fontFamily:f,fontSizePx:c,inPlotKey:u})}a(Gf,"pagaSvgOf");function jf(e,{data:t,renderState:o,plotRect:r,crop:i,background:n,backgroundColor:l,leastLine:s,ink:f,fontFamily:c,fontSizePx:u,inPlotKey:h}){if(t.paga===null||t.paga===void 0)return;let y=oi({graph:t.paga,renderState:o,plotRect:r,crop:i,background:n,backgroundColor:l,leastLine:s});Es(e,y,{plotRect:r,ink:f,fontFamily:c,fontSizePx:u,inPlotKey:h})}a(jf,"drawCanvasPagaOf");var tt=Object.freeze({base:1,ratio:5,fadeInFraction:.6}),yr=Object.freeze({floor:Object.freeze({minCellCssPx:22,maxFamilySpacing:2.5}),backdrop:Object.freeze({minCellCssPx:16,maxFamilySpacing:1/0})}),Mt=Object.freeze({lineWidthCssPx:1,majorLineWidthCssPx:1,dotRadiusCssPx:1.05,majorDotRadiusCssPx:1.3}),qe=Object.freeze({floorClearance:.12,innerRadius:2.6,outerRadius:8.5,grazingFadeStart:.035,grazingFadeEnd:.2,clearanceFade:.06,poolReach:1.8,poolRoundness:.4}),Wf=.3,gr=Object.freeze({studio:Object.freeze({surface:Object.freeze([236,236,236]),glow:Object.freeze([246,246,246]),ink:Object.freeze([96,96,96]),lineMinorAlpha:.15,lineMajorAlpha:.28,dotMinorAlpha:.32,dotMajorAlpha:.42,poolAlpha:.09}),"studio-dark":Object.freeze({surface:Object.freeze([17,17,17]),glow:Object.freeze([27,27,27]),ink:Object.freeze([200,200,200]),lineMinorAlpha:.12,lineMajorAlpha:.22,dotMinorAlpha:.26,dotMajorAlpha:.34,poolAlpha:.09})});function ao(e){return[e[0]/255,e[1]/255,e[2]/255]}a(ao,"studioColor01");function Pt(e,t,o){let r=Math.max(0,Math.min(1,(o-e)/(t-e)));return r*r*(3-2*r)}a(Pt,"smoothstep");function _s(e,t,o){let r=e.minCellCssPx,i=e.maxFamilySpacing;return{presence:Pt(r*tt.fadeInFraction,r,o)*(i===1/0?1:1-Pt(i*.5,i,t)),majorness:Pt(r,r*tt.ratio,o)}}a(_s,"studioFamilyWeights");function br(e){return tt.base*tt.ratio**e}a(br,"studioFamilySpacing");function ii(e,t,o){return Math.floor(Math.log(t*e.minCellCssPx*o/tt.base)/Math.log(tt.ratio))}a(ii,"studioFamilyLevel");function xr({surface:e,coarsestLevel:t,level:o,footprint:r,pixelRatio:i,minorAlpha:n,majorAlpha:l}){let s=0,f=0;for(let c=o;c<=Math.min(t,o+2);c++){let u=br(c),h=_s(e,u,u/r/i),y=h.presence*(n+(l-n)*h.majorness);y>s&&(s=y,f=h.majorness)}return{strength:s,majorness:f}}a(xr,"studioMarkStrength");function Po(e){return 1-Pt(0,1,e)}a(Po,"studioFalloff");function ai(e){return 1-Pt(qe.innerRadius,qe.outerRadius,e)}a(ai,"studioStageFade");function Lo(e){return Pt(qe.grazingFadeStart,qe.grazingFadeEnd,e)}a(Lo,"studioGrazingFade");function Io(e){return Pt(0,qe.clearanceFade,e)}a(Io,"studioClearanceFade");function Xf(e,t){return e<3||t==="planar"?1:0}a(Xf,"studioSurfacePlanarity");function si(e,t){return t.floor=1-e,t.backdrop=e,t}a(si,"resolveStudioSurfaceWeights");function Yf(e,t,o){let r=e===null?-1:e.min[1];return o.floorY=r-qe.floorClearance,o.flat=t<3,o.stageX=e===null?0:(e.min[0]+e.max[0])*.5,o.stageZ=e===null?0:(e.min[2]+e.max[2])*.5,o.centerY=e===null?0:(e.min[1]+e.max[1])*.5,o.extentX=e===null?1:(e.max[0]-e.min[0])*.5,o.extentY=e===null?1:(e.max[1]-e.min[1])*.5,o.extentZ=e===null?1:(e.max[2]-e.min[2])*.5,o}a(Yf,"resolveStudioPaneGeometry");function li(e,t,o){if(t.flat)return o.normalX=0,o.normalY=0,o.normalZ=-1,o.offset=-t.stageZ,o.uX=1,o.uY=0,o.uZ=0,o.vX=0,o.vY=1,o.vZ=0,o;let r=-e[2],i=-e[6],n=-e[10],l=t.extentX*Math.abs(r)+t.extentY*Math.abs(i)+t.extentZ*Math.abs(n)+qe.floorClearance;return o.normalX=r,o.normalY=i,o.normalZ=n,o.offset=r*t.stageX+i*t.centerY+n*t.stageZ+l,o.uX=e[0],o.uY=e[4],o.uZ=e[8],o.vX=e[1],o.vY=e[5],o.vZ=e[9],o}a(li,"resolveStudioBackdropPlane");function pr(e,t,o,r,i){let n=e[3]*t+e[7]*o+e[11]*r+e[15];return n>1e-9?(i[0]=(e[0]*t+e[4]*o+e[8]*r+e[12])/n,i[1]=(e[1]*t+e[5]*o+e[9]*r+e[13])/n,!0):!1}a(pr,"projectToNdc");var mr=[0,0],Ut=[0,0];function ci(e,t,o,r){r.gate=0;let i=t[1]-o.floorY,n=Math.hypot(t[0]-o.stageX,i,t[2]-o.stageZ);if(!(i>0)||!(n>0))return r;let l=Io(i)*Lo(i/n);if(!(l>0))return r;let s=Math.max(o.extentX,o.extentZ)*qe.poolRoundness,f=Math.max(o.extentX,s)*qe.poolReach,c=Math.max(o.extentZ,s)*qe.poolReach;if(!(f>0)||!(c>0))return r;let u=o.floorY;if(!pr(e,o.stageX,u,o.stageZ,mr)||(r.centerX=mr[0],r.centerY=mr[1],!pr(e,o.stageX+f,u,o.stageZ,Ut))||(r.axisAX=Ut[0]-r.centerX,r.axisAY=Ut[1]-r.centerY,!pr(e,o.stageX,u,o.stageZ+c,Ut)))return r;r.axisBX=Ut[0]-r.centerX,r.axisBY=Ut[1]-r.centerY;let h=r.axisAX*r.axisBY-r.axisBX*r.axisAY;return Math.abs(h)>1e-9&&(r.gate=l),r}a(ci,"resolveStudioPool");var fi=Object.freeze(["white","grid","studio","atelier","abyss","aurora","black","grid-dark","studio-dark","nebula","abyss-dark","aurora-dark"]),Ms=Object.freeze([Object.freeze({label:"Light",backgrounds:Object.freeze(["white","grid","studio","atelier","abyss","aurora"])}),Object.freeze({label:"Dark",backgrounds:Object.freeze(["black","grid-dark","studio-dark","nebula","abyss-dark","aurora-dark"])})]);function Zf(e,t){let[o,r]=Ms.map(s=>s.backgrounds),i=t==="dark"?o:r,n=t==="dark"?r:o,l=i.indexOf(e);return l===-1?e:n[l]}a(Zf,"backgroundForTheme");var Ts=Object.freeze({white:"White",grid:"Grid (light)",studio:"Studio (light)",atelier:"Atelier (light)",abyss:"Abyss (light)",aurora:"Aurora (light)",black:"Black","grid-dark":"Grid (dark)","studio-dark":"Studio (dark)",nebula:"Nebula (dark)","abyss-dark":"Abyss (dark)","aurora-dark":"Aurora (dark)"}),ui=Object.freeze(["studio","studio-dark"]),hi=Object.freeze(["atelier","abyss","aurora","nebula","abyss-dark","aurora-dark"]),qf=`Viewer background must be exactly one of ${fi.map(e=>`"${e}"`).join(", ")}.`;function di(e){return fi.includes(e)}a(di,"isViewerBackground");var yt=Object.freeze({atelier:Object.freeze({id:"atelier",family:"atelier",program:"atelier",tone:"light",label:"Atelier (light)",surface:Object.freeze([238,235,230]),defaultTints:Object.freeze([Object.freeze([.55,.52,.48]),Object.freeze([.5,.52,.56]),Object.freeze([.52,.5,.5])])}),nebula:Object.freeze({id:"nebula",family:"atelier",program:"nebula",tone:"dark",label:"Nebula (dark)",surface:Object.freeze([7,8,14]),defaultTints:Object.freeze([Object.freeze([.36,.42,.95]),Object.freeze([.85,.32,.62]),Object.freeze([.2,.75,.8])])}),abyss:Object.freeze({id:"abyss",family:"abyss",program:"abyss",tone:"light",label:"Abyss (light)",surface:Object.freeze([214,234,234]),defaultTints:Object.freeze([Object.freeze([.2,.7,.75]),Object.freeze([.3,.55,.85]),Object.freeze([.55,.8,.6])])}),"abyss-dark":Object.freeze({id:"abyss-dark",family:"abyss",program:"abyss",tone:"dark",label:"Abyss (dark)",surface:Object.freeze([3,14,21]),defaultTints:Object.freeze([Object.freeze([.15,.85,.85]),Object.freeze([.25,.55,1]),Object.freeze([.45,1,.7])])}),aurora:Object.freeze({id:"aurora",family:"aurora",program:"aurora",tone:"light",label:"Aurora (light)",surface:Object.freeze([236,234,236]),defaultTints:Object.freeze([Object.freeze([1,.72,.55]),Object.freeze([.62,.72,.95]),Object.freeze([.95,.65,.75])])}),"aurora-dark":Object.freeze({id:"aurora-dark",family:"aurora",program:"aurora",tone:"dark",label:"Aurora (dark)",surface:Object.freeze([6,10,22]),defaultTints:Object.freeze([Object.freeze([.25,1,.6]),Object.freeze([.65,.35,1]),Object.freeze([.2,.8,.95])])})}),eu=Object.freeze(Object.keys(yt));function Kt(e){return typeof e=="string"&&Object.prototype.hasOwnProperty.call(yt,e)}a(Kt,"isBackdropLook");function mi(e){let t=yt[e].surface;return[t[0]/255,t[1]/255,t[2]/255]}a(mi,"backdropLookSurface01");function wr(e){return e<=.04045?e/12.92:((e+.055)/1.055)**2.4}a(wr,"srgbToLinear");function pi(e){return .2126*e[0]+.7152*e[1]+.0722*e[2]}a(pi,"linearLuminance");function vr(e,t,o=[0,0,0]){let r=[wr(e[0]),wr(e[1]),wr(e[2])],i=Math.max(pi(r),1e-4);for(let l=0;l<3;l++){let s=r[l]/i;o[l]=1+(s-1)*t}let n=Math.max(pi(o),1e-4);for(let l=0;l<3;l++)o[l]=Math.max(0,o[l]/n);return o}a(vr,"shapeBackdropTint");function yi(e,t,o=3,r=65536){let i=Math.floor(e.length/4),n=new Float32Array(32768),l=new Float32Array(32768*3),s=Math.max(1,Math.floor(i/r)),f=0;for(let h=0;h<i;h+=s){if(t!==null&&t[h]===0)continue;let y=e[h*4],g=e[h*4+1],v=e[h*4+2],_=Math.max(y,g,v),d=Math.min(y,g,v),E=.15+(_-d)/255,M=y>>3<<10|g>>3<<5|v>>3;n[M]+=E,l[M*3]+=y*E,l[M*3+1]+=g*E,l[M*3+2]+=v*E,f+=1}let c=[],u=[];for(let h=0;h<o;h++){let y=-1,g=0;for(let M=0;M<32768;M++)n[M]>g&&(g=n[M],y=M);if(y<0)break;let v=n[y];c.push([l[y*3]/v/255,l[y*3+1]/v/255,l[y*3+2]/v/255]),u.push(v);let _=y>>10,d=y>>5&31,m=y&31,E=5;for(let M=Math.max(0,_-E);M<=Math.min(31,_+E);M++)for(let x=Math.max(0,d-E);x<=Math.min(31,d+E);x++)for(let A=Math.max(0,m-E);A<=Math.min(31,m+E);A++)n[M<<10|x<<5|A]=0}return{colors:c,weights:u,sampled:f}}a(yi,"extractDominantColors");var so=512,Lt=.04,Wt=Object.freeze((()=>{let e=[-.42,1,.38],t=Math.hypot(e[0],e[1],e[2]);return e.map(o=>o/t)})()),lo=.32;var Ss="background-select",gi=2,bi=Object.freeze({grid:Object.freeze({kind:"grid",mode:"grid",opacity:.85,spacing:.2,lineWidth:.01,size:gi,lineColor:Object.freeze([.56,.56,.57]),surfaceColor:Object.freeze([.965,.965,.97]),axisColors:Object.freeze({x:Object.freeze([.48,.46,.46]),y:Object.freeze([.46,.48,.46]),z:Object.freeze([.46,.46,.48])})}),"grid-dark":Object.freeze({kind:"grid",mode:"grid-dark",opacity:.75,spacing:.2,lineWidth:.008,size:gi,lineColor:Object.freeze([.38,.38,.42]),surfaceColor:Object.freeze([.08,.09,.1]),axisColors:Object.freeze({x:Object.freeze([.62,.58,.58]),y:Object.freeze([.58,.62,.58]),z:Object.freeze([.58,.58,.62])})}),...Object.fromEntries(ui.map(e=>[e,Object.freeze({kind:"studio",mode:e,palette:gr[e],surfaceColor:Object.freeze(ao(gr[e].surface))})])),...Object.fromEntries(hi.map(e=>[e,Object.freeze({kind:"look",mode:e,surfaceColor:Object.freeze(mi(e))})]))});function xi(e){if(e===null||typeof e!="object"||typeof e.getElementById!="function")return null;let t=e.getElementById(Ss);return t===null||typeof t!="object"||typeof t.value!="string"?null:di(t.value)?t.value:null}a(xi,"readActiveViewerBackground");function $s(e){return e===null?null:bi[e]??null}a($s,"readReferenceGridAppearance");function au(e){return $s(xi(e))}a(au,"readActiveReferenceGridAppearance");function wi(e,t){if(e===null)return null;if(!Object.values(bi).includes(e))throw new TypeError(`${t} must be null or a published viewer reference-layer appearance.`);return e}a(wi,"assertReferenceGridAppearance");function su(e){return xi(e)!==null?[]:[{title:"Active viewer background unavailable",detail:"The background control could not be read, so whether the viewer is drawing a reference layer — and which one, in which theme — cannot be confirmed. Reload the page and export again."}]}a(su,"buildViewerBackgroundFidelityWarnings");var Ar=Object.freeze(["full-vector","optimized-vector"]),ks=Object.freeze({"full-vector":"Full vector","optimized-vector":"Optimized vector"});function hu({shaderQuality:e,strategy:t}){return To[e??""]?.ink?Ar.includes(t??"")?[{title:"Density ink cannot be drawn as vector circles",detail:`The view is drawn in Density ink, a density summed over the cells, which the ${ks[t]} SVG strategy, writing each cell as a circle, cannot draw. Choose the Hybrid strategy or PNG, which draw the ink exactly as the screen does, or another shader quality.`}]:[]:[]}a(hu,"buildInkFidelityWarnings");var Rs=new Set(["png","svg"]),Os=new Set(["full-vector","optimized-vector","hybrid"]),zs=new Set(["right","bottom"]),Fs=new Set(["viewer","white","transparent","custom"]),Cs=new Set(dn),Mr=Object.freeze(["axisLabelFontSizePx","background","backgroundColor","centroidLabelFontSizePx","crop","depthSort3d","emphasizeSelection","exportAllViews","fontFamily","fontSizePx","height","includeAxes","includeLegend","legendFontSizePx","legendPosition","optimizedTargetCount","referenceGrid","selectionMutedOpacity","showOrientation","signal","strategy","tickFontSizePx","title","titleFontSizePx","width","xLabel","yLabel"]),Ps=Object.freeze([...Mr,"dpi","format"].sort()),Ls=Object.freeze([...Mr,"jobs"].sort()),Is=Object.freeze(["dpi","format"]),Ns=Object.freeze(["dpi","format","gridColumns","height","meta","options","selection","title","views","width"]),Ai=Object.freeze(Mr.filter(e=>e!=="exportAllViews"&&e!=="signal").sort()),Ds=Object.freeze(["cameraState","data","id","label","name","renderState","scientificState"]),Bs=Object.freeze(["centroidColors","centroidFlags","centroidLabelTexts","centroidPositions","colors","paga","pointCount","positions","transparency","vectorField"]),Gs=Object.freeze(["colormapId","label","maxMagnitude","unitsPerRender","vectors"]),js=Object.freeze(["labels","points"]),Us=Object.freeze(["highlightArray","pageName","totalCount","visibleCount"]),Ks=Object.freeze(["datasetGeneration","dimensionLevel","drawOrder","fieldKey","fieldKind","filters","geometryGeneration","legendModel","lodMembership","lodSizeMultiplier","normTransform","pointLayers"]),Ws=Object.freeze(["fieldKey","fieldKind","filters","id","label","name","paga","vectorField"]),Xs=Object.freeze(["center","scale"]),Ys=Object.freeze(["antialias","backdrop","bgColor","cameraDistance","cameraPosition","far","fogColor","fogDensity","fogFar","fogNear","fov","ink","lightDir","lightingStrength","modelMatrix","mvpMatrix","near","pointSize","pointSizeMax","projectionMatrix","shaderQuality","sizeAttenuation","viewMatrix","viewportHeight","viewportWidth"]),Hs=Object.freeze(["colorMap","mix","neutral","readSizeMultiplier","sizeMultiplier","strength","values"]),Vs=Object.freeze(["centerY","extentX","extentY","extentZ","flat","floorY","glowCenterX","look","pixelRatio","planarity","stageX","stageZ"]),Zs=Object.freeze(["ambient","id","shadow","time","tints"]),qs=Object.freeze(["packed","size","window"]);function Js(e,t){if(e!==null){if(Ve(e,Zs,t),!Kt(e.id))throw new TypeError(`${t}.id must name a background look.`);if(!Array.isArray(e.tints)||e.tints.length!==3)throw new TypeError(`${t}.tints must be three colors.`);if(e.tints.forEach((o,r)=>{if(!Array.isArray(o)||o.length!==3)throw new TypeError(`${t}.tints[${r}] must be an RGB triple.`);o.forEach((i,n)=>Ze(i,`${t}.tints[${r}][${n}]`,0))}),Ze(e.time,`${t}.time`,0),e.ambient!==0&&e.ambient!==1)throw new TypeError(`${t}.ambient must be exactly 0 or 1.`);if(e.shadow!==null){if(Ve(e.shadow,qs,`${t}.shadow`),!Number.isSafeInteger(e.shadow.size)||e.shadow.size<=0)throw new TypeError(`${t}.shadow.size must be a positive integer.`);if(!(e.shadow.packed instanceof Uint16Array)||e.shadow.packed.length!==e.shadow.size*e.shadow.size*2)throw new TypeError(`${t}.shadow.packed must be the size² × 2 half-float map.`);if(!Array.isArray(e.shadow.window)||e.shadow.window.length!==3)throw new TypeError(`${t}.shadow.window must be [center u, center v, half size].`);e.shadow.window.forEach((o,r)=>Ze(o,`${t}.shadow.window[${r}]`))}}}a(Js,"assertBackdropLook");function Tt(e,t,{allowEmpty:o=!0}={}){if(typeof e!="string"||!o&&e.trim().length===0)throw new TypeError(`${t} must be ${o?"a string":"a non-empty string"}.`)}a(Tt,"assertString");function gt(e,t){if(typeof e!="boolean")throw new TypeError(`${t} must be an exact boolean.`)}a(gt,"assertBoolean");function vi(e){return e===null?!1:no(e,"Figure export signal").aborted}a(vi,"isFigureExportSignalAborted");function Qs(e){if(e!==null&&no(e,"Figure export signal").aborted)throw rr(e)}a(Qs,"throwIfFigureExportAborted");function Su(e,t){return e===null?Promise.resolve(t):(no(e,"Figure export signal"),Qs(e),new Promise((o,r)=>{let i=!1,n=a(()=>{},"stopListening"),l=a((f,c)=>{i||(i=!0,n(),f(c))},"settle"),s=a(()=>l(r,rr(e)),"settleAborted");n=yn(e,s),Promise.resolve(t).then(f=>{vi(e)?s():l(o,f)},f=>{vi(e)?s():l(r,f)})}))}a(Su,"awaitFigureExportAbortable");function Je(e,t,o,r=1/0){if(!Number.isSafeInteger(e)||e<o||e>r)throw new RangeError(`${t} must be a safe integer from ${o} through ${r}.`)}a(Je,"assertInteger");function Ze(e,t,o=-1/0,r=1/0){if(typeof e!="number"||!Number.isFinite(e)||e<o||e>r)throw new RangeError(`${t} must be a finite number from ${o} through ${r}.`)}a(Ze,"assertFiniteNumber");function Do(e,t){if(!Rs.has(e))throw new TypeError(`${t} must be exactly "svg" or "png".`)}a(Do,"assertFormat");function Ei(e,t){Je(e.width,`${t}.width`,10),e.height!==null&&Je(e.height,`${t}.height`,10)}a(Ei,"assertFigureSize");function _i(e,t){if(Ei(e,t),gt(e.exportAllViews,`${t}.exportAllViews`),Tt(e.title,`${t}.title`),gt(e.includeAxes,`${t}.includeAxes`),gt(e.includeLegend,`${t}.includeLegend`),!zs.has(e.legendPosition))throw new TypeError(`${t}.legendPosition must be "right" or "bottom".`);if(Tt(e.xLabel,`${t}.xLabel`),Tt(e.yLabel,`${t}.yLabel`),!Fs.has(e.background))throw new TypeError(`${t}.background is not a current export background.`);if(typeof e.backgroundColor!="string"||!xn(e.backgroundColor))throw new TypeError(`${t}.backgroundColor must be an exact #RRGGBB color.`);Tt(e.fontFamily,`${t}.fontFamily`,{allowEmpty:!1});for(let o of["fontSizePx","legendFontSizePx","tickFontSizePx","axisLabelFontSizePx","titleFontSizePx","centroidLabelFontSizePx"])Ze(e[o],`${t}.${o}`,Number.MIN_VALUE);return An(e.crop),wi(e.referenceGrid,`${t}.referenceGrid`),gt(e.showOrientation,`${t}.showOrientation`),gt(e.depthSort3d,`${t}.depthSort3d`),gt(e.emphasizeSelection,`${t}.emphasizeSelection`),Ze(e.selectionMutedOpacity,`${t}.selectionMutedOpacity`,0,1),e}a(_i,"assertBaseRequestValues");function Mi(e,t,o){return Ve(e,t,o),no(e.signal,`${o}.signal`),_i(e,o)}a(Mi,"assertBaseRequest");function Tr(e,t,o){if(!t){if(e.strategy!==null)throw new TypeError(`${o}.strategy must be null for PNG-only export.`);if(e.optimizedTargetCount!==null)throw new TypeError(`${o}.optimizedTargetCount must be null for PNG-only export.`);return}if(!Os.has(e.strategy))throw new TypeError(`${o}.strategy must be one explicit current SVG export strategy.`);if(e.strategy==="optimized-vector"){Je(e.optimizedTargetCount,`${o}.optimizedTargetCount`,1e3,5e6);return}if(e.optimizedTargetCount!==null)throw new TypeError(`${o}.optimizedTargetCount must be null unless strategy is "optimized-vector".`)}a(Tr,"assertStrategyContract");function el(e,t){if(Ve(e,Is,t),Do(e.format,`${t}.format`),e.format==="png")Je(e.dpi,`${t}.dpi`,72);else if(e.dpi!==null)throw new TypeError(`${t}.dpi must be null for SVG export.`)}a(el,"assertJob");function $u(e){if(Mi(e,Ps,"Figure export request"),Do(e.format,"Figure export request.format"),e.format==="png")Je(e.dpi,"Figure export request.dpi",72);else if(e.dpi!==null)throw new TypeError("Figure export request.dpi must be null for SVG export.");return Tr(e,e.format==="svg","Figure export request"),e}a($u,"assertFigureExportSingleRequest");function ku(e){if(Mi(e,Ls,"Figure export batch request"),!Array.isArray(e.jobs)||e.jobs.length===0)throw new TypeError("Figure export batch request.jobs must be a non-empty array.");let t=new Set;return e.jobs.forEach((o,r)=>{el(o,`Figure export batch request.jobs[${r}]`);let i=o.format==="png"?`png:${o.dpi}`:"svg";if(t.has(i))throw new Error(`Duplicate figure export job "${i}".`);t.add(i)}),Tr(e,e.jobs.some(o=>o.format==="svg"),"Figure export batch request"),e}a(ku,"assertFigureExportBatchRequest");function tl(e,t="Figure export view id"){return Tt(e,t,{allowEmpty:!1}),e}a(tl,"assertFigureExportViewId");function Er(e,t,o,{checkValues:r=!0}={}){if(!(e instanceof Float32Array)||e.length!==t)throw new TypeError(`${o} must be a Float32Array of length ${t}.`);if(r){for(let i of e)if(!Number.isFinite(i))throw new TypeError(`${o} must contain only finite numbers.`)}}a(Er,"assertFloat32Array");function No(e,t,o){if(!(e instanceof Uint8Array)||e.length!==t)throw new TypeError(`${o} must be a Uint8Array of length ${t}.`)}a(No,"assertUint8Array");function _r(e,t,o=new Set){if(!(e===null||typeof e=="string"||typeof e=="boolean")){if(typeof e=="number"){Ze(e,t);return}if(typeof e!="object"||o.has(e))throw new TypeError(`${t} must contain only acyclic, owned legend data.`);if(!(e instanceof Uint8Array)){if(o.add(e),Array.isArray(e)){let r=Reflect.ownKeys(e);if(r.length!==e.length+1||!r.includes("length"))throw new TypeError(`${t} must be one dense array without custom properties.`);for(let i=0;i<e.length;i++){if(!Object.hasOwn(e,i))throw new TypeError(`${t} must not contain sparse entries.`);_r(e[i],`${t}[${i}]`,o)}o.delete(e);return}Mo(e,t);for(let r of Reflect.ownKeys(e)){let i=Object.getOwnPropertyDescriptor(e,r);if(typeof r!="string"||i===void 0||i.enumerable!==!0||!Object.hasOwn(i,"value"))throw new TypeError(`${t} must contain only enumerable string data properties.`);_r(i.value,`${t}.${r}`,o)}o.delete(e)}}}a(_r,"assertOwnedLegendValue");function ol(e,t){if(Ve(e,Vs,t),typeof e.flat!="boolean")throw new TypeError(`${t}.flat must be an exact boolean.`);for(let o of["centerY","floorY","stageX","stageZ"])Ze(e[o],`${t}.${o}`);for(let o of["extentX","extentY","extentZ"])Ze(e[o],`${t}.${o}`,0);if(Ze(e.glowCenterX,`${t}.glowCenterX`,-1,1),Ze(e.pixelRatio,`${t}.pixelRatio`,Number.MIN_VALUE),e.planarity!==0&&e.planarity!==1)throw new TypeError(`${t}.planarity must be exactly 0 or 1.`);Js(e.look,`${t}.look`)}a(ol,"assertBackdrop");function rl(e,t,o){if(!To[t].ink){if(e!==null)throw new TypeError(`${o} must be null for the ${t} look.`);return}if(Ve(e,Hs,o),bn(e.strength),gn(e.mix),gt(e.neutral,`${o}.neutral`),Ze(e.sizeMultiplier,`${o}.sizeMultiplier`,Number.MIN_VALUE),Ze(e.readSizeMultiplier,`${o}.readSizeMultiplier`,e.sizeMultiplier),e.mix!=="values"){if(e.colorMap!==null||e.values!==null)throw new TypeError(`${o} holds a colour map and its cells' positions on it only for the mix of values.`);return}if(!Array.isArray(e.colorMap)||e.colorMap.length<2)throw new TypeError(`${o}.colorMap must be two stops or more.`);if(e.colorMap.forEach((r,i)=>{if(!Array.isArray(r)||r.length!==3)throw new TypeError(`${o}.colorMap[${i}] must be an RGB triple.`);r.forEach((n,l)=>Ze(n,`${o}.colorMap[${i}][${l}]`,0,1))}),!(e.values instanceof Float32Array))throw new TypeError(`${o}.values must be a Float32Array of each cell's position on the colour map.`)}a(rl,"assertRenderInk");function nl(e,t){Ve(e,Ys,t),ol(e.backdrop,`${t}.backdrop`);for(let o of["mvpMatrix","viewMatrix","modelMatrix","projectionMatrix"])Er(e[o],16,`${t}.${o}`);for(let o of["fogColor","bgColor","lightDir"])Er(e[o],3,`${t}.${o}`);if(!Array.isArray(e.cameraPosition)||e.cameraPosition.length!==3)throw new TypeError(`${t}.cameraPosition must be a three-number array.`);if(e.cameraPosition.forEach((o,r)=>{Ze(o,`${t}.cameraPosition[${r}]`)}),!(e.pointSizeMax>0)||!Number.isFinite(e.pointSizeMax))throw new RangeError(`${t}.pointSizeMax must be a finite positive number.`);for(let o of["pointSize","sizeAttenuation","fov","near","far","lightingStrength","fogDensity","fogNear","fogFar","cameraDistance"])Ze(e[o],`${t}.${o}`);if(Je(e.viewportWidth,`${t}.viewportWidth`,1),Je(e.viewportHeight,`${t}.viewportHeight`,1),typeof e.antialias!="boolean")throw new TypeError(`${t}.antialias must be an exact boolean.`);if(!Cs.has(e.shaderQuality))throw new TypeError(`${t}.shaderQuality is not a current shader quality.`);if(rl(e.ink,e.shaderQuality,`${t}.ink`),e.fogNear<0||e.fogFar<e.fogNear)throw new RangeError(`${t} fog range must satisfy 0 <= fogNear <= fogFar.`)}a(nl,"assertRenderState");function il(e,t,o){Ve(e,Bs,o),Je(e.pointCount,`${o}.pointCount`,0),Je(t,`${o} dimensionLevel`,1,3),Er(e.positions,e.pointCount*t,`${o}.positions`,{checkValues:!1}),No(e.colors,e.pointCount*4,`${o}.colors`),No(e.transparency,e.pointCount,`${o}.transparency`),Ve(e.centroidFlags,js,`${o}.centroidFlags`),gt(e.centroidFlags.points,`${o}.centroidFlags.points`),gt(e.centroidFlags.labels,`${o}.centroidFlags.labels`);let r=[e.centroidPositions,e.centroidColors].map(n=>n!==null);if(r[0]!==r[1])throw new TypeError(`${o} centroid positions and colors must both be present or both be null.`);let i=0;if(r[0]){if(!(e.centroidPositions instanceof Float32Array)||e.centroidPositions.length%3!==0)throw new TypeError(`${o}.centroidPositions must contain xyz triplets.`);i=e.centroidPositions.length/3,No(e.centroidColors,i*4,`${o}.centroidColors`)}if(!Array.isArray(e.centroidLabelTexts)||e.centroidLabelTexts.some(n=>typeof n!="string"))throw new TypeError(`${o}.centroidLabelTexts must be an array of strings.`);if(e.centroidFlags.labels&&e.centroidLabelTexts.length!==i)throw new Error(`${o}.centroidLabelTexts must match the published centroid count when labels are enabled.`);if(e.vectorField!==null){let n=e.vectorField;if(Ve(n,Gs,`${o}.vectorField`),typeof n.label!="string"||n.label.length===0||typeof n.colormapId!="string"||n.colormapId.length===0)throw new TypeError(`${o}.vectorField must name its field and color scheme.`);if(!(n.vectors instanceof Float32Array)||n.vectors.length!==e.pointCount*t)throw new TypeError(`${o}.vectorField.vectors must hold one vector per point.`);for(let l of["maxMagnitude","unitsPerRender"])if(!Number.isFinite(n[l])||n[l]<0||l==="unitsPerRender"&&n[l]===0)throw new RangeError(`${o}.vectorField.${l} must be a finite ${l==="unitsPerRender"?"positive":"non-negative"} number.`)}ei(e.paga,t,`${o}.paga`)}a(il,"assertViewData");function al(e,t,o){if(Ve(e,Us,o),Je(e.totalCount,`${o}.totalCount`,0,t),Je(e.visibleCount,`${o}.visibleCount`,0,e.totalCount),e.totalCount===0){if(e.highlightArray!==null)throw new TypeError(`${o}.highlightArray must be null when no cells are highlighted.`);if(e.pageName!==null)throw new TypeError(`${o}.pageName must be null when no cells are highlighted.`);return}if(typeof e.pageName!="string")throw new TypeError(`${o}.pageName must be the highlight page's name when cells are highlighted.`);No(e.highlightArray,t,`${o}.highlightArray`)}a(al,"assertSelectionSnapshot");function sl(e,t,o){if(Ve(e,Ks,o),Je(e.datasetGeneration,`${o}.datasetGeneration`,0),Je(e.dimensionLevel,`${o}.dimensionLevel`,1,3),Je(e.geometryGeneration,`${o}.geometryGeneration`,1),e.fieldKey!==null&&typeof e.fieldKey!="string")throw new TypeError(`${o}.fieldKey must be a string or null.`);if(e.fieldKind!==null&&typeof e.fieldKind!="string")throw new TypeError(`${o}.fieldKind must be a string or null.`);if(e.fieldKey===null!=(e.fieldKind===null))throw new TypeError(`${o} field key and kind describe one field and must be published together.`);if(!Array.isArray(e.filters)||e.filters.some(r=>typeof r!="string"))throw new TypeError(`${o}.filters must be an array of strings.`);if(e.legendModel!==null&&(Mo(e.legendModel,`${o}.legendModel`),_r(e.legendModel,`${o}.legendModel`)),Tn(e.lodMembership,{pointCount:t.pointCount,dimensionLevel:e.dimensionLevel,label:`${o}.lodMembership`}),Sn(e.drawOrder,{pointCount:t.pointCount,label:`${o}.drawOrder`}),Ze(e.lodSizeMultiplier,`${o}.lodSizeMultiplier`,Number.MIN_VALUE),e.pointLayers===null||typeof e.pointLayers!="object"||!(Number.isFinite(e.pointLayers.readScale)&&e.pointLayers.readScale>=1)||typeof e.pointLayers.readEveryLevel!="boolean")throw new TypeError(`${o}.pointLayers must be {readScale >= 1, readEveryLevel}.`);if(Ve(e.normTransform,Xs,`${o}.normTransform`),!Array.isArray(e.normTransform.center)||e.normTransform.center.length!==3)throw new TypeError(`${o}.normTransform.center must be a three-number array.`);e.normTransform.center.forEach((r,i)=>{Ze(r,`${o}.normTransform.center[${i}]`)}),Ze(e.normTransform.scale,`${o}.normTransform.scale`,Number.MIN_VALUE)}a(sl,"assertScientificState");function ll(e,t){if(e===null||typeof e!="object")return!1;let o=Object.keys(t);return Object.keys(e).length===o.length&&o.every(r=>e[r]===t[r])}a(ll,"samePagaRecord");function cl(e,t){if(Mo(e,"Figure export payload.meta"),!Array.isArray(e.views)||e.views.length!==t.length)throw new TypeError("Figure export payload.meta.views must publish one record per exported view.");e.views.forEach((o,r)=>{let i=`Figure export payload.meta.views[${r}]`;Ve(o,Ws,i);let n=t[r];if(o.id!==n.id||o.label!==n.label||o.name!==n.name)throw new Error(`${i} must describe the exported view "${n.id}".`);let l=n.scientificState;if(o.fieldKey!==l.fieldKey||o.fieldKind!==l.fieldKind)throw new Error(`${i} must name the field its view was colored by.`);if(o.vectorField!==(n.data.vectorField===null?null:n.data.vectorField.label))throw new Error(`${i} must name the vector field its view draws.`);let s=n.data.paga===null?null:ti(n.data.paga);if(s===null?o.paga!==null:!ll(o.paga,s))throw new Error(`${i} must describe the PAGA graph its view draws.`);if(!Array.isArray(o.filters)||o.filters.length!==l.filters.length||o.filters.some((f,c)=>f!==l.filters[c]))throw new Error(`${i} must publish exactly its view's filters.`)})}a(cl,"assertMetaProvenance");function fl(e,t){Ve(e,Ai,t);let o={...e,exportAllViews:!1};_i(o,t)}a(fl,"assertPayloadOptions");function Ru(e){if(Ve(e,Ns,"Figure export payload"),Do(e.format,"Figure export payload.format"),Ei(e,"Figure export payload"),Je(e.gridColumns,"Figure export payload.gridColumns",1),e.format==="png")Je(e.dpi,"Figure export payload.dpi",72);else if(e.dpi!==null)throw new TypeError("Figure export payload.dpi must be null for SVG export.");if(Tt(e.title,"Figure export payload.title"),fl(e.options,"Figure export payload.options"),Tr(e.options,e.format==="svg","Figure export payload.options"),!Array.isArray(e.views)||e.views.length===0)throw new TypeError("Figure export payload.views must be a non-empty array.");let t=e.views[0]?.data?.pointCount;Je(t,"Figure export payload point count",0),al(e.selection,t,"Figure export payload.selection");let o=new Set;return e.views.forEach((r,i)=>{let n=`Figure export payload.views[${i}]`;if(Ve(r,Ds,n),tl(r.id,`${n}.id`),Tt(r.label,`${n}.label`,{allowEmpty:!1}),r.name!==null&&Tt(r.name,`${n}.name`,{allowEmpty:!1}),o.has(r.id))throw new Error(`Figure export payload contains duplicate view "${r.id}".`);if(o.add(r.id),il(r.data,r.scientificState?.dimensionLevel,`${n}.data`),r.data.pointCount!==t)throw new RangeError(`${n}.data.pointCount must match every exported view.`);nl(r.renderState,`${n}.renderState`);let l=r.renderState.ink;if(l!==null&&l.values!==null&&l.values.length!==t)throw new RangeError(`${n}.renderState.ink.values must hold one position a point.`);if(l!==null&&e.format==="svg"&&Ar.includes(e.options.strategy))throw new RangeError(`${n} is drawn in density ink, which the ${e.options.strategy} SVG strategy cannot draw: choose Hybrid, or PNG.`);ut(r.cameraState,`${n}.cameraState`),sl(r.scientificState,r.data,`${n}.scientificState`)}),cl(e.meta,e.views),e}a(Ru,"assertFigureExportPayload");function Ou(e,t){Do(t,"Figure export payload format");let o={};for(let r of Ai)o[r]=e[r];return t==="png"&&(o.strategy=null,o.optimizedTargetCount=null),Object.freeze(o)}a(Ou,"createFigureExportPayloadOptions");var Sr=Object.freeze([.2126,.7152,.0722]),ul=.5,St=Object.freeze({scheme:"light",text:"#111111",mutedText:"#6b7280",frame:"#e5e7eb",surface:"#ffffff",surfaceInk:"#111111",halo:"#ffffff"}),hl=Object.freeze({scheme:"dark",text:"#f3f4f6",mutedText:"#9ca3af",frame:"#374151",surface:"#111827",surfaceInk:"#f3f4f6",halo:"#111827"});function Pu({background:e,backgroundColor:t}){if(e==="transparent")return St;let o=Et(t);if(o===null)throw new TypeError("Figure ink requires an exact #RRGGBB background color.");return o[0]*Sr[0]+o[1]*Sr[1]+o[2]*Sr[2]>=ul?St:hl}a(Pu,"resolveFigureInk");function Ti(e,t){let o=[[e,t]];for(;o.length>0;){let[r,i]=o.pop();if(r===i)continue;if(r===null||i===null||typeof r!="object"||typeof i!="object")return!1;let n=r instanceof Uint8Array;if(n!==i instanceof Uint8Array)return!1;if(n){if(r.length!==i.length)return!1;for(let c=0;c<r.length;c++)if(r[c]!==i[c])return!1;continue}let l=Array.isArray(r);if(l!==Array.isArray(i))return!1;if(l){if(r.length!==i.length)return!1;for(let c=0;c<r.length;c++)o.push([r[c],i[c]]);continue}let s=Object.keys(r),f=Object.keys(i);if(s.length!==f.length)return!1;for(let c of s){if(!Object.prototype.hasOwnProperty.call(i,c))return!1;o.push([r[c],i[c]])}}return!0}a(Ti,"areLegendModelsSemanticallyEqual");var dl=" (hidden)",$r=4;function pl(e,t,o){let r=[],i="";for(let n of e.split(" ")){let l=i===""?n:`${i} ${n}`;i!==""&&o(l)>t?(r.push(i),i=n):i=l}return i!==""&&r.push(i),r}a(pl,"noteLines");var kr=1.25;function Si(e){let t=Array.isArray(e)?e:[],o=Math.max(1,t.length-1);return t.map((r,i)=>{let n=String(r??"").trim(),l=/^(.*\S)\s+(-?\d+(?:\.\d+)?)%$/.exec(n),s=l===null?i/o:Number(l[2])/100;return{color:l===null?n:l[1],offset:Math.min(1,Math.max(0,s))}}).filter(r=>r.color!=="")}a(Si,"colorBarStops");function $i(e){let t=(e?.categories||[]).length,o=e?.visible instanceof Uint8Array?e.visible:null,r=Array.isArray(e?.counts?.available)?e.counts.available:null,i=[];for(let n=0;n<t;n++)r!==null&&!(r[n]>0)||i.push({category:n,hidden:o!==null&&o[n]===0});return i}a($i,"legendEntries");var rt=8,Ae=10,lt=6,Bo=.5;function ml(e){return Math.round(e)}a(ml,"columnGapPx");var It=8,Xt=12,Rr=6,yl=12,co=.3,gl=.35;function Yt(e,t,o){let r=e+t/2;return{swatchY:r-Ae/2,baseline:r+o*gl}}a(Yt,"entryPlacement");function Nt(e){return Math.max(14,Math.round(e*1.2))}a(Nt,"legendLineHeight");function bl(e,t){return e?vn(String(e),t?.values??null):t?.kind==="continuous"?"Color scale":"Legend"}a(bl,"legendTitle");var xl=4;function ki(e){return`rgb(${Ct(e).sample(.6).map(t=>Math.round(Math.max(0,Math.min(1,t))*255)).join(",")})`}a(ki,"vectorKeyArrowCss");function Ri(e){let t=Ct(e);return[0,.25,.5,.75,1].map(o=>({offset:o,color:`rgb(${t.sample(o).map(r=>Math.round(Math.max(0,Math.min(1,r))*255)).join(",")})`}))}a(Ri,"vectorKeyRampStops");function $t({model:e,fieldKey:t,fontPx:o,measureText:r,placement:i,extentPx:n,minWidth:l=0,highlight:s=null,vectorKey:f=null,pagaKey:c=null}){if(i!=="beside"&&i!=="below")throw new TypeError("A legend is planned beside or below its plot.");if(e==null&&s===null&&f===null&&c===null)throw new TypeError("A legend lists a model, the highlighted cells, a vector field's key, a PAGA graph's key, or several.");let u=Math.max(1,Number(n)||1),h=bl(t,e),y=r(h,o,600),g=rt+o+It,v=Math.max(l,i==="below"?u:0),_=s===null?0:Ae+lt+r(s.label,o),d=s===null?0:It+Nt(o),m=a(L=>s===null?null:{label:s.label,color:s.color,top:L+It},"highlightAt"),E=xl*o,M=f===null?0:Math.max(Ae*2+lt+r(f.label,o),E+lt+r(f.speed,o)),x=f===null?0:It+Nt(o)*2,A=a(L=>f===null?null:{label:f.label,speed:f.speed,colormapId:f.colormapId,top:L+d+It,rampWidth:E},"vectorAt"),S=c===null?0:Ae*2+lt+r(c.label,o),$=c===null?0:It+Nt(o),I=a(L=>c===null?null:{label:c.label,top:L+d+x+It},"pagaAt"),w=d+x+$,k=a(L=>Math.ceil(Math.max(v,rt*2+Math.max(L,_,M,S),rt*2+y)),"boxWidth");if(e?.kind==="category"){let L=e.categories||[],Y=$i(e).map(({category:W,hidden:fe})=>({category:W,hidden:fe,label:`${L[W]===void 0?"":So(L[W])}${fe?dl:""}`})),B=Y.length,U=0;for(let{label:W}of Y){let fe=r(W,o);fe>U&&(U=fe)}let P=Nt(o),F=Math.ceil(Ae+lt+U+ml(o)),C,R;if(i==="beside")C=Math.max(1,Math.floor((u-g-w-rt)/P)),R=Math.ceil(B/C);else{let W=Math.max(1,Math.floor((u-rt*2)/F));C=Math.max(1,Math.ceil(B/W)),R=Math.ceil(B/C)}let G=Math.min(B,C);return{kind:"category",title:h,fontPx:o,listTop:g,entries:Y,lineHeight:P,columns:R,rowsPerColumn:C,columnWidth:F,highlight:m(g+G*P),vectorKey:A(g+G*P),pagaKey:I(g+G*P),width:k(R*F),height:Math.ceil(g+G*P+w+rt)}}if(e?.kind==="continuous"){let L=e.colorbar?.min??e.stats?.min,Y=e.colorbar?.max??e.stats?.max,B=At(Number(L)),U=At(Number(Y)),P=vl(e,L,Y),F=a(Ke=>r(Ke,o),"measure"),C=0;if(P!==null)for(let Ke of P.split(" "))C=Math.max(C,F(Ke));let R=k(Math.max(F(B)+yl+F(U),C)),G=R-rt*2,W=P===null?[]:pl(P,G,F),fe=g+Xt+Rr,ye=W.length===0?fe+o:fe+o*2+$r+(W.length-1)*o*kr;return{kind:"continuous",title:h,fontPx:o,listTop:g,barWidth:G,minText:B,maxText:U,noteLines:W,highlight:m(ye+o*co),vectorKey:A(ye+o*co),pagaKey:I(ye+o*co),width:R,height:Math.ceil(ye+o*co+w+rt)}}let N=rt+o*(1+co);return{kind:"other",title:h,fontPx:o,listTop:g,highlight:m(N),vectorKey:A(N),pagaKey:I(N),width:k(0),height:Math.ceil(N+w+rt)}}a($t,"planLegend");function Oi(e,t,o){let r=t+rt,{swatchY:i,baseline:n}=Yt(o+e.highlight.top,Nt(e.fontPx),e.fontPx);return{itemX:r,swatchY:i,labelX:r+Ae+lt,baseline:n}}a(Oi,"highlightPlacement");function zi(e,t,o){let r=t+rt,i=Nt(e.fontPx),n=Yt(o+e.vectorKey.top,i,e.fontPx),l=Yt(o+e.vectorKey.top+i,i,e.fontPx),s=n.swatchY+Ae/2,f=r+Ae*2,c=Ae*.45;return{arrow:{x0:r,x1:f,y:s,head:c},labelX:f+lt,labelBaseline:n.baseline,ramp:{x:r,y:l.swatchY,width:e.vectorKey.rampWidth,height:Ae},speedX:r+e.vectorKey.rampWidth+lt,speedBaseline:l.baseline}}a(zi,"vectorKeyPlacement");function Fi(e,t,o){let r=t+rt,{swatchY:i,baseline:n}=Yt(o+e.pagaKey.top,Nt(e.fontPx),e.fontPx),l=Ae*.3;return{nodes:[r+l,r+Ae*2-l],y:i+Ae/2,radius:l,labelX:r+Ae*2+lt,baseline:n}}a(Fi,"pagaKeyPlacement");function Ci(e,t){if(!t||typeof t!="object")throw new TypeError("A figure legend is drawn from its plan (planLegend).");let o=e?.kind==="category"||e?.kind==="continuous"?e.kind:"other";if(t.kind!==o)throw new TypeError(`A ${o} legend cannot be drawn from a ${t.kind} plan.`);if(o==="category"){let r=$i(e);if(t.entries.length!==r.length||t.entries.some((i,n)=>i.category!==r[n].category||i.hidden!==r[n].hidden))throw new TypeError("A category legend plan must list the entries of its model (legendEntries).")}}a(Ci,"assertPlanOfModel");function wl(e){return e?.logEnabled===!0||e?.scale==="log"||e?.colorbar?.scale==="log"}a(wl,"isLogColorScale");function vl(e,t,o){let r=e?.geneSample??null,i=e?.zeroGray?.drawn===!0,n=r!==null?`${_n(r)}. ${En(i)}`:i?"Gray: 0":null,l=[Al(e,t,o),n].filter(s=>s!==null);return l.length===0?null:l.join(" · ")}a(vl,"buildColorScaleNote");function Al(e,t,o){if(!wl(e))return e?.colorbar?.centered===!0?"Color scale centered at 0":null;let r=Number(t),i=Number(o);return Number.isFinite(r)&&Number.isFinite(i)&&r>0&&i>0?`Log10 color scale (midpoint ${At(Math.sqrt(r*i))})`:"Log10 color scale"}a(Al,"scaleNote");function Pi(e){let t=null,o=null;for(let r of e){let i=r.scientificState.fieldKey,n=r.scientificState.legendModel;if(i===null||n===null)return null;if(t===null){t=i,o=n;continue}if(t!==i||!Ti(o,n))return null}return t===null||o===null?null:{fieldKey:t,model:o}}a(Pi,"resolveSharedGridLegend");function Vu({legendRect:e,legendPlan:t,model:o,fontFamily:r="Arial, Helvetica, sans-serif",idPrefix:i="legend",backgroundFill:n="#ffffff",ink:l=St}){let s=l.mutedText,f=l.text,c=l.mutedText;if(!e)return{svg:"",defs:""};Ci(o,t);let{x:u,y:h,width:y,height:g}=e,v=rt,_=t.fontPx,d=[],m=[];d.push(`<g font-family="${q(r)}" font-size="${_}" fill="${l.text}">`);let E=n==="transparent"?"none":n;d.push(`<rect x="${u}" y="${h}" width="${y}" height="${g}" fill="${q(E)}" stroke="${l.frame}" stroke-width="1"/>`),d.push(`<text x="${u+v}" y="${h+v+_}" font-weight="600">${q(t.title)}</text>`);let M=h+t.listTop;if(t.kind==="category"){let{entries:x,rowsPerColumn:A,columnWidth:S,lineHeight:$}=t,I=o.colors;for(let w=0;w<x.length;w++){let k=Math.floor(w/A),N=w%A,L=u+v+k*S,{swatchY:Y,baseline:B}=Yt(M+N*$,$,_),U=L+Ae+lt,{category:P,hidden:F,label:C}=x[w];F?d.push(`<rect x="${L}" y="${Y}" width="${Ae}" height="${Ae}" fill="none" stroke="${s}" stroke-width="1"/>`):d.push(`<rect x="${L}" y="${Y}" width="${Ae}" height="${Ae}" fill="${nr(I,P)}" stroke="${f}" stroke-width="${Bo}"/>`),d.push(`<text x="${U}" y="${B}" fill="${F?s:f}">${q(C)}</text>`)}}else if(t.kind==="continuous"){let x=`${i}_grad`,A=Si(o.colorStops);m.push(`<linearGradient id="${x}" x1="0" x2="1" y1="0" y2="0">`);for(let w of A)m.push(`<stop offset="${+(w.offset*100).toFixed(3)}%" stop-color="${w.color}"/>`);m.push("</linearGradient>");let S=t.barWidth;d.push(`<rect x="${u+v}" y="${M}" width="${S}" height="${Xt}" fill="url(#${x})" stroke="${l.text}" stroke-width="0.5"/>`);let $=M+Xt+Rr;d.push(`<text x="${u+v}" y="${$+_}" fill="${c}">${q(t.minText)}</text>`),d.push(`<text x="${u+v+S}" y="${$+_}" text-anchor="end" fill="${c}">${q(t.maxText)}</text>`);let I=$+_*2+$r;t.noteLines.forEach((w,k)=>{d.push(`<text x="${u+v}" y="${I+k*_*kr}" fill="${c}">${q(w)}</text>`)})}if(t.highlight!==null){let{itemX:x,swatchY:A,labelX:S,baseline:$}=Oi(t,u,h);d.push(`<rect x="${x}" y="${A}" width="${Ae}" height="${Ae}" fill="${q(t.highlight.color)}" stroke="${f}" stroke-width="${Bo}"/>`),d.push(`<text x="${S}" y="${$}" fill="${f}">${q(t.highlight.label)}</text>`)}if(t.vectorKey){let x=zi(t,u,h),A=ki(t.vectorKey.colormapId),S=`${i}-vector-ramp`;m.push(`<linearGradient id="${q(S)}">${Ri(t.vectorKey.colormapId).map(N=>`<stop offset="${N.offset}" stop-color="${N.color}"/>`).join("")}</linearGradient>`);let{x0:$,x1:I,y:w,head:k}=x.arrow;d.push(`<path d="M${$} ${w}L${I-k} ${w}" stroke="${A}" stroke-width="${Math.max(1,_*.12)}"/>`),d.push(`<polygon points="${I} ${w} ${I-k} ${w-k*.6} ${I-k} ${w+k*.6}" fill="${A}"/>`),d.push(`<text x="${x.labelX}" y="${x.labelBaseline}" fill="${f}">${q(t.vectorKey.label)}</text>`),d.push(`<rect x="${x.ramp.x}" y="${x.ramp.y}" width="${x.ramp.width}" height="${x.ramp.height}" fill="url(#${q(S)})"/>`),d.push(`<text x="${x.speedX}" y="${x.speedBaseline}" fill="${f}">${q(t.vectorKey.speed)}</text>`)}if(t.pagaKey){let x=Fi(t,u,h),[A,S]=x.nodes;d.push(`<path d="M${A} ${x.y}L${S} ${x.y}" stroke="${f}" stroke-width="${Math.max(1,_*.1)}"/>`);for(let $ of x.nodes)d.push(`<circle cx="${$}" cy="${x.y}" r="${x.radius}" fill="${f}"/>`);d.push(`<text x="${x.labelX}" y="${x.baseline}" fill="${f}">${q(t.pagaKey.label)}</text>`)}return d.push("</g>"),{svg:d.join(""),defs:m.length?`<defs>${m.join("")}</defs>`:""}}a(Vu,"renderSvgLegend");function Zu({ctx:e,legendRect:t,legendPlan:o,model:r,fontFamily:i="Arial, Helvetica, sans-serif",backgroundFill:n="#ffffff",ink:l=St}){let s=l.mutedText,f=l.text,c=l.mutedText;if(!e||!t)return;Ci(r,o);let{x:u,y:h,width:y,height:g}=t,v=rt,_=o.fontPx;e.save(),n!=="transparent"&&(e.fillStyle=n,e.fillRect(u,h,y,g)),e.strokeStyle=l.frame,e.lineWidth=1,e.strokeRect(u,h,y,g),e.fillStyle=l.text,e.font=`600 ${_}px ${i}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(o.title,u+v,h+v+_);let d=h+o.listTop;if(e.font=`${_}px ${i}`,o.kind==="category"){let{entries:m,rowsPerColumn:E,columnWidth:M,lineHeight:x}=o,A=r.colors;for(let S=0;S<m.length;S++){let $=Math.floor(S/E),I=S%E,w=u+v+$*M,{swatchY:k,baseline:N}=Yt(d+I*x,x,_),L=w+Ae+lt,{category:Y,hidden:B,label:U}=m[S];B?(e.strokeStyle=s,e.lineWidth=1,e.strokeRect(w,k,Ae,Ae)):(e.fillStyle=nr(A,Y),e.fillRect(w,k,Ae,Ae),e.strokeStyle=f,e.lineWidth=Bo,e.strokeRect(w,k,Ae,Ae)),e.fillStyle=B?s:f,e.fillText(U,L,N)}}else if(o.kind==="continuous"){let m=o.barWidth,E=e.createLinearGradient(u+v,0,u+v+m,0);for(let x of Si(r.colorStops))E.addColorStop(x.offset,x.color);e.fillStyle=E,e.fillRect(u+v,d,m,Xt),e.strokeStyle=l.text,e.lineWidth=.5,e.strokeRect(u+v,d,m,Xt);let M=d+Xt+Rr;e.fillStyle=c,e.textAlign="left",e.fillText(o.minText,u+v,M+_),e.textAlign="right",e.fillText(o.maxText,u+v+m,M+_),e.textAlign="left",o.noteLines.forEach((x,A)=>{e.fillText(x,u+v,M+_*2+$r+A*_*kr)})}if(o.highlight!==null){let{itemX:m,swatchY:E,labelX:M,baseline:x}=Oi(o,u,h);e.fillStyle=o.highlight.color,e.fillRect(m,E,Ae,Ae),e.strokeStyle=f,e.lineWidth=Bo,e.strokeRect(m,E,Ae,Ae),e.fillStyle=f,e.textAlign="left",e.fillText(o.highlight.label,M,x)}if(o.vectorKey){let m=zi(o,u,h),E=ki(o.vectorKey.colormapId),{x0:M,x1:x,y:A,head:S}=m.arrow;e.strokeStyle=E,e.fillStyle=E,e.lineWidth=Math.max(1,_*.12),e.beginPath(),e.moveTo(M,A),e.lineTo(x-S,A),e.stroke(),e.beginPath(),e.moveTo(x,A),e.lineTo(x-S,A-S*.6),e.lineTo(x-S,A+S*.6),e.closePath(),e.fill();let $=e.createLinearGradient(m.ramp.x,0,m.ramp.x+m.ramp.width,0);for(let I of Ri(o.vectorKey.colormapId))$.addColorStop(I.offset,I.color);e.fillStyle=$,e.fillRect(m.ramp.x,m.ramp.y,m.ramp.width,m.ramp.height),e.fillStyle=f,e.textAlign="left",e.fillText(o.vectorKey.label,m.labelX,m.labelBaseline),e.fillText(o.vectorKey.speed,m.speedX,m.speedBaseline)}if(o.pagaKey){let m=Fi(o,u,h),[E,M]=m.nodes;e.strokeStyle=f,e.fillStyle=f,e.lineWidth=Math.max(1,_*.1),e.beginPath(),e.moveTo(E,m.y),e.lineTo(M,m.y),e.stroke();for(let x of m.nodes)e.beginPath(),e.arc(x,m.y,m.radius,0,Math.PI*2),e.fill();e.textAlign="left",e.fillText(o.pagaKey.label,m.labelX,m.baseline)}e.restore()}a(Zu,"drawCanvasLegend");function it(e,t){let[o,r,i]=t;return{x:e[0]*o+e[4]*r+e[8]*i+e[12],y:e[1]*o+e[5]*r+e[9]*i+e[13],z:e[2]*o+e[6]*r+e[10]*i+e[14],w:e[3]*o+e[7]*r+e[11]*i+e[15]}}a(it,"toClipSpace");function Go(e,t){let o=0,r=1,i=[[e.z+e.w,t.z+t.w],[e.w-e.z,t.w-t.z]];for(let[n,l]of i){if(n<0&&l<0)return null;if(n===l)continue;let s=n/(n-l);n<0?s>o&&(o=s):l<0&&s<r&&(r=s)}return r>o?[o,r]:null}a(Go,"clipSegmentDepthRange");function kt(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(kt,"lerpPoint");function jo({renderState:e,plotRect:t,crop:o=null}){let{source:r,scale:i,viewportToPlot:n}=_t({renderState:e,plotRect:t,crop:o}),l=r.viewportWidth,s=r.viewportHeight,f=a(u=>u.w>1e-9?{x:(u.x/u.w*.5+.5)*l,y:(-u.y/u.w*.5+.5)*s}:null,"clipToViewport"),c=a(u=>{let h=f(u);return h===null?null:n(h.x,h.y)},"toPlot");return{viewportW:l,viewportH:s,srcX0:r.x,srcY0:r.y,srcW:r.width,srcH:r.height,scale:i,viewportToPlot:n,clipToViewport:f,toPlot:c}}a(jo,"createPlotProjection");function Uo(e){let t=e[0],o=e[1],r=e[2],i=e[3],n=e[4],l=e[5],s=e[6],f=e[7],c=e[8],u=e[9],h=e[10],y=e[11],g=e[12],v=e[13],_=e[14],d=e[15],m=t*l-o*n,E=t*s-r*n,M=t*f-i*n,x=o*s-r*l,A=o*f-i*l,S=r*f-i*s,$=c*v-u*g,I=c*_-h*g,w=c*d-y*g,k=u*_-h*v,N=u*d-y*v,L=h*d-y*_,Y=m*L-E*N+M*k+x*w-A*I+S*$;if(!Number.isFinite(Y)||Y===0)return null;let B=1/Y;return[(l*L-s*N+f*k)*B,(r*N-o*L-i*k)*B,(v*S-_*A+d*x)*B,(h*A-u*S-y*x)*B,(s*w-n*L-f*I)*B,(t*L-r*w+i*I)*B,(_*M-g*S-d*E)*B,(c*S-h*M+y*E)*B,(n*N-l*w+f*$)*B,(o*w-t*N-i*$)*B,(g*A-v*M+d*m)*B,(u*M-c*A-y*m)*B,(l*I-n*k-s*$)*B,(t*k-o*I+r*$)*B,(v*E-g*x-_*m)*B,(c*x-u*E+h*m)*B]}a(Uo,"invertMatrix4");function Li(e,t,o,r){let i=e[0]*t+e[4]*o+e[8]*r+e[12],n=e[1]*t+e[5]*o+e[9]*r+e[13],l=e[2]*t+e[6]*o+e[10]*r+e[14],s=e[3]*t+e[7]*o+e[11]*r+e[15];return Math.abs(s)>1e-12?[i/s,n/s,l/s]:null}a(Li,"unproject");function El(e,t,o,r,i){let n=Li(e,o,r,-1),l=Li(e,o,r,1);if(n===null||l===null)return null;let s=l[2]-n[2];if(s===0)return null;let f=(i-n[2])/s;if(!Number.isFinite(f))return null;let c=[n[0]+(l[0]-n[0])*f,n[1]+(l[1]-n[1])*f,i];return t[3]*c[0]+t[7]*c[1]+t[11]*c[2]+t[15]>0?c:null}a(El,"rayOnPlane");function Bi({dimension:e,navigationMode:t}){return e<=2&&t==="planar"}a(Bi,"figureViewHasAxes");function Gi(e,t){return e.map(o=>t===!0&&Bi({dimension:o.scientificState.dimensionLevel,navigationMode:o.cameraState.navigationMode}))}a(Gi,"figurePanelAxes");function ji({renderState:e,crop:t=null,dimension:o,cameraState:r,normTransform:i}){let n=$n({renderState:e,crop:t}),l=ut(r,"Figure axis camera state"),s=2*n.x/n.viewportWidth-1,f=2*(n.x+n.width)/n.viewportWidth-1,c=1-2*n.y/n.viewportHeight,u=1-2*(n.y+n.height)/n.viewportHeight,h=[[s,u],[f,u],[s,c],[f,c]];if(!Bi({dimension:o,navigationMode:l.navigationMode}))throw new RangeError("Only a 1-D or 2-D view seen planar has axes (figureViewHasAxes).");let y=e.mvpMatrix,g=Uo(y);if(g===null)return null;let v=a((M,x)=>{let A=El(g,y,M,x,0);return A===null?null:zn(A[0],A[1],i)},"toAxes"),_=1/0,d=-1/0,m=1/0,E=-1/0;for(let[M,x]of h){let A=v(M,x);if(A===null||!Number.isFinite(A.x)||!Number.isFinite(A.y))return null;A.x<_&&(_=A.x),A.x>d&&(d=A.x),A.y<m&&(m=A.y),A.y>E&&(E=A.y)}return!(d>_)||!(E>m)?null:{minX:_,maxX:d,minY:m,maxY:E}}a(ji,"computeSourceAxisBounds");function _l({ticks:e,step:t}){let o=0;for(let i of e)o=Math.max(o,Math.abs(i));let r=ln(o,t);return e.map(i=>At(i,r))}a(_l,"tickLabels");var Ml=5,Tl=.5,Sl=[1,2,2.5,4,5];function $l(e){let t=Math.floor(sn(e)),o=+`1e${t}`,r=e/o;for(let i of Sl)if(i>r*(1+1e-9))return i*o;return+`1e${t+1}`}a($l,"nextNiceStep");function kl(e,t,o){if(!Number.isFinite(e)||!Number.isFinite(t)||!(t>e))throw new RangeError("Figure axis bounds must be finite with max above min.");if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis step must be a finite positive number.");let r=t-e,i=r*1e-9,n=[];for(let l=Math.ceil((e-i)/o);l*o<=t+i;l++)n.push(+(l*o).toFixed(12));return{labels:_l({ticks:n,step:o}),fractions:n.map(l=>Math.min(1,Math.max(0,(l-e)/r)))}}a(kl,"axisTicksAtStep");function Ii({min:e,max:t,lengthPx:o,direction:r,fontPx:i,measureText:n}){if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis length must be a finite positive number.");if(r!=="x"&&r!=="y")throw new TypeError('Figure axis direction must be "x" or "y".');let l=Math.max(4,i*Tl),s=a(h=>r==="x"?n(h,i):i,"extentOf"),f=a(h=>{let y=h.labels.map(s);for(let g=1;g<h.fractions.length;g++)if((h.fractions[g]-h.fractions[g-1])*o<(y[g-1]+y[g])/2+l)return!1;return!0},"fits"),c=Mn(e,t,Ml).step,u=null;for(;;){let h=kl(e,t,c);if(h.labels.length>=2&&f(h))return h;if(h.labels.length===1&&u===null&&(u=h),c>=t-e)return u??h;c=$l(c)}}a(Ii,"planAxisTicks");var Ni=6,Ht=5,fo=.8,Dt=.3,Rl=.35,Ol=.3,zl=.4,Fl=4;function Di(e,t){if(!(Number.isFinite(e)&&e>0))throw new RangeError(`Figure axes are drawn with a positive ${t} font size, not ${e}.`);return Math.max(6,Math.round(e))}a(Di,"axisFontOf");function Or({bounds:e,plotWidth:t,plotHeight:o,xLabel:r="",yLabel:i="",tickFontPx:n,labelFontPx:l=null,measureText:s}){if(!(t>0)||!(o>0)||!Number.isFinite(t)||!Number.isFinite(o))throw new RangeError("Figure axes are planned for a plot of finite positive size.");let f=Di(n,"tick"),c=l===null?f:Di(l,"axis label"),u=Ii({min:e.minX,max:e.maxX,lengthPx:t,direction:"x",fontPx:f,measureText:s}),h=Ii({min:e.minY,max:e.maxY,lengthPx:o,direction:"y",fontPx:f,measureText:s}),y=String(r??"").trim(),g=String(i??"").trim(),v=Math.max(3,Math.round(f*Ol)),_=Math.max(4,Math.round(c*zl)),d=o+Ni,m=-Ni,E=[{x1:0,y1:d,x2:t,y2:d},{x1:m,y1:0,x2:m,y2:o}],M=[],x=m-Ht,A=t,S=0,$=d+Ht,I=a((P,F,C,R)=>{x=Math.min(x,P),A=Math.max(A,F),S=Math.min(S,C),$=Math.max($,R)},"reach"),w=m-Ht-v,k=w,N=[];h.fractions.forEach((P,F)=>{let C=o-P*o;E.push({x1:m,y1:C,x2:m-Ht,y2:C});let R=C+Rl*f,G=w-s(h.labels[F],f);k=Math.min(k,G),M.push({text:h.labels[F],x:w,y:R,anchor:"end",fontPx:f,vertical:!1}),N.push({left:G,bottom:R+Dt*f}),I(G,w,R-fo*f,R+Dt*f)});let L=u.labels.map(P=>s(P,f)/2),Y=d+Ht+v;u.fractions.forEach((P,F)=>{let C=P*t-L[F];for(let R of N)C<w&&R.left<P*t+L[F]&&(Y=Math.max(Y,R.bottom+v))});let B=Y+fo*f;if(u.fractions.forEach((P,F)=>{let C=P*t;E.push({x1:C,y1:d,x2:C,y2:d+Ht});let R=L[F];M.push({text:u.labels[F],x:C,y:B,anchor:"middle",fontPx:f,vertical:!1}),I(C-R,C+R,Y,B+Dt*f)}),y){let P=B+Dt*f+_+fo*c,F=s(y,c)/2,C=Math.max(t/2,F);M.push({text:y,x:C,y:P,anchor:"middle",fontPx:c,vertical:!1}),I(C-F,C+F,P-fo*c,P+Dt*c)}if(g){let P=k-_-Dt*c,F=s(g,c)/2,C=Math.min(o/2,o-F);M.push({text:g,x:P,y:C,anchor:"middle",fontPx:c,vertical:!0}),I(P-fo*c,P+Dt*c,C-F,C+F)}let U=a(P=>P>0?Math.ceil(P+Fl):0,"margin");return{plotWidth:t,plotHeight:o,lines:E,texts:M,margins:{left:U(-x),right:U(A-t),top:U(-S),bottom:U($-o)}}}a(Or,"planFigureAxes");function Ui(e,t){if(Math.abs(t.width-e.plotWidth)>1e-6||Math.abs(t.height-e.plotHeight)>1e-6)throw new RangeError("Figure axes are drawn on the plot they were planned for (planFigureAxes).");let{x:o,y:r}=t;return{lines:e.lines.map(i=>({x1:i.x1+o,y1:i.y1+r,x2:i.x2+o,y2:i.y2+r})),texts:e.texts.map(i=>({...i,x:i.x+o,y:i.y+r}))}}a(Ui,"placeFigureAxes");function fh({plotRect:e,axes:t,fontFamily:o="Arial, Helvetica, sans-serif",color:r="#111"}){let{lines:i,texts:n}=Ui(t,e),l=[`<g font-family="${q(o)}" fill="${q(r)}" stroke="${q(r)}" stroke-width="1">`];for(let s of i)l.push(`<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}"/>`);for(let s of n){let f=s.vertical?` transform="rotate(-90 ${s.x} ${s.y})"`:"";l.push(`<text x="${s.x}" y="${s.y}" text-anchor="${s.anchor}" font-size="${s.fontPx}" stroke="none"${f}>${q(s.text)}</text>`)}return l.push("</g>"),l.join("")}a(fh,"renderSvgAxes");var Cl={middle:"center",end:"right"};function uh({ctx:e,plotRect:t,axes:o,fontFamily:r="Arial, Helvetica, sans-serif",color:i="#111"}){let{lines:n,texts:l}=Ui(o,t);e.save(),e.strokeStyle=i,e.fillStyle=i,e.lineWidth=1,e.textBaseline="alphabetic",e.beginPath();for(let s of n)e.moveTo(s.x1,s.y1),e.lineTo(s.x2,s.y2);e.stroke();for(let s of l)e.font=`${s.fontPx}px ${r}`,e.textAlign=Cl[s.anchor],s.vertical?(e.save(),e.translate(s.x,s.y),e.rotate(-Math.PI/2),e.fillText(s.text,0,0),e.restore()):e.fillText(s.text,s.x,s.y);e.restore()}a(uh,"drawCanvasAxes");function Pl(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("Figure export panel index must be a non-negative integer.");let t=e,o="";do o=String.fromCharCode(65+t%26)+o,t=Math.floor(t/26)-1;while(t>=0);return o}a(Pl,"panelLetter");function Ki(e,t){return`${Pl(t)}. ${String(e?.name??(e?.label||String(e?.id||"live")))}`}a(Ki,"panelTitle");var Ll=40,Il=.5,Nl=.01,Dl=.5;function Wi({vectorField:e,positions:t,dimension:o,transparency:r,renderState:i,plotRect:n,crop:l=null}){let{label:s,colormapId:f,vectors:c,maxMagnitude:u,unitsPerRender:h}=e,{source:y,viewportToPlot:g}=_t({renderState:i,plotRect:n,crop:l}),v=i.mvpMatrix,_=g(y.x,y.y),d=n.width/y.width,m=Math.max(n.width,n.height)/Ll,E=Math.max(1,Math.round(n.width/m)),M=Math.max(1,Math.round(n.height/m)),x=n.width/E,A=n.height/M,S=Il*Math.min(x,A),$=3*S,I=E*M,w=new Float64Array(I),k=new Float64Array(I*2),N=new Float64Array(I),L=new Float64Array(3),Y=new Float64Array(3),B=u>0?.01/u:0,U=0,P=r.length;for(let re=0;re<P;re++){if(r[re]!==1)continue;let he=re*o,Fe=0,Ee=!0;for(let ge=0;ge<o;ge++){let Oe=c[he+ge];Number.isFinite(Oe)||(Ee=!1),Fe+=Oe*Oe}if(!Ee)continue;let z=t[he],Z=o>1?t[he+1]:0,Q=o>2?t[he+2]:0;if(!On(v,y,z,Z,Q,L))continue;let ne=c[he],ae=o>1?c[he+1]:0,ie=o>2?c[he+2]:0,ce=0,J=0;if(B>0&&Fe>0){if(!$o(v,y,z+ne*B,Z+ae*B,Q+ie*B,Y))continue;ce=(Y[0]-L[0])*d/B,J=(Y[1]-L[1])*d/B}U++;let Re=_.x+L[0]*d-n.x,Te=_.y+L[1]*d-n.y,de=Math.max(0,Math.ceil((Re-$)/x-.5)),we=Math.min(E-1,Math.floor((Re+$)/x-.5)),Ie=Math.max(0,Math.ceil((Te-$)/A-.5)),Ne=Math.min(M-1,Math.floor((Te+$)/A-.5)),ve=Math.sqrt(Fe);for(let ge=Ie;ge<=Ne;ge++){let Oe=(ge+.5)*A-Te;for(let Be=de;Be<=we;Be++){let De=(Be+.5)*x-Re,Pe=De*De+Oe*Oe;if(Pe>$*$)continue;let X=Math.exp(-Pe/(2*S*S)),ee=ge*E+Be;w[ee]+=X,k[ee*2]+=X*ce,k[ee*2+1]+=X*J,N[ee]+=X*ve}}}let F={arrows:[],step:m,strokeWidth:Bl(m),speedMax:u*h,colormapId:f,label:s,cells:U};if(U===0)return F;let C=[...w].filter(re=>re>0).sort((re,he)=>re-he),R=C[Math.min(C.length-1,Math.floor(.99*(C.length-1)))],G=Nl*R,W=0,fe=0;for(let re=0;re<I;re++){if(!(w[re]>0)||w[re]<G)continue;let he=Math.max(1,w[re]);W+=Math.hypot(k[re*2],k[re*2+1])/he,fe++}if(!(W>0))return F;let ye=Dl*Math.min(x,A)/(W/fe),Ke=Ct(f),ze=[];for(let re=0;re<I;re++){if(!(w[re]>0)||w[re]<G)continue;let he=Math.max(1,w[re]),Fe=k[re*2]/he*ye,Ee=k[re*2+1]/he*ye,z=Math.hypot(Fe,Ee);if(!(z>.05*x))continue;let Z=n.x+(re%E+.5)*x,Q=n.y+(Math.floor(re/E)+.5)*A,ne=Math.min(1,N[re]/w[re]/u),ae=Ke.sample(ne).map(ie=>Math.round(Math.max(0,Math.min(1,ie))*255));ze.push({x0:Z-Fe/2,y0:Q-Ee/2,x1:Z+Fe/2,y1:Q+Ee/2,head:Math.min(z*.45,.4*Math.min(x,A)),rgb:ae})}return{...F,arrows:ze}}a(Wi,"planVectorFieldFigure");function Bl(e){return Math.max(.6,e*.07)}a(Bl,"strokeWidthOf");function Xi(e){let t=e.x1-e.x0,o=e.y1-e.y0,r=Math.hypot(t,o),i=t/r,n=o/r,l=e.x1-i*e.head,s=e.y1-n*e.head,f=e.head*.5;return[e.x1,e.y1,l-n*f,s+i*f,l+n*f,s-i*f]}a(Xi,"headOf");function Yi(e){let t=e.x1-e.x0,o=e.y1-e.y0,r=Math.hypot(t,o);return[e.x1-t/r*e.head*.8,e.y1-o/r*e.head*.8]}a(Yi,"shaftEnd");function Gl(e){return e===0?"0":e>=100?String(Math.round(e)):String(Number(e.toPrecision(3)))}a(Gl,"formatSpeed");function Hi(e){return[`${e.label}: mean arrows of nearby cells`,`speed 0 – ${Gl(e.speedMax)}`]}a(Hi,"vectorFieldKeyText");function Vi(e){let[t,o]=Hi({label:e.label,speedMax:e.maxMagnitude*e.unitsPerRender});return{label:t,speed:o,colormapId:e.colormapId}}a(Vi,"vectorFieldLegendKey");var ue=a(e=>e.toFixed(2),"f");function jl(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i,haloColor:n,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");let s=['<g class="cellucid-vector-field" stroke-linecap="round" stroke-linejoin="round">'],f=e.strokeWidth;for(let c of e.arrows){let[u,h]=Yi(c),y=Xi(c).map(ue).join(" "),g=`rgb(${c.rgb.join(",")})`,v=q(n);s.push(`<path d="M${ue(c.x0)} ${ue(c.y0)}L${ue(u)} ${ue(h)}" fill="none" stroke="${v}" stroke-width="${ue(f*2.6)}"/><polygon points="${y}" fill="${v}" stroke="${v}" stroke-width="${ue(f*1.6)}"/><path d="M${ue(c.x0)} ${ue(c.y0)}L${ue(u)} ${ue(h)}" fill="none" stroke="${g}" stroke-width="${ue(f)}"/><polygon points="${y}" fill="${g}"/>`)}return s.push("</g>"),l&&s.push(Ul(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i})),s.join("")}a(jl,"renderSvgVectorField");function Zi(e,{plotRect:t,fontSizePx:o,measure:r}){let[i,n]=Hi(e),l=Math.max(8,o*.85),s=l*.5,f=l*5,c=l*2.2,u=t.width-s*4-c,h=r(i,l)<=u?[i]:Fo(i,u,l,r),y=[...h,n],v=Math.max(...h.map(E=>r(E,l)+c),r(n,l)+f+l*.6)+s*2,_=l*(1.4*(y.length-1)+1.2)+s*2,d=Math.max(t.x+s,t.x+t.width-v-s),m=Math.max(t.y+s,t.y+t.height-_-s);return{lines:y,labelLines:h.length,size:l,pad:s,rampWidth:f,x:d,y:m,width:v,height:_}}a(Zi,"planVectorFieldKey");function qi(e,t){return e.length*t*.62}a(qi,"estimateTextWidth");function Ul(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i}){if(e.arrows.length===0)return"";let n=Zi(e,{plotRect:t,fontSizePx:i,measure:qi}),l=Ct(e.colormapId),s=[0,.25,.5,.75,1].map(m=>{let E=l.sample(m).map(M=>Math.round(Math.max(0,Math.min(1,M))*255));return`<stop offset="${m}" stop-color="rgb(${E.join(",")})"/>`}).join(""),f=`cellucid-vector-ramp-${Math.round(n.x)}-${Math.round(n.y)}`,c=n.y+n.pad+n.size,u=a(m=>c+m*n.size*1.4,"lineAt"),h=u(n.labelLines),y=c-n.size*.35,g=l.sample(.6).map(m=>Math.round(Math.max(0,Math.min(1,m))*255)),v=n.x+n.pad,_=v+n.size*1.6,d=n.lines.slice(0,n.labelLines).map((m,E)=>`<text x="${ue(_+n.size*.6)}" y="${ue(u(E))}" fill="${q(o.surfaceInk)}">${q(m)}</text>`).join("");return`<g class="cellucid-vector-field-key" font-family="${q(r)}" font-size="${ue(n.size)}"><defs><linearGradient id="${f}">${s}</linearGradient></defs><rect x="${ue(n.x)}" y="${ue(n.y)}" width="${ue(n.width)}" height="${ue(n.height)}" rx="${ue(n.size*.3)}" fill="${q(o.surface)}" fill-opacity="0.85" stroke="${q(o.frame)}"/><path d="M${ue(v)} ${ue(y)}L${ue(_-n.size*.4)} ${ue(y)}" stroke="rgb(${g.join(",")})" stroke-width="${ue(Math.max(1,n.size*.12))}"/><polygon points="${ue(_)} ${ue(y)} ${ue(_-n.size*.55)} ${ue(y-n.size*.3)} ${ue(_-n.size*.55)} ${ue(y+n.size*.3)}" fill="rgb(${g.join(",")})"/>`+d+`<rect x="${ue(v)}" y="${ue(h-n.size*.75)}" width="${ue(n.rampWidth)}" height="${ue(n.size*.7)}" fill="url(#${f})"/><text x="${ue(v+n.rampWidth+n.size*.6)}" y="${ue(h)}" fill="${q(o.surfaceInk)}">${q(n.lines[n.labelLines])}</text></g>`}a(Ul,"renderSvgKey");function Kl(e,t,{plotRect:o,ink:r,fontFamily:i,fontSizePx:n,haloColor:l,inPlotKey:s}){if(typeof s!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.lineCap="round",e.lineJoin="round";let f=t.strokeWidth;for(let c of["halo","color"])for(let u of t.arrows){let[h,y]=Yi(u),g=Xi(u),v=c==="halo"?l:`rgb(${u.rgb.join(",")})`;e.strokeStyle=v,e.fillStyle=v,e.lineWidth=c==="halo"?f*2.6:f,e.beginPath(),e.moveTo(u.x0,u.y0),e.lineTo(h,y),e.stroke(),e.beginPath(),e.moveTo(g[0],g[1]),e.lineTo(g[2],g[3]),e.lineTo(g[4],g[5]),e.closePath(),e.fill(),c==="halo"&&(e.lineWidth=f*1.6,e.stroke())}if(s&&t.arrows.length>0){let c=Zi(t,{plotRect:o,fontSizePx:n,measure:a((M,x)=>(e.font=`${x}px ${i}`,Math.max(e.measureText(M).width,qi(M,x))),"measure")}),u=Ct(t.colormapId);e.globalAlpha=.85,e.fillStyle=r.surface,e.fillRect(c.x,c.y,c.width,c.height),e.globalAlpha=1,e.strokeStyle=r.frame,e.lineWidth=1,e.strokeRect(c.x,c.y,c.width,c.height);let h=c.y+c.pad+c.size,y=a(M=>h+M*c.size*1.4,"lineAt"),g=y(c.labelLines),v=h-c.size*.35,_=`rgb(${u.sample(.6).map(M=>Math.round(Math.max(0,Math.min(1,M))*255)).join(",")})`,d=c.x+c.pad,m=d+c.size*1.6;e.strokeStyle=_,e.fillStyle=_,e.lineWidth=Math.max(1,c.size*.12),e.beginPath(),e.moveTo(d,v),e.lineTo(m-c.size*.4,v),e.stroke(),e.beginPath(),e.moveTo(m,v),e.lineTo(m-c.size*.55,v-c.size*.3),e.lineTo(m-c.size*.55,v+c.size*.3),e.closePath(),e.fill();let E=e.createLinearGradient(d,0,d+c.rampWidth,0);for(let M of[0,.25,.5,.75,1])E.addColorStop(M,`rgb(${u.sample(M).map(x=>Math.round(Math.max(0,Math.min(1,x))*255)).join(",")})`);e.fillStyle=E,e.fillRect(d,g-c.size*.75,c.rampWidth,c.size*.7),e.fillStyle=r.surfaceInk,e.font=`${c.size}px ${i}`,e.textBaseline="alphabetic",e.textAlign="left",c.lines.slice(0,c.labelLines).forEach((M,x)=>e.fillText(M,m+c.size*.6,y(x))),e.fillText(c.lines[c.labelLines],d+c.rampWidth+c.size*.6,g)}e.restore()}a(Kl,"drawCanvasVectorField");function wh({data:e,dimension:t,renderState:o,plotRect:r,crop:i,ink:n,fontFamily:l,fontSizePx:s,haloColor:f,inPlotKey:c}){if(e.vectorField===null||e.vectorField===void 0)return"";let u=Wi({vectorField:e.vectorField,positions:e.positions,dimension:t,transparency:e.transparency,renderState:o,plotRect:r,crop:i});return jl(u,{plotRect:r,ink:n,fontFamily:l,fontSizePx:s,haloColor:f,inPlotKey:c})}a(wh,"vectorFieldSvgOf");function vh(e,{data:t,dimension:o,renderState:r,plotRect:i,crop:n,ink:l,fontFamily:s,fontSizePx:f,haloColor:c,inPlotKey:u}){if(t.vectorField===null||t.vectorField===void 0)return;let h=Wi({vectorField:t.vectorField,positions:t.positions,dimension:o,transparency:t.transparency,renderState:r,plotRect:i,crop:n});Kl(e,h,{plotRect:i,ink:l,fontFamily:s,fontSizePx:f,haloColor:c,inPlotKey:u})}a(vh,"drawCanvasVectorFieldOf");var Ue=20,Ko=34,Fr=14,Vt=16,Wl=10,ea=a(e=>Wl*e,"legendMinWidthBeside"),Xl=10,Wo=8,zr=96,Yl=.5,ta=80,Hl=64,Rt=1e-6;function oa(e){let t=Number(e);return t>0?t:Fr}a(oa,"titleFontOf");function ra(e){let t=Number(e);return t>0?t:12}a(ra,"legendFontOf");function na({width:e,height:t,plotAspect:o,title:r="",titleFontSizePx:i=Fr,axes:n=null,includeLegend:l=!0,legendPosition:s="right",legendModel:f=null,legendFieldKey:c=null,legendHighlight:u=null,legendVectorKey:h=null,legendPagaKey:y=null,legendFontSizePx:g=12,fontFamily:v="Arial, Helvetica, sans-serif",measureText:_=null}){let d=_??io(v),m=String(r||"").trim(),E=m!=="",M=oa(i),{width:x,height:A}=Rn({aspect:o,width:Math.max(1,Math.round(e)),height:Math.max(1,Math.round(t))}),S=n===null?null:Or({...n,plotWidth:x,plotHeight:A,measureText:d}),$=a(ye=>Math.max(Xl,S===null?0:S.margins[ye]),"margin"),I=$("left"),w=$("right"),k=$("top"),N=$("bottom"),L=E?Ko:0,Y={x:Ue+I,y:Ue+L+k,width:x,height:A},B=Y.x+x+w,U=Y.y+A+N,P=null,F=null;if(l&&(f||u||h||y)){let ye=ra(g);s==="right"?(F=$t({model:f,fieldKey:c,fontPx:ye,measureText:d,placement:"beside",extentPx:A,minWidth:ea(ye),highlight:u,vectorKey:h,pagaKey:y}),P={x:B+Vt,y:Y.y,width:F.width,height:F.height}):(F=$t({model:f,fieldKey:c,fontPx:ye,measureText:d,placement:"below",extentPx:x,highlight:u,vectorKey:h,pagaKey:y}),P={x:Y.x,y:U+Vt,width:F.width,height:F.height})}let C=E?d(m,M):0,R=Math.max(B,P?P.x+P.width:0,Ue+C),G=Math.max(U,P?P.y+P.height:0),W=Math.ceil(R+Ue),fe=Math.ceil(G+Ue);return{outerPadding:Ue,totalWidth:W,totalHeight:fe,titleFontPx:M,titleRect:E?{x:Ue,y:Ue,width:W-Ue*2,height:Ko}:null,plotRect:Y,axes:S,legendRect:P,legendPlan:F,vectorKeyInLegend:F!==null&&F.vectorKey!==null&&F.vectorKey!==void 0,pagaKeyInLegend:F!==null&&F.pagaKey!==null&&F.pagaKey!==void 0}}a(na,"computeSingleViewLayout");function Vl(e,t){return e.label===t.label&&e.speed===t.speed&&e.colormapId===t.colormapId}a(Vl,"sameVectorKey");function Zl(e,t){return e.label===t.label}a(Zl,"samePagaKey");function Ji(e,t){let o=e.filter(r=>r!==null);return o.length>0&&o.every(r=>t(r,o[0]))?o[0]:null}a(Ji,"sharedKeyOf");function ql(e,t){if(!Number.isSafeInteger(e)||e<1)throw new RangeError("A grid figure arranges one or more panels.");if(!Number.isSafeInteger(t)||t<1)throw new RangeError("A grid figure needs its arrangement's columns (a whole number, at least 1).");let o=Math.min(t,e);return{cols:o,rows:Math.ceil(e/o)}}a(ql,"computeGridDims");function Jl(e){return{padding:je(Math.round(e*.65),6,12),header:Math.max(18,Math.round(e*1.5))}}a(Jl,"gridCellMetrics");function Ql({plotHeight:e,cols:t,rows:o,plotAspects:r,titleWidths:i,panelAxes:n,paneLegends:l,sharedLegend:s,legendPosition:f,metrics:c,legendFontPx:u,measure:h}){let{padding:y,header:g}=c,v=new Array(t).fill(0),_=new Array(t).fill(0),d=new Array(t).fill(0),m=new Array(t).fill(0),E=new Array(o).fill(0),M=new Array(o).fill(0),x=new Array(o).fill(0),A=new Array(o).fill(0),S=a(R=>R%t,"colOf"),$=a(R=>Math.floor(R/t),"rowOf"),I=r.map((R,G)=>{let W=S(G),fe=$(G);if(d[W]=Math.max(d[W],e*R),n[G]===null)return null;let ye=Or({...n[G],plotWidth:e*R,plotHeight:e,measureText:h});return v[W]=Math.max(v[W],ye.margins.left),_[W]=Math.max(_[W],ye.margins.right),E[fe]=Math.max(E[fe],ye.margins.top),M[fe]=Math.max(M[fe],ye.margins.bottom),ye}),w=l.map((R,G)=>{if(R===null||R.side!=="right")return null;let W=$t({model:R.model,fieldKey:R.fieldKey,fontPx:u,measureText:h,placement:"beside",extentPx:e,minWidth:zr,highlight:R.highlight,vectorKey:R.vectorKey,pagaKey:R.pagaKey});return m[S(G)]=Math.max(m[S(G)],Wo+W.width),A[$(G)]=Math.max(A[$(G)],W.height),W}),k=d.map((R,G)=>v[G]+R+_[G]+m[G]);i.forEach((R,G)=>{let W=S(G),fe=v[W]+(d[W]-e*r[G])/2;k[W]=Math.max(k[W],fe+R)});let N=a((R,G)=>$t({model:R.model,fieldKey:R.fieldKey,fontPx:u,measureText:h,placement:"below",extentPx:G,minWidth:zr,highlight:R.highlight,vectorKey:R.vectorKey,pagaKey:R.pagaKey}),"planBelow");l.forEach((R,G)=>{if(R===null||R.side!=="below")return;let W=S(G);k[W]=Math.max(k[W],N(R,k[W]).width)}),l.forEach((R,G)=>{if(R===null||R.side!=="below")return;let W=N(R,k[S(G)]);w[G]=W,x[$(G)]=Math.max(x[$(G)],Wo+W.height)});let L=k.map(R=>y*2+R),Y=M.map((R,G)=>y*2+g+E[G]+Math.max(e+R+x[G],A[G])),B=L.reduce((R,G)=>R+G,0),U=Y.reduce((R,G)=>R+G,0),P=null,F=B,C=U;return s!==null&&f==="right"?(P=$t({model:s.model,fieldKey:s.fieldKey,fontPx:u,measureText:h,placement:"beside",extentPx:U-y*2-g-E[0],minWidth:ea(u),highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),F=B+Vt+P.width,C=Math.max(U,y+g+E[0]+P.height)):s!==null&&(P=$t({model:s.model,fieldKey:s.fieldKey,fontPx:u,measureText:h,placement:"below",extentPx:B-y*2,highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),F=Math.max(B,y*2+P.width),C=U+Vt+P.height),{plotHeight:e,axes:I,colAxisLeft:v,colAxisRight:_,colPlotWidth:d,rowAxisTop:E,rowAxisBottom:M,colWidths:L,rowHeights:Y,gridWidth:B,gridHeight:U,plans:w,sharedPlan:P,contentWidth:F,contentHeight:C}}a(Ql,"composeGrid");function ia({width:e,height:t,columns:o,views:r,plotAspects:i,panelAxes:n,title:l="",titleFontSizePx:s=Fr,includeLegend:f=!0,legendPosition:c="right",legendHighlight:u=null,legendVectorKeys:h=null,legendPagaKeys:y=null,fontSize:g,legendFontSizePx:v=12,fontFamily:_="Arial, Helvetica, sans-serif",measureText:d=null}){if(!Array.isArray(i)||i.length!==r.length)throw new TypeError("Grid figure layout requires one plot aspect per view.");if(!Array.isArray(n)||n.length!==r.length||n.some(X=>X!==null&&(typeof X!="object"||typeof X.bounds!="object"||X.bounds===null)))throw new TypeError("Grid figure layout requires what each panel's axes show, or null (figurePanelAxes).");if(u!==null&&(!Array.isArray(u.panels)||u.panels.length!==r.length))throw new TypeError("Grid figure layout requires whether each panel draws highlighted cells.");for(let X of i)if(!(typeof X=="number"&&Number.isFinite(X)&&X>0))throw new TypeError("A grid panel's plot aspect must be a finite positive number.");let m=d??io(_),E=String(l||"").trim(),M=E!=="",x=oa(s),A=ra(v),S=M?Ko:0,$=Ue,I=Ue+S,w=Math.max(1,Math.round(e)),k=Math.max(1,Math.round(t)),{cols:N,rows:L}=ql(r.length,o),Y=Jl(g),B=a(X=>u!==null&&u.panels[X]?u.entry:null,"highlightOf"),U=u!==null&&u.panels.some(Boolean)?u.entry:null;if(h!==null&&(!Array.isArray(h)||h.length!==r.length))throw new TypeError("Grid figure layout requires one vector field key (or null) per panel.");if(y!==null&&(!Array.isArray(y)||y.length!==r.length))throw new TypeError("Grid figure layout requires one PAGA graph key (or null) per panel.");let P=a(X=>f&&h!==null?h[X]??null:null,"vectorKeyOf"),F=a(X=>f&&y!==null?y[X]??null:null,"pagaKeyOf"),C=r.map((X,ee)=>P(ee)),R=r.map((X,ee)=>F(ee)),G=Ji(C,Vl),W=Ji(R,Zl),fe=f?Pi(r):null,ye=r.every(X=>X.scientificState.legendModel==null),Ke=(C.every(X=>X===null)||G!==null)&&(R.every(X=>X===null)||W!==null),ze=fe!==null?{...fe,highlight:U,vectorKey:G,pagaKey:W}:f&&ye&&Ke&&(U!==null||G!==null||W!==null)?{fieldKey:null,model:null,highlight:U,vectorKey:G,pagaKey:W}:null,re=r.map((X,ee)=>m(Ki(X,ee),g)),he=Hl;for(let X of i)he=Math.max(he,ta/X);he=Math.ceil(he-Rt);let Fe=a((X,ee,be=ze)=>Ql({plotHeight:X,cols:N,rows:L,plotAspects:i,titleWidths:re,panelAxes:n,paneLegends:ee,sharedLegend:be,legendPosition:c,metrics:Y,legendFontPx:A,measure:m}),"compose"),Ee=a(X=>Math.max((Ue*2+X.contentWidth)/w,(Ue*2+S+X.contentHeight)/k),"overflowOf"),z=a((X,ee,be=!0)=>Ee(Fe(X,ee,be?ze:null))<=1+Rt,"fitsAt"),Z=a((X,ee=!0)=>{let be=a($e=>z($e,X,ee),"fits"),H=he;if(!be(H))return H;let V=Math.max(H,k);if(be(V))return V;for(;V-H>1;){let $e=Math.floor((H+V)/2);be($e)?H=$e:V=$e}return H},"largestFitting"),Q=Z(r.map(()=>null),!1),ne=r.map(()=>null);if(f&&ze===null){let X=r.map((be,H)=>{let V=be.scientificState.legendModel??null,$e=B(H),te=P(H),pe=F(H);return V===null&&$e===null&&te===null&&pe===null?null:{model:V,fieldKey:V===null?null:be.scientificState.fieldKey,highlight:$e,vectorKey:te,pagaKey:pe}}),ee=a(be=>X.map(H=>H===null?null:{...H,side:be}),"sided");if(c==="right"){let be=X.map((H,V)=>{if(H===null)return null;let $e=$t({model:H.model,fieldKey:H.fieldKey,fontPx:A,measureText:m,placement:"beside",extentPx:Q,minWidth:zr,highlight:H.highlight,vectorKey:H.vectorKey,pagaKey:H.pagaKey});return{...H,side:$e.width<=Q*i[V]?"right":"below"}});ne=ie([be,ee("right"),ee("below")])}else ne=ee("below")}function ae(X){return Math.max(Z(X),Math.min(Q,Math.ceil(Q*Yl-Rt)),he)}a(ae,"heightFor");function ie(X){let ee=null;for(let be of X){let H=ae(be),V=Math.max(1,Ee(Fe(H,be)));if(V<=1+Rt)return be;(ee===null||V<ee.overflow-Rt||Math.abs(V-ee.overflow)<=Rt&&H>ee.plotHeight)&&(ee={arrangement:be,plotHeight:H,overflow:V})}return ee.arrangement}a(ie,"arrangementOf");let ce=ae(ne),J=Fe(ce,ne),{plotHeight:Re}=J,{padding:Te,header:de}=Y,we=[],Ie=$;for(let X of J.colWidths)we.push(Ie),Ie+=X;let Ne=[],ve=I;for(let X of J.rowHeights)Ne.push(ve),ve+=X;let ge=r.map((X,ee)=>{let be=ee%N,H=Math.floor(ee/N),V=we[be],$e=Ne[H],te=Re*i[ee],pe=V+Te+J.colAxisLeft[be],le={x:pe+(J.colPlotWidth[be]-te)/2,y:$e+Te+de+J.rowAxisTop[H],width:te,height:Re},xe=ne[ee],We=J.plans[ee],Ge=null;return xe!==null&&xe.side==="right"?Ge={x:pe+J.colPlotWidth[be]+J.colAxisRight[be]+Wo,y:le.y,width:We.width,height:We.height}:xe!==null&&(Ge={x:V+Te,y:le.y+Re+J.rowAxisBottom[H]+Wo,width:We.width,height:We.height}),{legendModel:xe?.model??null,legendFieldKey:xe?.fieldKey??null,legendPlan:xe===null?null:We,legendSide:xe?.side??null,labelX:le.x,labelY:$e+Te+Math.min(g,de),panelRect:{x:V+1,y:$e+1,width:J.colWidths[be]-2,height:J.rowHeights[H]-2},plotRect:le,axes:J.axes[ee],legendRect:Ge,vectorKeyInLegend:P(ee)!==null&&(xe!==null&&xe.vectorKey!==null||ze!==null&&ze.vectorKey!==null),pagaKeyInLegend:F(ee)!==null&&(xe!==null&&xe.pagaKey!==null||ze!==null&&ze.pagaKey!==null)}}),Oe=null;J.sharedPlan!==null&&(Oe=c==="right"?{x:$+J.gridWidth+Vt,y:I+Te+de+J.rowAxisTop[0],width:J.sharedPlan.width,height:J.sharedPlan.height}:{x:$+Te,y:I+J.gridHeight+Vt,width:J.sharedPlan.width,height:J.sharedPlan.height});let Be=M?m(E,x):0,De=Math.ceil(Math.max($+J.contentWidth,Ue+Be)+Ue-Rt),Pe=Math.ceil(I+J.contentHeight+Ue-Rt);return{outerPadding:Ue,totalWidth:De,totalHeight:Pe,plotHeight:Re,titleFontPx:x,titleRect:M?{x:Ue,y:Ue,width:De-Ue*2,height:Ko}:null,sharedLegend:ze,sharedLegendRect:Oe,sharedLegendPlan:J.sharedPlan,panes:ge}}a(ia,"computeGridFigureLayout");function Fh(e,{includeLegend:t=e.options.includeLegend}={}){let o=e.options,r=e.views,i=o.crop,n=Gi(r,o.includeAxes),l=r.map((g,v)=>{if(!n[v])return null;let _=ji({renderState:g.renderState,crop:i,dimension:g.scientificState.dimensionLevel,cameraState:g.cameraState,normTransform:g.scientificState.normTransform});return _===null?null:{bounds:_,xLabel:o.xLabel,yLabel:o.yLabel,tickFontPx:o.tickFontSizePx,labelFontPx:o.axisLabelFontSizePx}}),s=t?Fn(e):null,f=r.map(g=>t&&g.data?.vectorField?Vi(g.data.vectorField):null),c=r.map(g=>t&&g.data?.paga?dr(g.data.paga):null),u=r.map(g=>kn({renderState:g.renderState,crop:i})),h={width:e.width,height:e.height,title:e.title.trim(),titleFontSizePx:o.titleFontSizePx,includeLegend:t,legendPosition:o.legendPosition,legendFontSizePx:o.legendFontSizePx,fontFamily:o.fontFamily};if(r.length===1){let g=r[0].scientificState,v={...h,plotAspect:u[0],axes:l[0],legendModel:t?g.legendModel:null,legendFieldKey:t?g.fieldKey:null,legendHighlight:s?.entry??null,legendVectorKey:f[0],legendPagaKey:c[0]};return{single:e.height===null?ec(v):na(v),grid:null}}let y={...h,columns:e.gridColumns,views:r,plotAspects:u,panelAxes:l,legendHighlight:s,legendVectorKeys:f,legendPagaKeys:c,fontSize:o.fontSizePx};return{single:null,grid:e.height===null?tc(y):ia(y)}}a(Fh,"computeFigureLayout");function aa(e,t){return e.totalWidth>=t?e:{...e,totalWidth:t,titleRect:e.titleRect===null?null:{...e.titleRect,width:t-e.outerPadding*2}}}a(aa,"widenTo");function ec(e){let t=Qi(e);if(t.totalWidth<=Math.round(e.width)||e.legendPosition!=="right"||t.legendRect===null)return{...t,legendMovedBelow:!1};let o=Qi({...e,legendPosition:"bottom"});return o.totalWidth<t.totalWidth?{...o,legendMovedBelow:!0}:{...t,legendMovedBelow:!1}}a(ec,"fillSingleViewWidth");function Qi(e){let t=Math.max(1,Math.round(e.width)),o=e.plotAspect,r=Math.min(ta,t),i=a(s=>na({...e,width:s,height:Math.max(1,Math.ceil(s/o))}),"at"),n=t;for(;;){let s=i(n),f=s.totalWidth-t;if(f<=0)return aa(s,t);let c=Math.min(n-1,n-f);if(c<r)break;n=c}let l=null;for(let s=r;;s=Math.min(t,Math.ceil(s*1.25))){let f=i(s);if((l===null||f.totalWidth<l.totalWidth)&&(l=f),s>=t)break}return l}a(Qi,"fillWithLegendAsAsked");function tc(e){let t=Math.max(1,Math.round(e.width)),o=Math.ceil(t/Math.min(...e.plotAspects))*Math.max(1,e.views.length);return aa(ia({...e,height:o+t}),t)}a(tc,"fillGridWidth");function Xo(e){return Number(e)*180/Math.PI}a(Xo,"toDegrees");function Yo(e){let t=Number(e);if(!Number.isFinite(t))return 0;for(;t<=-180;)t+=360;for(;t>180;)t-=360;return t}a(Yo,"normalizeDegrees");function Zt(e,t){let o=e,r=t[0],i=t[1],n=t[2];return[o[0]*r+o[4]*i+o[8]*n,o[1]*r+o[5]*i+o[9]*n,o[2]*r+o[6]*i+o[10]*n]}a(Zt,"transformDirection");function sa(e,t){return Math.sqrt(e*e+t*t)||1}a(sa,"length2");function oc(e,t,o,r,i,n){let l=je(n,0,Math.min(r,i)/2);if(typeof e.roundRect=="function"){e.beginPath(),e.roundRect(t,o,r,i,l);return}e.beginPath(),e.moveTo(t+l,o),e.arcTo(t+r,o,t+r,o+i,l),e.arcTo(t+r,o+i,t,o+i,l),e.arcTo(t,o+i,t,o,l),e.arcTo(t,o,t+r,o,l),e.closePath()}a(oc,"beginRoundRectPath");function la(e,t){if(typeof t!="number"||!Number.isFinite(t)||t<=0)throw new TypeError("Orientation indicator plotScale must be a finite positive number.");return{x:0,y:0,width:e.width/t,height:e.height/t}}a(la,"viewportFrameOf");function ca(e){let t=ut(e,"Orientation-indicator camera state"),o=t.navigationMode;if(o==="orbit"){let r=t.orbit.theta,i=t.orbit.phi,n=Yo(Xo(r)),l=je(Yo(90-Xo(i)),-90,90);return[`az ${n.toFixed(0)}°`,`el ${l.toFixed(0)}°`]}if(o==="free"){let r=t.freefly.yaw,i=t.freefly.pitch,n=Yo(Xo(r)),l=je(Yo(Xo(i)),-90,90);return[`yaw ${n.toFixed(0)}°`,`pit ${l.toFixed(0)}°`]}return[]}a(ca,"getAngleLines");function Bh({plotRect:e,plotScale:t,viewMatrix:o,cameraState:r,fontFamily:i="Arial, Helvetica, sans-serif",fontSize:n=11,sizePx:l=null,marginPx:s=null,padPx:f=null,ink:c=St}){let u=c.surfaceInk;if(!e||!o)return"";let h=la(e,t),y=je(Math.round(Number(n)||11),6,48),g=je(Math.round(Number.isFinite(s)?s:y*.9),8,18),v=Math.floor(Math.min(h.width,h.height)-g*2);if(!Number.isFinite(v)||v<50)return"";let _=Number.isFinite(l)?l:y*6.5,d=je(Math.round(_),76,Math.min(160,v)),m=je(Math.round(Number.isFinite(f)?f:y*.7),6,Math.max(6,Math.round(d*.18))),E=Math.max(2,Math.round(y/5)),M=je(Math.round(y*.55),6,10),x=h.x+h.width-d-g,A=h.y+g,S=x+d/2,$=ca(r),I=Math.max(10,Math.round(y*1.15)),w=$.length?$.length*I+4:0,k=Math.max(1,d-m*2-w),N=A+m+k/2,L=Math.max(10,Math.min(d-m*2,k)*.38),Y=Zt(o,[1,0,0]),B=Zt(o,[0,1,0]),U=Zt(o,[0,0,1]),P=[{name:"X",v:Y,color:"#ef4444"},{name:"Y",v:B,color:"#22c55e"},{name:"Z",v:U,color:"#3b82f6"}];P.sort((C,R)=>(R.v[2]||0)-(C.v[2]||0));let F=[];F.push(`<g transform="translate(${e.x} ${e.y}) scale(${t})" font-family="${q(i)}" font-size="${y}" fill="${q(u)}">`),F.push(`<rect x="${x}" y="${A}" width="${d}" height="${d}" rx="${M}" fill="${c.surface}" fill-opacity="0.85" stroke="${c.frame}" stroke-width="1"/>`);for(let C of P){let R=C.v[0],G=C.v[1],W=C.v[2],fe=sa(R,G),ye=R/fe*L,Ke=-G/fe*L,ze=je(.35+(1-(W+1)/2)*.65,.35,1),re=S+ye,he=N+Ke,Fe=ye/Math.max(1e-6,L),Ee=Ke/Math.max(1e-6,L),z=je(Math.round(y*.55),5,10),Z=re+Fe*z,Q=he+Ee*z,ne=Fe>.25?"start":Fe<-.25?"end":"middle";F.push(`<line x1="${S}" y1="${N}" x2="${re}" y2="${he}" stroke="${C.color}" stroke-width="${E}" stroke-linecap="round" opacity="${ze.toFixed(3)}"/>`),F.push(`<text x="${Z}" y="${Q}" text-anchor="${ne}" dominant-baseline="middle" fill="${C.color}" font-weight="600" opacity="${ze.toFixed(3)}" stroke="none">${C.name}</text>`)}if($.length){let C=A+d-m;for(let R=0;R<$.length;R++){let G=C-($.length-1-R)*I;F.push(`<text x="${x+d/2}" y="${G}" text-anchor="middle" fill="${c.surfaceInk}" stroke="none">${q($[R])}</text>`)}}return F.push("</g>"),F.join("")}a(Bh,"renderSvgOrientationIndicator");function Gh({ctx:e,plotRect:t,plotScale:o,viewMatrix:r,cameraState:i,fontFamily:n="Arial, Helvetica, sans-serif",fontSize:l=11,sizePx:s=null,marginPx:f=null,padPx:c=null,ink:u=St}){if(!e||!t||!r)return;let h=la(t,o),y=je(Math.round(Number(l)||11),6,48),g=je(Math.round(Number.isFinite(f)?f:y*.9),8,18),v=Math.floor(Math.min(h.width,h.height)-g*2);if(!Number.isFinite(v)||v<50)return;let _=Number.isFinite(s)?s:y*6.5,d=je(Math.round(_),76,Math.min(160,v)),m=je(Math.round(Number.isFinite(c)?c:y*.7),6,Math.max(6,Math.round(d*.18))),E=Math.max(2,Math.round(y/5)),M=je(Math.round(y*.55),6,10),x=h.x+h.width-d-g,A=h.y+g,S=x+d/2,$=ca(i),I=Math.max(10,Math.round(y*1.15)),w=$.length?$.length*I+4:0,k=Math.max(1,d-m*2-w),N=A+m+k/2,L=Math.max(10,Math.min(d-m*2,k)*.38),Y=Zt(r,[1,0,0]),B=Zt(r,[0,1,0]),U=Zt(r,[0,0,1]),P=[{name:"X",v:Y,color:"#ef4444"},{name:"Y",v:B,color:"#22c55e"},{name:"Z",v:U,color:"#3b82f6"}];P.sort((F,C)=>(C.v[2]||0)-(F.v[2]||0)),e.save(),e.translate(t.x,t.y),e.scale(o,o),e.globalAlpha=.85,e.fillStyle=u.surface,e.strokeStyle=u.frame,e.lineWidth=1,oc(e,x,A,d,d,M),e.fill(),e.globalAlpha=1,e.stroke();for(let F of P){let C=F.v[0],R=F.v[1],G=F.v[2],W=sa(C,R),fe=C/W*L,ye=-R/W*L,Ke=je(.35+(1-(G+1)/2)*.65,.35,1),ze=S+fe,re=N+ye;e.globalAlpha=Ke,e.strokeStyle=F.color,e.lineWidth=E,e.beginPath(),e.moveTo(S,N),e.lineTo(ze,re),e.stroke();let he=fe/Math.max(1e-6,L),Fe=ye/Math.max(1e-6,L),Ee=je(Math.round(y*.55),5,10),z=ze+he*Ee,Z=re+Fe*Ee;e.fillStyle=F.color,e.font=`600 ${y}px ${n}`,e.textAlign=he>.25?"left":he<-.25?"right":"center",e.textBaseline="middle",e.fillText(F.name,z,Z)}if(e.globalAlpha=1,$.length){e.fillStyle=u.surfaceInk,e.font=`${y}px ${n}`,e.textAlign="center",e.textBaseline="alphabetic";let F=A+d-m;for(let C=0;C<$.length;C++){let R=F-($.length-1-C)*I;e.fillText($[C],x+d/2,R)}}e.restore()}a(Gh,"drawCanvasOrientationIndicator");function fa(e){return{points:!!e?.points,labels:!!e?.labels}}a(fa,"normalizeFlags");function ua(e,t){if(!Array.isArray(e)||!Number.isFinite(t))return"";let o=e[t];return o==null?"":String(o)}a(ua,"getLabelAtIndex");function Hh({positions:e,colors:t,labelTexts:o=null,flags:r=null,renderState:i,plotRect:n,pointDiameterViewportPx:l,crop:s=null,fontFamily:f="Arial, Helvetica, sans-serif",labelFontSizePx:c=12,labelColor:u="#111",haloColor:h="#ffffff"}){let y=fa(r);if(!y.points&&!y.labels||!e||!t||!i?.mvpMatrix)return"";let g=Math.max(6,Math.round(Number(c)||12)),v=Math.max(1.5,Math.round(g*.28)),_=q(u),d=[];return d.push(`<g font-family="${q(f)}" fill="${q(u)}">`),ir({positions:e,dimension:3,colors:t,colorAlpha:"opacity",transparency:null,renderState:i,plotRect:n,pointDiameterViewportPx:l,lodMembership:null,crop:s,sortByDepth:!1,onPoint:a((m,E,M,x,A,S,$,I)=>{if(!(S<or)){if(y.points){let w=`rgb(${M},${x},${A})`,k=Math.max(.5,Math.min(2.5,$*.18));S>=.999?d.push(`<circle cx="${m.toFixed(2)}" cy="${E.toFixed(2)}" r="${$.toFixed(2)}" fill="${w}" stroke="${_}" stroke-width="${k.toFixed(2)}"/>`):d.push(`<circle cx="${m.toFixed(2)}" cy="${E.toFixed(2)}" r="${$.toFixed(2)}" fill="${w}" fill-opacity="${S.toFixed(3)}" stroke="${_}" stroke-width="${k.toFixed(2)}" stroke-opacity="${S.toFixed(3)}"/>`)}if(y.labels){let w=ua(o,I);if(!w)return;let k=q(w),N=m.toFixed(2),L=E.toFixed(2);d.push(`<text x="${N}" y="${L}" font-size="${g}" text-anchor="middle" dy="0.35em" stroke="${q(h)}" stroke-width="${v}" stroke-linejoin="round" fill="none">${k}</text>`),d.push(`<text x="${N}" y="${L}" font-size="${g}" text-anchor="middle" dy="0.35em" fill="${q(u)}">${k}</text>`)}}},"onPoint")}),d.push("</g>"),d.join("")}a(Hh,"renderSvgCentroidOverlay");function Vh({ctx:e,positions:t,colors:o,labelTexts:r=null,flags:i=null,renderState:n,plotRect:l,pointDiameterViewportPx:s,crop:f=null,fontFamily:c="Arial, Helvetica, sans-serif",labelFontSizePx:u=12,labelColor:h="#111",haloColor:y="rgba(255,255,255,0.95)"}){let g=fa(i);if(!g.points&&!g.labels||!e||!t||!o||!n?.mvpMatrix)return;let v=Math.max(6,Math.round(Number(u)||12)),_=Math.max(1,Math.round(v*.28)),d=Et(h),m=d===null?[17,17,17]:d.map(E=>Math.round(E*255));e.save(),e.font=`${v}px ${c}`,e.textAlign="center",e.textBaseline="alphabetic",ir({positions:t,dimension:3,colors:o,colorAlpha:"opacity",transparency:null,renderState:n,plotRect:l,pointDiameterViewportPx:s,lodMembership:null,crop:f,sortByDepth:!1,onPoint:a((E,M,x,A,S,$,I,w)=>{if(!($<or)&&(g.points&&(e.fillStyle=`rgba(${x},${A},${S},${$})`,e.beginPath(),e.arc(E,M,I,0,Math.PI*2),e.fill(),e.strokeStyle=`rgba(${m[0]},${m[1]},${m[2]},${$})`,e.lineWidth=Math.max(.5,Math.min(2.5,I*.18)),e.stroke()),g.labels)){let k=ua(r,w);if(!k)return;e.lineWidth=_,e.strokeStyle=y,e.fillStyle=h,e.strokeText(k,E,M+v*.35),e.fillText(k,E,M+v*.35)}},"onPoint")}),e.restore()}a(Vh,"drawCanvasCentroidOverlay");var Cr=64,Pr=40,ha=24,da=12,pa=.5/255,ma=Math.log(tt.ratio);function Ho(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(Ho,"mixRgb");function Lr(e){if(e===0)return 1/0;let t=0,o=Math.abs(e);for(;o%tt.ratio===0&&t<64;)o/=tt.ratio,t+=1;return t}a(Lr,"divisibilityDepth");function ga({appearance:e,renderState:t,plotRect:o,crop:r=null,surface:i}){let n=t?.backdrop;if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16||!Array.isArray(t.cameraPosition)||n===null||typeof n!="object")throw new TypeError("Studio backdrop export requires exact matrices, the camera position, and the pane backdrop.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Studio backdrop export requires a positive plot rectangle.");if(!Array.isArray(i?.rgb)||i.rgb.length!==3||typeof i.viewerPaper!="boolean")throw new TypeError("Studio backdrop export requires the resolved figure surface.");let l=e.palette,s=ao(l.ink),f=ao(l.glow),c=i.rgb,u=t.mvpMatrix,h=t.cameraPosition,y=n.pixelRatio,g=jo({renderState:t,plotRect:o,crop:r}),{viewportW:v,viewportH:_,srcX0:d,srcY0:m,srcW:E,srcH:M,scale:x}=g,A=Uo(u);if(A===null)return null;let S=n.glowCenterX,$=Math.max(1-S,.001),I=i.viewerPaper,w=si(n.planarity,{}),k=w.floor,N=ci(u,h,n,{}),L=N.gate*l.poolAlpha*k,Y=N.axisAX*N.axisBY-N.axisBX*N.axisAY,B=a((z,Z)=>{let Q=z/v*2-1,ne=1-Z/_*2,ae=c;if(I){let ie=Math.hypot((Q-S)/$,ne);ae=Ho(ae,f,Po(ie))}if(L>0){let ie=Q-N.centerX,ce=ne-N.centerY,J=(N.axisBY*ie-N.axisBX*ce)/Y,Re=(-N.axisAY*ie+N.axisAX*ce)/Y;ae=Ho(ae,s,Po(Math.hypot(J,Re))*L)}return ae},"baseAt"),U=a(z=>Math.max(Math.abs(s[0]-z[0]),Math.abs(s[1]-z[1]),Math.abs(s[2]-z[2])),"contrastAt"),P=a((z,Z)=>z[0]*Z[0]+z[1]*Z[1]+z[2]*Z[2],"dot3"),F=[];if(k>0&&F.push({normal:[0,1,0],offset:n.floorY,u:[1,0,0],v:[0,0,1],weight:k,lineMix:1,dotMix:0,surface:yr.floor,floor:!0}),w.backdrop>0){let z=li(t.viewMatrix,n,{});F.push({normal:[z.normalX,z.normalY,z.normalZ],offset:z.offset,u:[z.uX,z.uY,z.uZ],v:[z.vX,z.vY,z.vZ],weight:w.backdrop,lineMix:0,dotMix:1,surface:yr.backdrop,floor:!1})}let C=a((z,Z,Q)=>[z.normal[0]*z.offset+z.u[0]*Z+z.v[0]*Q,z.normal[1]*z.offset+z.u[1]*Z+z.v[1]*Q,z.normal[2]*z.offset+z.u[2]*Z+z.v[2]*Q],"pointOn"),R=a((z,Z)=>{let Q=Z[0]-h[0],ne=Z[1]-h[1],ae=Z[2]-h[2],ie=Math.hypot(Q,ne,ae);if(!(ie>0))return 0;if(z.floor)return z.weight*ai(Math.hypot(Z[0]-n.stageX,Z[2]-n.stageZ))*Lo(-ne/ie)*Io(h[1]-z.offset);let ce=z.offset-P(z.normal,h),J=P(z.normal,[Q,ne,ae]);return ce*J<0?0:z.weight*Lo(Math.abs(J)/ie)*Io(Math.abs(ce))},"fadeAt"),G=a((z,Z)=>{let Q=1e-4*Math.max(1,Math.hypot(Z[0]-h[0],Z[1]-h[1],Z[2]-h[2])),ne=g.clipToViewport(it(u,Z)),ae=Z.map((ve,ge)=>ve+z.u[ge]*Q),ie=Z.map((ve,ge)=>ve+z.v[ge]*Q),ce=g.clipToViewport(it(u,ae)),J=g.clipToViewport(it(u,ie));if(ne===null||ce===null||J===null)return null;let Re=(ce.x-ne.x)/Q,Te=(ce.y-ne.y)/Q,de=(J.x-ne.x)/Q,we=(J.y-ne.y)/Q,Ie=Math.abs(Re*we-de*Te);if(!(Ie>0))return null;let Ne=Math.max(Math.hypot(de,we)/Ie,Math.hypot(Re,Te)/Ie);return{screen:ne,footprint:Ne,level:ii(z.surface,Ne,y)}},"footprintAt"),W=[],fe=[];for(let z of F){let Z=[];for(let de=0;de<=Pr;de++)for(let we=0;we<=Cr;we++){let Ie=d+E*we/Cr,Ne=m+M*de/Pr,ve=Ie/v*2-1,ge=1-Ne/_*2,Oe=[A[0]*ve+A[4]*ge+A[8]+A[12],A[1]*ve+A[5]*ge+A[9]+A[13],A[2]*ve+A[6]*ge+A[10]+A[14],A[3]*ve+A[7]*ge+A[11]+A[15]];if(!(Math.abs(Oe[3])>0))continue;let Be=[Oe[0]/Oe[3]-h[0],Oe[1]/Oe[3]-h[1],Oe[2]/Oe[3]-h[2]],De=P(z.normal,Be);if(Math.abs(De)<1e-12)continue;let Pe=(z.offset-P(z.normal,h))/De;if(!(Pe>0))continue;let X=[h[0]+Be[0]*Pe,h[1]+Be[1]*Pe,h[2]+Be[2]*Pe];if(R(z,X)<=0)continue;let ee=G(z,X);ee!==null&&Z.push({u:P(X,z.u),v:P(X,z.v),footprint:ee.footprint,visibleFrom:Math.ceil(Math.log(tt.fadeInFraction*z.surface.minCellCssPx*y*ee.footprint/tt.base)/ma-1e-9)})}if(Z.length===0)continue;let Q=1/0,ne=1/0,ae=-1/0,ie=1/0,ce=-1/0;for(let de of Z)Q=Math.min(Q,de.visibleFrom),ne=Math.min(ne,de.u),ae=Math.max(ae,de.u),ie=Math.min(ie,de.v),ce=Math.max(ce,de.v);let J=z.floor?2*qe.outerRadius:Math.max(ae-ne,ce-ie),Re=Math.max(Q,Math.ceil(Math.log(Math.max(J,tt.base)/tt.base)/ma)+1),Te=Math.max(E/Cr,M/Pr);for(let de=Q;de<=Re;de++){let we=br(de),Ie=1/0,Ne=-1/0,ve=1/0,ge=-1/0,Oe=0;for(let H of Z)H.visibleFrom>de||(Ie=Math.min(Ie,H.u),Ne=Math.max(Ne,H.u),ve=Math.min(ve,H.v),ge=Math.max(ge,H.v),Oe=Math.max(Oe,1.5*Te*H.footprint));if(!(Ne>=Ie))continue;Ie-=Oe,Ne+=Oe,ve-=Oe,ge+=Oe,z.floor&&(Ie=Math.max(Ie,n.stageX-qe.outerRadius),Ne=Math.min(Ne,n.stageX+qe.outerRadius),ve=Math.max(ve,n.stageZ-qe.outerRadius),ge=Math.min(ge,n.stageZ+qe.outerRadius));let Be=Math.ceil(Ie/we),De=Math.floor(Ne/we),Pe=Math.ceil(ve/we),X=Math.floor(ge/we);if(De<Be||X<Pe)continue;let ee=de===Re,be=a(H=>ee||H%tt.ratio!==0,"ownsIndex");if(z.lineMix>0)for(let[H,V,$e,te,pe]of[[!0,Be,De,ve,ge],[!1,Pe,X,Ie,Ne]])for(let le=V;le<=$e;le++){if(!be(le))continue;let xe=le*we,We=de+Lr(le);ye(z,H,xe,We,te,pe)}if(z.dotMix>0){let H=[],V=0;for(let te of Z){if(te.visibleFrom>de)continue;let pe=1.5*Te*te.footprint,le=Math.max(Be,Math.ceil((te.u-pe)/we)),xe=Math.min(De,Math.floor((te.u+pe)/we)),We=Math.max(Pe,Math.ceil((te.v-pe)/we)),Ge=Math.min(X,Math.floor((te.v+pe)/we));xe<le||Ge<We||(H.push(le,xe,We,Ge),V+=(xe-le+1)*(Ge-We+1))}let $e=a((te,pe)=>{let le=Lr(te);for(let xe of pe)!ee&&le>0&&xe%tt.ratio===0||Ke(z,te*we,xe*we,de+Math.min(le,Lr(xe)))},"emitRow");if((De-Be+1)*(X-Pe+1)<=V){let te=[];for(let pe=Pe;pe<=X;pe++)te.push(pe);for(let pe=Be;pe<=De;pe++)$e(pe,te)}else{let te=new Map;for(let le=0;le<H.length;le+=4)for(let xe=H[le];xe<=H[le+1];xe++){let We=te.get(xe);We===void 0&&(We=new Set,te.set(xe,We));for(let Ge=H[le+2];Ge<=H[le+3];Ge++)We.add(Ge)}let pe=a((le,xe)=>le-xe,"ascending");for(let le of[...te.keys()].sort(pe))$e(le,[...te.get(le)].sort(pe))}}}}function ye(z,Z,Q,ne,ae,ie){let ce=ae,J=ie;if(z.floor){let V=Z?n.stageX:n.stageZ,$e=Z?n.stageZ:n.stageX,te=qe.outerRadius**2-(Q-V)**2;if(!(te>0))return;let pe=Math.sqrt(te);ce=Math.max(ce,$e-pe),J=Math.min(J,$e+pe)}if(!(J>ce))return;let Re=a(V=>Z?C(z,Q,V):C(z,V,Q),"pointAt"),Te=Re(ce),de=Re(J),we=Go(it(u,Te),it(u,de));if(we===null)return;let Ie=kt(Te,de,we[0]),Ne=kt(Te,de,we[1]),ve=[],ge=0,Oe=0,Be=!1;for(let V=0;V<=ha;V++){let $e=kt(Ie,Ne,V/ha),te=G(z,$e);if(te===null)return;let pe=xr({coarsestLevel:ne,level:te.level,footprint:te.footprint,pixelRatio:y,surface:z.surface,minorAlpha:l.lineMinorAlpha,majorAlpha:l.lineMajorAlpha}),le=R(z,$e)*z.lineMix*pe.strength,xe=B(te.screen.x,te.screen.y);le*U(xe)>=pa&&(Be=!0),le>ge&&(ge=le,Oe=pe.majorness),ve.push({plot:g.viewportToPlot(te.screen.x,te.screen.y),color:mt(Ho(xe,s,le))})}if(!Be)return;let De=ve[0].plot,Pe=ve[ve.length-1].plot,X=Pe.x-De.x,ee=Pe.y-De.y,be=X*X+ee*ee;if(!(be>0))return;let H=Mt.lineWidthCssPx+(Mt.majorLineWidthCssPx-Mt.lineWidthCssPx)*Oe;W.push({x1:De.x,y1:De.y,x2:Pe.x,y2:Pe.y,widthPx:H*y*x,stops:ve.map(V=>({offset:Math.min(1,Math.max(0,((V.plot.x-De.x)*X+(V.plot.y-De.y)*ee)/be)),color:V.color}))})}a(ye,"emitRule");function Ke(z,Z,Q,ne){let ae=C(z,Z,Q),ie=G(z,ae);if(ie===null)return;let ce=Mt.majorDotRadiusCssPx*y;if(ie.screen.x<d-ce||ie.screen.x>d+E+ce||ie.screen.y<m-ce||ie.screen.y>m+M+ce)return;let J=xr({coarsestLevel:ne,level:ie.level,footprint:ie.footprint,pixelRatio:y,surface:z.surface,minorAlpha:l.dotMinorAlpha,majorAlpha:l.dotMajorAlpha}),Re=R(z,ae)*z.dotMix*J.strength,Te=B(ie.screen.x,ie.screen.y);if(Re*U(Te)<pa)return;let de=Mt.dotRadiusCssPx+(Mt.majorDotRadiusCssPx-Mt.dotRadiusCssPx)*J.majorness,we=g.viewportToPlot(ie.screen.x,ie.screen.y);fe.push({cx:we.x,cy:we.y,r:de*y*x,color:mt(Ho(Te,s,Re))})}a(Ke,"emitDot");let ze=.5*v*x,re=-.5*_*x,he=a((z,Z,Q,ne,ae,ie)=>{let ce=g.viewportToPlot((z*.5+.5)*v,(.5-Z*.5)*_);return[Q*ze,ne*re,ae*ze,ie*re,ce.x,ce.y]},"ellipseMatrix"),Fe=a((z,Z)=>{let Q=[];for(let ne=0;ne<=da;ne++){let ae=ne/da;Q.push({offset:ae,color:z,opacity:Po(ae)*Z})}return Q},"falloffStops"),Ee=[];return I&&Ee.push({matrix:he(S,0,$,0,0,1),stops:Fe(mt(f),1)}),L>0&&Ee.push({matrix:he(N.centerX,N.centerY,N.axisAX,N.axisAY,N.axisBX,N.axisBY),stops:Fe(mt(s),L)}),Ee.length===0&&W.length===0&&fe.length===0?null:{kind:"studio",rect:{x:o.x,y:o.y,width:o.width,height:o.height},gradients:Ee,segments:W,dots:fe}}a(ga,"buildStudioBackdropModel");function ya(e){return e.map(t=>`<stop offset="${t.offset.toFixed(4)}" stop-color="${t.color}"`+(t.opacity===void 0?"":` stop-opacity="${t.opacity.toFixed(5)}"`)+"/>").join("")}a(ya,"formatStops");function ba(e,t){if(typeof t!="string"||!/^[A-Za-z][\w-]*$/.test(t))throw new TypeError("Studio backdrop SVG requires an exact element-id prefix.");let o=[],r=[],{rect:i}=e;if(e.gradients.forEach((n,l)=>{let s=`${t}-tone-${l}`;o.push(`<radialGradient id="${s}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${n.matrix.map(f=>f.toFixed(4)).join(" ")})">${ya(n.stops)}</radialGradient>`),r.push(`<rect x="${i.x}" y="${i.y}" width="${i.width}" height="${i.height}" fill="url(#${s})"/>`)}),e.segments.length>0&&(r.push('<g fill="none" stroke-linecap="butt">'),e.segments.forEach((n,l)=>{let s=`${t}-rule-${l}`;o.push(`<linearGradient id="${s}" gradientUnits="userSpaceOnUse" x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}">${ya(n.stops)}</linearGradient>`),r.push(`<line x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}" stroke="url(#${s})" stroke-width="${n.widthPx.toFixed(3)}"/>`)}),r.push("</g>")),e.dots.length>0){r.push('<g stroke="none">');for(let n of e.dots)r.push(`<circle cx="${n.cx.toFixed(2)}" cy="${n.cy.toFixed(2)}" r="${n.r.toFixed(3)}" fill="${n.color}"/>`);r.push("</g>")}return'<g class="cellucid-studio-backdrop">'+(o.length>0?`<defs>${o.join("")}</defs>`:"")+r.join("")+"</g>"}a(ba,"renderSvgStudioBackdrop");function rc(e,t){if(t===void 0)return e;let[o,r,i]=wn(e);return`rgba(${o}, ${r}, ${i}, ${t})`}a(rc,"canvasColor");function xa({ctx:e,model:t}){e.save();let{rect:o}=t;for(let r of t.gradients){e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.transform(...r.matrix);let i=e.createRadialGradient(0,0,0,0,0,1);for(let n of r.stops)i.addColorStop(n.offset,rc(n.color,n.opacity));e.fillStyle=i,e.fill(),e.restore()}e.lineCap="butt";for(let r of t.segments){let i=e.createLinearGradient(r.x1,r.y1,r.x2,r.y2);for(let n of r.stops)i.addColorStop(n.offset,n.color);e.beginPath(),e.moveTo(r.x1,r.y1),e.lineTo(r.x2,r.y2),e.strokeStyle=i,e.lineWidth=r.widthPx,e.stroke()}for(let r of t.dots)e.beginPath(),e.arc(r.cx,r.cy,r.r,0,Math.PI*2),e.fillStyle=r.color,e.fill();e.restore()}a(xa,"drawCanvasStudioBackdrop");var nc=.35,ic=.16,ac=.6,sc=.58,lc=.5,cc=.18,fc=.65,uc=.32,hc=.03,dc=.55,pc=.55,Ir=Object.freeze([.2126,.7152,.0722]),mc=5,yc=.5,gc=.5*1.2,bc=1.4,xc=1.55,wc=-.2,vc=.05,Ac=.01,Ec=Object.freeze(["x","y","z"]),_c=Object.freeze([Object.freeze({key:"bottom",fixedAxis:1,fixedSign:-1,axisA:0,axisB:2}),Object.freeze({key:"top",fixedAxis:1,fixedSign:1,axisA:0,axisB:2}),Object.freeze({key:"back",fixedAxis:2,fixedSign:-1,axisA:0,axisB:1}),Object.freeze({key:"front",fixedAxis:2,fixedSign:1,axisA:0,axisB:1}),Object.freeze({key:"left",fixedAxis:0,fixedSign:-1,axisA:1,axisB:2}),Object.freeze({key:"right",fixedAxis:0,fixedSign:1,axisA:1,axisB:2})]),Mc=0,Tc=1,Sc=2,$c=3;function kc(e,t,o){let r=Math.max(0,Math.min(1,(o-e)/(t-e)));return r*r*(3-2*r)}a(kc,"smoothstep");function Nr(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(Nr,"mixRgb");function qt(e,t){if(!Array.isArray(e)&&!(e instanceof Float32Array)||e.length!==3||Array.from(e).some(o=>!Number.isFinite(o)||o<0||o>1))throw new TypeError(`${t} must contain exactly three 0..1 numbers.`);return[e[0],e[1],e[2]]}a(qt,"assertRgb01");function Rc(e,t){let o=Math.round(e/t);if(o<1||Math.abs(o*t-e)>1e-6)throw new RangeError("Reference grid spacing must divide the grid half-extent exactly.");let r=[];for(let i=-o;i<=o;i++){let n=i===0,l=Math.abs(i)===o,s=i%mc===0,f=Mc;n?f=$c:l?f=Sc:s&&(f=Tc),r.push({coordinate:i*t,minor:!0,major:s,frame:l,origin:n,rank:f})}return r}a(Rc,"enumerateRuleCoordinates");function Oc({rule:e,strengths:t,lineWidth:o,lineColor:r,axisColor:i,surfaceRgb:n,effectiveOpacity:l}){let s=[{half:yc,strength:t.minor,axis:!1}];e.major&&s.push({half:gc,strength:t.major,axis:!1}),e.frame&&s.push({half:bc,strength:t.frame,axis:!1}),e.origin&&s.push({half:xc,strength:t.axis,axis:!0});let f=[...new Set(s.map(u=>u.half))].sort((u,h)=>h-u),c=[];for(let u of f){let h=0,y=0;for(let _ of s)_.half<u||(_.axis?y=_.strength:h+=_.strength);if(h=Math.min(1,h),h<=0&&y<=0)continue;let g=Nr(n,r,h);y>0&&(g=Nr(g,i,y));let v=Nr(n,g,l);c.push({halfWidthWorld:u*o,color:mt(v)})}return c}a(Oc,"buildRuleBands");function ad({appearance:e,background:t,backgroundColor:o}){if(e==null)return null;let r=[e.surfaceColor[0],e.surfaceColor[1],e.surfaceColor[2]];if(t==="transparent")return Object.freeze({rgb:r,viewerPaper:!1});let i=Et(o);if(i===null)throw new TypeError("Reference grid export requires an exact #RRGGBB figure background.");return Object.freeze({rgb:i,viewerPaper:mt(i)===mt(r)})}a(ad,"resolveReferenceGridSurface");function sd({appearance:e,renderState:t,plotRect:o,crop:r=null,surface:i}){if(e==null||e.kind==="look")return null;if(e.kind==="studio")return ga({appearance:e,renderState:t,plotRect:o,crop:r,surface:i});if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16)throw new TypeError("Reference grid export requires exact 16-value MVP and view matrices.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Reference grid export requires a positive plot rectangle.");let n=qt(i?.rgb,"Reference grid surface color"),l=qt(e.lineColor,"Reference grid line color"),s={x:qt(e.axisColors.x,"Reference grid X-axis color"),y:qt(e.axisColors.y,"Reference grid Y-axis color"),z:qt(e.axisColors.z,"Reference grid Z-axis color")},f=qt(e.surfaceColor,"Reference grid viewer surface color"),u=f[0]*Ir[0]+f[1]*Ir[1]+f[2]*Ir[2]>=pc?1:0,h=e.size,y=e.spacing,g=e.lineWidth,v=e.opacity,_=t.mvpMatrix,d=t.viewMatrix,{toPlot:m}=jo({renderState:t,plotRect:o,crop:r}),E=[-d[2],-d[6],-d[10]],M=Rc(h,y),x=[],A=Math.max(o.width,o.height),S=o.x-A,$=o.x+o.width+A,I=o.y-A,w=o.y+o.height+A;for(let k of _c){let N=[0,0,0];N[k.fixedAxis]=k.fixedSign;let L=E[0]*N[0]+E[1]*N[1]+E[2]*N[2],Y=kc(wc,vc,L);if(Y<Ac)continue;let B=v*Y,U={minor:(nc+ic*u)*B**ac,major:sc*B**lc,frame:cc*B**fc,axis:(uc+hc*u)*B**dc},P=[];for(let[F,C]of[[k.axisA,k.axisB],[k.axisB,k.axisA]])for(let R of M)P.push({rule:R,constantAxis:F,runningAxis:C});P.sort((F,C)=>F.rule.rank-C.rule.rank);for(let{rule:F,constantAxis:C,runningAxis:R}of P){let G=[0,0,0],W=[0,0,0];G[k.fixedAxis]=k.fixedSign*h,W[k.fixedAxis]=k.fixedSign*h,G[C]=F.coordinate,W[C]=F.coordinate,G[R]=-h,W[R]=h;let fe=it(_,G),ye=it(_,W),Ke=Go(fe,ye);if(Ke===null)continue;let[ze,re]=Ke,he=kt(G,W,ze),Fe=kt(G,W,re),Ee=m(it(_,he)),z=m(it(_,Fe));if(Ee===null||z===null||Ee.x<S&&z.x<S||Ee.x>$&&z.x>$||Ee.y<I&&z.y<I||Ee.y>w&&z.y>w)continue;let Z=kt(he,Fe,.5),Q=s[Ec[R]],ne=Oc({rule:F,strengths:U,lineWidth:g,lineColor:l,axisColor:Q,surfaceRgb:n,effectiveOpacity:B});for(let ae of ne){let ie=[...Z],ce=[...Z];ie[C]-=ae.halfWidthWorld,ce[C]+=ae.halfWidthWorld;let J=m(it(_,ie)),Re=m(it(_,ce));if(J===null||Re===null)continue;let Te=Math.hypot(Re.x-J.x,Re.y-J.y);!Number.isFinite(Te)||Te<=0||x.push({x1:Ee.x,y1:Ee.y,x2:z.x,y2:z.y,widthPx:Te,color:ae.color})}}}return x.length===0?null:{kind:"grid",segments:x}}a(sd,"buildReferenceGridModel");function ld(e,t){if(e===null)return"";if(e.kind==="studio")return ba(e,t);let o=['<g class="cellucid-reference-grid" fill="none" stroke-linecap="butt">'];for(let r of e.segments)o.push(`<line x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}" stroke="${r.color}" stroke-width="${r.widthPx.toFixed(3)}"/>`);return o.push("</g>"),o.join("")}a(ld,"renderSvgReferenceGrid");function cd({ctx:e,model:t}){if(t!==null){if(t.kind==="studio"){xa({ctx:e,model:t});return}e.save(),e.lineCap="butt";for(let o of t.segments)e.beginPath(),e.moveTo(o.x1,o.y1),e.lineTo(o.x2,o.y2),e.strokeStyle=o.color,e.lineWidth=o.widthPx,e.stroke();e.restore()}}a(cd,"drawCanvasReferenceGrid");var Bt=`#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec4 u_ndcTransform;
out vec2 v_ndc;
void main() {
  v_ndc = a_corner * u_ndcTransform.xy + u_ndcTransform.zw;
  gl_Position = vec4(a_corner, 1.0, 1.0);
}
`,wa=`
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
`,va=`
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
`,Aa=`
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
`,Dr=`#version 300 es
precision highp float;
uniform int u_face;      // cube face 0..5, or -1 for the periodic tile
uniform float u_size;    // texels per side
out vec4 fragColor;
${wa}
${va}
${Aa}
`,zc=`${Dr}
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
`,Fc=`${Dr}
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
`,Cc=`${Dr}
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
`,Vo=`#version 300 es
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
${wa}
${va}
${Aa}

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
`,Pc=`${Vo}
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
`,Lc=`${Vo}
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
  float inside = smoothstep(0.0, ${Lt}, st.x) * smoothstep(0.0, ${Lt}, st.y)
    * smoothstep(1.0, ${1-Lt}, st.x) * smoothstep(1.0, ${1-Lt}, st.y);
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
`,Ic=`${Vo}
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
`,Nc=`${Vo}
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
`,Dc=`#version 300 es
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
`,Bc=`#version 300 es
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
`,Ea=Object.freeze({"bake:nebula":Object.freeze({vs:Bt,fs:zc}),"bake:abyss":Object.freeze({vs:Bt,fs:Fc}),"bake:aurora":Object.freeze({vs:Bt,fs:Cc}),"draw:nebula":Object.freeze({vs:Bt,fs:Pc}),"draw:atelier":Object.freeze({vs:Bt,fs:Lc}),"draw:abyss":Object.freeze({vs:Bt,fs:Ic}),"draw:aurora":Object.freeze({vs:Bt,fs:Nc}),"draw:motes":Object.freeze({vs:Dc,fs:Bc})});var Gc="(prefers-reduced-motion: reduce)",Br=null;function _a(){if(Br!==null)return Br;if(typeof globalThis.matchMedia!="function")return null;let e=globalThis.matchMedia(Gc);if(e===null||typeof e!="object"||typeof e.matches!="boolean")throw new TypeError("Reduced-motion preference requires an exact MediaQueryList.");return Br=e,e}a(_a,"preferenceMedia");function pd(){return _a()?.matches??!1}a(pd,"prefersReducedMotion");function Ma(e){if(typeof e!="function")throw new TypeError("A reduced-motion listener must be a function.");let t=_a();if(t===null)return()=>{};if(typeof t.addEventListener!="function"||typeof t.removeEventListener!="function")throw new TypeError("Reduced-motion preference requires a MediaQueryList that announces changes.");let o=a(()=>e(t.matches),"onChange");return t.addEventListener("change",o),()=>t.removeEventListener("change",o)}a(Ma,"onReducedMotionChange");var Gr=9,Zo=10,Jt=11,Uc=Object.freeze([1,1,0,0]),Kc=8,jr=Symbol("wait"),Sa=131072,Wc=1024,Xc=128,Yc=16,Hc=2e3,Ot=512,Ur=3200,qo=Object.freeze({nebula:{bake:"bake:nebula",draw:"draw:nebula",cube:"byte",tile:!0},atelier:{bake:null,draw:"draw:atelier",cube:null,tile:!1,shadow:!0},abyss:{bake:"bake:abyss",draw:"draw:abyss",cube:"byte",tile:!0,motes:!0},aurora:{bake:"bake:aurora",draw:"draw:aurora",cube:"byte",tile:!0}});function Qo(e){let t=Qo.f32??=new Float32Array(1),o=Qo.u32??=new Uint32Array(t.buffer);t[0]=e;let r=o[0],i=r>>>16&32768,n=(r>>>23&255)-127+15,l=r&8388607;if(n<=0)return n<-10?i:(l=(l|8388608)>>1-n,i|l+4096>>13);if(n>=31)return i|31744;let s=l+4096;return s&8388608?(n+=1,n>=31?i|31744:i|n<<10):i|n<<10|s>>13}a(Qo,"halfFromFloat");var $a=64;function*Kr(e,t,o,r,i){if(o<1)return;let n=o*2+1;for(let l=0;l<r;l++){for(let s=0;s<t;s++){let f=s*t,c=0;for(let u=-o;u<=o;u++)c+=e[f+Math.min(t-1,Math.max(0,u))];for(let u=0;u<t;u++){i[f+u]=c/n;let h=Math.min(t-1,u+o+1),y=Math.max(0,u-o);c+=e[f+h]-e[f+y]}(s+1)%$a===0&&(yield)}for(let s=0;s<t;s++){let f=0;for(let c=-o;c<=o;c++)f+=i[Math.min(t-1,Math.max(0,c))*t+s];for(let c=0;c<t;c++){e[c*t+s]=f/n;let u=Math.min(t-1,c+o+1),h=Math.max(0,c-o);f+=i[u*t+s]-i[h*t+s]}(s+1)%$a===0&&(yield)}}}a(Kr,"boxBlur");var Jo=Object.freeze({sharp:Object.freeze({share:.035,least:1,cast:!0}),soft:Object.freeze({share:.11,least:2,cast:!0}),occlusion:Object.freeze({share:.16,least:3,cast:!1})}),Qt=3,Wr=a((e,t)=>Math.max(e.least,Math.round(t*e.share)),"shadowBlurRadius");function ka({extent:e,reach:t,size:o}){let r=(.5-Lt)*o,i=0;for(let n of Object.values(Jo))for(let l of[0,1]){let s=e[l]+(n.cast?t[l]:0),f=Math.min((r-1-Qt*n.least)/s,(r-1-Qt*.5)/(s+Qt*n.share));i=Math.max(i,o/(2*f))}return i}a(ka,"shadowWindowHalf");function Vc(e){if(!(e instanceof Uint8Array))return 0;let t=new Uint32Array(e.buffer,e.byteOffset,e.byteLength>>>2),o=2166136261^e.length;for(let r=0;r<t.length;r++)o=Math.imul(o^t[r],16777619);for(let r=t.length*4;r<e.length;r++)o=Math.imul(o^e[r],16777619);return o>>>0}a(Vc,"visibilitySignature");function Ra(e,{invalidate:t,requestFrame:o,prefersReducedMotion:r,readViewSource:i}){let n=a(()=>performance.now(),"now"),l=e.getExtension("KHR_parallel_shader_compile"),s=Math.min(64,e.getParameter(e.ALIASED_POINT_SIZE_RANGE)[1]||64),f=!1,c=null,u=0,h=1,y=!1,g=null,v=0,_=0,d=!1,m=0,E=new Map,M=new Map,x=new Map,A=[],S=[],$=null,I=null,w={slices:0,maxSliceMs:0,totalMs:0};function k(){$!==null||f||(typeof requestIdleCallback=="function"?(I="idle",$=requestIdleCallback(L,{timeout:120})):(I="timeout",$=setTimeout(L,4)))}a(k,"scheduleSlice");function N(){$!==null&&(I==="idle"?cancelIdleCallback($):clearTimeout($),$=null)}a(N,"cancelSlice");function L(){if($=null,f||A.length===0)return;let p=n(),b=!1;for(;A.length>0;){let O=A[0],j=n(),K;try{K=O.iterator.next()}catch(ke){A.shift(),console.error(`[backdrop-looks] ${O.name} failed:`,ke);continue}let se=n()-j;if(O.cpuMs+=se,O.units+=1,se>O.maxUnitMs&&(O.maxUnitMs=se,O.maxUnitStage=O.stage),!K.done&&K.value===jr){b=!0;break}if(K.done&&(A.shift(),O.doneAt=n(),S.push({name:O.name,units:O.units,cpuMs:+O.cpuMs.toFixed(2),maxUnitMs:+O.maxUnitMs.toFixed(2),maxUnitStage:O.maxUnitStage,wallMs:+(O.doneAt-O.startedAt).toFixed(1)}),S.length>40&&S.shift()),n()-p>=Kc)break}let T=n()-p;w.slices+=1,w.totalMs+=T,w.maxSliceMs=Math.max(w.maxSliceMs,T),A.length>0&&(b?(I="timeout",$=setTimeout(L,1)):k())}a(L,"runSlice");function Y(p,b,T=!1){let O={name:p,iterator:null,cpuMs:0,units:0,maxUnitMs:0,maxUnitStage:null,stage:"start",startedAt:n(),doneAt:null,cancelled:!1};return O.iterator=b(O),T?A.unshift(O):A.push(O),k(),O}a(Y,"enqueue");function B(p){if(p==null)return;p.cancelled=!0;let b=A.indexOf(p);b>=0&&A.splice(b,1)}a(B,"cancelJob");let U=e.createVertexArray(),P=e.createBuffer();e.bindVertexArray(U),e.bindBuffer(e.ARRAY_BUFFER,P),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);function F(){let p=new Float32Array(Ur*4),b=1234567,T=a(()=>(b=Math.imul(b^b>>>15,2246822507)^Math.imul(b^b>>>13,3266489909),b^=b>>>16,(b>>>0)/4294967296),"random");for(let K=0;K<Ur;K++)p[K*4]=T()*2-1,p[K*4+1]=T()*2-1,p[K*4+2]=T()*2-1,p[K*4+3]=T();let O=e.createVertexArray(),j=e.createBuffer();return e.bindVertexArray(O),e.bindBuffer(e.ARRAY_BUFFER,j),e.bufferData(e.ARRAY_BUFFER,p,e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,4,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null),m+=p.byteLength,{vao:O,buffer:j,bytes:p.byteLength}}a(F,"createMotes");function C(p){p.motes!==null&&(e.deleteVertexArray(p.motes.vao),e.deleteBuffer(p.motes.buffer),m-=p.motes.bytes,p.motes=null)}a(C,"releaseMotes");let R=an(e);function G(){return{framebuffer:e.getParameter(e.DRAW_FRAMEBUFFER_BINDING),viewport:R.viewport,program:e.getParameter(e.CURRENT_PROGRAM),vao:e.getParameter(e.VERTEX_ARRAY_BINDING),blend:R.isEnabled(e.BLEND),depth:R.isEnabled(e.DEPTH_TEST),scissor:R.isEnabled(e.SCISSOR_TEST),scissorBox:R.scissorBox,cull:R.isEnabled(e.CULL_FACE),activeTexture:R.activeTexture}}a(G,"saveState");function W(p){e.bindFramebuffer(e.DRAW_FRAMEBUFFER,p.framebuffer),e.viewport(p.viewport[0],p.viewport[1],p.viewport[2],p.viewport[3]),e.useProgram(p.program),e.bindVertexArray(p.vao),(p.blend?e.enable:e.disable).call(e,e.BLEND),(p.depth?e.enable:e.disable).call(e,e.DEPTH_TEST),(p.scissor?e.enable:e.disable).call(e,e.SCISSOR_TEST),e.scissor(p.scissorBox[0],p.scissorBox[1],p.scissorBox[2],p.scissorBox[3]),(p.cull?e.enable:e.disable).call(e,e.CULL_FACE),e.activeTexture(p.activeTexture)}a(W,"restoreState");function fe(p){let b=E.get(p);if(b)return b;let T=Ea[p],O=e.createShader(e.VERTEX_SHADER);e.shaderSource(O,T.vs),e.compileShader(O);let j=e.createShader(e.FRAGMENT_SHADER);e.shaderSource(j,T.fs),e.compileShader(j);let K=e.createProgram();return e.attachShader(K,O),e.attachShader(K,j),e.bindAttribLocation(K,0,p==="draw:motes"?"a_seed":"a_corner"),e.linkProgram(K),b={key:p,program:K,vs:O,fs:j,ready:!1,failed:!1,uniforms:new Map,startedAt:n(),readyAt:0},E.set(p,b),b}a(fe,"startProgram");function ye(p){if(p.ready||p.failed)return!0;if(l&&!e.getProgramParameter(p.program,l.COMPLETION_STATUS_KHR))return!1;if(!e.getProgramParameter(p.program,e.LINK_STATUS))return p.failed=!0,console.error(`[backdrop-looks] ${p.key} failed to link:`,e.getProgramInfoLog(p.program),e.getShaderInfoLog(p.vs),e.getShaderInfoLog(p.fs)),!0;let b=e.getProgramParameter(p.program,e.ACTIVE_UNIFORMS);for(let T=0;T<b;T++){let O=e.getActiveUniform(p.program,T),j=O.name.replace(/\[0\]$/,"");p.uniforms.set(j,e.getUniformLocation(p.program,O.name))}return p.ready=!0,p.readyAt=n(),!0}a(ye,"pollProgram");function*Ke(p){let b=p.map(fe);for(;!b.every(ye);)yield jr;return b}a(Ke,"awaitPrograms");function ze(p,b){let T=e.createTexture();return e.activeTexture(e.TEXTURE0+b),e.bindTexture(p,T),T}a(ze,"createTexture");function re(p){let b=M.get(p);return b||(b={family:p,cube:null,cubeSize:0,candidateCube:null,tile:null,ready:!1,job:null,framebuffer:null,motes:null,stats:null},M.set(p,b)),b}a(re,"familyState");function*he(p,b,T){let O=b;for(T.stage="band-wait";;){let j=hn(e,p),K=n();if(j)return e.deleteSync(p),T.stage="bands",O-b+(K-O)/2;O=K,yield jr}}a(he,"awaitFence");function*Fe(p,b,T,O,j,K,se,ke){for(let D=0;D<j;D+=K){if(se.cancelled)return!1;let Ce=Math.min(K,j-D),Le=n(),_e=G();e.bindFramebuffer(e.DRAW_FRAMEBUFFER,p.framebuffer),T>=0?e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+T,O,0):e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,O,0),e.viewport(0,0,j,j),e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.disable(e.CULL_FACE),e.enable(e.SCISSOR_TEST),e.scissor(0,D,j,Ce),e.useProgram(b.program),e.uniform1i(b.uniforms.get("u_face"),T),e.uniform1f(b.uniforms.get("u_size"),j),e.bindVertexArray(U),e.drawArrays(e.TRIANGLES,0,3),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,null,0),T<0&&D+Ce>=j&&(e.activeTexture(e.TEXTURE0+Zo),e.bindTexture(e.TEXTURE_2D,O),e.generateMipmap(e.TEXTURE_2D));let ht=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0);e.flush(),W(_e),ke.issueMs+=n()-Le;let Xe=yield*he(ht,Le,se);ke.gpuMs+=Xe,ke.maxBandMs=Math.max(ke.maxBandMs,Xe),ke.texels+=j*Ce,ke.bands+=1}return!0}a(Fe,"bakeTarget");function Ee(p,b){let T=b===null?Sa:Math.min(Sa,Yc/b);return Math.max(1,Math.min(p,Math.floor(T/p)))}a(Ee,"rowsPerBandFor");function z(p){let b=ze(e.TEXTURE_CUBE_MAP,Gr);return e.texStorage2D(e.TEXTURE_CUBE_MAP,1,e.RGBA8,p,p),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),b}a(z,"createCube");function*Z(p,b){let T=qo[p],O=re(p),j={family:p,startedAt:b.startedAt,programsReadyMs:0,levels:[],cubeSize:0,texelRateMs:null,readyMs:0,wallMs:0,cpuMs:0,bytes:0};O.stats=j;let K=[T.draw];T.bake&&K.push(T.bake),T.motes&&K.push("draw:motes"),b.stage="compile";let se=yield*Ke(K);if(b.stage="allocate",j.programsReadyMs=n()-b.startedAt,!se.some(ke=>ke.failed)){if(T.motes&&(O.motes??=F(),j.motesBytes=O.motes.bytes),T.bake){let ke=E.get(T.bake),D=Math.round(Ot*Ot*4*4/3),Ce=a(Me=>({size:Me,bands:0,gpuMs:0,maxBandMs:0,issueMs:0,texels:0,wallMs:0}),"newLevel"),Le=null;O.framebuffer??=e.createFramebuffer();let _e=Xc,ht=G(),Xe=z(_e);W(ht),yield,b.stage="bands";let Ye=Ce(_e),He=n();for(let Me=0;Me<6;Me++)if(!(yield*Fe(O,ke,Me,Xe,_e,Ee(_e,Le),b,Ye))){ot(e,Xe);return}Ye.wallMs=n()-He,j.levels.push(Ye),Le=Ye.gpuMs/Ye.texels,j.texelRateMs=Le,O.cube=Xe,O.cubeSize=_e,j.cubeSize=_e,j.bytes=_e*_e*6*4+D,m+=j.bytes;let dt=G();O.tile=ze(e.TEXTURE_2D,Zo),e.texStorage2D(e.TEXTURE_2D,Math.log2(Ot)+1,e.RGBA8,Ot,Ot),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT),W(dt),yield;let at=Ce(Ot),ft=n();if(!(yield*Fe(O,ke,-1,O.tile,Ot,Ee(Ot,Le),b,at)))return;for(at.wallMs=n()-ft,j.tile=at,j.readyMs=n()-b.startedAt,O.ready=!0,h+=1,t(),ie();_e<Wc;){let Me=_e*2;if(Le*Me*Me*6>Hc)break;let ho=G();Xe=z(Me),W(ho),O.candidateCube=Xe,yield,Ye=Ce(Me);let Ft=n(),st=!0;for(let Gt=0;Gt<6&&st;Gt++)st=yield*Fe(O,ke,Gt,Xe,Me,Ee(Me,Le),b,Ye);if(!st){ot(e,Xe),O.candidateCube=null;return}Ye.wallMs=n()-Ft,j.levels.push(Ye),Le=Ye.gpuMs/Ye.texels,j.texelRateMs=Le,ot(e,O.cube),O.cube=Xe,O.candidateCube=null,m+=Me*Me*6*4-_e*_e*6*4,j.bytes+=Me*Me*6*4-_e*_e*6*4,_e=Me,O.cubeSize=_e,j.cubeSize=_e,h+=1,t()}j.wallMs=n()-b.startedAt,j.cpuMs=b.cpuMs,O.job=null;return}j.wallMs=n()-b.startedAt,j.cpuMs=b.cpuMs,O.ready=!0,O.job=null,h+=1,t(),ie()}}a(Z,"bakeFamily");function Q(p){let b=re(p);return b.ready||b.job!==null||(b.job=Y(`bake ${p}`,T=>Z(p,T),!0)),b}a(Q,"ensureFamily");function ne(p){for(let[b,T]of M)b!==p&&(B(T.job),T.job=null,(T.cube||T.tile)&&(m-=T.stats?.bytes??0),T.cube&&ot(e,T.cube),T.candidateCube&&ot(e,T.candidateCube),T.tile&&ot(e,T.tile),T.framebuffer&&e.deleteFramebuffer(T.framebuffer),C(T),T.cube=null,T.cubeSize=0,T.candidateCube=null,T.tile=null,T.framebuffer=null,T.ready=!1);(p===null||!qo[p].shadow)&&Fa()}a(ne,"evictFamiliesExcept");let ae=new Set;function ie(){for(let p of[...ae])p.check()&&(ae.delete(p),p.resolve())}a(ie,"notifyReady");function ce(p){let b=x.get(p);return b||(b={generation:-1,tints:null,tintLook:null,tintJob:null,shadowKey:null,checkedKey:null,shadowJob:null,shadowTexture:null,shadowSpare:null,shadowPacked:null,shadowWindow:[0,0,1],shadowStats:null},x.set(p,b)),b}a(ce,"paneState");function J(p){return p.defaultTints.map(b=>vr(b,.85))}a(J,"lookTintsLinear");function*Re(p,b,T,O){let j=ce(p),K=J(T);if(b!==null&&b.colors instanceof Uint8Array&&b.colors.length>0){let se=yi(b.colors,b.visibility,3,65536);if(yield,O.cancelled)return;if(se.colors.length>0){let ke=T.tone==="dark"?.8:.6;K=[0,1,2].map(D=>vr(se.colors[Math.min(D,se.colors.length-1)],ke))}}j.tints=K,j.tintLook=T.id,j.tintJob=null,ie(),h+=1,t()}a(Re,"computeTints");function Te(p,b){return p.tints===null||p.tintLook!==b.id?null:p.tints}a(Te,"currentTints");function*de(p,b,T,O,j,K){let se=ce(p),ke=n(),D=so;K.stage="shadow-allocate";let Ce=new Float32Array(D*D),Le=new Float32Array(D*D),_e=new Float32Array(D*D),ht=new Float32Array(D*D),{positions:Xe,dimension:Ye,visibility:He}=b,dt=Math.floor(Xe.length/Ye),at,ft,oe,Me,zt,ho=0,Ft=O?Math.max(T.extentZ*2+lo,lo):Math.max(T.extentY*2+.12,.12);if(O){let me=[-.45,.55,.7];Me=-me[0]/me[2],zt=-me[1]/me[2],ho=T.stageZ-T.extentZ-lo,at=T.stageX,ft=T.centerY,oe=ka({extent:[T.extentX,T.extentY],reach:[Math.abs(Me)*Ft,Math.abs(zt)*Ft],size:D})}else Me=-Wt[0]/Wt[1],zt=-Wt[2]/Wt[1],at=T.stageX,ft=T.stageZ,oe=ka({extent:[T.extentX,T.extentZ],reach:[Math.abs(Me)*Ft,Math.abs(zt)*Ft],size:D});let st=D/(2*oe),Gt=at-oe,Hr=ft-oe,po=Math.max(1,Math.floor(dt/2e6)),Vr=4e4,Zr=0;K.stage="shadow-splat";for(let me=0;me<dt;me+=Vr*po){let nt=Math.min(dt,me+Vr*po);for(let Qe=me;Qe<nt;Qe+=po){let bt=He===null||He[Qe]!==0?1:0;if(bt<=0)continue;let jt=Qe*Ye,et=Xe[jt],to=Ye>1?Xe[jt+1]:0,Jr=Ye>2?Xe[jt+2]:0,Qr,en,oo,go,bo;O?(oo=Jr-ho,go=et,bo=to):(oo=to-T.floorY,go=et,bo=Jr),Qr=go+Me*oo,en=bo+zt*oo,Zr+=bt;let tr=Math.min(1,Math.max(0,oo/Ft)),xo=(Qr-Gt)*st-.5,wo=(en-Hr)*st-.5,xt=Math.floor(xo),wt=Math.floor(wo);if(xt>=0&&wt>=0&&xt<D-1&&wt<D-1){let vo=xo-xt,Ao=wo-wt,vt=wt*D+xt,Eo=bt*(1-tr),_o=bt*tr,tn=(1-vo)*(1-Ao),on=vo*(1-Ao),rn=(1-vo)*Ao,nn=vo*Ao;Ce[vt]+=Eo*tn,Ce[vt+1]+=Eo*on,Ce[vt+D]+=Eo*rn,Ce[vt+D+1]+=Eo*nn,Le[vt]+=_o*tn,Le[vt+1]+=_o*on,Le[vt+D]+=_o*rn,Le[vt+D+1]+=_o*nn}xo=(go-Gt)*st,wo=(bo-Hr)*st,xt=xo|0,wt=wo|0,xt>=0&&wt>=0&&xt<D&&wt<D&&(_e[wt*D+xt]+=bt*Math.exp(-tr*2.2))}if(yield,K.cancelled)return}if(K.stage="shadow-blur",yield*Kr(Ce,D,Wr(Jo.sharp,st),Qt,ht),K.cancelled||(yield*Kr(Le,D,Wr(Jo.soft,st),Qt,ht),K.cancelled)||(yield*Kr(_e,D,Wr(Jo.occlusion,st),Qt,ht),K.cancelled))return;let qr=a(me=>{let nt=0;for(let et=0;et<me.length;et++)me[et]>nt&&(nt=me[et]);if(!(nt>0))return 1;let Qe=new Uint32Array(1024),bt=0;for(let et=0;et<me.length;et++){let to=me[et];to>0&&(Qe[Math.min(1023,Math.floor(to/nt*1024))]+=1,bt+=1)}let jt=bt*.97;for(let et=0;et<1024;et++)if(jt-=Qe[et],jt<=0)return(et+1)/1024*nt;return nt},"percentile");for(let me=0;me<Ce.length;me++)Ce[me]+=Le[me]*.8;K.stage="shadow-normalise";let Na=qr(Ce);yield;let Da=qr(_e);yield;let mo=new Uint16Array(D*D*2),yo=64;K.stage="shadow-pack";for(let me=0;me<D;me+=yo){let nt=Math.min(D,me+yo)*D;for(let Qe=me*D;Qe<nt;Qe++)mo[Qe*2]=Qo(1-Math.exp(-1.4*Ce[Qe]/Na)),mo[Qe*2+1]=Qo(1-Math.exp(-1.2*_e[Qe]/Da));if(yield,K.cancelled)return}if(K.cancelled)return;K.stage="shadow-upload";let eo=se.shadowSpare;if(eo===null){let me=G();eo=ze(e.TEXTURE_2D,Jt),e.texStorage2D(e.TEXTURE_2D,1,e.RG16F,D,D),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),W(me),m+=D*D*4,se.shadowSpare=eo,yield}for(let me=0;me<D;me+=yo){if(K.cancelled)return;let nt=Math.min(yo,D-me),Qe=G();e.activeTexture(e.TEXTURE0+Jt),e.bindTexture(e.TEXTURE_2D,eo),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texSubImage2D(e.TEXTURE_2D,0,0,me,D,nt,e.RG,e.HALF_FLOAT,mo.subarray(me*D*2,(me+nt)*D*2)),W(Qe),yield}K.cancelled||(se.shadowSpare=se.shadowTexture,se.shadowTexture=eo,se.shadowWindow=[at,ft,oe],se.shadowPacked=mo,se.shadowKey=j,ie(),se.shadowJob=null,se.shadowStats={points:dt,visible:Math.round(Zr),stride:po,wallMs:n()-ke,cpuMs:K.cpuMs},h+=1,t())}a(de,"bakeShadow");function we(p,b,T,O){let j=ce(p),K=i(p),se=K===null?0:K.generation;if((se!==j.generation||j.tintLook!==b.id)&&j.tintJob===null&&(j.generation=se,j.tintJob=Y(`tints ${p}`,ke=>Re(p,K,b,ke))),qo[b.program].shadow&&K!==null&&K.positions.length>0){j.positionsRef!==K.positions&&(j.positionsRef=K.positions,j.positionsEpoch=(j.positionsEpoch??0)+1);let ke=[j.positionsEpoch,K.positions.length,K.dimension,O?1:0,T.floorY.toFixed(5),T.stageX.toFixed(5),T.stageZ.toFixed(5)].join("|"),D=`${ke}|${se}`;if(D!==j.checkedKey){j.checkedKey=D,B(j.shadowJob);let Ce={...T};j.shadowJob=Y(`shadow ${p}`,function*(Le){Le.stage="shadow-signature";let _e=`${ke}|${Vc(K.visibility)}`;if(yield,!Le.cancelled){if(_e===j.shadowKey){j.shadowJob=null;return}yield*de(p,K,Ce,O,_e,Le)}})}}return j}a(we,"syncPane");function Ie(){return y&&c!==null&&!r()&&(typeof document>"u"||document.visibilityState!=="hidden")&&(c==="nebula"||c==="aurora-dark"||c.startsWith("abyss"))}a(Ie,"ambientWanted");function Ne(){if(g=null,!Ie())return;let p=n();v+=Math.min(.1,(p-_)/1e3),_=p,h+=1,d=!0,o(),g=setTimeout(Ne,1e3/30)}a(Ne,"tickAmbient");function ve(){Ie()?g===null&&(_=n(),g=setTimeout(Ne,1e3/30)):g!==null&&(clearTimeout(g),g=null)}a(ve,"syncAmbient");let ge=a(()=>ve(),"onVisibility");typeof document<"u"&&document.addEventListener("visibilitychange",ge);let Be=Ma(a(()=>{ve(),r()&&u<1&&Pe()&&(u=1,h+=1,t())},"onReducedMotion"));function De(p){let b=p===null?null:p;if(b!==null&&!Kt(b))throw new TypeError(`Unknown backdrop look "${p}".`);if(b===c)return;let T=c===null?null:yt[c].program;if(c=b,h+=1,b!==null){let O=yt[b].program;ne(O),u=Q(O).ready&&T===O?1:0}else ne(null),u=0;ve()}a(De,"setLook");function Pe(){if(c===null)return!1;let p=M.get(yt[c].program);return p!==void 0&&p.ready}a(Pe,"isLookReady");function X(p){d=!1,c!==null&&Pe()&&u<1&&(u=r()?1:Math.min(1,u+p/.35),h+=1)}a(X,"advance");function ee(){return c===null?null:Pe()&&u<1?"backdrop-fade":null}a(ee,"frameCause");function be(){return d&&g!==null?"backdrop-motion":null}a(be,"motionCause");function H(p,b,T){let O=p.uniforms.get(b);O!==void 0&&e.uniform3f(O,T[0],T[1],T[2])}a(H,"setUniform3");function V(p,b,T){let O=p.uniforms.get(b);O!==void 0&&e.uniform1f(O,T)}a(V,"setUniform1");function $e(p,b,T){let O=p.uniforms.get(b);O!==void 0&&e.uniform4f(O,T[0],T[1],T[2],T[3])}a($e,"setUniform4");let te=null,pe=null,le=0;function xe(){te!==null&&ot(e,te),m-=le,te=null,pe=null,le=0}a(xe,"releaseFrozenShadow");function We(p){return p===null?{texture:null,window:[0,0,1],ready:!1}:(pe!==p.packed&&(te===null?(te=ze(e.TEXTURE_2D,Jt),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)):(e.activeTexture(e.TEXTURE0+Jt),e.bindTexture(e.TEXTURE_2D,te)),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texImage2D(e.TEXTURE_2D,0,e.RG16F,p.size,p.size,0,e.RG,e.HALF_FLOAT,p.packed),pe=p.packed,m+=p.size*p.size*4-le,le=p.size*p.size*4),{texture:te,window:p.window,ready:!0})}a(We,"frozenShadow");let Ge=[[0,0,0],[0,0,0],[0,0,0]];function za(p){if(f||c===null)return!1;let b=yt[c],T=b.program,O=M.get(T),j=qo[T],K=p.frozen??null,se=K===null?we(p.viewId,b,p.geometry,p.planar===1):null,ke=K===null?u:1;if(!O||!O.ready||ke<=0)return!1;let D=E.get(j.draw);if(!D||!D.ready)return!1;let Ce=p.ndcTransform??Uc,Le=K===null?v:K.time,_e=K!==null?K.tints:Te(se,b)??J(b);for(let oe=0;oe<3;oe++)Ge[oe][0]=_e[oe][0],Ge[oe][1]=_e[oe][1],Ge[oe][2]=_e[oe][2];let ht=R.isEnabled(e.BLEND),Xe=R.isEnabled(e.DEPTH_TEST),Ye=R.activeTexture,He=p.geometry;e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.depthMask(!1),e.useProgram(D.program),e.uniformMatrix4fv(D.uniforms.get("u_invMvp"),!1,p.invMvp),e.uniform3f(D.uniforms.get("u_eye"),p.eye[0],p.eye[1],p.eye[2]),V(D,"u_pixelRatio",p.pixelRatio);let dt=D.uniforms.get("u_viewport");dt!==void 0&&e.uniform2f(dt,p.viewportWidth,p.viewportHeight),V(D,"u_glowCenterX",p.glowCenterX),V(D,"u_opacity",ke),$e(D,"u_ndcTransform",Ce);let at=b.surface;if(H(D,"u_surface",[at[0]/255,at[1]/255,at[2]/255]),V(D,"u_planar",p.planar),H(D,"u_stageCenter",[He.stageX,He.centerY,He.stageZ]),H(D,"u_stageExtent",[He.extentX,He.extentY,He.extentZ]),V(D,"u_floorY",He.floorY),V(D,"u_time",Le),V(D,"u_ambient",K===null?g!==null?1:0:K.ambient),V(D,"u_dark",b.tone==="dark"?1:0),H(D,"u_tint0",Ge[0]),H(D,"u_tint1",Ge[1]),H(D,"u_tint2",Ge[2]),O.cube){e.activeTexture(e.TEXTURE0+Gr),e.bindTexture(e.TEXTURE_CUBE_MAP,O.cube);let oe=D.uniforms.get("u_sky");oe!==void 0&&e.uniform1i(oe,Gr)}if(O.tile){e.activeTexture(e.TEXTURE0+Zo),e.bindTexture(e.TEXTURE_2D,O.tile);let oe=D.uniforms.get("u_tile");oe!==void 0&&e.uniform1i(oe,Zo)}if(j.shadow){let oe=K===null?{texture:se.shadowTexture,window:se.shadowWindow,ready:se.shadowTexture!==null&&se.shadowKey!==null}:We(K.shadow);e.activeTexture(e.TEXTURE0+Jt),e.bindTexture(e.TEXTURE_2D,oe.texture);let Me=D.uniforms.get("u_shadow");Me!==void 0&&e.uniform1i(Me,Jt),H(D,"u_shadowWindow",oe.window),V(D,"u_shadowReady",oe.ready?1:0),H(D,"u_keyLight",Wt),V(D,"u_paperGap",lo)}e.bindVertexArray(U),e.drawArrays(e.TRIANGLES,0,3);let ft=null;if(j.motes&&O.motes!==null){let oe=E.get("draw:motes");if(oe&&oe.ready){let Me=R.blendFunc;ft=[Me.srcRgb,Me.dstRgb,Me.srcAlpha,Me.dstAlpha],e.useProgram(oe.program),e.enable(e.BLEND),b.tone==="dark"?e.blendFuncSeparate(e.ONE,e.ONE,e.ZERO,e.ONE):e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE),e.uniformMatrix4fv(oe.uniforms.get("u_mvp"),!1,p.mvp),H(oe,"u_eye",p.eye),H(oe,"u_stageCenter",[He.stageX,He.centerY,He.stageZ]),H(oe,"u_stageExtent",[He.extentX,He.extentY,He.extentZ]),V(oe,"u_projScale",p.projection[5]),V(oe,"u_viewportHeight",p.viewportHeight),V(oe,"u_pixelRatio",p.pixelRatio),V(oe,"u_time",Le),$e(oe,"u_ndcTransform",Ce),V(oe,"u_planar",p.planar),V(oe,"u_dark",b.tone==="dark"?1:0),V(oe,"u_opacity",ke),V(oe,"u_maxPointSize",s),H(oe,"u_tint0",Ge[0]),H(oe,"u_tint1",Ge[1]),e.bindVertexArray(O.motes.vao),e.drawArrays(e.POINTS,0,Ur)}}return e.bindVertexArray(null),e.depthMask(!0),(ht?e.enable:e.disable).call(e,e.BLEND),ft!==null&&e.blendFuncSeparate(...ft),(Xe?e.enable:e.disable).call(e,e.DEPTH_TEST),e.activeTexture(Ye),!0}a(za,"draw");function Xr(p,b){B(b.shadowJob),b.shadowJob=null;for(let T of[b.shadowTexture,b.shadowSpare])T!==null&&(ot(e,T),m-=so*so*4);b.shadowTexture=null,b.shadowSpare=null,b.shadowPacked=null,b.shadowKey=null,b.checkedKey=null,b.positionsRef=null,b.shadowStats=null,er.delete(p)}a(Xr,"releaseShadow");function Fa(){for(let[p,b]of x)Xr(p,b);xe()}a(Fa,"releaseShadows");function Ca(p){let b=x.get(p);b&&(B(b.tintJob),Xr(p,b),x.delete(p))}a(Ca,"forgetView");function Yr(p){if(!f){f=!0,N(),A.length=0,g!==null&&clearTimeout(g),g=null,typeof document<"u"&&document.removeEventListener("visibilitychange",ge),Be();for(let b of ae)b.reject(new Error("Backdrop look renderer disposed."));if(ae.clear(),!!p){for(let b of E.values())ro(e,b.program),e.deleteShader(b.vs),e.deleteShader(b.fs);for(let b of M.values())b.cube&&ot(e,b.cube),b.candidateCube&&ot(e,b.candidateCube),b.tile&&ot(e,b.tile),b.framebuffer&&e.deleteFramebuffer(b.framebuffer),C(b);for(let b of x.values())b.shadowTexture&&ot(e,b.shadowTexture),b.shadowSpare&&ot(e,b.shadowSpare);te&&ot(e,te),e.deleteVertexArray(U),e.deleteBuffer(P)}}}a(Yr,"teardown");function Pa(){let p={};for(let[T,O]of M)p[T]={ready:O.ready,...O.stats??{}};let b={};for(let[T,O]of x)b[T]=O.shadowStats;return{activeId:c,opacity:u,version:h,textureBytes:m,jobsQueued:A.length,jobHistory:S.slice(),slices:{...w},families:p,shadows:b,ambient:g!==null,parallelCompile:l!==null,programs:[...E.values()].map(T=>({key:T.key,ready:T.ready,failed:T.failed,compileMs:T.readyAt?T.readyAt-T.startedAt:null}))}}a(Pa,"getDiagnostics");function La(p){if(c===null)return null;let b=yt[c],T=x.get(p)??null,O=(T&&Te(T,b))??null,j=b.program==="atelier"?T?.shadowPacked??null:null,K=g!==null?1:0,se=er.get(p);if(se!==void 0&&se.id===c&&se.tintsRef===O&&se.packed===j&&se.state.time===v&&se.state.ambient===K)return se.state;let ke=O??J(b),D=Object.freeze({id:c,tints:Object.freeze(ke.map(Ce=>Object.freeze([Ce[0],Ce[1],Ce[2]]))),time:v,ambient:K,shadow:j===null?null:Object.freeze({packed:j,window:Object.freeze([...T.shadowWindow]),size:so})});return er.set(p,{id:c,tintsRef:O,packed:j,state:D}),D}a(La,"getExportState");let er=new Map;function Ia(){let p=a(()=>Pe(),"check");return p()?Promise.resolve():new Promise((b,T)=>ae.add({check:p,resolve:b,reject:T}))}return a(Ia,"whenReady"),{setLook:De,advance:X,getExportState:La,whenReady:Ia,frameCause:ee,motionCause:be,draw:za,forgetView:Ca,dispose:a(()=>Yr(!0),"dispose"),abandon:a(()=>Yr(!1),"abandon"),isActive:a(()=>c!==null,"isActive"),setAmbientMotion(p){y=p===!0,ve()},getDiagnostics:Pa}}a(Ra,"createBackdropLookRenderer");var uo=null;function Zc(){if(uo!==null&&!uo.gl.isContextLost())return uo;if(typeof document>"u")throw new Error("Figure export needs a document to draw the background look.");let e=document.createElement("canvas");e.width=1,e.height=1;let t=e.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,preserveDrawingBuffer:!0});if(!t)throw new Error("Figure export needs WebGL2 to draw the background look.");let o=Ra(t,{invalidate:a(()=>{},"invalidate"),prefersReducedMotion:a(()=>!0,"prefersReducedMotion"),readViewSource:a(()=>null,"readViewSource")});return uo={canvas:e,gl:t,renderer:o},uo}a(Zc,"getSharedContext");function qc(e){let t=new Float32Array(16),o=e[0],r=e[1],i=e[2],n=e[3],l=e[4],s=e[5],f=e[6],c=e[7],u=e[8],h=e[9],y=e[10],g=e[11],v=e[12],_=e[13],d=e[14],m=e[15],E=o*s-r*l,M=o*f-i*l,x=o*c-n*l,A=r*f-i*s,S=r*c-n*s,$=i*c-n*f,I=u*_-h*v,w=u*d-y*v,k=u*m-g*v,N=h*d-y*_,L=h*m-g*_,Y=y*m-g*d,B=E*Y-M*L+x*N+A*k-S*w+$*I;if(!Number.isFinite(B)||Math.abs(B)<1e-30)return null;let U=1/B;return t[0]=(s*Y-f*L+c*N)*U,t[1]=(i*L-r*Y-n*N)*U,t[2]=(_*$-d*S+m*A)*U,t[3]=(y*S-h*$-g*A)*U,t[4]=(f*k-l*Y-c*w)*U,t[5]=(o*Y-i*k+n*w)*U,t[6]=(d*x-v*$-m*M)*U,t[7]=(u*$-y*x+g*M)*U,t[8]=(l*L-s*k+c*I)*U,t[9]=(r*k-o*L-n*I)*U,t[10]=(v*S-_*x+m*E)*U,t[11]=(h*x-u*S-g*E)*U,t[12]=(s*w-l*N-f*I)*U,t[13]=(o*N-r*w+i*I)*U,t[14]=(_*M-v*A-d*E)*U,t[15]=(u*A-h*M+y*E)*U,t}a(qc,"invert4");async function Oa({renderState:e,width:t,height:o,ndcTransform:r,pixelScale:i,signal:n=null}){let l=e?.backdrop?.look??null;if(l===null||!Kt(l.id))throw new TypeError("Figure export render state names no background look.");if(!(Number.isInteger(t)&&t>0&&Number.isInteger(o)&&o>0))throw new TypeError("Figure export background-look raster needs a positive integer size.");let{canvas:s,gl:f,renderer:c}=Zc();c.setLook(l.id),await c.whenReady(),mn(n);let u=Math.min(f.getParameter(f.MAX_RENDERBUFFER_SIZE),...f.getParameter(f.MAX_VIEWPORT_DIMS)),h=Math.min(1,u/t,u/o),y=Math.max(1,Math.floor(t*h)),g=Math.max(1,Math.floor(o*h));s.width=y,s.height=g,f.viewport(0,0,y,g);let v=Float32Array.from(e.mvpMatrix),_=qc(v);if(_===null)throw new Error("Figure export cannot draw the background look: the camera is singular.");let d=e.backdrop,m=i*h;if(!c.draw({viewId:"figure-export",invMvp:_,mvp:v,projection:Float32Array.from(e.projectionMatrix),eye:Float32Array.from(e.cameraPosition),pixelRatio:d.pixelRatio*m,glowCenterX:d.glowCenterX,viewportWidth:e.viewportWidth*m,viewportHeight:e.viewportHeight*m,planar:d.planarity>=.5?1:0,geometry:d,ndcTransform:r,frozen:l}))throw new Error(`Figure export could not draw the "${l.id}" background look.`);let M=document.createElement("canvas");M.width=t,M.height=o;let x=M.getContext("2d");return x.imageSmoothingEnabled=!0,x.imageSmoothingQuality="high",x.drawImage(s,0,0,t,o),M}a(Oa,"renderBackdropLookRaster");function Od(e,t,o){return e?.kind==="look"&&t?.viewerPaper===!0&&o?.backdrop?.look!=null}a(Od,"figureDrawsBackdropLook");function Jc({renderState:e,plotRect:t,crop:o=null}){let{source:r,scale:i}=_t({renderState:e,plotRect:t,crop:o}),n=r.viewportWidth,l=r.viewportHeight;return{ndcTransform:[r.width/n,r.height/l,2*(r.x+r.width/2)/n-1,1-2*(r.y+r.height/2)/l],viewportPerPlot:1/i}}a(Jc,"resolveBackdropLookPlacement");async function Qc({renderState:e,plotRect:t,crop:o=null,width:r,height:i,signal:n=null}){let{ndcTransform:l,viewportPerPlot:s}=Jc({renderState:e,plotRect:t,crop:o}),f=r/t.width/s;return Oa({renderState:e,width:r,height:i,ndcTransform:l,pixelScale:f,signal:n})}a(Qc,"renderBackdropLookForPlot");function zd(e,t){return`<image class="cellucid-backdrop-look" x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}" href="${e}" preserveAspectRatio="none"/>`}a(zd,"renderSvgBackdropLookImage");var ct={key:null,canvas:null,pending:null};function Fd({renderState:e,plotRect:t,crop:o,width:r,height:i},n){let l=e.backdrop.look,s=JSON.stringify([l.id,l.tints,l.time,l.shadow?.window??null,Array.from(e.mvpMatrix),e.viewportWidth,e.viewportHeight,t,o,r,i]);return ct.key===s&&ct.canvas!==null?ct.canvas:(ct.pending!==s&&(ct.pending=s,Qc({renderState:e,plotRect:t,crop:o,width:r,height:i}).then(f=>{ct.pending===s&&(ct.key=s,ct.canvas=f,ct.pending=null,n())}).catch(f=>{ct.pending===s&&(ct.pending=null),console.warn("[FigureExport] Background-look preview failed:",f)})),null)}a(Fd,"peekBackdropLookPreview");export{tt as a,yr as b,Mt as c,qe as d,Wf as e,gr as f,ao as g,Xf as h,si as i,Yf as j,li as k,ci as l,Kt as m,mi as n,pd as o,Ma as p,Ra as q,In as r,Nn as s,Ro as t,lr as u,pf as v,mf as w,yf as x,Af as y,Wn as z,Yn as A,Vn as B,Ef as C,Zn as D,qn as E,Jn as F,ef as G,Ua as H,ut as I,tf as J,of as K,rf as L,Ya as M,nf as N,fi as O,Zf as P,Ts as Q,qf as R,di as S,au as T,su as U,hu as V,fr as W,kf as X,Rf as Y,xs as Z,Of as _,ti as $,dr as aa,Gf as ba,jf as ca,vi as da,Qs as ea,Su as fa,$u as ga,ku as ha,tl as ia,Ru as ja,Ou as ka,Pu as la,Vu as ma,Zu as na,Bi as oa,ji as pa,fh as qa,uh as ra,Pl as sa,Ki as ta,Vi as ua,wh as va,vh as wa,Fh as xa,ec as ya,Bh as za,Gh as Aa,Hh as Ba,Vh as Ca,ad as Da,sd as Ea,ld as Fa,cd as Ga,Od as Ha,Qc as Ia,zd as Ja,Fd as Ka};
