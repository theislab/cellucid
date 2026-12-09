import{E as rr,Q as xn,R as wn,y as To}from"./chunk.RNBOXEXY.js";import{$a as Mn,C as cn,D as fn,N as tr,Q as un,Ta as An,Wa as En,_a as _n,ab as Tn,bb as Et,cb as Sn,db as So,gb as $n,ob as kn,r as sn,rb as nr,u as ro,v as tt,xa as dn,z as ln}from"./chunk.3L4PPQAP.js";import{b as gn}from"./chunk.6WYIDSD3.js";import{a as vn}from"./chunk.RGHTEMMN.js";import{s as bn}from"./chunk.ZBURF2ZC.js";import{b as je,e as q}from"./chunk.UPUR6UHT.js";import{d as mn,f as mt,g as yn,h as At,n as Ct}from"./chunk.6NUMVZ2I.js";import{D as vt,K as an,T as Mo,W as Ve,ea as or,fa as hn,ha as no,ja as pn,m as nn,w as pt}from"./chunk.B75NT75Q.js";import{a}from"./chunk.BLB2Q6XA.js";var Fn=new Set(["orbit","planar","free"]),Di=Object.freeze(["navigationMode","orbit","freefly"]),Bi=Object.freeze(["radius","targetRadius","theta","phi","target"]),Gi=Object.freeze(["position","yaw","pitch"]);function ar(e,t){if(e===null||typeof e!="object"||Array.isArray(e)||Object.getPrototypeOf(e)!==Object.prototype)return!1;let o=0;for(let r in e)Object.hasOwn(e,r)&&o++;if(o!==t.length)return!1;for(let r=0;r<t.length;r++)if(!Object.prototype.propertyIsEnumerable.call(e,t[r]))return!1;return!0}a(ar,"hasExactKeys");function Rn(e){return Array.isArray(e)&&e.length===3&&Number.isFinite(e[0])&&Number.isFinite(e[1])&&Number.isFinite(e[2])}a(Rn,"isFiniteVec3");function qc(e){if(!Fn.has(e))throw new RangeError(`Navigation mode must be exactly "orbit", "planar", or "free"; received ${String(e)}.`);return e}a(qc,"assertNavigationMode");function ji(e){if(!ar(e,Di)||!Fn.has(e.navigationMode))return!1;let t=e.orbit,o=e.freefly;return!!(ar(t,Bi)&&Number.isFinite(t.radius)&&t.radius>0&&Number.isFinite(t.targetRadius)&&t.targetRadius>0&&Number.isFinite(t.theta)&&Number.isFinite(t.phi)&&Rn(t.target)&&ar(o,Gi)&&Rn(o.position)&&Number.isFinite(o.yaw)&&Number.isFinite(o.pitch))}a(ji,"isExactCameraState");function ut(e,t="Camera state"){if(!ji(e))throw new TypeError(`${t} must contain an exact navigationMode plus complete orbit and freefly state.`);return e}a(ut,"assertCameraState");function Jc(e,t="Camera state"){let o=ut(e,t);return{navigationMode:o.navigationMode,orbit:{radius:o.orbit.radius,targetRadius:o.orbit.targetRadius,theta:o.orbit.theta,phi:o.orbit.phi,target:[...o.orbit.target]},freefly:{position:[...o.freefly.position],yaw:o.freefly.yaw,pitch:o.freefly.pitch}}}a(Jc,"cloneCameraState");function On(e,t){return e[0]===t[0]&&e[1]===t[1]&&e[2]===t[2]}a(On,"sameVec3");function Qc(e,t){let o=ut(e,"Compared camera state"),r=ut(t,"Compared camera state");return o.navigationMode!==r.navigationMode||!On(o.orbit.target,r.orbit.target)?!1:o.navigationMode==="free"?On(o.freefly.position,r.freefly.position)&&o.freefly.yaw===r.freefly.yaw&&o.freefly.pitch===r.freefly.pitch:o.orbit.radius===r.orbit.radius&&o.orbit.targetRadius===r.orbit.targetRadius&&o.orbit.theta===r.orbit.theta&&o.orbit.phi===r.orbit.phi}a(Qc,"cameraStatesHaveSamePose");var Ui=3,Ki=Math.PI/4,Wi=Math.PI/4;function ef(){let e=Ui,t=Ki,o=Wi,r=[0,0,0],i=[e*Math.sin(o)*Math.cos(t),e*Math.cos(o),e*Math.sin(o)*Math.sin(t)],n=[r[0]+i[0],r[1]+i[1],r[2]+i[2]],l=[-i[0]/e,-i[1]/e,-i[2]/e];return{orbit:{radius:e,theta:t,phi:o,target:r},freefly:{position:n,yaw:Math.atan2(l[2],l[0]),pitch:Math.asin(l[1])}}}a(ef,"createDefaultCameraPose");function Xi({navigationMode:e,target:t,radius:o,theta:r,phi:i}){if(e!=="orbit"&&e!=="planar")throw new RangeError(`An orbit pose is navigated by orbit or planar; received ${String(e)}.`);let n=e==="planar"?[0,0,o]:[o*Math.sin(i)*Math.cos(r),o*Math.cos(i),o*Math.sin(i)*Math.sin(r)],l=n.map(s=>-s/o);return ut({navigationMode:e,orbit:{radius:o,targetRadius:o,theta:r,phi:i,target:[t[0],t[1],t[2]]},freefly:{position:[t[0]+n[0],t[1]+n[1],t[2]+n[2]],yaw:Math.atan2(l[2],l[0]),pitch:Math.asin(Math.max(-1,Math.min(1,l[1])))}},"Orbit camera pose")}a(Xi,"cameraStateForOrbitPose");function tf(e){if(e.navigationMode==="free")return e;let{freefly:t}=Xi({navigationMode:e.navigationMode,target:e.orbit.target,radius:e.orbit.radius,theta:e.orbit.theta,phi:e.orbit.phi}),o=Math.max(1,e.orbit.radius),r=a((n,l)=>Math.abs(Math.atan2(Math.sin(n-l),Math.cos(n-l))),"angle");return t.position.every((n,l)=>Math.abs(n-e.freefly.position[l])<=1e-4*o)&&r(t.yaw,e.freefly.yaw)<=1e-4&&Math.abs(t.pitch-e.freefly.pitch)<=1e-4?e:{navigationMode:e.navigationMode,orbit:e.orbit,freefly:t}}a(tf,"cameraInStep");function zn(e,t,o){if(!Number.isSafeInteger(e)||e<0)throw new RangeError(`An array of ${o}s holds a non-negative whole number of them.`);let r=new ArrayBuffer(e*t);return{capacity:e,floats:new Float32Array(r),bytes:new Uint8Array(r)}}a(zn,"createInstanceRecords");function Cn(e,{noun:t,vertexSource:o,fragmentSource:r,corners:i,cornerSize:n,mode:l,instanceBytes:s,attributes:f}){let c=i.length/n,d=ln(e,o,r),p={mvpMatrix:e.getUniformLocation(d,"u_mvpMatrix"),viewportSize:e.getUniformLocation(d,"u_viewportSize"),pixelRatio:e.getUniformLocation(d,"u_pixelRatio")},g=e.createBuffer();if(g===null)throw ro(e,d),new Error(`The ${t} program could not allocate its shape.`);e.bindBuffer(e.ARRAY_BUFFER,g),e.bufferData(e.ARRAY_BUFFER,i,e.STATIC_DRAW),e.bindBuffer(e.ARRAY_BUFFER,null);let u=new Set;function b(h){if(d===null)throw new Error(`${h}: the ${t} program is gone.`)}a(b,"requireProgram");function x(h,m){if(!u.has(h))throw new Error(`${m}: the batch is not one of this program's.`)}return a(x,"requireBatch"),{createBatch(){b(`A ${t} batch`);let h=e.createVertexArray(),m=e.createBuffer();if(h===null||m===null)throw h!==null&&e.deleteVertexArray(h),m!==null&&e.deleteBuffer(m),new Error(`A ${t} batch could not allocate its buffers.`);e.bindVertexArray(h),e.bindBuffer(e.ARRAY_BUFFER,g),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,n,e.FLOAT,!1,0,0),e.bindBuffer(e.ARRAY_BUFFER,m);for(let{location:_,size:A,offset:w,bytes:F=!1}of f)e.enableVertexAttribArray(_),e.vertexAttribPointer(_,A,F?e.UNSIGNED_BYTE:e.FLOAT,F,s,w),e.vertexAttribDivisor(_,1);e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);let E={vao:h,buffer:m,bufferBytes:0,count:0};return u.add(E),E},uploadBatch(h,m,E){if(x(h,`A ${t} upload`),!Number.isSafeInteger(E)||E<0||E>m.capacity)throw new RangeError(`A ${t} upload takes up to ${pt(m.capacity,t)}; received ${E}.`);let _=E*s;e.bindBuffer(e.ARRAY_BUFFER,h.buffer),_>h.bufferBytes?(e.bufferData(e.ARRAY_BUFFER,m.bytes,e.DYNAMIC_DRAW,0,_),h.bufferBytes=_):_>0&&e.bufferSubData(e.ARRAY_BUFFER,0,m.bytes,0,_),e.bindBuffer(e.ARRAY_BUFFER,null),h.count=E},drawBatch(h,m){return x(h,`A ${t} draw`),b(`A ${t} draw`),h.count===0?0:(e.useProgram(d),cn(e),e.disable(e.DEPTH_TEST),e.uniformMatrix4fv(p.mvpMatrix,!1,m.mvpMatrix),e.uniform2f(p.viewportSize,m.viewportWidth,m.viewportHeight),e.uniform1f(p.pixelRatio,m.devicePixelRatio),e.bindVertexArray(h.vao),e.drawArraysInstanced(e[l],0,c,h.count),e.bindVertexArray(null),e.enable(e.DEPTH_TEST),h.count)},deleteBatch(h){x(h,`A ${t} batch's deletion`),u.delete(h),h.vao!==null&&e.deleteVertexArray(h.vao),h.buffer!==null&&e.deleteBuffer(h.buffer),h.vao=null,h.buffer=null,h.bufferBytes=0,h.count=0},dispose(){for(let h of[...u])this.deleteBatch(h);g!==null&&e.deleteBuffer(g),g=null,d!==null&&ro(e,d),d=null},handleContextLost(){for(let h of u)h.vao=null,h.buffer=null,h.bufferBytes=0,h.count=0;u.clear(),g=null,d=null}}}a(Cn,"createInstancedProgram");var ko=36,Hi=ko/4,$o=3,Pn=24,Ln=28,In=32,sr=Object.freeze([0,0,0,0]),Yi=`#version 300 es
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
${sn}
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
`,Vi=`#version 300 es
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
`;function uf(e){return zn(e,ko,"disc")}a(uf,"createDiscInstances");function ir(e,t,o,r){if(o===null||typeof o!="object"||o.length!==4)throw new TypeError(`A disc's ${r} is four bytes, RGBA.`);for(let i=0;i<4;i++){let n=o[i];if(!Number.isInteger(n)||n<0||n>255)throw new RangeError(`A disc's ${r} is four bytes, RGBA, from 0 to 255.`);e[t+i]=n}}a(ir,"writeColor");function df(e,t,o){if(!Number.isSafeInteger(t)||t<0||t>=e.capacity)throw new RangeError(`Disc ${t} is outside the ${e.capacity} discs of its array.`);let{radius:r,stroke:i,halo:n}=o;if(!(r>0&&i>=0&&i<=r&&n>=0&&Number.isFinite(r+i+n)))throw new RangeError("A disc has a positive radius, a stroke no wider than it and a non-negative halo.");let l=e.floats,s=t*Hi;l[s]=o.x,l[s+1]=o.y,l[s+2]=o.z,l[s+$o]=r,l[s+$o+1]=i,l[s+$o+2]=n;let f=t*ko;ir(e.bytes,f+Pn,o.fill,"fill"),ir(e.bytes,f+Ln,o.strokeColor,"stroke"),ir(e.bytes,f+In,o.haloColor,"halo")}a(df,"writeDisc");function hf(e){return Cn(e,{noun:"disc",vertexSource:Yi,fragmentSource:Vi,corners:new Float32Array([-1,-1,1,-1,-1,1,1,1]),cornerSize:2,mode:"TRIANGLE_STRIP",instanceBytes:ko,attributes:[{location:1,size:3,offset:0},{location:2,size:3,offset:$o*4},{location:3,size:4,offset:Pn,bytes:!0},{location:4,size:4,offset:Ln,bytes:!0},{location:5,size:4,offset:In,bytes:!0}]})}a(hf,"createDiscProgram");var Nn=Object.freeze(["connectivities","tree","transitions"]),xf=Object.freeze({edges:"connectivities",threshold:.01,nodeSize:1,edgeWidth:1,opacity:.85}),Zi=4,qi=14,Dn=1.25,Ji=2.5,Qi=.75,es=6,Bn=.35,ts=4,os=2.5,rs=.45,Gn=Object.freeze({light:Object.freeze([48,53,60]),dark:Object.freeze([215,219,224])});function Un(e){if(e===null||typeof e!="object"||e.length!==3)throw new TypeError("A surface's background is three numbers, RGB from 0 to 1.");for(let o=0;o<3;o++){let r=e[o];if(!(r>=0&&r<=1))throw new RangeError("A surface's background is three numbers, RGB from 0 to 1.")}return dn(e)[0]===0?Gn.light:Gn.dark}a(Un,"pagaInk");var Kn=new WeakSet;function Wn(e){return typeof e=="object"&&e!==null&&Kn.has(e)}a(Wn,"isPagaPlan");function ns(e){if(e===null||typeof e!="object")throw new TypeError("A PAGA plan's style is an object.");let{edges:t,threshold:o,nodeSize:r,edgeWidth:i,opacity:n}=e;if(!Nn.includes(t))throw new RangeError(`A PAGA plan draws one of ${Nn.join(", ")}; received ${String(t)}.`);if(!(Number.isFinite(o)&&o>=0))throw new RangeError("A PAGA plan's threshold is a finite number of at least 0.");for(let[l,s]of[["node size",r],["edge width",i]])if(!(Number.isFinite(s)&&s>0))throw new RangeError(`A PAGA plan's ${l} is a finite number above 0.`);if(!(n>0&&n<=1))throw new RangeError("A PAGA plan's opacity is above 0 and at most 1.");return Object.freeze({edges:t,threshold:o,nodeSize:r,edgeWidth:i,opacity:n})}a(ns,"requireStyle");function jn(e,t,o){if(e===null)return null;if(typeof e!="object"||e.length!==t)throw new RangeError(`A PAGA plan's ${o} hold one number a group, ${t}.`);for(let r=0;r<t;r++)if(!(Number.isFinite(e[r])&&e[r]>=0))throw new RangeError(`A PAGA plan's ${o} hold a finite number of at least 0 a group; group ${r} holds ${e[r]}.`);return e}a(jn,"requireCounts");function as(e,t){if(e===null||typeof e!="object"||e.length!==3)throw new TypeError(`Group ${t}'s color is three bytes, RGB.`);for(let o=0;o<3;o++){let r=e[o];if(!Number.isInteger(r)||r<0||r>255)throw new RangeError(`Group ${t}'s color is three bytes, RGB, from 0 to 255.`)}return Object.freeze([e[0],e[1],e[2],255])}a(as,"requireRgb");var is=a(e=>Math.min(1,Math.max(0,e)),"unitWeight");function ss(e,t){if(t==="transitions"){let r=e.transitions;if(r===null)throw new RangeError("This graph of groups records no transitions.");return{a:r.from,b:r.to,w:r.w,arrow:!0}}let o=t==="tree"?e.tree:e.connectivities;if(o===null)throw new RangeError("This graph of groups records no tree.");return{...o,arrow:!1}}a(ss,"edgesOfKind");function wf({record:e,categories:t,centroids:o,sizes:r,colors:i,visibleCounts:n,style:l,layoutKey:s,dimension:f}){let c=e?.n;if(!Number.isSafeInteger(c)||c<1)throw new TypeError("A PAGA plan is made of a graph of at least one group.");if(!Array.isArray(t))throw new TypeError("A PAGA plan's categories are its groups field's, an array.");if(t.length!==c)throw new RangeError(`A PAGA plan's record has ${pt(c,"group")} and its groups field ${pt(t.length,"category","categories")}: only a record aligned with its field is drawn.`);if(typeof s!="string"||s.length===0)throw new TypeError("A PAGA plan names the layout its centroids are of.");if(f!==1&&f!==2&&f!==3)throw new RangeError("A PAGA plan's view has 1, 2 or 3 dimensions.");let d=ns(l),p=jn(r,c,"sizes"),g=jn(n,c,"visible counts");if(!Array.isArray(i)||i.length!==c)throw new RangeError(`A PAGA plan's colors are one a group, ${c}.`);let u=i.map(as),b=new Map(t.map((M,k)=>[M,k]));if(b.size!==c)throw new RangeError("A PAGA plan's categories are distinct.");let x=new Array(c);for(let M of o){let k=b.get(M.category);if(k===void 0)throw new RangeError(`A centroid names the category ${String(M.category)}, which the groups field does not hold.`);if(x[k]!==void 0)throw new RangeError(`Two centroids name the category ${String(M.category)}.`);let I=[0,0,0];if(M.position?.length!==f)throw new RangeError(`A centroid of a ${f}-dimensional view has ${f} numbers.`);for(let B=0;B<f;B++){let H=M.position[B];if(!Number.isFinite(H))throw new RangeError(`The centroid of ${String(M.category)} is not a finite position.`);I[B]=H}if(!(Number.isSafeInteger(M.n_points)&&M.n_points>=0))throw new RangeError(`The centroid of ${String(M.category)} holds no count of cells: ${M.n_points}.`);x[k]={position:I,cells:M.n_points}}let h=a(M=>p!==null?p[M]:x[M]?.cells??0,"cellsOf"),m=0;for(let M=0;M<c;M++)m=Math.max(m,h(M));let E=[],_=new Int32Array(c).fill(-1);for(let M=0;M<c;M++){let k=x[M];if(k===void 0)continue;let I=m>0?h(M)/m:0;_[M]=E.length,E.push(Object.freeze({group:M,position:Object.freeze(k.position),radiusPx:d.nodeSize*(Zi+qi*Math.sqrt(I)),rgba:u[M],hollow:g!==null&&g[M]===0}))}let A=ss(e,d.edges),w=Math.fround(d.threshold),F=[],S=0;for(let M=0;M<A.w.length;M++){let k=A.w[M];if(!(k>=w))continue;let I=A.a[M],B=A.b[M];if(!(I<c&&B<c))throw new RangeError(`An edge of this graph names a group outside its ${c}.`);let H=_[I],N=_[B];if(H<0||N<0){S+=1;continue}let U=is(k),P=d.edgeWidth*Math.max(Qi,es*U),z=E[H].hollow||E[N].hollow,L=A.arrow?ts+os*P:0;F.push(Object.freeze({a:H,b:N,weight:k,widthPx:P,alpha:d.opacity*(Bn+(1-Bn)*U)*(z?.5:1),arrow:A.arrow,headLengthPx:L,headHalfWidthPx:L*rs}))}let C=Object.freeze({layoutKey:s,dimension:f,style:d,nodes:Object.freeze(E),edges:Object.freeze(F),dropped:Object.freeze({groups:c-E.length,edges:S})});return Kn.add(C),C}a(wf,"planPagaGraph");function Xn(e,t){let o=[t[0],t[1],t[2],255];return e.hollow?{radius:e.radiusPx,stroke:Math.min(Ji,e.radiusPx),halo:Dn,fill:sr,strokeColor:e.rgba,haloColor:o}:{radius:e.radiusPx,stroke:Math.min(Dn,e.radiusPx),halo:0,fill:e.rgba,strokeColor:o,haloColor:sr}}a(Xn,"pagaNodeDisc");function Hn(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("A node order holds a non-negative whole number of nodes.");return{capacity:e,order:new Uint32Array(e),depth:new Float64Array(e),spare:new Uint32Array(e)}}a(Hn,"createPagaNodeOrder");function Yn(e,t,o){let r=e.nodes.length;if(r>o.capacity)throw new RangeError(`A node order of ${pt(o.capacity,"node")} cannot order ${r}.`);let{order:i,depth:n}=o;for(let c=0;c<r;c++)i[c]=c;if(e.dimension<3)return i;let l=t;for(let c=0;c<r;c++){let d=e.nodes[c].position,p=d[0],g=d[1],u=d[2],b=l[3]*p+l[7]*g+l[11]*u+l[15];n[c]=b>0?(l[2]*p+l[6]*g+l[10]*u+l[14])/b:1/0}let s=i,f=o.spare;for(let c=1;c<r;c*=2){for(let p=0;p<r;p+=2*c){let g=Math.min(p+c,r),u=Math.min(p+2*c,r),b=p,x=g;for(let h=p;h<u;h++)b<g&&(x>=u||n[s[b]]>=n[s[x]])?f[h]=s[b++]:f[h]=s[x++]}let d=s;s=f,f=d}if(s!==i)for(let c=0;c<r;c++)i[c]=s[c];return i}a(Yn,"orderPagaNodes");var Ro={wide:1.3,upper:.85,lowerOrDigit:.7,narrow:.45},ls=1.1;function cs(e,t,o=400){let r=0;for(let i of String(e??""))/[MWmw@%&]/.test(i)||i.codePointAt(0)>126?r+=Ro.wide:/[A-Z]/.test(i)?r+=Ro.upper:/[a-z0-9]/.test(i)?r+=Ro.lowerOrDigit:r+=Ro.narrow;return r*t*(o>=600?ls:1)}a(cs,"estimateTextWidth");var Oo=null,lr="";function fs(){if(Oo!==null)return Oo;if(typeof OffscreenCanvas!="function")return null;let e=null;try{e=new OffscreenCanvas(1,1).getContext("2d")}catch{return null}return e===null||typeof e.measureText!="function"?null:(Oo=e,lr="",Oo)}a(fs,"canvasContext");function ao(e){let t=String(e||"Arial, Helvetica, sans-serif");return(o,r,i=400)=>{let n=fs();if(n===null)return cs(o,r,i);let l=`${i===400?"":`${i} `}${r}px ${t}`;return l!==lr&&(n.font=l,lr=l),n.measureText(String(o??"")).width}}a(ao,"figureTextMeasure");function Fo(e,t,o,r){let i=[];for(let n of String(e).split(" ")){let l=i.length-1;l>=0&&r(`${i[l]} ${n}`,o)<=t?i[l]=`${i[l]} ${n}`:i.push(n)}return i}a(Fo,"wrapWords");var us="velocity-overlay-enabled",ds="toggle-connectivity";function Vn(e){if(e===null||typeof e!="object"||typeof e.getElementById!="function")return null;let t=e.getElementById(us);return t===null||typeof t!="object"||typeof t.checked!="boolean"?null:t.checked}a(Vn,"readVelocityOverlayEnabled");var hs=Object.freeze({connectivities:Object.freeze(["edge","edges"]),tree:Object.freeze(["tree edge","tree edges"]),transitions:Object.freeze(["transition","transitions"])});function cr({edges:e,threshold:t},o=null){let r=hs[e];if(r===void 0)throw new RangeError(`A PAGA graph draws edges of a kind it knows; received ${String(e)}.`);return`${o===null?r[1]:pt(o,r[0],r[1])} ≥ ${vt(t)}`}a(cr,"pagaEdgesText");function Tf(e){return`The PAGA graph ${e.name} of ${e.groups} is drawn as on screen: ${pt(e.nodes,"group")}, ${cr(e,e.drawnEdges)}.`}a(Tf,"pagaDrawnText");var ps="paga-overlay-enabled";function ms(e){if(e===null||typeof e!="object"||typeof e.getElementById!="function")return null;let t=e.getElementById(ps);return t===null||typeof t!="object"||typeof t.checked!="boolean"?null:t.checked}a(ms,"readPagaOverlayEnabled");var ys="velocity-field",bs="velocity-colormap";function Sf(e){let t=gs(e);if(t===null)return null;let o=e.getElementById(bs);if(o===null||typeof o!="object"||typeof o.value!="string"||o.value.length===0)throw new TypeError("The vector field's color scheme control cannot be read.");return{fieldId:t,colormapId:o.value}}a(Sf,"readShownVectorFieldOverlay");function gs(e){if(Vn(e)!==!0)return null;let t=e.getElementById(ys);return t===null||typeof t!="object"||typeof t.value!="string"?null:t.value.length>0?t.value:null}a(gs,"readShownVectorFieldId");function $f({documentRef:e,connectivityVisible:t}){if(typeof t!="boolean")throw new TypeError("Figure export overlay fidelity requires an exact connectivity visibility boolean.");let o=[];return t&&o.push({title:"Connectivity overlay not exported",detail:'Connectivity edges are enabled in the viewer, but figure export renders the point layer only, so the exported figure would omit the edges the active view shows. Turn "Show connectivity edges" off before exporting.',fix:{label:"edges",controlId:ds}}),Vn(e)===null&&o.push({title:"Velocity overlay state unavailable",detail:"Figure export draws the point layer only, and the velocity-overlay control could not be read, so whether the viewer is drawing a vector field cannot be confirmed. Reload the page and export again."}),ms(e)===null&&o.push({title:"PAGA overlay state unavailable",detail:"The PAGA graph's control could not be read, so whether the viewer is drawing the graph, which the figure draws as the screen does, cannot be confirmed. Reload the page and export again."}),o}a($f,"buildOverlayFidelityWarnings");var fr=Object.freeze(["categories","groups","name","plan"]);function Zn(e,t,o){if(e===null)return null;if(e===void 0||typeof e!="object"||Array.isArray(e))throw new TypeError(`${o} must be a view's PAGA graph or null.`);let r=Object.keys(e).sort();if(r.length!==fr.length||r.some((f,c)=>f!==fr[c]))throw new TypeError(`${o} must have exactly ${fr.join(", ")}.`);let{plan:i,name:n,groups:l,categories:s}=e;if(!Wn(i))throw new TypeError(`${o}.plan must be a plan the PAGA overlay draws (planPagaGraph).`);if(i.dimension!==t)throw new RangeError(`${o}.plan is of a ${i.dimension}-dimensional view; its view has ${t}.`);for(let[f,c]of[["name",n],["groups",l]])if(typeof c!="string"||c.length===0)throw new TypeError(`${o}.${f} must be a non-empty string.`);if(!Array.isArray(s)||i.nodes.some(f=>f.group>=s.length))throw new TypeError(`${o}.categories must name every group of its plan.`);return e}a(Zn,"assertFigurePagaGraph");var ur=a((e,t)=>To(e.categories[t]),"groupName");function qn(e){let{plan:t}=e;return{name:e.name,groups:e.groups,edges:t.style.edges,threshold:t.style.threshold,nodes:t.nodes.length,drawnEdges:t.edges.length}}a(qn,"pagaProvenance");function dr(e){return{label:`PAGA graph: ${e.name} of ${e.groups}, ${cr(e.plan.style)}`}}a(dr,"pagaLegendKey");function xs(e,t){if(e==="transparent")return[1,1,1];let o=At(t);if(o===null)throw new TypeError("A figure's PAGA graph needs its paper as an exact #RRGGBB color.");return o}a(xs,"paperOf");var zo=a(e=>`rgb(${e[0]},${e[1]},${e[2]})`,"cssOf");function Jn({graph:e,renderState:t,plotRect:o,crop:r=null,background:i,backgroundColor:n}){let{plan:l}=e,{source:s,scale:f}=Et({renderState:t,plotRect:o,crop:r}),c=t.backdrop?.pixelRatio;if(!(Number.isFinite(c)&&c>0))throw new TypeError("A figure's PAGA graph needs its pane's device pixels a CSS pixel (renderState.backdrop.pixelRatio).");let d=c*f,p=Un(xs(i,n)),g=zo(p),u=t.mvpMatrix,b=l.nodes.length,x=new Float64Array(b*2),h=new Uint8Array(b),m=new Float64Array(3);for(let w=0;w<b;w++){let[F,S,C]=l.nodes[w].position;So(u,s,F,S,C,m)&&(h[w]=1,x[w*2]=o.x+m[0]*f,x[w*2+1]=o.y+m[1]*f)}let E=[];for(let w of l.edges){if(!h[w.a]||!h[w.b])continue;let F=x[w.a*2],S=x[w.a*2+1],C=x[w.b*2],M=x[w.b*2+1],k=l.nodes[w.a].radiusPx*d,I=l.nodes[w.b].radiusPx*d,B=w.headLengthPx*d,H=Math.hypot(C-F,M-S);if(H<=k+I+B)continue;let N=(C-F)/H,U=(M-S)/H,P=I+B,z=w.headHalfWidthPx*d;E.push({x0:F+N*k,y0:S+U*k,x1:C-N*P,y1:M-U*P,width:Math.max(w.widthPx*c,1)*f,opacity:Math.round(w.alpha*255)/255,head:w.arrow?[C-N*I,M-U*I,C-N*P-U*z,M-U*P+N*z,C-N*P+U*z,M-U*P-N*z]:null,from:ur(e,l.nodes[w.a].group),to:ur(e,l.nodes[w.b].group),arrow:w.arrow})}let _=[],A=Yn(l,u,Hn(b));for(let w=0;w<b;w++){let F=A[w];if(!h[F])continue;let S=l.nodes[F],C=Xn(S,p);_.push({x:x[F*2],y:x[F*2+1],radius:C.radius*d,stroke:C.stroke*d,halo:C.halo*d,fill:C.fill[3]===0?null:zo(C.fill),strokeColor:zo(C.strokeColor),haloColor:C.halo>0&&C.haloColor[3]>0?zo(C.haloColor):null,group:ur(e,S.group),hollow:S.hollow})}return{ink:g,edges:E,nodes:_,key:dr(e)}}a(Jn,"planPagaFigure");var Se=a(e=>e.toFixed(2),"f"),ws=a(e=>`${e.from} ${e.arrow?"→":"–"} ${e.to}`,"edgeName");function Qn(e,{plotRect:t,fontFamily:o,fontSizePx:r}){let i=ao(o),n=Math.max(8,r*.85),l=n*.5,s=n*2.2,f=t.width-l*4-s,c=e.key.label,d=i(c,n)<=f?[c]:Fo(c,f,n,i),p=s+Math.max(...d.map(h=>i(h,n)))+l*2,g=n*(1.4*(d.length-1)+1.2)+l*2,u=t.x+l,b=Math.max(t.y+l,t.y+t.height-g-l),x=b+l+n;return{lines:d,size:n,pad:l,glyph:s,x:u,y:b,width:p,height:g,firstBaseline:x,glyphY:x-n*.35}}a(Qn,"planInPlotKey");function ea(e){let t=e.size*.28,o=e.x+e.pad+t,r=e.x+e.pad+e.size*1.6-t;return{r:t,x0:o,x1:r,y:e.glyphY}}a(ea,"glyphShapes");function vs(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i,inPlotKey:n}){if(typeof n!="boolean")throw new TypeError("A PAGA graph is drawn with its key in the plot or in the legend (inPlotKey).");let l=['<g class="cellucid-paga">'],s=q(e.ink);for(let f of e.edges){let c=f.opacity.toFixed(4);l.push(`<g data-edge="${q(ws(f))}"><line x1="${Se(f.x0)}" y1="${Se(f.y0)}" x2="${Se(f.x1)}" y2="${Se(f.y1)}" stroke="${s}" stroke-width="${Se(f.width)}" stroke-opacity="${c}"/>`+(f.head===null?"":`<polygon points="${f.head.map(Se).join(" ")}" fill="${s}" fill-opacity="${c}"/>`)+"</g>")}for(let f of e.nodes){let c=Se(f.radius-f.stroke/2);l.push(`<g data-group="${q(f.group)}">`+(f.haloColor===null?"":`<circle cx="${Se(f.x)}" cy="${Se(f.y)}" r="${c}" fill="none" stroke="${q(f.haloColor)}" stroke-width="${Se(f.stroke+f.halo*2)}"/>`)+`<circle cx="${Se(f.x)}" cy="${Se(f.y)}" r="${c}" fill="${f.fill===null?"none":q(f.fill)}" stroke="${q(f.strokeColor)}" stroke-width="${Se(f.stroke)}"/></g>`)}if(l.push("</g>"),n){let f=Qn(e,{plotRect:t,fontFamily:r,fontSizePx:i}),c=ea(f),d=f.x+f.pad+f.glyph;l.push(`<g class="cellucid-paga-key" font-family="${q(r)}" font-size="${Se(f.size)}"><rect x="${Se(f.x)}" y="${Se(f.y)}" width="${Se(f.width)}" height="${Se(f.height)}" rx="${Se(f.size*.3)}" fill="${q(o.surface)}" fill-opacity="0.85" stroke="${q(o.frame)}"/><line x1="${Se(c.x0)}" y1="${Se(c.y)}" x2="${Se(c.x1)}" y2="${Se(c.y)}" stroke="${q(o.surfaceInk)}" stroke-width="${Se(Math.max(1,f.size*.12))}"/>`+[c.x0,c.x1].map(p=>`<circle cx="${Se(p)}" cy="${Se(c.y)}" r="${Se(c.r)}" fill="${q(o.surface)}" stroke="${q(o.surfaceInk)}" stroke-width="${Se(Math.max(1,f.size*.1))}"/>`).join("")+f.lines.map((p,g)=>`<text x="${Se(d)}" y="${Se(f.firstBaseline+g*f.size*1.4)}" fill="${q(o.surfaceInk)}">${q(p)}</text>`).join("")+"</g>")}return l.join("")}a(vs,"renderSvgPaga");function As(e,t,{plotRect:o,ink:r,fontFamily:i,fontSizePx:n,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A PAGA graph is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.clip(),e.lineCap="butt",e.strokeStyle=t.ink,e.fillStyle=t.ink;for(let s of t.edges)e.globalAlpha=s.opacity,e.lineWidth=s.width,e.beginPath(),e.moveTo(s.x0,s.y0),e.lineTo(s.x1,s.y1),e.stroke(),s.head!==null&&(e.beginPath(),e.moveTo(s.head[0],s.head[1]),e.lineTo(s.head[2],s.head[3]),e.lineTo(s.head[4],s.head[5]),e.closePath(),e.fill());e.globalAlpha=1;for(let s of t.nodes){let f=s.radius-s.stroke/2;s.haloColor!==null&&(e.strokeStyle=s.haloColor,e.lineWidth=s.stroke+s.halo*2,e.beginPath(),e.arc(s.x,s.y,f,0,Math.PI*2),e.stroke()),e.beginPath(),e.arc(s.x,s.y,f,0,Math.PI*2),s.fill!==null&&(e.fillStyle=s.fill,e.fill()),e.strokeStyle=s.strokeColor,e.lineWidth=s.stroke,e.stroke()}if(l){let s=Qn(t,{plotRect:o,fontFamily:i,fontSizePx:n}),f=ea(s);e.globalAlpha=.85,e.fillStyle=r.surface,e.fillRect(s.x,s.y,s.width,s.height),e.globalAlpha=1,e.strokeStyle=r.frame,e.lineWidth=1,e.strokeRect(s.x,s.y,s.width,s.height),e.strokeStyle=r.surfaceInk,e.lineWidth=Math.max(1,s.size*.12),e.beginPath(),e.moveTo(f.x0,f.y),e.lineTo(f.x1,f.y),e.stroke(),e.lineWidth=Math.max(1,s.size*.1),e.fillStyle=r.surface;for(let c of[f.x0,f.x1])e.beginPath(),e.arc(c,f.y,f.r,0,Math.PI*2),e.fill(),e.stroke();e.fillStyle=r.surfaceInk,e.font=`${s.size}px ${i}`,e.textBaseline="alphabetic",e.textAlign="left",s.lines.forEach((c,d)=>e.fillText(c,s.x+s.pad+s.glyph,s.firstBaseline+d*s.size*1.4))}e.restore()}a(As,"drawCanvasPaga");function Nf({data:e,renderState:t,plotRect:o,crop:r,background:i,backgroundColor:n,ink:l,fontFamily:s,fontSizePx:f,inPlotKey:c}){if(e.paga===null||e.paga===void 0)return"";let d=Jn({graph:e.paga,renderState:t,plotRect:o,crop:r,background:i,backgroundColor:n});return vs(d,{plotRect:o,ink:l,fontFamily:s,fontSizePx:f,inPlotKey:c})}a(Nf,"pagaSvgOf");function Df(e,{data:t,renderState:o,plotRect:r,crop:i,background:n,backgroundColor:l,ink:s,fontFamily:f,fontSizePx:c,inPlotKey:d}){if(t.paga===null||t.paga===void 0)return;let p=Jn({graph:t.paga,renderState:o,plotRect:r,crop:i,background:n,backgroundColor:l});As(e,p,{plotRect:r,ink:s,fontFamily:f,fontSizePx:c,inPlotKey:d})}a(Df,"drawCanvasPagaOf");var et=Object.freeze({base:1,ratio:5,fadeInFraction:.6}),mr=Object.freeze({floor:Object.freeze({minCellCssPx:22,maxFamilySpacing:2.5}),backdrop:Object.freeze({minCellCssPx:16,maxFamilySpacing:1/0})}),_t=Object.freeze({lineWidthCssPx:1,majorLineWidthCssPx:1,dotRadiusCssPx:1.05,majorDotRadiusCssPx:1.3}),Ze=Object.freeze({floorClearance:.12,innerRadius:2.6,outerRadius:8.5,grazingFadeStart:.035,grazingFadeEnd:.2,clearanceFade:.06,poolReach:1.8,poolRoundness:.4}),jf=.3,yr=Object.freeze({studio:Object.freeze({surface:Object.freeze([236,236,236]),glow:Object.freeze([246,246,246]),ink:Object.freeze([96,96,96]),lineMinorAlpha:.15,lineMajorAlpha:.28,dotMinorAlpha:.32,dotMajorAlpha:.42,poolAlpha:.09}),"studio-dark":Object.freeze({surface:Object.freeze([17,17,17]),glow:Object.freeze([27,27,27]),ink:Object.freeze([200,200,200]),lineMinorAlpha:.12,lineMajorAlpha:.22,dotMinorAlpha:.26,dotMajorAlpha:.34,poolAlpha:.09})});function io(e){return[e[0]/255,e[1]/255,e[2]/255]}a(io,"studioColor01");function Pt(e,t,o){let r=Math.max(0,Math.min(1,(o-e)/(t-e)));return r*r*(3-2*r)}a(Pt,"smoothstep");function Es(e,t,o){let r=e.minCellCssPx,i=e.maxFamilySpacing;return{presence:Pt(r*et.fadeInFraction,r,o)*(i===1/0?1:1-Pt(i*.5,i,t)),majorness:Pt(r,r*et.ratio,o)}}a(Es,"studioFamilyWeights");function br(e){return et.base*et.ratio**e}a(br,"studioFamilySpacing");function ta(e,t,o){return Math.floor(Math.log(t*e.minCellCssPx*o/et.base)/Math.log(et.ratio))}a(ta,"studioFamilyLevel");function gr({surface:e,coarsestLevel:t,level:o,footprint:r,pixelRatio:i,minorAlpha:n,majorAlpha:l}){let s=0,f=0;for(let c=o;c<=Math.min(t,o+2);c++){let d=br(c),p=Es(e,d,d/r/i),g=p.presence*(n+(l-n)*p.majorness);g>s&&(s=g,f=p.majorness)}return{strength:s,majorness:f}}a(gr,"studioMarkStrength");function Co(e){return 1-Pt(0,1,e)}a(Co,"studioFalloff");function oa(e){return 1-Pt(Ze.innerRadius,Ze.outerRadius,e)}a(oa,"studioStageFade");function Po(e){return Pt(Ze.grazingFadeStart,Ze.grazingFadeEnd,e)}a(Po,"studioGrazingFade");function Lo(e){return Pt(0,Ze.clearanceFade,e)}a(Lo,"studioClearanceFade");function Uf(e,t){return e<3||t==="planar"?1:0}a(Uf,"studioSurfacePlanarity");function ra(e,t){return t.floor=1-e,t.backdrop=e,t}a(ra,"resolveStudioSurfaceWeights");function Kf(e,t,o){let r=e===null?-1:e.min[1];return o.floorY=r-Ze.floorClearance,o.flat=t<3,o.stageX=e===null?0:(e.min[0]+e.max[0])*.5,o.stageZ=e===null?0:(e.min[2]+e.max[2])*.5,o.centerY=e===null?0:(e.min[1]+e.max[1])*.5,o.extentX=e===null?1:(e.max[0]-e.min[0])*.5,o.extentY=e===null?1:(e.max[1]-e.min[1])*.5,o.extentZ=e===null?1:(e.max[2]-e.min[2])*.5,o}a(Kf,"resolveStudioPaneGeometry");function na(e,t,o){if(t.flat)return o.normalX=0,o.normalY=0,o.normalZ=-1,o.offset=-t.stageZ,o.uX=1,o.uY=0,o.uZ=0,o.vX=0,o.vY=1,o.vZ=0,o;let r=-e[2],i=-e[6],n=-e[10],l=t.extentX*Math.abs(r)+t.extentY*Math.abs(i)+t.extentZ*Math.abs(n)+Ze.floorClearance;return o.normalX=r,o.normalY=i,o.normalZ=n,o.offset=r*t.stageX+i*t.centerY+n*t.stageZ+l,o.uX=e[0],o.uY=e[4],o.uZ=e[8],o.vX=e[1],o.vY=e[5],o.vZ=e[9],o}a(na,"resolveStudioBackdropPlane");function hr(e,t,o,r,i){let n=e[3]*t+e[7]*o+e[11]*r+e[15];return n>1e-9?(i[0]=(e[0]*t+e[4]*o+e[8]*r+e[12])/n,i[1]=(e[1]*t+e[5]*o+e[9]*r+e[13])/n,!0):!1}a(hr,"projectToNdc");var pr=[0,0],Ut=[0,0];function aa(e,t,o,r){r.gate=0;let i=t[1]-o.floorY,n=Math.hypot(t[0]-o.stageX,i,t[2]-o.stageZ);if(!(i>0)||!(n>0))return r;let l=Lo(i)*Po(i/n);if(!(l>0))return r;let s=Math.max(o.extentX,o.extentZ)*Ze.poolRoundness,f=Math.max(o.extentX,s)*Ze.poolReach,c=Math.max(o.extentZ,s)*Ze.poolReach;if(!(f>0)||!(c>0))return r;let d=o.floorY;if(!hr(e,o.stageX,d,o.stageZ,pr)||(r.centerX=pr[0],r.centerY=pr[1],!hr(e,o.stageX+f,d,o.stageZ,Ut))||(r.axisAX=Ut[0]-r.centerX,r.axisAY=Ut[1]-r.centerY,!hr(e,o.stageX,d,o.stageZ+c,Ut)))return r;r.axisBX=Ut[0]-r.centerX,r.axisBY=Ut[1]-r.centerY;let p=r.axisAX*r.axisBY-r.axisBX*r.axisAY;return Math.abs(p)>1e-9&&(r.gate=l),r}a(aa,"resolveStudioPool");var ia=Object.freeze(["white","grid","studio","atelier","abyss","aurora","black","grid-dark","studio-dark","nebula","abyss-dark","aurora-dark"]),_s=Object.freeze([Object.freeze({label:"Light",backgrounds:Object.freeze(["white","grid","studio","atelier","abyss","aurora"])}),Object.freeze({label:"Dark",backgrounds:Object.freeze(["black","grid-dark","studio-dark","nebula","abyss-dark","aurora-dark"])})]);function Hf(e,t){let[o,r]=_s.map(s=>s.backgrounds),i=t==="dark"?o:r,n=t==="dark"?r:o,l=i.indexOf(e);return l===-1?e:n[l]}a(Hf,"backgroundForTheme");var Ms=Object.freeze({white:"White",grid:"Grid (light)",studio:"Studio (light)",atelier:"Atelier (light)",abyss:"Abyss (light)",aurora:"Aurora (light)",black:"Black","grid-dark":"Grid (dark)","studio-dark":"Studio (dark)",nebula:"Nebula (dark)","abyss-dark":"Abyss (dark)","aurora-dark":"Aurora (dark)"}),sa=Object.freeze(["studio","studio-dark"]),la=Object.freeze(["atelier","abyss","aurora","nebula","abyss-dark","aurora-dark"]),Yf=`Viewer background must be exactly one of ${ia.map(e=>`"${e}"`).join(", ")}.`;function ca(e){return ia.includes(e)}a(ca,"isViewerBackground");var yt=Object.freeze({atelier:Object.freeze({id:"atelier",family:"atelier",program:"atelier",tone:"light",label:"Atelier (light)",surface:Object.freeze([238,235,230]),defaultTints:Object.freeze([Object.freeze([.55,.52,.48]),Object.freeze([.5,.52,.56]),Object.freeze([.52,.5,.5])])}),nebula:Object.freeze({id:"nebula",family:"atelier",program:"nebula",tone:"dark",label:"Nebula (dark)",surface:Object.freeze([7,8,14]),defaultTints:Object.freeze([Object.freeze([.36,.42,.95]),Object.freeze([.85,.32,.62]),Object.freeze([.2,.75,.8])])}),abyss:Object.freeze({id:"abyss",family:"abyss",program:"abyss",tone:"light",label:"Abyss (light)",surface:Object.freeze([214,234,234]),defaultTints:Object.freeze([Object.freeze([.2,.7,.75]),Object.freeze([.3,.55,.85]),Object.freeze([.55,.8,.6])])}),"abyss-dark":Object.freeze({id:"abyss-dark",family:"abyss",program:"abyss",tone:"dark",label:"Abyss (dark)",surface:Object.freeze([3,14,21]),defaultTints:Object.freeze([Object.freeze([.15,.85,.85]),Object.freeze([.25,.55,1]),Object.freeze([.45,1,.7])])}),aurora:Object.freeze({id:"aurora",family:"aurora",program:"aurora",tone:"light",label:"Aurora (light)",surface:Object.freeze([236,234,236]),defaultTints:Object.freeze([Object.freeze([1,.72,.55]),Object.freeze([.62,.72,.95]),Object.freeze([.95,.65,.75])])}),"aurora-dark":Object.freeze({id:"aurora-dark",family:"aurora",program:"aurora",tone:"dark",label:"Aurora (dark)",surface:Object.freeze([6,10,22]),defaultTints:Object.freeze([Object.freeze([.25,1,.6]),Object.freeze([.65,.35,1]),Object.freeze([.2,.8,.95])])})}),qf=Object.freeze(Object.keys(yt));function Kt(e){return typeof e=="string"&&Object.prototype.hasOwnProperty.call(yt,e)}a(Kt,"isBackdropLook");function ua(e){let t=yt[e].surface;return[t[0]/255,t[1]/255,t[2]/255]}a(ua,"backdropLookSurface01");function xr(e){return e<=.04045?e/12.92:((e+.055)/1.055)**2.4}a(xr,"srgbToLinear");function fa(e){return .2126*e[0]+.7152*e[1]+.0722*e[2]}a(fa,"linearLuminance");function wr(e,t,o=[0,0,0]){let r=[xr(e[0]),xr(e[1]),xr(e[2])],i=Math.max(fa(r),1e-4);for(let l=0;l<3;l++){let s=r[l]/i;o[l]=1+(s-1)*t}let n=Math.max(fa(o),1e-4);for(let l=0;l<3;l++)o[l]=Math.max(0,o[l]/n);return o}a(wr,"shapeBackdropTint");function da(e,t,o=3,r=65536){let i=Math.floor(e.length/4),n=new Float32Array(32768),l=new Float32Array(32768*3),s=Math.max(1,Math.floor(i/r)),f=0;for(let p=0;p<i;p+=s){if(t!==null&&t[p]===0)continue;let g=e[p*4],u=e[p*4+1],b=e[p*4+2],x=Math.max(g,u,b),h=Math.min(g,u,b),E=.15+(x-h)/255,_=g>>3<<10|u>>3<<5|b>>3;n[_]+=E,l[_*3]+=g*E,l[_*3+1]+=u*E,l[_*3+2]+=b*E,f+=1}let c=[],d=[];for(let p=0;p<o;p++){let g=-1,u=0;for(let _=0;_<32768;_++)n[_]>u&&(u=n[_],g=_);if(g<0)break;let b=n[g];c.push([l[g*3]/b/255,l[g*3+1]/b/255,l[g*3+2]/b/255]),d.push(b);let x=g>>10,h=g>>5&31,m=g&31,E=5;for(let _=Math.max(0,x-E);_<=Math.min(31,x+E);_++)for(let A=Math.max(0,h-E);A<=Math.min(31,h+E);A++)for(let w=Math.max(0,m-E);w<=Math.min(31,m+E);w++)n[_<<10|A<<5|w]=0}return{colors:c,weights:d,sampled:f}}a(da,"extractDominantColors");var so=512,Lt=.04,Wt=Object.freeze((()=>{let e=[-.42,1,.38],t=Math.hypot(e[0],e[1],e[2]);return e.map(o=>o/t)})()),lo=.32;var Ts="background-select",ha=2,pa=Object.freeze({grid:Object.freeze({kind:"grid",mode:"grid",opacity:.85,spacing:.2,lineWidth:.01,size:ha,lineColor:Object.freeze([.56,.56,.57]),surfaceColor:Object.freeze([.965,.965,.97]),axisColors:Object.freeze({x:Object.freeze([.48,.46,.46]),y:Object.freeze([.46,.48,.46]),z:Object.freeze([.46,.46,.48])})}),"grid-dark":Object.freeze({kind:"grid",mode:"grid-dark",opacity:.75,spacing:.2,lineWidth:.008,size:ha,lineColor:Object.freeze([.38,.38,.42]),surfaceColor:Object.freeze([.08,.09,.1]),axisColors:Object.freeze({x:Object.freeze([.62,.58,.58]),y:Object.freeze([.58,.62,.58]),z:Object.freeze([.58,.58,.62])})}),...Object.fromEntries(sa.map(e=>[e,Object.freeze({kind:"studio",mode:e,palette:yr[e],surfaceColor:Object.freeze(io(yr[e].surface))})])),...Object.fromEntries(la.map(e=>[e,Object.freeze({kind:"look",mode:e,surfaceColor:Object.freeze(ua(e))})]))});function ma(e){if(e===null||typeof e!="object"||typeof e.getElementById!="function")return null;let t=e.getElementById(Ts);return t===null||typeof t!="object"||typeof t.value!="string"?null:ca(t.value)?t.value:null}a(ma,"readActiveViewerBackground");function Ss(e){return e===null?null:pa[e]??null}a(Ss,"readReferenceGridAppearance");function ru(e){return Ss(ma(e))}a(ru,"readActiveReferenceGridAppearance");function ya(e,t){if(e===null)return null;if(!Object.values(pa).includes(e))throw new TypeError(`${t} must be null or a published viewer reference-layer appearance.`);return e}a(ya,"assertReferenceGridAppearance");function nu(e){return ma(e)!==null?[]:[{title:"Active viewer background unavailable",detail:"The background control could not be read, so whether the viewer is drawing a reference layer — and which one, in which theme — cannot be confirmed. Reload the page and export again."}]}a(nu,"buildViewerBackgroundFidelityWarnings");var $s=new Set(["png","svg"]),ks=new Set(["full-vector","optimized-vector","hybrid"]),Rs=new Set(["right","bottom"]),Os=new Set(["viewer","white","transparent","custom"]),Fs=new Set(un),Er=Object.freeze(["axisLabelFontSizePx","background","backgroundColor","centroidLabelFontSizePx","crop","depthSort3d","emphasizeSelection","exportAllViews","fontFamily","fontSizePx","height","includeAxes","includeLegend","legendFontSizePx","legendPosition","optimizedTargetCount","referenceGrid","selectionMutedOpacity","showOrientation","signal","strategy","tickFontSizePx","title","titleFontSizePx","width","xLabel","yLabel"]),zs=Object.freeze([...Er,"dpi","format"].sort()),Cs=Object.freeze([...Er,"jobs"].sort()),Ps=Object.freeze(["dpi","format"]),Ls=Object.freeze(["dpi","format","gridColumns","height","meta","options","selection","title","views","width"]),ga=Object.freeze(Er.filter(e=>e!=="exportAllViews"&&e!=="signal").sort()),Is=Object.freeze(["cameraState","data","id","label","name","renderState","scientificState"]),Ns=Object.freeze(["centroidColors","centroidFlags","centroidLabelTexts","centroidPositions","colors","paga","pointCount","positions","transparency","vectorField"]),Ds=Object.freeze(["colormapId","label","maxMagnitude","unitsPerRender","vectors"]),Bs=Object.freeze(["labels","points"]),Gs=Object.freeze(["highlightArray","pageName","totalCount","visibleCount"]),js=Object.freeze(["datasetGeneration","dimensionLevel","drawOrder","fieldKey","fieldKind","filters","geometryGeneration","legendModel","lodMembership","lodSizeMultiplier","normTransform","pointLayers"]),Us=Object.freeze(["fieldKey","fieldKind","filters","id","label","name","paga","vectorField"]),Ks=Object.freeze(["center","scale"]),Ws=Object.freeze(["antialias","backdrop","bgColor","cameraDistance","cameraPosition","far","fogColor","fogDensity","fogFar","fogNear","fov","lightDir","lightingStrength","modelMatrix","mvpMatrix","near","pointSize","pointSizeMax","projectionMatrix","shaderQuality","sizeAttenuation","viewMatrix","viewportHeight","viewportWidth"]),Xs=Object.freeze(["centerY","extentX","extentY","extentZ","flat","floorY","glowCenterX","look","pixelRatio","planarity","stageX","stageZ"]),Hs=Object.freeze(["ambient","id","shadow","time","tints"]),Ys=Object.freeze(["packed","size","window"]);function Vs(e,t){if(e!==null){if(Ve(e,Hs,t),!Kt(e.id))throw new TypeError(`${t}.id must name a background look.`);if(!Array.isArray(e.tints)||e.tints.length!==3)throw new TypeError(`${t}.tints must be three colors.`);if(e.tints.forEach((o,r)=>{if(!Array.isArray(o)||o.length!==3)throw new TypeError(`${t}.tints[${r}] must be an RGB triple.`);o.forEach((i,n)=>ot(i,`${t}.tints[${r}][${n}]`,0))}),ot(e.time,`${t}.time`,0),e.ambient!==0&&e.ambient!==1)throw new TypeError(`${t}.ambient must be exactly 0 or 1.`);if(e.shadow!==null){if(Ve(e.shadow,Ys,`${t}.shadow`),!Number.isSafeInteger(e.shadow.size)||e.shadow.size<=0)throw new TypeError(`${t}.shadow.size must be a positive integer.`);if(!(e.shadow.packed instanceof Uint16Array)||e.shadow.packed.length!==e.shadow.size*e.shadow.size*2)throw new TypeError(`${t}.shadow.packed must be the size² × 2 half-float map.`);if(!Array.isArray(e.shadow.window)||e.shadow.window.length!==3)throw new TypeError(`${t}.shadow.window must be [center u, center v, half size].`);e.shadow.window.forEach((o,r)=>ot(o,`${t}.shadow.window[${r}]`))}}}a(Vs,"assertBackdropLook");function Tt(e,t,{allowEmpty:o=!0}={}){if(typeof e!="string"||!o&&e.trim().length===0)throw new TypeError(`${t} must be ${o?"a string":"a non-empty string"}.`)}a(Tt,"assertString");function Mt(e,t){if(typeof e!="boolean")throw new TypeError(`${t} must be an exact boolean.`)}a(Mt,"assertBoolean");function ba(e){return e===null?!1:no(e,"Figure export signal").aborted}a(ba,"isFigureExportSignalAborted");function Zs(e){if(e!==null&&no(e,"Figure export signal").aborted)throw or(e)}a(Zs,"throwIfFigureExportAborted");function gu(e,t){return e===null?Promise.resolve(t):(no(e,"Figure export signal"),Zs(e),new Promise((o,r)=>{let i=!1,n=a(()=>{},"stopListening"),l=a((f,c)=>{i||(i=!0,n(),f(c))},"settle"),s=a(()=>l(r,or(e)),"settleAborted");n=pn(e,s),Promise.resolve(t).then(f=>{ba(e)?s():l(o,f)},f=>{ba(e)?s():l(r,f)})}))}a(gu,"awaitFigureExportAbortable");function qe(e,t,o,r=1/0){if(!Number.isSafeInteger(e)||e<o||e>r)throw new RangeError(`${t} must be a safe integer from ${o} through ${r}.`)}a(qe,"assertInteger");function ot(e,t,o=-1/0,r=1/0){if(typeof e!="number"||!Number.isFinite(e)||e<o||e>r)throw new RangeError(`${t} must be a finite number from ${o} through ${r}.`)}a(ot,"assertFiniteNumber");function No(e,t){if(!$s.has(e))throw new TypeError(`${t} must be exactly "svg" or "png".`)}a(No,"assertFormat");function xa(e,t){qe(e.width,`${t}.width`,10),e.height!==null&&qe(e.height,`${t}.height`,10)}a(xa,"assertFigureSize");function wa(e,t){if(xa(e,t),Mt(e.exportAllViews,`${t}.exportAllViews`),Tt(e.title,`${t}.title`),Mt(e.includeAxes,`${t}.includeAxes`),Mt(e.includeLegend,`${t}.includeLegend`),!Rs.has(e.legendPosition))throw new TypeError(`${t}.legendPosition must be "right" or "bottom".`);if(Tt(e.xLabel,`${t}.xLabel`),Tt(e.yLabel,`${t}.yLabel`),!Os.has(e.background))throw new TypeError(`${t}.background is not a current export background.`);if(typeof e.backgroundColor!="string"||!mn(e.backgroundColor))throw new TypeError(`${t}.backgroundColor must be an exact #RRGGBB color.`);Tt(e.fontFamily,`${t}.fontFamily`,{allowEmpty:!1});for(let o of["fontSizePx","legendFontSizePx","tickFontSizePx","axisLabelFontSizePx","titleFontSizePx","centroidLabelFontSizePx"])ot(e[o],`${t}.${o}`,Number.MIN_VALUE);return gn(e.crop),ya(e.referenceGrid,`${t}.referenceGrid`),Mt(e.showOrientation,`${t}.showOrientation`),Mt(e.depthSort3d,`${t}.depthSort3d`),Mt(e.emphasizeSelection,`${t}.emphasizeSelection`),ot(e.selectionMutedOpacity,`${t}.selectionMutedOpacity`,0,1),e}a(wa,"assertBaseRequestValues");function va(e,t,o){return Ve(e,t,o),no(e.signal,`${o}.signal`),wa(e,o)}a(va,"assertBaseRequest");function _r(e,t,o){if(!t){if(e.strategy!==null)throw new TypeError(`${o}.strategy must be null for PNG-only export.`);if(e.optimizedTargetCount!==null)throw new TypeError(`${o}.optimizedTargetCount must be null for PNG-only export.`);return}if(!ks.has(e.strategy))throw new TypeError(`${o}.strategy must be one explicit current SVG export strategy.`);if(e.strategy==="optimized-vector"){qe(e.optimizedTargetCount,`${o}.optimizedTargetCount`,1e3,5e6);return}if(e.optimizedTargetCount!==null)throw new TypeError(`${o}.optimizedTargetCount must be null unless strategy is "optimized-vector".`)}a(_r,"assertStrategyContract");function qs(e,t){if(Ve(e,Ps,t),No(e.format,`${t}.format`),e.format==="png")qe(e.dpi,`${t}.dpi`,72);else if(e.dpi!==null)throw new TypeError(`${t}.dpi must be null for SVG export.`)}a(qs,"assertJob");function xu(e){if(va(e,zs,"Figure export request"),No(e.format,"Figure export request.format"),e.format==="png")qe(e.dpi,"Figure export request.dpi",72);else if(e.dpi!==null)throw new TypeError("Figure export request.dpi must be null for SVG export.");return _r(e,e.format==="svg","Figure export request"),e}a(xu,"assertFigureExportSingleRequest");function wu(e){if(va(e,Cs,"Figure export batch request"),!Array.isArray(e.jobs)||e.jobs.length===0)throw new TypeError("Figure export batch request.jobs must be a non-empty array.");let t=new Set;return e.jobs.forEach((o,r)=>{qs(o,`Figure export batch request.jobs[${r}]`);let i=o.format==="png"?`png:${o.dpi}`:"svg";if(t.has(i))throw new Error(`Duplicate figure export job "${i}".`);t.add(i)}),_r(e,e.jobs.some(o=>o.format==="svg"),"Figure export batch request"),e}a(wu,"assertFigureExportBatchRequest");function Js(e,t="Figure export view id"){return Tt(e,t,{allowEmpty:!1}),e}a(Js,"assertFigureExportViewId");function vr(e,t,o,{checkValues:r=!0}={}){if(!(e instanceof Float32Array)||e.length!==t)throw new TypeError(`${o} must be a Float32Array of length ${t}.`);if(r){for(let i of e)if(!Number.isFinite(i))throw new TypeError(`${o} must contain only finite numbers.`)}}a(vr,"assertFloat32Array");function Io(e,t,o){if(!(e instanceof Uint8Array)||e.length!==t)throw new TypeError(`${o} must be a Uint8Array of length ${t}.`)}a(Io,"assertUint8Array");function Ar(e,t,o=new Set){if(!(e===null||typeof e=="string"||typeof e=="boolean")){if(typeof e=="number"){ot(e,t);return}if(typeof e!="object"||o.has(e))throw new TypeError(`${t} must contain only acyclic, owned legend data.`);if(!(e instanceof Uint8Array)){if(o.add(e),Array.isArray(e)){let r=Reflect.ownKeys(e);if(r.length!==e.length+1||!r.includes("length"))throw new TypeError(`${t} must be one dense array without custom properties.`);for(let i=0;i<e.length;i++){if(!Object.hasOwn(e,i))throw new TypeError(`${t} must not contain sparse entries.`);Ar(e[i],`${t}[${i}]`,o)}o.delete(e);return}Mo(e,t);for(let r of Reflect.ownKeys(e)){let i=Object.getOwnPropertyDescriptor(e,r);if(typeof r!="string"||i===void 0||i.enumerable!==!0||!Object.hasOwn(i,"value"))throw new TypeError(`${t} must contain only enumerable string data properties.`);Ar(i.value,`${t}.${r}`,o)}o.delete(e)}}}a(Ar,"assertOwnedLegendValue");function Qs(e,t){if(Ve(e,Xs,t),typeof e.flat!="boolean")throw new TypeError(`${t}.flat must be an exact boolean.`);for(let o of["centerY","floorY","stageX","stageZ"])ot(e[o],`${t}.${o}`);for(let o of["extentX","extentY","extentZ"])ot(e[o],`${t}.${o}`,0);if(ot(e.glowCenterX,`${t}.glowCenterX`,-1,1),ot(e.pixelRatio,`${t}.pixelRatio`,Number.MIN_VALUE),e.planarity!==0&&e.planarity!==1)throw new TypeError(`${t}.planarity must be exactly 0 or 1.`);Vs(e.look,`${t}.look`)}a(Qs,"assertBackdrop");function el(e,t){Ve(e,Ws,t),Qs(e.backdrop,`${t}.backdrop`);for(let o of["mvpMatrix","viewMatrix","modelMatrix","projectionMatrix"])vr(e[o],16,`${t}.${o}`);for(let o of["fogColor","bgColor","lightDir"])vr(e[o],3,`${t}.${o}`);if(!Array.isArray(e.cameraPosition)||e.cameraPosition.length!==3)throw new TypeError(`${t}.cameraPosition must be a three-number array.`);if(e.cameraPosition.forEach((o,r)=>{ot(o,`${t}.cameraPosition[${r}]`)}),!(e.pointSizeMax>0)||!Number.isFinite(e.pointSizeMax))throw new RangeError(`${t}.pointSizeMax must be a finite positive number.`);for(let o of["pointSize","sizeAttenuation","fov","near","far","lightingStrength","fogDensity","fogNear","fogFar","cameraDistance"])ot(e[o],`${t}.${o}`);if(qe(e.viewportWidth,`${t}.viewportWidth`,1),qe(e.viewportHeight,`${t}.viewportHeight`,1),typeof e.antialias!="boolean")throw new TypeError(`${t}.antialias must be an exact boolean.`);if(!Fs.has(e.shaderQuality))throw new TypeError(`${t}.shaderQuality is not a current shader quality.`);if(e.fogNear<0||e.fogFar<e.fogNear)throw new RangeError(`${t} fog range must satisfy 0 <= fogNear <= fogFar.`)}a(el,"assertRenderState");function tl(e,t,o){Ve(e,Ns,o),qe(e.pointCount,`${o}.pointCount`,0),qe(t,`${o} dimensionLevel`,1,3),vr(e.positions,e.pointCount*t,`${o}.positions`,{checkValues:!1}),Io(e.colors,e.pointCount*4,`${o}.colors`),Io(e.transparency,e.pointCount,`${o}.transparency`),Ve(e.centroidFlags,Bs,`${o}.centroidFlags`),Mt(e.centroidFlags.points,`${o}.centroidFlags.points`),Mt(e.centroidFlags.labels,`${o}.centroidFlags.labels`);let r=[e.centroidPositions,e.centroidColors].map(n=>n!==null);if(r[0]!==r[1])throw new TypeError(`${o} centroid positions and colors must both be present or both be null.`);let i=0;if(r[0]){if(!(e.centroidPositions instanceof Float32Array)||e.centroidPositions.length%3!==0)throw new TypeError(`${o}.centroidPositions must contain xyz triplets.`);i=e.centroidPositions.length/3,Io(e.centroidColors,i*4,`${o}.centroidColors`)}if(!Array.isArray(e.centroidLabelTexts)||e.centroidLabelTexts.some(n=>typeof n!="string"))throw new TypeError(`${o}.centroidLabelTexts must be an array of strings.`);if(e.centroidFlags.labels&&e.centroidLabelTexts.length!==i)throw new Error(`${o}.centroidLabelTexts must match the published centroid count when labels are enabled.`);if(e.vectorField!==null){let n=e.vectorField;if(Ve(n,Ds,`${o}.vectorField`),typeof n.label!="string"||n.label.length===0||typeof n.colormapId!="string"||n.colormapId.length===0)throw new TypeError(`${o}.vectorField must name its field and color scheme.`);if(!(n.vectors instanceof Float32Array)||n.vectors.length!==e.pointCount*t)throw new TypeError(`${o}.vectorField.vectors must hold one vector per point.`);for(let l of["maxMagnitude","unitsPerRender"])if(!Number.isFinite(n[l])||n[l]<0||l==="unitsPerRender"&&n[l]===0)throw new RangeError(`${o}.vectorField.${l} must be a finite ${l==="unitsPerRender"?"positive":"non-negative"} number.`)}Zn(e.paga,t,`${o}.paga`)}a(tl,"assertViewData");function ol(e,t,o){if(Ve(e,Gs,o),qe(e.totalCount,`${o}.totalCount`,0,t),qe(e.visibleCount,`${o}.visibleCount`,0,e.totalCount),e.totalCount===0){if(e.highlightArray!==null)throw new TypeError(`${o}.highlightArray must be null when no cells are highlighted.`);if(e.pageName!==null)throw new TypeError(`${o}.pageName must be null when no cells are highlighted.`);return}if(typeof e.pageName!="string")throw new TypeError(`${o}.pageName must be the highlight page's name when cells are highlighted.`);Io(e.highlightArray,t,`${o}.highlightArray`)}a(ol,"assertSelectionSnapshot");function rl(e,t,o){if(Ve(e,js,o),qe(e.datasetGeneration,`${o}.datasetGeneration`,0),qe(e.dimensionLevel,`${o}.dimensionLevel`,1,3),qe(e.geometryGeneration,`${o}.geometryGeneration`,1),e.fieldKey!==null&&typeof e.fieldKey!="string")throw new TypeError(`${o}.fieldKey must be a string or null.`);if(e.fieldKind!==null&&typeof e.fieldKind!="string")throw new TypeError(`${o}.fieldKind must be a string or null.`);if(e.fieldKey===null!=(e.fieldKind===null))throw new TypeError(`${o} field key and kind describe one field and must be published together.`);if(!Array.isArray(e.filters)||e.filters.some(r=>typeof r!="string"))throw new TypeError(`${o}.filters must be an array of strings.`);if(e.legendModel!==null&&(Mo(e.legendModel,`${o}.legendModel`),Ar(e.legendModel,`${o}.legendModel`)),An(e.lodMembership,{pointCount:t.pointCount,dimensionLevel:e.dimensionLevel,label:`${o}.lodMembership`}),En(e.drawOrder,{pointCount:t.pointCount,label:`${o}.drawOrder`}),ot(e.lodSizeMultiplier,`${o}.lodSizeMultiplier`,Number.MIN_VALUE),e.pointLayers===null||typeof e.pointLayers!="object"||!(Number.isFinite(e.pointLayers.readScale)&&e.pointLayers.readScale>=1)||typeof e.pointLayers.readEveryLevel!="boolean")throw new TypeError(`${o}.pointLayers must be {readScale >= 1, readEveryLevel}.`);if(Ve(e.normTransform,Ks,`${o}.normTransform`),!Array.isArray(e.normTransform.center)||e.normTransform.center.length!==3)throw new TypeError(`${o}.normTransform.center must be a three-number array.`);e.normTransform.center.forEach((r,i)=>{ot(r,`${o}.normTransform.center[${i}]`)}),ot(e.normTransform.scale,`${o}.normTransform.scale`,Number.MIN_VALUE)}a(rl,"assertScientificState");function nl(e,t){if(e===null||typeof e!="object")return!1;let o=Object.keys(t);return Object.keys(e).length===o.length&&o.every(r=>e[r]===t[r])}a(nl,"samePagaRecord");function al(e,t){if(Mo(e,"Figure export payload.meta"),!Array.isArray(e.views)||e.views.length!==t.length)throw new TypeError("Figure export payload.meta.views must publish one record per exported view.");e.views.forEach((o,r)=>{let i=`Figure export payload.meta.views[${r}]`;Ve(o,Us,i);let n=t[r];if(o.id!==n.id||o.label!==n.label||o.name!==n.name)throw new Error(`${i} must describe the exported view "${n.id}".`);let l=n.scientificState;if(o.fieldKey!==l.fieldKey||o.fieldKind!==l.fieldKind)throw new Error(`${i} must name the field its view was colored by.`);if(o.vectorField!==(n.data.vectorField===null?null:n.data.vectorField.label))throw new Error(`${i} must name the vector field its view draws.`);let s=n.data.paga===null?null:qn(n.data.paga);if(s===null?o.paga!==null:!nl(o.paga,s))throw new Error(`${i} must describe the PAGA graph its view draws.`);if(!Array.isArray(o.filters)||o.filters.length!==l.filters.length||o.filters.some((f,c)=>f!==l.filters[c]))throw new Error(`${i} must publish exactly its view's filters.`)})}a(al,"assertMetaProvenance");function il(e,t){Ve(e,ga,t);let o={...e,exportAllViews:!1};wa(o,t)}a(il,"assertPayloadOptions");function vu(e){if(Ve(e,Ls,"Figure export payload"),No(e.format,"Figure export payload.format"),xa(e,"Figure export payload"),qe(e.gridColumns,"Figure export payload.gridColumns",1),e.format==="png")qe(e.dpi,"Figure export payload.dpi",72);else if(e.dpi!==null)throw new TypeError("Figure export payload.dpi must be null for SVG export.");if(Tt(e.title,"Figure export payload.title"),il(e.options,"Figure export payload.options"),_r(e.options,e.format==="svg","Figure export payload.options"),!Array.isArray(e.views)||e.views.length===0)throw new TypeError("Figure export payload.views must be a non-empty array.");let t=e.views[0]?.data?.pointCount;qe(t,"Figure export payload point count",0),ol(e.selection,t,"Figure export payload.selection");let o=new Set;return e.views.forEach((r,i)=>{let n=`Figure export payload.views[${i}]`;if(Ve(r,Is,n),Js(r.id,`${n}.id`),Tt(r.label,`${n}.label`,{allowEmpty:!1}),r.name!==null&&Tt(r.name,`${n}.name`,{allowEmpty:!1}),o.has(r.id))throw new Error(`Figure export payload contains duplicate view "${r.id}".`);if(o.add(r.id),tl(r.data,r.scientificState?.dimensionLevel,`${n}.data`),r.data.pointCount!==t)throw new RangeError(`${n}.data.pointCount must match every exported view.`);el(r.renderState,`${n}.renderState`),ut(r.cameraState,`${n}.cameraState`),rl(r.scientificState,r.data,`${n}.scientificState`)}),al(e.meta,e.views),e}a(vu,"assertFigureExportPayload");function Au(e,t){No(t,"Figure export payload format");let o={};for(let r of ga)o[r]=e[r];return t==="png"&&(o.strategy=null,o.optimizedTargetCount=null),Object.freeze(o)}a(Au,"createFigureExportPayloadOptions");var Mr=Object.freeze([.2126,.7152,.0722]),sl=.5,St=Object.freeze({scheme:"light",text:"#111111",mutedText:"#6b7280",frame:"#e5e7eb",surface:"#ffffff",surfaceInk:"#111111",halo:"#ffffff"}),ll=Object.freeze({scheme:"dark",text:"#f3f4f6",mutedText:"#9ca3af",frame:"#374151",surface:"#111827",surfaceInk:"#f3f4f6",halo:"#111827"});function Tu({background:e,backgroundColor:t}){if(e==="transparent")return St;let o=At(t);if(o===null)throw new TypeError("Figure ink requires an exact #RRGGBB background color.");return o[0]*Mr[0]+o[1]*Mr[1]+o[2]*Mr[2]>=sl?St:ll}a(Tu,"resolveFigureInk");function Aa(e,t){let o=[[e,t]];for(;o.length>0;){let[r,i]=o.pop();if(r===i)continue;if(r===null||i===null||typeof r!="object"||typeof i!="object")return!1;let n=r instanceof Uint8Array;if(n!==i instanceof Uint8Array)return!1;if(n){if(r.length!==i.length)return!1;for(let c=0;c<r.length;c++)if(r[c]!==i[c])return!1;continue}let l=Array.isArray(r);if(l!==Array.isArray(i))return!1;if(l){if(r.length!==i.length)return!1;for(let c=0;c<r.length;c++)o.push([r[c],i[c]]);continue}let s=Object.keys(r),f=Object.keys(i);if(s.length!==f.length)return!1;for(let c of s){if(!Object.prototype.hasOwnProperty.call(i,c))return!1;o.push([r[c],i[c]])}}return!0}a(Aa,"areLegendModelsSemanticallyEqual");var cl=" (hidden)",Tr=4;function fl(e,t,o){let r=[],i="";for(let n of e.split(" ")){let l=i===""?n:`${i} ${n}`;i!==""&&o(l)>t?(r.push(i),i=n):i=l}return i!==""&&r.push(i),r}a(fl,"noteLines");var Sr=1.25;function Ea(e){let t=Array.isArray(e)?e:[],o=Math.max(1,t.length-1);return t.map((r,i)=>{let n=String(r??"").trim(),l=/^(.*\S)\s+(-?\d+(?:\.\d+)?)%$/.exec(n),s=l===null?i/o:Number(l[2])/100;return{color:l===null?n:l[1],offset:Math.min(1,Math.max(0,s))}}).filter(r=>r.color!=="")}a(Ea,"colorBarStops");function _a(e){let t=(e?.categories||[]).length,o=e?.visible instanceof Uint8Array?e.visible:null,r=Array.isArray(e?.counts?.available)?e.counts.available:null,i=[];for(let n=0;n<t;n++)r!==null&&!(r[n]>0)||i.push({category:n,hidden:o!==null&&o[n]===0});return i}a(_a,"legendEntries");var rt=8,Ae=10,lt=6,Do=.5;function ul(e){return Math.round(e)}a(ul,"columnGapPx");var It=8,Xt=12,$r=6,dl=12,co=.3,hl=.35;function Ht(e,t,o){let r=e+t/2;return{swatchY:r-Ae/2,baseline:r+o*hl}}a(Ht,"entryPlacement");function Nt(e){return Math.max(14,Math.round(e*1.2))}a(Nt,"legendLineHeight");function pl(e,t){return e?bn(String(e),t?.values??null):t?.kind==="continuous"?"Color scale":"Legend"}a(pl,"legendTitle");var ml=4;function Ma(e){return`rgb(${Ct(e).sample(.6).map(t=>Math.round(Math.max(0,Math.min(1,t))*255)).join(",")})`}a(Ma,"vectorKeyArrowCss");function Ta(e){let t=Ct(e);return[0,.25,.5,.75,1].map(o=>({offset:o,color:`rgb(${t.sample(o).map(r=>Math.round(Math.max(0,Math.min(1,r))*255)).join(",")})`}))}a(Ta,"vectorKeyRampStops");function $t({model:e,fieldKey:t,fontPx:o,measureText:r,placement:i,extentPx:n,minWidth:l=0,highlight:s=null,vectorKey:f=null,pagaKey:c=null}){if(i!=="beside"&&i!=="below")throw new TypeError("A legend is planned beside or below its plot.");if(e==null&&s===null&&f===null&&c===null)throw new TypeError("A legend lists a model, the highlighted cells, a vector field's key, a PAGA graph's key, or several.");let d=Math.max(1,Number(n)||1),p=pl(t,e),g=r(p,o,600),u=rt+o+It,b=Math.max(l,i==="below"?d:0),x=s===null?0:Ae+lt+r(s.label,o),h=s===null?0:It+Nt(o),m=a(B=>s===null?null:{label:s.label,color:s.color,top:B+It},"highlightAt"),E=ml*o,_=f===null?0:Math.max(Ae*2+lt+r(f.label,o),E+lt+r(f.speed,o)),A=f===null?0:It+Nt(o)*2,w=a(B=>f===null?null:{label:f.label,speed:f.speed,colormapId:f.colormapId,top:B+h+It,rampWidth:E},"vectorAt"),F=c===null?0:Ae*2+lt+r(c.label,o),S=c===null?0:It+Nt(o),C=a(B=>c===null?null:{label:c.label,top:B+h+A+It},"pagaAt"),M=h+A+S,k=a(B=>Math.ceil(Math.max(b,rt*2+Math.max(B,x,_,F),rt*2+g)),"boxWidth");if(e?.kind==="category"){let B=e.categories||[],H=_a(e).map(({category:W,hidden:fe})=>({category:W,hidden:fe,label:`${B[W]===void 0?"":To(B[W])}${fe?cl:""}`})),N=H.length,U=0;for(let{label:W}of H){let fe=r(W,o);fe>U&&(U=fe)}let P=Nt(o),z=Math.ceil(Ae+lt+U+ul(o)),L,$;if(i==="beside")L=Math.max(1,Math.floor((d-u-M-rt)/P)),$=Math.ceil(N/L);else{let W=Math.max(1,Math.floor((d-rt*2)/z));L=Math.max(1,Math.ceil(N/W)),$=Math.ceil(N/L)}let G=Math.min(N,L);return{kind:"category",title:p,fontPx:o,listTop:u,entries:H,lineHeight:P,columns:$,rowsPerColumn:L,columnWidth:z,highlight:m(u+G*P),vectorKey:w(u+G*P),pagaKey:C(u+G*P),width:k($*z),height:Math.ceil(u+G*P+M+rt)}}if(e?.kind==="continuous"){let B=e.colorbar?.min??e.stats?.min,H=e.colorbar?.max??e.stats?.max,N=vt(Number(B)),U=vt(Number(H)),P=bl(e,B,H),z=a(Ke=>r(Ke,o),"measure"),L=0;if(P!==null)for(let Ke of P.split(" "))L=Math.max(L,z(Ke));let $=k(Math.max(z(N)+dl+z(U),L)),G=$-rt*2,W=P===null?[]:fl(P,G,z),fe=u+Xt+$r,ye=W.length===0?fe+o:fe+o*2+Tr+(W.length-1)*o*Sr;return{kind:"continuous",title:p,fontPx:o,listTop:u,barWidth:G,minText:N,maxText:U,noteLines:W,highlight:m(ye+o*co),vectorKey:w(ye+o*co),pagaKey:C(ye+o*co),width:$,height:Math.ceil(ye+o*co+M+rt)}}let I=rt+o*(1+co);return{kind:"other",title:p,fontPx:o,listTop:u,highlight:m(I),vectorKey:w(I),pagaKey:C(I),width:k(0),height:Math.ceil(I+M+rt)}}a($t,"planLegend");function Sa(e,t,o){let r=t+rt,{swatchY:i,baseline:n}=Ht(o+e.highlight.top,Nt(e.fontPx),e.fontPx);return{itemX:r,swatchY:i,labelX:r+Ae+lt,baseline:n}}a(Sa,"highlightPlacement");function $a(e,t,o){let r=t+rt,i=Nt(e.fontPx),n=Ht(o+e.vectorKey.top,i,e.fontPx),l=Ht(o+e.vectorKey.top+i,i,e.fontPx),s=n.swatchY+Ae/2,f=r+Ae*2,c=Ae*.45;return{arrow:{x0:r,x1:f,y:s,head:c},labelX:f+lt,labelBaseline:n.baseline,ramp:{x:r,y:l.swatchY,width:e.vectorKey.rampWidth,height:Ae},speedX:r+e.vectorKey.rampWidth+lt,speedBaseline:l.baseline}}a($a,"vectorKeyPlacement");function ka(e,t,o){let r=t+rt,{swatchY:i,baseline:n}=Ht(o+e.pagaKey.top,Nt(e.fontPx),e.fontPx),l=Ae*.3;return{nodes:[r+l,r+Ae*2-l],y:i+Ae/2,radius:l,labelX:r+Ae*2+lt,baseline:n}}a(ka,"pagaKeyPlacement");function Ra(e,t){if(!t||typeof t!="object")throw new TypeError("A figure legend is drawn from its plan (planLegend).");let o=e?.kind==="category"||e?.kind==="continuous"?e.kind:"other";if(t.kind!==o)throw new TypeError(`A ${o} legend cannot be drawn from a ${t.kind} plan.`);if(o==="category"){let r=_a(e);if(t.entries.length!==r.length||t.entries.some((i,n)=>i.category!==r[n].category||i.hidden!==r[n].hidden))throw new TypeError("A category legend plan must list the entries of its model (legendEntries).")}}a(Ra,"assertPlanOfModel");function yl(e){return e?.logEnabled===!0||e?.scale==="log"||e?.colorbar?.scale==="log"}a(yl,"isLogColorScale");function bl(e,t,o){let r=e?.geneSample??null,i=e?.zeroGray?.drawn===!0,n=r!==null?`${wn(r)}. ${xn(i)}`:i?"Gray: 0":null,l=[gl(e,t,o),n].filter(s=>s!==null);return l.length===0?null:l.join(" · ")}a(bl,"buildColorScaleNote");function gl(e,t,o){if(!yl(e))return e?.colorbar?.centered===!0?"Color scale centered at 0":null;let r=Number(t),i=Number(o);return Number.isFinite(r)&&Number.isFinite(i)&&r>0&&i>0?`Log10 color scale (midpoint ${vt(Math.sqrt(r*i))})`:"Log10 color scale"}a(gl,"scaleNote");function Oa(e){let t=null,o=null;for(let r of e){let i=r.scientificState.fieldKey,n=r.scientificState.legendModel;if(i===null||n===null)return null;if(t===null){t=i,o=n;continue}if(t!==i||!Aa(o,n))return null}return t===null||o===null?null:{fieldKey:t,model:o}}a(Oa,"resolveSharedGridLegend");function Bu({legendRect:e,legendPlan:t,model:o,fontFamily:r="Arial, Helvetica, sans-serif",idPrefix:i="legend",backgroundFill:n="#ffffff",ink:l=St}){let s=l.mutedText,f=l.text,c=l.mutedText;if(!e)return{svg:"",defs:""};Ra(o,t);let{x:d,y:p,width:g,height:u}=e,b=rt,x=t.fontPx,h=[],m=[];h.push(`<g font-family="${q(r)}" font-size="${x}" fill="${l.text}">`);let E=n==="transparent"?"none":n;h.push(`<rect x="${d}" y="${p}" width="${g}" height="${u}" fill="${q(E)}" stroke="${l.frame}" stroke-width="1"/>`),h.push(`<text x="${d+b}" y="${p+b+x}" font-weight="600">${q(t.title)}</text>`);let _=p+t.listTop;if(t.kind==="category"){let{entries:A,rowsPerColumn:w,columnWidth:F,lineHeight:S}=t,C=o.colors;for(let M=0;M<A.length;M++){let k=Math.floor(M/w),I=M%w,B=d+b+k*F,{swatchY:H,baseline:N}=Ht(_+I*S,S,x),U=B+Ae+lt,{category:P,hidden:z,label:L}=A[M];z?h.push(`<rect x="${B}" y="${H}" width="${Ae}" height="${Ae}" fill="none" stroke="${s}" stroke-width="1"/>`):h.push(`<rect x="${B}" y="${H}" width="${Ae}" height="${Ae}" fill="${rr(C,P)}" stroke="${f}" stroke-width="${Do}"/>`),h.push(`<text x="${U}" y="${N}" fill="${z?s:f}">${q(L)}</text>`)}}else if(t.kind==="continuous"){let A=`${i}_grad`,w=Ea(o.colorStops);m.push(`<linearGradient id="${A}" x1="0" x2="1" y1="0" y2="0">`);for(let M of w)m.push(`<stop offset="${+(M.offset*100).toFixed(3)}%" stop-color="${M.color}"/>`);m.push("</linearGradient>");let F=t.barWidth;h.push(`<rect x="${d+b}" y="${_}" width="${F}" height="${Xt}" fill="url(#${A})" stroke="${l.text}" stroke-width="0.5"/>`);let S=_+Xt+$r;h.push(`<text x="${d+b}" y="${S+x}" fill="${c}">${q(t.minText)}</text>`),h.push(`<text x="${d+b+F}" y="${S+x}" text-anchor="end" fill="${c}">${q(t.maxText)}</text>`);let C=S+x*2+Tr;t.noteLines.forEach((M,k)=>{h.push(`<text x="${d+b}" y="${C+k*x*Sr}" fill="${c}">${q(M)}</text>`)})}if(t.highlight!==null){let{itemX:A,swatchY:w,labelX:F,baseline:S}=Sa(t,d,p);h.push(`<rect x="${A}" y="${w}" width="${Ae}" height="${Ae}" fill="${q(t.highlight.color)}" stroke="${f}" stroke-width="${Do}"/>`),h.push(`<text x="${F}" y="${S}" fill="${f}">${q(t.highlight.label)}</text>`)}if(t.vectorKey){let A=$a(t,d,p),w=Ma(t.vectorKey.colormapId),F=`${i}-vector-ramp`;m.push(`<linearGradient id="${q(F)}">${Ta(t.vectorKey.colormapId).map(I=>`<stop offset="${I.offset}" stop-color="${I.color}"/>`).join("")}</linearGradient>`);let{x0:S,x1:C,y:M,head:k}=A.arrow;h.push(`<path d="M${S} ${M}L${C-k} ${M}" stroke="${w}" stroke-width="${Math.max(1,x*.12)}"/>`),h.push(`<polygon points="${C} ${M} ${C-k} ${M-k*.6} ${C-k} ${M+k*.6}" fill="${w}"/>`),h.push(`<text x="${A.labelX}" y="${A.labelBaseline}" fill="${f}">${q(t.vectorKey.label)}</text>`),h.push(`<rect x="${A.ramp.x}" y="${A.ramp.y}" width="${A.ramp.width}" height="${A.ramp.height}" fill="url(#${q(F)})"/>`),h.push(`<text x="${A.speedX}" y="${A.speedBaseline}" fill="${f}">${q(t.vectorKey.speed)}</text>`)}if(t.pagaKey){let A=ka(t,d,p),[w,F]=A.nodes;h.push(`<path d="M${w} ${A.y}L${F} ${A.y}" stroke="${f}" stroke-width="${Math.max(1,x*.1)}"/>`);for(let S of A.nodes)h.push(`<circle cx="${S}" cy="${A.y}" r="${A.radius}" fill="${f}"/>`);h.push(`<text x="${A.labelX}" y="${A.baseline}" fill="${f}">${q(t.pagaKey.label)}</text>`)}return h.push("</g>"),{svg:h.join(""),defs:m.length?`<defs>${m.join("")}</defs>`:""}}a(Bu,"renderSvgLegend");function Gu({ctx:e,legendRect:t,legendPlan:o,model:r,fontFamily:i="Arial, Helvetica, sans-serif",backgroundFill:n="#ffffff",ink:l=St}){let s=l.mutedText,f=l.text,c=l.mutedText;if(!e||!t)return;Ra(r,o);let{x:d,y:p,width:g,height:u}=t,b=rt,x=o.fontPx;e.save(),n!=="transparent"&&(e.fillStyle=n,e.fillRect(d,p,g,u)),e.strokeStyle=l.frame,e.lineWidth=1,e.strokeRect(d,p,g,u),e.fillStyle=l.text,e.font=`600 ${x}px ${i}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(o.title,d+b,p+b+x);let h=p+o.listTop;if(e.font=`${x}px ${i}`,o.kind==="category"){let{entries:m,rowsPerColumn:E,columnWidth:_,lineHeight:A}=o,w=r.colors;for(let F=0;F<m.length;F++){let S=Math.floor(F/E),C=F%E,M=d+b+S*_,{swatchY:k,baseline:I}=Ht(h+C*A,A,x),B=M+Ae+lt,{category:H,hidden:N,label:U}=m[F];N?(e.strokeStyle=s,e.lineWidth=1,e.strokeRect(M,k,Ae,Ae)):(e.fillStyle=rr(w,H),e.fillRect(M,k,Ae,Ae),e.strokeStyle=f,e.lineWidth=Do,e.strokeRect(M,k,Ae,Ae)),e.fillStyle=N?s:f,e.fillText(U,B,I)}}else if(o.kind==="continuous"){let m=o.barWidth,E=e.createLinearGradient(d+b,0,d+b+m,0);for(let A of Ea(r.colorStops))E.addColorStop(A.offset,A.color);e.fillStyle=E,e.fillRect(d+b,h,m,Xt),e.strokeStyle=l.text,e.lineWidth=.5,e.strokeRect(d+b,h,m,Xt);let _=h+Xt+$r;e.fillStyle=c,e.textAlign="left",e.fillText(o.minText,d+b,_+x),e.textAlign="right",e.fillText(o.maxText,d+b+m,_+x),e.textAlign="left",o.noteLines.forEach((A,w)=>{e.fillText(A,d+b,_+x*2+Tr+w*x*Sr)})}if(o.highlight!==null){let{itemX:m,swatchY:E,labelX:_,baseline:A}=Sa(o,d,p);e.fillStyle=o.highlight.color,e.fillRect(m,E,Ae,Ae),e.strokeStyle=f,e.lineWidth=Do,e.strokeRect(m,E,Ae,Ae),e.fillStyle=f,e.textAlign="left",e.fillText(o.highlight.label,_,A)}if(o.vectorKey){let m=$a(o,d,p),E=Ma(o.vectorKey.colormapId),{x0:_,x1:A,y:w,head:F}=m.arrow;e.strokeStyle=E,e.fillStyle=E,e.lineWidth=Math.max(1,x*.12),e.beginPath(),e.moveTo(_,w),e.lineTo(A-F,w),e.stroke(),e.beginPath(),e.moveTo(A,w),e.lineTo(A-F,w-F*.6),e.lineTo(A-F,w+F*.6),e.closePath(),e.fill();let S=e.createLinearGradient(m.ramp.x,0,m.ramp.x+m.ramp.width,0);for(let C of Ta(o.vectorKey.colormapId))S.addColorStop(C.offset,C.color);e.fillStyle=S,e.fillRect(m.ramp.x,m.ramp.y,m.ramp.width,m.ramp.height),e.fillStyle=f,e.textAlign="left",e.fillText(o.vectorKey.label,m.labelX,m.labelBaseline),e.fillText(o.vectorKey.speed,m.speedX,m.speedBaseline)}if(o.pagaKey){let m=ka(o,d,p),[E,_]=m.nodes;e.strokeStyle=f,e.fillStyle=f,e.lineWidth=Math.max(1,x*.1),e.beginPath(),e.moveTo(E,m.y),e.lineTo(_,m.y),e.stroke();for(let A of m.nodes)e.beginPath(),e.arc(A,m.y,m.radius,0,Math.PI*2),e.fill();e.textAlign="left",e.fillText(o.pagaKey.label,m.labelX,m.baseline)}e.restore()}a(Gu,"drawCanvasLegend");function at(e,t){let[o,r,i]=t;return{x:e[0]*o+e[4]*r+e[8]*i+e[12],y:e[1]*o+e[5]*r+e[9]*i+e[13],z:e[2]*o+e[6]*r+e[10]*i+e[14],w:e[3]*o+e[7]*r+e[11]*i+e[15]}}a(at,"toClipSpace");function Bo(e,t){let o=0,r=1,i=[[e.z+e.w,t.z+t.w],[e.w-e.z,t.w-t.z]];for(let[n,l]of i){if(n<0&&l<0)return null;if(n===l)continue;let s=n/(n-l);n<0?s>o&&(o=s):l<0&&s<r&&(r=s)}return r>o?[o,r]:null}a(Bo,"clipSegmentDepthRange");function kt(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(kt,"lerpPoint");function Go({renderState:e,plotRect:t,crop:o=null}){let{source:r,scale:i,viewportToPlot:n}=Et({renderState:e,plotRect:t,crop:o}),l=r.viewportWidth,s=r.viewportHeight,f=a(d=>d.w>1e-9?{x:(d.x/d.w*.5+.5)*l,y:(-d.y/d.w*.5+.5)*s}:null,"clipToViewport"),c=a(d=>{let p=f(d);return p===null?null:n(p.x,p.y)},"toPlot");return{viewportW:l,viewportH:s,srcX0:r.x,srcY0:r.y,srcW:r.width,srcH:r.height,scale:i,viewportToPlot:n,clipToViewport:f,toPlot:c}}a(Go,"createPlotProjection");function jo(e){let t=e[0],o=e[1],r=e[2],i=e[3],n=e[4],l=e[5],s=e[6],f=e[7],c=e[8],d=e[9],p=e[10],g=e[11],u=e[12],b=e[13],x=e[14],h=e[15],m=t*l-o*n,E=t*s-r*n,_=t*f-i*n,A=o*s-r*l,w=o*f-i*l,F=r*f-i*s,S=c*b-d*u,C=c*x-p*u,M=c*h-g*u,k=d*x-p*b,I=d*h-g*b,B=p*h-g*x,H=m*B-E*I+_*k+A*M-w*C+F*S;if(!Number.isFinite(H)||H===0)return null;let N=1/H;return[(l*B-s*I+f*k)*N,(r*I-o*B-i*k)*N,(b*F-x*w+h*A)*N,(p*w-d*F-g*A)*N,(s*M-n*B-f*C)*N,(t*B-r*M+i*C)*N,(x*_-u*F-h*E)*N,(c*F-p*_+g*E)*N,(n*I-l*M+f*S)*N,(o*M-t*I-i*S)*N,(u*w-b*_+h*m)*N,(d*_-c*w-g*m)*N,(l*C-n*k-s*S)*N,(t*k-o*C+r*S)*N,(b*E-u*A-x*m)*N,(c*A-d*E+p*m)*N]}a(jo,"invertMatrix4");function Fa(e,t,o,r){let i=e[0]*t+e[4]*o+e[8]*r+e[12],n=e[1]*t+e[5]*o+e[9]*r+e[13],l=e[2]*t+e[6]*o+e[10]*r+e[14],s=e[3]*t+e[7]*o+e[11]*r+e[15];return Math.abs(s)>1e-12?[i/s,n/s,l/s]:null}a(Fa,"unproject");function xl(e,t,o,r,i){let n=Fa(e,o,r,-1),l=Fa(e,o,r,1);if(n===null||l===null)return null;let s=l[2]-n[2];if(s===0)return null;let f=(i-n[2])/s;if(!Number.isFinite(f))return null;let c=[n[0]+(l[0]-n[0])*f,n[1]+(l[1]-n[1])*f,i];return t[3]*c[0]+t[7]*c[1]+t[11]*c[2]+t[15]>0?c:null}a(xl,"rayOnPlane");function La({dimension:e,navigationMode:t}){return e<=2&&t==="planar"}a(La,"figureViewHasAxes");function Ia(e,t){return e.map(o=>t===!0&&La({dimension:o.scientificState.dimensionLevel,navigationMode:o.cameraState.navigationMode}))}a(Ia,"figurePanelAxes");function Na({renderState:e,crop:t=null,dimension:o,cameraState:r,normTransform:i}){let n=_n({renderState:e,crop:t}),l=ut(r,"Figure axis camera state"),s=2*n.x/n.viewportWidth-1,f=2*(n.x+n.width)/n.viewportWidth-1,c=1-2*n.y/n.viewportHeight,d=1-2*(n.y+n.height)/n.viewportHeight,p=[[s,d],[f,d],[s,c],[f,c]];if(!La({dimension:o,navigationMode:l.navigationMode}))throw new RangeError("Only a 1-D or 2-D view seen planar has axes (figureViewHasAxes).");let g=e.mvpMatrix,u=jo(g);if(u===null)return null;let b=a((_,A)=>{let w=xl(u,g,_,A,0);return w===null?null:$n(w[0],w[1],i)},"toAxes"),x=1/0,h=-1/0,m=1/0,E=-1/0;for(let[_,A]of p){let w=b(_,A);if(w===null||!Number.isFinite(w.x)||!Number.isFinite(w.y))return null;w.x<x&&(x=w.x),w.x>h&&(h=w.x),w.y<m&&(m=w.y),w.y>E&&(E=w.y)}return!(h>x)||!(E>m)?null:{minX:x,maxX:h,minY:m,maxY:E}}a(Na,"computeSourceAxisBounds");function wl({ticks:e,step:t}){let o=0;for(let i of e)o=Math.max(o,Math.abs(i));let r=an(o,t);return e.map(i=>vt(i,r))}a(wl,"tickLabels");var vl=5,Al=.5,El=[1,2,2.5,4,5];function _l(e){let t=Math.floor(nn(e)),o=+`1e${t}`,r=e/o;for(let i of El)if(i>r*(1+1e-9))return i*o;return+`1e${t+1}`}a(_l,"nextNiceStep");function Ml(e,t,o){if(!Number.isFinite(e)||!Number.isFinite(t)||!(t>e))throw new RangeError("Figure axis bounds must be finite with max above min.");if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis step must be a finite positive number.");let r=t-e,i=r*1e-9,n=[];for(let l=Math.ceil((e-i)/o);l*o<=t+i;l++)n.push(+(l*o).toFixed(12));return{labels:wl({ticks:n,step:o}),fractions:n.map(l=>Math.min(1,Math.max(0,(l-e)/r)))}}a(Ml,"axisTicksAtStep");function za({min:e,max:t,lengthPx:o,direction:r,fontPx:i,measureText:n}){if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis length must be a finite positive number.");if(r!=="x"&&r!=="y")throw new TypeError('Figure axis direction must be "x" or "y".');let l=Math.max(4,i*Al),s=a(p=>r==="x"?n(p,i):i,"extentOf"),f=a(p=>{let g=p.labels.map(s);for(let u=1;u<p.fractions.length;u++)if((p.fractions[u]-p.fractions[u-1])*o<(g[u-1]+g[u])/2+l)return!1;return!0},"fits"),c=vn(e,t,vl).step,d=null;for(;;){let p=Ml(e,t,c);if(p.labels.length>=2&&f(p))return p;if(p.labels.length===1&&d===null&&(d=p),c>=t-e)return d??p;c=_l(c)}}a(za,"planAxisTicks");var Ca=6,Yt=5,fo=.8,Dt=.3,Tl=.35,Sl=.3,$l=.4,kl=4;function Pa(e,t){if(!(Number.isFinite(e)&&e>0))throw new RangeError(`Figure axes are drawn with a positive ${t} font size, not ${e}.`);return Math.max(6,Math.round(e))}a(Pa,"axisFontOf");function kr({bounds:e,plotWidth:t,plotHeight:o,xLabel:r="",yLabel:i="",tickFontPx:n,labelFontPx:l=null,measureText:s}){if(!(t>0)||!(o>0)||!Number.isFinite(t)||!Number.isFinite(o))throw new RangeError("Figure axes are planned for a plot of finite positive size.");let f=Pa(n,"tick"),c=l===null?f:Pa(l,"axis label"),d=za({min:e.minX,max:e.maxX,lengthPx:t,direction:"x",fontPx:f,measureText:s}),p=za({min:e.minY,max:e.maxY,lengthPx:o,direction:"y",fontPx:f,measureText:s}),g=String(r??"").trim(),u=String(i??"").trim(),b=Math.max(3,Math.round(f*Sl)),x=Math.max(4,Math.round(c*$l)),h=o+Ca,m=-Ca,E=[{x1:0,y1:h,x2:t,y2:h},{x1:m,y1:0,x2:m,y2:o}],_=[],A=m-Yt,w=t,F=0,S=h+Yt,C=a((P,z,L,$)=>{A=Math.min(A,P),w=Math.max(w,z),F=Math.min(F,L),S=Math.max(S,$)},"reach"),M=m-Yt-b,k=M,I=[];p.fractions.forEach((P,z)=>{let L=o-P*o;E.push({x1:m,y1:L,x2:m-Yt,y2:L});let $=L+Tl*f,G=M-s(p.labels[z],f);k=Math.min(k,G),_.push({text:p.labels[z],x:M,y:$,anchor:"end",fontPx:f,vertical:!1}),I.push({left:G,bottom:$+Dt*f}),C(G,M,$-fo*f,$+Dt*f)});let B=d.labels.map(P=>s(P,f)/2),H=h+Yt+b;d.fractions.forEach((P,z)=>{let L=P*t-B[z];for(let $ of I)L<M&&$.left<P*t+B[z]&&(H=Math.max(H,$.bottom+b))});let N=H+fo*f;if(d.fractions.forEach((P,z)=>{let L=P*t;E.push({x1:L,y1:h,x2:L,y2:h+Yt});let $=B[z];_.push({text:d.labels[z],x:L,y:N,anchor:"middle",fontPx:f,vertical:!1}),C(L-$,L+$,H,N+Dt*f)}),g){let P=N+Dt*f+x+fo*c,z=s(g,c)/2,L=Math.max(t/2,z);_.push({text:g,x:L,y:P,anchor:"middle",fontPx:c,vertical:!1}),C(L-z,L+z,P-fo*c,P+Dt*c)}if(u){let P=k-x-Dt*c,z=s(u,c)/2,L=Math.min(o/2,o-z);_.push({text:u,x:P,y:L,anchor:"middle",fontPx:c,vertical:!0}),C(P-fo*c,P+Dt*c,L-z,L+z)}let U=a(P=>P>0?Math.ceil(P+kl):0,"margin");return{plotWidth:t,plotHeight:o,lines:E,texts:_,margins:{left:U(-A),right:U(w-t),top:U(-F),bottom:U(S-o)}}}a(kr,"planFigureAxes");function Da(e,t){if(Math.abs(t.width-e.plotWidth)>1e-6||Math.abs(t.height-e.plotHeight)>1e-6)throw new RangeError("Figure axes are drawn on the plot they were planned for (planFigureAxes).");let{x:o,y:r}=t;return{lines:e.lines.map(i=>({x1:i.x1+o,y1:i.y1+r,x2:i.x2+o,y2:i.y2+r})),texts:e.texts.map(i=>({...i,x:i.x+o,y:i.y+r}))}}a(Da,"placeFigureAxes");function td({plotRect:e,axes:t,fontFamily:o="Arial, Helvetica, sans-serif",color:r="#111"}){let{lines:i,texts:n}=Da(t,e),l=[`<g font-family="${q(o)}" fill="${q(r)}" stroke="${q(r)}" stroke-width="1">`];for(let s of i)l.push(`<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}"/>`);for(let s of n){let f=s.vertical?` transform="rotate(-90 ${s.x} ${s.y})"`:"";l.push(`<text x="${s.x}" y="${s.y}" text-anchor="${s.anchor}" font-size="${s.fontPx}" stroke="none"${f}>${q(s.text)}</text>`)}return l.push("</g>"),l.join("")}a(td,"renderSvgAxes");var Rl={middle:"center",end:"right"};function od({ctx:e,plotRect:t,axes:o,fontFamily:r="Arial, Helvetica, sans-serif",color:i="#111"}){let{lines:n,texts:l}=Da(o,t);e.save(),e.strokeStyle=i,e.fillStyle=i,e.lineWidth=1,e.textBaseline="alphabetic",e.beginPath();for(let s of n)e.moveTo(s.x1,s.y1),e.lineTo(s.x2,s.y2);e.stroke();for(let s of l)e.font=`${s.fontPx}px ${r}`,e.textAlign=Rl[s.anchor],s.vertical?(e.save(),e.translate(s.x,s.y),e.rotate(-Math.PI/2),e.fillText(s.text,0,0),e.restore()):e.fillText(s.text,s.x,s.y);e.restore()}a(od,"drawCanvasAxes");function Ol(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("Figure export panel index must be a non-negative integer.");let t=e,o="";do o=String.fromCharCode(65+t%26)+o,t=Math.floor(t/26)-1;while(t>=0);return o}a(Ol,"panelLetter");function Ba(e,t){return`${Ol(t)}. ${String(e?.name??(e?.label||String(e?.id||"live")))}`}a(Ba,"panelTitle");var Fl=40,zl=.5,Cl=.01,Pl=.5;function Ga({vectorField:e,positions:t,dimension:o,transparency:r,renderState:i,plotRect:n,crop:l=null}){let{label:s,colormapId:f,vectors:c,maxMagnitude:d,unitsPerRender:p}=e,{source:g,viewportToPlot:u}=Et({renderState:i,plotRect:n,crop:l}),b=i.mvpMatrix,x=u(g.x,g.y),h=n.width/g.width,m=Math.max(n.width,n.height)/Fl,E=Math.max(1,Math.round(n.width/m)),_=Math.max(1,Math.round(n.height/m)),A=n.width/E,w=n.height/_,F=zl*Math.min(A,w),S=3*F,C=E*_,M=new Float64Array(C),k=new Float64Array(C*2),I=new Float64Array(C),B=new Float64Array(3),H=new Float64Array(3),N=d>0?.01/d:0,U=0,P=r.length;for(let re=0;re<P;re++){if(r[re]!==1)continue;let de=re*o,ze=0,Ee=!0;for(let be=0;be<o;be++){let Oe=c[de+be];Number.isFinite(Oe)||(Ee=!1),ze+=Oe*Oe}if(!Ee)continue;let O=t[de],Z=o>1?t[de+1]:0,Q=o>2?t[de+2]:0;if(!Sn(b,g,O,Z,Q,B))continue;let ne=c[de],ie=o>1?c[de+1]:0,ae=o>2?c[de+2]:0,ce=0,J=0;if(N>0&&ze>0){if(!So(b,g,O+ne*N,Z+ie*N,Q+ae*N,H))continue;ce=(H[0]-B[0])*h/N,J=(H[1]-B[1])*h/N}U++;let Re=x.x+B[0]*h-n.x,Te=x.y+B[1]*h-n.y,he=Math.max(0,Math.ceil((Re-S)/A-.5)),we=Math.min(E-1,Math.floor((Re+S)/A-.5)),Ie=Math.max(0,Math.ceil((Te-S)/w-.5)),Ne=Math.min(_-1,Math.floor((Te+S)/w-.5)),ve=Math.sqrt(ze);for(let be=Ie;be<=Ne;be++){let Oe=(be+.5)*w-Te;for(let Be=he;Be<=we;Be++){let De=(Be+.5)*A-Re,Pe=De*De+Oe*Oe;if(Pe>S*S)continue;let X=Math.exp(-Pe/(2*F*F)),ee=be*E+Be;M[ee]+=X,k[ee*2]+=X*ce,k[ee*2+1]+=X*J,I[ee]+=X*ve}}}let z={arrows:[],step:m,strokeWidth:Ll(m),speedMax:d*p,colormapId:f,label:s,cells:U};if(U===0)return z;let L=[...M].filter(re=>re>0).sort((re,de)=>re-de),$=L[Math.min(L.length-1,Math.floor(.99*(L.length-1)))],G=Cl*$,W=0,fe=0;for(let re=0;re<C;re++){if(!(M[re]>0)||M[re]<G)continue;let de=Math.max(1,M[re]);W+=Math.hypot(k[re*2],k[re*2+1])/de,fe++}if(!(W>0))return z;let ye=Pl*Math.min(A,w)/(W/fe),Ke=Ct(f),Fe=[];for(let re=0;re<C;re++){if(!(M[re]>0)||M[re]<G)continue;let de=Math.max(1,M[re]),ze=k[re*2]/de*ye,Ee=k[re*2+1]/de*ye,O=Math.hypot(ze,Ee);if(!(O>.05*A))continue;let Z=n.x+(re%E+.5)*A,Q=n.y+(Math.floor(re/E)+.5)*w,ne=Math.min(1,I[re]/M[re]/d),ie=Ke.sample(ne).map(ae=>Math.round(Math.max(0,Math.min(1,ae))*255));Fe.push({x0:Z-ze/2,y0:Q-Ee/2,x1:Z+ze/2,y1:Q+Ee/2,head:Math.min(O*.45,.4*Math.min(A,w)),rgb:ie})}return{...z,arrows:Fe}}a(Ga,"planVectorFieldFigure");function Ll(e){return Math.max(.6,e*.07)}a(Ll,"strokeWidthOf");function ja(e){let t=e.x1-e.x0,o=e.y1-e.y0,r=Math.hypot(t,o),i=t/r,n=o/r,l=e.x1-i*e.head,s=e.y1-n*e.head,f=e.head*.5;return[e.x1,e.y1,l-n*f,s+i*f,l+n*f,s-i*f]}a(ja,"headOf");function Ua(e){let t=e.x1-e.x0,o=e.y1-e.y0,r=Math.hypot(t,o);return[e.x1-t/r*e.head*.8,e.y1-o/r*e.head*.8]}a(Ua,"shaftEnd");function Il(e){return e===0?"0":e>=100?String(Math.round(e)):String(Number(e.toPrecision(3)))}a(Il,"formatSpeed");function Ka(e){return[`${e.label}: mean arrows of nearby cells`,`speed 0 – ${Il(e.speedMax)}`]}a(Ka,"vectorFieldKeyText");function Wa(e){let[t,o]=Ka({label:e.label,speedMax:e.maxMagnitude*e.unitsPerRender});return{label:t,speed:o,colormapId:e.colormapId}}a(Wa,"vectorFieldLegendKey");var ue=a(e=>e.toFixed(2),"f");function Nl(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i,haloColor:n,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");let s=['<g class="cellucid-vector-field" stroke-linecap="round" stroke-linejoin="round">'],f=e.strokeWidth;for(let c of e.arrows){let[d,p]=Ua(c),g=ja(c).map(ue).join(" "),u=`rgb(${c.rgb.join(",")})`,b=q(n);s.push(`<path d="M${ue(c.x0)} ${ue(c.y0)}L${ue(d)} ${ue(p)}" fill="none" stroke="${b}" stroke-width="${ue(f*2.6)}"/><polygon points="${g}" fill="${b}" stroke="${b}" stroke-width="${ue(f*1.6)}"/><path d="M${ue(c.x0)} ${ue(c.y0)}L${ue(d)} ${ue(p)}" fill="none" stroke="${u}" stroke-width="${ue(f)}"/><polygon points="${g}" fill="${u}"/>`)}return s.push("</g>"),l&&s.push(Dl(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i})),s.join("")}a(Nl,"renderSvgVectorField");function Xa(e,{plotRect:t,fontSizePx:o,measure:r}){let[i,n]=Ka(e),l=Math.max(8,o*.85),s=l*.5,f=l*5,c=l*2.2,d=t.width-s*4-c,p=r(i,l)<=d?[i]:Fo(i,d,l,r),g=[...p,n],b=Math.max(...p.map(E=>r(E,l)+c),r(n,l)+f+l*.6)+s*2,x=l*(1.4*(g.length-1)+1.2)+s*2,h=Math.max(t.x+s,t.x+t.width-b-s),m=Math.max(t.y+s,t.y+t.height-x-s);return{lines:g,labelLines:p.length,size:l,pad:s,rampWidth:f,x:h,y:m,width:b,height:x}}a(Xa,"planVectorFieldKey");function Ha(e,t){return e.length*t*.62}a(Ha,"estimateTextWidth");function Dl(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i}){if(e.arrows.length===0)return"";let n=Xa(e,{plotRect:t,fontSizePx:i,measure:Ha}),l=Ct(e.colormapId),s=[0,.25,.5,.75,1].map(m=>{let E=l.sample(m).map(_=>Math.round(Math.max(0,Math.min(1,_))*255));return`<stop offset="${m}" stop-color="rgb(${E.join(",")})"/>`}).join(""),f=`cellucid-vector-ramp-${Math.round(n.x)}-${Math.round(n.y)}`,c=n.y+n.pad+n.size,d=a(m=>c+m*n.size*1.4,"lineAt"),p=d(n.labelLines),g=c-n.size*.35,u=l.sample(.6).map(m=>Math.round(Math.max(0,Math.min(1,m))*255)),b=n.x+n.pad,x=b+n.size*1.6,h=n.lines.slice(0,n.labelLines).map((m,E)=>`<text x="${ue(x+n.size*.6)}" y="${ue(d(E))}" fill="${q(o.surfaceInk)}">${q(m)}</text>`).join("");return`<g class="cellucid-vector-field-key" font-family="${q(r)}" font-size="${ue(n.size)}"><defs><linearGradient id="${f}">${s}</linearGradient></defs><rect x="${ue(n.x)}" y="${ue(n.y)}" width="${ue(n.width)}" height="${ue(n.height)}" rx="${ue(n.size*.3)}" fill="${q(o.surface)}" fill-opacity="0.85" stroke="${q(o.frame)}"/><path d="M${ue(b)} ${ue(g)}L${ue(x-n.size*.4)} ${ue(g)}" stroke="rgb(${u.join(",")})" stroke-width="${ue(Math.max(1,n.size*.12))}"/><polygon points="${ue(x)} ${ue(g)} ${ue(x-n.size*.55)} ${ue(g-n.size*.3)} ${ue(x-n.size*.55)} ${ue(g+n.size*.3)}" fill="rgb(${u.join(",")})"/>`+h+`<rect x="${ue(b)}" y="${ue(p-n.size*.75)}" width="${ue(n.rampWidth)}" height="${ue(n.size*.7)}" fill="url(#${f})"/><text x="${ue(b+n.rampWidth+n.size*.6)}" y="${ue(p)}" fill="${q(o.surfaceInk)}">${q(n.lines[n.labelLines])}</text></g>`}a(Dl,"renderSvgKey");function Bl(e,t,{plotRect:o,ink:r,fontFamily:i,fontSizePx:n,haloColor:l,inPlotKey:s}){if(typeof s!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.lineCap="round",e.lineJoin="round";let f=t.strokeWidth;for(let c of["halo","color"])for(let d of t.arrows){let[p,g]=Ua(d),u=ja(d),b=c==="halo"?l:`rgb(${d.rgb.join(",")})`;e.strokeStyle=b,e.fillStyle=b,e.lineWidth=c==="halo"?f*2.6:f,e.beginPath(),e.moveTo(d.x0,d.y0),e.lineTo(p,g),e.stroke(),e.beginPath(),e.moveTo(u[0],u[1]),e.lineTo(u[2],u[3]),e.lineTo(u[4],u[5]),e.closePath(),e.fill(),c==="halo"&&(e.lineWidth=f*1.6,e.stroke())}if(s&&t.arrows.length>0){let c=Xa(t,{plotRect:o,fontSizePx:n,measure:a((_,A)=>(e.font=`${A}px ${i}`,Math.max(e.measureText(_).width,Ha(_,A))),"measure")}),d=Ct(t.colormapId);e.globalAlpha=.85,e.fillStyle=r.surface,e.fillRect(c.x,c.y,c.width,c.height),e.globalAlpha=1,e.strokeStyle=r.frame,e.lineWidth=1,e.strokeRect(c.x,c.y,c.width,c.height);let p=c.y+c.pad+c.size,g=a(_=>p+_*c.size*1.4,"lineAt"),u=g(c.labelLines),b=p-c.size*.35,x=`rgb(${d.sample(.6).map(_=>Math.round(Math.max(0,Math.min(1,_))*255)).join(",")})`,h=c.x+c.pad,m=h+c.size*1.6;e.strokeStyle=x,e.fillStyle=x,e.lineWidth=Math.max(1,c.size*.12),e.beginPath(),e.moveTo(h,b),e.lineTo(m-c.size*.4,b),e.stroke(),e.beginPath(),e.moveTo(m,b),e.lineTo(m-c.size*.55,b-c.size*.3),e.lineTo(m-c.size*.55,b+c.size*.3),e.closePath(),e.fill();let E=e.createLinearGradient(h,0,h+c.rampWidth,0);for(let _ of[0,.25,.5,.75,1])E.addColorStop(_,`rgb(${d.sample(_).map(A=>Math.round(Math.max(0,Math.min(1,A))*255)).join(",")})`);e.fillStyle=E,e.fillRect(h,u-c.size*.75,c.rampWidth,c.size*.7),e.fillStyle=r.surfaceInk,e.font=`${c.size}px ${i}`,e.textBaseline="alphabetic",e.textAlign="left",c.lines.slice(0,c.labelLines).forEach((_,A)=>e.fillText(_,m+c.size*.6,g(A))),e.fillText(c.lines[c.labelLines],h+c.rampWidth+c.size*.6,u)}e.restore()}a(Bl,"drawCanvasVectorField");function ud({data:e,dimension:t,renderState:o,plotRect:r,crop:i,ink:n,fontFamily:l,fontSizePx:s,haloColor:f,inPlotKey:c}){if(e.vectorField===null||e.vectorField===void 0)return"";let d=Ga({vectorField:e.vectorField,positions:e.positions,dimension:t,transparency:e.transparency,renderState:o,plotRect:r,crop:i});return Nl(d,{plotRect:r,ink:n,fontFamily:l,fontSizePx:s,haloColor:f,inPlotKey:c})}a(ud,"vectorFieldSvgOf");function dd(e,{data:t,dimension:o,renderState:r,plotRect:i,crop:n,ink:l,fontFamily:s,fontSizePx:f,haloColor:c,inPlotKey:d}){if(t.vectorField===null||t.vectorField===void 0)return;let p=Ga({vectorField:t.vectorField,positions:t.positions,dimension:o,transparency:t.transparency,renderState:r,plotRect:i,crop:n});Bl(e,p,{plotRect:i,ink:l,fontFamily:s,fontSizePx:f,haloColor:c,inPlotKey:d})}a(dd,"drawCanvasVectorFieldOf");var Ue=20,Uo=34,Or=14,Vt=16,Gl=10,Za=a(e=>Gl*e,"legendMinWidthBeside"),jl=10,Ko=8,Rr=96,Ul=.5,qa=80,Kl=64,Rt=1e-6;function Ja(e){let t=Number(e);return t>0?t:Or}a(Ja,"titleFontOf");function Qa(e){let t=Number(e);return t>0?t:12}a(Qa,"legendFontOf");function ei({width:e,height:t,plotAspect:o,title:r="",titleFontSizePx:i=Or,axes:n=null,includeLegend:l=!0,legendPosition:s="right",legendModel:f=null,legendFieldKey:c=null,legendHighlight:d=null,legendVectorKey:p=null,legendPagaKey:g=null,legendFontSizePx:u=12,fontFamily:b="Arial, Helvetica, sans-serif",measureText:x=null}){let h=x??ao(b),m=String(r||"").trim(),E=m!=="",_=Ja(i),{width:A,height:w}=Tn({aspect:o,width:Math.max(1,Math.round(e)),height:Math.max(1,Math.round(t))}),F=n===null?null:kr({...n,plotWidth:A,plotHeight:w,measureText:h}),S=a(ye=>Math.max(jl,F===null?0:F.margins[ye]),"margin"),C=S("left"),M=S("right"),k=S("top"),I=S("bottom"),B=E?Uo:0,H={x:Ue+C,y:Ue+B+k,width:A,height:w},N=H.x+A+M,U=H.y+w+I,P=null,z=null;if(l&&(f||d||p||g)){let ye=Qa(u);s==="right"?(z=$t({model:f,fieldKey:c,fontPx:ye,measureText:h,placement:"beside",extentPx:w,minWidth:Za(ye),highlight:d,vectorKey:p,pagaKey:g}),P={x:N+Vt,y:H.y,width:z.width,height:z.height}):(z=$t({model:f,fieldKey:c,fontPx:ye,measureText:h,placement:"below",extentPx:A,highlight:d,vectorKey:p,pagaKey:g}),P={x:H.x,y:U+Vt,width:z.width,height:z.height})}let L=E?h(m,_):0,$=Math.max(N,P?P.x+P.width:0,Ue+L),G=Math.max(U,P?P.y+P.height:0),W=Math.ceil($+Ue),fe=Math.ceil(G+Ue);return{outerPadding:Ue,totalWidth:W,totalHeight:fe,titleFontPx:_,titleRect:E?{x:Ue,y:Ue,width:W-Ue*2,height:Uo}:null,plotRect:H,axes:F,legendRect:P,legendPlan:z,vectorKeyInLegend:z!==null&&z.vectorKey!==null&&z.vectorKey!==void 0,pagaKeyInLegend:z!==null&&z.pagaKey!==null&&z.pagaKey!==void 0}}a(ei,"computeSingleViewLayout");function Wl(e,t){return e.label===t.label&&e.speed===t.speed&&e.colormapId===t.colormapId}a(Wl,"sameVectorKey");function Xl(e,t){return e.label===t.label}a(Xl,"samePagaKey");function Ya(e,t){let o=e.filter(r=>r!==null);return o.length>0&&o.every(r=>t(r,o[0]))?o[0]:null}a(Ya,"sharedKeyOf");function Hl(e,t){if(!Number.isSafeInteger(e)||e<1)throw new RangeError("A grid figure arranges one or more panels.");if(!Number.isSafeInteger(t)||t<1)throw new RangeError("A grid figure needs its arrangement's columns (a whole number, at least 1).");let o=Math.min(t,e);return{cols:o,rows:Math.ceil(e/o)}}a(Hl,"computeGridDims");function Yl(e){return{padding:je(Math.round(e*.65),6,12),header:Math.max(18,Math.round(e*1.5))}}a(Yl,"gridCellMetrics");function Vl({plotHeight:e,cols:t,rows:o,plotAspects:r,titleWidths:i,panelAxes:n,paneLegends:l,sharedLegend:s,legendPosition:f,metrics:c,legendFontPx:d,measure:p}){let{padding:g,header:u}=c,b=new Array(t).fill(0),x=new Array(t).fill(0),h=new Array(t).fill(0),m=new Array(t).fill(0),E=new Array(o).fill(0),_=new Array(o).fill(0),A=new Array(o).fill(0),w=new Array(o).fill(0),F=a($=>$%t,"colOf"),S=a($=>Math.floor($/t),"rowOf"),C=r.map(($,G)=>{let W=F(G),fe=S(G);if(h[W]=Math.max(h[W],e*$),n[G]===null)return null;let ye=kr({...n[G],plotWidth:e*$,plotHeight:e,measureText:p});return b[W]=Math.max(b[W],ye.margins.left),x[W]=Math.max(x[W],ye.margins.right),E[fe]=Math.max(E[fe],ye.margins.top),_[fe]=Math.max(_[fe],ye.margins.bottom),ye}),M=l.map(($,G)=>{if($===null||$.side!=="right")return null;let W=$t({model:$.model,fieldKey:$.fieldKey,fontPx:d,measureText:p,placement:"beside",extentPx:e,minWidth:Rr,highlight:$.highlight,vectorKey:$.vectorKey,pagaKey:$.pagaKey});return m[F(G)]=Math.max(m[F(G)],Ko+W.width),w[S(G)]=Math.max(w[S(G)],W.height),W}),k=h.map(($,G)=>b[G]+$+x[G]+m[G]);i.forEach(($,G)=>{let W=F(G),fe=b[W]+(h[W]-e*r[G])/2;k[W]=Math.max(k[W],fe+$)});let I=a(($,G)=>$t({model:$.model,fieldKey:$.fieldKey,fontPx:d,measureText:p,placement:"below",extentPx:G,minWidth:Rr,highlight:$.highlight,vectorKey:$.vectorKey,pagaKey:$.pagaKey}),"planBelow");l.forEach(($,G)=>{if($===null||$.side!=="below")return;let W=F(G);k[W]=Math.max(k[W],I($,k[W]).width)}),l.forEach(($,G)=>{if($===null||$.side!=="below")return;let W=I($,k[F(G)]);M[G]=W,A[S(G)]=Math.max(A[S(G)],Ko+W.height)});let B=k.map($=>g*2+$),H=_.map(($,G)=>g*2+u+E[G]+Math.max(e+$+A[G],w[G])),N=B.reduce(($,G)=>$+G,0),U=H.reduce(($,G)=>$+G,0),P=null,z=N,L=U;return s!==null&&f==="right"?(P=$t({model:s.model,fieldKey:s.fieldKey,fontPx:d,measureText:p,placement:"beside",extentPx:U-g*2-u-E[0],minWidth:Za(d),highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),z=N+Vt+P.width,L=Math.max(U,g+u+E[0]+P.height)):s!==null&&(P=$t({model:s.model,fieldKey:s.fieldKey,fontPx:d,measureText:p,placement:"below",extentPx:N-g*2,highlight:s.highlight,vectorKey:s.vectorKey,pagaKey:s.pagaKey}),z=Math.max(N,g*2+P.width),L=U+Vt+P.height),{plotHeight:e,axes:C,colAxisLeft:b,colAxisRight:x,colPlotWidth:h,rowAxisTop:E,rowAxisBottom:_,colWidths:B,rowHeights:H,gridWidth:N,gridHeight:U,plans:M,sharedPlan:P,contentWidth:z,contentHeight:L}}a(Vl,"composeGrid");function ti({width:e,height:t,columns:o,views:r,plotAspects:i,panelAxes:n,title:l="",titleFontSizePx:s=Or,includeLegend:f=!0,legendPosition:c="right",legendHighlight:d=null,legendVectorKeys:p=null,legendPagaKeys:g=null,fontSize:u,legendFontSizePx:b=12,fontFamily:x="Arial, Helvetica, sans-serif",measureText:h=null}){if(!Array.isArray(i)||i.length!==r.length)throw new TypeError("Grid figure layout requires one plot aspect per view.");if(!Array.isArray(n)||n.length!==r.length||n.some(X=>X!==null&&(typeof X!="object"||typeof X.bounds!="object"||X.bounds===null)))throw new TypeError("Grid figure layout requires what each panel's axes show, or null (figurePanelAxes).");if(d!==null&&(!Array.isArray(d.panels)||d.panels.length!==r.length))throw new TypeError("Grid figure layout requires whether each panel draws highlighted cells.");for(let X of i)if(!(typeof X=="number"&&Number.isFinite(X)&&X>0))throw new TypeError("A grid panel's plot aspect must be a finite positive number.");let m=h??ao(x),E=String(l||"").trim(),_=E!=="",A=Ja(s),w=Qa(b),F=_?Uo:0,S=Ue,C=Ue+F,M=Math.max(1,Math.round(e)),k=Math.max(1,Math.round(t)),{cols:I,rows:B}=Hl(r.length,o),H=Yl(u),N=a(X=>d!==null&&d.panels[X]?d.entry:null,"highlightOf"),U=d!==null&&d.panels.some(Boolean)?d.entry:null;if(p!==null&&(!Array.isArray(p)||p.length!==r.length))throw new TypeError("Grid figure layout requires one vector field key (or null) per panel.");if(g!==null&&(!Array.isArray(g)||g.length!==r.length))throw new TypeError("Grid figure layout requires one PAGA graph key (or null) per panel.");let P=a(X=>f&&p!==null?p[X]??null:null,"vectorKeyOf"),z=a(X=>f&&g!==null?g[X]??null:null,"pagaKeyOf"),L=r.map((X,ee)=>P(ee)),$=r.map((X,ee)=>z(ee)),G=Ya(L,Wl),W=Ya($,Xl),fe=f?Oa(r):null,ye=r.every(X=>X.scientificState.legendModel==null),Ke=(L.every(X=>X===null)||G!==null)&&($.every(X=>X===null)||W!==null),Fe=fe!==null?{...fe,highlight:U,vectorKey:G,pagaKey:W}:f&&ye&&Ke&&(U!==null||G!==null||W!==null)?{fieldKey:null,model:null,highlight:U,vectorKey:G,pagaKey:W}:null,re=r.map((X,ee)=>m(Ba(X,ee),u)),de=Kl;for(let X of i)de=Math.max(de,qa/X);de=Math.ceil(de-Rt);let ze=a((X,ee,ge=Fe)=>Vl({plotHeight:X,cols:I,rows:B,plotAspects:i,titleWidths:re,panelAxes:n,paneLegends:ee,sharedLegend:ge,legendPosition:c,metrics:H,legendFontPx:w,measure:m}),"compose"),Ee=a(X=>Math.max((Ue*2+X.contentWidth)/M,(Ue*2+F+X.contentHeight)/k),"overflowOf"),O=a((X,ee,ge=!0)=>Ee(ze(X,ee,ge?Fe:null))<=1+Rt,"fitsAt"),Z=a((X,ee=!0)=>{let ge=a($e=>O($e,X,ee),"fits"),Y=de;if(!ge(Y))return Y;let V=Math.max(Y,k);if(ge(V))return V;for(;V-Y>1;){let $e=Math.floor((Y+V)/2);ge($e)?Y=$e:V=$e}return Y},"largestFitting"),Q=Z(r.map(()=>null),!1),ne=r.map(()=>null);if(f&&Fe===null){let X=r.map((ge,Y)=>{let V=ge.scientificState.legendModel??null,$e=N(Y),te=P(Y),pe=z(Y);return V===null&&$e===null&&te===null&&pe===null?null:{model:V,fieldKey:V===null?null:ge.scientificState.fieldKey,highlight:$e,vectorKey:te,pagaKey:pe}}),ee=a(ge=>X.map(Y=>Y===null?null:{...Y,side:ge}),"sided");if(c==="right"){let ge=X.map((Y,V)=>{if(Y===null)return null;let $e=$t({model:Y.model,fieldKey:Y.fieldKey,fontPx:w,measureText:m,placement:"beside",extentPx:Q,minWidth:Rr,highlight:Y.highlight,vectorKey:Y.vectorKey,pagaKey:Y.pagaKey});return{...Y,side:$e.width<=Q*i[V]?"right":"below"}});ne=ae([ge,ee("right"),ee("below")])}else ne=ee("below")}function ie(X){return Math.max(Z(X),Math.min(Q,Math.ceil(Q*Ul-Rt)),de)}a(ie,"heightFor");function ae(X){let ee=null;for(let ge of X){let Y=ie(ge),V=Math.max(1,Ee(ze(Y,ge)));if(V<=1+Rt)return ge;(ee===null||V<ee.overflow-Rt||Math.abs(V-ee.overflow)<=Rt&&Y>ee.plotHeight)&&(ee={arrangement:ge,plotHeight:Y,overflow:V})}return ee.arrangement}a(ae,"arrangementOf");let ce=ie(ne),J=ze(ce,ne),{plotHeight:Re}=J,{padding:Te,header:he}=H,we=[],Ie=S;for(let X of J.colWidths)we.push(Ie),Ie+=X;let Ne=[],ve=C;for(let X of J.rowHeights)Ne.push(ve),ve+=X;let be=r.map((X,ee)=>{let ge=ee%I,Y=Math.floor(ee/I),V=we[ge],$e=Ne[Y],te=Re*i[ee],pe=V+Te+J.colAxisLeft[ge],le={x:pe+(J.colPlotWidth[ge]-te)/2,y:$e+Te+he+J.rowAxisTop[Y],width:te,height:Re},xe=ne[ee],We=J.plans[ee],Ge=null;return xe!==null&&xe.side==="right"?Ge={x:pe+J.colPlotWidth[ge]+J.colAxisRight[ge]+Ko,y:le.y,width:We.width,height:We.height}:xe!==null&&(Ge={x:V+Te,y:le.y+Re+J.rowAxisBottom[Y]+Ko,width:We.width,height:We.height}),{legendModel:xe?.model??null,legendFieldKey:xe?.fieldKey??null,legendPlan:xe===null?null:We,legendSide:xe?.side??null,labelX:le.x,labelY:$e+Te+Math.min(u,he),panelRect:{x:V+1,y:$e+1,width:J.colWidths[ge]-2,height:J.rowHeights[Y]-2},plotRect:le,axes:J.axes[ee],legendRect:Ge,vectorKeyInLegend:P(ee)!==null&&(xe!==null&&xe.vectorKey!==null||Fe!==null&&Fe.vectorKey!==null),pagaKeyInLegend:z(ee)!==null&&(xe!==null&&xe.pagaKey!==null||Fe!==null&&Fe.pagaKey!==null)}}),Oe=null;J.sharedPlan!==null&&(Oe=c==="right"?{x:S+J.gridWidth+Vt,y:C+Te+he+J.rowAxisTop[0],width:J.sharedPlan.width,height:J.sharedPlan.height}:{x:S+Te,y:C+J.gridHeight+Vt,width:J.sharedPlan.width,height:J.sharedPlan.height});let Be=_?m(E,A):0,De=Math.ceil(Math.max(S+J.contentWidth,Ue+Be)+Ue-Rt),Pe=Math.ceil(C+J.contentHeight+Ue-Rt);return{outerPadding:Ue,totalWidth:De,totalHeight:Pe,plotHeight:Re,titleFontPx:A,titleRect:_?{x:Ue,y:Ue,width:De-Ue*2,height:Uo}:null,sharedLegend:Fe,sharedLegendRect:Oe,sharedLegendPlan:J.sharedPlan,panes:be}}a(ti,"computeGridFigureLayout");function _d(e,{includeLegend:t=e.options.includeLegend}={}){let o=e.options,r=e.views,i=o.crop,n=Ia(r,o.includeAxes),l=r.map((u,b)=>{if(!n[b])return null;let x=Na({renderState:u.renderState,crop:i,dimension:u.scientificState.dimensionLevel,cameraState:u.cameraState,normTransform:u.scientificState.normTransform});return x===null?null:{bounds:x,xLabel:o.xLabel,yLabel:o.yLabel,tickFontPx:o.tickFontSizePx,labelFontPx:o.axisLabelFontSizePx}}),s=t?kn(e):null,f=r.map(u=>t&&u.data?.vectorField?Wa(u.data.vectorField):null),c=r.map(u=>t&&u.data?.paga?dr(u.data.paga):null),d=r.map(u=>Mn({renderState:u.renderState,crop:i})),p={width:e.width,height:e.height,title:e.title.trim(),titleFontSizePx:o.titleFontSizePx,includeLegend:t,legendPosition:o.legendPosition,legendFontSizePx:o.legendFontSizePx,fontFamily:o.fontFamily};if(r.length===1){let u=r[0].scientificState,b={...p,plotAspect:d[0],axes:l[0],legendModel:t?u.legendModel:null,legendFieldKey:t?u.fieldKey:null,legendHighlight:s?.entry??null,legendVectorKey:f[0],legendPagaKey:c[0]};return{single:e.height===null?Zl(b):ei(b),grid:null}}let g={...p,columns:e.gridColumns,views:r,plotAspects:d,panelAxes:l,legendHighlight:s,legendVectorKeys:f,legendPagaKeys:c,fontSize:o.fontSizePx};return{single:null,grid:e.height===null?ql(g):ti(g)}}a(_d,"computeFigureLayout");function oi(e,t){return e.totalWidth>=t?e:{...e,totalWidth:t,titleRect:e.titleRect===null?null:{...e.titleRect,width:t-e.outerPadding*2}}}a(oi,"widenTo");function Zl(e){let t=Va(e);if(t.totalWidth<=Math.round(e.width)||e.legendPosition!=="right"||t.legendRect===null)return{...t,legendMovedBelow:!1};let o=Va({...e,legendPosition:"bottom"});return o.totalWidth<t.totalWidth?{...o,legendMovedBelow:!0}:{...t,legendMovedBelow:!1}}a(Zl,"fillSingleViewWidth");function Va(e){let t=Math.max(1,Math.round(e.width)),o=e.plotAspect,r=Math.min(qa,t),i=a(s=>ei({...e,width:s,height:Math.max(1,Math.ceil(s/o))}),"at"),n=t;for(;;){let s=i(n),f=s.totalWidth-t;if(f<=0)return oi(s,t);let c=Math.min(n-1,n-f);if(c<r)break;n=c}let l=null;for(let s=r;;s=Math.min(t,Math.ceil(s*1.25))){let f=i(s);if((l===null||f.totalWidth<l.totalWidth)&&(l=f),s>=t)break}return l}a(Va,"fillWithLegendAsAsked");function ql(e){let t=Math.max(1,Math.round(e.width)),o=Math.ceil(t/Math.min(...e.plotAspects))*Math.max(1,e.views.length);return oi(ti({...e,height:o+t}),t)}a(ql,"fillGridWidth");function Wo(e){return Number(e)*180/Math.PI}a(Wo,"toDegrees");function Xo(e){let t=Number(e);if(!Number.isFinite(t))return 0;for(;t<=-180;)t+=360;for(;t>180;)t-=360;return t}a(Xo,"normalizeDegrees");function Zt(e,t){let o=e,r=t[0],i=t[1],n=t[2];return[o[0]*r+o[4]*i+o[8]*n,o[1]*r+o[5]*i+o[9]*n,o[2]*r+o[6]*i+o[10]*n]}a(Zt,"transformDirection");function ri(e,t){return Math.sqrt(e*e+t*t)||1}a(ri,"length2");function Jl(e,t,o,r,i,n){let l=je(n,0,Math.min(r,i)/2);if(typeof e.roundRect=="function"){e.beginPath(),e.roundRect(t,o,r,i,l);return}e.beginPath(),e.moveTo(t+l,o),e.arcTo(t+r,o,t+r,o+i,l),e.arcTo(t+r,o+i,t,o+i,l),e.arcTo(t,o+i,t,o,l),e.arcTo(t,o,t+r,o,l),e.closePath()}a(Jl,"beginRoundRectPath");function ni(e,t){if(typeof t!="number"||!Number.isFinite(t)||t<=0)throw new TypeError("Orientation indicator plotScale must be a finite positive number.");return{x:0,y:0,width:e.width/t,height:e.height/t}}a(ni,"viewportFrameOf");function ai(e){let t=ut(e,"Orientation-indicator camera state"),o=t.navigationMode;if(o==="orbit"){let r=t.orbit.theta,i=t.orbit.phi,n=Xo(Wo(r)),l=je(Xo(90-Wo(i)),-90,90);return[`az ${n.toFixed(0)}°`,`el ${l.toFixed(0)}°`]}if(o==="free"){let r=t.freefly.yaw,i=t.freefly.pitch,n=Xo(Wo(r)),l=je(Xo(Wo(i)),-90,90);return[`yaw ${n.toFixed(0)}°`,`pit ${l.toFixed(0)}°`]}return[]}a(ai,"getAngleLines");function Od({plotRect:e,plotScale:t,viewMatrix:o,cameraState:r,fontFamily:i="Arial, Helvetica, sans-serif",fontSize:n=11,sizePx:l=null,marginPx:s=null,padPx:f=null,ink:c=St}){let d=c.surfaceInk;if(!e||!o)return"";let p=ni(e,t),g=je(Math.round(Number(n)||11),6,48),u=je(Math.round(Number.isFinite(s)?s:g*.9),8,18),b=Math.floor(Math.min(p.width,p.height)-u*2);if(!Number.isFinite(b)||b<50)return"";let x=Number.isFinite(l)?l:g*6.5,h=je(Math.round(x),76,Math.min(160,b)),m=je(Math.round(Number.isFinite(f)?f:g*.7),6,Math.max(6,Math.round(h*.18))),E=Math.max(2,Math.round(g/5)),_=je(Math.round(g*.55),6,10),A=p.x+p.width-h-u,w=p.y+u,F=A+h/2,S=ai(r),C=Math.max(10,Math.round(g*1.15)),M=S.length?S.length*C+4:0,k=Math.max(1,h-m*2-M),I=w+m+k/2,B=Math.max(10,Math.min(h-m*2,k)*.38),H=Zt(o,[1,0,0]),N=Zt(o,[0,1,0]),U=Zt(o,[0,0,1]),P=[{name:"X",v:H,color:"#ef4444"},{name:"Y",v:N,color:"#22c55e"},{name:"Z",v:U,color:"#3b82f6"}];P.sort((L,$)=>($.v[2]||0)-(L.v[2]||0));let z=[];z.push(`<g transform="translate(${e.x} ${e.y}) scale(${t})" font-family="${q(i)}" font-size="${g}" fill="${q(d)}">`),z.push(`<rect x="${A}" y="${w}" width="${h}" height="${h}" rx="${_}" fill="${c.surface}" fill-opacity="0.85" stroke="${c.frame}" stroke-width="1"/>`);for(let L of P){let $=L.v[0],G=L.v[1],W=L.v[2],fe=ri($,G),ye=$/fe*B,Ke=-G/fe*B,Fe=je(.35+(1-(W+1)/2)*.65,.35,1),re=F+ye,de=I+Ke,ze=ye/Math.max(1e-6,B),Ee=Ke/Math.max(1e-6,B),O=je(Math.round(g*.55),5,10),Z=re+ze*O,Q=de+Ee*O,ne=ze>.25?"start":ze<-.25?"end":"middle";z.push(`<line x1="${F}" y1="${I}" x2="${re}" y2="${de}" stroke="${L.color}" stroke-width="${E}" stroke-linecap="round" opacity="${Fe.toFixed(3)}"/>`),z.push(`<text x="${Z}" y="${Q}" text-anchor="${ne}" dominant-baseline="middle" fill="${L.color}" font-weight="600" opacity="${Fe.toFixed(3)}" stroke="none">${L.name}</text>`)}if(S.length){let L=w+h-m;for(let $=0;$<S.length;$++){let G=L-(S.length-1-$)*C;z.push(`<text x="${A+h/2}" y="${G}" text-anchor="middle" fill="${c.surfaceInk}" stroke="none">${q(S[$])}</text>`)}}return z.push("</g>"),z.join("")}a(Od,"renderSvgOrientationIndicator");function Fd({ctx:e,plotRect:t,plotScale:o,viewMatrix:r,cameraState:i,fontFamily:n="Arial, Helvetica, sans-serif",fontSize:l=11,sizePx:s=null,marginPx:f=null,padPx:c=null,ink:d=St}){if(!e||!t||!r)return;let p=ni(t,o),g=je(Math.round(Number(l)||11),6,48),u=je(Math.round(Number.isFinite(f)?f:g*.9),8,18),b=Math.floor(Math.min(p.width,p.height)-u*2);if(!Number.isFinite(b)||b<50)return;let x=Number.isFinite(s)?s:g*6.5,h=je(Math.round(x),76,Math.min(160,b)),m=je(Math.round(Number.isFinite(c)?c:g*.7),6,Math.max(6,Math.round(h*.18))),E=Math.max(2,Math.round(g/5)),_=je(Math.round(g*.55),6,10),A=p.x+p.width-h-u,w=p.y+u,F=A+h/2,S=ai(i),C=Math.max(10,Math.round(g*1.15)),M=S.length?S.length*C+4:0,k=Math.max(1,h-m*2-M),I=w+m+k/2,B=Math.max(10,Math.min(h-m*2,k)*.38),H=Zt(r,[1,0,0]),N=Zt(r,[0,1,0]),U=Zt(r,[0,0,1]),P=[{name:"X",v:H,color:"#ef4444"},{name:"Y",v:N,color:"#22c55e"},{name:"Z",v:U,color:"#3b82f6"}];P.sort((z,L)=>(L.v[2]||0)-(z.v[2]||0)),e.save(),e.translate(t.x,t.y),e.scale(o,o),e.globalAlpha=.85,e.fillStyle=d.surface,e.strokeStyle=d.frame,e.lineWidth=1,Jl(e,A,w,h,h,_),e.fill(),e.globalAlpha=1,e.stroke();for(let z of P){let L=z.v[0],$=z.v[1],G=z.v[2],W=ri(L,$),fe=L/W*B,ye=-$/W*B,Ke=je(.35+(1-(G+1)/2)*.65,.35,1),Fe=F+fe,re=I+ye;e.globalAlpha=Ke,e.strokeStyle=z.color,e.lineWidth=E,e.beginPath(),e.moveTo(F,I),e.lineTo(Fe,re),e.stroke();let de=fe/Math.max(1e-6,B),ze=ye/Math.max(1e-6,B),Ee=je(Math.round(g*.55),5,10),O=Fe+de*Ee,Z=re+ze*Ee;e.fillStyle=z.color,e.font=`600 ${g}px ${n}`,e.textAlign=de>.25?"left":de<-.25?"right":"center",e.textBaseline="middle",e.fillText(z.name,O,Z)}if(e.globalAlpha=1,S.length){e.fillStyle=d.surfaceInk,e.font=`${g}px ${n}`,e.textAlign="center",e.textBaseline="alphabetic";let z=w+h-m;for(let L=0;L<S.length;L++){let $=z-(S.length-1-L)*C;e.fillText(S[L],A+h/2,$)}}e.restore()}a(Fd,"drawCanvasOrientationIndicator");function ii(e){return{points:!!e?.points,labels:!!e?.labels}}a(ii,"normalizeFlags");function si(e,t){if(!Array.isArray(e)||!Number.isFinite(t))return"";let o=e[t];return o==null?"":String(o)}a(si,"getLabelAtIndex");function Dd({positions:e,colors:t,labelTexts:o=null,flags:r=null,renderState:i,plotRect:n,pointDiameterViewportPx:l,crop:s=null,fontFamily:f="Arial, Helvetica, sans-serif",labelFontSizePx:c=12,labelColor:d="#111",haloColor:p="#ffffff"}){let g=ii(r);if(!g.points&&!g.labels||!e||!t||!i?.mvpMatrix)return"";let u=Math.max(6,Math.round(Number(c)||12)),b=Math.max(1.5,Math.round(u*.28)),x=q(d),h=[];return h.push(`<g font-family="${q(f)}" fill="${q(d)}">`),nr({positions:e,dimension:3,colors:t,colorAlpha:"opacity",transparency:null,renderState:i,plotRect:n,pointDiameterViewportPx:l,lodMembership:null,crop:s,sortByDepth:!1,onPoint:a((m,E,_,A,w,F,S,C)=>{if(!(F<tr)){if(g.points){let M=`rgb(${_},${A},${w})`,k=Math.max(.5,Math.min(2.5,S*.18));F>=.999?h.push(`<circle cx="${m.toFixed(2)}" cy="${E.toFixed(2)}" r="${S.toFixed(2)}" fill="${M}" stroke="${x}" stroke-width="${k.toFixed(2)}"/>`):h.push(`<circle cx="${m.toFixed(2)}" cy="${E.toFixed(2)}" r="${S.toFixed(2)}" fill="${M}" fill-opacity="${F.toFixed(3)}" stroke="${x}" stroke-width="${k.toFixed(2)}" stroke-opacity="${F.toFixed(3)}"/>`)}if(g.labels){let M=si(o,C);if(!M)return;let k=q(M),I=m.toFixed(2),B=E.toFixed(2);h.push(`<text x="${I}" y="${B}" font-size="${u}" text-anchor="middle" dy="0.35em" stroke="${q(p)}" stroke-width="${b}" stroke-linejoin="round" fill="none">${k}</text>`),h.push(`<text x="${I}" y="${B}" font-size="${u}" text-anchor="middle" dy="0.35em" fill="${q(d)}">${k}</text>`)}}},"onPoint")}),h.push("</g>"),h.join("")}a(Dd,"renderSvgCentroidOverlay");function Bd({ctx:e,positions:t,colors:o,labelTexts:r=null,flags:i=null,renderState:n,plotRect:l,pointDiameterViewportPx:s,crop:f=null,fontFamily:c="Arial, Helvetica, sans-serif",labelFontSizePx:d=12,labelColor:p="#111",haloColor:g="rgba(255,255,255,0.95)"}){let u=ii(i);if(!u.points&&!u.labels||!e||!t||!o||!n?.mvpMatrix)return;let b=Math.max(6,Math.round(Number(d)||12)),x=Math.max(1,Math.round(b*.28)),h=At(p),m=h===null?[17,17,17]:h.map(E=>Math.round(E*255));e.save(),e.font=`${b}px ${c}`,e.textAlign="center",e.textBaseline="alphabetic",nr({positions:t,dimension:3,colors:o,colorAlpha:"opacity",transparency:null,renderState:n,plotRect:l,pointDiameterViewportPx:s,lodMembership:null,crop:f,sortByDepth:!1,onPoint:a((E,_,A,w,F,S,C,M)=>{if(!(S<tr)&&(u.points&&(e.fillStyle=`rgba(${A},${w},${F},${S})`,e.beginPath(),e.arc(E,_,C,0,Math.PI*2),e.fill(),e.strokeStyle=`rgba(${m[0]},${m[1]},${m[2]},${S})`,e.lineWidth=Math.max(.5,Math.min(2.5,C*.18)),e.stroke()),u.labels)){let k=si(r,M);if(!k)return;e.lineWidth=x,e.strokeStyle=g,e.fillStyle=p,e.strokeText(k,E,_+b*.35),e.fillText(k,E,_+b*.35)}},"onPoint")}),e.restore()}a(Bd,"drawCanvasCentroidOverlay");var Fr=64,zr=40,li=24,ci=12,fi=.5/255,ui=Math.log(et.ratio);function Ho(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(Ho,"mixRgb");function Cr(e){if(e===0)return 1/0;let t=0,o=Math.abs(e);for(;o%et.ratio===0&&t<64;)o/=et.ratio,t+=1;return t}a(Cr,"divisibilityDepth");function hi({appearance:e,renderState:t,plotRect:o,crop:r=null,surface:i}){let n=t?.backdrop;if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16||!Array.isArray(t.cameraPosition)||n===null||typeof n!="object")throw new TypeError("Studio backdrop export requires exact matrices, the camera position, and the pane backdrop.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Studio backdrop export requires a positive plot rectangle.");if(!Array.isArray(i?.rgb)||i.rgb.length!==3||typeof i.viewerPaper!="boolean")throw new TypeError("Studio backdrop export requires the resolved figure surface.");let l=e.palette,s=io(l.ink),f=io(l.glow),c=i.rgb,d=t.mvpMatrix,p=t.cameraPosition,g=n.pixelRatio,u=Go({renderState:t,plotRect:o,crop:r}),{viewportW:b,viewportH:x,srcX0:h,srcY0:m,srcW:E,srcH:_,scale:A}=u,w=jo(d);if(w===null)return null;let F=n.glowCenterX,S=Math.max(1-F,.001),C=i.viewerPaper,M=ra(n.planarity,{}),k=M.floor,I=aa(d,p,n,{}),B=I.gate*l.poolAlpha*k,H=I.axisAX*I.axisBY-I.axisBX*I.axisAY,N=a((O,Z)=>{let Q=O/b*2-1,ne=1-Z/x*2,ie=c;if(C){let ae=Math.hypot((Q-F)/S,ne);ie=Ho(ie,f,Co(ae))}if(B>0){let ae=Q-I.centerX,ce=ne-I.centerY,J=(I.axisBY*ae-I.axisBX*ce)/H,Re=(-I.axisAY*ae+I.axisAX*ce)/H;ie=Ho(ie,s,Co(Math.hypot(J,Re))*B)}return ie},"baseAt"),U=a(O=>Math.max(Math.abs(s[0]-O[0]),Math.abs(s[1]-O[1]),Math.abs(s[2]-O[2])),"contrastAt"),P=a((O,Z)=>O[0]*Z[0]+O[1]*Z[1]+O[2]*Z[2],"dot3"),z=[];if(k>0&&z.push({normal:[0,1,0],offset:n.floorY,u:[1,0,0],v:[0,0,1],weight:k,lineMix:1,dotMix:0,surface:mr.floor,floor:!0}),M.backdrop>0){let O=na(t.viewMatrix,n,{});z.push({normal:[O.normalX,O.normalY,O.normalZ],offset:O.offset,u:[O.uX,O.uY,O.uZ],v:[O.vX,O.vY,O.vZ],weight:M.backdrop,lineMix:0,dotMix:1,surface:mr.backdrop,floor:!1})}let L=a((O,Z,Q)=>[O.normal[0]*O.offset+O.u[0]*Z+O.v[0]*Q,O.normal[1]*O.offset+O.u[1]*Z+O.v[1]*Q,O.normal[2]*O.offset+O.u[2]*Z+O.v[2]*Q],"pointOn"),$=a((O,Z)=>{let Q=Z[0]-p[0],ne=Z[1]-p[1],ie=Z[2]-p[2],ae=Math.hypot(Q,ne,ie);if(!(ae>0))return 0;if(O.floor)return O.weight*oa(Math.hypot(Z[0]-n.stageX,Z[2]-n.stageZ))*Po(-ne/ae)*Lo(p[1]-O.offset);let ce=O.offset-P(O.normal,p),J=P(O.normal,[Q,ne,ie]);return ce*J<0?0:O.weight*Po(Math.abs(J)/ae)*Lo(Math.abs(ce))},"fadeAt"),G=a((O,Z)=>{let Q=1e-4*Math.max(1,Math.hypot(Z[0]-p[0],Z[1]-p[1],Z[2]-p[2])),ne=u.clipToViewport(at(d,Z)),ie=Z.map((ve,be)=>ve+O.u[be]*Q),ae=Z.map((ve,be)=>ve+O.v[be]*Q),ce=u.clipToViewport(at(d,ie)),J=u.clipToViewport(at(d,ae));if(ne===null||ce===null||J===null)return null;let Re=(ce.x-ne.x)/Q,Te=(ce.y-ne.y)/Q,he=(J.x-ne.x)/Q,we=(J.y-ne.y)/Q,Ie=Math.abs(Re*we-he*Te);if(!(Ie>0))return null;let Ne=Math.max(Math.hypot(he,we)/Ie,Math.hypot(Re,Te)/Ie);return{screen:ne,footprint:Ne,level:ta(O.surface,Ne,g)}},"footprintAt"),W=[],fe=[];for(let O of z){let Z=[];for(let he=0;he<=zr;he++)for(let we=0;we<=Fr;we++){let Ie=h+E*we/Fr,Ne=m+_*he/zr,ve=Ie/b*2-1,be=1-Ne/x*2,Oe=[w[0]*ve+w[4]*be+w[8]+w[12],w[1]*ve+w[5]*be+w[9]+w[13],w[2]*ve+w[6]*be+w[10]+w[14],w[3]*ve+w[7]*be+w[11]+w[15]];if(!(Math.abs(Oe[3])>0))continue;let Be=[Oe[0]/Oe[3]-p[0],Oe[1]/Oe[3]-p[1],Oe[2]/Oe[3]-p[2]],De=P(O.normal,Be);if(Math.abs(De)<1e-12)continue;let Pe=(O.offset-P(O.normal,p))/De;if(!(Pe>0))continue;let X=[p[0]+Be[0]*Pe,p[1]+Be[1]*Pe,p[2]+Be[2]*Pe];if($(O,X)<=0)continue;let ee=G(O,X);ee!==null&&Z.push({u:P(X,O.u),v:P(X,O.v),footprint:ee.footprint,visibleFrom:Math.ceil(Math.log(et.fadeInFraction*O.surface.minCellCssPx*g*ee.footprint/et.base)/ui-1e-9)})}if(Z.length===0)continue;let Q=1/0,ne=1/0,ie=-1/0,ae=1/0,ce=-1/0;for(let he of Z)Q=Math.min(Q,he.visibleFrom),ne=Math.min(ne,he.u),ie=Math.max(ie,he.u),ae=Math.min(ae,he.v),ce=Math.max(ce,he.v);let J=O.floor?2*Ze.outerRadius:Math.max(ie-ne,ce-ae),Re=Math.max(Q,Math.ceil(Math.log(Math.max(J,et.base)/et.base)/ui)+1),Te=Math.max(E/Fr,_/zr);for(let he=Q;he<=Re;he++){let we=br(he),Ie=1/0,Ne=-1/0,ve=1/0,be=-1/0,Oe=0;for(let Y of Z)Y.visibleFrom>he||(Ie=Math.min(Ie,Y.u),Ne=Math.max(Ne,Y.u),ve=Math.min(ve,Y.v),be=Math.max(be,Y.v),Oe=Math.max(Oe,1.5*Te*Y.footprint));if(!(Ne>=Ie))continue;Ie-=Oe,Ne+=Oe,ve-=Oe,be+=Oe,O.floor&&(Ie=Math.max(Ie,n.stageX-Ze.outerRadius),Ne=Math.min(Ne,n.stageX+Ze.outerRadius),ve=Math.max(ve,n.stageZ-Ze.outerRadius),be=Math.min(be,n.stageZ+Ze.outerRadius));let Be=Math.ceil(Ie/we),De=Math.floor(Ne/we),Pe=Math.ceil(ve/we),X=Math.floor(be/we);if(De<Be||X<Pe)continue;let ee=he===Re,ge=a(Y=>ee||Y%et.ratio!==0,"ownsIndex");if(O.lineMix>0)for(let[Y,V,$e,te,pe]of[[!0,Be,De,ve,be],[!1,Pe,X,Ie,Ne]])for(let le=V;le<=$e;le++){if(!ge(le))continue;let xe=le*we,We=he+Cr(le);ye(O,Y,xe,We,te,pe)}if(O.dotMix>0){let Y=[],V=0;for(let te of Z){if(te.visibleFrom>he)continue;let pe=1.5*Te*te.footprint,le=Math.max(Be,Math.ceil((te.u-pe)/we)),xe=Math.min(De,Math.floor((te.u+pe)/we)),We=Math.max(Pe,Math.ceil((te.v-pe)/we)),Ge=Math.min(X,Math.floor((te.v+pe)/we));xe<le||Ge<We||(Y.push(le,xe,We,Ge),V+=(xe-le+1)*(Ge-We+1))}let $e=a((te,pe)=>{let le=Cr(te);for(let xe of pe)!ee&&le>0&&xe%et.ratio===0||Ke(O,te*we,xe*we,he+Math.min(le,Cr(xe)))},"emitRow");if((De-Be+1)*(X-Pe+1)<=V){let te=[];for(let pe=Pe;pe<=X;pe++)te.push(pe);for(let pe=Be;pe<=De;pe++)$e(pe,te)}else{let te=new Map;for(let le=0;le<Y.length;le+=4)for(let xe=Y[le];xe<=Y[le+1];xe++){let We=te.get(xe);We===void 0&&(We=new Set,te.set(xe,We));for(let Ge=Y[le+2];Ge<=Y[le+3];Ge++)We.add(Ge)}let pe=a((le,xe)=>le-xe,"ascending");for(let le of[...te.keys()].sort(pe))$e(le,[...te.get(le)].sort(pe))}}}}function ye(O,Z,Q,ne,ie,ae){let ce=ie,J=ae;if(O.floor){let V=Z?n.stageX:n.stageZ,$e=Z?n.stageZ:n.stageX,te=Ze.outerRadius**2-(Q-V)**2;if(!(te>0))return;let pe=Math.sqrt(te);ce=Math.max(ce,$e-pe),J=Math.min(J,$e+pe)}if(!(J>ce))return;let Re=a(V=>Z?L(O,Q,V):L(O,V,Q),"pointAt"),Te=Re(ce),he=Re(J),we=Bo(at(d,Te),at(d,he));if(we===null)return;let Ie=kt(Te,he,we[0]),Ne=kt(Te,he,we[1]),ve=[],be=0,Oe=0,Be=!1;for(let V=0;V<=li;V++){let $e=kt(Ie,Ne,V/li),te=G(O,$e);if(te===null)return;let pe=gr({coarsestLevel:ne,level:te.level,footprint:te.footprint,pixelRatio:g,surface:O.surface,minorAlpha:l.lineMinorAlpha,majorAlpha:l.lineMajorAlpha}),le=$(O,$e)*O.lineMix*pe.strength,xe=N(te.screen.x,te.screen.y);le*U(xe)>=fi&&(Be=!0),le>be&&(be=le,Oe=pe.majorness),ve.push({plot:u.viewportToPlot(te.screen.x,te.screen.y),color:mt(Ho(xe,s,le))})}if(!Be)return;let De=ve[0].plot,Pe=ve[ve.length-1].plot,X=Pe.x-De.x,ee=Pe.y-De.y,ge=X*X+ee*ee;if(!(ge>0))return;let Y=_t.lineWidthCssPx+(_t.majorLineWidthCssPx-_t.lineWidthCssPx)*Oe;W.push({x1:De.x,y1:De.y,x2:Pe.x,y2:Pe.y,widthPx:Y*g*A,stops:ve.map(V=>({offset:Math.min(1,Math.max(0,((V.plot.x-De.x)*X+(V.plot.y-De.y)*ee)/ge)),color:V.color}))})}a(ye,"emitRule");function Ke(O,Z,Q,ne){let ie=L(O,Z,Q),ae=G(O,ie);if(ae===null)return;let ce=_t.majorDotRadiusCssPx*g;if(ae.screen.x<h-ce||ae.screen.x>h+E+ce||ae.screen.y<m-ce||ae.screen.y>m+_+ce)return;let J=gr({coarsestLevel:ne,level:ae.level,footprint:ae.footprint,pixelRatio:g,surface:O.surface,minorAlpha:l.dotMinorAlpha,majorAlpha:l.dotMajorAlpha}),Re=$(O,ie)*O.dotMix*J.strength,Te=N(ae.screen.x,ae.screen.y);if(Re*U(Te)<fi)return;let he=_t.dotRadiusCssPx+(_t.majorDotRadiusCssPx-_t.dotRadiusCssPx)*J.majorness,we=u.viewportToPlot(ae.screen.x,ae.screen.y);fe.push({cx:we.x,cy:we.y,r:he*g*A,color:mt(Ho(Te,s,Re))})}a(Ke,"emitDot");let Fe=.5*b*A,re=-.5*x*A,de=a((O,Z,Q,ne,ie,ae)=>{let ce=u.viewportToPlot((O*.5+.5)*b,(.5-Z*.5)*x);return[Q*Fe,ne*re,ie*Fe,ae*re,ce.x,ce.y]},"ellipseMatrix"),ze=a((O,Z)=>{let Q=[];for(let ne=0;ne<=ci;ne++){let ie=ne/ci;Q.push({offset:ie,color:O,opacity:Co(ie)*Z})}return Q},"falloffStops"),Ee=[];return C&&Ee.push({matrix:de(F,0,S,0,0,1),stops:ze(mt(f),1)}),B>0&&Ee.push({matrix:de(I.centerX,I.centerY,I.axisAX,I.axisAY,I.axisBX,I.axisBY),stops:ze(mt(s),B)}),Ee.length===0&&W.length===0&&fe.length===0?null:{kind:"studio",rect:{x:o.x,y:o.y,width:o.width,height:o.height},gradients:Ee,segments:W,dots:fe}}a(hi,"buildStudioBackdropModel");function di(e){return e.map(t=>`<stop offset="${t.offset.toFixed(4)}" stop-color="${t.color}"`+(t.opacity===void 0?"":` stop-opacity="${t.opacity.toFixed(5)}"`)+"/>").join("")}a(di,"formatStops");function pi(e,t){if(typeof t!="string"||!/^[A-Za-z][\w-]*$/.test(t))throw new TypeError("Studio backdrop SVG requires an exact element-id prefix.");let o=[],r=[],{rect:i}=e;if(e.gradients.forEach((n,l)=>{let s=`${t}-tone-${l}`;o.push(`<radialGradient id="${s}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${n.matrix.map(f=>f.toFixed(4)).join(" ")})">${di(n.stops)}</radialGradient>`),r.push(`<rect x="${i.x}" y="${i.y}" width="${i.width}" height="${i.height}" fill="url(#${s})"/>`)}),e.segments.length>0&&(r.push('<g fill="none" stroke-linecap="butt">'),e.segments.forEach((n,l)=>{let s=`${t}-rule-${l}`;o.push(`<linearGradient id="${s}" gradientUnits="userSpaceOnUse" x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}">${di(n.stops)}</linearGradient>`),r.push(`<line x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}" stroke="url(#${s})" stroke-width="${n.widthPx.toFixed(3)}"/>`)}),r.push("</g>")),e.dots.length>0){r.push('<g stroke="none">');for(let n of e.dots)r.push(`<circle cx="${n.cx.toFixed(2)}" cy="${n.cy.toFixed(2)}" r="${n.r.toFixed(3)}" fill="${n.color}"/>`);r.push("</g>")}return'<g class="cellucid-studio-backdrop">'+(o.length>0?`<defs>${o.join("")}</defs>`:"")+r.join("")+"</g>"}a(pi,"renderSvgStudioBackdrop");function Ql(e,t){if(t===void 0)return e;let[o,r,i]=yn(e);return`rgba(${o}, ${r}, ${i}, ${t})`}a(Ql,"canvasColor");function mi({ctx:e,model:t}){e.save();let{rect:o}=t;for(let r of t.gradients){e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.transform(...r.matrix);let i=e.createRadialGradient(0,0,0,0,0,1);for(let n of r.stops)i.addColorStop(n.offset,Ql(n.color,n.opacity));e.fillStyle=i,e.fill(),e.restore()}e.lineCap="butt";for(let r of t.segments){let i=e.createLinearGradient(r.x1,r.y1,r.x2,r.y2);for(let n of r.stops)i.addColorStop(n.offset,n.color);e.beginPath(),e.moveTo(r.x1,r.y1),e.lineTo(r.x2,r.y2),e.strokeStyle=i,e.lineWidth=r.widthPx,e.stroke()}for(let r of t.dots)e.beginPath(),e.arc(r.cx,r.cy,r.r,0,Math.PI*2),e.fillStyle=r.color,e.fill();e.restore()}a(mi,"drawCanvasStudioBackdrop");var ec=.35,tc=.16,oc=.6,rc=.58,nc=.5,ac=.18,ic=.65,sc=.32,lc=.03,cc=.55,fc=.55,Pr=Object.freeze([.2126,.7152,.0722]),uc=5,dc=.5,hc=.5*1.2,pc=1.4,mc=1.55,yc=-.2,bc=.05,gc=.01,xc=Object.freeze(["x","y","z"]),wc=Object.freeze([Object.freeze({key:"bottom",fixedAxis:1,fixedSign:-1,axisA:0,axisB:2}),Object.freeze({key:"top",fixedAxis:1,fixedSign:1,axisA:0,axisB:2}),Object.freeze({key:"back",fixedAxis:2,fixedSign:-1,axisA:0,axisB:1}),Object.freeze({key:"front",fixedAxis:2,fixedSign:1,axisA:0,axisB:1}),Object.freeze({key:"left",fixedAxis:0,fixedSign:-1,axisA:1,axisB:2}),Object.freeze({key:"right",fixedAxis:0,fixedSign:1,axisA:1,axisB:2})]),vc=0,Ac=1,Ec=2,_c=3;function Mc(e,t,o){let r=Math.max(0,Math.min(1,(o-e)/(t-e)));return r*r*(3-2*r)}a(Mc,"smoothstep");function Lr(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(Lr,"mixRgb");function qt(e,t){if(!Array.isArray(e)&&!(e instanceof Float32Array)||e.length!==3||Array.from(e).some(o=>!Number.isFinite(o)||o<0||o>1))throw new TypeError(`${t} must contain exactly three 0..1 numbers.`);return[e[0],e[1],e[2]]}a(qt,"assertRgb01");function Tc(e,t){let o=Math.round(e/t);if(o<1||Math.abs(o*t-e)>1e-6)throw new RangeError("Reference grid spacing must divide the grid half-extent exactly.");let r=[];for(let i=-o;i<=o;i++){let n=i===0,l=Math.abs(i)===o,s=i%uc===0,f=vc;n?f=_c:l?f=Ec:s&&(f=Ac),r.push({coordinate:i*t,minor:!0,major:s,frame:l,origin:n,rank:f})}return r}a(Tc,"enumerateRuleCoordinates");function Sc({rule:e,strengths:t,lineWidth:o,lineColor:r,axisColor:i,surfaceRgb:n,effectiveOpacity:l}){let s=[{half:dc,strength:t.minor,axis:!1}];e.major&&s.push({half:hc,strength:t.major,axis:!1}),e.frame&&s.push({half:pc,strength:t.frame,axis:!1}),e.origin&&s.push({half:mc,strength:t.axis,axis:!0});let f=[...new Set(s.map(d=>d.half))].sort((d,p)=>p-d),c=[];for(let d of f){let p=0,g=0;for(let x of s)x.half<d||(x.axis?g=x.strength:p+=x.strength);if(p=Math.min(1,p),p<=0&&g<=0)continue;let u=Lr(n,r,p);g>0&&(u=Lr(u,i,g));let b=Lr(n,u,l);c.push({halfWidthWorld:d*o,color:mt(b)})}return c}a(Sc,"buildRuleBands");function qd({appearance:e,background:t,backgroundColor:o}){if(e==null)return null;let r=[e.surfaceColor[0],e.surfaceColor[1],e.surfaceColor[2]];if(t==="transparent")return Object.freeze({rgb:r,viewerPaper:!1});let i=At(o);if(i===null)throw new TypeError("Reference grid export requires an exact #RRGGBB figure background.");return Object.freeze({rgb:i,viewerPaper:mt(i)===mt(r)})}a(qd,"resolveReferenceGridSurface");function Jd({appearance:e,renderState:t,plotRect:o,crop:r=null,surface:i}){if(e==null||e.kind==="look")return null;if(e.kind==="studio")return hi({appearance:e,renderState:t,plotRect:o,crop:r,surface:i});if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16)throw new TypeError("Reference grid export requires exact 16-value MVP and view matrices.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Reference grid export requires a positive plot rectangle.");let n=qt(i?.rgb,"Reference grid surface color"),l=qt(e.lineColor,"Reference grid line color"),s={x:qt(e.axisColors.x,"Reference grid X-axis color"),y:qt(e.axisColors.y,"Reference grid Y-axis color"),z:qt(e.axisColors.z,"Reference grid Z-axis color")},f=qt(e.surfaceColor,"Reference grid viewer surface color"),d=f[0]*Pr[0]+f[1]*Pr[1]+f[2]*Pr[2]>=fc?1:0,p=e.size,g=e.spacing,u=e.lineWidth,b=e.opacity,x=t.mvpMatrix,h=t.viewMatrix,{toPlot:m}=Go({renderState:t,plotRect:o,crop:r}),E=[-h[2],-h[6],-h[10]],_=Tc(p,g),A=[],w=Math.max(o.width,o.height),F=o.x-w,S=o.x+o.width+w,C=o.y-w,M=o.y+o.height+w;for(let k of wc){let I=[0,0,0];I[k.fixedAxis]=k.fixedSign;let B=E[0]*I[0]+E[1]*I[1]+E[2]*I[2],H=Mc(yc,bc,B);if(H<gc)continue;let N=b*H,U={minor:(ec+tc*d)*N**oc,major:rc*N**nc,frame:ac*N**ic,axis:(sc+lc*d)*N**cc},P=[];for(let[z,L]of[[k.axisA,k.axisB],[k.axisB,k.axisA]])for(let $ of _)P.push({rule:$,constantAxis:z,runningAxis:L});P.sort((z,L)=>z.rule.rank-L.rule.rank);for(let{rule:z,constantAxis:L,runningAxis:$}of P){let G=[0,0,0],W=[0,0,0];G[k.fixedAxis]=k.fixedSign*p,W[k.fixedAxis]=k.fixedSign*p,G[L]=z.coordinate,W[L]=z.coordinate,G[$]=-p,W[$]=p;let fe=at(x,G),ye=at(x,W),Ke=Bo(fe,ye);if(Ke===null)continue;let[Fe,re]=Ke,de=kt(G,W,Fe),ze=kt(G,W,re),Ee=m(at(x,de)),O=m(at(x,ze));if(Ee===null||O===null||Ee.x<F&&O.x<F||Ee.x>S&&O.x>S||Ee.y<C&&O.y<C||Ee.y>M&&O.y>M)continue;let Z=kt(de,ze,.5),Q=s[xc[$]],ne=Sc({rule:z,strengths:U,lineWidth:u,lineColor:l,axisColor:Q,surfaceRgb:n,effectiveOpacity:N});for(let ie of ne){let ae=[...Z],ce=[...Z];ae[L]-=ie.halfWidthWorld,ce[L]+=ie.halfWidthWorld;let J=m(at(x,ae)),Re=m(at(x,ce));if(J===null||Re===null)continue;let Te=Math.hypot(Re.x-J.x,Re.y-J.y);!Number.isFinite(Te)||Te<=0||A.push({x1:Ee.x,y1:Ee.y,x2:O.x,y2:O.y,widthPx:Te,color:ie.color})}}}return A.length===0?null:{kind:"grid",segments:A}}a(Jd,"buildReferenceGridModel");function Qd(e,t){if(e===null)return"";if(e.kind==="studio")return pi(e,t);let o=['<g class="cellucid-reference-grid" fill="none" stroke-linecap="butt">'];for(let r of e.segments)o.push(`<line x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}" stroke="${r.color}" stroke-width="${r.widthPx.toFixed(3)}"/>`);return o.push("</g>"),o.join("")}a(Qd,"renderSvgReferenceGrid");function eh({ctx:e,model:t}){if(t!==null){if(t.kind==="studio"){mi({ctx:e,model:t});return}e.save(),e.lineCap="butt";for(let o of t.segments)e.beginPath(),e.moveTo(o.x1,o.y1),e.lineTo(o.x2,o.y2),e.strokeStyle=o.color,e.lineWidth=o.widthPx,e.stroke();e.restore()}}a(eh,"drawCanvasReferenceGrid");var bi=Object.freeze(["BLEND","CULL_FACE","DEPTH_TEST","DITHER","POLYGON_OFFSET_FILL","RASTERIZER_DISCARD","SAMPLE_ALPHA_TO_COVERAGE","SAMPLE_COVERAGE","SCISSOR_TEST","STENCIL_TEST"]),gi=Symbol("forget"),yi=new WeakMap;function $c(e){let t=new Map,o=new Set;for(let u of bi)Number.isInteger(e[u])&&o.add(e[u]);let r=new Map,i=a(()=>{t.clear(),r.clear()},"forget"),n=a((u,b)=>(r.has(u)||r.set(u,b()),r.get(u)),"read"),l=a((u,b)=>{let x=e[u];typeof x=="function"&&(e[u]=a(function(...m){let E=Reflect.apply(x,e,m);return b(...m),E},"shadowedSetter"))},"wrap");l("enable",u=>{o.has(u)&&t.set(u,!0)}),l("disable",u=>{o.has(u)&&t.set(u,!1)}),l("activeTexture",u=>{r.set("activeTexture",u)});let s=a((u,b)=>{let x=r.get(u);return x===void 0&&(x=b(),r.set(u,x)),x},"kept"),f=a((u,b,x,h,m)=>{u[0]=b,u[1]=x,u[2]=h,u[3]=m},"writeFour");l("viewport",(u,b,x,h)=>{f(s("viewport",()=>new Int32Array(4)),u,b,x,h)}),l("scissor",(u,b,x,h)=>{f(s("scissorBox",()=>new Int32Array(4)),u,b,x,h)}),l("colorMask",(u,b,x,h)=>{f(s("colorMask",()=>new Array(4)),!!u,!!b,!!x,!!h)}),l("clearColor",(u,b,x,h)=>{f(s("clearColor",()=>new Array(4)),Math.fround(u),Math.fround(b),Math.fround(x),Math.fround(h))});let c=a((u,b,x,h)=>{let m=s("blendFunc",()=>({srcRgb:0,dstRgb:0,srcAlpha:0,dstAlpha:0}));m.srcRgb=u,m.dstRgb=b,m.srcAlpha=x,m.dstAlpha=h},"writeBlendFunc");l("blendFunc",(u,b)=>{c(u,b,u,b)}),l("blendFuncSeparate",c);let d=a((u,b)=>{let x=s("blendEquation",()=>({rgb:0,alpha:0}));x.rgb=u,x.alpha=b},"writeBlendEquation");l("blendEquation",u=>{d(u,u)}),l("blendEquationSeparate",d),l("depthMask",u=>{r.set("depthMask",!!u)});let p=a((u,b,x,h,m,E)=>{let _=`generic${b}`,A=r.get(_);A instanceof u||(A=new u(4),r.set(_,A)),f(A,x,h,m,E)},"writeGeneric");return l("vertexAttrib4f",(u,b,x,h,m)=>{p(Float32Array,u,b,x,h,m)}),l("vertexAttribI4i",(u,b,x,h,m)=>{p(Int32Array,u,b,x,h,m)}),l("vertexAttribI4ui",(u,b,x,h,m)=>{p(Uint32Array,u,b,x,h,m)}),Object.freeze({[gi]:i,isEnabled(u){if(!o.has(u))throw new RangeError(`The WebGL state shadow does not track capability 0x${Number(u).toString(16)}.`);return t.has(u)||t.set(u,e.isEnabled(u)===!0),t.get(u)},get activeTexture(){return n("activeTexture",()=>e.getParameter(e.ACTIVE_TEXTURE))},get viewport(){return Int32Array.from(n("viewport",()=>Int32Array.from(e.getParameter(e.VIEWPORT))))},get scissorBox(){return Int32Array.from(n("scissorBox",()=>Int32Array.from(e.getParameter(e.SCISSOR_BOX))))},get colorMask(){return[...n("colorMask",()=>Array.from(e.getParameter(e.COLOR_WRITEMASK),Boolean))]},get clearColor(){return[...n("clearColor",()=>Array.from(e.getParameter(e.COLOR_CLEAR_VALUE)))]},get blendFunc(){return{...n("blendFunc",()=>({srcRgb:e.getParameter(e.BLEND_SRC_RGB),dstRgb:e.getParameter(e.BLEND_DST_RGB),srcAlpha:e.getParameter(e.BLEND_SRC_ALPHA),dstAlpha:e.getParameter(e.BLEND_DST_ALPHA)}))}},get blendEquation(){return{...n("blendEquation",()=>({rgb:e.getParameter(e.BLEND_EQUATION_RGB),alpha:e.getParameter(e.BLEND_EQUATION_ALPHA)}))}},get depthMask(){return n("depthMask",()=>e.getParameter(e.DEPTH_WRITEMASK)===!0)},genericAttribute(u){let b=r.get(`generic${u}`)??Float32Array.of(0,0,0,1);return new b.constructor(b)}})}a($c,"createShadow");function rh(e){let t=Ir(e);t[gi]();for(let o of bi)Number.isInteger(e[o])&&t.isEnabled(e[o]);for(let o of["activeTexture","viewport","scissorBox","colorMask","clearColor","blendFunc","blendEquation","depthMask"])t[o]}a(rh,"primeGlState");function Ir(e){let t=yi.get(e);return t===void 0&&(t=$c(e),yi.set(e,t)),t}a(Ir,"glStateOf");var Bt=`#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec4 u_ndcTransform;
out vec2 v_ndc;
void main() {
  v_ndc = a_corner * u_ndcTransform.xy + u_ndcTransform.zw;
  gl_Position = vec4(a_corner, 1.0, 1.0);
}
`,xi=`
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
`,wi=`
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
`,vi=`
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
`,Nr=`#version 300 es
precision highp float;
uniform int u_face;      // cube face 0..5, or -1 for the periodic tile
uniform float u_size;    // texels per side
out vec4 fragColor;
${xi}
${wi}
${vi}
`,kc=`${Nr}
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
`,Rc=`${Nr}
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
`,Oc=`${Nr}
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
`,Yo=`#version 300 es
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
${xi}
${wi}
${vi}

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
`,Fc=`${Yo}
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
`,zc=`${Yo}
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
`,Cc=`${Yo}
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
`,Pc=`${Yo}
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
`,Lc=`#version 300 es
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
`,Ic=`#version 300 es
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
`,Ai=Object.freeze({"bake:nebula":Object.freeze({vs:Bt,fs:kc}),"bake:abyss":Object.freeze({vs:Bt,fs:Rc}),"bake:aurora":Object.freeze({vs:Bt,fs:Oc}),"draw:nebula":Object.freeze({vs:Bt,fs:Fc}),"draw:atelier":Object.freeze({vs:Bt,fs:zc}),"draw:abyss":Object.freeze({vs:Bt,fs:Cc}),"draw:aurora":Object.freeze({vs:Bt,fs:Pc}),"draw:motes":Object.freeze({vs:Lc,fs:Ic})});var Nc="(prefers-reduced-motion: reduce)",Dr=null;function Ei(){if(Dr!==null)return Dr;if(typeof globalThis.matchMedia!="function")return null;let e=globalThis.matchMedia(Nc);if(e===null||typeof e!="object"||typeof e.matches!="boolean")throw new TypeError("Reduced-motion preference requires an exact MediaQueryList.");return Dr=e,e}a(Ei,"preferenceMedia");function lh(){return Ei()?.matches??!1}a(lh,"prefersReducedMotion");function _i(e){if(typeof e!="function")throw new TypeError("A reduced-motion listener must be a function.");let t=Ei();if(t===null)return()=>{};if(typeof t.addEventListener!="function"||typeof t.removeEventListener!="function")throw new TypeError("Reduced-motion preference requires a MediaQueryList that announces changes.");let o=a(()=>e(t.matches),"onChange");return t.addEventListener("change",o),()=>t.removeEventListener("change",o)}a(_i,"onReducedMotionChange");var Br=9,Vo=10,Jt=11,Bc=Object.freeze([1,1,0,0]),Gc=8,Gr=Symbol("wait"),Ti=131072,jc=1024,Uc=128,Kc=16,Wc=2e3,Ot=512,jr=3200,Zo=Object.freeze({nebula:{bake:"bake:nebula",draw:"draw:nebula",cube:"byte",tile:!0},atelier:{bake:null,draw:"draw:atelier",cube:null,tile:!1,shadow:!0},abyss:{bake:"bake:abyss",draw:"draw:abyss",cube:"byte",tile:!0,motes:!0},aurora:{bake:"bake:aurora",draw:"draw:aurora",cube:"byte",tile:!0}});function Jo(e){let t=Jo.f32??=new Float32Array(1),o=Jo.u32??=new Uint32Array(t.buffer);t[0]=e;let r=o[0],i=r>>>16&32768,n=(r>>>23&255)-127+15,l=r&8388607;if(n<=0)return n<-10?i:(l=(l|8388608)>>1-n,i|l+4096>>13);if(n>=31)return i|31744;let s=l+4096;return s&8388608?(n+=1,n>=31?i|31744:i|n<<10):i|n<<10|s>>13}a(Jo,"halfFromFloat");var Si=64;function*Ur(e,t,o,r,i){if(o<1)return;let n=o*2+1;for(let l=0;l<r;l++){for(let s=0;s<t;s++){let f=s*t,c=0;for(let d=-o;d<=o;d++)c+=e[f+Math.min(t-1,Math.max(0,d))];for(let d=0;d<t;d++){i[f+d]=c/n;let p=Math.min(t-1,d+o+1),g=Math.max(0,d-o);c+=e[f+p]-e[f+g]}(s+1)%Si===0&&(yield)}for(let s=0;s<t;s++){let f=0;for(let c=-o;c<=o;c++)f+=i[Math.min(t-1,Math.max(0,c))*t+s];for(let c=0;c<t;c++){e[c*t+s]=f/n;let d=Math.min(t-1,c+o+1),p=Math.max(0,c-o);f+=i[d*t+s]-i[p*t+s]}(s+1)%Si===0&&(yield)}}}a(Ur,"boxBlur");var qo=Object.freeze({sharp:Object.freeze({share:.035,least:1,cast:!0}),soft:Object.freeze({share:.11,least:2,cast:!0}),occlusion:Object.freeze({share:.16,least:3,cast:!1})}),Qt=3,Kr=a((e,t)=>Math.max(e.least,Math.round(t*e.share)),"shadowBlurRadius");function $i({extent:e,reach:t,size:o}){let r=(.5-Lt)*o,i=0;for(let n of Object.values(qo))for(let l of[0,1]){let s=e[l]+(n.cast?t[l]:0),f=Math.min((r-1-Qt*n.least)/s,(r-1-Qt*.5)/(s+Qt*n.share));i=Math.max(i,o/(2*f))}return i}a($i,"shadowWindowHalf");function Xc(e){if(!(e instanceof Uint8Array))return 0;let t=new Uint32Array(e.buffer,e.byteOffset,e.byteLength>>>2),o=2166136261^e.length;for(let r=0;r<t.length;r++)o=Math.imul(o^t[r],16777619);for(let r=t.length*4;r<e.length;r++)o=Math.imul(o^e[r],16777619);return o>>>0}a(Xc,"visibilitySignature");function ki(e,{invalidate:t,requestFrame:o,prefersReducedMotion:r,readViewSource:i}){let n=a(()=>performance.now(),"now"),l=e.getExtension("KHR_parallel_shader_compile"),s=Math.min(64,e.getParameter(e.ALIASED_POINT_SIZE_RANGE)[1]||64),f=!1,c=null,d=0,p=1,g=!1,u=null,b=0,x=0,h=!1,m=0,E=new Map,_=new Map,A=new Map,w=[],F=[],S=null,C=null,M={slices:0,maxSliceMs:0,totalMs:0};function k(){S!==null||f||(typeof requestIdleCallback=="function"?(C="idle",S=requestIdleCallback(B,{timeout:120})):(C="timeout",S=setTimeout(B,4)))}a(k,"scheduleSlice");function I(){S!==null&&(C==="idle"?cancelIdleCallback(S):clearTimeout(S),S=null)}a(I,"cancelSlice");function B(){if(S=null,f||w.length===0)return;let y=n(),v=!1;for(;w.length>0;){let R=w[0],j=n(),K;try{K=R.iterator.next()}catch(ke){w.shift(),console.error(`[backdrop-looks] ${R.name} failed:`,ke);continue}let se=n()-j;if(R.cpuMs+=se,R.units+=1,se>R.maxUnitMs&&(R.maxUnitMs=se,R.maxUnitStage=R.stage),!K.done&&K.value===Gr){v=!0;break}if(K.done&&(w.shift(),R.doneAt=n(),F.push({name:R.name,units:R.units,cpuMs:+R.cpuMs.toFixed(2),maxUnitMs:+R.maxUnitMs.toFixed(2),maxUnitStage:R.maxUnitStage,wallMs:+(R.doneAt-R.startedAt).toFixed(1)}),F.length>40&&F.shift()),n()-y>=Gc)break}let T=n()-y;M.slices+=1,M.totalMs+=T,M.maxSliceMs=Math.max(M.maxSliceMs,T),w.length>0&&(v?(C="timeout",S=setTimeout(B,1)):k())}a(B,"runSlice");function H(y,v,T=!1){let R={name:y,iterator:null,cpuMs:0,units:0,maxUnitMs:0,maxUnitStage:null,stage:"start",startedAt:n(),doneAt:null,cancelled:!1};return R.iterator=v(R),T?w.unshift(R):w.push(R),k(),R}a(H,"enqueue");function N(y){if(y==null)return;y.cancelled=!0;let v=w.indexOf(y);v>=0&&w.splice(v,1)}a(N,"cancelJob");let U=e.createVertexArray(),P=e.createBuffer();e.bindVertexArray(U),e.bindBuffer(e.ARRAY_BUFFER,P),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);function z(){let y=new Float32Array(jr*4),v=1234567,T=a(()=>(v=Math.imul(v^v>>>15,2246822507)^Math.imul(v^v>>>13,3266489909),v^=v>>>16,(v>>>0)/4294967296),"random");for(let K=0;K<jr;K++)y[K*4]=T()*2-1,y[K*4+1]=T()*2-1,y[K*4+2]=T()*2-1,y[K*4+3]=T();let R=e.createVertexArray(),j=e.createBuffer();return e.bindVertexArray(R),e.bindBuffer(e.ARRAY_BUFFER,j),e.bufferData(e.ARRAY_BUFFER,y,e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,4,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null),m+=y.byteLength,{vao:R,buffer:j,bytes:y.byteLength}}a(z,"createMotes");function L(y){y.motes!==null&&(e.deleteVertexArray(y.motes.vao),e.deleteBuffer(y.motes.buffer),m-=y.motes.bytes,y.motes=null)}a(L,"releaseMotes");let $=Ir(e);function G(){return{framebuffer:e.getParameter(e.DRAW_FRAMEBUFFER_BINDING),viewport:$.viewport,program:e.getParameter(e.CURRENT_PROGRAM),vao:e.getParameter(e.VERTEX_ARRAY_BINDING),blend:$.isEnabled(e.BLEND),depth:$.isEnabled(e.DEPTH_TEST),scissor:$.isEnabled(e.SCISSOR_TEST),scissorBox:$.scissorBox,cull:$.isEnabled(e.CULL_FACE),activeTexture:$.activeTexture}}a(G,"saveState");function W(y){e.bindFramebuffer(e.DRAW_FRAMEBUFFER,y.framebuffer),e.viewport(y.viewport[0],y.viewport[1],y.viewport[2],y.viewport[3]),e.useProgram(y.program),e.bindVertexArray(y.vao),(y.blend?e.enable:e.disable).call(e,e.BLEND),(y.depth?e.enable:e.disable).call(e,e.DEPTH_TEST),(y.scissor?e.enable:e.disable).call(e,e.SCISSOR_TEST),e.scissor(y.scissorBox[0],y.scissorBox[1],y.scissorBox[2],y.scissorBox[3]),(y.cull?e.enable:e.disable).call(e,e.CULL_FACE),e.activeTexture(y.activeTexture)}a(W,"restoreState");function fe(y){let v=E.get(y);if(v)return v;let T=Ai[y],R=e.createShader(e.VERTEX_SHADER);e.shaderSource(R,T.vs),e.compileShader(R);let j=e.createShader(e.FRAGMENT_SHADER);e.shaderSource(j,T.fs),e.compileShader(j);let K=e.createProgram();return e.attachShader(K,R),e.attachShader(K,j),e.bindAttribLocation(K,0,y==="draw:motes"?"a_seed":"a_corner"),e.linkProgram(K),v={key:y,program:K,vs:R,fs:j,ready:!1,failed:!1,uniforms:new Map,startedAt:n(),readyAt:0},E.set(y,v),v}a(fe,"startProgram");function ye(y){if(y.ready||y.failed)return!0;if(l&&!e.getProgramParameter(y.program,l.COMPLETION_STATUS_KHR))return!1;if(!e.getProgramParameter(y.program,e.LINK_STATUS))return y.failed=!0,console.error(`[backdrop-looks] ${y.key} failed to link:`,e.getProgramInfoLog(y.program),e.getShaderInfoLog(y.vs),e.getShaderInfoLog(y.fs)),!0;let v=e.getProgramParameter(y.program,e.ACTIVE_UNIFORMS);for(let T=0;T<v;T++){let R=e.getActiveUniform(y.program,T),j=R.name.replace(/\[0\]$/,"");y.uniforms.set(j,e.getUniformLocation(y.program,R.name))}return y.ready=!0,y.readyAt=n(),!0}a(ye,"pollProgram");function*Ke(y){let v=y.map(fe);for(;!v.every(ye);)yield Gr;return v}a(Ke,"awaitPrograms");function Fe(y,v){let T=e.createTexture();return e.activeTexture(e.TEXTURE0+v),e.bindTexture(y,T),T}a(Fe,"createTexture");function re(y){let v=_.get(y);return v||(v={family:y,cube:null,cubeSize:0,candidateCube:null,tile:null,ready:!1,job:null,framebuffer:null,motes:null,stats:null},_.set(y,v)),v}a(re,"familyState");function*de(y,v,T){let R=v;for(T.stage="band-wait";;){let j=fn(e,y),K=n();if(j)return e.deleteSync(y),T.stage="bands",R-v+(K-R)/2;R=K,yield Gr}}a(de,"awaitFence");function*ze(y,v,T,R,j,K,se,ke){for(let D=0;D<j;D+=K){if(se.cancelled)return!1;let Ce=Math.min(K,j-D),Le=n(),_e=G();e.bindFramebuffer(e.DRAW_FRAMEBUFFER,y.framebuffer),T>=0?e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+T,R,0):e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,R,0),e.viewport(0,0,j,j),e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.disable(e.CULL_FACE),e.enable(e.SCISSOR_TEST),e.scissor(0,D,j,Ce),e.useProgram(v.program),e.uniform1i(v.uniforms.get("u_face"),T),e.uniform1f(v.uniforms.get("u_size"),j),e.bindVertexArray(U),e.drawArrays(e.TRIANGLES,0,3),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,null,0),T<0&&D+Ce>=j&&(e.activeTexture(e.TEXTURE0+Vo),e.bindTexture(e.TEXTURE_2D,R),e.generateMipmap(e.TEXTURE_2D));let dt=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0);e.flush(),W(_e),ke.issueMs+=n()-Le;let Xe=yield*de(dt,Le,se);ke.gpuMs+=Xe,ke.maxBandMs=Math.max(ke.maxBandMs,Xe),ke.texels+=j*Ce,ke.bands+=1}return!0}a(ze,"bakeTarget");function Ee(y,v){let T=v===null?Ti:Math.min(Ti,Kc/v);return Math.max(1,Math.min(y,Math.floor(T/y)))}a(Ee,"rowsPerBandFor");function O(y){let v=Fe(e.TEXTURE_CUBE_MAP,Br);return e.texStorage2D(e.TEXTURE_CUBE_MAP,1,e.RGBA8,y,y),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),v}a(O,"createCube");function*Z(y,v){let T=Zo[y],R=re(y),j={family:y,startedAt:v.startedAt,programsReadyMs:0,levels:[],cubeSize:0,texelRateMs:null,readyMs:0,wallMs:0,cpuMs:0,bytes:0};R.stats=j;let K=[T.draw];T.bake&&K.push(T.bake),T.motes&&K.push("draw:motes"),v.stage="compile";let se=yield*Ke(K);if(v.stage="allocate",j.programsReadyMs=n()-v.startedAt,!se.some(ke=>ke.failed)){if(T.motes&&(R.motes??=z(),j.motesBytes=R.motes.bytes),T.bake){let ke=E.get(T.bake),D=Math.round(Ot*Ot*4*4/3),Ce=a(Me=>({size:Me,bands:0,gpuMs:0,maxBandMs:0,issueMs:0,texels:0,wallMs:0}),"newLevel"),Le=null;R.framebuffer??=e.createFramebuffer();let _e=Uc,dt=G(),Xe=O(_e);W(dt),yield,v.stage="bands";let He=Ce(_e),Ye=n();for(let Me=0;Me<6;Me++)if(!(yield*ze(R,ke,Me,Xe,_e,Ee(_e,Le),v,He))){tt(e,Xe);return}He.wallMs=n()-Ye,j.levels.push(He),Le=He.gpuMs/He.texels,j.texelRateMs=Le,R.cube=Xe,R.cubeSize=_e,j.cubeSize=_e,j.bytes=_e*_e*6*4+D,m+=j.bytes;let ht=G();R.tile=Fe(e.TEXTURE_2D,Vo),e.texStorage2D(e.TEXTURE_2D,Math.log2(Ot)+1,e.RGBA8,Ot,Ot),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT),W(ht),yield;let it=Ce(Ot),ft=n();if(!(yield*ze(R,ke,-1,R.tile,Ot,Ee(Ot,Le),v,it)))return;for(it.wallMs=n()-ft,j.tile=it,j.readyMs=n()-v.startedAt,R.ready=!0,p+=1,t(),ae();_e<jc;){let Me=_e*2;if(Le*Me*Me*6>Wc)break;let ho=G();Xe=O(Me),W(ho),R.candidateCube=Xe,yield,He=Ce(Me);let zt=n(),st=!0;for(let Gt=0;Gt<6&&st;Gt++)st=yield*ze(R,ke,Gt,Xe,Me,Ee(Me,Le),v,He);if(!st){tt(e,Xe),R.candidateCube=null;return}He.wallMs=n()-zt,j.levels.push(He),Le=He.gpuMs/He.texels,j.texelRateMs=Le,tt(e,R.cube),R.cube=Xe,R.candidateCube=null,m+=Me*Me*6*4-_e*_e*6*4,j.bytes+=Me*Me*6*4-_e*_e*6*4,_e=Me,R.cubeSize=_e,j.cubeSize=_e,p+=1,t()}j.wallMs=n()-v.startedAt,j.cpuMs=v.cpuMs,R.job=null;return}j.wallMs=n()-v.startedAt,j.cpuMs=v.cpuMs,R.ready=!0,R.job=null,p+=1,t(),ae()}}a(Z,"bakeFamily");function Q(y){let v=re(y);return v.ready||v.job!==null||(v.job=H(`bake ${y}`,T=>Z(y,T),!0)),v}a(Q,"ensureFamily");function ne(y){for(let[v,T]of _)v!==y&&(N(T.job),T.job=null,(T.cube||T.tile)&&(m-=T.stats?.bytes??0),T.cube&&tt(e,T.cube),T.candidateCube&&tt(e,T.candidateCube),T.tile&&tt(e,T.tile),T.framebuffer&&e.deleteFramebuffer(T.framebuffer),L(T),T.cube=null,T.cubeSize=0,T.candidateCube=null,T.tile=null,T.framebuffer=null,T.ready=!1);(y===null||!Zo[y].shadow)&&Fi()}a(ne,"evictFamiliesExcept");let ie=new Set;function ae(){for(let y of[...ie])y.check()&&(ie.delete(y),y.resolve())}a(ae,"notifyReady");function ce(y){let v=A.get(y);return v||(v={generation:-1,tints:null,tintLook:null,tintJob:null,shadowKey:null,checkedKey:null,shadowJob:null,shadowTexture:null,shadowSpare:null,shadowPacked:null,shadowWindow:[0,0,1],shadowStats:null},A.set(y,v)),v}a(ce,"paneState");function J(y){return y.defaultTints.map(v=>wr(v,.85))}a(J,"lookTintsLinear");function*Re(y,v,T,R){let j=ce(y),K=J(T);if(v!==null&&v.colors instanceof Uint8Array&&v.colors.length>0){let se=da(v.colors,v.visibility,3,65536);if(yield,R.cancelled)return;if(se.colors.length>0){let ke=T.tone==="dark"?.8:.6;K=[0,1,2].map(D=>wr(se.colors[Math.min(D,se.colors.length-1)],ke))}}j.tints=K,j.tintLook=T.id,j.tintJob=null,ae(),p+=1,t()}a(Re,"computeTints");function Te(y,v){return y.tints===null||y.tintLook!==v.id?null:y.tints}a(Te,"currentTints");function*he(y,v,T,R,j,K){let se=ce(y),ke=n(),D=so;K.stage="shadow-allocate";let Ce=new Float32Array(D*D),Le=new Float32Array(D*D),_e=new Float32Array(D*D),dt=new Float32Array(D*D),{positions:Xe,dimension:He,visibility:Ye}=v,ht=Math.floor(Xe.length/He),it,ft,oe,Me,Ft,ho=0,zt=R?Math.max(T.extentZ*2+lo,lo):Math.max(T.extentY*2+.12,.12);if(R){let me=[-.45,.55,.7];Me=-me[0]/me[2],Ft=-me[1]/me[2],ho=T.stageZ-T.extentZ-lo,it=T.stageX,ft=T.centerY,oe=$i({extent:[T.extentX,T.extentY],reach:[Math.abs(Me)*zt,Math.abs(Ft)*zt],size:D})}else Me=-Wt[0]/Wt[1],Ft=-Wt[2]/Wt[1],it=T.stageX,ft=T.stageZ,oe=$i({extent:[T.extentX,T.extentZ],reach:[Math.abs(Me)*zt,Math.abs(Ft)*zt],size:D});let st=D/(2*oe),Gt=it-oe,Hr=ft-oe,po=Math.max(1,Math.floor(ht/2e6)),Yr=4e4,Vr=0;K.stage="shadow-splat";for(let me=0;me<ht;me+=Yr*po){let nt=Math.min(ht,me+Yr*po);for(let Je=me;Je<nt;Je+=po){let bt=Ye===null||Ye[Je]!==0?1:0;if(bt<=0)continue;let jt=Je*He,Qe=Xe[jt],to=He>1?Xe[jt+1]:0,qr=He>2?Xe[jt+2]:0,Jr,Qr,oo,bo,go;R?(oo=qr-ho,bo=Qe,go=to):(oo=to-T.floorY,bo=Qe,go=qr),Jr=bo+Me*oo,Qr=go+Ft*oo,Vr+=bt;let er=Math.min(1,Math.max(0,oo/zt)),xo=(Jr-Gt)*st-.5,wo=(Qr-Hr)*st-.5,gt=Math.floor(xo),xt=Math.floor(wo);if(gt>=0&&xt>=0&&gt<D-1&&xt<D-1){let vo=xo-gt,Ao=wo-xt,wt=xt*D+gt,Eo=bt*(1-er),_o=bt*er,en=(1-vo)*(1-Ao),tn=vo*(1-Ao),on=(1-vo)*Ao,rn=vo*Ao;Ce[wt]+=Eo*en,Ce[wt+1]+=Eo*tn,Ce[wt+D]+=Eo*on,Ce[wt+D+1]+=Eo*rn,Le[wt]+=_o*en,Le[wt+1]+=_o*tn,Le[wt+D]+=_o*on,Le[wt+D+1]+=_o*rn}xo=(bo-Gt)*st,wo=(go-Hr)*st,gt=xo|0,xt=wo|0,gt>=0&&xt>=0&&gt<D&&xt<D&&(_e[xt*D+gt]+=bt*Math.exp(-er*2.2))}if(yield,K.cancelled)return}if(K.stage="shadow-blur",yield*Ur(Ce,D,Kr(qo.sharp,st),Qt,dt),K.cancelled||(yield*Ur(Le,D,Kr(qo.soft,st),Qt,dt),K.cancelled)||(yield*Ur(_e,D,Kr(qo.occlusion,st),Qt,dt),K.cancelled))return;let Zr=a(me=>{let nt=0;for(let Qe=0;Qe<me.length;Qe++)me[Qe]>nt&&(nt=me[Qe]);if(!(nt>0))return 1;let Je=new Uint32Array(1024),bt=0;for(let Qe=0;Qe<me.length;Qe++){let to=me[Qe];to>0&&(Je[Math.min(1023,Math.floor(to/nt*1024))]+=1,bt+=1)}let jt=bt*.97;for(let Qe=0;Qe<1024;Qe++)if(jt-=Je[Qe],jt<=0)return(Qe+1)/1024*nt;return nt},"percentile");for(let me=0;me<Ce.length;me++)Ce[me]+=Le[me]*.8;K.stage="shadow-normalise";let Ii=Zr(Ce);yield;let Ni=Zr(_e);yield;let mo=new Uint16Array(D*D*2),yo=64;K.stage="shadow-pack";for(let me=0;me<D;me+=yo){let nt=Math.min(D,me+yo)*D;for(let Je=me*D;Je<nt;Je++)mo[Je*2]=Jo(1-Math.exp(-1.4*Ce[Je]/Ii)),mo[Je*2+1]=Jo(1-Math.exp(-1.2*_e[Je]/Ni));if(yield,K.cancelled)return}if(K.cancelled)return;K.stage="shadow-upload";let eo=se.shadowSpare;if(eo===null){let me=G();eo=Fe(e.TEXTURE_2D,Jt),e.texStorage2D(e.TEXTURE_2D,1,e.RG16F,D,D),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),W(me),m+=D*D*4,se.shadowSpare=eo,yield}for(let me=0;me<D;me+=yo){if(K.cancelled)return;let nt=Math.min(yo,D-me),Je=G();e.activeTexture(e.TEXTURE0+Jt),e.bindTexture(e.TEXTURE_2D,eo),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texSubImage2D(e.TEXTURE_2D,0,0,me,D,nt,e.RG,e.HALF_FLOAT,mo.subarray(me*D*2,(me+nt)*D*2)),W(Je),yield}K.cancelled||(se.shadowSpare=se.shadowTexture,se.shadowTexture=eo,se.shadowWindow=[it,ft,oe],se.shadowPacked=mo,se.shadowKey=j,ae(),se.shadowJob=null,se.shadowStats={points:ht,visible:Math.round(Vr),stride:po,wallMs:n()-ke,cpuMs:K.cpuMs},p+=1,t())}a(he,"bakeShadow");function we(y,v,T,R){let j=ce(y),K=i(y),se=K===null?0:K.generation;if((se!==j.generation||j.tintLook!==v.id)&&j.tintJob===null&&(j.generation=se,j.tintJob=H(`tints ${y}`,ke=>Re(y,K,v,ke))),Zo[v.program].shadow&&K!==null&&K.positions.length>0){j.positionsRef!==K.positions&&(j.positionsRef=K.positions,j.positionsEpoch=(j.positionsEpoch??0)+1);let ke=[j.positionsEpoch,K.positions.length,K.dimension,R?1:0,T.floorY.toFixed(5),T.stageX.toFixed(5),T.stageZ.toFixed(5)].join("|"),D=`${ke}|${se}`;if(D!==j.checkedKey){j.checkedKey=D,N(j.shadowJob);let Ce={...T};j.shadowJob=H(`shadow ${y}`,function*(Le){Le.stage="shadow-signature";let _e=`${ke}|${Xc(K.visibility)}`;if(yield,!Le.cancelled){if(_e===j.shadowKey){j.shadowJob=null;return}yield*he(y,K,Ce,R,_e,Le)}})}}return j}a(we,"syncPane");function Ie(){return g&&c!==null&&!r()&&(typeof document>"u"||document.visibilityState!=="hidden")&&(c==="nebula"||c==="aurora-dark"||c.startsWith("abyss"))}a(Ie,"ambientWanted");function Ne(){if(u=null,!Ie())return;let y=n();b+=Math.min(.1,(y-x)/1e3),x=y,p+=1,h=!0,o(),u=setTimeout(Ne,1e3/30)}a(Ne,"tickAmbient");function ve(){Ie()?u===null&&(x=n(),u=setTimeout(Ne,1e3/30)):u!==null&&(clearTimeout(u),u=null)}a(ve,"syncAmbient");let be=a(()=>ve(),"onVisibility");typeof document<"u"&&document.addEventListener("visibilitychange",be);let Be=_i(a(()=>{ve(),r()&&d<1&&Pe()&&(d=1,p+=1,t())},"onReducedMotion"));function De(y){let v=y===null?null:y;if(v!==null&&!Kt(v))throw new TypeError(`Unknown backdrop look "${y}".`);if(v===c)return;let T=c===null?null:yt[c].program;if(c=v,p+=1,v!==null){let R=yt[v].program;ne(R),d=Q(R).ready&&T===R?1:0}else ne(null),d=0;ve()}a(De,"setLook");function Pe(){if(c===null)return!1;let y=_.get(yt[c].program);return y!==void 0&&y.ready}a(Pe,"isLookReady");function X(y){h=!1,c!==null&&Pe()&&d<1&&(d=r()?1:Math.min(1,d+y/.35),p+=1)}a(X,"advance");function ee(){return c===null?null:Pe()&&d<1?"backdrop-fade":null}a(ee,"frameCause");function ge(){return h&&u!==null?"backdrop-motion":null}a(ge,"motionCause");function Y(y,v,T){let R=y.uniforms.get(v);R!==void 0&&e.uniform3f(R,T[0],T[1],T[2])}a(Y,"setUniform3");function V(y,v,T){let R=y.uniforms.get(v);R!==void 0&&e.uniform1f(R,T)}a(V,"setUniform1");function $e(y,v,T){let R=y.uniforms.get(v);R!==void 0&&e.uniform4f(R,T[0],T[1],T[2],T[3])}a($e,"setUniform4");let te=null,pe=null,le=0;function xe(){te!==null&&tt(e,te),m-=le,te=null,pe=null,le=0}a(xe,"releaseFrozenShadow");function We(y){return y===null?{texture:null,window:[0,0,1],ready:!1}:(pe!==y.packed&&(te===null?(te=Fe(e.TEXTURE_2D,Jt),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)):(e.activeTexture(e.TEXTURE0+Jt),e.bindTexture(e.TEXTURE_2D,te)),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texImage2D(e.TEXTURE_2D,0,e.RG16F,y.size,y.size,0,e.RG,e.HALF_FLOAT,y.packed),pe=y.packed,m+=y.size*y.size*4-le,le=y.size*y.size*4),{texture:te,window:y.window,ready:!0})}a(We,"frozenShadow");let Ge=[[0,0,0],[0,0,0],[0,0,0]];function Oi(y){if(f||c===null)return!1;let v=yt[c],T=v.program,R=_.get(T),j=Zo[T],K=y.frozen??null,se=K===null?we(y.viewId,v,y.geometry,y.planar===1):null,ke=K===null?d:1;if(!R||!R.ready||ke<=0)return!1;let D=E.get(j.draw);if(!D||!D.ready)return!1;let Ce=y.ndcTransform??Bc,Le=K===null?b:K.time,_e=K!==null?K.tints:Te(se,v)??J(v);for(let oe=0;oe<3;oe++)Ge[oe][0]=_e[oe][0],Ge[oe][1]=_e[oe][1],Ge[oe][2]=_e[oe][2];let dt=$.isEnabled(e.BLEND),Xe=$.isEnabled(e.DEPTH_TEST),He=$.activeTexture,Ye=y.geometry;e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.depthMask(!1),e.useProgram(D.program),e.uniformMatrix4fv(D.uniforms.get("u_invMvp"),!1,y.invMvp),e.uniform3f(D.uniforms.get("u_eye"),y.eye[0],y.eye[1],y.eye[2]),V(D,"u_pixelRatio",y.pixelRatio);let ht=D.uniforms.get("u_viewport");ht!==void 0&&e.uniform2f(ht,y.viewportWidth,y.viewportHeight),V(D,"u_glowCenterX",y.glowCenterX),V(D,"u_opacity",ke),$e(D,"u_ndcTransform",Ce);let it=v.surface;if(Y(D,"u_surface",[it[0]/255,it[1]/255,it[2]/255]),V(D,"u_planar",y.planar),Y(D,"u_stageCenter",[Ye.stageX,Ye.centerY,Ye.stageZ]),Y(D,"u_stageExtent",[Ye.extentX,Ye.extentY,Ye.extentZ]),V(D,"u_floorY",Ye.floorY),V(D,"u_time",Le),V(D,"u_ambient",K===null?u!==null?1:0:K.ambient),V(D,"u_dark",v.tone==="dark"?1:0),Y(D,"u_tint0",Ge[0]),Y(D,"u_tint1",Ge[1]),Y(D,"u_tint2",Ge[2]),R.cube){e.activeTexture(e.TEXTURE0+Br),e.bindTexture(e.TEXTURE_CUBE_MAP,R.cube);let oe=D.uniforms.get("u_sky");oe!==void 0&&e.uniform1i(oe,Br)}if(R.tile){e.activeTexture(e.TEXTURE0+Vo),e.bindTexture(e.TEXTURE_2D,R.tile);let oe=D.uniforms.get("u_tile");oe!==void 0&&e.uniform1i(oe,Vo)}if(j.shadow){let oe=K===null?{texture:se.shadowTexture,window:se.shadowWindow,ready:se.shadowTexture!==null&&se.shadowKey!==null}:We(K.shadow);e.activeTexture(e.TEXTURE0+Jt),e.bindTexture(e.TEXTURE_2D,oe.texture);let Me=D.uniforms.get("u_shadow");Me!==void 0&&e.uniform1i(Me,Jt),Y(D,"u_shadowWindow",oe.window),V(D,"u_shadowReady",oe.ready?1:0),Y(D,"u_keyLight",Wt),V(D,"u_paperGap",lo)}e.bindVertexArray(U),e.drawArrays(e.TRIANGLES,0,3);let ft=null;if(j.motes&&R.motes!==null){let oe=E.get("draw:motes");if(oe&&oe.ready){let Me=$.blendFunc;ft=[Me.srcRgb,Me.dstRgb,Me.srcAlpha,Me.dstAlpha],e.useProgram(oe.program),e.enable(e.BLEND),v.tone==="dark"?e.blendFuncSeparate(e.ONE,e.ONE,e.ZERO,e.ONE):e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE),e.uniformMatrix4fv(oe.uniforms.get("u_mvp"),!1,y.mvp),Y(oe,"u_eye",y.eye),Y(oe,"u_stageCenter",[Ye.stageX,Ye.centerY,Ye.stageZ]),Y(oe,"u_stageExtent",[Ye.extentX,Ye.extentY,Ye.extentZ]),V(oe,"u_projScale",y.projection[5]),V(oe,"u_viewportHeight",y.viewportHeight),V(oe,"u_pixelRatio",y.pixelRatio),V(oe,"u_time",Le),$e(oe,"u_ndcTransform",Ce),V(oe,"u_planar",y.planar),V(oe,"u_dark",v.tone==="dark"?1:0),V(oe,"u_opacity",ke),V(oe,"u_maxPointSize",s),Y(oe,"u_tint0",Ge[0]),Y(oe,"u_tint1",Ge[1]),e.bindVertexArray(R.motes.vao),e.drawArrays(e.POINTS,0,jr)}}return e.bindVertexArray(null),e.depthMask(!0),(dt?e.enable:e.disable).call(e,e.BLEND),ft!==null&&e.blendFuncSeparate(...ft),(Xe?e.enable:e.disable).call(e,e.DEPTH_TEST),e.activeTexture(He),!0}a(Oi,"draw");function Wr(y,v){N(v.shadowJob),v.shadowJob=null;for(let T of[v.shadowTexture,v.shadowSpare])T!==null&&(tt(e,T),m-=so*so*4);v.shadowTexture=null,v.shadowSpare=null,v.shadowPacked=null,v.shadowKey=null,v.checkedKey=null,v.positionsRef=null,v.shadowStats=null,Qo.delete(y)}a(Wr,"releaseShadow");function Fi(){for(let[y,v]of A)Wr(y,v);xe()}a(Fi,"releaseShadows");function zi(y){let v=A.get(y);v&&(N(v.tintJob),Wr(y,v),A.delete(y))}a(zi,"forgetView");function Xr(y){if(!f){f=!0,I(),w.length=0,u!==null&&clearTimeout(u),u=null,typeof document<"u"&&document.removeEventListener("visibilitychange",be),Be();for(let v of ie)v.reject(new Error("Backdrop look renderer disposed."));if(ie.clear(),!!y){for(let v of E.values())ro(e,v.program),e.deleteShader(v.vs),e.deleteShader(v.fs);for(let v of _.values())v.cube&&tt(e,v.cube),v.candidateCube&&tt(e,v.candidateCube),v.tile&&tt(e,v.tile),v.framebuffer&&e.deleteFramebuffer(v.framebuffer),L(v);for(let v of A.values())v.shadowTexture&&tt(e,v.shadowTexture),v.shadowSpare&&tt(e,v.shadowSpare);te&&tt(e,te),e.deleteVertexArray(U),e.deleteBuffer(P)}}}a(Xr,"teardown");function Ci(){let y={};for(let[T,R]of _)y[T]={ready:R.ready,...R.stats??{}};let v={};for(let[T,R]of A)v[T]=R.shadowStats;return{activeId:c,opacity:d,version:p,textureBytes:m,jobsQueued:w.length,jobHistory:F.slice(),slices:{...M},families:y,shadows:v,ambient:u!==null,parallelCompile:l!==null,programs:[...E.values()].map(T=>({key:T.key,ready:T.ready,failed:T.failed,compileMs:T.readyAt?T.readyAt-T.startedAt:null}))}}a(Ci,"getDiagnostics");function Pi(y){if(c===null)return null;let v=yt[c],T=A.get(y)??null,R=(T&&Te(T,v))??null,j=v.program==="atelier"?T?.shadowPacked??null:null,K=u!==null?1:0,se=Qo.get(y);if(se!==void 0&&se.id===c&&se.tintsRef===R&&se.packed===j&&se.state.time===b&&se.state.ambient===K)return se.state;let ke=R??J(v),D=Object.freeze({id:c,tints:Object.freeze(ke.map(Ce=>Object.freeze([Ce[0],Ce[1],Ce[2]]))),time:b,ambient:K,shadow:j===null?null:Object.freeze({packed:j,window:Object.freeze([...T.shadowWindow]),size:so})});return Qo.set(y,{id:c,tintsRef:R,packed:j,state:D}),D}a(Pi,"getExportState");let Qo=new Map;function Li(){let y=a(()=>Pe(),"check");return y()?Promise.resolve():new Promise((v,T)=>ie.add({check:y,resolve:v,reject:T}))}return a(Li,"whenReady"),{setLook:De,advance:X,getExportState:Pi,whenReady:Li,frameCause:ee,motionCause:ge,draw:Oi,forgetView:zi,dispose:a(()=>Xr(!0),"dispose"),abandon:a(()=>Xr(!1),"abandon"),isActive:a(()=>c!==null,"isActive"),setAmbientMotion(y){g=y===!0,ve()},getDiagnostics:Ci}}a(ki,"createBackdropLookRenderer");var uo=null;function Hc(){if(uo!==null&&!uo.gl.isContextLost())return uo;if(typeof document>"u")throw new Error("Figure export needs a document to draw the background look.");let e=document.createElement("canvas");e.width=1,e.height=1;let t=e.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,preserveDrawingBuffer:!0});if(!t)throw new Error("Figure export needs WebGL2 to draw the background look.");let o=ki(t,{invalidate:a(()=>{},"invalidate"),prefersReducedMotion:a(()=>!0,"prefersReducedMotion"),readViewSource:a(()=>null,"readViewSource")});return uo={canvas:e,gl:t,renderer:o},uo}a(Hc,"getSharedContext");function Yc(e){let t=new Float32Array(16),o=e[0],r=e[1],i=e[2],n=e[3],l=e[4],s=e[5],f=e[6],c=e[7],d=e[8],p=e[9],g=e[10],u=e[11],b=e[12],x=e[13],h=e[14],m=e[15],E=o*s-r*l,_=o*f-i*l,A=o*c-n*l,w=r*f-i*s,F=r*c-n*s,S=i*c-n*f,C=d*x-p*b,M=d*h-g*b,k=d*m-u*b,I=p*h-g*x,B=p*m-u*x,H=g*m-u*h,N=E*H-_*B+A*I+w*k-F*M+S*C;if(!Number.isFinite(N)||Math.abs(N)<1e-30)return null;let U=1/N;return t[0]=(s*H-f*B+c*I)*U,t[1]=(i*B-r*H-n*I)*U,t[2]=(x*S-h*F+m*w)*U,t[3]=(g*F-p*S-u*w)*U,t[4]=(f*k-l*H-c*M)*U,t[5]=(o*H-i*k+n*M)*U,t[6]=(h*A-b*S-m*_)*U,t[7]=(d*S-g*A+u*_)*U,t[8]=(l*B-s*k+c*C)*U,t[9]=(r*k-o*B-n*C)*U,t[10]=(b*F-x*A+m*E)*U,t[11]=(p*A-d*F-u*E)*U,t[12]=(s*M-l*I-f*C)*U,t[13]=(o*I-r*M+i*C)*U,t[14]=(x*_-b*w-h*E)*U,t[15]=(d*w-p*_+g*E)*U,t}a(Yc,"invert4");async function Ri({renderState:e,width:t,height:o,ndcTransform:r,pixelScale:i,signal:n=null}){let l=e?.backdrop?.look??null;if(l===null||!Kt(l.id))throw new TypeError("Figure export render state names no background look.");if(!(Number.isInteger(t)&&t>0&&Number.isInteger(o)&&o>0))throw new TypeError("Figure export background-look raster needs a positive integer size.");let{canvas:s,gl:f,renderer:c}=Hc();c.setLook(l.id),await c.whenReady(),hn(n);let d=Math.min(f.getParameter(f.MAX_RENDERBUFFER_SIZE),...f.getParameter(f.MAX_VIEWPORT_DIMS)),p=Math.min(1,d/t,d/o),g=Math.max(1,Math.floor(t*p)),u=Math.max(1,Math.floor(o*p));s.width=g,s.height=u,f.viewport(0,0,g,u);let b=Float32Array.from(e.mvpMatrix),x=Yc(b);if(x===null)throw new Error("Figure export cannot draw the background look: the camera is singular.");let h=e.backdrop,m=i*p;if(!c.draw({viewId:"figure-export",invMvp:x,mvp:b,projection:Float32Array.from(e.projectionMatrix),eye:Float32Array.from(e.cameraPosition),pixelRatio:h.pixelRatio*m,glowCenterX:h.glowCenterX,viewportWidth:e.viewportWidth*m,viewportHeight:e.viewportHeight*m,planar:h.planarity>=.5?1:0,geometry:h,ndcTransform:r,frozen:l}))throw new Error(`Figure export could not draw the "${l.id}" background look.`);let _=document.createElement("canvas");_.width=t,_.height=o;let A=_.getContext("2d");return A.imageSmoothingEnabled=!0,A.imageSmoothingQuality="high",A.drawImage(s,0,0,t,o),_}a(Ri,"renderBackdropLookRaster");function Mh(e,t,o){return e?.kind==="look"&&t?.viewerPaper===!0&&o?.backdrop?.look!=null}a(Mh,"figureDrawsBackdropLook");function Vc({renderState:e,plotRect:t,crop:o=null}){let{source:r,scale:i}=Et({renderState:e,plotRect:t,crop:o}),n=r.viewportWidth,l=r.viewportHeight;return{ndcTransform:[r.width/n,r.height/l,2*(r.x+r.width/2)/n-1,1-2*(r.y+r.height/2)/l],viewportPerPlot:1/i}}a(Vc,"resolveBackdropLookPlacement");async function Zc({renderState:e,plotRect:t,crop:o=null,width:r,height:i,signal:n=null}){let{ndcTransform:l,viewportPerPlot:s}=Vc({renderState:e,plotRect:t,crop:o}),f=r/t.width/s;return Ri({renderState:e,width:r,height:i,ndcTransform:l,pixelScale:f,signal:n})}a(Zc,"renderBackdropLookForPlot");function Th(e,t){return`<image class="cellucid-backdrop-look" x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}" href="${e}" preserveAspectRatio="none"/>`}a(Th,"renderSvgBackdropLookImage");var ct={key:null,canvas:null,pending:null};function Sh({renderState:e,plotRect:t,crop:o,width:r,height:i},n){let l=e.backdrop.look,s=JSON.stringify([l.id,l.tints,l.time,l.shadow?.window??null,Array.from(e.mvpMatrix),e.viewportWidth,e.viewportHeight,t,o,r,i]);return ct.key===s&&ct.canvas!==null?ct.canvas:(ct.pending!==s&&(ct.pending=s,Zc({renderState:e,plotRect:t,crop:o,width:r,height:i}).then(f=>{ct.pending===s&&(ct.key=s,ct.canvas=f,ct.pending=null,n())}).catch(f=>{ct.pending===s&&(ct.pending=null),console.warn("[FigureExport] Background-look preview failed:",f)})),null)}a(Sh,"peekBackdropLookPreview");export{rh as a,Ir as b,et as c,mr as d,_t as e,Ze as f,jf as g,yr as h,io as i,Uf as j,ra as k,Kf as l,na as m,aa as n,Kt as o,ua as p,lh as q,_i as r,ki as s,zn as t,Cn as u,ko as v,sr as w,uf as x,df as y,hf as z,xf as A,Gn as B,Un as C,Wn as D,wf as E,Xn as F,Hn as G,Yn as H,qc as I,ji as J,ut as K,Jc as L,Qc as M,ef as N,Xi as O,tf as P,ia as Q,Hf as R,Ms as S,Yf as T,ca as U,ru as V,nu as W,cr as X,Tf as Y,Sf as Z,gs as _,$f as $,qn as aa,dr as ba,Nf as ca,Df as da,ba as ea,Zs as fa,gu as ga,xu as ha,wu as ia,Js as ja,vu as ka,Au as la,Tu as ma,Bu as na,Gu as oa,La as pa,Na as qa,td as ra,od as sa,Ol as ta,Ba as ua,Wa as va,ud as wa,dd as xa,_d as ya,Zl as za,Od as Aa,Fd as Ba,Dd as Ca,Bd as Da,qd as Ea,Jd as Fa,Qd as Ga,eh as Ha,Mh as Ia,Zc as Ja,Th as Ka,Sh as La};
