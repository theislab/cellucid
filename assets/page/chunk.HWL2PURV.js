import{E as Ho,Q as tn,R as on,V as an,y as Jr}from"./chunk.5SHQV35D.js";import{N as Qr,d as Zr,f as dt,g as qr,h as Nt,n as Rt}from"./chunk.QN3ED6RX.js";import{$a as ln,D as Xr,N as Ko,Q as Hr,Ta as rn,Wa as nn,_a as sn,ab as cn,bb as It,cb as fn,fb as un,nb as dn,qb as Yo,u as Kr,v as Je}from"./chunk.IPCFDX5Q.js";import{b as en}from"./chunk.Z5HDUFLX.js";import{b as ce,g as De}from"./chunk.BTAFNS5O.js";import{$ as Vr,B as Wr,J as wo,M as Ke,W as Xo,X as Yr,Z as Jt,h as Gr,u as Pt}from"./chunk.PIQRUCSN.js";import{a}from"./chunk.BLB2Q6XA.js";var mn=new Set(["orbit","planar","free"]),Ji=Object.freeze(["navigationMode","orbit","freefly"]),Qi=Object.freeze(["radius","targetRadius","theta","phi","target"]),ea=Object.freeze(["position","yaw","pitch"]);function Vo(e,t){if(e===null||typeof e!="object"||Array.isArray(e)||Object.getPrototypeOf(e)!==Object.prototype)return!1;let o=0;for(let r in e)Object.hasOwn(e,r)&&o++;if(o!==t.length)return!1;for(let r=0;r<t.length;r++)if(!Object.prototype.propertyIsEnumerable.call(e,t[r]))return!1;return!0}a(Vo,"hasExactKeys");function hn(e){return Array.isArray(e)&&e.length===3&&Number.isFinite(e[0])&&Number.isFinite(e[1])&&Number.isFinite(e[2])}a(hn,"isFiniteVec3");function Nl(e){if(!mn.has(e))throw new RangeError(`Navigation mode must be exactly "orbit", "planar", or "free"; received ${String(e)}.`);return e}a(Nl,"assertNavigationMode");function ta(e){if(!Vo(e,Ji)||!mn.has(e.navigationMode))return!1;let t=e.orbit,o=e.freefly;return!!(Vo(t,Qi)&&Number.isFinite(t.radius)&&t.radius>0&&Number.isFinite(t.targetRadius)&&t.targetRadius>0&&Number.isFinite(t.theta)&&Number.isFinite(t.phi)&&hn(t.target)&&Vo(o,ea)&&hn(o.position)&&Number.isFinite(o.yaw)&&Number.isFinite(o.pitch))}a(ta,"isExactCameraState");function ct(e,t="Camera state"){if(!ta(e))throw new TypeError(`${t} must contain an exact navigationMode plus complete orbit and freefly state.`);return e}a(ct,"assertCameraState");function Il(e,t="Camera state"){let o=ct(e,t);return{navigationMode:o.navigationMode,orbit:{radius:o.orbit.radius,targetRadius:o.orbit.targetRadius,theta:o.orbit.theta,phi:o.orbit.phi,target:[...o.orbit.target]},freefly:{position:[...o.freefly.position],yaw:o.freefly.yaw,pitch:o.freefly.pitch}}}a(Il,"cloneCameraState");function pn(e,t){return e[0]===t[0]&&e[1]===t[1]&&e[2]===t[2]}a(pn,"sameVec3");function Dl(e,t){let o=ct(e,"Compared camera state"),r=ct(t,"Compared camera state");return o.navigationMode!==r.navigationMode||!pn(o.orbit.target,r.orbit.target)?!1:o.navigationMode==="free"?pn(o.freefly.position,r.freefly.position)&&o.freefly.yaw===r.freefly.yaw&&o.freefly.pitch===r.freefly.pitch:o.orbit.radius===r.orbit.radius&&o.orbit.targetRadius===r.orbit.targetRadius&&o.orbit.theta===r.orbit.theta&&o.orbit.phi===r.orbit.phi}a(Dl,"cameraStatesHaveSamePose");var oa=3,ra=Math.PI/4,na=Math.PI/4;function Bl(){let e=oa,t=ra,o=na,r=[0,0,0],i=[e*Math.sin(o)*Math.cos(t),e*Math.cos(o),e*Math.sin(o)*Math.sin(t)],n=[r[0]+i[0],r[1]+i[1],r[2]+i[2]],s=[-i[0]/e,-i[1]/e,-i[2]/e];return{orbit:{radius:e,theta:t,phi:o,target:r},freefly:{position:n,yaw:Math.atan2(s[2],s[0]),pitch:Math.asin(s[1])}}}a(Bl,"createDefaultCameraPose");function ia({navigationMode:e,target:t,radius:o,theta:r,phi:i}){if(e!=="orbit"&&e!=="planar")throw new RangeError(`An orbit pose is navigated by orbit or planar; received ${String(e)}.`);let n=e==="planar"?[0,0,o]:[o*Math.sin(i)*Math.cos(r),o*Math.cos(i),o*Math.sin(i)*Math.sin(r)],s=n.map(l=>-l/o);return ct({navigationMode:e,orbit:{radius:o,targetRadius:o,theta:r,phi:i,target:[t[0],t[1],t[2]]},freefly:{position:[t[0]+n[0],t[1]+n[1],t[2]+n[2]],yaw:Math.atan2(s[2],s[0]),pitch:Math.asin(Math.max(-1,Math.min(1,s[1])))}},"Orbit camera pose")}a(ia,"cameraStateForOrbitPose");function Ul(e){if(e.navigationMode==="free")return e;let{freefly:t}=ia({navigationMode:e.navigationMode,target:e.orbit.target,radius:e.orbit.radius,theta:e.orbit.theta,phi:e.orbit.phi}),o=Math.max(1,e.orbit.radius),r=a((n,s)=>Math.abs(Math.atan2(Math.sin(n-s),Math.cos(n-s))),"angle");return t.position.every((n,s)=>Math.abs(n-e.freefly.position[s])<=1e-4*o)&&r(t.yaw,e.freefly.yaw)<=1e-4&&Math.abs(t.pitch-e.freefly.pitch)<=1e-4?e:{navigationMode:e.navigationMode,orbit:e.orbit,freefly:t}}a(Ul,"cameraInStep");var qe=Object.freeze({base:1,ratio:5,fadeInFraction:.6}),Jo=Object.freeze({floor:Object.freeze({minCellCssPx:22,maxFamilySpacing:2.5}),backdrop:Object.freeze({minCellCssPx:16,maxFamilySpacing:1/0})}),gt=Object.freeze({lineWidthCssPx:1,majorLineWidthCssPx:1,dotRadiusCssPx:1.05,majorDotRadiusCssPx:1.3}),Xe=Object.freeze({floorClearance:.12,innerRadius:2.6,outerRadius:8.5,grazingFadeStart:.035,grazingFadeEnd:.2,clearanceFade:.06,poolReach:1.8,poolRoundness:.4}),Wl=.3,Qo=Object.freeze({studio:Object.freeze({surface:Object.freeze([236,236,236]),glow:Object.freeze([246,246,246]),ink:Object.freeze([96,96,96]),lineMinorAlpha:.15,lineMajorAlpha:.28,dotMinorAlpha:.32,dotMajorAlpha:.42,poolAlpha:.09}),"studio-dark":Object.freeze({surface:Object.freeze([17,17,17]),glow:Object.freeze([27,27,27]),ink:Object.freeze([200,200,200]),lineMinorAlpha:.12,lineMajorAlpha:.22,dotMinorAlpha:.26,dotMajorAlpha:.34,poolAlpha:.09})});function Qt(e){return[e[0]/255,e[1]/255,e[2]/255]}a(Qt,"studioColor01");function $t(e,t,o){let r=Math.max(0,Math.min(1,(o-e)/(t-e)));return r*r*(3-2*r)}a($t,"smoothstep");function aa(e,t,o){let r=e.minCellCssPx,i=e.maxFamilySpacing;return{presence:$t(r*qe.fadeInFraction,r,o)*(i===1/0?1:1-$t(i*.5,i,t)),majorness:$t(r,r*qe.ratio,o)}}a(aa,"studioFamilyWeights");function er(e){return qe.base*qe.ratio**e}a(er,"studioFamilySpacing");function yn(e,t,o){return Math.floor(Math.log(t*e.minCellCssPx*o/qe.base)/Math.log(qe.ratio))}a(yn,"studioFamilyLevel");function tr({surface:e,coarsestLevel:t,level:o,footprint:r,pixelRatio:i,minorAlpha:n,majorAlpha:s}){let l=0,f=0;for(let c=o;c<=Math.min(t,o+2);c++){let h=er(c),p=aa(e,h,h/r/i),x=p.presence*(n+(s-n)*p.majorness);x>l&&(l=x,f=p.majorness)}return{strength:l,majorness:f}}a(tr,"studioMarkStrength");function vo(e){return 1-$t(0,1,e)}a(vo,"studioFalloff");function bn(e){return 1-$t(Xe.innerRadius,Xe.outerRadius,e)}a(bn,"studioStageFade");function Eo(e){return $t(Xe.grazingFadeStart,Xe.grazingFadeEnd,e)}a(Eo,"studioGrazingFade");function _o(e){return $t(0,Xe.clearanceFade,e)}a(_o,"studioClearanceFade");function Kl(e,t){return e<3||t==="planar"?1:0}a(Kl,"studioSurfacePlanarity");function xn(e,t){return t.floor=1-e,t.backdrop=e,t}a(xn,"resolveStudioSurfaceWeights");function Xl(e,t,o){let r=e===null?-1:e.min[1];return o.floorY=r-Xe.floorClearance,o.flat=t<3,o.stageX=e===null?0:(e.min[0]+e.max[0])*.5,o.stageZ=e===null?0:(e.min[2]+e.max[2])*.5,o.centerY=e===null?0:(e.min[1]+e.max[1])*.5,o.extentX=e===null?1:(e.max[0]-e.min[0])*.5,o.extentY=e===null?1:(e.max[1]-e.min[1])*.5,o.extentZ=e===null?1:(e.max[2]-e.min[2])*.5,o}a(Xl,"resolveStudioPaneGeometry");function gn(e,t,o){if(t.flat)return o.normalX=0,o.normalY=0,o.normalZ=-1,o.offset=-t.stageZ,o.uX=1,o.uY=0,o.uZ=0,o.vX=0,o.vY=1,o.vZ=0,o;let r=-e[2],i=-e[6],n=-e[10],s=t.extentX*Math.abs(r)+t.extentY*Math.abs(i)+t.extentZ*Math.abs(n)+Xe.floorClearance;return o.normalX=r,o.normalY=i,o.normalZ=n,o.offset=r*t.stageX+i*t.centerY+n*t.stageZ+s,o.uX=e[0],o.uY=e[4],o.uZ=e[8],o.vX=e[1],o.vY=e[5],o.vZ=e[9],o}a(gn,"resolveStudioBackdropPlane");function Zo(e,t,o,r,i){let n=e[3]*t+e[7]*o+e[11]*r+e[15];return n>1e-9?(i[0]=(e[0]*t+e[4]*o+e[8]*r+e[12])/n,i[1]=(e[1]*t+e[5]*o+e[9]*r+e[13])/n,!0):!1}a(Zo,"projectToNdc");var qo=[0,0],Dt=[0,0];function wn(e,t,o,r){r.gate=0;let i=t[1]-o.floorY,n=Math.hypot(t[0]-o.stageX,i,t[2]-o.stageZ);if(!(i>0)||!(n>0))return r;let s=_o(i)*Eo(i/n);if(!(s>0))return r;let l=Math.max(o.extentX,o.extentZ)*Xe.poolRoundness,f=Math.max(o.extentX,l)*Xe.poolReach,c=Math.max(o.extentZ,l)*Xe.poolReach;if(!(f>0)||!(c>0))return r;let h=o.floorY;if(!Zo(e,o.stageX,h,o.stageZ,qo)||(r.centerX=qo[0],r.centerY=qo[1],!Zo(e,o.stageX+f,h,o.stageZ,Dt))||(r.axisAX=Dt[0]-r.centerX,r.axisAY=Dt[1]-r.centerY,!Zo(e,o.stageX,h,o.stageZ+c,Dt)))return r;r.axisBX=Dt[0]-r.centerX,r.axisBY=Dt[1]-r.centerY;let p=r.axisAX*r.axisBY-r.axisBX*r.axisAY;return Math.abs(p)>1e-9&&(r.gate=s),r}a(wn,"resolveStudioPool");var vn=Object.freeze(["white","grid","studio","atelier","abyss","aurora","black","grid-dark","studio-dark","nebula","abyss-dark","aurora-dark"]),sa=Object.freeze([Object.freeze({label:"Light",backgrounds:Object.freeze(["white","grid","studio","atelier","abyss","aurora"])}),Object.freeze({label:"Dark",backgrounds:Object.freeze(["black","grid-dark","studio-dark","nebula","abyss-dark","aurora-dark"])})]);function Vl(e,t){let[o,r]=sa.map(l=>l.backgrounds),i=t==="dark"?o:r,n=t==="dark"?r:o,s=i.indexOf(e);return s===-1?e:n[s]}a(Vl,"backgroundForTheme");var la=Object.freeze({white:"White",grid:"Grid (light)",studio:"Studio (light)",atelier:"Atelier (light)",abyss:"Abyss (light)",aurora:"Aurora (light)",black:"Black","grid-dark":"Grid (dark)","studio-dark":"Studio (dark)",nebula:"Nebula (dark)","abyss-dark":"Abyss (dark)","aurora-dark":"Aurora (dark)"}),En=Object.freeze(["studio","studio-dark"]),_n=Object.freeze(["atelier","abyss","aurora","nebula","abyss-dark","aurora-dark"]),Zl=`Viewer background must be exactly one of ${vn.map(e=>`"${e}"`).join(", ")}.`;function An(e){return vn.includes(e)}a(An,"isViewerBackground");var ht=Object.freeze({atelier:Object.freeze({id:"atelier",family:"atelier",program:"atelier",tone:"light",label:"Atelier (light)",surface:Object.freeze([238,235,230]),defaultTints:Object.freeze([Object.freeze([.55,.52,.48]),Object.freeze([.5,.52,.56]),Object.freeze([.52,.5,.5])])}),nebula:Object.freeze({id:"nebula",family:"atelier",program:"nebula",tone:"dark",label:"Nebula (dark)",surface:Object.freeze([7,8,14]),defaultTints:Object.freeze([Object.freeze([.36,.42,.95]),Object.freeze([.85,.32,.62]),Object.freeze([.2,.75,.8])])}),abyss:Object.freeze({id:"abyss",family:"abyss",program:"abyss",tone:"light",label:"Abyss (light)",surface:Object.freeze([214,234,234]),defaultTints:Object.freeze([Object.freeze([.2,.7,.75]),Object.freeze([.3,.55,.85]),Object.freeze([.55,.8,.6])])}),"abyss-dark":Object.freeze({id:"abyss-dark",family:"abyss",program:"abyss",tone:"dark",label:"Abyss (dark)",surface:Object.freeze([3,14,21]),defaultTints:Object.freeze([Object.freeze([.15,.85,.85]),Object.freeze([.25,.55,1]),Object.freeze([.45,1,.7])])}),aurora:Object.freeze({id:"aurora",family:"aurora",program:"aurora",tone:"light",label:"Aurora (light)",surface:Object.freeze([236,234,236]),defaultTints:Object.freeze([Object.freeze([1,.72,.55]),Object.freeze([.62,.72,.95]),Object.freeze([.95,.65,.75])])}),"aurora-dark":Object.freeze({id:"aurora-dark",family:"aurora",program:"aurora",tone:"dark",label:"Aurora (dark)",surface:Object.freeze([6,10,22]),defaultTints:Object.freeze([Object.freeze([.25,1,.6]),Object.freeze([.65,.35,1]),Object.freeze([.2,.8,.95])])})}),Ql=Object.freeze(Object.keys(ht));function Bt(e){return typeof e=="string"&&Object.prototype.hasOwnProperty.call(ht,e)}a(Bt,"isBackdropLook");function Tn(e){let t=ht[e].surface;return[t[0]/255,t[1]/255,t[2]/255]}a(Tn,"backdropLookSurface01");function or(e){return e<=.04045?e/12.92:((e+.055)/1.055)**2.4}a(or,"srgbToLinear");function Mn(e){return .2126*e[0]+.7152*e[1]+.0722*e[2]}a(Mn,"linearLuminance");function rr(e,t,o=[0,0,0]){let r=[or(e[0]),or(e[1]),or(e[2])],i=Math.max(Mn(r),1e-4);for(let s=0;s<3;s++){let l=r[s]/i;o[s]=1+(l-1)*t}let n=Math.max(Mn(o),1e-4);for(let s=0;s<3;s++)o[s]=Math.max(0,o[s]/n);return o}a(rr,"shapeBackdropTint");function Sn(e,t,o=3,r=65536){let i=Math.floor(e.length/4),n=new Float32Array(32768),s=new Float32Array(32768*3),l=Math.max(1,Math.floor(i/r)),f=0;for(let p=0;p<i;p+=l){if(t!==null&&t[p]===0)continue;let x=e[p*4],d=e[p*4+1],g=e[p*4+2],w=Math.max(x,d,g),y=Math.min(x,d,g),M=.15+(w-y)/255,A=x>>3<<10|d>>3<<5|g>>3;n[A]+=M,s[A*3]+=x*M,s[A*3+1]+=d*M,s[A*3+2]+=g*M,f+=1}let c=[],h=[];for(let p=0;p<o;p++){let x=-1,d=0;for(let A=0;A<32768;A++)n[A]>d&&(d=n[A],x=A);if(x<0)break;let g=n[x];c.push([s[x*3]/g/255,s[x*3+1]/g/255,s[x*3+2]/g/255]),h.push(g);let w=x>>10,y=x>>5&31,b=x&31,M=5;for(let A=Math.max(0,w-M);A<=Math.min(31,w+M);A++)for(let v=Math.max(0,y-M);v<=Math.min(31,y+M);v++)for(let E=Math.max(0,b-M);E<=Math.min(31,b+M);E++)n[A<<10|v<<5|E]=0}return{colors:c,weights:h,sampled:f}}a(Sn,"extractDominantColors");var eo=512,Ft=.04,Ut=Object.freeze((()=>{let e=[-.42,1,.38],t=Math.hypot(e[0],e[1],e[2]);return e.map(o=>o/t)})()),to=.32;var ca="background-select",kn=2,Rn=Object.freeze({grid:Object.freeze({kind:"grid",mode:"grid",opacity:.85,spacing:.2,lineWidth:.01,size:kn,lineColor:Object.freeze([.56,.56,.57]),surfaceColor:Object.freeze([.965,.965,.97]),axisColors:Object.freeze({x:Object.freeze([.48,.46,.46]),y:Object.freeze([.46,.48,.46]),z:Object.freeze([.46,.46,.48])})}),"grid-dark":Object.freeze({kind:"grid",mode:"grid-dark",opacity:.75,spacing:.2,lineWidth:.008,size:kn,lineColor:Object.freeze([.38,.38,.42]),surfaceColor:Object.freeze([.08,.09,.1]),axisColors:Object.freeze({x:Object.freeze([.62,.58,.58]),y:Object.freeze([.58,.62,.58]),z:Object.freeze([.58,.58,.62])})}),...Object.fromEntries(En.map(e=>[e,Object.freeze({kind:"studio",mode:e,palette:Qo[e],surfaceColor:Object.freeze(Qt(Qo[e].surface))})])),...Object.fromEntries(_n.map(e=>[e,Object.freeze({kind:"look",mode:e,surfaceColor:Object.freeze(Tn(e))})]))});function $n(e){if(e===null||typeof e!="object"||typeof e.getElementById!="function")return null;let t=e.getElementById(ca);return t===null||typeof t!="object"||typeof t.value!="string"?null:An(t.value)?t.value:null}a($n,"readActiveViewerBackground");function fa(e){return e===null?null:Rn[e]??null}a(fa,"readReferenceGridAppearance");function ic(e){return fa($n(e))}a(ic,"readActiveReferenceGridAppearance");function Fn(e,t){if(e===null)return null;if(!Object.values(Rn).includes(e))throw new TypeError(`${t} must be null or a published viewer reference-layer appearance.`);return e}a(Fn,"assertReferenceGridAppearance");function ac(e){return $n(e)!==null?[]:[{title:"Active viewer background unavailable",detail:"The background control could not be read, so whether the viewer is drawing a reference layer — and which one, in which theme — cannot be confirmed. Reload the page and export again."}]}a(ac,"buildViewerBackgroundFidelityWarnings");var ua=new Set(["png","svg"]),da=new Set(["full-vector","optimized-vector","hybrid"]),ha=new Set(["right","bottom"]),pa=new Set(["viewer","white","transparent","custom"]),ma=new Set(Hr),ar=Object.freeze(["axisLabelFontSizePx","background","backgroundColor","centroidLabelFontSizePx","crop","depthSort3d","emphasizeSelection","exportAllViews","fontFamily","fontSizePx","height","includeAxes","includeLegend","legendFontSizePx","legendPosition","optimizedTargetCount","referenceGrid","selectionMutedOpacity","showOrientation","signal","strategy","tickFontSizePx","title","titleFontSizePx","width","xLabel","yLabel"]),ya=Object.freeze([...ar,"dpi","format"].sort()),ba=Object.freeze([...ar,"jobs"].sort()),xa=Object.freeze(["dpi","format"]),ga=Object.freeze(["dpi","format","gridColumns","height","meta","options","selection","title","views","width"]),zn=Object.freeze(ar.filter(e=>e!=="exportAllViews"&&e!=="signal").sort()),wa=Object.freeze(["cameraState","data","id","label","name","renderState","scientificState"]),va=Object.freeze(["centroidColors","centroidFlags","centroidLabelTexts","centroidPositions","colors","pointCount","positions","transparency","vectorField"]),Ea=Object.freeze(["colormapId","label","maxMagnitude","unitsPerRender","vectors"]),_a=Object.freeze(["labels","points"]),Aa=Object.freeze(["highlightArray","pageName","totalCount","visibleCount"]),Ma=Object.freeze(["datasetGeneration","dimensionLevel","drawOrder","fieldKey","fieldKind","filters","geometryGeneration","legendModel","lodMembership","lodSizeMultiplier","normTransform","pointLayers"]),Ta=Object.freeze(["fieldKey","fieldKind","filters","id","label","name","vectorField"]),Sa=Object.freeze(["center","scale"]),ka=Object.freeze(["antialias","backdrop","bgColor","cameraDistance","cameraPosition","far","fogColor","fogDensity","fogFar","fogNear","fov","lightDir","lightingStrength","modelMatrix","mvpMatrix","near","pointSize","pointSizeMax","projectionMatrix","shaderQuality","sizeAttenuation","viewMatrix","viewportHeight","viewportWidth"]),Ra=Object.freeze(["centerY","extentX","extentY","extentZ","flat","floorY","glowCenterX","look","pixelRatio","planarity","stageX","stageZ"]),$a=Object.freeze(["ambient","id","shadow","time","tints"]),Fa=Object.freeze(["packed","size","window"]);function Oa(e,t){if(e!==null){if(Ke(e,$a,t),!Bt(e.id))throw new TypeError(`${t}.id must name a background look.`);if(!Array.isArray(e.tints)||e.tints.length!==3)throw new TypeError(`${t}.tints must be three colors.`);if(e.tints.forEach((o,r)=>{if(!Array.isArray(o)||o.length!==3)throw new TypeError(`${t}.tints[${r}] must be an RGB triple.`);o.forEach((i,n)=>Qe(i,`${t}.tints[${r}][${n}]`,0))}),Qe(e.time,`${t}.time`,0),e.ambient!==0&&e.ambient!==1)throw new TypeError(`${t}.ambient must be exactly 0 or 1.`);if(e.shadow!==null){if(Ke(e.shadow,Fa,`${t}.shadow`),!Number.isSafeInteger(e.shadow.size)||e.shadow.size<=0)throw new TypeError(`${t}.shadow.size must be a positive integer.`);if(!(e.shadow.packed instanceof Uint16Array)||e.shadow.packed.length!==e.shadow.size*e.shadow.size*2)throw new TypeError(`${t}.shadow.packed must be the size² × 2 half-float map.`);if(!Array.isArray(e.shadow.window)||e.shadow.window.length!==3)throw new TypeError(`${t}.shadow.window must be [center u, center v, half size].`);e.shadow.window.forEach((o,r)=>Qe(o,`${t}.shadow.window[${r}]`))}}}a(Oa,"assertBackdropLook");function vt(e,t,{allowEmpty:o=!0}={}){if(typeof e!="string"||!o&&e.trim().length===0)throw new TypeError(`${t} must be ${o?"a string":"a non-empty string"}.`)}a(vt,"assertString");function wt(e,t){if(typeof e!="boolean")throw new TypeError(`${t} must be an exact boolean.`)}a(wt,"assertBoolean");function On(e){return e===null?!1:Jt(e,"Figure export signal").aborted}a(On,"isFigureExportSignalAborted");function za(e){if(e!==null&&Jt(e,"Figure export signal").aborted)throw Xo(e)}a(za,"throwIfFigureExportAborted");function gc(e,t){return e===null?Promise.resolve(t):(Jt(e,"Figure export signal"),za(e),new Promise((o,r)=>{let i=!1,n=a(()=>{},"stopListening"),s=a((f,c)=>{i||(i=!0,n(),f(c))},"settle"),l=a(()=>s(r,Xo(e)),"settleAborted");n=Vr(e,l),Promise.resolve(t).then(f=>{On(e)?l():s(o,f)},f=>{On(e)?l():s(r,f)})}))}a(gc,"awaitFigureExportAbortable");function He(e,t,o,r=1/0){if(!Number.isSafeInteger(e)||e<o||e>r)throw new RangeError(`${t} must be a safe integer from ${o} through ${r}.`)}a(He,"assertInteger");function Qe(e,t,o=-1/0,r=1/0){if(typeof e!="number"||!Number.isFinite(e)||e<o||e>r)throw new RangeError(`${t} must be a finite number from ${o} through ${r}.`)}a(Qe,"assertFiniteNumber");function Mo(e,t){if(!ua.has(e))throw new TypeError(`${t} must be exactly "svg" or "png".`)}a(Mo,"assertFormat");function Cn(e,t){He(e.width,`${t}.width`,10),e.height!==null&&He(e.height,`${t}.height`,10)}a(Cn,"assertFigureSize");function Ln(e,t){if(Cn(e,t),wt(e.exportAllViews,`${t}.exportAllViews`),vt(e.title,`${t}.title`),wt(e.includeAxes,`${t}.includeAxes`),wt(e.includeLegend,`${t}.includeLegend`),!ha.has(e.legendPosition))throw new TypeError(`${t}.legendPosition must be "right" or "bottom".`);if(vt(e.xLabel,`${t}.xLabel`),vt(e.yLabel,`${t}.yLabel`),!pa.has(e.background))throw new TypeError(`${t}.background is not a current export background.`);if(typeof e.backgroundColor!="string"||!Zr(e.backgroundColor))throw new TypeError(`${t}.backgroundColor must be an exact #RRGGBB color.`);vt(e.fontFamily,`${t}.fontFamily`,{allowEmpty:!1});for(let o of["fontSizePx","legendFontSizePx","tickFontSizePx","axisLabelFontSizePx","titleFontSizePx","centroidLabelFontSizePx"])Qe(e[o],`${t}.${o}`,Number.MIN_VALUE);return en(e.crop),Fn(e.referenceGrid,`${t}.referenceGrid`),wt(e.showOrientation,`${t}.showOrientation`),wt(e.depthSort3d,`${t}.depthSort3d`),wt(e.emphasizeSelection,`${t}.emphasizeSelection`),Qe(e.selectionMutedOpacity,`${t}.selectionMutedOpacity`,0,1),e}a(Ln,"assertBaseRequestValues");function Pn(e,t,o){return Ke(e,t,o),Jt(e.signal,`${o}.signal`),Ln(e,o)}a(Pn,"assertBaseRequest");function sr(e,t,o){if(!t){if(e.strategy!==null)throw new TypeError(`${o}.strategy must be null for PNG-only export.`);if(e.optimizedTargetCount!==null)throw new TypeError(`${o}.optimizedTargetCount must be null for PNG-only export.`);return}if(!da.has(e.strategy))throw new TypeError(`${o}.strategy must be one explicit current SVG export strategy.`);if(e.strategy==="optimized-vector"){He(e.optimizedTargetCount,`${o}.optimizedTargetCount`,1e3,5e6);return}if(e.optimizedTargetCount!==null)throw new TypeError(`${o}.optimizedTargetCount must be null unless strategy is "optimized-vector".`)}a(sr,"assertStrategyContract");function Ca(e,t){if(Ke(e,xa,t),Mo(e.format,`${t}.format`),e.format==="png")He(e.dpi,`${t}.dpi`,72);else if(e.dpi!==null)throw new TypeError(`${t}.dpi must be null for SVG export.`)}a(Ca,"assertJob");function wc(e){if(Pn(e,ya,"Figure export request"),Mo(e.format,"Figure export request.format"),e.format==="png")He(e.dpi,"Figure export request.dpi",72);else if(e.dpi!==null)throw new TypeError("Figure export request.dpi must be null for SVG export.");return sr(e,e.format==="svg","Figure export request"),e}a(wc,"assertFigureExportSingleRequest");function vc(e){if(Pn(e,ba,"Figure export batch request"),!Array.isArray(e.jobs)||e.jobs.length===0)throw new TypeError("Figure export batch request.jobs must be a non-empty array.");let t=new Set;return e.jobs.forEach((o,r)=>{Ca(o,`Figure export batch request.jobs[${r}]`);let i=o.format==="png"?`png:${o.dpi}`:"svg";if(t.has(i))throw new Error(`Duplicate figure export job "${i}".`);t.add(i)}),sr(e,e.jobs.some(o=>o.format==="svg"),"Figure export batch request"),e}a(vc,"assertFigureExportBatchRequest");function La(e,t="Figure export view id"){return vt(e,t,{allowEmpty:!1}),e}a(La,"assertFigureExportViewId");function nr(e,t,o,{checkValues:r=!0}={}){if(!(e instanceof Float32Array)||e.length!==t)throw new TypeError(`${o} must be a Float32Array of length ${t}.`);if(r){for(let i of e)if(!Number.isFinite(i))throw new TypeError(`${o} must contain only finite numbers.`)}}a(nr,"assertFloat32Array");function Ao(e,t,o){if(!(e instanceof Uint8Array)||e.length!==t)throw new TypeError(`${o} must be a Uint8Array of length ${t}.`)}a(Ao,"assertUint8Array");function ir(e,t,o=new Set){if(!(e===null||typeof e=="string"||typeof e=="boolean")){if(typeof e=="number"){Qe(e,t);return}if(typeof e!="object"||o.has(e))throw new TypeError(`${t} must contain only acyclic, owned legend data.`);if(!(e instanceof Uint8Array)){if(o.add(e),Array.isArray(e)){let r=Reflect.ownKeys(e);if(r.length!==e.length+1||!r.includes("length"))throw new TypeError(`${t} must be one dense array without custom properties.`);for(let i=0;i<e.length;i++){if(!Object.hasOwn(e,i))throw new TypeError(`${t} must not contain sparse entries.`);ir(e[i],`${t}[${i}]`,o)}o.delete(e);return}wo(e,t);for(let r of Reflect.ownKeys(e)){let i=Object.getOwnPropertyDescriptor(e,r);if(typeof r!="string"||i===void 0||i.enumerable!==!0||!Object.hasOwn(i,"value"))throw new TypeError(`${t} must contain only enumerable string data properties.`);ir(i.value,`${t}.${r}`,o)}o.delete(e)}}}a(ir,"assertOwnedLegendValue");function Pa(e,t){if(Ke(e,Ra,t),typeof e.flat!="boolean")throw new TypeError(`${t}.flat must be an exact boolean.`);for(let o of["centerY","floorY","stageX","stageZ"])Qe(e[o],`${t}.${o}`);for(let o of["extentX","extentY","extentZ"])Qe(e[o],`${t}.${o}`,0);if(Qe(e.glowCenterX,`${t}.glowCenterX`,-1,1),Qe(e.pixelRatio,`${t}.pixelRatio`,Number.MIN_VALUE),e.planarity!==0&&e.planarity!==1)throw new TypeError(`${t}.planarity must be exactly 0 or 1.`);Oa(e.look,`${t}.look`)}a(Pa,"assertBackdrop");function Na(e,t){Ke(e,ka,t),Pa(e.backdrop,`${t}.backdrop`);for(let o of["mvpMatrix","viewMatrix","modelMatrix","projectionMatrix"])nr(e[o],16,`${t}.${o}`);for(let o of["fogColor","bgColor","lightDir"])nr(e[o],3,`${t}.${o}`);if(!Array.isArray(e.cameraPosition)||e.cameraPosition.length!==3)throw new TypeError(`${t}.cameraPosition must be a three-number array.`);if(e.cameraPosition.forEach((o,r)=>{Qe(o,`${t}.cameraPosition[${r}]`)}),!(e.pointSizeMax>0)||!Number.isFinite(e.pointSizeMax))throw new RangeError(`${t}.pointSizeMax must be a finite positive number.`);for(let o of["pointSize","sizeAttenuation","fov","near","far","lightingStrength","fogDensity","fogNear","fogFar","cameraDistance"])Qe(e[o],`${t}.${o}`);if(He(e.viewportWidth,`${t}.viewportWidth`,1),He(e.viewportHeight,`${t}.viewportHeight`,1),typeof e.antialias!="boolean")throw new TypeError(`${t}.antialias must be an exact boolean.`);if(!ma.has(e.shaderQuality))throw new TypeError(`${t}.shaderQuality is not a current shader quality.`);if(e.fogNear<0||e.fogFar<e.fogNear)throw new RangeError(`${t} fog range must satisfy 0 <= fogNear <= fogFar.`)}a(Na,"assertRenderState");function Ia(e,t,o){Ke(e,va,o),He(e.pointCount,`${o}.pointCount`,0),He(t,`${o} dimensionLevel`,1,3),nr(e.positions,e.pointCount*t,`${o}.positions`,{checkValues:!1}),Ao(e.colors,e.pointCount*4,`${o}.colors`),Ao(e.transparency,e.pointCount,`${o}.transparency`),Ke(e.centroidFlags,_a,`${o}.centroidFlags`),wt(e.centroidFlags.points,`${o}.centroidFlags.points`),wt(e.centroidFlags.labels,`${o}.centroidFlags.labels`);let r=[e.centroidPositions,e.centroidColors].map(n=>n!==null);if(r[0]!==r[1])throw new TypeError(`${o} centroid positions and colors must both be present or both be null.`);let i=0;if(r[0]){if(!(e.centroidPositions instanceof Float32Array)||e.centroidPositions.length%3!==0)throw new TypeError(`${o}.centroidPositions must contain xyz triplets.`);i=e.centroidPositions.length/3,Ao(e.centroidColors,i*4,`${o}.centroidColors`)}if(!Array.isArray(e.centroidLabelTexts)||e.centroidLabelTexts.some(n=>typeof n!="string"))throw new TypeError(`${o}.centroidLabelTexts must be an array of strings.`);if(e.centroidFlags.labels&&e.centroidLabelTexts.length!==i)throw new Error(`${o}.centroidLabelTexts must match the published centroid count when labels are enabled.`);if(e.vectorField!==null){let n=e.vectorField;if(Ke(n,Ea,`${o}.vectorField`),typeof n.label!="string"||n.label.length===0||typeof n.colormapId!="string"||n.colormapId.length===0)throw new TypeError(`${o}.vectorField must name its field and color scheme.`);if(!(n.vectors instanceof Float32Array)||n.vectors.length!==e.pointCount*t)throw new TypeError(`${o}.vectorField.vectors must hold one vector per point.`);for(let s of["maxMagnitude","unitsPerRender"])if(!Number.isFinite(n[s])||n[s]<0||s==="unitsPerRender"&&n[s]===0)throw new RangeError(`${o}.vectorField.${s} must be a finite ${s==="unitsPerRender"?"positive":"non-negative"} number.`)}}a(Ia,"assertViewData");function Da(e,t,o){if(Ke(e,Aa,o),He(e.totalCount,`${o}.totalCount`,0,t),He(e.visibleCount,`${o}.visibleCount`,0,e.totalCount),e.totalCount===0){if(e.highlightArray!==null)throw new TypeError(`${o}.highlightArray must be null when no cells are highlighted.`);if(e.pageName!==null)throw new TypeError(`${o}.pageName must be null when no cells are highlighted.`);return}if(typeof e.pageName!="string")throw new TypeError(`${o}.pageName must be the highlight page's name when cells are highlighted.`);Ao(e.highlightArray,t,`${o}.highlightArray`)}a(Da,"assertSelectionSnapshot");function Ba(e,t,o){if(Ke(e,Ma,o),He(e.datasetGeneration,`${o}.datasetGeneration`,0),He(e.dimensionLevel,`${o}.dimensionLevel`,1,3),He(e.geometryGeneration,`${o}.geometryGeneration`,1),e.fieldKey!==null&&typeof e.fieldKey!="string")throw new TypeError(`${o}.fieldKey must be a string or null.`);if(e.fieldKind!==null&&typeof e.fieldKind!="string")throw new TypeError(`${o}.fieldKind must be a string or null.`);if(e.fieldKey===null!=(e.fieldKind===null))throw new TypeError(`${o} field key and kind describe one field and must be published together.`);if(!Array.isArray(e.filters)||e.filters.some(r=>typeof r!="string"))throw new TypeError(`${o}.filters must be an array of strings.`);if(e.legendModel!==null&&(wo(e.legendModel,`${o}.legendModel`),ir(e.legendModel,`${o}.legendModel`)),rn(e.lodMembership,{pointCount:t.pointCount,dimensionLevel:e.dimensionLevel,label:`${o}.lodMembership`}),nn(e.drawOrder,{pointCount:t.pointCount,label:`${o}.drawOrder`}),Qe(e.lodSizeMultiplier,`${o}.lodSizeMultiplier`,Number.MIN_VALUE),e.pointLayers===null||typeof e.pointLayers!="object"||!(Number.isFinite(e.pointLayers.readScale)&&e.pointLayers.readScale>=1)||typeof e.pointLayers.readEveryLevel!="boolean")throw new TypeError(`${o}.pointLayers must be {readScale >= 1, readEveryLevel}.`);if(Ke(e.normTransform,Sa,`${o}.normTransform`),!Array.isArray(e.normTransform.center)||e.normTransform.center.length!==3)throw new TypeError(`${o}.normTransform.center must be a three-number array.`);e.normTransform.center.forEach((r,i)=>{Qe(r,`${o}.normTransform.center[${i}]`)}),Qe(e.normTransform.scale,`${o}.normTransform.scale`,Number.MIN_VALUE)}a(Ba,"assertScientificState");function Ua(e,t){if(wo(e,"Figure export payload.meta"),!Array.isArray(e.views)||e.views.length!==t.length)throw new TypeError("Figure export payload.meta.views must publish one record per exported view.");e.views.forEach((o,r)=>{let i=`Figure export payload.meta.views[${r}]`;Ke(o,Ta,i);let n=t[r];if(o.id!==n.id||o.label!==n.label||o.name!==n.name)throw new Error(`${i} must describe the exported view "${n.id}".`);let s=n.scientificState;if(o.fieldKey!==s.fieldKey||o.fieldKind!==s.fieldKind)throw new Error(`${i} must name the field its view was colored by.`);if(o.vectorField!==(n.data.vectorField===null?null:n.data.vectorField.label))throw new Error(`${i} must name the vector field its view draws.`);if(!Array.isArray(o.filters)||o.filters.length!==s.filters.length||o.filters.some((l,f)=>l!==s.filters[f]))throw new Error(`${i} must publish exactly its view's filters.`)})}a(Ua,"assertMetaProvenance");function ja(e,t){Ke(e,zn,t);let o={...e,exportAllViews:!1};Ln(o,t)}a(ja,"assertPayloadOptions");function Ec(e){if(Ke(e,ga,"Figure export payload"),Mo(e.format,"Figure export payload.format"),Cn(e,"Figure export payload"),He(e.gridColumns,"Figure export payload.gridColumns",1),e.format==="png")He(e.dpi,"Figure export payload.dpi",72);else if(e.dpi!==null)throw new TypeError("Figure export payload.dpi must be null for SVG export.");if(vt(e.title,"Figure export payload.title"),ja(e.options,"Figure export payload.options"),sr(e.options,e.format==="svg","Figure export payload.options"),!Array.isArray(e.views)||e.views.length===0)throw new TypeError("Figure export payload.views must be a non-empty array.");let t=e.views[0]?.data?.pointCount;He(t,"Figure export payload point count",0),Da(e.selection,t,"Figure export payload.selection");let o=new Set;return e.views.forEach((r,i)=>{let n=`Figure export payload.views[${i}]`;if(Ke(r,wa,n),La(r.id,`${n}.id`),vt(r.label,`${n}.label`,{allowEmpty:!1}),r.name!==null&&vt(r.name,`${n}.name`,{allowEmpty:!1}),o.has(r.id))throw new Error(`Figure export payload contains duplicate view "${r.id}".`);if(o.add(r.id),Ia(r.data,r.scientificState?.dimensionLevel,`${n}.data`),r.data.pointCount!==t)throw new RangeError(`${n}.data.pointCount must match every exported view.`);Na(r.renderState,`${n}.renderState`),ct(r.cameraState,`${n}.cameraState`),Ba(r.scientificState,r.data,`${n}.scientificState`)}),Ua(e.meta,e.views),e}a(Ec,"assertFigureExportPayload");function _c(e,t){Mo(t,"Figure export payload format");let o={};for(let r of zn)o[r]=e[r];return t==="png"&&(o.strategy=null,o.optimizedTargetCount=null),Object.freeze(o)}a(_c,"createFigureExportPayloadOptions");var lr=Object.freeze([.2126,.7152,.0722]),Ga=.5,Et=Object.freeze({scheme:"light",text:"#111111",mutedText:"#6b7280",frame:"#e5e7eb",surface:"#ffffff",surfaceInk:"#111111",halo:"#ffffff"}),Wa=Object.freeze({scheme:"dark",text:"#f3f4f6",mutedText:"#9ca3af",frame:"#374151",surface:"#111827",surfaceInk:"#f3f4f6",halo:"#111827"});function Sc({background:e,backgroundColor:t}){if(e==="transparent")return Et;let o=Nt(t);if(o===null)throw new TypeError("Figure ink requires an exact #RRGGBB background color.");return o[0]*lr[0]+o[1]*lr[1]+o[2]*lr[2]>=Ga?Et:Wa}a(Sc,"resolveFigureInk");function Nn(e,t){let o=[[e,t]];for(;o.length>0;){let[r,i]=o.pop();if(r===i)continue;if(r===null||i===null||typeof r!="object"||typeof i!="object")return!1;let n=r instanceof Uint8Array;if(n!==i instanceof Uint8Array)return!1;if(n){if(r.length!==i.length)return!1;for(let c=0;c<r.length;c++)if(r[c]!==i[c])return!1;continue}let s=Array.isArray(r);if(s!==Array.isArray(i))return!1;if(s){if(r.length!==i.length)return!1;for(let c=0;c<r.length;c++)o.push([r[c],i[c]]);continue}let l=Object.keys(r),f=Object.keys(i);if(l.length!==f.length)return!1;for(let c of l){if(!Object.prototype.hasOwnProperty.call(i,c))return!1;o.push([r[c],i[c]])}}return!0}a(Nn,"areLegendModelsSemanticallyEqual");var Ka=" (hidden)",cr=4;function Xa(e,t,o){let r=[],i="";for(let n of e.split(" ")){let s=i===""?n:`${i} ${n}`;i!==""&&o(s)>t?(r.push(i),i=n):i=s}return i!==""&&r.push(i),r}a(Xa,"noteLines");var fr=1.25;function In(e){let t=Array.isArray(e)?e:[],o=Math.max(1,t.length-1);return t.map((r,i)=>{let n=String(r??"").trim(),s=/^(.*\S)\s+(-?\d+(?:\.\d+)?)%$/.exec(n),l=s===null?i/o:Number(s[2])/100;return{color:s===null?n:s[1],offset:Math.min(1,Math.max(0,l))}}).filter(r=>r.color!=="")}a(In,"colorBarStops");function Dn(e){let t=(e?.categories||[]).length,o=e?.visible instanceof Uint8Array?e.visible:null,r=Array.isArray(e?.counts?.available)?e.counts.available:null,i=[];for(let n=0;n<t;n++)r!==null&&!(r[n]>0)||i.push({category:n,hidden:o!==null&&o[n]===0});return i}a(Dn,"legendEntries");var et=8,Re=10,pt=6,So=.5;function Ha(e){return Math.round(e)}a(Ha,"columnGapPx");var oo=8,jt=12,ur=6,Ya=12,To=.3,Va=.35;function no(e,t,o){let r=e+t/2;return{swatchY:r-Re/2,baseline:r+o*Va}}a(no,"entryPlacement");function ro(e){return Math.max(14,Math.round(e*1.2))}a(ro,"legendLineHeight");function Za(e,t){return e?Qr(String(e),t?.values??null):t?.kind==="continuous"?"Color scale":"Legend"}a(Za,"legendTitle");var qa=4;function Bn(e){return`rgb(${Rt(e).sample(.6).map(t=>Math.round(Math.max(0,Math.min(1,t))*255)).join(",")})`}a(Bn,"vectorKeyArrowCss");function Un(e){let t=Rt(e);return[0,.25,.5,.75,1].map(o=>({offset:o,color:`rgb(${t.sample(o).map(r=>Math.round(Math.max(0,Math.min(1,r))*255)).join(",")})`}))}a(Un,"vectorKeyRampStops");function _t({model:e,fieldKey:t,fontPx:o,measureText:r,placement:i,extentPx:n,minWidth:s=0,highlight:l=null,vectorKey:f=null}){if(i!=="beside"&&i!=="below")throw new TypeError("A legend is planned beside or below its plot.");if(e==null&&l===null&&f===null)throw new TypeError("A legend lists a model, the highlighted cells, a vector field's key, or several.");let c=Math.max(1,Number(n)||1),h=Za(t,e),p=r(h,o,600),x=et+o+oo,d=Math.max(s,i==="below"?c:0),g=l===null?0:Re+pt+r(l.label,o),w=l===null?0:oo+ro(o),y=a(I=>l===null?null:{label:l.label,color:l.color,top:I+oo},"highlightAt"),b=qa*o,M=f===null?0:Math.max(Re*2+pt+r(f.label,o),b+pt+r(f.speed,o)),A=f===null?0:oo+ro(o)*2,v=a(I=>f===null?null:{label:f.label,speed:f.speed,colormapId:f.colormapId,top:I+w+oo,rampWidth:b},"vectorAt"),E=w+A,O=a(I=>Math.ceil(Math.max(d,et*2+Math.max(I,g,M),et*2+p)),"boxWidth");if(e?.kind==="category"){let I=e.categories||[],F=Dn(e).map(({category:L,hidden:C})=>({category:L,hidden:C,label:`${I[L]===void 0?"":Jr(I[L])}${C?Ka:""}`})),$=F.length,j=0;for(let{label:L}of F){let C=r(L,o);C>j&&(j=C)}let B=ro(o),V=Math.ceil(Re+pt+j+Ha(o)),P,W;if(i==="beside")P=Math.max(1,Math.floor((c-x-E-et)/B)),W=Math.ceil($/P);else{let L=Math.max(1,Math.floor((c-et*2)/V));P=Math.max(1,Math.ceil($/L)),W=Math.ceil($/P)}let N=Math.min($,P);return{kind:"category",title:h,fontPx:o,listTop:x,entries:F,lineHeight:B,columns:W,rowsPerColumn:P,columnWidth:V,highlight:y(x+N*B),vectorKey:v(x+N*B),width:O(W*V),height:Math.ceil(x+N*B+E+et)}}if(e?.kind==="continuous"){let I=e.colorbar?.min??e.stats?.min,F=e.colorbar?.max??e.stats?.max,$=Pt(Number(I)),j=Pt(Number(F)),B=Qa(e,I,F),V=a(U=>r(U,o),"measure"),P=0;if(B!==null)for(let U of B.split(" "))P=Math.max(P,V(U));let W=O(Math.max(V($)+Ya+V(j),P)),N=W-et*2,L=B===null?[]:Xa(B,N,V),C=x+jt+ur,k=L.length===0?C+o:C+o*2+cr+(L.length-1)*o*fr;return{kind:"continuous",title:h,fontPx:o,listTop:x,barWidth:N,minText:$,maxText:j,noteLines:L,highlight:y(k+o*To),vectorKey:v(k+o*To),width:W,height:Math.ceil(k+o*To+E+et)}}let R=et+o*(1+To);return{kind:"other",title:h,fontPx:o,listTop:x,highlight:y(R),vectorKey:v(R),width:O(0),height:Math.ceil(R+E+et)}}a(_t,"planLegend");function jn(e,t,o){let r=t+et,{swatchY:i,baseline:n}=no(o+e.highlight.top,ro(e.fontPx),e.fontPx);return{itemX:r,swatchY:i,labelX:r+Re+pt,baseline:n}}a(jn,"highlightPlacement");function Gn(e,t,o){let r=t+et,i=ro(e.fontPx),n=no(o+e.vectorKey.top,i,e.fontPx),s=no(o+e.vectorKey.top+i,i,e.fontPx),l=n.swatchY+Re/2,f=r+Re*2,c=Re*.45;return{arrow:{x0:r,x1:f,y:l,head:c},labelX:f+pt,labelBaseline:n.baseline,ramp:{x:r,y:s.swatchY,width:e.vectorKey.rampWidth,height:Re},speedX:r+e.vectorKey.rampWidth+pt,speedBaseline:s.baseline}}a(Gn,"vectorKeyPlacement");function Wn(e,t){if(!t||typeof t!="object")throw new TypeError("A figure legend is drawn from its plan (planLegend).");let o=e?.kind==="category"||e?.kind==="continuous"?e.kind:"other";if(t.kind!==o)throw new TypeError(`A ${o} legend cannot be drawn from a ${t.kind} plan.`);if(o==="category"){let r=Dn(e);if(t.entries.length!==r.length||t.entries.some((i,n)=>i.category!==r[n].category||i.hidden!==r[n].hidden))throw new TypeError("A category legend plan must list the entries of its model (legendEntries).")}}a(Wn,"assertPlanOfModel");function Ja(e){return e?.logEnabled===!0||e?.scale==="log"||e?.colorbar?.scale==="log"}a(Ja,"isLogColorScale");function Qa(e,t,o){let r=e?.geneSample??null,i=e?.zeroGray?.drawn===!0,n=r!==null?`${on(r)}. ${tn(i)}`:i?"Gray: 0":null,s=[es(e,t,o),n].filter(l=>l!==null);return s.length===0?null:s.join(" · ")}a(Qa,"buildColorScaleNote");function es(e,t,o){if(!Ja(e))return e?.colorbar?.centered===!0?"Color scale centered at 0":null;let r=Number(t),i=Number(o);return Number.isFinite(r)&&Number.isFinite(i)&&r>0&&i>0?`Log10 color scale (midpoint ${Pt(Math.sqrt(r*i))})`:"Log10 color scale"}a(es,"scaleNote");function Kn(e){let t=null,o=null;for(let r of e){let i=r.scientificState.fieldKey,n=r.scientificState.legendModel;if(i===null||n===null)return null;if(t===null){t=i,o=n;continue}if(t!==i||!Nn(o,n))return null}return t===null||o===null?null:{fieldKey:t,model:o}}a(Kn,"resolveSharedGridLegend");function Uc({legendRect:e,legendPlan:t,model:o,fontFamily:r="Arial, Helvetica, sans-serif",idPrefix:i="legend",backgroundFill:n="#ffffff",ink:s=Et}){let l=s.mutedText,f=s.text,c=s.mutedText;if(!e)return{svg:"",defs:""};Wn(o,t);let{x:h,y:p,width:x,height:d}=e,g=et,w=t.fontPx,y=[],b=[];y.push(`<g font-family="${ce(r)}" font-size="${w}" fill="${s.text}">`);let M=n==="transparent"?"none":n;y.push(`<rect x="${h}" y="${p}" width="${x}" height="${d}" fill="${ce(M)}" stroke="${s.frame}" stroke-width="1"/>`),y.push(`<text x="${h+g}" y="${p+g+w}" font-weight="600">${ce(t.title)}</text>`);let A=p+t.listTop;if(t.kind==="category"){let{entries:v,rowsPerColumn:E,columnWidth:O,lineHeight:R}=t,I=o.colors;for(let F=0;F<v.length;F++){let $=Math.floor(F/E),j=F%E,B=h+g+$*O,{swatchY:V,baseline:P}=no(A+j*R,R,w),W=B+Re+pt,{category:N,hidden:L,label:C}=v[F];L?y.push(`<rect x="${B}" y="${V}" width="${Re}" height="${Re}" fill="none" stroke="${l}" stroke-width="1"/>`):y.push(`<rect x="${B}" y="${V}" width="${Re}" height="${Re}" fill="${Ho(I,N)}" stroke="${f}" stroke-width="${So}"/>`),y.push(`<text x="${W}" y="${P}" fill="${L?l:f}">${ce(C)}</text>`)}}else if(t.kind==="continuous"){let v=`${i}_grad`,E=In(o.colorStops);b.push(`<linearGradient id="${v}" x1="0" x2="1" y1="0" y2="0">`);for(let F of E)b.push(`<stop offset="${+(F.offset*100).toFixed(3)}%" stop-color="${F.color}"/>`);b.push("</linearGradient>");let O=t.barWidth;y.push(`<rect x="${h+g}" y="${A}" width="${O}" height="${jt}" fill="url(#${v})" stroke="${s.text}" stroke-width="0.5"/>`);let R=A+jt+ur;y.push(`<text x="${h+g}" y="${R+w}" fill="${c}">${ce(t.minText)}</text>`),y.push(`<text x="${h+g+O}" y="${R+w}" text-anchor="end" fill="${c}">${ce(t.maxText)}</text>`);let I=R+w*2+cr;t.noteLines.forEach((F,$)=>{y.push(`<text x="${h+g}" y="${I+$*w*fr}" fill="${c}">${ce(F)}</text>`)})}if(t.highlight!==null){let{itemX:v,swatchY:E,labelX:O,baseline:R}=jn(t,h,p);y.push(`<rect x="${v}" y="${E}" width="${Re}" height="${Re}" fill="${ce(t.highlight.color)}" stroke="${f}" stroke-width="${So}"/>`),y.push(`<text x="${O}" y="${R}" fill="${f}">${ce(t.highlight.label)}</text>`)}if(t.vectorKey){let v=Gn(t,h,p),E=Bn(t.vectorKey.colormapId),O=`${i}-vector-ramp`;b.push(`<linearGradient id="${ce(O)}">${Un(t.vectorKey.colormapId).map(j=>`<stop offset="${j.offset}" stop-color="${j.color}"/>`).join("")}</linearGradient>`);let{x0:R,x1:I,y:F,head:$}=v.arrow;y.push(`<path d="M${R} ${F}L${I-$} ${F}" stroke="${E}" stroke-width="${Math.max(1,w*.12)}"/>`),y.push(`<polygon points="${I} ${F} ${I-$} ${F-$*.6} ${I-$} ${F+$*.6}" fill="${E}"/>`),y.push(`<text x="${v.labelX}" y="${v.labelBaseline}" fill="${f}">${ce(t.vectorKey.label)}</text>`),y.push(`<rect x="${v.ramp.x}" y="${v.ramp.y}" width="${v.ramp.width}" height="${v.ramp.height}" fill="url(#${ce(O)})"/>`),y.push(`<text x="${v.speedX}" y="${v.speedBaseline}" fill="${f}">${ce(t.vectorKey.speed)}</text>`)}return y.push("</g>"),{svg:y.join(""),defs:b.length?`<defs>${b.join("")}</defs>`:""}}a(Uc,"renderSvgLegend");function jc({ctx:e,legendRect:t,legendPlan:o,model:r,fontFamily:i="Arial, Helvetica, sans-serif",backgroundFill:n="#ffffff",ink:s=Et}){let l=s.mutedText,f=s.text,c=s.mutedText;if(!e||!t)return;Wn(r,o);let{x:h,y:p,width:x,height:d}=t,g=et,w=o.fontPx;e.save(),n!=="transparent"&&(e.fillStyle=n,e.fillRect(h,p,x,d)),e.strokeStyle=s.frame,e.lineWidth=1,e.strokeRect(h,p,x,d),e.fillStyle=s.text,e.font=`600 ${w}px ${i}`,e.textAlign="left",e.textBaseline="alphabetic",e.fillText(o.title,h+g,p+g+w);let y=p+o.listTop;if(e.font=`${w}px ${i}`,o.kind==="category"){let{entries:b,rowsPerColumn:M,columnWidth:A,lineHeight:v}=o,E=r.colors;for(let O=0;O<b.length;O++){let R=Math.floor(O/M),I=O%M,F=h+g+R*A,{swatchY:$,baseline:j}=no(y+I*v,v,w),B=F+Re+pt,{category:V,hidden:P,label:W}=b[O];P?(e.strokeStyle=l,e.lineWidth=1,e.strokeRect(F,$,Re,Re)):(e.fillStyle=Ho(E,V),e.fillRect(F,$,Re,Re),e.strokeStyle=f,e.lineWidth=So,e.strokeRect(F,$,Re,Re)),e.fillStyle=P?l:f,e.fillText(W,B,j)}}else if(o.kind==="continuous"){let b=o.barWidth,M=e.createLinearGradient(h+g,0,h+g+b,0);for(let v of In(r.colorStops))M.addColorStop(v.offset,v.color);e.fillStyle=M,e.fillRect(h+g,y,b,jt),e.strokeStyle=s.text,e.lineWidth=.5,e.strokeRect(h+g,y,b,jt);let A=y+jt+ur;e.fillStyle=c,e.textAlign="left",e.fillText(o.minText,h+g,A+w),e.textAlign="right",e.fillText(o.maxText,h+g+b,A+w),e.textAlign="left",o.noteLines.forEach((v,E)=>{e.fillText(v,h+g,A+w*2+cr+E*w*fr)})}if(o.highlight!==null){let{itemX:b,swatchY:M,labelX:A,baseline:v}=jn(o,h,p);e.fillStyle=o.highlight.color,e.fillRect(b,M,Re,Re),e.strokeStyle=f,e.lineWidth=So,e.strokeRect(b,M,Re,Re),e.fillStyle=f,e.textAlign="left",e.fillText(o.highlight.label,A,v)}if(o.vectorKey){let b=Gn(o,h,p),M=Bn(o.vectorKey.colormapId),{x0:A,x1:v,y:E,head:O}=b.arrow;e.strokeStyle=M,e.fillStyle=M,e.lineWidth=Math.max(1,w*.12),e.beginPath(),e.moveTo(A,E),e.lineTo(v-O,E),e.stroke(),e.beginPath(),e.moveTo(v,E),e.lineTo(v-O,E-O*.6),e.lineTo(v-O,E+O*.6),e.closePath(),e.fill();let R=e.createLinearGradient(b.ramp.x,0,b.ramp.x+b.ramp.width,0);for(let I of Un(o.vectorKey.colormapId))R.addColorStop(I.offset,I.color);e.fillStyle=R,e.fillRect(b.ramp.x,b.ramp.y,b.ramp.width,b.ramp.height),e.fillStyle=f,e.textAlign="left",e.fillText(o.vectorKey.label,b.labelX,b.labelBaseline),e.fillText(o.vectorKey.speed,b.speedX,b.speedBaseline)}e.restore()}a(jc,"drawCanvasLegend");function ot(e,t){let[o,r,i]=t;return{x:e[0]*o+e[4]*r+e[8]*i+e[12],y:e[1]*o+e[5]*r+e[9]*i+e[13],z:e[2]*o+e[6]*r+e[10]*i+e[14],w:e[3]*o+e[7]*r+e[11]*i+e[15]}}a(ot,"toClipSpace");function ko(e,t){let o=0,r=1,i=[[e.z+e.w,t.z+t.w],[e.w-e.z,t.w-t.z]];for(let[n,s]of i){if(n<0&&s<0)return null;if(n===s)continue;let l=n/(n-s);n<0?l>o&&(o=l):s<0&&l<r&&(r=l)}return r>o?[o,r]:null}a(ko,"clipSegmentDepthRange");function At(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(At,"lerpPoint");function Ro({renderState:e,plotRect:t,crop:o=null}){let{source:r,scale:i,viewportToPlot:n}=It({renderState:e,plotRect:t,crop:o}),s=r.viewportWidth,l=r.viewportHeight,f=a(h=>h.w>1e-9?{x:(h.x/h.w*.5+.5)*s,y:(-h.y/h.w*.5+.5)*l}:null,"clipToViewport"),c=a(h=>{let p=f(h);return p===null?null:n(p.x,p.y)},"toPlot");return{viewportW:s,viewportH:l,srcX0:r.x,srcY0:r.y,srcW:r.width,srcH:r.height,scale:i,viewportToPlot:n,clipToViewport:f,toPlot:c}}a(Ro,"createPlotProjection");function $o(e){let t=e[0],o=e[1],r=e[2],i=e[3],n=e[4],s=e[5],l=e[6],f=e[7],c=e[8],h=e[9],p=e[10],x=e[11],d=e[12],g=e[13],w=e[14],y=e[15],b=t*s-o*n,M=t*l-r*n,A=t*f-i*n,v=o*l-r*s,E=o*f-i*s,O=r*f-i*l,R=c*g-h*d,I=c*w-p*d,F=c*y-x*d,$=h*w-p*g,j=h*y-x*g,B=p*y-x*w,V=b*B-M*j+A*$+v*F-E*I+O*R;if(!Number.isFinite(V)||V===0)return null;let P=1/V;return[(s*B-l*j+f*$)*P,(r*j-o*B-i*$)*P,(g*O-w*E+y*v)*P,(p*E-h*O-x*v)*P,(l*F-n*B-f*I)*P,(t*B-r*F+i*I)*P,(w*A-d*O-y*M)*P,(c*O-p*A+x*M)*P,(n*j-s*F+f*R)*P,(o*F-t*j-i*R)*P,(d*E-g*A+y*b)*P,(h*A-c*E-x*b)*P,(s*I-n*$-l*R)*P,(t*$-o*I+r*R)*P,(g*M-d*v-w*b)*P,(c*v-h*M+p*b)*P]}a($o,"invertMatrix4");function Xn(e,t,o,r){let i=e[0]*t+e[4]*o+e[8]*r+e[12],n=e[1]*t+e[5]*o+e[9]*r+e[13],s=e[2]*t+e[6]*o+e[10]*r+e[14],l=e[3]*t+e[7]*o+e[11]*r+e[15];return Math.abs(l)>1e-12?[i/l,n/l,s/l]:null}a(Xn,"unproject");function ts(e,t,o,r,i){let n=Xn(e,o,r,-1),s=Xn(e,o,r,1);if(n===null||s===null)return null;let l=s[2]-n[2];if(l===0)return null;let f=(i-n[2])/l;if(!Number.isFinite(f))return null;let c=[n[0]+(s[0]-n[0])*f,n[1]+(s[1]-n[1])*f,i];return t[3]*c[0]+t[7]*c[1]+t[11]*c[2]+t[15]>0?c:null}a(ts,"rayOnPlane");function Zn({dimension:e,navigationMode:t}){return e<=2&&t==="planar"}a(Zn,"figureViewHasAxes");function qn(e,t){return e.map(o=>t===!0&&Zn({dimension:o.scientificState.dimensionLevel,navigationMode:o.cameraState.navigationMode}))}a(qn,"figurePanelAxes");function Jn({renderState:e,crop:t=null,dimension:o,cameraState:r,normTransform:i}){let n=sn({renderState:e,crop:t}),s=ct(r,"Figure axis camera state"),l=2*n.x/n.viewportWidth-1,f=2*(n.x+n.width)/n.viewportWidth-1,c=1-2*n.y/n.viewportHeight,h=1-2*(n.y+n.height)/n.viewportHeight,p=[[l,h],[f,h],[l,c],[f,c]];if(!Zn({dimension:o,navigationMode:s.navigationMode}))throw new RangeError("Only a 1-D or 2-D view seen planar has axes (figureViewHasAxes).");let x=e.mvpMatrix,d=$o(x);if(d===null)return null;let g=a((A,v)=>{let E=ts(d,x,A,v,0);return E===null?null:un(E[0],E[1],i)},"toAxes"),w=1/0,y=-1/0,b=1/0,M=-1/0;for(let[A,v]of p){let E=g(A,v);if(E===null||!Number.isFinite(E.x)||!Number.isFinite(E.y))return null;E.x<w&&(w=E.x),E.x>y&&(y=E.x),E.y<b&&(b=E.y),E.y>M&&(M=E.y)}return!(y>w)||!(M>b)?null:{minX:w,maxX:y,minY:b,maxY:M}}a(Jn,"computeSourceAxisBounds");function os({ticks:e,step:t}){let o=0;for(let i of e)o=Math.max(o,Math.abs(i));let r=Wr(o,t);return e.map(i=>Pt(i,r))}a(os,"tickLabels");var rs=5,ns=.5,is=[1,2,2.5,4,5];function as(e){let t=Math.floor(Gr(e)),o=+`1e${t}`,r=e/o;for(let i of is)if(i>r*(1+1e-9))return i*o;return+`1e${t+1}`}a(as,"nextNiceStep");function ss(e,t,o){if(!Number.isFinite(e)||!Number.isFinite(t)||!(t>e))throw new RangeError("Figure axis bounds must be finite with max above min.");if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis step must be a finite positive number.");let r=t-e,i=r*1e-9,n=[];for(let s=Math.ceil((e-i)/o);s*o<=t+i;s++)n.push(+(s*o).toFixed(12));return{labels:os({ticks:n,step:o}),fractions:n.map(s=>Math.min(1,Math.max(0,(s-e)/r)))}}a(ss,"axisTicksAtStep");function Hn({min:e,max:t,lengthPx:o,direction:r,fontPx:i,measureText:n}){if(!(o>0)||!Number.isFinite(o))throw new RangeError("Figure axis length must be a finite positive number.");if(r!=="x"&&r!=="y")throw new TypeError('Figure axis direction must be "x" or "y".');let s=Math.max(4,i*ns),l=a(p=>r==="x"?n(p,i):i,"extentOf"),f=a(p=>{let x=p.labels.map(l);for(let d=1;d<p.fractions.length;d++)if((p.fractions[d]-p.fractions[d-1])*o<(x[d-1]+x[d])/2+s)return!1;return!0},"fits"),c=an(e,t,rs).step,h=null;for(;;){let p=ss(e,t,c);if(p.labels.length>=2&&f(p))return p;if(p.labels.length===1&&h===null&&(h=p),c>=t-e)return h??p;c=as(c)}}a(Hn,"planAxisTicks");var Yn=6,Gt=5,io=.8,Ot=.3,ls=.35,cs=.3,fs=.4,us=4;function Vn(e,t){if(!(Number.isFinite(e)&&e>0))throw new RangeError(`Figure axes are drawn with a positive ${t} font size, not ${e}.`);return Math.max(6,Math.round(e))}a(Vn,"axisFontOf");function dr({bounds:e,plotWidth:t,plotHeight:o,xLabel:r="",yLabel:i="",tickFontPx:n,labelFontPx:s=null,measureText:l}){if(!(t>0)||!(o>0)||!Number.isFinite(t)||!Number.isFinite(o))throw new RangeError("Figure axes are planned for a plot of finite positive size.");let f=Vn(n,"tick"),c=s===null?f:Vn(s,"axis label"),h=Hn({min:e.minX,max:e.maxX,lengthPx:t,direction:"x",fontPx:f,measureText:l}),p=Hn({min:e.minY,max:e.maxY,lengthPx:o,direction:"y",fontPx:f,measureText:l}),x=String(r??"").trim(),d=String(i??"").trim(),g=Math.max(3,Math.round(f*cs)),w=Math.max(4,Math.round(c*fs)),y=o+Yn,b=-Yn,M=[{x1:0,y1:y,x2:t,y2:y},{x1:b,y1:0,x2:b,y2:o}],A=[],v=b-Gt,E=t,O=0,R=y+Gt,I=a((N,L,C,k)=>{v=Math.min(v,N),E=Math.max(E,L),O=Math.min(O,C),R=Math.max(R,k)},"reach"),F=b-Gt-g,$=F,j=[];p.fractions.forEach((N,L)=>{let C=o-N*o;M.push({x1:b,y1:C,x2:b-Gt,y2:C});let k=C+ls*f,U=F-l(p.labels[L],f);$=Math.min($,U),A.push({text:p.labels[L],x:F,y:k,anchor:"end",fontPx:f,vertical:!1}),j.push({left:U,bottom:k+Ot*f}),I(U,F,k-io*f,k+Ot*f)});let B=h.labels.map(N=>l(N,f)/2),V=y+Gt+g;h.fractions.forEach((N,L)=>{let C=N*t-B[L];for(let k of j)C<F&&k.left<N*t+B[L]&&(V=Math.max(V,k.bottom+g))});let P=V+io*f;if(h.fractions.forEach((N,L)=>{let C=N*t;M.push({x1:C,y1:y,x2:C,y2:y+Gt});let k=B[L];A.push({text:h.labels[L],x:C,y:P,anchor:"middle",fontPx:f,vertical:!1}),I(C-k,C+k,V,P+Ot*f)}),x){let N=P+Ot*f+w+io*c,L=l(x,c)/2,C=Math.max(t/2,L);A.push({text:x,x:C,y:N,anchor:"middle",fontPx:c,vertical:!1}),I(C-L,C+L,N-io*c,N+Ot*c)}if(d){let N=$-w-Ot*c,L=l(d,c)/2,C=Math.min(o/2,o-L);A.push({text:d,x:N,y:C,anchor:"middle",fontPx:c,vertical:!0}),I(N-io*c,N+Ot*c,C-L,C+L)}let W=a(N=>N>0?Math.ceil(N+us):0,"margin");return{plotWidth:t,plotHeight:o,lines:M,texts:A,margins:{left:W(-v),right:W(E-t),top:W(-O),bottom:W(R-o)}}}a(dr,"planFigureAxes");function Qn(e,t){if(Math.abs(t.width-e.plotWidth)>1e-6||Math.abs(t.height-e.plotHeight)>1e-6)throw new RangeError("Figure axes are drawn on the plot they were planned for (planFigureAxes).");let{x:o,y:r}=t;return{lines:e.lines.map(i=>({x1:i.x1+o,y1:i.y1+r,x2:i.x2+o,y2:i.y2+r})),texts:e.texts.map(i=>({...i,x:i.x+o,y:i.y+r}))}}a(Qn,"placeFigureAxes");function of({plotRect:e,axes:t,fontFamily:o="Arial, Helvetica, sans-serif",color:r="#111"}){let{lines:i,texts:n}=Qn(t,e),s=[`<g font-family="${ce(o)}" fill="${ce(r)}" stroke="${ce(r)}" stroke-width="1">`];for(let l of i)s.push(`<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}"/>`);for(let l of n){let f=l.vertical?` transform="rotate(-90 ${l.x} ${l.y})"`:"";s.push(`<text x="${l.x}" y="${l.y}" text-anchor="${l.anchor}" font-size="${l.fontPx}" stroke="none"${f}>${ce(l.text)}</text>`)}return s.push("</g>"),s.join("")}a(of,"renderSvgAxes");var ds={middle:"center",end:"right"};function rf({ctx:e,plotRect:t,axes:o,fontFamily:r="Arial, Helvetica, sans-serif",color:i="#111"}){let{lines:n,texts:s}=Qn(o,t);e.save(),e.strokeStyle=i,e.fillStyle=i,e.lineWidth=1,e.textBaseline="alphabetic",e.beginPath();for(let l of n)e.moveTo(l.x1,l.y1),e.lineTo(l.x2,l.y2);e.stroke();for(let l of s)e.font=`${l.fontPx}px ${r}`,e.textAlign=ds[l.anchor],l.vertical?(e.save(),e.translate(l.x,l.y),e.rotate(-Math.PI/2),e.fillText(l.text,0,0),e.restore()):e.fillText(l.text,l.x,l.y);e.restore()}a(rf,"drawCanvasAxes");function hs(e){if(!Number.isSafeInteger(e)||e<0)throw new RangeError("Figure export panel index must be a non-negative integer.");let t=e,o="";do o=String.fromCharCode(65+t%26)+o,t=Math.floor(t/26)-1;while(t>=0);return o}a(hs,"panelLetter");function ei(e,t){return`${hs(t)}. ${String(e?.name??(e?.label||String(e?.id||"live")))}`}a(ei,"panelTitle");var ps=40,ms=.5,ys=.01,bs=.5;function ti({vectorField:e,positions:t,dimension:o,transparency:r,renderState:i,plotRect:n,crop:s=null}){let{label:l,colormapId:f,vectors:c,maxMagnitude:h,unitsPerRender:p}=e,{source:x,viewportToPlot:d}=It({renderState:i,plotRect:n,crop:s}),g=i.mvpMatrix,w=d(x.x,x.y),y=n.width/x.width,b=Math.max(n.width,n.height)/ps,M=Math.max(1,Math.round(n.width/b)),A=Math.max(1,Math.round(n.height/b)),v=n.width/M,E=n.height/A,O=ms*Math.min(v,E),R=3*O,I=M*A,F=new Float64Array(I),$=new Float64Array(I*2),j=new Float64Array(I),B=new Float64Array(3),V=new Float64Array(3),P=h>0?.01/h:0,W=0,N=r.length;for(let re=0;re<N;re++){if(r[re]!==1)continue;let ge=re*o,Se=0,de=!0;for(let ye=0;ye<o;ye++){let K=c[ge+ye];Number.isFinite(K)||(de=!1),Se+=K*K}if(!de)continue;let T=t[ge],Y=o>1?t[ge+1]:0,ee=o>2?t[ge+2]:0;if(!fn(g,x,T,Y,ee,B))continue;let X=c[ge],ne=o>1?c[ge+1]:0,q=o>2?c[ge+2]:0,le=0,we=0;if(P>0&&Se>0){if(!gs(g,x,T+X*P,Y+ne*P,ee+q*P,V))continue;le=(V[0]-B[0])*y/P,we=(V[1]-B[1])*y/P}W++;let $e=w.x+B[0]*y-n.x,Fe=w.y+B[1]*y-n.y,he=Math.max(0,Math.ceil(($e-R)/v-.5)),_e=Math.min(M-1,Math.floor(($e+R)/v-.5)),Ce=Math.max(0,Math.ceil((Fe-R)/E-.5)),Pe=Math.min(A-1,Math.floor((Fe+R)/E-.5)),ve=Math.sqrt(Se);for(let ye=Ce;ye<=Pe;ye++){let K=(ye+.5)*E-Fe;for(let J=he;J<=_e;J++){let Q=(J+.5)*v-$e,Z=Q*Q+K*K;if(Z>R*R)continue;let ie=Math.exp(-Z/(2*O*O)),be=ye*M+J;F[be]+=ie,$[be*2]+=ie*le,$[be*2+1]+=ie*we,j[be]+=ie*ve}}}let L={arrows:[],step:b,strokeWidth:xs(b),speedMax:h*p,colormapId:f,label:l,cells:W};if(W===0)return L;let C=[...F].filter(re=>re>0).sort((re,ge)=>re-ge),k=C[Math.min(C.length-1,Math.floor(.99*(C.length-1)))],U=ys*k,H=0,Ee=0;for(let re=0;re<I;re++){if(!(F[re]>0)||F[re]<U)continue;let ge=Math.max(1,F[re]);H+=Math.hypot($[re*2],$[re*2+1])/ge,Ee++}if(!(H>0))return L;let ke=bs*Math.min(v,E)/(H/Ee),We=Rt(f),Ne=[];for(let re=0;re<I;re++){if(!(F[re]>0)||F[re]<U)continue;let ge=Math.max(1,F[re]),Se=$[re*2]/ge*ke,de=$[re*2+1]/ge*ke,T=Math.hypot(Se,de);if(!(T>.05*v))continue;let Y=n.x+(re%M+.5)*v,ee=n.y+(Math.floor(re/M)+.5)*E,X=Math.min(1,j[re]/F[re]/h),ne=We.sample(X).map(q=>Math.round(Math.max(0,Math.min(1,q))*255));Ne.push({x0:Y-Se/2,y0:ee-de/2,x1:Y+Se/2,y1:ee+de/2,head:Math.min(T*.45,.4*Math.min(v,E)),rgb:ne})}return{...L,arrows:Ne}}a(ti,"planVectorFieldFigure");function xs(e){return Math.max(.6,e*.07)}a(xs,"strokeWidthOf");function gs(e,t,o,r,i,n){let s=e[3]*o+e[7]*r+e[11]*i+e[15];return!(s>0)||s===1/0?!1:(n[0]=((e[0]*o+e[4]*r+e[8]*i+e[12])/s*.5+.5)*t.viewportWidth-t.x,n[1]=(.5-(e[1]*o+e[5]*r+e[9]*i+e[13])/s*.5)*t.viewportHeight-t.y,!0)}a(gs,"projectUnbounded");function oi(e){let t=e.x1-e.x0,o=e.y1-e.y0,r=Math.hypot(t,o),i=t/r,n=o/r,s=e.x1-i*e.head,l=e.y1-n*e.head,f=e.head*.5;return[e.x1,e.y1,s-n*f,l+i*f,s+n*f,l-i*f]}a(oi,"headOf");function ri(e){let t=e.x1-e.x0,o=e.y1-e.y0,r=Math.hypot(t,o);return[e.x1-t/r*e.head*.8,e.y1-o/r*e.head*.8]}a(ri,"shaftEnd");function ws(e){return e===0?"0":e>=100?String(Math.round(e)):String(Number(e.toPrecision(3)))}a(ws,"formatSpeed");function ni(e){return[`${e.label}: mean arrows of nearby cells`,`speed 0 – ${ws(e.speedMax)}`]}a(ni,"vectorFieldKeyText");function ii(e){let[t,o]=ni({label:e.label,speedMax:e.maxMagnitude*e.unitsPerRender});return{label:t,speed:o,colormapId:e.colormapId}}a(ii,"vectorFieldLegendKey");var fe=a(e=>e.toFixed(2),"f");function vs(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i,haloColor:n,inPlotKey:s}){if(typeof s!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");let l=['<g class="cellucid-vector-field" stroke-linecap="round" stroke-linejoin="round">'],f=e.strokeWidth;for(let c of e.arrows){let[h,p]=ri(c),x=oi(c).map(fe).join(" "),d=`rgb(${c.rgb.join(",")})`,g=ce(n);l.push(`<path d="M${fe(c.x0)} ${fe(c.y0)}L${fe(h)} ${fe(p)}" fill="none" stroke="${g}" stroke-width="${fe(f*2.6)}"/><polygon points="${x}" fill="${g}" stroke="${g}" stroke-width="${fe(f*1.6)}"/><path d="M${fe(c.x0)} ${fe(c.y0)}L${fe(h)} ${fe(p)}" fill="none" stroke="${d}" stroke-width="${fe(f)}"/><polygon points="${x}" fill="${d}"/>`)}return l.push("</g>"),s&&l.push(_s(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i})),l.join("")}a(vs,"renderSvgVectorField");function Es(e,t,o,r){let i=[];for(let n of e.split(" ")){let s=i.length-1;s>=0&&r(`${i[s]} ${n}`,o)<=t?i[s]=`${i[s]} ${n}`:i.push(n)}return i}a(Es,"wrapWords");function ai(e,{plotRect:t,fontSizePx:o,measure:r}){let[i,n]=ni(e),s=Math.max(8,o*.85),l=s*.5,f=s*5,c=s*2.2,h=t.width-l*4-c,p=r(i,s)<=h?[i]:Es(i,h,s,r),x=[...p,n],g=Math.max(...p.map(M=>r(M,s)+c),r(n,s)+f+s*.6)+l*2,w=s*(1.4*(x.length-1)+1.2)+l*2,y=Math.max(t.x+l,t.x+t.width-g-l),b=Math.max(t.y+l,t.y+t.height-w-l);return{lines:x,labelLines:p.length,size:s,pad:l,rampWidth:f,x:y,y:b,width:g,height:w}}a(ai,"planVectorFieldKey");function si(e,t){return e.length*t*.62}a(si,"estimateTextWidth");function _s(e,{plotRect:t,ink:o,fontFamily:r,fontSizePx:i}){if(e.arrows.length===0)return"";let n=ai(e,{plotRect:t,fontSizePx:i,measure:si}),s=Rt(e.colormapId),l=[0,.25,.5,.75,1].map(b=>{let M=s.sample(b).map(A=>Math.round(Math.max(0,Math.min(1,A))*255));return`<stop offset="${b}" stop-color="rgb(${M.join(",")})"/>`}).join(""),f=`cellucid-vector-ramp-${Math.round(n.x)}-${Math.round(n.y)}`,c=n.y+n.pad+n.size,h=a(b=>c+b*n.size*1.4,"lineAt"),p=h(n.labelLines),x=c-n.size*.35,d=s.sample(.6).map(b=>Math.round(Math.max(0,Math.min(1,b))*255)),g=n.x+n.pad,w=g+n.size*1.6,y=n.lines.slice(0,n.labelLines).map((b,M)=>`<text x="${fe(w+n.size*.6)}" y="${fe(h(M))}" fill="${ce(o.surfaceInk)}">${ce(b)}</text>`).join("");return`<g class="cellucid-vector-field-key" font-family="${ce(r)}" font-size="${fe(n.size)}"><defs><linearGradient id="${f}">${l}</linearGradient></defs><rect x="${fe(n.x)}" y="${fe(n.y)}" width="${fe(n.width)}" height="${fe(n.height)}" rx="${fe(n.size*.3)}" fill="${ce(o.surface)}" fill-opacity="0.85" stroke="${ce(o.frame)}"/><path d="M${fe(g)} ${fe(x)}L${fe(w-n.size*.4)} ${fe(x)}" stroke="rgb(${d.join(",")})" stroke-width="${fe(Math.max(1,n.size*.12))}"/><polygon points="${fe(w)} ${fe(x)} ${fe(w-n.size*.55)} ${fe(x-n.size*.3)} ${fe(w-n.size*.55)} ${fe(x+n.size*.3)}" fill="rgb(${d.join(",")})"/>`+y+`<rect x="${fe(g)}" y="${fe(p-n.size*.75)}" width="${fe(n.rampWidth)}" height="${fe(n.size*.7)}" fill="url(#${f})"/><text x="${fe(g+n.rampWidth+n.size*.6)}" y="${fe(p)}" fill="${ce(o.surfaceInk)}">${ce(n.lines[n.labelLines])}</text></g>`}a(_s,"renderSvgKey");function As(e,t,{plotRect:o,ink:r,fontFamily:i,fontSizePx:n,haloColor:s,inPlotKey:l}){if(typeof l!="boolean")throw new TypeError("A vector field is drawn with its key in the plot or in the legend (inPlotKey).");e.save(),e.lineCap="round",e.lineJoin="round";let f=t.strokeWidth;for(let c of["halo","color"])for(let h of t.arrows){let[p,x]=ri(h),d=oi(h),g=c==="halo"?s:`rgb(${h.rgb.join(",")})`;e.strokeStyle=g,e.fillStyle=g,e.lineWidth=c==="halo"?f*2.6:f,e.beginPath(),e.moveTo(h.x0,h.y0),e.lineTo(p,x),e.stroke(),e.beginPath(),e.moveTo(d[0],d[1]),e.lineTo(d[2],d[3]),e.lineTo(d[4],d[5]),e.closePath(),e.fill(),c==="halo"&&(e.lineWidth=f*1.6,e.stroke())}if(l&&t.arrows.length>0){let c=ai(t,{plotRect:o,fontSizePx:n,measure:a((A,v)=>(e.font=`${v}px ${i}`,Math.max(e.measureText(A).width,si(A,v))),"measure")}),h=Rt(t.colormapId);e.globalAlpha=.85,e.fillStyle=r.surface,e.fillRect(c.x,c.y,c.width,c.height),e.globalAlpha=1,e.strokeStyle=r.frame,e.lineWidth=1,e.strokeRect(c.x,c.y,c.width,c.height);let p=c.y+c.pad+c.size,x=a(A=>p+A*c.size*1.4,"lineAt"),d=x(c.labelLines),g=p-c.size*.35,w=`rgb(${h.sample(.6).map(A=>Math.round(Math.max(0,Math.min(1,A))*255)).join(",")})`,y=c.x+c.pad,b=y+c.size*1.6;e.strokeStyle=w,e.fillStyle=w,e.lineWidth=Math.max(1,c.size*.12),e.beginPath(),e.moveTo(y,g),e.lineTo(b-c.size*.4,g),e.stroke(),e.beginPath(),e.moveTo(b,g),e.lineTo(b-c.size*.55,g-c.size*.3),e.lineTo(b-c.size*.55,g+c.size*.3),e.closePath(),e.fill();let M=e.createLinearGradient(y,0,y+c.rampWidth,0);for(let A of[0,.25,.5,.75,1])M.addColorStop(A,`rgb(${h.sample(A).map(v=>Math.round(Math.max(0,Math.min(1,v))*255)).join(",")})`);e.fillStyle=M,e.fillRect(y,d-c.size*.75,c.rampWidth,c.size*.7),e.fillStyle=r.surfaceInk,e.font=`${c.size}px ${i}`,e.textBaseline="alphabetic",e.textAlign="left",c.lines.slice(0,c.labelLines).forEach((A,v)=>e.fillText(A,b+c.size*.6,x(v))),e.fillText(c.lines[c.labelLines],y+c.rampWidth+c.size*.6,d)}e.restore()}a(As,"drawCanvasVectorField");function df({data:e,dimension:t,renderState:o,plotRect:r,crop:i,ink:n,fontFamily:s,fontSizePx:l,haloColor:f,inPlotKey:c}){if(e.vectorField===null||e.vectorField===void 0)return"";let h=ti({vectorField:e.vectorField,positions:e.positions,dimension:t,transparency:e.transparency,renderState:o,plotRect:r,crop:i});return vs(h,{plotRect:r,ink:n,fontFamily:s,fontSizePx:l,haloColor:f,inPlotKey:c})}a(df,"vectorFieldSvgOf");function hf(e,{data:t,dimension:o,renderState:r,plotRect:i,crop:n,ink:s,fontFamily:l,fontSizePx:f,haloColor:c,inPlotKey:h}){if(t.vectorField===null||t.vectorField===void 0)return;let p=ti({vectorField:t.vectorField,positions:t.positions,dimension:o,transparency:t.transparency,renderState:r,plotRect:i,crop:n});As(e,p,{plotRect:i,ink:s,fontFamily:l,fontSizePx:f,haloColor:c,inPlotKey:h})}a(hf,"drawCanvasVectorFieldOf");var Fo={wide:1.3,upper:.85,lowerOrDigit:.7,narrow:.45},Ms=1.1;function Ts(e,t,o=400){let r=0;for(let i of String(e??""))/[MWmw@%&]/.test(i)||i.codePointAt(0)>126?r+=Fo.wide:/[A-Z]/.test(i)?r+=Fo.upper:/[a-z0-9]/.test(i)?r+=Fo.lowerOrDigit:r+=Fo.narrow;return r*t*(o>=600?Ms:1)}a(Ts,"estimateTextWidth");var Oo=null,hr="";function Ss(){if(Oo!==null)return Oo;if(typeof OffscreenCanvas!="function")return null;let e=null;try{e=new OffscreenCanvas(1,1).getContext("2d")}catch{return null}return e===null||typeof e.measureText!="function"?null:(Oo=e,hr="",Oo)}a(Ss,"canvasContext");function pr(e){let t=String(e||"Arial, Helvetica, sans-serif");return(o,r,i=400)=>{let n=Ss();if(n===null)return Ts(o,r,i);let s=`${i===400?"":`${i} `}${r}px ${t}`;return s!==hr&&(n.font=s,hr=s),n.measureText(String(o??"")).width}}a(pr,"figureTextMeasure");var Be=20,zo=34,yr=14,Wt=16,ks=10,ci=a(e=>ks*e,"legendMinWidthBeside"),Rs=10,Co=8,mr=96,$s=.5,fi=80,Fs=64,Mt=1e-6;function ui(e){let t=Number(e);return t>0?t:yr}a(ui,"titleFontOf");function di(e){let t=Number(e);return t>0?t:12}a(di,"legendFontOf");function hi({width:e,height:t,plotAspect:o,title:r="",titleFontSizePx:i=yr,axes:n=null,includeLegend:s=!0,legendPosition:l="right",legendModel:f=null,legendFieldKey:c=null,legendHighlight:h=null,legendVectorKey:p=null,legendFontSizePx:x=12,fontFamily:d="Arial, Helvetica, sans-serif",measureText:g=null}){let w=g??pr(d),y=String(r||"").trim(),b=y!=="",M=ui(i),{width:A,height:v}=cn({aspect:o,width:Math.max(1,Math.round(e)),height:Math.max(1,Math.round(t))}),E=n===null?null:dr({...n,plotWidth:A,plotHeight:v,measureText:w}),O=a(Ee=>Math.max(Rs,E===null?0:E.margins[Ee]),"margin"),R=O("left"),I=O("right"),F=O("top"),$=O("bottom"),j=b?zo:0,B={x:Be+R,y:Be+j+F,width:A,height:v},V=B.x+A+I,P=B.y+v+$,W=null,N=null;if(s&&(f||h||p)){let Ee=di(x);l==="right"?(N=_t({model:f,fieldKey:c,fontPx:Ee,measureText:w,placement:"beside",extentPx:v,minWidth:ci(Ee),highlight:h,vectorKey:p}),W={x:V+Wt,y:B.y,width:N.width,height:N.height}):(N=_t({model:f,fieldKey:c,fontPx:Ee,measureText:w,placement:"below",extentPx:A,highlight:h,vectorKey:p}),W={x:B.x,y:P+Wt,width:N.width,height:N.height})}let L=b?w(y,M):0,C=Math.max(V,W?W.x+W.width:0,Be+L),k=Math.max(P,W?W.y+W.height:0),U=Math.ceil(C+Be),H=Math.ceil(k+Be);return{outerPadding:Be,totalWidth:U,totalHeight:H,titleFontPx:M,titleRect:b?{x:Be,y:Be,width:U-Be*2,height:zo}:null,plotRect:B,axes:E,legendRect:W,legendPlan:N,vectorKeyInLegend:N!==null&&N.vectorKey!==null&&N.vectorKey!==void 0}}a(hi,"computeSingleViewLayout");function Os(e,t){return e.label===t.label&&e.speed===t.speed&&e.colormapId===t.colormapId}a(Os,"sameVectorKey");function zs(e,t){if(!Number.isSafeInteger(e)||e<1)throw new RangeError("A grid figure arranges one or more panels.");if(!Number.isSafeInteger(t)||t<1)throw new RangeError("A grid figure needs its arrangement's columns (a whole number, at least 1).");let o=Math.min(t,e);return{cols:o,rows:Math.ceil(e/o)}}a(zs,"computeGridDims");function Cs(e){return{padding:De(Math.round(e*.65),6,12),header:Math.max(18,Math.round(e*1.5))}}a(Cs,"gridCellMetrics");function Ls({plotHeight:e,cols:t,rows:o,plotAspects:r,titleWidths:i,panelAxes:n,paneLegends:s,sharedLegend:l,legendPosition:f,metrics:c,legendFontPx:h,measure:p}){let{padding:x,header:d}=c,g=new Array(t).fill(0),w=new Array(t).fill(0),y=new Array(t).fill(0),b=new Array(t).fill(0),M=new Array(o).fill(0),A=new Array(o).fill(0),v=new Array(o).fill(0),E=new Array(o).fill(0),O=a(k=>k%t,"colOf"),R=a(k=>Math.floor(k/t),"rowOf"),I=r.map((k,U)=>{let H=O(U),Ee=R(U);if(y[H]=Math.max(y[H],e*k),n[U]===null)return null;let ke=dr({...n[U],plotWidth:e*k,plotHeight:e,measureText:p});return g[H]=Math.max(g[H],ke.margins.left),w[H]=Math.max(w[H],ke.margins.right),M[Ee]=Math.max(M[Ee],ke.margins.top),A[Ee]=Math.max(A[Ee],ke.margins.bottom),ke}),F=s.map((k,U)=>{if(k===null||k.side!=="right")return null;let H=_t({model:k.model,fieldKey:k.fieldKey,fontPx:h,measureText:p,placement:"beside",extentPx:e,minWidth:mr,highlight:k.highlight,vectorKey:k.vectorKey});return b[O(U)]=Math.max(b[O(U)],Co+H.width),E[R(U)]=Math.max(E[R(U)],H.height),H}),$=y.map((k,U)=>g[U]+k+w[U]+b[U]);i.forEach((k,U)=>{let H=O(U),Ee=g[H]+(y[H]-e*r[U])/2;$[H]=Math.max($[H],Ee+k)});let j=a((k,U)=>_t({model:k.model,fieldKey:k.fieldKey,fontPx:h,measureText:p,placement:"below",extentPx:U,minWidth:mr,highlight:k.highlight,vectorKey:k.vectorKey}),"planBelow");s.forEach((k,U)=>{if(k===null||k.side!=="below")return;let H=O(U);$[H]=Math.max($[H],j(k,$[H]).width)}),s.forEach((k,U)=>{if(k===null||k.side!=="below")return;let H=j(k,$[O(U)]);F[U]=H,v[R(U)]=Math.max(v[R(U)],Co+H.height)});let B=$.map(k=>x*2+k),V=A.map((k,U)=>x*2+d+M[U]+Math.max(e+k+v[U],E[U])),P=B.reduce((k,U)=>k+U,0),W=V.reduce((k,U)=>k+U,0),N=null,L=P,C=W;return l!==null&&f==="right"?(N=_t({model:l.model,fieldKey:l.fieldKey,fontPx:h,measureText:p,placement:"beside",extentPx:W-x*2-d-M[0],minWidth:ci(h),highlight:l.highlight,vectorKey:l.vectorKey}),L=P+Wt+N.width,C=Math.max(W,x+d+M[0]+N.height)):l!==null&&(N=_t({model:l.model,fieldKey:l.fieldKey,fontPx:h,measureText:p,placement:"below",extentPx:P-x*2,highlight:l.highlight,vectorKey:l.vectorKey}),L=Math.max(P,x*2+N.width),C=W+Wt+N.height),{plotHeight:e,axes:I,colAxisLeft:g,colAxisRight:w,colPlotWidth:y,rowAxisTop:M,rowAxisBottom:A,colWidths:B,rowHeights:V,gridWidth:P,gridHeight:W,plans:F,sharedPlan:N,contentWidth:L,contentHeight:C}}a(Ls,"composeGrid");function pi({width:e,height:t,columns:o,views:r,plotAspects:i,panelAxes:n,title:s="",titleFontSizePx:l=yr,includeLegend:f=!0,legendPosition:c="right",legendHighlight:h=null,legendVectorKeys:p=null,fontSize:x,legendFontSizePx:d=12,fontFamily:g="Arial, Helvetica, sans-serif",measureText:w=null}){if(!Array.isArray(i)||i.length!==r.length)throw new TypeError("Grid figure layout requires one plot aspect per view.");if(!Array.isArray(n)||n.length!==r.length||n.some(K=>K!==null&&(typeof K!="object"||typeof K.bounds!="object"||K.bounds===null)))throw new TypeError("Grid figure layout requires what each panel's axes show, or null (figurePanelAxes).");if(h!==null&&(!Array.isArray(h.panels)||h.panels.length!==r.length))throw new TypeError("Grid figure layout requires whether each panel draws highlighted cells.");for(let K of i)if(!(typeof K=="number"&&Number.isFinite(K)&&K>0))throw new TypeError("A grid panel's plot aspect must be a finite positive number.");let y=w??pr(g),b=String(s||"").trim(),M=b!=="",A=ui(l),v=di(d),E=M?zo:0,O=Be,R=Be+E,I=Math.max(1,Math.round(e)),F=Math.max(1,Math.round(t)),{cols:$,rows:j}=zs(r.length,o),B=Cs(x),V=a(K=>h!==null&&h.panels[K]?h.entry:null,"highlightOf"),P=h!==null&&h.panels.some(Boolean)?h.entry:null;if(p!==null&&(!Array.isArray(p)||p.length!==r.length))throw new TypeError("Grid figure layout requires one vector field key (or null) per panel.");let W=a(K=>f&&p!==null?p[K]??null:null,"vectorKeyOf"),N=r.map((K,J)=>W(J)).filter(K=>K!==null),L=N.length>0&&N.every(K=>Os(K,N[0]))?N[0]:null,C=f?Kn(r):null,k=r.every(K=>K.scientificState.legendModel==null),U=N.length===0||L!==null,H=C!==null?{...C,highlight:P,vectorKey:L}:f&&k&&U&&(P!==null||L!==null)?{fieldKey:null,model:null,highlight:P,vectorKey:L}:null,Ee=r.map((K,J)=>y(ei(K,J),x)),ke=Fs;for(let K of i)ke=Math.max(ke,fi/K);ke=Math.ceil(ke-Mt);let We=a((K,J,Q=H)=>Ls({plotHeight:K,cols:$,rows:j,plotAspects:i,titleWidths:Ee,panelAxes:n,paneLegends:J,sharedLegend:Q,legendPosition:c,metrics:B,legendFontPx:v,measure:y}),"compose"),Ne=a(K=>Math.max((Be*2+K.contentWidth)/I,(Be*2+E+K.contentHeight)/F),"overflowOf"),re=a((K,J,Q=!0)=>Ne(We(K,J,Q?H:null))<=1+Mt,"fitsAt"),ge=a((K,J=!0)=>{let Q=a(be=>re(be,K,J),"fits"),Z=ke;if(!Q(Z))return Z;let ie=Math.max(Z,F);if(Q(ie))return ie;for(;ie-Z>1;){let be=Math.floor((Z+ie)/2);Q(be)?Z=be:ie=be}return Z},"largestFitting"),Se=ge(r.map(()=>null),!1),de=r.map(()=>null);if(f&&H===null){let K=r.map((Q,Z)=>{let ie=Q.scientificState.legendModel??null,be=V(Z),rt=W(Z);return ie===null&&be===null&&rt===null?null:{model:ie,fieldKey:ie===null?null:Q.scientificState.fieldKey,highlight:be,vectorKey:rt}}),J=a(Q=>K.map(Z=>Z===null?null:{...Z,side:Q}),"sided");if(c==="right"){let Q=K.map((Z,ie)=>{if(Z===null)return null;let be=_t({model:Z.model,fieldKey:Z.fieldKey,fontPx:v,measureText:y,placement:"beside",extentPx:Se,minWidth:mr,highlight:Z.highlight,vectorKey:Z.vectorKey});return{...Z,side:be.width<=Se*i[ie]?"right":"below"}});de=Y([Q,J("right"),J("below")])}else de=J("below")}function T(K){return Math.max(ge(K),Math.min(Se,Math.ceil(Se*$s-Mt)),ke)}a(T,"heightFor");function Y(K){let J=null;for(let Q of K){let Z=T(Q),ie=Math.max(1,Ne(We(Z,Q)));if(ie<=1+Mt)return Q;(J===null||ie<J.overflow-Mt||Math.abs(ie-J.overflow)<=Mt&&Z>J.plotHeight)&&(J={arrangement:Q,plotHeight:Z,overflow:ie})}return J.arrangement}a(Y,"arrangementOf");let ee=T(de),X=We(ee,de),{plotHeight:ne}=X,{padding:q,header:le}=B,we=[],$e=O;for(let K of X.colWidths)we.push($e),$e+=K;let Fe=[],he=R;for(let K of X.rowHeights)Fe.push(he),he+=K;let _e=r.map((K,J)=>{let Q=J%$,Z=Math.floor(J/$),ie=we[Q],be=Fe[Z],rt=ne*i[J],ue=ie+q+X.colAxisLeft[Q],ae={x:ue+(X.colPlotWidth[Q]-rt)/2,y:be+q+le+X.rowAxisTop[Z],width:rt,height:ne},Le=de[J],te=X.plans[J],xe=null;return Le!==null&&Le.side==="right"?xe={x:ue+X.colPlotWidth[Q]+X.colAxisRight[Q]+Co,y:ae.y,width:te.width,height:te.height}:Le!==null&&(xe={x:ie+q,y:ae.y+ne+X.rowAxisBottom[Z]+Co,width:te.width,height:te.height}),{legendModel:Le?.model??null,legendFieldKey:Le?.fieldKey??null,legendPlan:Le===null?null:te,legendSide:Le?.side??null,labelX:ae.x,labelY:be+q+Math.min(x,le),panelRect:{x:ie+1,y:be+1,width:X.colWidths[Q]-2,height:X.rowHeights[Z]-2},plotRect:ae,axes:X.axes[J],legendRect:xe,vectorKeyInLegend:W(J)!==null&&(Le!==null&&Le.vectorKey!==null||H!==null&&H.vectorKey!==null)}}),Ce=null;X.sharedPlan!==null&&(Ce=c==="right"?{x:O+X.gridWidth+Wt,y:R+q+le+X.rowAxisTop[0],width:X.sharedPlan.width,height:X.sharedPlan.height}:{x:O+q,y:R+X.gridHeight+Wt,width:X.sharedPlan.width,height:X.sharedPlan.height});let Pe=M?y(b,A):0,ve=Math.ceil(Math.max(O+X.contentWidth,Be+Pe)+Be-Mt),ye=Math.ceil(R+X.contentHeight+Be-Mt);return{outerPadding:Be,totalWidth:ve,totalHeight:ye,plotHeight:ne,titleFontPx:A,titleRect:M?{x:Be,y:Be,width:ve-Be*2,height:zo}:null,sharedLegend:H,sharedLegendRect:Ce,sharedLegendPlan:X.sharedPlan,panes:_e}}a(pi,"computeGridFigureLayout");function Tf(e,{includeLegend:t=e.options.includeLegend}={}){let o=e.options,r=e.views,i=o.crop,n=qn(r,o.includeAxes),s=r.map((x,d)=>{if(!n[d])return null;let g=Jn({renderState:x.renderState,crop:i,dimension:x.scientificState.dimensionLevel,cameraState:x.cameraState,normTransform:x.scientificState.normTransform});return g===null?null:{bounds:g,xLabel:o.xLabel,yLabel:o.yLabel,tickFontPx:o.tickFontSizePx,labelFontPx:o.axisLabelFontSizePx}}),l=t?dn(e):null,f=r.map(x=>t&&x.data?.vectorField?ii(x.data.vectorField):null),c=r.map(x=>ln({renderState:x.renderState,crop:i})),h={width:e.width,height:e.height,title:e.title.trim(),titleFontSizePx:o.titleFontSizePx,includeLegend:t,legendPosition:o.legendPosition,legendFontSizePx:o.legendFontSizePx,fontFamily:o.fontFamily};if(r.length===1){let x=r[0].scientificState,d={...h,plotAspect:c[0],axes:s[0],legendModel:t?x.legendModel:null,legendFieldKey:t?x.fieldKey:null,legendHighlight:l?.entry??null,legendVectorKey:f[0]};return{single:e.height===null?Ps(d):hi(d),grid:null}}let p={...h,columns:e.gridColumns,views:r,plotAspects:c,panelAxes:s,legendHighlight:l,legendVectorKeys:f,fontSize:o.fontSizePx};return{single:null,grid:e.height===null?Ns(p):pi(p)}}a(Tf,"computeFigureLayout");function mi(e,t){return e.totalWidth>=t?e:{...e,totalWidth:t,titleRect:e.titleRect===null?null:{...e.titleRect,width:t-e.outerPadding*2}}}a(mi,"widenTo");function Ps(e){let t=li(e);if(t.totalWidth<=Math.round(e.width)||e.legendPosition!=="right"||t.legendRect===null)return{...t,legendMovedBelow:!1};let o=li({...e,legendPosition:"bottom"});return o.totalWidth<t.totalWidth?{...o,legendMovedBelow:!0}:{...t,legendMovedBelow:!1}}a(Ps,"fillSingleViewWidth");function li(e){let t=Math.max(1,Math.round(e.width)),o=e.plotAspect,r=Math.min(fi,t),i=a(l=>hi({...e,width:l,height:Math.max(1,Math.ceil(l/o))}),"at"),n=t;for(;;){let l=i(n),f=l.totalWidth-t;if(f<=0)return mi(l,t);let c=Math.min(n-1,n-f);if(c<r)break;n=c}let s=null;for(let l=r;;l=Math.min(t,Math.ceil(l*1.25))){let f=i(l);if((s===null||f.totalWidth<s.totalWidth)&&(s=f),l>=t)break}return s}a(li,"fillWithLegendAsAsked");function Ns(e){let t=Math.max(1,Math.round(e.width)),o=Math.ceil(t/Math.min(...e.plotAspects))*Math.max(1,e.views.length);return mi(pi({...e,height:o+t}),t)}a(Ns,"fillGridWidth");function Lo(e){return Number(e)*180/Math.PI}a(Lo,"toDegrees");function Po(e){let t=Number(e);if(!Number.isFinite(t))return 0;for(;t<=-180;)t+=360;for(;t>180;)t-=360;return t}a(Po,"normalizeDegrees");function Kt(e,t){let o=e,r=t[0],i=t[1],n=t[2];return[o[0]*r+o[4]*i+o[8]*n,o[1]*r+o[5]*i+o[9]*n,o[2]*r+o[6]*i+o[10]*n]}a(Kt,"transformDirection");function yi(e,t){return Math.sqrt(e*e+t*t)||1}a(yi,"length2");function Is(e,t,o,r,i,n){let s=De(n,0,Math.min(r,i)/2);if(typeof e.roundRect=="function"){e.beginPath(),e.roundRect(t,o,r,i,s);return}e.beginPath(),e.moveTo(t+s,o),e.arcTo(t+r,o,t+r,o+i,s),e.arcTo(t+r,o+i,t,o+i,s),e.arcTo(t,o+i,t,o,s),e.arcTo(t,o,t+r,o,s),e.closePath()}a(Is,"beginRoundRectPath");function bi(e,t){if(typeof t!="number"||!Number.isFinite(t)||t<=0)throw new TypeError("Orientation indicator plotScale must be a finite positive number.");return{x:0,y:0,width:e.width/t,height:e.height/t}}a(bi,"viewportFrameOf");function xi(e){let t=ct(e,"Orientation-indicator camera state"),o=t.navigationMode;if(o==="orbit"){let r=t.orbit.theta,i=t.orbit.phi,n=Po(Lo(r)),s=De(Po(90-Lo(i)),-90,90);return[`az ${n.toFixed(0)}°`,`el ${s.toFixed(0)}°`]}if(o==="free"){let r=t.freefly.yaw,i=t.freefly.pitch,n=Po(Lo(r)),s=De(Po(Lo(i)),-90,90);return[`yaw ${n.toFixed(0)}°`,`pit ${s.toFixed(0)}°`]}return[]}a(xi,"getAngleLines");function zf({plotRect:e,plotScale:t,viewMatrix:o,cameraState:r,fontFamily:i="Arial, Helvetica, sans-serif",fontSize:n=11,sizePx:s=null,marginPx:l=null,padPx:f=null,ink:c=Et}){let h=c.surfaceInk;if(!e||!o)return"";let p=bi(e,t),x=De(Math.round(Number(n)||11),6,48),d=De(Math.round(Number.isFinite(l)?l:x*.9),8,18),g=Math.floor(Math.min(p.width,p.height)-d*2);if(!Number.isFinite(g)||g<50)return"";let w=Number.isFinite(s)?s:x*6.5,y=De(Math.round(w),76,Math.min(160,g)),b=De(Math.round(Number.isFinite(f)?f:x*.7),6,Math.max(6,Math.round(y*.18))),M=Math.max(2,Math.round(x/5)),A=De(Math.round(x*.55),6,10),v=p.x+p.width-y-d,E=p.y+d,O=v+y/2,R=xi(r),I=Math.max(10,Math.round(x*1.15)),F=R.length?R.length*I+4:0,$=Math.max(1,y-b*2-F),j=E+b+$/2,B=Math.max(10,Math.min(y-b*2,$)*.38),V=Kt(o,[1,0,0]),P=Kt(o,[0,1,0]),W=Kt(o,[0,0,1]),N=[{name:"X",v:V,color:"#ef4444"},{name:"Y",v:P,color:"#22c55e"},{name:"Z",v:W,color:"#3b82f6"}];N.sort((C,k)=>(k.v[2]||0)-(C.v[2]||0));let L=[];L.push(`<g transform="translate(${e.x} ${e.y}) scale(${t})" font-family="${ce(i)}" font-size="${x}" fill="${ce(h)}">`),L.push(`<rect x="${v}" y="${E}" width="${y}" height="${y}" rx="${A}" fill="${c.surface}" fill-opacity="0.85" stroke="${c.frame}" stroke-width="1"/>`);for(let C of N){let k=C.v[0],U=C.v[1],H=C.v[2],Ee=yi(k,U),ke=k/Ee*B,We=-U/Ee*B,Ne=De(.35+(1-(H+1)/2)*.65,.35,1),re=O+ke,ge=j+We,Se=ke/Math.max(1e-6,B),de=We/Math.max(1e-6,B),T=De(Math.round(x*.55),5,10),Y=re+Se*T,ee=ge+de*T,X=Se>.25?"start":Se<-.25?"end":"middle";L.push(`<line x1="${O}" y1="${j}" x2="${re}" y2="${ge}" stroke="${C.color}" stroke-width="${M}" stroke-linecap="round" opacity="${Ne.toFixed(3)}"/>`),L.push(`<text x="${Y}" y="${ee}" text-anchor="${X}" dominant-baseline="middle" fill="${C.color}" font-weight="600" opacity="${Ne.toFixed(3)}" stroke="none">${C.name}</text>`)}if(R.length){let C=E+y-b;for(let k=0;k<R.length;k++){let U=C-(R.length-1-k)*I;L.push(`<text x="${v+y/2}" y="${U}" text-anchor="middle" fill="${c.surfaceInk}" stroke="none">${ce(R[k])}</text>`)}}return L.push("</g>"),L.join("")}a(zf,"renderSvgOrientationIndicator");function Cf({ctx:e,plotRect:t,plotScale:o,viewMatrix:r,cameraState:i,fontFamily:n="Arial, Helvetica, sans-serif",fontSize:s=11,sizePx:l=null,marginPx:f=null,padPx:c=null,ink:h=Et}){if(!e||!t||!r)return;let p=bi(t,o),x=De(Math.round(Number(s)||11),6,48),d=De(Math.round(Number.isFinite(f)?f:x*.9),8,18),g=Math.floor(Math.min(p.width,p.height)-d*2);if(!Number.isFinite(g)||g<50)return;let w=Number.isFinite(l)?l:x*6.5,y=De(Math.round(w),76,Math.min(160,g)),b=De(Math.round(Number.isFinite(c)?c:x*.7),6,Math.max(6,Math.round(y*.18))),M=Math.max(2,Math.round(x/5)),A=De(Math.round(x*.55),6,10),v=p.x+p.width-y-d,E=p.y+d,O=v+y/2,R=xi(i),I=Math.max(10,Math.round(x*1.15)),F=R.length?R.length*I+4:0,$=Math.max(1,y-b*2-F),j=E+b+$/2,B=Math.max(10,Math.min(y-b*2,$)*.38),V=Kt(r,[1,0,0]),P=Kt(r,[0,1,0]),W=Kt(r,[0,0,1]),N=[{name:"X",v:V,color:"#ef4444"},{name:"Y",v:P,color:"#22c55e"},{name:"Z",v:W,color:"#3b82f6"}];N.sort((L,C)=>(C.v[2]||0)-(L.v[2]||0)),e.save(),e.translate(t.x,t.y),e.scale(o,o),e.globalAlpha=.85,e.fillStyle=h.surface,e.strokeStyle=h.frame,e.lineWidth=1,Is(e,v,E,y,y,A),e.fill(),e.globalAlpha=1,e.stroke();for(let L of N){let C=L.v[0],k=L.v[1],U=L.v[2],H=yi(C,k),Ee=C/H*B,ke=-k/H*B,We=De(.35+(1-(U+1)/2)*.65,.35,1),Ne=O+Ee,re=j+ke;e.globalAlpha=We,e.strokeStyle=L.color,e.lineWidth=M,e.beginPath(),e.moveTo(O,j),e.lineTo(Ne,re),e.stroke();let ge=Ee/Math.max(1e-6,B),Se=ke/Math.max(1e-6,B),de=De(Math.round(x*.55),5,10),T=Ne+ge*de,Y=re+Se*de;e.fillStyle=L.color,e.font=`600 ${x}px ${n}`,e.textAlign=ge>.25?"left":ge<-.25?"right":"center",e.textBaseline="middle",e.fillText(L.name,T,Y)}if(e.globalAlpha=1,R.length){e.fillStyle=h.surfaceInk,e.font=`${x}px ${n}`,e.textAlign="center",e.textBaseline="alphabetic";let L=E+y-b;for(let C=0;C<R.length;C++){let k=L-(R.length-1-C)*I;e.fillText(R[C],v+y/2,k)}}e.restore()}a(Cf,"drawCanvasOrientationIndicator");function gi(e){return{points:!!e?.points,labels:!!e?.labels}}a(gi,"normalizeFlags");function wi(e,t){if(!Array.isArray(e)||!Number.isFinite(t))return"";let o=e[t];return o==null?"":String(o)}a(wi,"getLabelAtIndex");function Uf({positions:e,colors:t,labelTexts:o=null,flags:r=null,renderState:i,plotRect:n,pointDiameterViewportPx:s,crop:l=null,fontFamily:f="Arial, Helvetica, sans-serif",labelFontSizePx:c=12,labelColor:h="#111",haloColor:p="#ffffff"}){let x=gi(r);if(!x.points&&!x.labels||!e||!t||!i?.mvpMatrix)return"";let d=Math.max(6,Math.round(Number(c)||12)),g=Math.max(1.5,Math.round(d*.28)),w=ce(h),y=[];return y.push(`<g font-family="${ce(f)}" fill="${ce(h)}">`),Yo({positions:e,dimension:3,colors:t,colorAlpha:"opacity",transparency:null,renderState:i,plotRect:n,pointDiameterViewportPx:s,lodMembership:null,crop:l,sortByDepth:!1,onPoint:a((b,M,A,v,E,O,R,I)=>{if(!(O<Ko)){if(x.points){let F=`rgb(${A},${v},${E})`,$=Math.max(.5,Math.min(2.5,R*.18));O>=.999?y.push(`<circle cx="${b.toFixed(2)}" cy="${M.toFixed(2)}" r="${R.toFixed(2)}" fill="${F}" stroke="${w}" stroke-width="${$.toFixed(2)}"/>`):y.push(`<circle cx="${b.toFixed(2)}" cy="${M.toFixed(2)}" r="${R.toFixed(2)}" fill="${F}" fill-opacity="${O.toFixed(3)}" stroke="${w}" stroke-width="${$.toFixed(2)}" stroke-opacity="${O.toFixed(3)}"/>`)}if(x.labels){let F=wi(o,I);if(!F)return;let $=ce(F),j=b.toFixed(2),B=M.toFixed(2);y.push(`<text x="${j}" y="${B}" font-size="${d}" text-anchor="middle" dy="0.35em" stroke="${ce(p)}" stroke-width="${g}" stroke-linejoin="round" fill="none">${$}</text>`),y.push(`<text x="${j}" y="${B}" font-size="${d}" text-anchor="middle" dy="0.35em" fill="${ce(h)}">${$}</text>`)}}},"onPoint")}),y.push("</g>"),y.join("")}a(Uf,"renderSvgCentroidOverlay");function jf({ctx:e,positions:t,colors:o,labelTexts:r=null,flags:i=null,renderState:n,plotRect:s,pointDiameterViewportPx:l,crop:f=null,fontFamily:c="Arial, Helvetica, sans-serif",labelFontSizePx:h=12,labelColor:p="#111",haloColor:x="rgba(255,255,255,0.95)"}){let d=gi(i);if(!d.points&&!d.labels||!e||!t||!o||!n?.mvpMatrix)return;let g=Math.max(6,Math.round(Number(h)||12)),w=Math.max(1,Math.round(g*.28)),y=Nt(p),b=y===null?[17,17,17]:y.map(M=>Math.round(M*255));e.save(),e.font=`${g}px ${c}`,e.textAlign="center",e.textBaseline="alphabetic",Yo({positions:t,dimension:3,colors:o,colorAlpha:"opacity",transparency:null,renderState:n,plotRect:s,pointDiameterViewportPx:l,lodMembership:null,crop:f,sortByDepth:!1,onPoint:a((M,A,v,E,O,R,I,F)=>{if(!(R<Ko)&&(d.points&&(e.fillStyle=`rgba(${v},${E},${O},${R})`,e.beginPath(),e.arc(M,A,I,0,Math.PI*2),e.fill(),e.strokeStyle=`rgba(${b[0]},${b[1]},${b[2]},${R})`,e.lineWidth=Math.max(.5,Math.min(2.5,I*.18)),e.stroke()),d.labels)){let $=wi(r,F);if(!$)return;e.lineWidth=w,e.strokeStyle=x,e.fillStyle=p,e.strokeText($,M,A+g*.35),e.fillText($,M,A+g*.35)}},"onPoint")}),e.restore()}a(jf,"drawCanvasCentroidOverlay");var br=64,xr=40,vi=24,Ei=12,_i=.5/255,Ai=Math.log(qe.ratio);function No(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(No,"mixRgb");function gr(e){if(e===0)return 1/0;let t=0,o=Math.abs(e);for(;o%qe.ratio===0&&t<64;)o/=qe.ratio,t+=1;return t}a(gr,"divisibilityDepth");function Ti({appearance:e,renderState:t,plotRect:o,crop:r=null,surface:i}){let n=t?.backdrop;if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16||!Array.isArray(t.cameraPosition)||n===null||typeof n!="object")throw new TypeError("Studio backdrop export requires exact matrices, the camera position, and the pane backdrop.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Studio backdrop export requires a positive plot rectangle.");if(!Array.isArray(i?.rgb)||i.rgb.length!==3||typeof i.viewerPaper!="boolean")throw new TypeError("Studio backdrop export requires the resolved figure surface.");let s=e.palette,l=Qt(s.ink),f=Qt(s.glow),c=i.rgb,h=t.mvpMatrix,p=t.cameraPosition,x=n.pixelRatio,d=Ro({renderState:t,plotRect:o,crop:r}),{viewportW:g,viewportH:w,srcX0:y,srcY0:b,srcW:M,srcH:A,scale:v}=d,E=$o(h);if(E===null)return null;let O=n.glowCenterX,R=Math.max(1-O,.001),I=i.viewerPaper,F=xn(n.planarity,{}),$=F.floor,j=wn(h,p,n,{}),B=j.gate*s.poolAlpha*$,V=j.axisAX*j.axisBY-j.axisBX*j.axisAY,P=a((T,Y)=>{let ee=T/g*2-1,X=1-Y/w*2,ne=c;if(I){let q=Math.hypot((ee-O)/R,X);ne=No(ne,f,vo(q))}if(B>0){let q=ee-j.centerX,le=X-j.centerY,we=(j.axisBY*q-j.axisBX*le)/V,$e=(-j.axisAY*q+j.axisAX*le)/V;ne=No(ne,l,vo(Math.hypot(we,$e))*B)}return ne},"baseAt"),W=a(T=>Math.max(Math.abs(l[0]-T[0]),Math.abs(l[1]-T[1]),Math.abs(l[2]-T[2])),"contrastAt"),N=a((T,Y)=>T[0]*Y[0]+T[1]*Y[1]+T[2]*Y[2],"dot3"),L=[];if($>0&&L.push({normal:[0,1,0],offset:n.floorY,u:[1,0,0],v:[0,0,1],weight:$,lineMix:1,dotMix:0,surface:Jo.floor,floor:!0}),F.backdrop>0){let T=gn(t.viewMatrix,n,{});L.push({normal:[T.normalX,T.normalY,T.normalZ],offset:T.offset,u:[T.uX,T.uY,T.uZ],v:[T.vX,T.vY,T.vZ],weight:F.backdrop,lineMix:0,dotMix:1,surface:Jo.backdrop,floor:!1})}let C=a((T,Y,ee)=>[T.normal[0]*T.offset+T.u[0]*Y+T.v[0]*ee,T.normal[1]*T.offset+T.u[1]*Y+T.v[1]*ee,T.normal[2]*T.offset+T.u[2]*Y+T.v[2]*ee],"pointOn"),k=a((T,Y)=>{let ee=Y[0]-p[0],X=Y[1]-p[1],ne=Y[2]-p[2],q=Math.hypot(ee,X,ne);if(!(q>0))return 0;if(T.floor)return T.weight*bn(Math.hypot(Y[0]-n.stageX,Y[2]-n.stageZ))*Eo(-X/q)*_o(p[1]-T.offset);let le=T.offset-N(T.normal,p),we=N(T.normal,[ee,X,ne]);return le*we<0?0:T.weight*Eo(Math.abs(we)/q)*_o(Math.abs(le))},"fadeAt"),U=a((T,Y)=>{let ee=1e-4*Math.max(1,Math.hypot(Y[0]-p[0],Y[1]-p[1],Y[2]-p[2])),X=d.clipToViewport(ot(h,Y)),ne=Y.map((ve,ye)=>ve+T.u[ye]*ee),q=Y.map((ve,ye)=>ve+T.v[ye]*ee),le=d.clipToViewport(ot(h,ne)),we=d.clipToViewport(ot(h,q));if(X===null||le===null||we===null)return null;let $e=(le.x-X.x)/ee,Fe=(le.y-X.y)/ee,he=(we.x-X.x)/ee,_e=(we.y-X.y)/ee,Ce=Math.abs($e*_e-he*Fe);if(!(Ce>0))return null;let Pe=Math.max(Math.hypot(he,_e)/Ce,Math.hypot($e,Fe)/Ce);return{screen:X,footprint:Pe,level:yn(T.surface,Pe,x)}},"footprintAt"),H=[],Ee=[];for(let T of L){let Y=[];for(let he=0;he<=xr;he++)for(let _e=0;_e<=br;_e++){let Ce=y+M*_e/br,Pe=b+A*he/xr,ve=Ce/g*2-1,ye=1-Pe/w*2,K=[E[0]*ve+E[4]*ye+E[8]+E[12],E[1]*ve+E[5]*ye+E[9]+E[13],E[2]*ve+E[6]*ye+E[10]+E[14],E[3]*ve+E[7]*ye+E[11]+E[15]];if(!(Math.abs(K[3])>0))continue;let J=[K[0]/K[3]-p[0],K[1]/K[3]-p[1],K[2]/K[3]-p[2]],Q=N(T.normal,J);if(Math.abs(Q)<1e-12)continue;let Z=(T.offset-N(T.normal,p))/Q;if(!(Z>0))continue;let ie=[p[0]+J[0]*Z,p[1]+J[1]*Z,p[2]+J[2]*Z];if(k(T,ie)<=0)continue;let be=U(T,ie);be!==null&&Y.push({u:N(ie,T.u),v:N(ie,T.v),footprint:be.footprint,visibleFrom:Math.ceil(Math.log(qe.fadeInFraction*T.surface.minCellCssPx*x*be.footprint/qe.base)/Ai-1e-9)})}if(Y.length===0)continue;let ee=1/0,X=1/0,ne=-1/0,q=1/0,le=-1/0;for(let he of Y)ee=Math.min(ee,he.visibleFrom),X=Math.min(X,he.u),ne=Math.max(ne,he.u),q=Math.min(q,he.v),le=Math.max(le,he.v);let we=T.floor?2*Xe.outerRadius:Math.max(ne-X,le-q),$e=Math.max(ee,Math.ceil(Math.log(Math.max(we,qe.base)/qe.base)/Ai)+1),Fe=Math.max(M/br,A/xr);for(let he=ee;he<=$e;he++){let _e=er(he),Ce=1/0,Pe=-1/0,ve=1/0,ye=-1/0,K=0;for(let ue of Y)ue.visibleFrom>he||(Ce=Math.min(Ce,ue.u),Pe=Math.max(Pe,ue.u),ve=Math.min(ve,ue.v),ye=Math.max(ye,ue.v),K=Math.max(K,1.5*Fe*ue.footprint));if(!(Pe>=Ce))continue;Ce-=K,Pe+=K,ve-=K,ye+=K,T.floor&&(Ce=Math.max(Ce,n.stageX-Xe.outerRadius),Pe=Math.min(Pe,n.stageX+Xe.outerRadius),ve=Math.max(ve,n.stageZ-Xe.outerRadius),ye=Math.min(ye,n.stageZ+Xe.outerRadius));let J=Math.ceil(Ce/_e),Q=Math.floor(Pe/_e),Z=Math.ceil(ve/_e),ie=Math.floor(ye/_e);if(Q<J||ie<Z)continue;let be=he===$e,rt=a(ue=>be||ue%qe.ratio!==0,"ownsIndex");if(T.lineMix>0)for(let[ue,ae,Le,te,xe]of[[!0,J,Q,ve,ye],[!1,Z,ie,Ce,Pe]])for(let pe=ae;pe<=Le;pe++){if(!rt(pe))continue;let Ie=pe*_e,nt=he+gr(pe);ke(T,ue,Ie,nt,te,xe)}if(T.dotMix>0){let ue=[],ae=0;for(let te of Y){if(te.visibleFrom>he)continue;let xe=1.5*Fe*te.footprint,pe=Math.max(J,Math.ceil((te.u-xe)/_e)),Ie=Math.min(Q,Math.floor((te.u+xe)/_e)),nt=Math.max(Z,Math.ceil((te.v-xe)/_e)),Ye=Math.min(ie,Math.floor((te.v+xe)/_e));Ie<pe||Ye<nt||(ue.push(pe,Ie,nt,Ye),ae+=(Ie-pe+1)*(Ye-nt+1))}let Le=a((te,xe)=>{let pe=gr(te);for(let Ie of xe)!be&&pe>0&&Ie%qe.ratio===0||We(T,te*_e,Ie*_e,he+Math.min(pe,gr(Ie)))},"emitRow");if((Q-J+1)*(ie-Z+1)<=ae){let te=[];for(let xe=Z;xe<=ie;xe++)te.push(xe);for(let xe=J;xe<=Q;xe++)Le(xe,te)}else{let te=new Map;for(let pe=0;pe<ue.length;pe+=4)for(let Ie=ue[pe];Ie<=ue[pe+1];Ie++){let nt=te.get(Ie);nt===void 0&&(nt=new Set,te.set(Ie,nt));for(let Ye=ue[pe+2];Ye<=ue[pe+3];Ye++)nt.add(Ye)}let xe=a((pe,Ie)=>pe-Ie,"ascending");for(let pe of[...te.keys()].sort(xe))Le(pe,[...te.get(pe)].sort(xe))}}}}function ke(T,Y,ee,X,ne,q){let le=ne,we=q;if(T.floor){let ae=Y?n.stageX:n.stageZ,Le=Y?n.stageZ:n.stageX,te=Xe.outerRadius**2-(ee-ae)**2;if(!(te>0))return;let xe=Math.sqrt(te);le=Math.max(le,Le-xe),we=Math.min(we,Le+xe)}if(!(we>le))return;let $e=a(ae=>Y?C(T,ee,ae):C(T,ae,ee),"pointAt"),Fe=$e(le),he=$e(we),_e=ko(ot(h,Fe),ot(h,he));if(_e===null)return;let Ce=At(Fe,he,_e[0]),Pe=At(Fe,he,_e[1]),ve=[],ye=0,K=0,J=!1;for(let ae=0;ae<=vi;ae++){let Le=At(Ce,Pe,ae/vi),te=U(T,Le);if(te===null)return;let xe=tr({coarsestLevel:X,level:te.level,footprint:te.footprint,pixelRatio:x,surface:T.surface,minorAlpha:s.lineMinorAlpha,majorAlpha:s.lineMajorAlpha}),pe=k(T,Le)*T.lineMix*xe.strength,Ie=P(te.screen.x,te.screen.y);pe*W(Ie)>=_i&&(J=!0),pe>ye&&(ye=pe,K=xe.majorness),ve.push({plot:d.viewportToPlot(te.screen.x,te.screen.y),color:dt(No(Ie,l,pe))})}if(!J)return;let Q=ve[0].plot,Z=ve[ve.length-1].plot,ie=Z.x-Q.x,be=Z.y-Q.y,rt=ie*ie+be*be;if(!(rt>0))return;let ue=gt.lineWidthCssPx+(gt.majorLineWidthCssPx-gt.lineWidthCssPx)*K;H.push({x1:Q.x,y1:Q.y,x2:Z.x,y2:Z.y,widthPx:ue*x*v,stops:ve.map(ae=>({offset:Math.min(1,Math.max(0,((ae.plot.x-Q.x)*ie+(ae.plot.y-Q.y)*be)/rt)),color:ae.color}))})}a(ke,"emitRule");function We(T,Y,ee,X){let ne=C(T,Y,ee),q=U(T,ne);if(q===null)return;let le=gt.majorDotRadiusCssPx*x;if(q.screen.x<y-le||q.screen.x>y+M+le||q.screen.y<b-le||q.screen.y>b+A+le)return;let we=tr({coarsestLevel:X,level:q.level,footprint:q.footprint,pixelRatio:x,surface:T.surface,minorAlpha:s.dotMinorAlpha,majorAlpha:s.dotMajorAlpha}),$e=k(T,ne)*T.dotMix*we.strength,Fe=P(q.screen.x,q.screen.y);if($e*W(Fe)<_i)return;let he=gt.dotRadiusCssPx+(gt.majorDotRadiusCssPx-gt.dotRadiusCssPx)*we.majorness,_e=d.viewportToPlot(q.screen.x,q.screen.y);Ee.push({cx:_e.x,cy:_e.y,r:he*x*v,color:dt(No(Fe,l,$e))})}a(We,"emitDot");let Ne=.5*g*v,re=-.5*w*v,ge=a((T,Y,ee,X,ne,q)=>{let le=d.viewportToPlot((T*.5+.5)*g,(.5-Y*.5)*w);return[ee*Ne,X*re,ne*Ne,q*re,le.x,le.y]},"ellipseMatrix"),Se=a((T,Y)=>{let ee=[];for(let X=0;X<=Ei;X++){let ne=X/Ei;ee.push({offset:ne,color:T,opacity:vo(ne)*Y})}return ee},"falloffStops"),de=[];return I&&de.push({matrix:ge(O,0,R,0,0,1),stops:Se(dt(f),1)}),B>0&&de.push({matrix:ge(j.centerX,j.centerY,j.axisAX,j.axisAY,j.axisBX,j.axisBY),stops:Se(dt(l),B)}),de.length===0&&H.length===0&&Ee.length===0?null:{kind:"studio",rect:{x:o.x,y:o.y,width:o.width,height:o.height},gradients:de,segments:H,dots:Ee}}a(Ti,"buildStudioBackdropModel");function Mi(e){return e.map(t=>`<stop offset="${t.offset.toFixed(4)}" stop-color="${t.color}"`+(t.opacity===void 0?"":` stop-opacity="${t.opacity.toFixed(5)}"`)+"/>").join("")}a(Mi,"formatStops");function Si(e,t){if(typeof t!="string"||!/^[A-Za-z][\w-]*$/.test(t))throw new TypeError("Studio backdrop SVG requires an exact element-id prefix.");let o=[],r=[],{rect:i}=e;if(e.gradients.forEach((n,s)=>{let l=`${t}-tone-${s}`;o.push(`<radialGradient id="${l}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="matrix(${n.matrix.map(f=>f.toFixed(4)).join(" ")})">${Mi(n.stops)}</radialGradient>`),r.push(`<rect x="${i.x}" y="${i.y}" width="${i.width}" height="${i.height}" fill="url(#${l})"/>`)}),e.segments.length>0&&(r.push('<g fill="none" stroke-linecap="butt">'),e.segments.forEach((n,s)=>{let l=`${t}-rule-${s}`;o.push(`<linearGradient id="${l}" gradientUnits="userSpaceOnUse" x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}">${Mi(n.stops)}</linearGradient>`),r.push(`<line x1="${n.x1.toFixed(2)}" y1="${n.y1.toFixed(2)}" x2="${n.x2.toFixed(2)}" y2="${n.y2.toFixed(2)}" stroke="url(#${l})" stroke-width="${n.widthPx.toFixed(3)}"/>`)}),r.push("</g>")),e.dots.length>0){r.push('<g stroke="none">');for(let n of e.dots)r.push(`<circle cx="${n.cx.toFixed(2)}" cy="${n.cy.toFixed(2)}" r="${n.r.toFixed(3)}" fill="${n.color}"/>`);r.push("</g>")}return'<g class="cellucid-studio-backdrop">'+(o.length>0?`<defs>${o.join("")}</defs>`:"")+r.join("")+"</g>"}a(Si,"renderSvgStudioBackdrop");function Ds(e,t){if(t===void 0)return e;let[o,r,i]=qr(e);return`rgba(${o}, ${r}, ${i}, ${t})`}a(Ds,"canvasColor");function ki({ctx:e,model:t}){e.save();let{rect:o}=t;for(let r of t.gradients){e.save(),e.beginPath(),e.rect(o.x,o.y,o.width,o.height),e.transform(...r.matrix);let i=e.createRadialGradient(0,0,0,0,0,1);for(let n of r.stops)i.addColorStop(n.offset,Ds(n.color,n.opacity));e.fillStyle=i,e.fill(),e.restore()}e.lineCap="butt";for(let r of t.segments){let i=e.createLinearGradient(r.x1,r.y1,r.x2,r.y2);for(let n of r.stops)i.addColorStop(n.offset,n.color);e.beginPath(),e.moveTo(r.x1,r.y1),e.lineTo(r.x2,r.y2),e.strokeStyle=i,e.lineWidth=r.widthPx,e.stroke()}for(let r of t.dots)e.beginPath(),e.arc(r.cx,r.cy,r.r,0,Math.PI*2),e.fillStyle=r.color,e.fill();e.restore()}a(ki,"drawCanvasStudioBackdrop");var Bs=.35,Us=.16,js=.6,Gs=.58,Ws=.5,Ks=.18,Xs=.65,Hs=.32,Ys=.03,Vs=.55,Zs=.55,wr=Object.freeze([.2126,.7152,.0722]),qs=5,Js=.5,Qs=.5*1.2,el=1.4,tl=1.55,ol=-.2,rl=.05,nl=.01,il=Object.freeze(["x","y","z"]),al=Object.freeze([Object.freeze({key:"bottom",fixedAxis:1,fixedSign:-1,axisA:0,axisB:2}),Object.freeze({key:"top",fixedAxis:1,fixedSign:1,axisA:0,axisB:2}),Object.freeze({key:"back",fixedAxis:2,fixedSign:-1,axisA:0,axisB:1}),Object.freeze({key:"front",fixedAxis:2,fixedSign:1,axisA:0,axisB:1}),Object.freeze({key:"left",fixedAxis:0,fixedSign:-1,axisA:1,axisB:2}),Object.freeze({key:"right",fixedAxis:0,fixedSign:1,axisA:1,axisB:2})]),sl=0,ll=1,cl=2,fl=3;function ul(e,t,o){let r=Math.max(0,Math.min(1,(o-e)/(t-e)));return r*r*(3-2*r)}a(ul,"smoothstep");function vr(e,t,o){return[e[0]+(t[0]-e[0])*o,e[1]+(t[1]-e[1])*o,e[2]+(t[2]-e[2])*o]}a(vr,"mixRgb");function Xt(e,t){if(!Array.isArray(e)&&!(e instanceof Float32Array)||e.length!==3||Array.from(e).some(o=>!Number.isFinite(o)||o<0||o>1))throw new TypeError(`${t} must contain exactly three 0..1 numbers.`);return[e[0],e[1],e[2]]}a(Xt,"assertRgb01");function dl(e,t){let o=Math.round(e/t);if(o<1||Math.abs(o*t-e)>1e-6)throw new RangeError("Reference grid spacing must divide the grid half-extent exactly.");let r=[];for(let i=-o;i<=o;i++){let n=i===0,s=Math.abs(i)===o,l=i%qs===0,f=sl;n?f=fl:s?f=cl:l&&(f=ll),r.push({coordinate:i*t,minor:!0,major:l,frame:s,origin:n,rank:f})}return r}a(dl,"enumerateRuleCoordinates");function hl({rule:e,strengths:t,lineWidth:o,lineColor:r,axisColor:i,surfaceRgb:n,effectiveOpacity:s}){let l=[{half:Js,strength:t.minor,axis:!1}];e.major&&l.push({half:Qs,strength:t.major,axis:!1}),e.frame&&l.push({half:el,strength:t.frame,axis:!1}),e.origin&&l.push({half:tl,strength:t.axis,axis:!0});let f=[...new Set(l.map(h=>h.half))].sort((h,p)=>p-h),c=[];for(let h of f){let p=0,x=0;for(let w of l)w.half<h||(w.axis?x=w.strength:p+=w.strength);if(p=Math.min(1,p),p<=0&&x<=0)continue;let d=vr(n,r,p);x>0&&(d=vr(d,i,x));let g=vr(n,d,s);c.push({halfWidthWorld:h*o,color:dt(g)})}return c}a(hl,"buildRuleBands");function Qf({appearance:e,background:t,backgroundColor:o}){if(e==null)return null;let r=[e.surfaceColor[0],e.surfaceColor[1],e.surfaceColor[2]];if(t==="transparent")return Object.freeze({rgb:r,viewerPaper:!1});let i=Nt(o);if(i===null)throw new TypeError("Reference grid export requires an exact #RRGGBB figure background.");return Object.freeze({rgb:i,viewerPaper:dt(i)===dt(r)})}a(Qf,"resolveReferenceGridSurface");function eu({appearance:e,renderState:t,plotRect:o,crop:r=null,surface:i}){if(e==null||e.kind==="look")return null;if(e.kind==="studio")return Ti({appearance:e,renderState:t,plotRect:o,crop:r,surface:i});if(!(t?.mvpMatrix instanceof Float32Array)||t.mvpMatrix.length!==16||!(t.viewMatrix instanceof Float32Array)||t.viewMatrix.length!==16)throw new TypeError("Reference grid export requires exact 16-value MVP and view matrices.");if(!Number.isFinite(o?.width)||o.width<=0||!Number.isFinite(o?.height)||o.height<=0)throw new TypeError("Reference grid export requires a positive plot rectangle.");let n=Xt(i?.rgb,"Reference grid surface color"),s=Xt(e.lineColor,"Reference grid line color"),l={x:Xt(e.axisColors.x,"Reference grid X-axis color"),y:Xt(e.axisColors.y,"Reference grid Y-axis color"),z:Xt(e.axisColors.z,"Reference grid Z-axis color")},f=Xt(e.surfaceColor,"Reference grid viewer surface color"),h=f[0]*wr[0]+f[1]*wr[1]+f[2]*wr[2]>=Zs?1:0,p=e.size,x=e.spacing,d=e.lineWidth,g=e.opacity,w=t.mvpMatrix,y=t.viewMatrix,{toPlot:b}=Ro({renderState:t,plotRect:o,crop:r}),M=[-y[2],-y[6],-y[10]],A=dl(p,x),v=[],E=Math.max(o.width,o.height),O=o.x-E,R=o.x+o.width+E,I=o.y-E,F=o.y+o.height+E;for(let $ of al){let j=[0,0,0];j[$.fixedAxis]=$.fixedSign;let B=M[0]*j[0]+M[1]*j[1]+M[2]*j[2],V=ul(ol,rl,B);if(V<nl)continue;let P=g*V,W={minor:(Bs+Us*h)*P**js,major:Gs*P**Ws,frame:Ks*P**Xs,axis:(Hs+Ys*h)*P**Vs},N=[];for(let[L,C]of[[$.axisA,$.axisB],[$.axisB,$.axisA]])for(let k of A)N.push({rule:k,constantAxis:L,runningAxis:C});N.sort((L,C)=>L.rule.rank-C.rule.rank);for(let{rule:L,constantAxis:C,runningAxis:k}of N){let U=[0,0,0],H=[0,0,0];U[$.fixedAxis]=$.fixedSign*p,H[$.fixedAxis]=$.fixedSign*p,U[C]=L.coordinate,H[C]=L.coordinate,U[k]=-p,H[k]=p;let Ee=ot(w,U),ke=ot(w,H),We=ko(Ee,ke);if(We===null)continue;let[Ne,re]=We,ge=At(U,H,Ne),Se=At(U,H,re),de=b(ot(w,ge)),T=b(ot(w,Se));if(de===null||T===null||de.x<O&&T.x<O||de.x>R&&T.x>R||de.y<I&&T.y<I||de.y>F&&T.y>F)continue;let Y=At(ge,Se,.5),ee=l[il[k]],X=hl({rule:L,strengths:W,lineWidth:d,lineColor:s,axisColor:ee,surfaceRgb:n,effectiveOpacity:P});for(let ne of X){let q=[...Y],le=[...Y];q[C]-=ne.halfWidthWorld,le[C]+=ne.halfWidthWorld;let we=b(ot(w,q)),$e=b(ot(w,le));if(we===null||$e===null)continue;let Fe=Math.hypot($e.x-we.x,$e.y-we.y);!Number.isFinite(Fe)||Fe<=0||v.push({x1:de.x,y1:de.y,x2:T.x,y2:T.y,widthPx:Fe,color:ne.color})}}}return v.length===0?null:{kind:"grid",segments:v}}a(eu,"buildReferenceGridModel");function tu(e,t){if(e===null)return"";if(e.kind==="studio")return Si(e,t);let o=['<g class="cellucid-reference-grid" fill="none" stroke-linecap="butt">'];for(let r of e.segments)o.push(`<line x1="${r.x1.toFixed(2)}" y1="${r.y1.toFixed(2)}" x2="${r.x2.toFixed(2)}" y2="${r.y2.toFixed(2)}" stroke="${r.color}" stroke-width="${r.widthPx.toFixed(3)}"/>`);return o.push("</g>"),o.join("")}a(tu,"renderSvgReferenceGrid");function ou({ctx:e,model:t}){if(t!==null){if(t.kind==="studio"){ki({ctx:e,model:t});return}e.save(),e.lineCap="butt";for(let o of t.segments)e.beginPath(),e.moveTo(o.x1,o.y1),e.lineTo(o.x2,o.y2),e.strokeStyle=o.color,e.lineWidth=o.widthPx,e.stroke();e.restore()}}a(ou,"drawCanvasReferenceGrid");var $i=Object.freeze(["BLEND","CULL_FACE","DEPTH_TEST","DITHER","POLYGON_OFFSET_FILL","RASTERIZER_DISCARD","SAMPLE_ALPHA_TO_COVERAGE","SAMPLE_COVERAGE","SCISSOR_TEST","STENCIL_TEST"]),Fi=Symbol("forget"),Ri=new WeakMap;function pl(e){let t=new Map,o=new Set;for(let d of $i)Number.isInteger(e[d])&&o.add(e[d]);let r=new Map,i=a(()=>{t.clear(),r.clear()},"forget"),n=a((d,g)=>(r.has(d)||r.set(d,g()),r.get(d)),"read"),s=a((d,g)=>{let w=e[d];typeof w=="function"&&(e[d]=a(function(...b){let M=Reflect.apply(w,e,b);return g(...b),M},"shadowedSetter"))},"wrap");s("enable",d=>{o.has(d)&&t.set(d,!0)}),s("disable",d=>{o.has(d)&&t.set(d,!1)}),s("activeTexture",d=>{r.set("activeTexture",d)});let l=a((d,g)=>{let w=r.get(d);return w===void 0&&(w=g(),r.set(d,w)),w},"kept"),f=a((d,g,w,y,b)=>{d[0]=g,d[1]=w,d[2]=y,d[3]=b},"writeFour");s("viewport",(d,g,w,y)=>{f(l("viewport",()=>new Int32Array(4)),d,g,w,y)}),s("scissor",(d,g,w,y)=>{f(l("scissorBox",()=>new Int32Array(4)),d,g,w,y)}),s("colorMask",(d,g,w,y)=>{f(l("colorMask",()=>new Array(4)),!!d,!!g,!!w,!!y)}),s("clearColor",(d,g,w,y)=>{f(l("clearColor",()=>new Array(4)),Math.fround(d),Math.fround(g),Math.fround(w),Math.fround(y))});let c=a((d,g,w,y)=>{let b=l("blendFunc",()=>({srcRgb:0,dstRgb:0,srcAlpha:0,dstAlpha:0}));b.srcRgb=d,b.dstRgb=g,b.srcAlpha=w,b.dstAlpha=y},"writeBlendFunc");s("blendFunc",(d,g)=>{c(d,g,d,g)}),s("blendFuncSeparate",c);let h=a((d,g)=>{let w=l("blendEquation",()=>({rgb:0,alpha:0}));w.rgb=d,w.alpha=g},"writeBlendEquation");s("blendEquation",d=>{h(d,d)}),s("blendEquationSeparate",h),s("depthMask",d=>{r.set("depthMask",!!d)});let p=a((d,g,w,y,b,M)=>{let A=`generic${g}`,v=r.get(A);v instanceof d||(v=new d(4),r.set(A,v)),f(v,w,y,b,M)},"writeGeneric");return s("vertexAttrib4f",(d,g,w,y,b)=>{p(Float32Array,d,g,w,y,b)}),s("vertexAttribI4i",(d,g,w,y,b)=>{p(Int32Array,d,g,w,y,b)}),s("vertexAttribI4ui",(d,g,w,y,b)=>{p(Uint32Array,d,g,w,y,b)}),Object.freeze({[Fi]:i,isEnabled(d){if(!o.has(d))throw new RangeError(`The WebGL state shadow does not track capability 0x${Number(d).toString(16)}.`);return t.has(d)||t.set(d,e.isEnabled(d)===!0),t.get(d)},get activeTexture(){return n("activeTexture",()=>e.getParameter(e.ACTIVE_TEXTURE))},get viewport(){return Int32Array.from(n("viewport",()=>Int32Array.from(e.getParameter(e.VIEWPORT))))},get scissorBox(){return Int32Array.from(n("scissorBox",()=>Int32Array.from(e.getParameter(e.SCISSOR_BOX))))},get colorMask(){return[...n("colorMask",()=>Array.from(e.getParameter(e.COLOR_WRITEMASK),Boolean))]},get clearColor(){return[...n("clearColor",()=>Array.from(e.getParameter(e.COLOR_CLEAR_VALUE)))]},get blendFunc(){return{...n("blendFunc",()=>({srcRgb:e.getParameter(e.BLEND_SRC_RGB),dstRgb:e.getParameter(e.BLEND_DST_RGB),srcAlpha:e.getParameter(e.BLEND_SRC_ALPHA),dstAlpha:e.getParameter(e.BLEND_DST_ALPHA)}))}},get blendEquation(){return{...n("blendEquation",()=>({rgb:e.getParameter(e.BLEND_EQUATION_RGB),alpha:e.getParameter(e.BLEND_EQUATION_ALPHA)}))}},get depthMask(){return n("depthMask",()=>e.getParameter(e.DEPTH_WRITEMASK)===!0)},genericAttribute(d){let g=r.get(`generic${d}`)??Float32Array.of(0,0,0,1);return new g.constructor(g)}})}a(pl,"createShadow");function iu(e){let t=Er(e);t[Fi]();for(let o of $i)Number.isInteger(e[o])&&t.isEnabled(e[o]);for(let o of["activeTexture","viewport","scissorBox","colorMask","clearColor","blendFunc","blendEquation","depthMask"])t[o]}a(iu,"primeGlState");function Er(e){let t=Ri.get(e);return t===void 0&&(t=pl(e),Ri.set(e,t)),t}a(Er,"glStateOf");var zt=`#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec4 u_ndcTransform;
out vec2 v_ndc;
void main() {
  v_ndc = a_corner * u_ndcTransform.xy + u_ndcTransform.zw;
  gl_Position = vec4(a_corner, 1.0, 1.0);
}
`,Oi=`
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
`,zi=`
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
`,Ci=`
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
`,_r=`#version 300 es
precision highp float;
uniform int u_face;      // cube face 0..5, or -1 for the periodic tile
uniform float u_size;    // texels per side
out vec4 fragColor;
${Oi}
${zi}
${Ci}
`,ml=`${_r}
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
`,yl=`${_r}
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
`,bl=`${_r}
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
`,Io=`#version 300 es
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
${Oi}
${zi}
${Ci}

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
`,xl=`${Io}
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
`,gl=`${Io}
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
  float inside = smoothstep(0.0, ${Ft}, st.x) * smoothstep(0.0, ${Ft}, st.y)
    * smoothstep(1.0, ${1-Ft}, st.x) * smoothstep(1.0, ${1-Ft}, st.y);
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
`,wl=`${Io}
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
`,vl=`${Io}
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
`,El=`#version 300 es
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
`,_l=`#version 300 es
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
`,Li=Object.freeze({"bake:nebula":Object.freeze({vs:zt,fs:ml}),"bake:abyss":Object.freeze({vs:zt,fs:yl}),"bake:aurora":Object.freeze({vs:zt,fs:bl}),"draw:nebula":Object.freeze({vs:zt,fs:xl}),"draw:atelier":Object.freeze({vs:zt,fs:gl}),"draw:abyss":Object.freeze({vs:zt,fs:wl}),"draw:aurora":Object.freeze({vs:zt,fs:vl}),"draw:motes":Object.freeze({vs:El,fs:_l})});var Al="(prefers-reduced-motion: reduce)",Ar=null;function Pi(){if(Ar!==null)return Ar;if(typeof globalThis.matchMedia!="function")return null;let e=globalThis.matchMedia(Al);if(e===null||typeof e!="object"||typeof e.matches!="boolean")throw new TypeError("Reduced-motion preference requires an exact MediaQueryList.");return Ar=e,e}a(Pi,"preferenceMedia");function fu(){return Pi()?.matches??!1}a(fu,"prefersReducedMotion");function Ni(e){if(typeof e!="function")throw new TypeError("A reduced-motion listener must be a function.");let t=Pi();if(t===null)return()=>{};if(typeof t.addEventListener!="function"||typeof t.removeEventListener!="function")throw new TypeError("Reduced-motion preference requires a MediaQueryList that announces changes.");let o=a(()=>e(t.matches),"onChange");return t.addEventListener("change",o),()=>t.removeEventListener("change",o)}a(Ni,"onReducedMotionChange");var Mr=9,Do=10,Ht=11,Tl=Object.freeze([1,1,0,0]),Sl=8,Tr=Symbol("wait"),Di=131072,kl=1024,Rl=128,$l=16,Fl=2e3,Tt=512,Sr=3200,Bo=Object.freeze({nebula:{bake:"bake:nebula",draw:"draw:nebula",cube:"byte",tile:!0},atelier:{bake:null,draw:"draw:atelier",cube:null,tile:!1,shadow:!0},abyss:{bake:"bake:abyss",draw:"draw:abyss",cube:"byte",tile:!0,motes:!0},aurora:{bake:"bake:aurora",draw:"draw:aurora",cube:"byte",tile:!0}});function jo(e){let t=jo.f32??=new Float32Array(1),o=jo.u32??=new Uint32Array(t.buffer);t[0]=e;let r=o[0],i=r>>>16&32768,n=(r>>>23&255)-127+15,s=r&8388607;if(n<=0)return n<-10?i:(s=(s|8388608)>>1-n,i|s+4096>>13);if(n>=31)return i|31744;let l=s+4096;return l&8388608?(n+=1,n>=31?i|31744:i|n<<10):i|n<<10|l>>13}a(jo,"halfFromFloat");var Bi=64;function*kr(e,t,o,r,i){if(o<1)return;let n=o*2+1;for(let s=0;s<r;s++){for(let l=0;l<t;l++){let f=l*t,c=0;for(let h=-o;h<=o;h++)c+=e[f+Math.min(t-1,Math.max(0,h))];for(let h=0;h<t;h++){i[f+h]=c/n;let p=Math.min(t-1,h+o+1),x=Math.max(0,h-o);c+=e[f+p]-e[f+x]}(l+1)%Bi===0&&(yield)}for(let l=0;l<t;l++){let f=0;for(let c=-o;c<=o;c++)f+=i[Math.min(t-1,Math.max(0,c))*t+l];for(let c=0;c<t;c++){e[c*t+l]=f/n;let h=Math.min(t-1,c+o+1),p=Math.max(0,c-o);f+=i[h*t+l]-i[p*t+l]}(l+1)%Bi===0&&(yield)}}}a(kr,"boxBlur");var Uo=Object.freeze({sharp:Object.freeze({share:.035,least:1,cast:!0}),soft:Object.freeze({share:.11,least:2,cast:!0}),occlusion:Object.freeze({share:.16,least:3,cast:!1})}),Yt=3,Rr=a((e,t)=>Math.max(e.least,Math.round(t*e.share)),"shadowBlurRadius");function Ui({extent:e,reach:t,size:o}){let r=(.5-Ft)*o,i=0;for(let n of Object.values(Uo))for(let s of[0,1]){let l=e[s]+(n.cast?t[s]:0),f=Math.min((r-1-Yt*n.least)/l,(r-1-Yt*.5)/(l+Yt*n.share));i=Math.max(i,o/(2*f))}return i}a(Ui,"shadowWindowHalf");function Ol(e){if(!(e instanceof Uint8Array))return 0;let t=new Uint32Array(e.buffer,e.byteOffset,e.byteLength>>>2),o=2166136261^e.length;for(let r=0;r<t.length;r++)o=Math.imul(o^t[r],16777619);for(let r=t.length*4;r<e.length;r++)o=Math.imul(o^e[r],16777619);return o>>>0}a(Ol,"visibilitySignature");function ji(e,{invalidate:t,requestFrame:o,prefersReducedMotion:r,readViewSource:i}){let n=a(()=>performance.now(),"now"),s=e.getExtension("KHR_parallel_shader_compile"),l=Math.min(64,e.getParameter(e.ALIASED_POINT_SIZE_RANGE)[1]||64),f=!1,c=null,h=0,p=1,x=!1,d=null,g=0,w=0,y=!1,b=0,M=new Map,A=new Map,v=new Map,E=[],O=[],R=null,I=null,F={slices:0,maxSliceMs:0,totalMs:0};function $(){R!==null||f||(typeof requestIdleCallback=="function"?(I="idle",R=requestIdleCallback(B,{timeout:120})):(I="timeout",R=setTimeout(B,4)))}a($,"scheduleSlice");function j(){R!==null&&(I==="idle"?cancelIdleCallback(R):clearTimeout(R),R=null)}a(j,"cancelSlice");function B(){if(R=null,f||E.length===0)return;let u=n(),m=!1;for(;E.length>0;){let S=E[0],D=n(),G;try{G=S.iterator.next()}catch(Te){E.shift(),console.error(`[backdrop-looks] ${S.name} failed:`,Te);continue}let se=n()-D;if(S.cpuMs+=se,S.units+=1,se>S.maxUnitMs&&(S.maxUnitMs=se,S.maxUnitStage=S.stage),!G.done&&G.value===Tr){m=!0;break}if(G.done&&(E.shift(),S.doneAt=n(),O.push({name:S.name,units:S.units,cpuMs:+S.cpuMs.toFixed(2),maxUnitMs:+S.maxUnitMs.toFixed(2),maxUnitStage:S.maxUnitStage,wallMs:+(S.doneAt-S.startedAt).toFixed(1)}),O.length>40&&O.shift()),n()-u>=Sl)break}let _=n()-u;F.slices+=1,F.totalMs+=_,F.maxSliceMs=Math.max(F.maxSliceMs,_),E.length>0&&(m?(I="timeout",R=setTimeout(B,1)):$())}a(B,"runSlice");function V(u,m,_=!1){let S={name:u,iterator:null,cpuMs:0,units:0,maxUnitMs:0,maxUnitStage:null,stage:"start",startedAt:n(),doneAt:null,cancelled:!1};return S.iterator=m(S),_?E.unshift(S):E.push(S),$(),S}a(V,"enqueue");function P(u){if(u==null)return;u.cancelled=!0;let m=E.indexOf(u);m>=0&&E.splice(m,1)}a(P,"cancelJob");let W=e.createVertexArray(),N=e.createBuffer();e.bindVertexArray(W),e.bindBuffer(e.ARRAY_BUFFER,N),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null);function L(){let u=new Float32Array(Sr*4),m=1234567,_=a(()=>(m=Math.imul(m^m>>>15,2246822507)^Math.imul(m^m>>>13,3266489909),m^=m>>>16,(m>>>0)/4294967296),"random");for(let G=0;G<Sr;G++)u[G*4]=_()*2-1,u[G*4+1]=_()*2-1,u[G*4+2]=_()*2-1,u[G*4+3]=_();let S=e.createVertexArray(),D=e.createBuffer();return e.bindVertexArray(S),e.bindBuffer(e.ARRAY_BUFFER,D),e.bufferData(e.ARRAY_BUFFER,u,e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,4,e.FLOAT,!1,0,0),e.bindVertexArray(null),e.bindBuffer(e.ARRAY_BUFFER,null),b+=u.byteLength,{vao:S,buffer:D,bytes:u.byteLength}}a(L,"createMotes");function C(u){u.motes!==null&&(e.deleteVertexArray(u.motes.vao),e.deleteBuffer(u.motes.buffer),b-=u.motes.bytes,u.motes=null)}a(C,"releaseMotes");let k=Er(e);function U(){return{framebuffer:e.getParameter(e.DRAW_FRAMEBUFFER_BINDING),viewport:k.viewport,program:e.getParameter(e.CURRENT_PROGRAM),vao:e.getParameter(e.VERTEX_ARRAY_BINDING),blend:k.isEnabled(e.BLEND),depth:k.isEnabled(e.DEPTH_TEST),scissor:k.isEnabled(e.SCISSOR_TEST),scissorBox:k.scissorBox,cull:k.isEnabled(e.CULL_FACE),activeTexture:k.activeTexture}}a(U,"saveState");function H(u){e.bindFramebuffer(e.DRAW_FRAMEBUFFER,u.framebuffer),e.viewport(u.viewport[0],u.viewport[1],u.viewport[2],u.viewport[3]),e.useProgram(u.program),e.bindVertexArray(u.vao),(u.blend?e.enable:e.disable).call(e,e.BLEND),(u.depth?e.enable:e.disable).call(e,e.DEPTH_TEST),(u.scissor?e.enable:e.disable).call(e,e.SCISSOR_TEST),e.scissor(u.scissorBox[0],u.scissorBox[1],u.scissorBox[2],u.scissorBox[3]),(u.cull?e.enable:e.disable).call(e,e.CULL_FACE),e.activeTexture(u.activeTexture)}a(H,"restoreState");function Ee(u){let m=M.get(u);if(m)return m;let _=Li[u],S=e.createShader(e.VERTEX_SHADER);e.shaderSource(S,_.vs),e.compileShader(S);let D=e.createShader(e.FRAGMENT_SHADER);e.shaderSource(D,_.fs),e.compileShader(D);let G=e.createProgram();return e.attachShader(G,S),e.attachShader(G,D),e.bindAttribLocation(G,0,u==="draw:motes"?"a_seed":"a_corner"),e.linkProgram(G),m={key:u,program:G,vs:S,fs:D,ready:!1,failed:!1,uniforms:new Map,startedAt:n(),readyAt:0},M.set(u,m),m}a(Ee,"startProgram");function ke(u){if(u.ready||u.failed)return!0;if(s&&!e.getProgramParameter(u.program,s.COMPLETION_STATUS_KHR))return!1;if(!e.getProgramParameter(u.program,e.LINK_STATUS))return u.failed=!0,console.error(`[backdrop-looks] ${u.key} failed to link:`,e.getProgramInfoLog(u.program),e.getShaderInfoLog(u.vs),e.getShaderInfoLog(u.fs)),!0;let m=e.getProgramParameter(u.program,e.ACTIVE_UNIFORMS);for(let _=0;_<m;_++){let S=e.getActiveUniform(u.program,_),D=S.name.replace(/\[0\]$/,"");u.uniforms.set(D,e.getUniformLocation(u.program,S.name))}return u.ready=!0,u.readyAt=n(),!0}a(ke,"pollProgram");function*We(u){let m=u.map(Ee);for(;!m.every(ke);)yield Tr;return m}a(We,"awaitPrograms");function Ne(u,m){let _=e.createTexture();return e.activeTexture(e.TEXTURE0+m),e.bindTexture(u,_),_}a(Ne,"createTexture");function re(u){let m=A.get(u);return m||(m={family:u,cube:null,cubeSize:0,candidateCube:null,tile:null,ready:!1,job:null,framebuffer:null,motes:null,stats:null},A.set(u,m)),m}a(re,"familyState");function*ge(u,m,_){let S=m;for(_.stage="band-wait";;){let D=Xr(e,u),G=n();if(D)return e.deleteSync(u),_.stage="bands",S-m+(G-S)/2;S=G,yield Tr}}a(ge,"awaitFence");function*Se(u,m,_,S,D,G,se,Te){for(let z=0;z<D;z+=G){if(se.cancelled)return!1;let Oe=Math.min(G,D-z),ze=n(),Ae=U();e.bindFramebuffer(e.DRAW_FRAMEBUFFER,u.framebuffer),_>=0?e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+_,S,0):e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,S,0),e.viewport(0,0,D,D),e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.disable(e.CULL_FACE),e.enable(e.SCISSOR_TEST),e.scissor(0,z,D,Oe),e.useProgram(m.program),e.uniform1i(m.uniforms.get("u_face"),_),e.uniform1f(m.uniforms.get("u_size"),D),e.bindVertexArray(W),e.drawArrays(e.TRIANGLES,0,3),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,null,0),_<0&&z+Oe>=D&&(e.activeTexture(e.TEXTURE0+Do),e.bindTexture(e.TEXTURE_2D,S),e.generateMipmap(e.TEXTURE_2D));let ft=e.fenceSync(e.SYNC_GPU_COMMANDS_COMPLETE,0);e.flush(),H(Ae),Te.issueMs+=n()-ze;let Ue=yield*ge(ft,ze,se);Te.gpuMs+=Ue,Te.maxBandMs=Math.max(Te.maxBandMs,Ue),Te.texels+=D*Oe,Te.bands+=1}return!0}a(Se,"bakeTarget");function de(u,m){let _=m===null?Di:Math.min(Di,$l/m);return Math.max(1,Math.min(u,Math.floor(_/u)))}a(de,"rowsPerBandFor");function T(u){let m=Ne(e.TEXTURE_CUBE_MAP,Mr);return e.texStorage2D(e.TEXTURE_CUBE_MAP,1,e.RGBA8,u,u),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),m}a(T,"createCube");function*Y(u,m){let _=Bo[u],S=re(u),D={family:u,startedAt:m.startedAt,programsReadyMs:0,levels:[],cubeSize:0,texelRateMs:null,readyMs:0,wallMs:0,cpuMs:0,bytes:0};S.stats=D;let G=[_.draw];_.bake&&G.push(_.bake),_.motes&&G.push("draw:motes"),m.stage="compile";let se=yield*We(G);if(m.stage="allocate",D.programsReadyMs=n()-m.startedAt,!se.some(Te=>Te.failed)){if(_.motes&&(S.motes??=L(),D.motesBytes=S.motes.bytes),_.bake){let Te=M.get(_.bake),z=Math.round(Tt*Tt*4*4/3),Oe=a(Me=>({size:Me,bands:0,gpuMs:0,maxBandMs:0,issueMs:0,texels:0,wallMs:0}),"newLevel"),ze=null;S.framebuffer??=e.createFramebuffer();let Ae=Rl,ft=U(),Ue=T(Ae);H(ft),yield,m.stage="bands";let je=Oe(Ae),Ge=n();for(let Me=0;Me<6;Me++)if(!(yield*Se(S,Te,Me,Ue,Ae,de(Ae,ze),m,je))){Je(e,Ue);return}je.wallMs=n()-Ge,D.levels.push(je),ze=je.gpuMs/je.texels,D.texelRateMs=ze,S.cube=Ue,S.cubeSize=Ae,D.cubeSize=Ae,D.bytes=Ae*Ae*6*4+z,b+=D.bytes;let ut=U();S.tile=Ne(e.TEXTURE_2D,Do),e.texStorage2D(e.TEXTURE_2D,Math.log2(Tt)+1,e.RGBA8,Tt,Tt),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT),H(ut),yield;let it=Oe(Tt),lt=n();if(!(yield*Se(S,Te,-1,S.tile,Tt,de(Tt,ze),m,it)))return;for(it.wallMs=n()-lt,D.tile=it,D.readyMs=n()-m.startedAt,S.ready=!0,p+=1,t(),q();Ae<kl;){let Me=Ae*2;if(ze*Me*Me*6>Fl)break;let so=U();Ue=T(Me),H(so),S.candidateCube=Ue,yield,je=Oe(Me);let kt=n(),at=!0;for(let Ct=0;Ct<6&&at;Ct++)at=yield*Se(S,Te,Ct,Ue,Me,de(Me,ze),m,je);if(!at){Je(e,Ue),S.candidateCube=null;return}je.wallMs=n()-kt,D.levels.push(je),ze=je.gpuMs/je.texels,D.texelRateMs=ze,Je(e,S.cube),S.cube=Ue,S.candidateCube=null,b+=Me*Me*6*4-Ae*Ae*6*4,D.bytes+=Me*Me*6*4-Ae*Ae*6*4,Ae=Me,S.cubeSize=Ae,D.cubeSize=Ae,p+=1,t()}D.wallMs=n()-m.startedAt,D.cpuMs=m.cpuMs,S.job=null;return}D.wallMs=n()-m.startedAt,D.cpuMs=m.cpuMs,S.ready=!0,S.job=null,p+=1,t(),q()}}a(Y,"bakeFamily");function ee(u){let m=re(u);return m.ready||m.job!==null||(m.job=V(`bake ${u}`,_=>Y(u,_),!0)),m}a(ee,"ensureFamily");function X(u){for(let[m,_]of A)m!==u&&(P(_.job),_.job=null,(_.cube||_.tile)&&(b-=_.stats?.bytes??0),_.cube&&Je(e,_.cube),_.candidateCube&&Je(e,_.candidateCube),_.tile&&Je(e,_.tile),_.framebuffer&&e.deleteFramebuffer(_.framebuffer),C(_),_.cube=null,_.cubeSize=0,_.candidateCube=null,_.tile=null,_.framebuffer=null,_.ready=!1);(u===null||!Bo[u].shadow)&&Ki()}a(X,"evictFamiliesExcept");let ne=new Set;function q(){for(let u of[...ne])u.check()&&(ne.delete(u),u.resolve())}a(q,"notifyReady");function le(u){let m=v.get(u);return m||(m={generation:-1,tints:null,tintLook:null,tintJob:null,shadowKey:null,checkedKey:null,shadowJob:null,shadowTexture:null,shadowSpare:null,shadowPacked:null,shadowWindow:[0,0,1],shadowStats:null},v.set(u,m)),m}a(le,"paneState");function we(u){return u.defaultTints.map(m=>rr(m,.85))}a(we,"lookTintsLinear");function*$e(u,m,_,S){let D=le(u),G=we(_);if(m!==null&&m.colors instanceof Uint8Array&&m.colors.length>0){let se=Sn(m.colors,m.visibility,3,65536);if(yield,S.cancelled)return;if(se.colors.length>0){let Te=_.tone==="dark"?.8:.6;G=[0,1,2].map(z=>rr(se.colors[Math.min(z,se.colors.length-1)],Te))}}D.tints=G,D.tintLook=_.id,D.tintJob=null,q(),p+=1,t()}a($e,"computeTints");function Fe(u,m){return u.tints===null||u.tintLook!==m.id?null:u.tints}a(Fe,"currentTints");function*he(u,m,_,S,D,G){let se=le(u),Te=n(),z=eo;G.stage="shadow-allocate";let Oe=new Float32Array(z*z),ze=new Float32Array(z*z),Ae=new Float32Array(z*z),ft=new Float32Array(z*z),{positions:Ue,dimension:je,visibility:Ge}=m,ut=Math.floor(Ue.length/je),it,lt,oe,Me,St,so=0,kt=S?Math.max(_.extentZ*2+to,to):Math.max(_.extentY*2+.12,.12);if(S){let me=[-.45,.55,.7];Me=-me[0]/me[2],St=-me[1]/me[2],so=_.stageZ-_.extentZ-to,it=_.stageX,lt=_.centerY,oe=Ui({extent:[_.extentX,_.extentY],reach:[Math.abs(Me)*kt,Math.abs(St)*kt],size:z})}else Me=-Ut[0]/Ut[1],St=-Ut[2]/Ut[1],it=_.stageX,lt=_.stageZ,oe=Ui({extent:[_.extentX,_.extentZ],reach:[Math.abs(Me)*kt,Math.abs(St)*kt],size:z});let at=z/(2*oe),Ct=it-oe,Or=lt-oe,lo=Math.max(1,Math.floor(ut/2e6)),zr=4e4,Cr=0;G.stage="shadow-splat";for(let me=0;me<ut;me+=zr*lo){let tt=Math.min(ut,me+zr*lo);for(let Ve=me;Ve<tt;Ve+=lo){let mt=Ge===null||Ge[Ve]!==0?1:0;if(mt<=0)continue;let Lt=Ve*je,Ze=Ue[Lt],Zt=je>1?Ue[Lt+1]:0,Pr=je>2?Ue[Lt+2]:0,Nr,Ir,qt,uo,ho;S?(qt=Pr-so,uo=Ze,ho=Zt):(qt=Zt-_.floorY,uo=Ze,ho=Pr),Nr=uo+Me*qt,Ir=ho+St*qt,Cr+=mt;let Wo=Math.min(1,Math.max(0,qt/kt)),po=(Nr-Ct)*at-.5,mo=(Ir-Or)*at-.5,yt=Math.floor(po),bt=Math.floor(mo);if(yt>=0&&bt>=0&&yt<z-1&&bt<z-1){let yo=po-yt,bo=mo-bt,xt=bt*z+yt,xo=mt*(1-Wo),go=mt*Wo,Dr=(1-yo)*(1-bo),Br=yo*(1-bo),Ur=(1-yo)*bo,jr=yo*bo;Oe[xt]+=xo*Dr,Oe[xt+1]+=xo*Br,Oe[xt+z]+=xo*Ur,Oe[xt+z+1]+=xo*jr,ze[xt]+=go*Dr,ze[xt+1]+=go*Br,ze[xt+z]+=go*Ur,ze[xt+z+1]+=go*jr}po=(uo-Ct)*at,mo=(ho-Or)*at,yt=po|0,bt=mo|0,yt>=0&&bt>=0&&yt<z&&bt<z&&(Ae[bt*z+yt]+=mt*Math.exp(-Wo*2.2))}if(yield,G.cancelled)return}if(G.stage="shadow-blur",yield*kr(Oe,z,Rr(Uo.sharp,at),Yt,ft),G.cancelled||(yield*kr(ze,z,Rr(Uo.soft,at),Yt,ft),G.cancelled)||(yield*kr(Ae,z,Rr(Uo.occlusion,at),Yt,ft),G.cancelled))return;let Lr=a(me=>{let tt=0;for(let Ze=0;Ze<me.length;Ze++)me[Ze]>tt&&(tt=me[Ze]);if(!(tt>0))return 1;let Ve=new Uint32Array(1024),mt=0;for(let Ze=0;Ze<me.length;Ze++){let Zt=me[Ze];Zt>0&&(Ve[Math.min(1023,Math.floor(Zt/tt*1024))]+=1,mt+=1)}let Lt=mt*.97;for(let Ze=0;Ze<1024;Ze++)if(Lt-=Ve[Ze],Lt<=0)return(Ze+1)/1024*tt;return tt},"percentile");for(let me=0;me<Oe.length;me++)Oe[me]+=ze[me]*.8;G.stage="shadow-normalise";let Zi=Lr(Oe);yield;let qi=Lr(Ae);yield;let co=new Uint16Array(z*z*2),fo=64;G.stage="shadow-pack";for(let me=0;me<z;me+=fo){let tt=Math.min(z,me+fo)*z;for(let Ve=me*z;Ve<tt;Ve++)co[Ve*2]=jo(1-Math.exp(-1.4*Oe[Ve]/Zi)),co[Ve*2+1]=jo(1-Math.exp(-1.2*Ae[Ve]/qi));if(yield,G.cancelled)return}if(G.cancelled)return;G.stage="shadow-upload";let Vt=se.shadowSpare;if(Vt===null){let me=U();Vt=Ne(e.TEXTURE_2D,Ht),e.texStorage2D(e.TEXTURE_2D,1,e.RG16F,z,z),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),H(me),b+=z*z*4,se.shadowSpare=Vt,yield}for(let me=0;me<z;me+=fo){if(G.cancelled)return;let tt=Math.min(fo,z-me),Ve=U();e.activeTexture(e.TEXTURE0+Ht),e.bindTexture(e.TEXTURE_2D,Vt),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texSubImage2D(e.TEXTURE_2D,0,0,me,z,tt,e.RG,e.HALF_FLOAT,co.subarray(me*z*2,(me+tt)*z*2)),H(Ve),yield}G.cancelled||(se.shadowSpare=se.shadowTexture,se.shadowTexture=Vt,se.shadowWindow=[it,lt,oe],se.shadowPacked=co,se.shadowKey=D,q(),se.shadowJob=null,se.shadowStats={points:ut,visible:Math.round(Cr),stride:lo,wallMs:n()-Te,cpuMs:G.cpuMs},p+=1,t())}a(he,"bakeShadow");function _e(u,m,_,S){let D=le(u),G=i(u),se=G===null?0:G.generation;if((se!==D.generation||D.tintLook!==m.id)&&D.tintJob===null&&(D.generation=se,D.tintJob=V(`tints ${u}`,Te=>$e(u,G,m,Te))),Bo[m.program].shadow&&G!==null&&G.positions.length>0){D.positionsRef!==G.positions&&(D.positionsRef=G.positions,D.positionsEpoch=(D.positionsEpoch??0)+1);let Te=[D.positionsEpoch,G.positions.length,G.dimension,S?1:0,_.floorY.toFixed(5),_.stageX.toFixed(5),_.stageZ.toFixed(5)].join("|"),z=`${Te}|${se}`;if(z!==D.checkedKey){D.checkedKey=z,P(D.shadowJob);let Oe={..._};D.shadowJob=V(`shadow ${u}`,function*(ze){ze.stage="shadow-signature";let Ae=`${Te}|${Ol(G.visibility)}`;if(yield,!ze.cancelled){if(Ae===D.shadowKey){D.shadowJob=null;return}yield*he(u,G,Oe,S,Ae,ze)}})}}return D}a(_e,"syncPane");function Ce(){return x&&c!==null&&!r()&&(typeof document>"u"||document.visibilityState!=="hidden")&&(c==="nebula"||c==="aurora-dark"||c.startsWith("abyss"))}a(Ce,"ambientWanted");function Pe(){if(d=null,!Ce())return;let u=n();g+=Math.min(.1,(u-w)/1e3),w=u,p+=1,y=!0,o(),d=setTimeout(Pe,1e3/30)}a(Pe,"tickAmbient");function ve(){Ce()?d===null&&(w=n(),d=setTimeout(Pe,1e3/30)):d!==null&&(clearTimeout(d),d=null)}a(ve,"syncAmbient");let ye=a(()=>ve(),"onVisibility");typeof document<"u"&&document.addEventListener("visibilitychange",ye);let J=Ni(a(()=>{ve(),r()&&h<1&&Z()&&(h=1,p+=1,t())},"onReducedMotion"));function Q(u){let m=u===null?null:u;if(m!==null&&!Bt(m))throw new TypeError(`Unknown backdrop look "${u}".`);if(m===c)return;let _=c===null?null:ht[c].program;if(c=m,p+=1,m!==null){let S=ht[m].program;X(S),h=ee(S).ready&&_===S?1:0}else X(null),h=0;ve()}a(Q,"setLook");function Z(){if(c===null)return!1;let u=A.get(ht[c].program);return u!==void 0&&u.ready}a(Z,"isLookReady");function ie(u){y=!1,c!==null&&Z()&&h<1&&(h=r()?1:Math.min(1,h+u/.35),p+=1)}a(ie,"advance");function be(){return c===null?null:Z()&&h<1?"backdrop-fade":null}a(be,"frameCause");function rt(){return y&&d!==null?"backdrop-motion":null}a(rt,"motionCause");function ue(u,m,_){let S=u.uniforms.get(m);S!==void 0&&e.uniform3f(S,_[0],_[1],_[2])}a(ue,"setUniform3");function ae(u,m,_){let S=u.uniforms.get(m);S!==void 0&&e.uniform1f(S,_)}a(ae,"setUniform1");function Le(u,m,_){let S=u.uniforms.get(m);S!==void 0&&e.uniform4f(S,_[0],_[1],_[2],_[3])}a(Le,"setUniform4");let te=null,xe=null,pe=0;function Ie(){te!==null&&Je(e,te),b-=pe,te=null,xe=null,pe=0}a(Ie,"releaseFrozenShadow");function nt(u){return u===null?{texture:null,window:[0,0,1],ready:!1}:(xe!==u.packed&&(te===null?(te=Ne(e.TEXTURE_2D,Ht),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)):(e.activeTexture(e.TEXTURE0+Ht),e.bindTexture(e.TEXTURE_2D,te)),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.texImage2D(e.TEXTURE_2D,0,e.RG16F,u.size,u.size,0,e.RG,e.HALF_FLOAT,u.packed),xe=u.packed,b+=u.size*u.size*4-pe,pe=u.size*u.size*4),{texture:te,window:u.window,ready:!0})}a(nt,"frozenShadow");let Ye=[[0,0,0],[0,0,0],[0,0,0]];function Wi(u){if(f||c===null)return!1;let m=ht[c],_=m.program,S=A.get(_),D=Bo[_],G=u.frozen??null,se=G===null?_e(u.viewId,m,u.geometry,u.planar===1):null,Te=G===null?h:1;if(!S||!S.ready||Te<=0)return!1;let z=M.get(D.draw);if(!z||!z.ready)return!1;let Oe=u.ndcTransform??Tl,ze=G===null?g:G.time,Ae=G!==null?G.tints:Fe(se,m)??we(m);for(let oe=0;oe<3;oe++)Ye[oe][0]=Ae[oe][0],Ye[oe][1]=Ae[oe][1],Ye[oe][2]=Ae[oe][2];let ft=k.isEnabled(e.BLEND),Ue=k.isEnabled(e.DEPTH_TEST),je=k.activeTexture,Ge=u.geometry;e.disable(e.BLEND),e.disable(e.DEPTH_TEST),e.depthMask(!1),e.useProgram(z.program),e.uniformMatrix4fv(z.uniforms.get("u_invMvp"),!1,u.invMvp),e.uniform3f(z.uniforms.get("u_eye"),u.eye[0],u.eye[1],u.eye[2]),ae(z,"u_pixelRatio",u.pixelRatio);let ut=z.uniforms.get("u_viewport");ut!==void 0&&e.uniform2f(ut,u.viewportWidth,u.viewportHeight),ae(z,"u_glowCenterX",u.glowCenterX),ae(z,"u_opacity",Te),Le(z,"u_ndcTransform",Oe);let it=m.surface;if(ue(z,"u_surface",[it[0]/255,it[1]/255,it[2]/255]),ae(z,"u_planar",u.planar),ue(z,"u_stageCenter",[Ge.stageX,Ge.centerY,Ge.stageZ]),ue(z,"u_stageExtent",[Ge.extentX,Ge.extentY,Ge.extentZ]),ae(z,"u_floorY",Ge.floorY),ae(z,"u_time",ze),ae(z,"u_ambient",G===null?d!==null?1:0:G.ambient),ae(z,"u_dark",m.tone==="dark"?1:0),ue(z,"u_tint0",Ye[0]),ue(z,"u_tint1",Ye[1]),ue(z,"u_tint2",Ye[2]),S.cube){e.activeTexture(e.TEXTURE0+Mr),e.bindTexture(e.TEXTURE_CUBE_MAP,S.cube);let oe=z.uniforms.get("u_sky");oe!==void 0&&e.uniform1i(oe,Mr)}if(S.tile){e.activeTexture(e.TEXTURE0+Do),e.bindTexture(e.TEXTURE_2D,S.tile);let oe=z.uniforms.get("u_tile");oe!==void 0&&e.uniform1i(oe,Do)}if(D.shadow){let oe=G===null?{texture:se.shadowTexture,window:se.shadowWindow,ready:se.shadowTexture!==null&&se.shadowKey!==null}:nt(G.shadow);e.activeTexture(e.TEXTURE0+Ht),e.bindTexture(e.TEXTURE_2D,oe.texture);let Me=z.uniforms.get("u_shadow");Me!==void 0&&e.uniform1i(Me,Ht),ue(z,"u_shadowWindow",oe.window),ae(z,"u_shadowReady",oe.ready?1:0),ue(z,"u_keyLight",Ut),ae(z,"u_paperGap",to)}e.bindVertexArray(W),e.drawArrays(e.TRIANGLES,0,3);let lt=null;if(D.motes&&S.motes!==null){let oe=M.get("draw:motes");if(oe&&oe.ready){let Me=k.blendFunc;lt=[Me.srcRgb,Me.dstRgb,Me.srcAlpha,Me.dstAlpha],e.useProgram(oe.program),e.enable(e.BLEND),m.tone==="dark"?e.blendFuncSeparate(e.ONE,e.ONE,e.ZERO,e.ONE):e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE),e.uniformMatrix4fv(oe.uniforms.get("u_mvp"),!1,u.mvp),ue(oe,"u_eye",u.eye),ue(oe,"u_stageCenter",[Ge.stageX,Ge.centerY,Ge.stageZ]),ue(oe,"u_stageExtent",[Ge.extentX,Ge.extentY,Ge.extentZ]),ae(oe,"u_projScale",u.projection[5]),ae(oe,"u_viewportHeight",u.viewportHeight),ae(oe,"u_pixelRatio",u.pixelRatio),ae(oe,"u_time",ze),Le(oe,"u_ndcTransform",Oe),ae(oe,"u_planar",u.planar),ae(oe,"u_dark",m.tone==="dark"?1:0),ae(oe,"u_opacity",Te),ae(oe,"u_maxPointSize",l),ue(oe,"u_tint0",Ye[0]),ue(oe,"u_tint1",Ye[1]),e.bindVertexArray(S.motes.vao),e.drawArrays(e.POINTS,0,Sr)}}return e.bindVertexArray(null),e.depthMask(!0),(ft?e.enable:e.disable).call(e,e.BLEND),lt!==null&&e.blendFuncSeparate(...lt),(Ue?e.enable:e.disable).call(e,e.DEPTH_TEST),e.activeTexture(je),!0}a(Wi,"draw");function $r(u,m){P(m.shadowJob),m.shadowJob=null;for(let _ of[m.shadowTexture,m.shadowSpare])_!==null&&(Je(e,_),b-=eo*eo*4);m.shadowTexture=null,m.shadowSpare=null,m.shadowPacked=null,m.shadowKey=null,m.checkedKey=null,m.positionsRef=null,m.shadowStats=null,Go.delete(u)}a($r,"releaseShadow");function Ki(){for(let[u,m]of v)$r(u,m);Ie()}a(Ki,"releaseShadows");function Xi(u){let m=v.get(u);m&&(P(m.tintJob),$r(u,m),v.delete(u))}a(Xi,"forgetView");function Fr(u){if(!f){f=!0,j(),E.length=0,d!==null&&clearTimeout(d),d=null,typeof document<"u"&&document.removeEventListener("visibilitychange",ye),J();for(let m of ne)m.reject(new Error("Backdrop look renderer disposed."));if(ne.clear(),!!u){for(let m of M.values())Kr(e,m.program),e.deleteShader(m.vs),e.deleteShader(m.fs);for(let m of A.values())m.cube&&Je(e,m.cube),m.candidateCube&&Je(e,m.candidateCube),m.tile&&Je(e,m.tile),m.framebuffer&&e.deleteFramebuffer(m.framebuffer),C(m);for(let m of v.values())m.shadowTexture&&Je(e,m.shadowTexture),m.shadowSpare&&Je(e,m.shadowSpare);te&&Je(e,te),e.deleteVertexArray(W),e.deleteBuffer(N)}}}a(Fr,"teardown");function Hi(){let u={};for(let[_,S]of A)u[_]={ready:S.ready,...S.stats??{}};let m={};for(let[_,S]of v)m[_]=S.shadowStats;return{activeId:c,opacity:h,version:p,textureBytes:b,jobsQueued:E.length,jobHistory:O.slice(),slices:{...F},families:u,shadows:m,ambient:d!==null,parallelCompile:s!==null,programs:[...M.values()].map(_=>({key:_.key,ready:_.ready,failed:_.failed,compileMs:_.readyAt?_.readyAt-_.startedAt:null}))}}a(Hi,"getDiagnostics");function Yi(u){if(c===null)return null;let m=ht[c],_=v.get(u)??null,S=(_&&Fe(_,m))??null,D=m.program==="atelier"?_?.shadowPacked??null:null,G=d!==null?1:0,se=Go.get(u);if(se!==void 0&&se.id===c&&se.tintsRef===S&&se.packed===D&&se.state.time===g&&se.state.ambient===G)return se.state;let Te=S??we(m),z=Object.freeze({id:c,tints:Object.freeze(Te.map(Oe=>Object.freeze([Oe[0],Oe[1],Oe[2]]))),time:g,ambient:G,shadow:D===null?null:Object.freeze({packed:D,window:Object.freeze([..._.shadowWindow]),size:eo})});return Go.set(u,{id:c,tintsRef:S,packed:D,state:z}),z}a(Yi,"getExportState");let Go=new Map;function Vi(){let u=a(()=>Z(),"check");return u()?Promise.resolve():new Promise((m,_)=>ne.add({check:u,resolve:m,reject:_}))}return a(Vi,"whenReady"),{setLook:Q,advance:ie,getExportState:Yi,whenReady:Vi,frameCause:be,motionCause:rt,draw:Wi,forgetView:Xi,dispose:a(()=>Fr(!0),"dispose"),abandon:a(()=>Fr(!1),"abandon"),isActive:a(()=>c!==null,"isActive"),setAmbientMotion(u){x=u===!0,ve()},getDiagnostics:Hi}}a(ji,"createBackdropLookRenderer");var ao=null;function zl(){if(ao!==null&&!ao.gl.isContextLost())return ao;if(typeof document>"u")throw new Error("Figure export needs a document to draw the background look.");let e=document.createElement("canvas");e.width=1,e.height=1;let t=e.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,preserveDrawingBuffer:!0});if(!t)throw new Error("Figure export needs WebGL2 to draw the background look.");let o=ji(t,{invalidate:a(()=>{},"invalidate"),prefersReducedMotion:a(()=>!0,"prefersReducedMotion"),readViewSource:a(()=>null,"readViewSource")});return ao={canvas:e,gl:t,renderer:o},ao}a(zl,"getSharedContext");function Cl(e){let t=new Float32Array(16),o=e[0],r=e[1],i=e[2],n=e[3],s=e[4],l=e[5],f=e[6],c=e[7],h=e[8],p=e[9],x=e[10],d=e[11],g=e[12],w=e[13],y=e[14],b=e[15],M=o*l-r*s,A=o*f-i*s,v=o*c-n*s,E=r*f-i*l,O=r*c-n*l,R=i*c-n*f,I=h*w-p*g,F=h*y-x*g,$=h*b-d*g,j=p*y-x*w,B=p*b-d*w,V=x*b-d*y,P=M*V-A*B+v*j+E*$-O*F+R*I;if(!Number.isFinite(P)||Math.abs(P)<1e-30)return null;let W=1/P;return t[0]=(l*V-f*B+c*j)*W,t[1]=(i*B-r*V-n*j)*W,t[2]=(w*R-y*O+b*E)*W,t[3]=(x*O-p*R-d*E)*W,t[4]=(f*$-s*V-c*F)*W,t[5]=(o*V-i*$+n*F)*W,t[6]=(y*v-g*R-b*A)*W,t[7]=(h*R-x*v+d*A)*W,t[8]=(s*B-l*$+c*I)*W,t[9]=(r*$-o*B-n*I)*W,t[10]=(g*O-w*v+b*M)*W,t[11]=(p*v-h*O-d*M)*W,t[12]=(l*F-s*j-f*I)*W,t[13]=(o*j-r*F+i*I)*W,t[14]=(w*A-g*E-y*M)*W,t[15]=(h*E-p*A+x*M)*W,t}a(Cl,"invert4");async function Gi({renderState:e,width:t,height:o,ndcTransform:r,pixelScale:i,signal:n=null}){let s=e?.backdrop?.look??null;if(s===null||!Bt(s.id))throw new TypeError("Figure export render state names no background look.");if(!(Number.isInteger(t)&&t>0&&Number.isInteger(o)&&o>0))throw new TypeError("Figure export background-look raster needs a positive integer size.");let{canvas:l,gl:f,renderer:c}=zl();c.setLook(s.id),await c.whenReady(),Yr(n);let h=Math.min(f.getParameter(f.MAX_RENDERBUFFER_SIZE),...f.getParameter(f.MAX_VIEWPORT_DIMS)),p=Math.min(1,h/t,h/o),x=Math.max(1,Math.floor(t*p)),d=Math.max(1,Math.floor(o*p));l.width=x,l.height=d,f.viewport(0,0,x,d);let g=Float32Array.from(e.mvpMatrix),w=Cl(g);if(w===null)throw new Error("Figure export cannot draw the background look: the camera is singular.");let y=e.backdrop,b=i*p;if(!c.draw({viewId:"figure-export",invMvp:w,mvp:g,projection:Float32Array.from(e.projectionMatrix),eye:Float32Array.from(e.cameraPosition),pixelRatio:y.pixelRatio*b,glowCenterX:y.glowCenterX,viewportWidth:e.viewportWidth*b,viewportHeight:e.viewportHeight*b,planar:y.planarity>=.5?1:0,geometry:y,ndcTransform:r,frozen:s}))throw new Error(`Figure export could not draw the "${s.id}" background look.`);let A=document.createElement("canvas");A.width=t,A.height=o;let v=A.getContext("2d");return v.imageSmoothingEnabled=!0,v.imageSmoothingQuality="high",v.drawImage(l,0,0,t,o),A}a(Gi,"renderBackdropLookRaster");function Su(e,t,o){return e?.kind==="look"&&t?.viewerPaper===!0&&o?.backdrop?.look!=null}a(Su,"figureDrawsBackdropLook");function Ll({renderState:e,plotRect:t,crop:o=null}){let{source:r,scale:i}=It({renderState:e,plotRect:t,crop:o}),n=r.viewportWidth,s=r.viewportHeight;return{ndcTransform:[r.width/n,r.height/s,2*(r.x+r.width/2)/n-1,1-2*(r.y+r.height/2)/s],viewportPerPlot:1/i}}a(Ll,"resolveBackdropLookPlacement");async function Pl({renderState:e,plotRect:t,crop:o=null,width:r,height:i,signal:n=null}){let{ndcTransform:s,viewportPerPlot:l}=Ll({renderState:e,plotRect:t,crop:o}),f=r/t.width/l;return Gi({renderState:e,width:r,height:i,ndcTransform:s,pixelScale:f,signal:n})}a(Pl,"renderBackdropLookForPlot");function ku(e,t){return`<image class="cellucid-backdrop-look" x="${t.x}" y="${t.y}" width="${t.width}" height="${t.height}" href="${e}" preserveAspectRatio="none"/>`}a(ku,"renderSvgBackdropLookImage");var st={key:null,canvas:null,pending:null};function Ru({renderState:e,plotRect:t,crop:o,width:r,height:i},n){let s=e.backdrop.look,l=JSON.stringify([s.id,s.tints,s.time,s.shadow?.window??null,Array.from(e.mvpMatrix),e.viewportWidth,e.viewportHeight,t,o,r,i]);return st.key===l&&st.canvas!==null?st.canvas:(st.pending!==l&&(st.pending=l,Pl({renderState:e,plotRect:t,crop:o,width:r,height:i}).then(f=>{st.pending===l&&(st.key=l,st.canvas=f,st.pending=null,n())}).catch(f=>{st.pending===l&&(st.pending=null),console.warn("[FigureExport] Background-look preview failed:",f)})),null)}a(Ru,"peekBackdropLookPreview");export{iu as a,Er as b,qe as c,Jo as d,gt as e,Xe as f,Wl as g,Qo as h,Qt as i,Kl as j,xn as k,Xl as l,gn as m,wn as n,Bt as o,Tn as p,fu as q,Ni as r,ji as s,Nl as t,ta as u,ct as v,Il as w,Dl as x,Bl as y,ia as z,Ul as A,vn as B,Vl as C,la as D,Zl as E,An as F,ic as G,ac as H,On as I,za as J,gc as K,wc as L,vc as M,La as N,Ec as O,_c as P,Sc as Q,Uc as R,jc as S,Zn as T,Jn as U,of as V,rf as W,hs as X,ei as Y,ii as Z,df as _,hf as $,Tf as aa,Ps as ba,zf as ca,Cf as da,Uf as ea,jf as fa,Qf as ga,eu as ha,tu as ia,ou as ja,Su as ka,Pl as la,ku as ma,Ru as na};
