import{b as q,c as Q}from"./chunk.AL2K2IQY.js";import{e as K}from"./chunk.XZ74K7CF.js";import{b as V}from"./chunk.SNVVQTGX.js";import{C as k,la as H,y as M,z as S}from"./chunk.B3JNRQUH.js";import{A as g}from"./chunk.EGI63DP7.js";import{a as o}from"./chunk.BLB2Q6XA.js";var Z=`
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
`;function ve(e,r,t){let n=Math.max(t-r,1e-4);return e*e*.6*Math.LOG2E/n}o(ve,"fogScale");function Ke(e,r,t,n,a,u){r!==null&&e.uniform1f(r,a),t!==null&&e.uniform1f(t,ve(n,a,u))}o(Ke,"writeFogUniforms");function qe(e){return e*(.1+.9*e)}o(qe,"fogOpacityAt");var ee=`
// The texel of item \`index\` in a linear texture (rendering/linear-texture.js):
// shape.x = log2(width), shape.y = rows per layer. (\`layout\` is a GLSL
// keyword, which Firefox's compiler rejects as a name.)
ivec3 linearTexel(int index, ivec2 shape) {
  int row = index >> shape.x;
  int layer = row / shape.y;
  return ivec3(index & ((1 << shape.x) - 1), row - layer * shape.y, layer);
}
`;function J(e){return 31-Math.clz32(e)}o(J,"floorLog2");function Ae(e,r,t){if(!Number.isSafeInteger(e)||e<0)throw Object.assign(new RangeError(`Linear texture item count must be a non-negative safe integer, not ${e}.`),{code:"linear-texture-item-count"});if(!Number.isSafeInteger(r)||r<=0)throw Object.assign(new RangeError("Linear texture needs a positive MAX_TEXTURE_SIZE."),{code:"linear-texture-max-size"});if(!Number.isSafeInteger(t)||t<=0)throw Object.assign(new RangeError("Linear texture needs a positive MAX_ARRAY_TEXTURE_LAYERS."),{code:"linear-texture-max-layers"});let n=Math.max(1,e),a=J(r),u=n<=1?0:J(n-1)+1,c=Math.min(a,u),i=Math.ceil(n/2**c),f=i===1?n:2**c,s=Math.ceil(i/r);if(s>t)throw Object.assign(new RangeError(`${S(e,"item")} need ${s} texture layers; this GPU allows ${t}.`),{code:"linear-texture-layers-exceeded"});let l=Math.ceil(i/s);if(n>2**31-1)throw Object.assign(new RangeError(`${S(e,"item")} exceed the shader's integer index range.`),{code:"linear-texture-index-range"});return Object.freeze({itemCount:e,width:f,widthShift:c,rowsPerLayer:l,layers:s,rows:i,texels:f*l*s})}o(Ae,"planLinearTexture");function rr(e,r){if(!Number.isSafeInteger(r)||r<0||r>e.texels)throw Object.assign(new RangeError(`A linear texture of ${S(e.texels,"texel")} cannot hold ${Number.isSafeInteger(r)?S(r,"item"):String(r)}.`),{code:"linear-texture-capacity"});return Object.freeze({...e,itemCount:r,rows:Math.ceil(Math.max(1,r)/e.width)})}o(rr,"resizedLinearPlan");function tr(e,r){let t=V(e);return Ae(r,t.limit(e.MAX_TEXTURE_SIZE),t.limit(e.MAX_ARRAY_TEXTURE_LAYERS))}o(tr,"planLinearTextureFor");function or(e,r,t){let n=e.TEXTURE_2D_ARRAY;e.texParameteri(n,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(n,e.TEXTURE_MAG_FILTER,e.NEAREST),e.texParameteri(n,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(n,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),e.texStorage3D(n,1,r,t.width,t.rowsPerLayer,t.layers)}o(or,"allocateLinearTexture");function nr(e,r,t,n,a,u,c=0,i=r.rows){let f=r.itemCount,s=r.width,l=Math.min(i,Math.ceil(f/s)),d=a.length>=l*s*u?l:Math.floor(f/s),_=0,h=Math.max(0,c);for(;h<l;){let x=Math.floor(h/r.rowsPerLayer),b=Math.min(l,(x+1)*r.rowsPerLayer),L=h-x*r.rowsPerLayer,y=Math.min(b,d);if(h<y){let P=h*s*u,Se=y*s*u;e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,L,x,s,y-h,1,t,n,a,P),_+=(Se-P)*a.BYTES_PER_ELEMENT,h=y;continue}let m=f-h*s,p=h*s*u,E=p+m*u;e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,L,x,m,1,1,t,n,a,p),_+=(E-p)*a.BYTES_PER_ELEMENT,h+=1}return _}o(nr,"writeLinearTextureRows");function ir(e,r,t,n,a,u,c,i,f=0){if(!(Number.isSafeInteger(c)&&Number.isSafeInteger(i)&&c>=0&&i>=c&&i<=r.itemCount))throw Object.assign(new RangeError(`Linear texture items [${c}, ${i}) are outside its ${r.itemCount}.`),{code:"linear-texture-range"});if(!(Number.isSafeInteger(f)&&f>=0&&f<=c&&(i-f)*u<=a.length))throw Object.assign(new RangeError(`Linear texture items [${c}, ${i}) are not all in data holding items from ${f}.`),{code:"linear-texture-data-range"});let s=r.width,l=0,d=c,_=o((h,x)=>{let b=Math.floor(h/s),L=Math.floor(b/r.rowsPerLayer);e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,h-b*s,b-L*r.rowsPerLayer,L,x,1,1,t,n,a,(h-f)*u),l+=x*u*a.BYTES_PER_ELEMENT},"writeRun");if(d%s!==0&&d<i){let h=Math.min(i,(Math.floor(d/s)+1)*s)-d;_(d,h),d+=h}for(;i-d>=s;){let h=d/s,x=Math.floor(h/r.rowsPerLayer),b=Math.min(Math.floor((i-d)/s),(x+1)*r.rowsPerLayer-h);e.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,h-x*r.rowsPerLayer,x,s,b,1,t,n,a,(d-f)*u),l+=b*s*u*a.BYTES_PER_ELEMENT,d+=b*s}return d<i&&_(d,i-d),l}o(ir,"writeLinearTextureItems");function ar(e,r,t){r!==null&&e.uniform2i(r,t.widthShift,t.rowsPerLayer)}o(ar,"setLinearLayoutUniform");var Te=3e38,re=`
// A cell its embedding does not place (rendering/unplaced-positions.js):
// rejected before rasterization.
bool isUnplacedPosition(vec3 position) { return abs(position.x) > 1.0e38; }
`;function fr(e,r){return te(e,r,Te)}o(fr,"positionsForGpu");function dr(e,r){return te(e,r,0)}o(dr,"vectorsForGpu");function te(e,r,t){if(K(e,r)===0)return e;let n=H(Float32Array,e.length);n.set(e);for(let a=0;a<n.length;a+=r){let u=n[a];u!==u&&n.fill(t,a,a+r)}return n}o(te,"rowsForGpu");function O(e,r){return e instanceof Error?e:new Error(r)}o(O,"asError");function w(e,r,t){try{r()}catch(n){e.push(O(n,t))}}o(w,"attemptCleanup");function v(e,r){throw e.length===1?e[0]:new AggregateError(e,r)}o(v,"throwTransactionFailure");function oe(e,r,t){let n=null;try{if(n=e.createShader(r),!n)throw Object.assign(new Error("Required WebGL shader allocation failed."),{code:"gpu-shader-creation"});if(e.shaderSource(n,t),e.compileShader(n),!e.getShaderParameter(n,e.COMPILE_STATUS)){let a=e.getShaderInfoLog(n);throw Object.assign(new Error(`Could not compile shader:
`+a),{code:"gpu-shader-compile"})}return n}catch(a){let u=[O(a,"WebGL shader creation failed with a non-Error value.")];n&&w(u,()=>e.deleteShader(n),"WebGL shader rollback failed with a non-Error value."),v(u,"WebGL shader creation and rollback failed.")}}o(oe,"createShader");function ie(e,r,t,n,a){let u=null,c=null,i=null;try{if(u=oe(e,e.VERTEX_SHADER,r),c=oe(e,e.FRAGMENT_SHADER,t),i=e.createProgram(),!i)throw Object.assign(new Error("Could not allocate the required WebGL program."),{code:"gl-program-allocation"});if(e.attachShader(i,u),e.attachShader(i,c),n(i),e.linkProgram(i),!e.getProgramParameter(i,e.LINK_STATUS)){let _=e.getProgramInfoLog(i);throw Object.assign(new Error(`${a}:
${_}`),{code:"gpu-program-link"})}let f=[],s=u;u=null,w(f,()=>e.deleteShader(s),"WebGL vertex-shader cleanup failed with a non-Error value.");let l=c;if(c=null,w(f,()=>e.deleteShader(l),"WebGL fragment-shader cleanup failed with a non-Error value."),f.length>0){let _=i;i=null,w(f,()=>e.deleteProgram(_),"WebGL program rollback failed with a non-Error value."),v(f,"WebGL program linked but shader cleanup failed.")}let d=i;return i=null,d}catch(f){let s=[O(f,"WebGL program creation failed with a non-Error value.")];i&&w(s,()=>e.deleteProgram(i),"WebGL program rollback failed with a non-Error value."),c&&w(s,()=>e.deleteShader(c),"WebGL fragment-shader rollback failed with a non-Error value."),u&&w(s,()=>e.deleteShader(u),"WebGL vertex-shader rollback failed with a non-Error value."),v(s,"WebGL program creation and rollback failed.")}}o(ie,"createLinkedProgram");var D=new WeakSet,ae=new WeakMap,F=new WeakMap;function _r(e){let r=e.getExtension("KHR_parallel_shader_compile");return ae.set(e,r),r!==null}o(_r,"enableParallelCompile");function Pe(e,r){e.linkProgram(r),D.add(r)}o(Pe,"startLink");function se(e,r){let t=ae.get(e)??null;return t===null||!!e.getProgramParameter(r,t.COMPLETION_STATUS_KHR)}o(se,"linkIsSettled");function Oe(e,r){let t=!!e.getProgramParameter(r,e.LINK_STATUS);return D.delete(r),t}o(Oe,"readLinkStatus");function le(e,r){if(!D.has(r)||se(e,r)){e.deleteProgram(r);return}let t=F.get(e);t===void 0&&(t={programs:new Set,scheduled:!1},F.set(e,t)),t.programs.add(r),ce(e,t)}o(le,"deleteWhenLinked");function ce(e,r){r.scheduled||(r.scheduled=!0,$(()=>Ie(e,r)))}o(ce,"scheduleLinkedProgramDeletion");function Ie(e,r){r.scheduled=!1,e.isContextLost()&&r.programs.clear();for(let t of r.programs)se(e,t)&&(r.programs.delete(t),e.deleteProgram(t));r.programs.size>0&&ce(e,r)}o(Ie,"deleteLinkedPrograms");function Er(e){F.get(e)?.programs.clear()}o(Er,"forgetHeldPrograms");function $(e){typeof requestAnimationFrame=="function"?requestAnimationFrame(e):setTimeout(e,16)}o($,"onNextFrame");function Ne(e,r){r!==null&&(e.getParameter(e.CURRENT_PROGRAM)===r&&e.useProgram(null),le(e,r))}o(Ne,"deleteProgramReleasingUse");var ue=new WeakSet;function Ce(e,r){r!=null&&(e.deleteTexture(r),ue.add(r))}o(Ce,"deleteTextureTracked");function xr(e){return e!==null&&ue.has(e)?null:e}o(xr,"restorableTexture");function br(e,r,t){return typeof t?.delete=="function"&&t.gl===e?t.deleted!==!0:typeof e[r]=="function"?e[r](t):!0}o(br,"isGlObjectAlive");function wr(e,r,t){typeof t?.delete=="function"&&t.gl===e?t.delete():r==="deleteProgram"?Ne(e,t):r==="deleteTexture"?Ce(e,t):e[r](t)}o(wr,"deleteGlObject");function gr(e,r,t){return ie(e,r,t,()=>{},"Could not link program")}o(gr,"createProgram");function Lr(e,r,t,n,a=void 0){let u=a??e.INTERLEAVED_ATTRIBS;return ie(e,r,t,c=>e.transformFeedbackVaryings(c,n,u),"Could not link transform feedback program")}o(Lr,"createTransformFeedbackProgram");function Rr(e,r){let t=new Map,n=[],a=o((i,f)=>{let s=`${i}:${f}`,l=t.get(s);if(l!==void 0)return l;if(l=e.createShader(i),!l)throw Object.assign(new Error("Required WebGL shader allocation failed."),{code:"gpu-shader-creation"});return t.set(s,l),e.shaderSource(l,f),e.compileShader(l),l},"shaderOf"),u=o((i,f)=>{for(let[s,l,d]of[[e.VERTEX_SHADER,i.vs,"vertex"],[e.FRAGMENT_SHADER,i.fs,"fragment"]]){let _=t.get(`${s}:${l}`);if(!e.getShaderParameter(_,e.COMPILE_STATUS))return`Could not compile the ${i.label} ${d} shader:
${e.getShaderInfoLog(_)}`}return`Could not link the ${i.label} program:
${e.getProgramInfoLog(f)}`},"diagnose");try{for(let i of r){let f=a(e.VERTEX_SHADER,i.vs),s=a(e.FRAGMENT_SHADER,i.fs),l=e.createProgram();if(!l)throw Object.assign(new Error("Could not allocate the required WebGL program."),{code:"gl-program-allocation"});n.push(l),e.attachShader(l,f),e.attachShader(l,s),i.varyings&&e.transformFeedbackVaryings(l,i.varyings,i.bufferMode??e.INTERLEAVED_ATTRIBS),Pe(e,l)}r.forEach((i,f)=>{if(!Oe(e,n[f]))throw Object.assign(new Error(u(i,n[f])),{code:"gpu-program-link"})})}catch(i){let f=[O(i,"WebGL program batch failed with a non-Error value.")];for(let s of n)w(f,()=>le(e,s),"WebGL program rollback failed with a non-Error value.");for(let s of t.values())w(f,()=>e.deleteShader(s),"WebGL shader rollback failed with a non-Error value.");v(f,"WebGL program batch creation and rollback failed.")}let c=[];for(let i of t.values())w(c,()=>e.deleteShader(i),"WebGL shader cleanup failed with a non-Error value.");if(c.length>0){for(let i of n)w(c,()=>e.deleteProgram(i),"WebGL program rollback failed with a non-Error value.");v(c,"WebGL programs linked but shader cleanup failed.")}return n}o(Rr,"createProgramBatch");function yr(e){e.enable(e.BLEND),e.blendEquation(e.FUNC_ADD),e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA)}o(yr,"configureStraightAlphaBlending");var Me=50,Sr=8;function fe(e,{presented:r=!1}={}){let t=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0);return t===null?null:(r||e.flush(),{sync:t,polls:0,replacements:0,callsSincePoll:0})}o(fe,"placeFence");function W(e,r){if(r===null||r.sync===null)return!0;if(r.callsSincePoll+=1,r.callsSincePoll<2**r.replacements)return!1;if(r.callsSincePoll=0,e.clientWaitSync(r.sync,0,0)!==e.TIMEOUT_EXPIRED)return!0;if(r.polls+=1,r.polls<Me)return!1;let t=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0);return e.deleteSync(r.sync),r.sync=t,r.polls=0,r.replacements+=1,t===null?!0:(e.flush(),!1)}o(W,"fenceHasPassed");function I(e,r){r===null||r.sync===null||(e.deleteSync(r.sync),r.sync=null)}o(I,"deleteFence");var ne=16777216;function vr(e,r,t){let n=0;for(let a=0;a<t;a+=ne)e.drawArrays(e.POINTS,r+a,Math.min(ne,t-a)),n++;return n}o(vr,"drawPointsInSegments");function Ar(e,r,t){if(!t)throw new g("gl-attribute-release","A vertex attribute is released onto a buffer the vertex array may keep, never onto none.");e.bindBuffer(e.ARRAY_BUFFER,t),e.vertexAttribPointer(r,1,e.UNSIGNED_BYTE,!1,0,0),e.disableVertexAttribArray(r),e.bindBuffer(e.ARRAY_BUFFER,null)}o(Ar,"releaseVertexAttribute");function Tr(e,r,t,n,a){e.bindBuffer(e.ARRAY_BUFFER,t),e.enableVertexAttribArray(r),e.vertexAttribPointer(r,1,e.UNSIGNED_BYTE,!0,n,a)}o(Tr,"bindByteAttribute");var ke=typeof ResizeObserverEntry=="function"&&"devicePixelContentBoxSize"in ResizeObserverEntry.prototype;function G(e,r){let t=e.getBoundingClientRect();return{width:Math.max(0,Math.round(t.right*r)-Math.round(t.left*r)),height:Math.max(0,Math.round(t.bottom*r)-Math.round(t.top*r))}}o(G,"snappedDevicePixelSize");function Pr(e,r=null){let t=window.devicePixelRatio||1,n=e.clientWidth,a=e.clientHeight,u=G(e,t),c=u.width,i=u.height,f=Object.freeze({get cssHeight(){return a},get cssWidth(){return n},get height(){return i},get width(){return c}}),s=null,l=null,d=new Set,_=!0,h=o(()=>{t=window.devicePixelRatio||1;let m=G(e,t);c=m.width,i=m.height,r?.()},"updateDimensions"),x=o(m=>{if(!_)return;let p=m[0];t=window.devicePixelRatio||1,n=p.contentRect.width,a=p.contentRect.height;let E=G(e,t);c=E.width,i=E.height,r?.()},"handleResize"),b=o(m=>{m.mediaQuery.removeEventListener("change",m.handler),d.delete(m)},"retireDprRegistration"),L=o(()=>{if(!_)return;let m=window.devicePixelRatio||1,p={handler:null,mediaQuery:window.matchMedia(`(resolution: ${m}dppx)`)};p.handler=()=>{!_||l!==p||(h(),L())},d.add(p);try{p.mediaQuery.addEventListener("change",p.handler)}catch(E){try{b(p)}catch(P){throw new AggregateError([E,P],"Canvas DPR-listener setup and rollback both failed.")}throw E}l=p;for(let E of d)if(E!==p)try{b(E)}catch{}},"armDprMonitor"),y=o(()=>{_=!1,l=null;let m=[];if(s!==null)try{s.disconnect(),s=null}catch(p){m.push(p)}for(let p of d)try{b(p)}catch(E){m.push(E)}if(m.length>0)throw new AggregateError(m,`Canvas resize subscription retains ${m.length} pending cleanup failure(s).`)},"disconnectResizeSources");try{s=new ResizeObserver(x),s.observe(e,ke?{box:"device-pixel-content-box"}:void 0),L()}catch(m){let p=[];try{y()}catch(E){p.push(E)}throw p.length>0?new AggregateError([m,...p],"Canvas resize-observer construction and rollback both failed."):m}return{getSize(){return(e.width!==c||e.height!==i)&&(e.width=c,e.height=i),f},disconnect(){y()}}}o(Pr,"createCanvasResizeObserver");var de=.5,Ge=160;function Cr(e,r){return e/Math.max(2*Math.tan(r*.5),1e-6)*.01}o(Cr,"pointScaleFor");function U(e,r){if(!(Number.isFinite(e)&&e>0))throw new g("point-pixel-ratio",`${r} must be a positive pixel ratio (drawn pixels per CSS pixel); received ${String(e)}.`);return e}o(U,"requirePointPixelRatio");function Mr(e){let r=e.getParameter(e.ALIASED_POINT_SIZE_RANGE),t=Array.isArray(r)||ArrayBuffer.isView(r)?Number(r[1]):Number.NaN;return Number.isFinite(t)&&t>0?t:null}o(Mr,"gpuPointSizeMax");function kr(e,r,t=Ge){if(U(r,"The point sprite cap's pixel ratio"),!(e===null||Number.isFinite(e)&&e>0))throw new g("point-gpu-max",`The point sprite cap needs the GPU's largest point or null; received ${String(e)}.`);let n=t*r;return e===null?n:Math.min(n,e)}o(kr,"pointSpriteCap");function Gr(e,{pointSize:r,pointScale:t,sizeAttenuation:n,pointSizeMax:a,pixelRatio:u}){let c=r*t/Math.max(e,.001),i=r*u*(1-n)+c*n;return Math.min(Math.max(i,de),a)}o(Gr,"pointSpriteSize");var he=`
// Point sprite sizing, shared by every point shader (rendering/point-sprite.js).
// The point size: CSS pixels (times a figure export's raster scale).
uniform float u_pointSize;
// Drawn pixels per CSS pixel: the plain part of the sprite is
// u_pointSize CSS pixels; the perspective part follows the drawn viewport.
uniform float u_pointPixelRatio;
// The largest sprite this pass draws, in the pixels it draws into: the
// viewer's cap (rendering/point-sprite.js, bounded by the GPU), times a
// figure export's raster scale.
uniform float u_pointSizeMax;
uniform float u_sizeAttenuation;
// Pixels per world unit of point size at unit eye depth:
// viewportHeight / (2 tan(fov / 2)) * 0.01.
uniform float u_pointScale;

float pointSpriteSizeOf(float pointSize, float eyeDepth) {
  float perspectiveSize = (pointSize * u_pointScale) / max(eyeDepth, 0.001);
  return clamp(mix(pointSize * u_pointPixelRatio, perspectiveSize, u_sizeAttenuation), ${de.toFixed(1)}, u_pointSizeMax);
}

float pointSpriteSize(float eyeDepth) {
  return pointSpriteSizeOf(u_pointSize, eyeDepth);
}
`,pe=`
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

// The sprite coordinate (-1 to 1, y down as gl_PointCoord's) at the centre of
// the pixel, wherever in it the GPU shades: gl_PointCoord and gl_FragCoord are
// read at the same place, and the sprite spans 2 * radiusPx pixels.
vec2 spriteCoordAtPixelCentre(float radiusPx) {
  vec2 toCentre = floor(gl_FragCoord.xy) + 0.5 - gl_FragCoord.xy;
  return gl_PointCoord * 2.0 - 1.0 + vec2(toCentre.x, -toCentre.y) / radiusPx;
}
`;var Fe=37442,_e=32,N="WebGLContextLostError";function zr(e){return e instanceof Error&&e.name===N}o(zr,"isContextLostError");var Ee="WebGLContextRefusedError";function Br(e){let r=Object.assign(new Error(`${e} got no WebGL2 context from the browser.`),{code:"webgl-context-refused"});return r.name=Ee,r}o(Br,"contextRefusedError");function jr(e){return e instanceof Error&&e.name===Ee}o(jr,"isContextRefusedError");function z(e){let r=Object.assign(new Error(`${e} cannot continue after its WebGL context was lost.`),{code:"webgl-context-lost"});return r.name=N,r}o(z,"contextLostError");function Xr(e,r){if(typeof e.isContextLost=="function"&&e.isContextLost())throw z(r)}o(Xr,"requireLiveContext");function De(e){for(let r=0;r<_e&&e.getError()!==e.NO_ERROR;r++);}o(De,"drainWebGLErrors");function C(e,r){if(e===null||typeof e!="object"||typeof e.getError!="function"||!Number.isInteger(e.NO_ERROR))throw new g("webgl-error-boundary",`${r} requires a complete WebGL error boundary.`);if(typeof e.isContextLost=="function"&&e.isContextLost())throw z(r);let t=[];for(let a=0;a<_e;a++){let u=e.getError();if(u===e.NO_ERROR||t.includes(u))break;t.push(u)}let n=typeof e.CONTEXT_LOST_WEBGL=="number"?e.CONTEXT_LOST_WEBGL:Fe;if(t.includes(n))throw z(r);return t}o(C,"takePendingWebGLErrors");function Yr(e,r){xe(e,r,C(e,r))}o(Yr,"settleEarlierWebGLErrors");function Vr(e,r){let t=C(e,r);return t.includes(e.OUT_OF_MEMORY)?!0:(xe(e,r,t),!1)}o(Vr,"takeRefusedMemory");function xe(e,r,t){t.length===0||Ue(e,t[0])||ge(`WebGL ${k(t.length,"error")} ${t.map(n=>B(e,n)).join(", ")} was pending when ${r} began: a call made before it did.`)}o(xe,"settleEarlierCodes");function Hr(e,r){let t=C(e,r);if(t.length>0)throw be(e,r,t)}o(Hr,"requireCleanWebGLState");function be(e,r,t){return Object.assign(new Error(`${r} encountered WebGL ${k(t.length,"error")} `+t.map(n=>`0x${n.toString(16)}`).join(", ")+"."+ze(e)),{code:"webgl-error"})}o(be,"webGLErrorFailure");function $e({picture:e,width:r,height:t,code:n}){return Object.assign(new RangeError(`${e} is ${M(r)}×${M(t)} px, more than this graphics card has memory for; choose a smaller size or a lower DPI.`),{code:n})}o($e,"pictureMemoryRefusal");function Kr(e,r){let t=C(e,r.picture);if(t.length!==0)throw t.some(n=>n===e.OUT_OF_MEMORY||n===e.INVALID_FRAMEBUFFER_OPERATION)?$e(r):be(e,r.picture,t)}o(Kr,"requirePictureDrawn");function B(e,r){let t=["INVALID_ENUM","INVALID_VALUE","INVALID_OPERATION","OUT_OF_MEMORY","INVALID_FRAMEBUFFER_OPERATION"].find(n=>e[n]===r);return`0x${r.toString(16)}${t?` (${t})`:""}`}o(B,"describeWebGLError");var R=new WeakMap;function We(e,r){if(typeof r?.onError!="function"||typeof r.label!="string")throw new g("webgl-deferred-check","A deferred WebGL error check needs a label and an onError.");let t=fe(e);if(t===null){let a=e.getError();a!==e.NO_ERROR&&Y(e,[{...r,fence:null}],a);return}let n=R.get(e);n===void 0&&(n={batches:[],scheduled:!1},R.set(e,n)),n.batches.push({...r,fence:t}),X(e,n)}o(We,"deferWebGLErrorCheck");var A=new WeakMap;function qr(e,r){r===null?A.delete(e):A.set(e,r)}o(qr,"setFrameOwner");function Qr(e,{label:r,owner:t,framebuffers:n,onError:a}){let u=A.get(e);We(e,{label:r,owner:t,readAfter:u?.frameOnGpu(),onError(c){a(c),A.get(e)?.redraw()},diagnose(){let c=n();if(c.length===0)return;let i=e.getParameter(e.DRAW_FRAMEBUFFER_BINDING),f=e.getParameter(e.READ_FRAMEBUFFER_BINDING),s=e.FRAMEBUFFER_COMPLETE;for(let l=0;l<c.length&&s===e.FRAMEBUFFER_COMPLETE;l++)e.bindFramebuffer(e.FRAMEBUFFER,c[l]),s=e.checkFramebufferStatus(e.FRAMEBUFFER);if(e.bindFramebuffer(e.DRAW_FRAMEBUFFER,i),e.bindFramebuffer(e.READ_FRAMEBUFFER,f),s!==e.FRAMEBUFFER_COMPLETE)throw Object.assign(new Error(`${r} is incomplete (status 0x${s.toString(16)})`),{code:"gpu-framebuffer-incomplete"})}})}o(Qr,"deferFramebufferCheck");function Zr(e,r){let t=R.get(e);if(t===void 0)return;let n=[];for(let a of t.batches)r===void 0||a.owner===r?I(e,a.fence):n.push(a);t.batches=n}o(Zr,"cancelDeferredWebGLErrorChecks");function Ue(e,r){let t=R.get(e);if(t===void 0||t.batches.length===0)return!1;let n=t.batches;return t.batches=[],Y(e,n,r),!0}o(Ue,"claimWebGLErrorForDeferredChecks");function ze(e){let r=R.get(e)?.batches??[];return r.length===0?"":` Checks deferred after ${r.map(t=>t.label).join("; ")} were still outstanding: the error may be theirs.`}o(ze,"outstandingDeferredChecksNote");function X(e,r){if(r.scheduled)return;r.scheduled=!0,$(o(()=>Be(e,r),"poll"))}o(X,"scheduleDeferredPoll");function Be(e,r){r.scheduled=!1,we(e,r)&&X(e,r)}o(Be,"pollDeferredChecks");function Jr(e){let r=R.get(e);r===void 0||r.batches.length===0||we(e,r)&&X(e,r)}o(Jr,"readDeferredWebGLErrorChecks");function et(e){return(R.get(e)?.batches.length??0)>0}o(et,"hasDeferredWebGLErrorChecks");function rt(e){let r=R.get(e);return Object.freeze({labels:Object.freeze((r?.batches??[]).map(t=>t.label)),pollArmed:r?.scheduled??!1})}o(rt,"describeDeferredWebGLErrorChecks");function we(e,r){if(r.batches.length===0)return!1;if(typeof e.isContextLost=="function"&&e.isContextLost())return r.batches=[],!1;if(r.batches.some(a=>typeof a.readAfter=="function"&&a.readAfter()!==!0)||A.get(e)?.idle()===!1||!W(e,r.batches[0].fence))return!0;let t=1;for(;t<r.batches.length&&W(e,r.batches[t].fence);)t++;let n=e.getError();if(n===e.NO_ERROR)for(let a of r.batches.splice(0,t))I(e,a.fence);else{let a=r.batches;r.batches=[],Y(e,a,n)}return r.batches.length>0}o(we,"readDeferredChecks");function Y(e,r,t){for(let l of r)I(e,l.fence);De(e);let n=`a deferred check after ${r.map(l=>l.label).join("; ")}`,a=null,u=null,c=[];for(let l of r){if(typeof l.diagnose!="function"){c.push(l.label);continue}try{l.diagnose()===!1&&c.push(l.label)}catch(d){a=l,u=d;break}}if(a!==null){let l=u.webglError===t?"":`, which read WebGL error ${B(e,t)}`,d=Object.assign(new Error(`${u.message} (found by ${n}${l}).`,{cause:u}),{code:u.code??"webgl-error"});u.name===N&&(d.name=N),a.onError(d);return}let i=r.length-c.length,f=`${n} read WebGL error ${B(e,t)}`+(c.length>0?`; ${c.join("; ")} could not be run again (what ${c.length===1?"it":"they"} wrote or read is gone)`:"")+(i>0?`; run again with every call checked, ${i===r.length?"none":"none of the others"} raised it`:"");if(c.length===0){ge(`${f}: a call made after them did.`);return}(r.find(l=>c.includes(l.label))??r[0]).onError(Object.assign(new Error(`${f}.`),{code:"webgl-error"}))}o(Y,"reportDeferredFailure");var me=!1,j=null;function tt(e){if(typeof e!="function")throw new g("webgl-error-notice","sayUnattributedWebGLErrorWith takes a function");j=e}o(tt,"sayUnattributedWebGLErrorWith");function ge(e){if(console.error(`[gl-errors] ${e}`),!(me||j===null)){me=!0;try{j(`The graphics reported an error that no drawing step it was checked after raised again (${e}). What is drawn may be incomplete; reloading the page clears it.`)}catch(r){console.error("[gl-errors] The WebGL error notice was not delivered:",r)}}}o(ge,"reportUnattributedWebGLError");var Le=`
// A cell's layer, by its color's alpha byte (rendering/alpha-visibility.js).
const int BENEATH_LAYER = ${q};
const int UNREAD_LAYER = ${Q};

int cellLayerOf(vec4 color) {
  return int(color.a * 255.0 + 0.5);
}
`,at=`
// The colors of the lower layers, made from the view's background
// (rendering/read-cell-layer.js, cellLayerColors): the grey of the cells with
// no value and the fade of the cells not read. Their own RGB bytes are not
// drawn.
uniform vec3 u_zeroColor;
uniform vec3 u_unreadColor;

vec3 layerColorOf(int layer, vec3 rgb) {
  return layer == BENEATH_LAYER ? u_zeroColor : (layer == UNREAD_LAYER ? u_unreadColor : rgb);
}
`;var je=.85,Xe=8;function ht(e){return Math.max(1,Math.round(Xe*U(e,"The density ink's pixel ratio")))}o(ht,"inkBlockTexels");var T=Object.freeze({colors:0,values:1}),Ye=o(e=>Number.isInteger(e)?e.toFixed(1):String(e),"glslFloat"),Re=`
const int INK_MIX_COLORS = ${T.colors};
const int INK_MIX_VALUES = ${T.values};

vec3 linearOf(vec3 displayRgb) {
  return mix(displayRgb / 12.92, pow((displayRgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, displayRgb));
}

vec3 displayOf(vec3 linearRgb) {
  vec3 c = clamp(linearRgb, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`,pt=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA8; the alpha byte names the layer

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${he}
${Z}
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
${ee}
${re}
${Le}
${Re}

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
`,mt=`#version 300 es
precision highp float;

flat in vec3 v_sample;
flat in float v_deposit;
flat in float v_layer;
flat in float v_radiusPx;

layout(location = 0) out vec4 o_coloured;
layout(location = 1) out vec4 o_lower;
${pe}
void main() {
  float coverage = 1.0;
  if (v_radiusPx > 0.0) {
    vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
    coverage = discCoverage(dot(coord, coord), v_radiusPx);
  }
  float w = v_deposit * coverage;
  o_coloured = v_layer == 0.0 ? vec4(v_sample * w, w) : vec4(0.0);
  o_lower = v_layer == 1.0 ? vec4(w, 0.0, 0.0, 0.0) : (v_layer == 2.0 ? vec4(0.0, w, 0.0, 0.0) : vec4(0.0));
}
`,_t=`#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
uniform ivec4 u_region;
uniform float u_readShare;
// Texels per side of a block (inkBlockTexels).
uniform int u_blockTexels;

out vec4 o_block;

void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * u_blockTexels;
  float total = 0.0;
  float texels = 0.0;
  for (int y = 0; y < u_blockTexels; y++) {
    for (int x = 0; x < u_blockTexels; x++) {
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
`,Et=`#version 300 es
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
// The tint while a highlight is shown (HIGHLIGHT_TINT): every layer's
// colour mixed toward u_tint.rgb, the background, by u_tint.a, as the point
// looks mix each cell's (0 leaves the ink as it is).
uniform vec4 u_tint;
// The mix the cells were summed in (INK_MIXES), and for the mix of values
// the colour map's stops, left to right, one RGBA32F texel each (display
// values), between which it is linear as the map's own sampler is
// (data/palettes.js).
uniform int u_inkMix;
uniform sampler2D u_colorMap;
${Re}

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
    ? u_strength * ${Ye(-Math.log(1-je))} / exp(typical.g / typical.r)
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
  // Each layer's colour mixed toward the tint is the sum mixed toward it at
  // the coverage's weight: the composite is linear in the colours.
  premultiplied = mix(premultiplied, u_tint.rgb * alpha, u_tint.a);
  fragColor = vec4(premultiplied, alpha);
}
`;var Ve=Object.freeze({field:"categorical"}),He=Object.freeze({field:"none"}),ye=new WeakSet;function gt(e){if(e===null||typeof e!="object")throw new TypeError('An ink coloring is {field: "none" | "categorical" | "continuous", ...}.');if(ye.has(e))return e;let{field:r}=e;if(r==="none")return He;if(r==="categorical")return Ve;if(r!=="continuous")throw new RangeError(`An ink coloring's field is "none", "categorical" or "continuous", not ${String(r)}.`);let{cells:t,colorMap:n,readValues:a}=e;if(!Number.isSafeInteger(t)||t<0)throw new RangeError(`A continuous ink coloring names the cells it describes, a whole number, not ${String(t)}.`);if(typeof a!="function")throw new TypeError("A continuous ink coloring reads its cells' positions on the colour map through readValues().");if(!Array.isArray(n)||n.length<2)throw new TypeError("A continuous ink coloring's colour map is two stops or more.");let u=n.map((i,f)=>{if(i===null||typeof i!="object"||i.length!==3)throw new TypeError(`Colour map stop ${f} is three channels from 0 to 1.`);let s=Array.from(i);if(!s.every(l=>l>=0&&l<=1))throw new RangeError(`Colour map stop ${f} has a channel outside 0 to 1.`);return Object.freeze(s)}),c=Object.freeze({field:"continuous",cells:t,colorMap:Object.freeze(u),readValues:a});return ye.add(c),c}o(gt,"requireInkColoring");function Lt(e,r,t){return e.field==="continuous"&&e.cells===t?r:"colors"}o(Lt,"inkMixOf");function Rt(e){if(typeof e!="string"||!Object.hasOwn(T,e))throw new RangeError(`The ink mixes ${Object.keys(T).map(r=>`"${r}"`).join(" or ")}, not ${String(e)}.`);return e}o(Rt,"requireInkMix");function yt(e){if(typeof e!="number"||!(Number.isFinite(e)&&e>0))throw new RangeError(`The ink's strength is a finite number above 0, not ${String(e)}.`);return e}o(yt,"requireInkStrength");var St="values",vt=1;export{Z as a,ve as b,Ke as c,qe as d,ee as e,rr as f,tr as g,or as h,nr as i,ir as j,ar as k,Te as l,re as m,fr as n,dr as o,_r as p,Pe as q,se as r,Oe as s,le as t,Er as u,Ne as v,Ce as w,xr as x,br as y,wr as z,gr as A,Lr as B,Rr as C,yr as D,Sr as E,fe as F,W as G,I as H,ne as I,vr as J,Ar as K,Tr as L,Pr as M,Ge as N,Cr as O,U as P,Mr as Q,kr as R,Gr as S,he as T,pe as U,N as V,zr as W,Br as X,jr as Y,z as Z,Xr as _,De as $,Yr as aa,Vr as ba,Hr as ca,$e as da,Kr as ea,B as fa,We as ga,qr as ha,Qr as ia,Zr as ja,Ue as ka,Jr as la,et as ma,rt as na,tt as oa,Le as pa,at as qa,ht as ra,T as sa,pt as ta,mt as ua,_t as va,Et as wa,Ve as xa,He as ya,gt as za,Lt as Aa,Rt as Ba,yt as Ca,St as Da,vt as Ea};
